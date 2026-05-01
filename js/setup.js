/* ───────────── Setup screen ───────────── */
let setupCombo, topbarCombo;
function initCombos() {
  setupCombo = makeCombobox("#setup .combo", {
    onCommit: (v) => {
      // mirror picked default model into topbar combo for new chats
    },
  });
  topbarCombo = makeCombobox("#main .combo", {
    onCommit: (v) => {
      const c = activeChat();
      if (c) { c.model = v; saveChats(); $("#hint-right").innerHTML = `Streaming · <b>${escHTML(v)}</b>`; }
      state.defaultModel = v;
      store.setItem(DEFAULT_MODEL_KEY, v);
    },
  });
}
function showSetup(allowCancel = false) {
  $("#app").hidden = true;
  $("#setup").hidden = false;
  $("#api-key").value   = state.apiKey;
  $("#proxy-url").value = state.proxyUrl;
  syncUpstreamInputs(state.upstream);
  applyProviderModels($("#upstream-preset").value);
  setupCombo.setValue(state.defaultModel);
  if (typeof renderVaultList === "function") {
    renderVaultList();
    renderVaultProviderSelect();
    bindVaultUI();
  }
  $("#setup-cancel").hidden = !allowCancel;
  setTimeout(() => $("#api-key").focus(), 80);
}

function syncUpstreamInputs(url) {
  const sel = $("#upstream-preset");
  const txt = $("#upstream-url");
  const match = PROVIDERS.find(p => p.url === url);
  if (match) {
    sel.value = match.id;
    txt.value = match.url;
    txt.disabled = false;
  } else {
    sel.value = "custom";
    txt.value = url || "";
    txt.disabled = false;
  }
}
// Pick the model list to show in SYS.0x03 for a given provider id. Each
// provider scopes its own catalog so picking "Google Gemini" only shows
// Gemini ids, "OpenAI" only shows OpenAI ids, etc. NVIDIA NIM is the one
// exception: it has no curated list and instead pulls live ids from
// /v1/models (with the static MODELS array as a fallback). Custom or
// unrecognised providers fall back to NIM as a sensible default.
function modelsForProvider(id) {
  // Live per-provider catalog wins when present — fetched via the vault key
  // when the slot's provider was selected. Lets the Debate panel show
  // NVIDIA's full catalog even if the main upstream is something else.
  if (typeof MODELS_LIVE_BY_PROVIDER === "object" && MODELS_LIVE_BY_PROVIDER && MODELS_LIVE_BY_PROVIDER[id]) {
    return MODELS_LIVE_BY_PROVIDER[id];
  }
  const p = PROVIDERS.find(x => x.id === id);
  if (p && p.models && p.models.length) return p.models;
  if (p && p.id !== "nvidia") return [];
  return getModels();
}
function applyProviderModels(id) {
  if (setupCombo) setupCombo.setItems(modelsForProvider(id));
}

$("#upstream-preset").addEventListener("change", () => {
  const id = $("#upstream-preset").value;
  applyProviderModels(id);
  if (id === "custom") {
    $("#upstream-url").focus();
    return;
  }
  const p = PROVIDERS.find(x => x.id === id);
  if (p) $("#upstream-url").value = p.url;
});
$("#upstream-url").addEventListener("input", () => {
  const url = $("#upstream-url").value.trim();
  const match = PROVIDERS.find(p => p.url === url);
  $("#upstream-preset").value = match ? match.id : "custom";
});

// Resolve the strip directive for a given (preset id, url) pair. Custom URLs
// never strip; preset URLs honor their declared `strip` field.
function resolveUpstreamStrip(presetId, url) {
  if (presetId === "custom") return "";
  const p = PROVIDERS.find(x => x.id === presetId);
  if (!p) return "";
  if (p.url !== url) return "";   // user edited the URL — treat as custom
  return p.strip || "";
}
function hideSetup() {
  $("#setup").hidden = true;
  $("#app").hidden = false;
}

