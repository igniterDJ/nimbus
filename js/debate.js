/* ───────────── Multi-model Debate (multi-provider) ─────────────
   Each debate slot is { provider, model } — the provider id selects which
   credential from state.credentials to use. Slots can mix providers
   freely (e.g. NVIDIA + Gemini) so long as both are saved in the vault.

   Per-chat config: c.debate = { enabled, slots: [{provider, model}, ...] }.
   Legacy shape `{ enabled, models: ["m1","m2"] }` is auto-migrated below.

   Flow when enabled and the user sends a turn:
     R1 PROPOSE  — every picked model answers in parallel.
     R2 CRITIQUE — each model sees the others' answers and revises.
     FINAL       — first picked model synthesises a verdict acceptable to all. */

const SLOT_COUNT = 3;
let debateSlots = []; // each slot: { providerEl, modelCombo, provider }

function migrateDebateConfig(c) {
  if (!c?.debate) return;
  if (!c.debate.slots && Array.isArray(c.debate.models) && c.debate.models.length) {
    // Legacy: single-provider models[]. Map them to whichever provider has a
    // credential, falling back to current upstream.
    c.debate.slots = c.debate.models.map(m => ({
      provider: defaultProviderForCurrentUpstream(),
      model: m,
    }));
    delete c.debate.models;
    saveChats();
  }
}
function defaultProviderForCurrentUpstream() {
  const match = PROVIDERS.find(p => p.url === state.upstream);
  if (match && state.credentials[match.id]) return match.id;
  const ids = configuredProviderIds();
  return ids[0] || "nvidia";
}

/* ───────────── Build slot pickers ───────────── */
function buildDebatePickers() {
  const host = $("#debate-pickers");
  if (!host) return;
  host.innerHTML = "";
  debateSlots = [];
  const placeholders = ["Model 1", "Model 2", "Model 3 (optional)"];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const slot = document.createElement("div");
    slot.className = "debate-slot";
    slot.innerHTML = `
      <select class="input slot-provider" data-slot="${i}"></select>
      <div class="combo combo-flat slot-model" data-combo>
        <button class="combo-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
          <span class="picked-value placeholder">${placeholders[i]}…</span>
          <span class="combo-caret">pick</span>
        </button>
        <div class="combo-panel" role="listbox">
          <div class="combo-search">
            <input class="combo-search-input" type="text" placeholder="Search models…" autocomplete="off" spellcheck="false">
            <span class="combo-count"></span>
          </div>
          <div class="combo-list"></div>
        </div>
      </div>`;
    host.appendChild(slot);
    const providerEl = slot.querySelector(".slot-provider");
    populateProviderSelect(providerEl);
    const modelCombo = makeCombobox(slot.querySelector(".slot-model"), {
      placeholder: placeholders[i] + "…",
      onCommit: (val) => {
        persistSlots();
        updateDebateCount();
        // Warn when a typed id doesn't match anything in the active list.
        // Free-text input is intentional (custom upstreams) but a typo like
        // "google/gemma-4-31b-it" silently aliases to a default model on
        // some providers — surface that instead of letting it run.
        const items = modelCombo.getItems ? modelCombo.getItems() : [];
        if (val && items.length && !items.includes(val)) {
          toast(`"${val}" isn't in this provider's catalog — request may fail or alias.`, 3000);
        }
      },
    });
    providerEl.addEventListener("change", async () => {
      const id = providerEl.value;
      modelCombo.setItems(modelsForProvider(id));
      modelCombo.setValue("");
      persistSlots();
      updateDebateCount();
      // For providers without a curated list (NVIDIA NIM, custom OpenAI-compat
      // endpoints), pull the live /v1/models catalog via that provider's
      // vault credential and refresh the combobox when it lands.
      if (id && typeof fetchModelsForProvider === "function") {
        const ids = await fetchModelsForProvider(id);
        if (ids && providerEl.value === id) modelCombo.setItems(ids);
      }
    });
    debateSlots.push({ providerEl, modelCombo });
  }
}

// Save the editor's current picks onto the active chat as a draft, regardless
// of whether debate is enabled. This way picks survive Cancel, close, refresh,
// or just sending a single-model question by mistake — the user never loses
// their NVIDIA/Gemini selection because they forgot to click Enable.
function persistSlots() {
  const c = activeChat();
  if (!c) return;
  const picks = collectSlotSelections();
  c.debate = c.debate || { enabled: false, slots: [] };
  c.debate.slots = picks;
  saveChats();
  renderDebateBar();
  // renderDebateBar hides the editor — re-open it so the user keeps editing.
  $("#debate-edit").hidden = false;
}
function populateProviderSelect(sel) {
  sel.innerHTML = "";
  // "—" sentinel for unused slots (esp. slot 3).
  const blank = document.createElement("option");
  blank.value = ""; blank.textContent = "— unused —";
  sel.appendChild(blank);
  for (const p of PROVIDERS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    const has = !!getCred(p.id);
    opt.textContent = p.label + (has ? "" : " · no key");
    if (!has) opt.disabled = true;
    sel.appendChild(opt);
  }
}

