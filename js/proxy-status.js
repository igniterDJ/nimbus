/* ───────────── Live model catalog ─────────────
   Pull /v1/models from the configured upstream so the combobox reflects what's
   actually available right now. Falls back to the curated MODELS list when the
   request fails (no key yet, gated endpoint, offline, CORS, etc.). Updates both
   comboboxes in place. */
// Match the configured upstream URL back to a known provider id. Used to
// decide which curated list (if any) the comboboxes should show. Tolerant of
// trailing slashes and case so a slightly-edited NVIDIA URL still resolves
// to the live /v1/models path instead of falling back to the static catalog.
function providerIdForUpstream(url) {
  const norm = (url || "").trim().replace(/\/+$/, "").toLowerCase();
  const p = PROVIDERS.find(x => x.url.replace(/\/+$/, "").toLowerCase() === norm);
  return p ? p.id : "custom";
}

// Per-provider live model catalogs. Populated by fetchModelsForProvider()
// using each provider's vault credential. Lets the Debate slot show NVIDIA's
// full live catalog even when the main page upstream is set to a different
// provider (Gemini, OpenAI, etc.).
const MODELS_LIVE_BY_PROVIDER = {};

async function fetchModelsForProvider(providerId) {
  const p = PROVIDERS.find(x => x.id === providerId);
  if (!p) return null;
  // Providers with a curated list don't need a live fetch — the curated list
  // is the source of truth (and is what the dropdown should show).
  if (p.models && p.models.length) return null;
  const cred = (typeof getCred === "function") ? getCred(providerId) : null;
  if (!cred || !cred.key) return null;
  const url = state.proxyUrl.replace(/\/$/, "") + "/v1/models";
  try {
    const headers = {
      "Authorization": "Bearer " + cred.key,
      "Accept": "application/json",
      "X-Upstream": cred.url || p.url,
    };
    const strip = cred.strip || p.strip || "";
    if (strip) headers["X-Upstream-Strip"] = strip;
    const res = await fetch(url, { method: "GET", headers });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = await res.json();
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const ids = (j.data || []).map(m => m && m.id).filter(x => typeof x === "string" && !UUID_RE.test(x));
    if (!ids.length) throw new Error("empty model list");
    ids.sort((a, b) => a.localeCompare(b));
    MODELS_LIVE_BY_PROVIDER[providerId] = ids;
    // Mirror into the global slot too, so the main combo picks it up when
    // state.upstream points at this provider.
    if (providerId === providerIdForUpstream(state.upstream)) {
      MODELS_LIVE = ids;
      refreshComboItems();
    }
    return ids;
  } catch (e) {
    console.warn(`Live model fetch for ${providerId} failed:`, e);
    return null;
  }
}

// Fire a live /v1/models fetch in parallel for every provider that has a
// vault credential and no curated list. Called on boot so the Debate panel
// (and any other per-provider combobox) has full catalogs ready the moment
// the user opens it, instead of waiting for the lazy on-pick fetch.
async function fetchAllProviderModels() {
  if (typeof configuredProviderIds !== "function") return;
  const ids = configuredProviderIds();
  await Promise.all(ids.map(id => fetchModelsForProvider(id).catch(() => null)));
  // Once everything's in, nudge any open debate slots so they re-pull from
  // MODELS_LIVE_BY_PROVIDER. Safe no-op if the editor isn't open.
  if (typeof debateSlots !== "undefined" && Array.isArray(debateSlots)) {
    for (const slot of debateSlots) {
      const pid = slot.providerEl?.value;
      if (!pid) continue;
      const live = MODELS_LIVE_BY_PROVIDER[pid];
      if (live) {
        const cur = slot.modelCombo.getValue();
        slot.modelCombo.setItems(live);
        if (cur) slot.modelCombo.setValue(cur);
      }
    }
  }
}

async function fetchModels() {
  if (!state.apiKey) return;
  // Only NVIDIA NIM uses the live /v1/models catalog — every other provider
  // ships a curated list, so a live fetch would just dump that provider's
  // entire (often huge) catalog into the combobox and break per-provider
  // scoping. Skip the network call in that case.
  const presetId = providerIdForUpstream(state.upstream);
  if (presetId !== "nvidia") {
    refreshComboItems();
    const mc = document.getElementById("modelcount-1");
    if (mc) mc.textContent = (modelsForProvider(presetId).length) + "";
    return;
  }
  const url = state.proxyUrl.replace(/\/$/, "") + "/v1/models";
  try {
    const headers = {
      "Authorization": "Bearer " + state.apiKey,
      "Accept": "application/json",
      "X-Upstream": state.upstream,
    };
    if (state.upstreamStrip) headers["X-Upstream-Strip"] = state.upstreamStrip;
    const res = await fetch(url, { method: "GET", headers });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = await res.json();
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const ids = (j.data || []).map(m => m && m.id).filter(x => typeof x === "string" && !UUID_RE.test(x));
    if (!ids.length) throw new Error("empty model list");
    ids.sort((a, b) => a.localeCompare(b));
    MODELS_LIVE = ids;
    refreshComboItems();
    const mc = document.getElementById("modelcount-1");
    if (mc) mc.textContent = ids.length + "";
  } catch (e) {
    // Fall back to the static MODELS list and surface why — silent failure
    // here is what makes "I only see 51 models" hard to debug.
    console.warn("Live model fetch failed:", e);
    refreshComboItems();
    const mc = document.getElementById("modelcount-1");
    if (mc) mc.textContent = MODELS.length + " (fallback)";
    if (typeof toast === "function") toast("Live model list unavailable — using fallback. Check API key. (" + (e.message || e) + ")");
  }
}

// Refresh both comboboxes against the currently configured provider so they
// only show that provider's models. The setup combo follows the dropdown
// selection (which may differ from the saved upstream while editing), so
// we keep its items in sync via applyProviderModels() on change events and
// just re-apply here based on the active state.upstream.
function refreshComboItems() {
  const presetId = providerIdForUpstream(state.upstream);
  const items = modelsForProvider(presetId);
  if (setupCombo)  setupCombo.setItems(items);
  if (topbarCombo) topbarCombo.setItems(items);
}

/* ───────────── Proxy health ───────────── */
async function pingProxy() {
  const url = state.proxyUrl.replace(/\/$/, "") + "/v1/chat/completions";
  const dot = $("#proxy-dot");
  const txt = $("#proxy-status");
  try {
    const res = await fetch(url, { method: "OPTIONS" });
    if (res.ok || res.status === 204) {
      dot.classList.remove("bad");
      txt.classList.remove("bad");
      txt.textContent = "online";
    } else {
      dot.classList.add("bad");
      txt.classList.add("bad");
      txt.textContent = "HTTP " + res.status;
    }
  } catch {
    dot.classList.add("bad");
    txt.classList.add("bad");
    txt.textContent = "offline";
  }
}