$("#setup-start").addEventListener("click", () => {
  const k = $("#api-key").value.trim();
  if (!k) { $("#api-key").focus(); toast("API key required"); return; }
  const m = setupCombo.getValue();
  if (!m) { $("#model-select").focus(); toast("Pick or type a model"); return; }
  const upstream = ($("#upstream-url").value || "").trim() || DEFAULT_UPSTREAM;
  if (!/^https?:\/\/\S+/.test(upstream)) {
    $("#upstream-url").focus(); toast("Upstream must be a http(s) URL"); return;
  }
  const upstreamStrip = resolveUpstreamStrip($("#upstream-preset").value, upstream);
  const upstreamChanged = upstream !== state.upstream || upstreamStrip !== state.upstreamStrip;
  const prevDefault = state.defaultModel;
  state.apiKey        = k;
  state.proxyUrl      = $("#proxy-url").value.trim() || DEFAULT_PROXY;
  state.upstream      = upstream;
  state.upstreamStrip = upstreamStrip;
  state.defaultModel  = m;
  store.setItem(KEY_KEY, state.apiKey);
  store.setItem(PROXY_KEY, state.proxyUrl);
  store.setItem(UPSTREAM_KEY, state.upstream);
  store.setItem(UPSTREAM_STRIP_KEY, state.upstreamStrip);
  store.setItem(DEFAULT_MODEL_KEY, state.defaultModel);
  // Mirror the legacy single-key field into the vault under the matching
  // provider id so debate mode can always find it.
  const presetId = $("#upstream-preset").value;
  if (presetId && presetId !== "custom") {
    setCred(presetId, { url: upstream, key: k, strip: upstreamStrip });
  } else {
    setCred("custom", { url: upstream, key: k, strip: upstreamStrip });
  }
  // Remember the last model used per provider so re-selecting that vault
  // entry can auto-pick it instead of leaving a stale id from another provider.
  try {
    const raw = store.getItem("nvchat.modelByProvider");
    const map = raw ? JSON.parse(raw) : {};
    map[presetId || "custom"] = m;
    store.setItem("nvchat.modelByProvider", JSON.stringify(map));
  } catch {}
  // If the default model changed, sync any chat that was still using the
  // old default — matches the user expectation that "set my model" applies
  // to what's open right now, not just future chats.
  if (m !== prevDefault) {
    state.chats.forEach(c => { if (!c.model || c.model === prevDefault) c.model = m; });
    saveChats();
  }
  if (state.chats.length === 0) newChat();
  hideSetup();
  render();
  pingProxy();
  if (upstreamChanged) MODELS_LIVE = null;
  fetchModels();
  fetchAllProviderModels();
  toast("Session initialized");
});
$("#setup-cancel").addEventListener("click", () => hideSetup());
$("#setup-reset").addEventListener("click", () => {
  if (!confirm("Reset will erase your saved API key, model, proxy URL, upstream, and all chats on this device. Continue?")) return;
  for (const k of [KEY_KEY, PROXY_KEY, UPSTREAM_KEY, UPSTREAM_STRIP_KEY, DEFAULT_MODEL_KEY, STORAGE_KEY]) store.removeItem(k);
  state.apiKey = "";
  state.proxyUrl = DEFAULT_PROXY;
  state.upstream = DEFAULT_UPSTREAM;
  state.upstreamStrip = "";
  state.chats = [];
  state.activeId = null;
  $("#api-key").value = "";
  $("#proxy-url").value = state.proxyUrl;
  syncUpstreamInputs(state.upstream);
  setupCombo.setValue("");
  toast("Reset · all local data cleared");
});
$("#settings-link").addEventListener("click", (e) => { e.preventDefault(); showSetup(true); });
$("#settings-btn").addEventListener("click", () => showSetup(true));

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#setup").hidden && !$("#setup-cancel").hidden) {
    hideSetup();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === "," && !$("#app").hidden) {
    e.preventDefault();
    showSetup(true);
  }
});
