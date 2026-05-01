/* ───────────── Per-message actions row (T1.1 / T1.2 / T1.3 / T1.5) ─────────────
   Hover-revealed strip of small mono buttons under each non-error message.
   Hosted by render.js via attachMessageActions(wrap, m, i, c). */

function copyToClipboard(text) {
  // navigator.clipboard requires a secure context (https or localhost). We
  // run from file:// during development, so fall back to a hidden textarea
  // + execCommand which works there too.
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  return fallbackCopy(text);
}
function fallbackCopy(text) {
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      resolve();
    } catch (e) { reject(e); }
  });
}

function actionsBtn(label, title, onClick, extraClass = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "msg-action " + extraClass;
  b.textContent = label;
  b.title = title;
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
  return b;
}

function attachMessageActions(wrap, m, i, c) {
  const row = document.createElement("div");
  row.className = "msg-actions";

  // Copy — always available.
  row.appendChild(actionsBtn("Copy", "Copy message text", async () => {
    try { await copyToClipboard(m.content || ""); toast("Copied"); }
    catch { toast("Copy failed"); }
  }));

  if (m.role === "user") {
    row.appendChild(actionsBtn("Edit", "Edit and resend", () => {
      if (streamingChatId) { toast("Wait for the current response to finish"); return; }
      openEditor(wrap, m, i, c);
    }));
  }

  if (m.role === "assistant") {
    // Regenerate split: ↻ same model, caret opens the model picker.
    const regen = actionsBtn("↻ Regen", "Regenerate with the same model", () => {
      if (streamingChatId) { toast("Wait for the current response to finish"); return; }
      regenerateAt(c, i);
    });
    row.appendChild(regen);
    const caret = actionsBtn("▾", "Regenerate with a different model", (e) => {
      if (streamingChatId) { toast("Wait for the current response to finish"); return; }
      openModelPicker(caret, c, i);
    }, "msg-action-caret");
    row.appendChild(caret);
    if (streamingChatId === c.id && i === c.messages.length - 1) {
      // The active streaming message gets a per-message Stop that wires to
      // the same abortController as the global #stop-btn. The global button
      // stays visible; both call abort() on the same controller.
      row.appendChild(actionsBtn("■ Stop", "Stop generating", () => {
        abortController?.abort();
      }, "msg-action-stop"));
    } else {
      // Disable regen while streaming this chat — re-rendered each tick.
      if (streamingChatId === c.id) {
        regen.disabled = true;
        caret.disabled = true;
      }
    }
  }

  // Branch — any message.
  row.appendChild(actionsBtn("⑂ Branch", "Branch a new chat from here", () => {
    branchChatAt(c.id, i);
    toast("Branched");
  }));

  // Delete — always available, with a simple confirm.
  row.appendChild(actionsBtn("Delete", "Delete this message", () => {
    if (streamingChatId === c.id) { toast("Wait for the current response to finish"); return; }
    if (!confirm("Delete this message?")) return;
    const idx = c.messages.findIndex(x => x.id === m.id);
    if (idx >= 0) c.messages.splice(idx, 1);
    saveChats(); render();
  }, "msg-action-danger"));

  wrap.appendChild(row);
}

