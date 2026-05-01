const STORAGE_KEY        = "nvchat.session.v1";
const KEY_KEY            = "nvchat.apikey";
const PROXY_KEY          = "nvchat.proxy";
const DEFAULT_MODEL_KEY  = "nvchat.defaultModel";
const UPSTREAM_KEY       = "nvchat.upstream";
const UPSTREAM_STRIP_KEY = "nvchat.upstreamStrip";
const CREDS_KEY          = "nvchat.creds.v1";

let state = {
  apiKey:        "",
  proxyUrl:      DEFAULT_PROXY,
  upstream:      DEFAULT_UPSTREAM,
  upstreamStrip: "",
  defaultModel:  MODELS.find(m => m === "nvidia/llama-3.1-nemotron-70b-instruct") || MODELS[0],
  chats:         [],
  activeId:      null,
  // Multi-provider credentials vault. Keyed by provider id (matches
  // PROVIDERS[].id). Each entry: { url, key, strip }. Used by debate mode
  // so a single chat can call e.g. nvidia + gemini in the same turn.
  credentials:   {},
};
let abortController = null;
let streamingChatId = null;

const $  = (sel) => document.querySelector(sel);
const uid = () => Math.random().toString(36).slice(2, 10);
// Per-message id used by search, regen targets, branch tracking, and as the
// DOM id on the message wrapper so ⌘K results can scrollIntoView.
function newMsgId() {
  return (crypto.randomUUID && crypto.randomUUID())
    || (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10));
}
window.newMsgId = newMsgId;
const escHTML = (s) => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pad2 = (n) => String(n).padStart(2, "0");
const pad3 = (n) => String(n).padStart(3, "0");
const fmtTime = (ts) => {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};
const splitModel = (id) => id.includes("/")
  ? [id.split("/")[0], id.split("/").slice(1).join("/")]
  : ["", id];
const tagFor = (id) => {
  const s = id.toLowerCase();
  if (s.includes("embed"))    return "embed";
  if (s.includes("rerank"))   return "rerank";
  if (s.includes("guard")
   || s.includes("safety")
   || s.includes("moderat"))  return "guard";
  if (s.includes("vision")
   || s.includes("vlm")
   || s.includes("-vl-"))     return "vision";
  if (s.includes("coder")
   || s.includes("code"))     return "code";
  if (s.includes("thinking")
   || s.includes("reasoning")
   || s.includes("-r1"))      return "reason";
  return "chat";
};

const store = window.localStorage;
function migrateFromSession() {
  for (const k of [KEY_KEY, PROXY_KEY, UPSTREAM_KEY, UPSTREAM_STRIP_KEY, DEFAULT_MODEL_KEY, STORAGE_KEY]) {
    if (!store.getItem(k) && sessionStorage.getItem(k)) {
      store.setItem(k, sessionStorage.getItem(k));
      sessionStorage.removeItem(k);
    }
  }
}
const RETIRED_MODELS = new Set([
  "google/codegemma-1.1-7b",
  "google/codegemma-7b",
  "zyphra/zamba2-7b-instruct",
]);
function loadState() {
  migrateFromSession();
  state.apiKey       = store.getItem(KEY_KEY) || "";
  state.proxyUrl     = store.getItem(PROXY_KEY) || state.proxyUrl;
  state.upstream      = store.getItem(UPSTREAM_KEY) || state.upstream;
  state.upstreamStrip = store.getItem(UPSTREAM_STRIP_KEY) || "";
  const savedModel   = store.getItem(DEFAULT_MODEL_KEY);
  state.defaultModel = (savedModel && !RETIRED_MODELS.has(savedModel)) ? savedModel : state.defaultModel;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      state.chats    = (p.chats || []).map(c => RETIRED_MODELS.has(c.model) ? { ...c, model: state.defaultModel } : c);
      state.activeId = p.activeId || null;
      // Backfill stable ids on any pre-existing messages. Idempotent — only
      // assigns when missing — so it's safe to run on every load.
      for (const c of state.chats) {
        if (!Array.isArray(c.messages)) continue;
        for (const m of c.messages) {
          if (!m.id) m.id = newMsgId();
        }
      }
    }
  } catch {}
  try {
    const raw = store.getItem(CREDS_KEY);
    if (raw) state.credentials = JSON.parse(raw) || {};
  } catch {}
  // Migrate: if vault is empty but we have a single legacy (apiKey, upstream)
  // pair, store it as the credential for whichever preset matches.
  if (!Object.keys(state.credentials).length && state.apiKey) {
    const match = PROVIDERS.find(p => p.url === state.upstream);
    const id = match ? match.id : "custom";
    state.credentials[id] = { url: state.upstream, key: state.apiKey, strip: state.upstreamStrip || "" };
    saveCreds();
  }
}
function saveCreds() {
  store.setItem(CREDS_KEY, JSON.stringify(state.credentials || {}));
}
function setCred(providerId, cred) {
  if (!providerId) return;
  state.credentials[providerId] = { url: cred.url || "", key: cred.key || "", strip: cred.strip || "" };
  saveCreds();
}
function delCred(providerId) {
  delete state.credentials[providerId];
  saveCreds();
}
function getCred(providerId) {
  return state.credentials[providerId] || null;
}
function configuredProviderIds() {
  return Object.keys(state.credentials).filter(id => state.credentials[id]?.key);
}
function saveChats() {
  store.setItem(STORAGE_KEY, JSON.stringify({
    chats: state.chats, activeId: state.activeId,
  }));
}
function activeChat() { return state.chats.find(c => c.id === state.activeId); }

function toast(msg, ms = 1800) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