function updateDebateCount() {
  const picks = collectSlotSelections();
  $("#debate-count").textContent = `${picks.length} selected`;
}
function collectSlotSelections() {
  const out = [];
  for (const s of debateSlots) {
    const provider = s.providerEl.value;
    const model = s.modelCombo.getValue();
    if (provider && model) out.push({ provider, model });
  }
  return out;
}

function openDebateEditor() {
  const c = activeChat();
  if (!c) return;
  migrateDebateConfig(c);
  buildDebatePickers();
  const slots = c.debate?.slots || [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const s = slots[i];
    if (!s) continue;
    debateSlots[i].providerEl.value = s.provider || "";
    debateSlots[i].modelCombo.setItems(modelsForProvider(s.provider));
    debateSlots[i].modelCombo.setValue(s.model || "");
    // Kick off a live fetch for any uncurated provider so the combobox shows
    // the full catalog (not the 51-item static fallback) once it arrives.
    if (s.provider && typeof fetchModelsForProvider === "function") {
      fetchModelsForProvider(s.provider).then(ids => {
        if (ids && debateSlots[i].providerEl.value === s.provider) {
          debateSlots[i].modelCombo.setItems(ids);
          debateSlots[i].modelCombo.setValue(s.model || "");
        }
      });
    }
  }
  updateDebateCount();
  $("#debate-bar").hidden = false;
  $("#debate-edit").hidden = false;
}

function renderDebateBar() {
  const c = activeChat();
  if (c) migrateDebateConfig(c);
  const bar = $("#debate-bar");
  const preview = $("#debate-preview");
  const btn = $("#debate-topbar-btn");
  const cfg = c?.debate;
  const on = !!(cfg && cfg.enabled && cfg.slots?.length >= 2);
  const hasDraft = !!(cfg && cfg.slots?.length);
  if (on) {
    preview.textContent = "On · " + cfg.slots.map(s => `${s.provider}:${s.model}`).join(" vs ");
    preview.classList.remove("empty");
    bar.hidden = false;
    if (btn) btn.querySelector("span").textContent = "⚔ Debate ✓";
  } else if (hasDraft) {
    preview.textContent = "Off · draft kept · " + cfg.slots.map(s => `${s.provider}:${s.model}`).filter(Boolean).join(" vs ");
    preview.classList.add("empty");
    bar.hidden = false;
    if (btn) btn.querySelector("span").textContent = "⚔ Debate";
  } else {
    preview.textContent = "Off — single model";
    preview.classList.add("empty");
    bar.hidden = true;
    if (btn) btn.querySelector("span").textContent = "⚔ Debate";
  }
  $("#debate-edit").hidden = true;
}

$("#debate-topbar-btn").addEventListener("click", openDebateEditor);
$("#debate-edit-btn").addEventListener("click", openDebateEditor);
$("#debate-cancel").addEventListener("click", () => { $("#debate-edit").hidden = true; renderDebateBar(); });
$("#debate-off").addEventListener("click", () => {
  const c = activeChat();
  if (!c) return;
  c.debate = { enabled: false, slots: [] };
  saveChats();
  renderDebateBar();
  renderTopbar();
  toast("Debate mode off");
});
$("#debate-save").addEventListener("click", () => {
  const c = activeChat();
  if (!c) return;
  const picks = collectSlotSelections();
  // De-dup on (provider, model).
  const seen = new Set();
  const unique = [];
  for (const p of picks) {
    const k = p.provider + "::" + p.model;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(p);
  }
  if (unique.length < 2) { toast("Pick at least 2 distinct (provider + model) slots"); return; }
  for (const p of unique) {
    if (!getCred(p.provider)) { toast(`Missing key for ${p.provider} — add it in Settings`); return; }
  }
  c.debate = { enabled: true, slots: unique.slice(0, 3) };
  saveChats();
  renderDebateBar();
  renderTopbar();
  toast(`Debate enabled · ${unique.length} models`);
});

/* Wrap render() so the debate bar updates with the rest of the chrome. */
const _origRender = render;
render = function () {
  _origRender();
  renderDebateBar();
};

