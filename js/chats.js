/* ───────────── Chats CRUD ───────────── */
function newChat() {
  const c = { id: uid(), title: "New chat", model: state.defaultModel, messages: [], createdAt: Date.now() };
  state.chats.unshift(c);
  state.activeId = c.id;
  saveChats(); render();
  const ta = $("#input");
  ta.disabled = false;
  ta.removeAttribute("disabled");
  setTimeout(() => ta.focus(), 30);
}
function deleteChat(id) {
  const c = state.chats.find(x => x.id === id);
  if (!c) return;
  if (!confirm(`Delete "${c.title || "this chat"}"? This can't be undone.`)) return;
  state.chats = state.chats.filter(c => c.id !== id);
  if (state.activeId === id) {
    state.activeId = state.chats[0]?.id || null;
    if (!state.activeId) newChat();
  }
  saveChats(); render();
}
function togglePin(id) {
  const c = state.chats.find(x => x.id === id);
  if (!c) return;
  c.pinned = !c.pinned;
  if (c.pinned) c.pinnedAt = Date.now();
  saveChats(); render();
  toast(c.pinned ? "Pinned" : "Unpinned");
}
function selectChat(id) {
  state.activeId = id;
  saveChats(); render();
  const ta = $("#input");
  ta.disabled = false;
  ta.removeAttribute("disabled");
  setTimeout(() => ta.focus(), 30);
}
$("#new-chat").addEventListener("click", () => newChat());

/* Fork a chat at a given message: clones msgs[0..msgIndex], re-mints ids
   (so per-message search results don't collide across chats), copies the
   sysprompt / model / debate config, and selects the new chat. */
function branchChatAt(srcId, msgIndex) {
  const src = state.chats.find(x => x.id === srcId);
  if (!src) return null;
  const slice = src.messages.slice(0, msgIndex + 1);
  const originalMsgId = slice[msgIndex]?.id;
  const cloned = JSON.parse(JSON.stringify(slice));
  for (const m of cloned) m.id = newMsgId();
  const c = {
    id: uid(),
    title: "↳ " + (src.title || "New chat"),
    model: src.model,
    messages: cloned,
    createdAt: Date.now(),
    parentChatId: srcId,
    branchedFromMsgId: originalMsgId || null,
    systemPrompt: src.systemPrompt || "",
  };
  if (src.debate) c.debate = JSON.parse(JSON.stringify(src.debate));
  state.chats.unshift(c);
  selectChat(c.id);
  saveChats(); render();
  return c.id;
}
window.branchChatAt = branchChatAt;
