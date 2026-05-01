/* ===========================================================
   MODELS — pulled live from https://integrate.api.nvidia.com/v1/models
   Edit this list to control what shows up in the dropdown. The
   model field is a free-text combobox; picking from the list or
   typing a custom id both work.
   =========================================================== */
const MODELS = [
  "abacusai/dracarys-llama-3.1-70b-instruct",
  "bytedance/seed-oss-36b-instruct",
  "deepseek-ai/deepseek-v4-flash",
  "deepseek-ai/deepseek-v4-pro",
  "google/gemma-2-2b-it",
  "google/gemma-3-12b-it",
  "google/gemma-3-4b-it",
  "google/gemma-3n-e2b-it",
  "google/gemma-3n-e4b-it",
  "meta/llama-3.1-405b-instruct",
  "meta/llama-3.1-70b-instruct",
  "meta/llama-3.1-8b-instruct",
  "meta/llama-3.2-11b-vision-instruct",
  "meta/llama-3.2-1b-instruct",
  "meta/llama-3.2-3b-instruct",
  "meta/llama-3.3-70b-instruct",
  "meta/llama-4-maverick-17b-128e-instruct",
  "meta/llama-guard-4-12b",
  "microsoft/phi-4-multimodal-instruct",
  "minimaxai/minimax-m2.5",
  "mistralai/devstral-2-123b-instruct-2512",
  "mistralai/magistral-small-2506",
  "mistralai/ministral-14b-instruct-2512",
  "mistralai/mistral-large-3-675b-instruct-2512",
  "mistralai/mistral-medium-3.5-128b",
  "mistralai/mistral-nemotron",
  "mistralai/mistral-small-4-119b-2603",
  "mistralai/mixtral-8x22b-instruct-v0.1",
  "mistralai/mixtral-8x7b-instruct-v0.1",
  "moonshotai/kimi-k2-instruct",
  "moonshotai/kimi-k2-instruct-0905",
  "nvidia/llama-3.1-nemotron-nano-8b-v1",
  "nvidia/llama-3.3-nemotron-super-49b-v1",
  "nvidia/llama-3.3-nemotron-super-49b-v1.5",
  "nvidia/nemotron-3-nano-30b-a3b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "nvidia/nemotron-3-super-120b-a12b",
  "nvidia/nemotron-mini-4b-instruct",
  "nvidia/nvidia-nemotron-nano-9b-v2",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen2.5-coder-32b-instruct",
  "qwen/qwen3-coder-480b-a35b-instruct",
  "qwen/qwen3-next-80b-a3b-instruct",
  "qwen/qwen3-next-80b-a3b-thinking",
  "qwen/qwen3.5-122b-a10b",
  "sarvamai/sarvam-m",
  "stepfun-ai/step-3.5-flash",
  "stockmark/stockmark-2-100b-instruct",
  "upstage/solar-10.7b-instruct",
  "z-ai/glm4.7",
];

const SUGGESTIONS = [
  { cat: "Code",         t: "Refactor this Python proxy to handle SSE back-pressure cleanly.", sub: "Python · Async · Production",
    m: "Refactor the following Python SSE proxy to handle back-pressure cleanly:\n\n```python\n# paste proxy.py here\n```" },
  { cat: "Architecture", t: "Compare vector-index strategies for a 10M-doc corpus.",            sub: "Tradeoffs · Cost · Latency",
    m: "Compare vector-index strategies (HNSW, IVF-PQ, ScaNN) for a 10M-document corpus. Cover tradeoffs, cost, and recall/latency." },
  { cat: "Inquiry",      t: "Explain transformer attention with concrete worked examples.",     sub: "Concrete · Worked · Concise",
    m: "Explain transformer attention with concrete worked examples — show the math on a tiny input." },
  { cat: "Drafting",     t: "Outline a technical RFC for streaming inference rollout.",         sub: "RFC · Eng-led · 600 Words",
    m: "Outline a technical RFC for rolling out streaming inference across our API. ~600 words. Engineering-led." },
];