/* ───────────── Single non-streaming call (vault-aware) ───────────── */
// Pull a retry-after delay (ms) from a Gemini-style 429 body or Retry-After
// header. Returns 0 when nothing usable is found.
function parseRetryDelayMs(headerVal, bodyText) {
  if (headerVal) {
    const n = Number(headerVal);
    if (Number.isFinite(n) && n > 0) return Math.ceil(n * 1000);
    const d = Date.parse(headerVal);
    if (!isNaN(d)) return Math.max(0, d - Date.now());
  }
  if (!bodyText) return 0;
  // Body sometimes arrives as `[{...}]`, sometimes as `{...}`.
  let payload;
  try { payload = JSON.parse(bodyText); } catch { return 0; }
  const root = Array.isArray(payload) ? payload[0] : payload;
  const details = root?.error?.details || [];
  for (const d of details) {
    if (d?.["@type"]?.includes("RetryInfo") && typeof d.retryDelay === "string") {
      const m = d.retryDelay.match(/^([\d.]+)s$/);
      if (m) return Math.ceil(parseFloat(m[1]) * 1000);
    }
  }
  // Fallback: "Please retry in 33.45s" / "33s" inside the message.
  const msg = root?.error?.message || "";
  const m = msg.match(/retry in ([\d.]+)\s*s/i);
  if (m) return Math.ceil(parseFloat(m[1]) * 1000);
  return 0;
}

// Detect "limit: 0" — model not available on the current plan/tier at all.
// Retrying won't help; surface immediately so the user picks another model.
function isHardZeroQuota(bodyText) {
  return /limit:\s*0\b/.test(bodyText || "");
}

const MAX_429_RETRIES = 2;
const MAX_429_WAIT_MS = 45_000;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

