/* ───────────── Render ───────────── */
function groupChats() {
  const now = Date.now();
  const day = 86400000;
  const groups = { "Pinned": [], "Today": [], "Yesterday": [], "Previous 7 Days": [], "Older": [] };
  for (const c of state.chats) {
    if (c.pinned) { groups["Pinned"].push(c); continue; }
    const age = now - (c.createdAt || now);
    if      (age < day)     groups["Today"].push(c);
    else if (age < 2 * day) groups["Yesterday"].push(c);
    else if (age < 8 * day) groups["Previous 7 Days"].push(c);
    else                    groups["Older"].push(c);
  }
  groups["Pinned"].sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));
  return groups;
}
// Persisted across renders so re-rendering the sidebar (e.g. after a chat
// is created or pinned) keeps groups folded the way the user left them.
const sidebarFolded = new Set();
function renderSidebar() {
  const list = $("#chats");
  list.innerHTML = "";
  const groups = groupChats();
  let any = false;
  let n = 0;
  for (const [label, items] of Object.entries(groups)) {
    if (items.length === 0) continue;
    any = true;
    const folded = sidebarFolded.has(label);
    const h = document.createElement("div");
    h.className = "chat-group-label" + (folded ? " folded" : "");
    h.innerHTML = `<span class="chev" aria-hidden="true">▾</span><span class="lbl"></span><span class="count">${items.length}</span>`;
    h.querySelector(".lbl").textContent = label;
    h.style.cursor = "pointer";
    h.setAttribute("role", "button");
    h.setAttribute("aria-expanded", folded ? "false" : "true");
    h.title = "Click to collapse / expand";
    h.addEventListener("click", () => {
      if (sidebarFolded.has(label)) sidebarFolded.delete(label);
      else sidebarFolded.add(label);
      renderSidebar();
    });
    list.appendChild(h);
    if (folded) continue;
    for (const c of items) {
      n++;
      const row = document.createElement("div");
      const isStreaming = c.id === streamingChatId;
      row.className = "chat-item"
        + (c.id === state.activeId ? " active" : "")
        + (c.pinned ? " pinned" : "")
        + (isStreaming ? " streaming" : "");
      row.setAttribute("role", "listitem");
      row.innerHTML = `
        <span class="num">${pad2(n)}</span>
        <span class="title"></span>
        <span class="stream-slot" aria-hidden="${isStreaming ? "false" : "true"}">${isStreaming ? `<span class="stream-dot" aria-label="Streaming" title="Streaming…"></span>` : ""}</span>
        <button class="icon-btn pin" aria-label="${c.pinned ? "Unpin" : "Pin"}" title="${c.pinned ? "Unpin" : "Pin"}">${c.pinned ? "★" : "☆"}</button>
        <button class="icon-btn del" aria-label="Delete" title="Delete">×</button>`;
      row.querySelector(".title").textContent = c.title || "New chat";
      row.querySelector(".pin").addEventListener("click", (e) => { e.stopPropagation(); togglePin(c.id); });
      row.querySelector(".del").addEventListener("click", (e) => { e.stopPropagation(); deleteChat(c.id); });
      row.addEventListener("click", () => selectChat(c.id));
      list.appendChild(row);
    }
  }
  if (!any) {
    const empty = document.createElement("div");
    empty.className = "chat-empty";
    empty.textContent = "// no chats yet";
    list.appendChild(empty);
  }
  $("#key-status").textContent = state.apiKey
    ? state.apiKey.slice(0, 6) + "…" + state.apiKey.slice(-4)
    : "—";
}
function renderTopbar() {
  const c = activeChat();
  topbarCombo.setValue(c?.model || state.defaultModel);
  const debateOn = !!(c?.debate?.enabled && c.debate.slots?.length >= 2);
  const modelSeg = document.getElementById("topbar-model-seg");
  if (modelSeg) modelSeg.hidden = debateOn;
  const msgs = c?.messages.filter(m => m.role !== "error") || [];
  $("#msg-count").innerHTML = `<b>${pad2(msgs.length)}</b> messages`;
  $("#hint-right").innerHTML = c
    ? `Streaming · <b>${escHTML(c.model)}</b>`
    : `Streaming · <b>NIM</b>`;
  let host = state.proxyUrl;
  try { host = new URL(state.proxyUrl).host; } catch {}
  let upstreamHost = state.upstream;
  try { upstreamHost = new URL(state.upstream).host; } catch {}
  $("#endpoint-label").innerHTML =
    `<span class="glyph"></span>${escHTML(host)} <span class="arrow">→</span> ${escHTML(upstreamHost)}`;
}

