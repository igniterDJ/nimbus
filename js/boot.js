/* ───────────── Boot ───────────── */
loadState();
initCombos();

const mc = document.getElementById("modelcount-1");
if (mc) mc.textContent = MODELS.length + "";

if (!state.apiKey) {
  showSetup(false);
} else {
  if (state.chats.length === 0) newChat();
  hideSetup();
  render();
  pingProxy();
  fetchModels();
  // Pre-warm live catalogs for every provider with a saved key so the Debate
  // panel shows full lists the instant it opens.
  fetchAllProviderModels();
  toast("Session resumed · key restored from memory");
}
setInterval(pingProxy, 8000);
