/* Build an API payload that strictly alternates user/assistant.
   Many NIM models (Mistral, DeepSeek, some Llama Instruct variants) reject
   histories where two same-role messages sit next to each other — which
   happens here whenever a turn left an empty assistant slot (prior error,
   user clicked Stop before any tokens, or model returned nothing). We merge
   consecutive same-role messages so nothing is lost and the alternation
   contract is honoured. */
function buildHistory(msgs) {
  const out = [];
  for (const m of msgs) {
    if (m.role !== "user" && m.role !== "assistant") continue;       // drop "error"
    if (m.role === "assistant" && !m.content) continue;              // drop empty placeholders
    if (out.length && out[out.length - 1].role === m.role) {
      out[out.length - 1].content += "\n\n" + m.content;
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  // Conversations must start with a user turn.
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

/* ───────────── Streaming chat ───────────── */
async function send() {
  const c = activeChat();
  if (!c) return;
  if (!state.apiKey) {
    pushError(c, "Missing API key. Open Settings to add one.");
    render(); return;
  }
  const ta = $("#input");
  const userText = ta.value.trim();
  const stillLoading = pendingAttachments.some(a => a.loading);
  if (stillLoading) { toast("Still reading attached files…"); return; }
  const prefix = buildAttachmentPrefix();
  if (!userText && !prefix) return;
  const text = prefix + (userText || "(see attached file)");

  c.messages.push({ id: newMsgId(), role: "user", content: text, ts: Date.now() });
  if (c.messages.filter(m => m.role === "user").length === 1) {
    const titleSrc = userText || pendingAttachments.map(a => a.name).join(", ");
    c.title = titleSrc.slice(0, 40) + (titleSrc.length > 40 ? "…" : "");
  }
  ta.value = ""; autosize(ta);
  clearAttachments();
  if (voiceListening) stopVoice();

  const asst = { id: newMsgId(), role: "assistant", content: "", ts: Date.now() };
  c.messages.push(asst);
  saveChats(); render();

  // Replace assistant body with typing indicator until first token arrives.
  const wrap = $("#messages").lastElementChild;
  const body = wrap.querySelector(".body");
  body.innerHTML = `<span class="typing"><span class="bars"><i></i><i></i><i></i></span> Awaiting stream</span>`;

  setStreaming(true, c.id);
  abortController = new AbortController();

  // Image-output Gemini models can't use the OpenAI-compat /chat/completions
  // path — route them through the native streamGenerateContent endpoint, which
  // returns inlineData image parts alongside text.
  if (isGeminiImageModel(c.model, state.upstream)) {
    try {
      await sendGeminiNative(c, asst, wrap, body);
    } finally {
      setStreaming(false);
      abortController = null;
    }
    return;
  }

  const url = state.proxyUrl.replace(/\/$/, "") + "/v1/chat/completions";
  const sysPrompt = (c.systemPrompt || "").trim();
  const history = buildHistory(c.messages);
  if (sysPrompt) history.unshift({ role: "system", content: sysPrompt });
  const payload = {
    model: c.model,
    messages: history,
    stream: true,
  };

  let firstToken = false;

  try {
    const headers = {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + state.apiKey,
      "Accept": "text/event-stream",
      "X-Upstream": state.upstream,
    };
    if (state.upstreamStrip) headers["X-Upstream-Strip"] = state.upstreamStrip;
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: abortController.signal,
    });
    if (!res.ok) {
      const errBody = await res.text();
      c.messages.pop();
      pushError(c, `HTTP ${res.status} ${res.statusText}\n${errBody}`);
      saveChats(); render(); return;
    }
    asst.model = c.model;
    await consumeSSE(res, asst, () => {
      if (!firstToken) { firstToken = true; }
      // Update or insert the reasoning pane above the body. Reasoning streams
      // first for most reasoning models; the body fills in afterwards.
      if (asst.reasoning) {
        let det = wrap.querySelector(":scope > details.reasoning");
        if (!det) {
          det = renderReasoning(asst.reasoning);
          det.open = true;            // keep open while live
          wrap.insertBefore(det, body);
        } else {
          const rb = det.querySelector(".rbody");
          rb.textContent = asst.reasoning;
          const approx = Math.max(1, Math.round(asst.reasoning.length / 4));
          det.querySelector(".rcount").textContent = `${approx} tokens · streaming`;
        }
      }
      body.classList.add("md");
      body.innerHTML = renderMarkdown(asst.content) + '<span class="cursor"></span>';
      enhanceCodeBlocks(body);
      scrollToBottom(false);
    });
    saveChats(); render();
  } catch (err) {
    if (err.name === "AbortError") {
      asst.stopped = true;
      saveChats(); render();
    } else {
      c.messages.pop();
      pushError(c, "Network error: " + (err.message || String(err)) + "\n\nIs proxy.py still running?");
      saveChats(); render();
    }
  } finally {
    setStreaming(false);
    abortController = null;
  }
}

async function consumeSSE(res, asst, onTok) {
  const reader  = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, "");
      buf = buf.slice(idx + 1);
      if (!line || !line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const j = JSON.parse(data);
        const delta = j.choices?.[0]?.delta;
        if (!delta) continue;
        // Reasoning models stream a separate `reasoning` / `reasoning_content`
        // field. Keep it in its own bucket so the UI can render it as a
        // collapsible "Thinking…" pane instead of dumping it into the body.
        const reasoning = delta.reasoning || delta.reasoning_content;
        if (typeof reasoning === "string" && reasoning) {
          asst.reasoning = (asst.reasoning || "") + reasoning;
        }
        if (typeof delta.content === "string") asst.content += delta.content;
        onTok();
      } catch {}
    }
  }
}