function renderEmpty() {
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.innerHTML = `
    <div class="epi"><span class="seg">SYS.READY</span> · awaiting input · No. <span class="num">001</span></div>
    <h2 class="head">What should we <span class="accent">build&nbsp;today?</span></h2>
    <p class="lead">
      Streaming via your local proxy. Type a thought below — responses appear here in real time, with full markdown, code, and table rendering.
      <em>Enter</em> sends; <em>Shift+Enter</em> breaks a line.
    </p>
    <div class="suggs"></div>`;
  const sg = empty.querySelector(".suggs");
  SUGGESTIONS.forEach((s, i) => {
    const b = document.createElement("button");
    b.className = "sugg";
    b.type = "button";
    b.innerHTML = `
      <div class="num">${pad3(i + 1)} · ${escHTML(s.cat)}</div>
      <div class="t"></div>
      <div class="sub"></div>`;
    b.querySelector(".t").textContent = s.t;
    b.querySelector(".sub").textContent = s.sub;
    b.addEventListener("click", () => { $("#input").value = s.m; autosize($("#input")); $("#input").focus(); });
    sg.appendChild(b);
  });
  return empty;
}

function renderMessages() {
  const box = $("#messages");
  box.innerHTML = "";
  const c = activeChat();
  if (!c || c.messages.length === 0) {
    box.appendChild(renderEmpty());
    return;
  }
  c.messages.forEach((m, i) => box.appendChild(renderMsg(m, i, c)));
  scrollToBottom(false);
}
function renderMsg(m, i, c) {
  const wrap = document.createElement("article");
  wrap.className = "msg " + m.role;
  if (m.collapsed) wrap.classList.add("collapsed");
  // Stable DOM id so ⌘K results can scroll into view by message id, and
  // edit/regen handlers can locate the wrapper after a re-render.
  if (!m.id) m.id = newMsgId();
  wrap.id = "msg-" + m.id;
  wrap.dataset.msgId = m.id;

  const meta = document.createElement("header");
  meta.className = "meta";
  // Click the header to fold/unfold this message. The chevron is a visual
  // affordance only — the whole header is the click target. State is persisted
  // on the message so collapses survive re-renders and saves.
  const chev = `<span class="chev" aria-hidden="true">▾</span>`;
  if (m.role === "error") {
    meta.innerHTML = `${chev}<span class="id">[ERR ${pad2(i+1)}]</span><span class="who">Request failed</span><span class="time">${fmtTime(m.ts || Date.now())}</span>`;
  } else {
    const role = m.role === "user" ? "USR" : "AST";
    const who  = m.role === "user" ? "You" : (c.model || "assistant");
    meta.innerHTML = `${chev}<span class="id">[${role} ${pad2(i+1)}]</span><span class="who">${escHTML(who)}</span><span class="time">${fmtTime(m.ts || Date.now())}</span>`;
  }
  meta.style.cursor = "pointer";
  meta.setAttribute("role", "button");
  meta.setAttribute("aria-expanded", m.collapsed ? "false" : "true");
  meta.title = "Click to collapse / expand";
  meta.addEventListener("click", () => {
    m.collapsed = !m.collapsed;
    wrap.classList.toggle("collapsed", !!m.collapsed);
    meta.setAttribute("aria-expanded", m.collapsed ? "false" : "true");
    saveChats();
  });
  wrap.appendChild(meta);

  if (m.role === "assistant" && m.reasoning) {
    wrap.appendChild(renderReasoning(m.reasoning));
  }

  const body = document.createElement("div");
  body.className = "body";
  if (m.role === "assistant") {
    body.classList.add("md");
    body.innerHTML = renderMarkdown(m.content || "");
    enhanceCodeBlocks(body);
    if (m.stopped) {
      const s = document.createElement("div");
      s.className = "stopped";
      s.textContent = "Generation stopped";
      body.appendChild(s);
    }
  } else if (m.role === "error") {
    body.textContent = m.content;
  } else {
    body.textContent = m.content;
  }
  wrap.appendChild(body);
  if (m.role === "assistant" && Array.isArray(m.images) && m.images.length) {
    const imgs = document.createElement("div");
    imgs.className = "gen-images";
    for (const im of m.images) {
      const el = document.createElement("img");
      el.src = `data:${im.mime};base64,${im.data}`;
      el.alt = "Generated image";
      imgs.appendChild(el);
    }
    wrap.appendChild(imgs);
  }
  // Hover-revealed actions row. Wired up by js/message-actions.js so this
  // file stays focused on rendering and the handlers can be revisited
  // independently.
  if (m.role !== "error" && typeof attachMessageActions === "function") {
    attachMessageActions(wrap, m, i, c);
  }
  return wrap;
}