/* ───────────── T1.1 Edit + resend ───────────── */
function openEditor(wrap, m, i, c) {
  const body = wrap.querySelector(":scope > .body");
  if (!body) return;
  const ta = document.createElement("textarea");
  ta.className = "msg-edit-area";
  ta.value = m.content || "";
  ta.rows = Math.max(2, Math.min(20, (m.content || "").split("\n").length + 1));

  const bar = document.createElement("div");
  bar.className = "msg-edit-bar";
  const cancel = document.createElement("button");
  cancel.type = "button"; cancel.className = "msg-action"; cancel.textContent = "Cancel";
  const save = document.createElement("button");
  save.type = "button"; save.className = "msg-action msg-action-primary"; save.textContent = "Save & resend";

  const prev = body.cloneNode(true);
  body.replaceWith(ta);
  wrap.insertBefore(bar, ta.nextSibling);
  bar.appendChild(cancel); bar.appendChild(save);
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 30);

  function restore() {
    ta.replaceWith(prev);
    bar.remove();
  }
  cancel.addEventListener("click", restore);
  save.addEventListener("click", () => {
    if (streamingChatId) { toast("Wait for the current response to finish"); return; }
    const next = ta.value;
    m.content = next;
    m.editedAt = Date.now();
    // If this is the first user message, mirror the title-derivation in
    // chats.js / send() — the chat title tracks the opening turn.
    const firstUserIdx = c.messages.findIndex(x => x.role === "user");
    if (firstUserIdx === i) {
      const head = next.trim();
      c.title = (c.debate?.enabled ? "⚔ " : "") + head.slice(0, 40) + (head.length > 40 ? "…" : "");
    }
    // Drop everything after this user turn, then push a fresh assistant slot
    // and stream into it. regenerateAt handles the slot + dispatch.
    c.messages.splice(i + 1);
    const isDebate = !!(c.debate?.enabled && c.debate.slots?.length >= 2);
    const asst = { id: newMsgId(), role: "assistant", content: "", ts: Date.now() };
    if (isDebate) { asst.debate = { proposals: [], critiques: [], final: null }; asst.model = "debate"; }
    c.messages.push(asst);
    saveChats(); render();
    if (isDebate && typeof regenerateDebateAt === "function") {
      regenerateDebateAt(c, i + 1);
    } else {
      streamIntoExisting(c, i + 1);
    }
  });
}

/* ───────────── T1.2 Model picker for regenerate ───────────── */
let openPickerEl = null;
function closePicker() {
  if (openPickerEl) { openPickerEl.remove(); openPickerEl = null; document.removeEventListener("mousedown", onDocPickerDown, true); }
}
function onDocPickerDown(e) {
  if (openPickerEl && !openPickerEl.contains(e.target)) closePicker();
}
function openModelPicker(anchor, c, i) {
  closePicker();
  const pop = document.createElement("div");
  pop.className = "msg-model-picker";
  pop.innerHTML = `
    <div class="msg-model-search">
      <input type="text" placeholder="Regen with model…" autocomplete="off" spellcheck="false">
    </div>
    <div class="msg-model-list"></div>`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, r.left) + "px";
  pop.style.top  = (r.bottom + 4) + "px";

  const input = pop.querySelector("input");
  const list = pop.querySelector(".msg-model-list");
  function render(q) {
    const f = q
      ? MODELS.filter(m => m.toLowerCase().includes(q.toLowerCase()))
      : MODELS.slice();
    list.innerHTML = "";
    f.slice(0, 60).forEach(m => {
      const it = document.createElement("div");
      it.className = "msg-model-item";
      it.textContent = m;
      it.addEventListener("mousedown", (e) => {
        e.preventDefault();
        closePicker();
        regenerateAt(c, i, m);
      });
      list.appendChild(it);
    });
    if (q && !MODELS.includes(q)) {
      const it = document.createElement("div");
      it.className = "msg-model-item custom";
      it.textContent = "+ Use custom: " + q;
      it.addEventListener("mousedown", (e) => {
        e.preventDefault();
        closePicker();
        regenerateAt(c, i, q);
      });
      list.insertBefore(it, list.firstChild);
    }
  }
  render("");
  input.addEventListener("input", () => render(input.value.trim()));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closePicker(); }
    else if (e.key === "Enter") {
      const first = list.querySelector(".msg-model-item");
      if (first) { closePicker(); regenerateAt(c, i, first.textContent.replace(/^\+ Use custom: /, "")); }
    }
  });
  setTimeout(() => input.focus(), 20);
  openPickerEl = pop;
  document.addEventListener("mousedown", onDocPickerDown, true);
}
window.attachMessageActions = attachMessageActions;