/* ───────────── Native Gemini path (image-capable models) ─────────────
   The OpenAI-compat layer can't return generated images, so for models like
   gemini-2.5-flash-image-preview we POST directly to the native endpoint
   /v1beta/models/{model}:streamGenerateContent?alt=sse. Auth is via
   x-goog-api-key. Multi-turn history uses {role:"user"|"model", parts:[...]}
   and prior assistant images are replayed back as inlineData parts so the
   model can see what it produced earlier in the conversation. */
function buildGeminiContents(msgs) {
  const out = [];
  for (const m of msgs) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const role = m.role === "assistant" ? "model" : "user";
    const parts = [];
    if (m.content) parts.push({ text: m.content });
    if (m.role === "assistant" && Array.isArray(m.images)) {
      for (const img of m.images) {
        parts.push({ inlineData: { mimeType: img.mime, data: img.data } });
      }
    }
    if (!parts.length) continue;
    if (out.length && out[out.length - 1].role === role) {
      out[out.length - 1].parts.push(...parts);
    } else {
      out.push({ role, parts });
    }
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

async function sendGeminiNative(c, asst, wrap, body) {
  const upstream = geminiNativeUpstream(state.upstream);
  const url = state.proxyUrl.replace(/\/$/, "")
    + `/v1beta/models/${encodeURIComponent(c.model)}:streamGenerateContent?alt=sse`;
  const sysPrompt = (c.systemPrompt || "").trim();
  const payload = {
    contents: buildGeminiContents(c.messages),
    generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
  };
  if (sysPrompt) payload.systemInstruction = { parts: [{ text: sysPrompt }] };

  asst.images = asst.images || [];
  asst.model = c.model;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
        "X-Upstream": upstream,
        "x-goog-api-key": state.apiKey,
      },
      body: JSON.stringify(payload),
      signal: abortController.signal,
    });
    if (!res.ok) {
      const errBody = await res.text();
      c.messages.pop();
      pushError(c, `HTTP ${res.status} ${res.statusText}\n${errBody}`);
      saveChats(); render(); return;
    }
    await consumeGeminiSSE(res, asst, () => {
      body.classList.add("md");
      body.innerHTML = renderMarkdown(asst.content || "") + '<span class="cursor"></span>';
      enhanceCodeBlocks(body);
      // Render in-flight images directly under the body so they appear as
      // soon as the model emits them.
      let imgs = wrap.querySelector(":scope > .gen-images");
      if (asst.images.length) {
        if (!imgs) {
          imgs = document.createElement("div");
          imgs.className = "gen-images";
          wrap.appendChild(imgs);
        }
        if (imgs.childElementCount !== asst.images.length) {
          imgs.innerHTML = "";
          for (const im of asst.images) {
            const el = document.createElement("img");
            el.src = `data:${im.mime};base64,${im.data}`;
            el.alt = "Generated image";
            imgs.appendChild(el);
          }
        }
      }
      scrollToBottom(false);
    });
    saveChats(); render();
  } catch (err) {
    if (err.name === "AbortError") {
      asst.stopped = true;
      saveChats(); render();
    } else {
      c.messages.pop();
      pushError(c, "Network error: " + (err.message || String(err)) + "\n\nIs proxy.py still running?");
      saveChats(); render();
    }
  }
}

async function consumeGeminiSSE(res, asst, onTok) {
  const reader  = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, "");
      buf = buf.slice(idx + 1);
      if (!line || !line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      try {
        const j = JSON.parse(data);
        const parts = j.candidates?.[0]?.content?.parts || [];
        for (const p of parts) {
          if (typeof p.text === "string") asst.content += p.text;
          const inline = p.inlineData || p.inline_data;
          if (inline && inline.data) {
            asst.images.push({
              mime: inline.mimeType || inline.mime_type || "image/png",
              data: inline.data,
            });
          }
        }
        onTok();
      } catch {}
    }
  }
}

function pushError(chat, msg) { chat.messages.push({ id: newMsgId(), role: "error", content: msg, ts: Date.now() }); }

function setStreaming(on, chatId) {
  // Keep input enabled so the user can draft the next prompt while streaming.
  // Enter-to-send is gated separately on `abortController` in the keydown handler.
  $("#input").disabled = false;
  $("#input").removeAttribute("disabled");
  streamingChatId = on ? (chatId ?? streamingChatId) : null;
  syncComposerButtons();
  renderSidebar();
}