function renderReasoning(text) {
  const det = document.createElement("details");
  det.className = "reasoning";
  // Approx token count — same heuristic models use, ÷ 4 chars/token.
  const approx = Math.max(1, Math.round((text || "").length / 4));
  det.innerHTML = `
    <summary><span>Thinking</span><span class="rcount">${approx} tokens · click to expand</span></summary>
    <div class="rbody"></div>`;
  det.querySelector(".rbody").textContent = text;
  return det;
}

function renderSysPromptBar() {
  const c = activeChat();
  const preview = $("#sysprompt-preview");
  const bar = $("#sysprompt-bar");
  const topBtn = $("#sysprompt-topbar-btn");
  const sp = (c && c.systemPrompt || "").trim();
  if (sp) {
    preview.textContent = sp;
    preview.classList.remove("empty");
    bar.hidden = false;
    if (topBtn) topBtn.querySelector("span").textContent = "Sys ✓";
  } else {
    preview.textContent = "";
    preview.classList.add("empty");
    bar.hidden = true;
    if (topBtn) topBtn.querySelector("span").textContent = "+ Sys";
  }
  // Always close the editor when re-rendering — it's modal-ish.
  $("#sysprompt-edit").hidden = true;
}

function openSysPromptEditor() {
  const c = activeChat();
  if (!c) return;
  const bar = $("#sysprompt-bar");
  const ed = $("#sysprompt-edit");
  const ta = $("#sysprompt-text");
  bar.hidden = false;
  ta.value = c.systemPrompt || "";
  $("#sysprompt-charcount").textContent = (ta.value.length) + " chars";
  ed.hidden = false;
  setTimeout(() => ta.focus(), 30);
}
$("#sysprompt-edit-btn").addEventListener("click", openSysPromptEditor);
$("#sysprompt-topbar-btn").addEventListener("click", openSysPromptEditor);
$("#sysprompt-text").addEventListener("input", (e) => {
  $("#sysprompt-charcount").textContent = (e.target.value.length) + " chars";
});
$("#sysprompt-cancel").addEventListener("click", () => { $("#sysprompt-edit").hidden = true; });
$("#sysprompt-clear").addEventListener("click", () => { $("#sysprompt-text").value = ""; $("#sysprompt-charcount").textContent = "0 chars"; });
$("#sysprompt-save").addEventListener("click", () => {
  const c = activeChat();
  if (!c) return;
  c.systemPrompt = $("#sysprompt-text").value;
  saveChats();
  renderSysPromptBar();
  toast(c.systemPrompt.trim() ? "System prompt saved" : "System prompt cleared");
});

function render() {
  renderSidebar();
  renderTopbar();
  renderSysPromptBar();
  renderMessages();
  syncComposerButtons();
}
function scrollToBottom(smooth = true) {
  const w = $("#messages-wrap");
  w.scrollTo({ top: w.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}