// Provider presets — pickable from the setup screen. The first entry is the
// default. "Custom" is implicit: anything the user types that doesn't match a
// preset URL falls into the custom slot. `strip` is an optional leading path
// prefix the proxy should drop from the outgoing request path — used for
// Gemini, whose OpenAI-compat surface lives at /v1beta/openai/chat/completions
// (so we strip the request's "/v1" prefix and forward to /chat/completions).
const PROVIDERS = [
  { id: "nvidia",    label: "NVIDIA NIM",     url: "https://integrate.api.nvidia.com" },
  { id: "openai",    label: "OpenAI",         url: "https://api.openai.com", models: [
      "gpt-5",
      "gpt-5-mini",
      "gpt-5-nano",
      "gpt-4.1",
      "gpt-4.1-mini",
      "gpt-4.1-nano",
      "gpt-4o",
      "gpt-4o-mini",
      "o4-mini",
      "o3",
      "o3-mini",
    ] },
  { id: "gemini",    label: "Google Gemini",  url: "https://generativelanguage.googleapis.com/v1beta/openai", strip: "/v1", models: [
      "gemini-2.5-pro",
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash-image-preview",
      "gemini-2.0-flash",
      "gemini-2.0-flash-lite",
    ] },
  { id: "groq",      label: "Groq",           url: "https://api.groq.com/openai", models: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "llama-3.1-70b-versatile",
      "mixtral-8x7b-32768",
      "gemma2-9b-it",
      "deepseek-r1-distill-llama-70b",
      "qwen-2.5-32b",
      "qwen-2.5-coder-32b",
    ] },
  { id: "xai",       label: "xAI Grok",       url: "https://api.x.ai", models: [
      "grok-4",
      "grok-4-mini",
      "grok-4-fast",
      "grok-4-fast-reasoning",
      "grok-3",
      "grok-3-mini",
      "grok-3-fast",
      "grok-3-mini-fast",
      "grok-2-vision-1212",
      "grok-2-image-1212",
      "grok-2-1212",
    ] },
  { id: "together",  label: "Together",       url: "https://api.together.xyz", models: [
      "meta-llama/Llama-3.3-70B-Instruct-Turbo",
      "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
      "meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo",
      "meta-llama/Meta-Llama-3.1-405B-Instruct-Turbo",
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
      "Qwen/Qwen2.5-72B-Instruct-Turbo",
      "Qwen/Qwen2.5-Coder-32B-Instruct",
      "mistralai/Mixtral-8x7B-Instruct-v0.1",
    ] },
  { id: "fireworks", label: "Fireworks",      url: "https://api.fireworks.ai/inference", models: [
      "accounts/fireworks/models/llama-v3p3-70b-instruct",
      "accounts/fireworks/models/llama-v3p1-8b-instruct",
      "accounts/fireworks/models/llama-v3p1-70b-instruct",
      "accounts/fireworks/models/llama-v3p1-405b-instruct",
      "accounts/fireworks/models/deepseek-v3",
      "accounts/fireworks/models/deepseek-r1",
      "accounts/fireworks/models/qwen2p5-72b-instruct",
      "accounts/fireworks/models/qwen2p5-coder-32b-instruct",
      "accounts/fireworks/models/mixtral-8x22b-instruct",
    ] },
  { id: "ollama",    label: "Ollama (local)", url: "http://localhost:11434", models: [
      "llama3.3",
      "llama3.2",
      "llama3.1",
      "qwen2.5",
      "qwen2.5-coder",
      "deepseek-r1",
      "mistral",
      "mixtral",
      "gemma2",
      "phi4",
    ] },
];
const DEFAULT_UPSTREAM = PROVIDERS[0].url;

// When the page is served by proxy.py itself (http://localhost:8000), default
// the proxy URL to that same origin so things just work. If opened via file://
// fall back to the canonical localhost:8000.
const DEFAULT_PROXY = (location.protocol === "http:" || location.protocol === "https:")
  ? location.origin
  : "http://localhost:8000";

// Live-fetched model ids (from /v1/models). Falls back to MODELS if unreachable
// or unauthorized. Comboboxes always read from getModels().
let MODELS_LIVE = null;
function getModels() { return MODELS_LIVE && MODELS_LIVE.length ? MODELS_LIVE : MODELS; }

// Gemini's image-output models can't go through the OpenAI-compat /chat/completions
// surface — that path is text-only and silently drops the inlineData parts. We
// route those models through the native /v1beta/models/...:streamGenerateContent
// endpoint instead. The match is loose so user-typed variants ("...image-001",
// preview revisions) are picked up automatically.
function isGeminiImageModel(model, upstreamUrl) {
  if (!model) return false;
  if (!/gemini/i.test(model) || !/image/i.test(model)) return false;
  // Only re-route when the user is actually pointed at Google's API. A custom
  // proxy URL might host a Gemini-named model under a different shape.
  return /generativelanguage\.googleapis\.com/i.test(upstreamUrl || "");
}

// Strip the "/v1beta/openai" suffix off the configured upstream to get the
// origin used by the native Gemini API (/v1beta/models/...:generateContent).
function geminiNativeUpstream(upstreamUrl) {
  return (upstreamUrl || "").replace(/\/v1beta\/openai\/?$/, "").replace(/\/$/, "");
}