async function callModelOnce(providerId, model, messages, signal) {
  const cred = getCred(providerId);
  if (!cred) throw new Error(`No credential for provider "${providerId}"`);
  const url = state.proxyUrl.replace(/\/$/, "") + "/v1/chat/completions";
  const headers = {
    "Content-Type": "application/json",
    "Authorization": "Bearer " + cred.key,
    "X-Upstream": cred.url,
  };
  if (cred.strip) headers["X-Upstream-Strip"] = cred.strip;
  const body = JSON.stringify({ model, messages, stream: false });

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: "POST", headers, body, signal });
    if (res.ok) {
      const j = await res.json();
      return j.choices?.[0]?.message?.content || "";
    }
    const text = await res.text();
    if (res.status === 429 && attempt < MAX_429_RETRIES && !isHardZeroQuota(text)) {
      const wait = Math.min(parseRetryDelayMs(res.headers.get("retry-after"), text) || 2000, MAX_429_WAIT_MS);
      await sleep(wait, signal);
      continue;
    }
    if (res.status === 429 && isHardZeroQuota(text)) {
      throw new Error(`HTTP 429: model "${model}" is not available on your current plan (quota limit 0). Pick a different model — e.g. gemini-2.5-flash or gemini-2.0-flash-lite.`);
    }
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`);
  }
}

/* ───────────── Render helpers (debate transcript) ───────────── */
function slotLabel(s) { return `${s.provider} › ${s.model}`; }
function renderDebateTranscript(asst, body) {
  const t = asst.debate;
  if (!t) return;
  // Per-section fold state lives on the transcript itself so it survives the
  // many re-renders that happen while the debate streams. Each section folds
  // independently — Round 1, Round 2, and the Final Verdict are separate.
  t.folded = t.folded || {};
  const f = t.folded;

  const chev = `<span class="chev" aria-hidden="true">▾</span>`;
  const sec = (key, headLabel, inner, extraClass = "") => {
    const folded = !!f[key];
    return `<section class="debate-section ${extraClass}${folded ? " folded" : ""}" data-fold="${key}">
      <header class="round-head" role="button" aria-expanded="${folded ? "false" : "true"}" title="Click to collapse / expand">${chev}<span class="lbl">${headLabel}</span></header>
      <div class="round-body">${inner}</div>
    </section>`;
  };

  let html = '<div class="debate-transcript">';
  if (t.proposals?.length) {
    let inner = "";
    for (const p of t.proposals) {
      inner += `<div class="debate-voice"><div class="voice-head"><span class="who">${escHTML(slotLabel(p))}</span><span>${p.error ? "error" : "proposal"}</span></div><div class="voice-body md">${renderMarkdown(p.text || "")}</div></div>`;
    }
    html += sec("propose", "Round 1 · Propose", inner, "debate-round");
  }
  if (t.critiques?.length) {
    let inner = "";
    for (const c of t.critiques) {
      inner += `<div class="debate-voice"><div class="voice-head"><span class="who">${escHTML(slotLabel(c))}</span><span>${c.error ? "error" : "revised"}</span></div><div class="voice-body md">${renderMarkdown(c.text || "")}</div></div>`;
    }
    html += sec("critique", "Round 2 · Critique &amp; Revise", inner, "debate-round");
  }
  if (t.final) {
    const inner = `<div class="voice-body md">${renderMarkdown(t.final.text || "")}</div>`;
    html += sec("final", `Final Verdict · synthesised by ${escHTML(slotLabel(t.final))}`, inner, "debate-final");
  } else if (t.status) {
    // While the debate is in-flight there's nothing to fold yet — show a
    // status row in the same visual slot, but without a body or chevron.
    html += `<div class="debate-final"><div class="final-head status">${escHTML(t.status)}</div></div>`;
  }
  html += '</div>';
  body.innerHTML = html;
  body.classList.add("md");
  enhanceCodeBlocks(body);

  // Wire click-to-toggle on each section header. Re-attached on every render
  // because we replace innerHTML wholesale during streaming.
  body.querySelectorAll(".debate-section").forEach(sec => {
    const key = sec.getAttribute("data-fold");
    const head = sec.querySelector(".round-head");
    head.style.cursor = "pointer";
    head.addEventListener("click", () => {
      f[key] = !f[key];
      sec.classList.toggle("folded", !!f[key]);
      head.setAttribute("aria-expanded", f[key] ? "false" : "true");
      saveChats();
    });
  });
  scrollToBottom(false);
}

/* ───────────── Debate orchestration ───────────── */
async function runDebate(c, asst, wrap, body) {
  const slots = c.debate.slots;
  const sysPrompt = (c.systemPrompt || "").trim();
  const history = buildHistory(c.messages);
  if (sysPrompt) history.unshift({ role: "system", content: sysPrompt });

  asst.debate = { proposals: [], critiques: [], final: null, status: "Round 1 · proposing in parallel…" };
  asst.content = `[Debate · ${slots.map(slotLabel).join(" vs ")}]`;
  renderDebateTranscript(asst, body);

  const signal = abortController.signal;

  // ROUND 1 — propose in parallel.
  const r1 = await Promise.allSettled(slots.map(s => callModelOnce(s.provider, s.model, history, signal)));
  asst.debate.proposals = r1.map((r, i) => r.status === "fulfilled"
    ? { ...slots[i], text: r.value }
    : { ...slots[i], text: String(r.reason?.message || r.reason), error: true });
  asst.debate.status = "Round 2 · critiquing & revising…";
  renderDebateTranscript(asst, body);

  // ROUND 2 — each model sees the others' proposals and revises.
  const r2 = await Promise.allSettled(slots.map((s, i) => {
    const others = asst.debate.proposals
      .map((p, j) => i === j ? null : `### ${slotLabel(p)}\n${p.text}`)
      .filter(Boolean)
      .join("\n\n");
    const critiquePrompt = `You are participating in a multi-model debate. Below are the other participants' answers to the same question. Critique their reasoning, identify where you agree and disagree, then produce your REVISED answer. Be concrete; cite specific points.\n\n${others}`;
    const msgs = [
      ...history,
      { role: "assistant", content: asst.debate.proposals[i].text || "" },
      { role: "user", content: critiquePrompt },
    ];
    return callModelOnce(s.provider, s.model, msgs, signal);
  }));
  asst.debate.critiques = r2.map((r, i) => r.status === "fulfilled"
    ? { ...slots[i], text: r.value }
    : { ...slots[i], text: String(r.reason?.message || r.reason), error: true });
  asst.debate.status = "Synthesising final verdict…";
  renderDebateTranscript(asst, body);

  // FINAL — first slot synthesises a verdict acceptable to all.
  const judge = slots[0];
  const transcriptText = asst.debate.critiques
    .map(c2 => `### ${slotLabel(c2)} (revised)\n${c2.text}`)
    .join("\n\n");
  const finalPrompt = `You moderated a debate between ${slots.length} models on the question above. Below are each model's REVISED answers after seeing the others. Produce a single FINAL VERDICT that:\n\n1. States the consensus answer clearly.\n2. Notes any remaining disagreements and why.\n3. Is phrased so all participants would accept it.\n\nDebate transcript:\n\n${transcriptText}`;
  const finalMsgs = [
    ...history,
    { role: "user", content: finalPrompt },
  ];
  try {
    const finalText = await callModelOnce(judge.provider, judge.model, finalMsgs, signal);
    asst.debate.final = { ...judge, text: finalText };
    asst.debate.status = null;
    asst.content = finalText;
  } catch (e) {
    asst.debate.final = { ...judge, text: `Failed to synthesise verdict: ${e.message}`, error: true };
    asst.debate.status = null;
  }
  renderDebateTranscript(asst, body);
  saveChats();
  render();
}