// While any chat is streaming, hide Send and show Stop. Typing in the
// composer is always allowed — Enter-to-send is gated in the keydown handler.
function syncComposerButtons() {
  const streaming = !!streamingChatId;
  $("#send-btn").hidden = streaming;
  $("#stop-btn").hidden = !streaming;
}
$("#stop-btn").addEventListener("click", () => abortController?.abort());
$("#send-btn").addEventListener("click", () => send());

/* Stream into an existing assistant message slot — the message at msgIndex
   must already be present (and empty / will be overwritten). Used by edit
   and regenerate so we can reuse the SSE pipeline without going through the
   composer / send() user-message path. */
async function streamIntoExisting(c, msgIndex, modelOverride) {
  const asst = c.messages[msgIndex];
  if (!asst || asst.role !== "assistant") return;
  asst.content = "";
  asst.reasoning = "";
  asst.stopped = false;
  asst.images = [];
  asst.model = modelOverride || c.model;
  delete asst.debate;
  saveChats(); render();

  const wrap = $("#messages").children[msgIndex];
  if (!wrap) return;
  const body = wrap.querySelector(".body");
  if (body) body.innerHTML = `<span class="typing"><span class="bars"><i></i><i></i><i></i></span> Awaiting stream</span>`;

  setStreaming(true, c.id);
  abortController = new AbortController();
  const useModel = modelOverride || c.model;

  if (isGeminiImageModel(useModel, state.upstream)) {
    try {
      // Temporarily swap c.model so sendGeminiNative uses the override.
      const orig = c.model;
      c.model = useModel;
      await sendGeminiNative(c, asst, wrap, body);
      c.model = orig;
    } finally {
      setStreaming(false);
      abortController = null;
    }
    return;
  }

  const url = state.proxyUrl.replace(/\/$/, "") + "/v1/chat/completions";
  const sysPrompt = (c.systemPrompt || "").trim();
  // Build history from messages BEFORE the assistant slot so we don't echo
  // the empty placeholder back into the API call.
  const history = buildHistory(c.messages.slice(0, msgIndex));
  if (sysPrompt) history.unshift({ role: "system", content: sysPrompt });
  const payload = { model: useModel, messages: history, stream: true };

  try {
    const headers = {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + state.apiKey,
      "Accept": "text/event-stream",
      "X-Upstream": state.upstream,
    };
    if (state.upstreamStrip) headers["X-Upstream-Strip"] = state.upstreamStrip;
    const res = await fetch(url, {
      method: "POST", headers, body: JSON.stringify(payload), signal: abortController.signal,
    });
    if (!res.ok) {
      const errBody = await res.text();
      c.messages.splice(msgIndex, 1);
      pushError(c, `HTTP ${res.status} ${res.statusText}\n${errBody}`);
      saveChats(); render(); return;
    }
    await consumeSSE(res, asst, () => {
      if (asst.reasoning) {
        let det = wrap.querySelector(":scope > details.reasoning");
        if (!det) {
          det = renderReasoning(asst.reasoning);
          det.open = true;
          wrap.insertBefore(det, body);
        } else {
          const rb = det.querySelector(".rbody");
          rb.textContent = asst.reasoning;
          const approx = Math.max(1, Math.round(asst.reasoning.length / 4));
          det.querySelector(".rcount").textContent = `${approx} tokens · streaming`;
        }
      }
      body.classList.add("md");
      body.innerHTML = renderMarkdown(asst.content) + '<span class="cursor"></span>';
      enhanceCodeBlocks(body);
      scrollToBottom(false);
    });
    saveChats(); render();
  } catch (err) {
    if (err.name === "AbortError") {
      asst.stopped = true;
      saveChats(); render();
    } else {
      c.messages.splice(msgIndex, 1);
      pushError(c, "Network error: " + (err.message || String(err)) + "\n\nIs proxy.py still running?");
      saveChats(); render();
    }
  } finally {
    setStreaming(false);
    abortController = null;
  }
}

/* Drop the assistant at msgIndex (and anything after) and re-run from the
   prior user turn, either single-model or via debate, depending on what
   produced the original. */
async function regenerateAt(c, msgIndex, modelOverride) {
  if (!c) return;
  if (streamingChatId) { toast("Wait for the current response to finish"); return; }
  const target = c.messages[msgIndex];
  if (!target || target.role !== "assistant") return;
  const wasDebate = !!target.debate;
  // Drop everything from the target onward, then push a fresh assistant slot.
  c.messages.splice(msgIndex);
  const asst = { id: newMsgId(), role: "assistant", content: "", ts: Date.now() };
  if (wasDebate && !modelOverride) {
    asst.debate = { proposals: [], critiques: [], final: null };
    asst.model = "debate";
  }
  c.messages.push(asst);
  saveChats(); render();

  if (wasDebate && !modelOverride && typeof regenerateDebateAt === "function") {
    return regenerateDebateAt(c, msgIndex);
  }
  return streamIntoExisting(c, msgIndex, modelOverride);
}
window.regenerateAt = regenerateAt;
window.streamIntoExisting = streamIntoExisting;
