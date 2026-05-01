/* ───────────── ⌘K · Search palette ─────────────
   Substring search over chat titles + message bodies. Linear scan over
   state.chats — fine for localStorage scale (typically <1MB total). Hits
   surface a snippet ±60 chars around the match; Enter selects the chat
   and scrolls to the matched message via its DOM id. */

const sp = {
  dialog: null, input: null, list: null, count: null,
  results: [],
  active: 0,
  debounceT: 0,
};

function spInit() {
  sp.dialog = document.getElementById("search-palette");
  sp.input  = document.getElementById("sp-input");
  sp.list   = document.getElementById("sp-results");
  sp.count  = document.getElementById("sp-count");
  if (!sp.dialog) return;

  sp.input.addEventListener("input", () => {
    clearTimeout(sp.debounceT);
    sp.debounceT = setTimeout(spRun, 80);
  });
  sp.input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); spMove(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); spMove(-1); }
    else if (e.key === "Enter")   { e.preventDefault(); spOpenActive(); }
    else if (e.key === "Escape")  { e.preventDefault(); spClose(); }
  });
  sp.dialog.addEventListener("click", (e) => {
    // Click on the backdrop (the dialog itself, outside its content) closes.
    if (e.target === sp.dialog) spClose();
  });
}

function spOpen() {
  if (!sp.dialog) spInit();
  if (!sp.dialog) return;
  if (sp.dialog.open) return;
  sp.dialog.showModal();
  sp.input.value = "";
  sp.list.innerHTML = "";
  sp.count.textContent = "";
  sp.results = [];
  sp.active = 0;
  setTimeout(() => sp.input.focus(), 10);
}
function spClose() {
  if (!sp.dialog || !sp.dialog.open) return;
  sp.dialog.close();
}

function spRun() {
  const q = sp.input.value.trim().toLowerCase();
  sp.list.innerHTML = "";
  sp.results = [];
  sp.active = 0;
  if (!q) { sp.count.textContent = ""; return; }

  for (const c of state.chats) {
    const title = c.title || "New chat";
    const titleLc = title.toLowerCase();
    if (titleLc.includes(q)) {
      sp.results.push({ chatId: c.id, msgId: null, title, snippet: title, kind: "title" });
    }
    for (const m of c.messages) {
      if (m.role === "error") continue;
      const body = (m.content || "");
      const bodyLc = body.toLowerCase();
      const idx = bodyLc.indexOf(q);
      if (idx < 0) continue;
      const start = Math.max(0, idx - 60);
      const end   = Math.min(body.length, idx + q.length + 60);
      const pre   = start > 0 ? "…" : "";
      const post  = end < body.length ? "…" : "";
      sp.results.push({
        chatId: c.id,
        msgId:  m.id,
        title,
        snippet: pre + body.slice(start, end) + post,
        kind:   m.role,
      });
      if (sp.results.length >= 50) break;
    }
    if (sp.results.length >= 50) break;
  }

  sp.count.textContent = sp.results.length
    ? `${sp.results.length} hit${sp.results.length === 1 ? "" : "s"}`
    : "no matches";

  for (let i = 0; i < sp.results.length; i++) {
    const r = sp.results[i];
    const row = document.createElement("button");
    row.type = "button";
    row.className = "sp-row" + (i === 0 ? " active" : "");
    row.setAttribute("role", "option");
    row.innerHTML = `
      <div class="sp-row-title"></div>
      <div class="sp-row-snip"></div>
      <div class="sp-row-tag">${r.kind === "title" ? "title" : r.kind}</div>`;
    row.querySelector(".sp-row-title").textContent = r.title;
    row.querySelector(".sp-row-snip").innerHTML = spHighlight(r.snippet, q);
    row.addEventListener("click", () => { sp.active = i; spOpenActive(); });
    sp.list.appendChild(row);
  }
}

function spHighlight(text, q) {
  if (!q) return escHTML(text);
  const lc = text.toLowerCase();
  let out = "";
  let i = 0;
  while (i < text.length) {
    const j = lc.indexOf(q, i);
    if (j < 0) { out += escHTML(text.slice(i)); break; }
    out += escHTML(text.slice(i, j));
    out += '<mark>' + escHTML(text.slice(j, j + q.length)) + '</mark>';
    i = j + q.length;
  }
  return out;
}

function spMove(d) {
  if (!sp.results.length) return;
  sp.active = (sp.active + d + sp.results.length) % sp.results.length;
  const rows = sp.list.querySelectorAll(".sp-row");
  rows.forEach((r, i) => r.classList.toggle("active", i === sp.active));
  rows[sp.active]?.scrollIntoView({ block: "nearest" });
}

function spOpenActive() {
  const r = sp.results[sp.active];
  if (!r) return;
  spClose();
  if (state.activeId !== r.chatId) selectChat(r.chatId);
  if (r.msgId) {
    // selectChat re-renders synchronously; give the DOM a beat to settle.
    setTimeout(() => {
      const el = document.getElementById("msg-" + r.msgId);
      if (el) {
        el.scrollIntoView({ block: "center" });
        el.classList.add("flash");
        setTimeout(() => el.classList.remove("flash"), 1200);
      }
    }, 30);
  }
}

document.addEventListener("keydown", (e) => {
  // ⌘K / Ctrl+K opens. Don't intercept when the palette itself owns input.
  if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
    e.preventDefault();
    spOpen();
  }
});

window.spOpen = spOpen;