/* ───────────── Hook into send() ───────────── */
const _origSend = send;
send = async function () {
  const c = activeChat();
  if (c) migrateDebateConfig(c);
  if (!c || !c.debate?.enabled || !(c.debate.slots?.length >= 2)) {
    return _origSend();
  }
  // Verify all slot creds resolve before kicking off the run.
  for (const s of c.debate.slots) {
    if (!getCred(s.provider)) {
      pushError(c, `Missing key for provider "${s.provider}". Open Settings → Credentials Vault to add one.`);
      render(); return;
    }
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
    c.title = "⚔ " + titleSrc.slice(0, 38) + (titleSrc.length > 38 ? "…" : "");
  }
  ta.value = ""; autosize(ta);
  clearAttachments();
  if (voiceListening) stopVoice();

  const asst = { id: newMsgId(), role: "assistant", model: "debate", content: "", ts: Date.now(), debate: { proposals: [], critiques: [], final: null } };
  c.messages.push(asst);
  saveChats(); render();

  const wrap = $("#messages").lastElementChild;
  const body = wrap.querySelector(".body");
  body.innerHTML = `<span class="typing"><span class="bars"><i></i><i></i><i></i></span> Debate kickoff</span>`;

  setStreaming(true, c.id);
  abortController = new AbortController();
  try {
    await runDebate(c, asst, wrap, body);
  } catch (err) {
    if (err.name === "AbortError") {
      asst.stopped = true;
      saveChats(); render();
    } else {
      asst.debate = asst.debate || {};
      asst.debate.status = "Debate failed: " + (err.message || String(err));
      renderDebateTranscript(asst, body);
      saveChats();
    }
  } finally {
    setStreaming(false);
    abortController = null;
  }
};

/* Re-run debate for an existing assistant slot at msgIndex. The slot is
   expected to already be present in c.messages (cleared by regenerateAt) so
   we just orchestrate against it. Used by the regenerate / edit handlers. */
async function regenerateDebateAt(c, msgIndex) {
  if (!c?.debate?.enabled || !(c.debate.slots?.length >= 2)) return;
  const asst = c.messages[msgIndex];
  if (!asst || asst.role !== "assistant") return;
  asst.debate = { proposals: [], critiques: [], final: null };
  asst.content = "";
  asst.model = "debate";
  saveChats(); render();
  const wrap = $("#messages").children[msgIndex];
  const body = wrap?.querySelector(".body");
  if (body) body.innerHTML = `<span class="typing"><span class="bars"><i></i><i></i><i></i></span> Debate kickoff</span>`;
  setStreaming(true, c.id);
  abortController = new AbortController();
  try {
    await runDebate(c, asst, wrap, body);
  } catch (err) {
    if (err.name === "AbortError") {
      asst.stopped = true;
      saveChats(); render();
    } else {
      asst.debate = asst.debate || {};
      asst.debate.status = "Debate failed: " + (err.message || String(err));
      if (body) renderDebateTranscript(asst, body);
      saveChats();
    }
  } finally {
    setStreaming(false);
    abortController = null;
  }
}
window.regenerateDebateAt = regenerateDebateAt;

/* When a new chat is created right after configuring a debate, the user
   expects the new chat to inherit that config — otherwise "+ New Chat"
   silently drops debate mode and the next question runs single-model. We
   keep storage per-chat (so each chat can still disable independently),
   we just seed the freshly created chat from whichever chat had debate
   enabled most recently. */
const _origNewChat = newChat;
newChat = function () {
  const inheritFrom = (state.chats || []).find(
    c => c.debate?.enabled && (c.debate.slots?.length >= 2)
  );
  _origNewChat();
  if (!inheritFrom) return;
  const c = activeChat();
  if (!c) return;
  c.debate = JSON.parse(JSON.stringify(inheritFrom.debate));
  saveChats();
  render();
};

/* Re-route renderMsg so saved debate transcripts re-render after reload. */
const _origRenderMsg = renderMsg;
renderMsg = function (m, i, c) {
  const wrap = _origRenderMsg(m, i, c);
  if (m.role === "assistant" && m.debate && (m.debate.proposals?.length || m.debate.critiques?.length || m.debate.final)) {
    const body = wrap.querySelector(".body");
    if (body) renderDebateTranscript(m, body);
  }
  return wrap;
};
