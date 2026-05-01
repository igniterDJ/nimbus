/* ───────────── Credentials Vault ─────────────
   Per-provider {url, key, strip} stored in state.credentials. The Setup
   screen exposes one row per saved provider plus an "+ Add" form. The
   single-key fields (#api-key + upstream selectors at the top of Setup)
   continue to drive the *default* credential — i.e. the one used by normal
   single-model chats. The vault is only required for Debate mode where two
   or more providers must be reachable in the same turn. */

function providerById(id) {
  return PROVIDERS.find(p => p.id === id) || null;
}
function maskKey(k) {
  if (!k) return "—";
  if (k.length <= 10) return k.slice(0, 2) + "…" + k.slice(-2);
  return k.slice(0, 6) + "…" + k.slice(-4);
}

function renderVaultList() {
  const host = $("#vault-list");
  if (!host) return;
  host.innerHTML = "";
  const ids = Object.keys(state.credentials);
  if (!ids.length) {
    const empty = document.createElement("div");
    empty.className = "vault-empty";
    empty.textContent = "No credentials saved yet — add one below.";
    host.appendChild(empty);
    return;
  }
  const activePresetId = $("#upstream-preset")?.value;
  const activeUrl = ($("#upstream-url")?.value || "").trim();
  for (const id of ids) {
    const p = providerById(id);
    const cred = state.credentials[id];
    const row = document.createElement("div");
    row.className = "vault-row";
    const isActive = activePresetId === id && (!cred.url || cred.url === activeUrl);
    if (isActive) row.classList.add("active");
    row.title = `Click to use ${p?.label || id} for this session`;
    row.innerHTML = `
      <span class="vault-provider">${escHTML(p ? p.label : id)}</span>
      <span class="vault-url">${escHTML(cred.url || (p?.url || ""))}</span>
      <span class="vault-key">${escHTML(maskKey(cred.key))}</span>
      <button type="button" class="vault-del" data-id="${escHTML(id)}" title="Remove">×</button>`;
    row.addEventListener("click", (e) => {
      if (e.target.closest(".vault-del")) return;
      selectVaultCred(id);
    });
    row.querySelector(".vault-del").addEventListener("click", (e) => {
      e.stopPropagation();
      if (!confirm(`Remove credential for ${p?.label || id}?`)) return;
      delCred(id);
      renderVaultList();
      renderVaultProviderSelect();
      toast("Credential removed");
    });
    host.appendChild(row);
  }
}

function selectVaultCred(id) {
  const p = providerById(id);
  const cred = state.credentials[id];
  if (!cred) return;
  const url = cred.url || (p ? p.url : "");
  const presetSel = $("#upstream-preset");
  if (presetSel) {
    const hasOption = Array.from(presetSel.options).some(o => o.value === id);
    presetSel.value = hasOption ? id : "custom";
    presetSel.dispatchEvent(new Event("change"));
  }
  const urlInput = $("#upstream-url");
  if (urlInput) urlInput.value = url;
  const keyInput = $("#api-key");
  if (keyInput) keyInput.value = cred.key || "";
  // Auto-pick a model that belongs to this provider: prefer the one the user
  // last initialized with under this provider id, otherwise fall back to the
  // first item in the provider's catalog. Avoids carrying a stale id from a
  // different provider into Initialize.
  if (typeof setupCombo !== "undefined" && setupCombo?.setValue) {
    let picked = "";
    try {
      const raw = store.getItem("nvchat.modelByProvider");
      const map = raw ? JSON.parse(raw) : {};
      if (map && typeof map[id] === "string") picked = map[id];
    } catch {}
    if (!picked && typeof modelsForProvider === "function") {
      const list = modelsForProvider(id) || [];
      if (list.length) picked = list[0];
    }
    setupCombo.setValue(picked || "");
  }
  renderVaultList();
  toast(`${p?.label || id} selected${cred.key ? "" : " — paste a key"}`);
}

function renderVaultProviderSelect() {
  const sel = $("#vault-add-provider");
  if (!sel) return;
  sel.innerHTML = "";
  for (const p of PROVIDERS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.label + (state.credentials[p.id] ? " · saved" : "");
    sel.appendChild(opt);
  }
}

let _vaultBound = false;
function bindVaultUI() {
  const addBtn = $("#vault-add-btn");
  if (!addBtn || _vaultBound) return;
  _vaultBound = true;
  addBtn.addEventListener("click", () => {
    const id = $("#vault-add-provider").value;
    const key = $("#vault-add-key").value.trim();
    const p = providerById(id);
    if (!p) { toast("Pick a provider"); return; }
    if (!key) { toast("Paste a key first"); return; }
    setCred(id, { url: p.url, key, strip: p.strip || "" });
    $("#vault-add-key").value = "";
    renderVaultList();
    renderVaultProviderSelect();
    toast(`${p.label} credential saved`);
  });
}

