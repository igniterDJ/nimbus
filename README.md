<div align="center">
  <img src="assets/hero.svg" alt="Nimbus — local NVIDIA NIM chat console" width="100%">

  <h1>Nimbus</h1>

  <p><strong>A ChatGPT-style local UI for NVIDIA NIM — one Python file, zero dependencies, no Electron.</strong></p>

  <p>
    <a href="#quick-start"><img alt="install" src="https://img.shields.io/badge/install-pipx_install_nimbus-0aa899?style=flat-square"></a>
    <img alt="python" src="https://img.shields.io/badge/python-3.8+-0aa899?style=flat-square">
    <img alt="deps" src="https://img.shields.io/badge/runtime_deps-0-0aa899?style=flat-square">
    <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-0aa899?style=flat-square"></a>
  </p>
</div>

The whole app is two files: a 200-line stdlib-only Python proxy and a single
`chat.html`. No build step, no `node_modules`, no framework, no account on a
third-party service. Streaming markdown, code highlighting, file attachments
(text + PDF), voice dictation, conversation export, and a collapsible
"thinking" pane for reasoning models — all in vanilla JS pinned via CDN with
SRI.

```bash
pipx install nimbus    # or: uvx nimbus
nimbus
```

Your browser opens to `http://localhost:8000/`. Paste your NVIDIA API key
once, pick a model, you're chatting.

> Works with any OpenAI-compatible endpoint — point it at NVIDIA NIM, OpenAI,
> Google Gemini, Groq, Together, Fireworks, or a local Ollama / vLLM server.
> NIM is just the default.

## What's in the box

| File              | What it does                                                              |
| ----------------- | ------------------------------------------------------------------------- |
| `proxy.py`        | Stdlib-only HTTP server. Serves `chat.html` and forwards `/v1/*` to the configured upstream. |
| `chat.html`       | The whole UI. Vanilla JS, marked + DOMPurify pinned via CDN with SRI.     |
| `chat.py`         | Optional standalone API smoke test (uses the `openai` SDK).               |
| `pyproject.toml`  | Lets you `pipx install` / `uvx` the proxy as a console script.            |

## Requirements

- Python 3.8+ (no third-party packages required for the chat UI)
- A modern browser
- An API key from your provider (see [Get an API key](#get-an-api-key) below)

## Get an API key

You only need one — Nimbus works with any OpenAI-compatible provider. The two presets that ship configured are NVIDIA NIM and Google Gemini.

### NVIDIA NIM (default)

1. Go to **[build.nvidia.com](https://build.nvidia.com)** and sign in (Google / GitHub / email).
2. Pick any model card (e.g. *Llama 3.3 70B Instruct*).
3. Click **Get API Key** in the right-hand panel — this generates a key starting with `nvapi-…`.
4. Copy it. Free accounts get a per-month credit; paid plans available.

### Google Gemini

1. Go to **[aistudio.google.com/apikey](https://aistudio.google.com/apikey)** and sign in with a Google account.
2. Click **Create API key** → pick a Google Cloud project (or "Create API key in new project").
3. Copy the key — it starts with `AIza…`.
4. In Nimbus's setup screen, pick "Google Gemini" from the provider dropdown so the path-rewrite hint is set automatically.

> Other providers — OpenAI, Groq, Together, Fireworks, Ollama, vLLM — work the same way: get a key from their console, paste it into the setup screen, and override the upstream URL.

## Quick start

Pick the section for your OS. After installing Python, all three flows finish at the same place: a browser tab on `http://localhost:8000/`.

### macOS

```bash
# 1. Install Python 3.8+ (skip if `python3 --version` already works)
brew install python pipx
pipx ensurepath          # then restart your shell

# 2. Install Nimbus
pipx install nimbus

# 3. Run it
nimbus
```

No Homebrew? Download Python from [python.org/downloads/macos](https://www.python.org/downloads/macos/), then `python3 -m pip install --user pipx && python3 -m pipx ensurepath`.

### Linux

```bash
# Debian / Ubuntu
sudo apt update && sudo apt install -y python3 python3-pip pipx
pipx ensurepath          # then restart your shell

# Fedora / RHEL
sudo dnf install -y python3 python3-pip pipx

# Arch
sudo pacman -S python python-pipx

# Then on any distro:
pipx install nimbus
nimbus
```

### Windows

Open **PowerShell** (no admin needed):

```powershell
# 1. Install Python 3.8+ from the Microsoft Store, OR run:
winget install Python.Python.3.12

# 2. Install pipx
python -m pip install --user pipx
python -m pipx ensurepath
# Close and reopen PowerShell so PATH picks up

# 3. Install Nimbus
pipx install nimbus

# 4. Run it
nimbus
```

If `nimbus` isn't found after install, run `python -m nimbus.proxy` instead, or check that `%USERPROFILE%\.local\bin` is on your PATH.

### Run without installing (any OS)

If you have `uv` (`pipx install uv` or [astral.sh/uv](https://astral.sh/uv)):

```bash
uvx nimbus
```

### Run from source (any OS)

```bash
git clone https://github.com/igniterDJ/nimbus.git
cd nimbus
python3 proxy.py    # on Windows: python proxy.py
```

Your browser opens automatically. On first run, paste your API key and pick a
model. The key is stored in your browser's `localStorage` — it never leaves
your machine.

### Point at a different provider

```bash
# OpenAI
nimbus --upstream https://api.openai.com

# Groq
nimbus --upstream https://api.groq.com/openai

# Local Ollama (OpenAI-compatible mode)
nimbus --upstream http://localhost:11434
```

For **Google Gemini**, pick "Google Gemini" from the setup screen — its
OpenAI-compat endpoint lives at `/v1beta/openai/...` (not `/v1/...`), so the
proxy needs the path-rewrite hint that the preset sets automatically. CLI
override doesn't carry that hint, so use the setup screen for Gemini.

You can also override the upstream from the setup screen — it persists in
`localStorage` per browser.

### Standalone Python smoke test

```bash
pip install -r requirements.txt
export NVIDIA_API_KEY=nvapi-...
python3 chat.py
```

## How it works

```
browser  ──fetch──▶  proxy.py (127.0.0.1:8000)  ──HTTPS──▶  upstream provider
   ▲                       │
   └──────── SSE stream ◀──┘
```

Browsers can't call most LLM APIs directly — they don't send CORS headers —
so `proxy.py` sits in front and streams the response back. It binds to
`127.0.0.1` only and forwards exclusively `/v1/*` paths.

## Features

- **Streaming markdown** with code highlighting, copy buttons, and tables
- **Reasoning pane** — collapsible "Thinking…" block for models that emit
  `reasoning_content` (Nemotron, DeepSeek-R1, qwen3-thinking, gpt-oss, etc.)
- **System prompt** per chat, persisted with the conversation
- **File attachments** — drop `.txt`, `.md`, `.pdf`, source files; they're
  extracted client-side and prefixed to your message
- **Voice dictation** via the Web Speech API (Chrome/Edge)
- **Export** any conversation as Markdown or JSON
- **Dynamic model list** — fetched live from the upstream's `/v1/models`,
  with a curated fallback if the endpoint is gated
- **Custom model ids** — type any id directly in the combobox
- **Multi-provider** — works with any OpenAI-compatible endpoint
- **Keyboard-first** — `⌘N` new chat, `⌘,` settings, `Enter` send,
  `Shift+Enter` newline

## Status & security notes

This is a **personal, single-user, local-only tool**. Treat it that way.

- The API key lives in your browser's `localStorage`. Don't run this on a
  shared machine, in a public browser profile, or with untrusted browser
  extensions.
- The proxy has no authentication. It's only safe because it binds to
  `127.0.0.1`. Don't expose it to your LAN or the internet.
- Markdown from the model is sanitized with DOMPurify before rendering, but
  you should still treat assistant output as untrusted.
- Hit *Reset* in the setup screen to wipe the key, model, and chat history
  from your browser.

If you want to host this for multiple users, you'll need to add real auth,
server-side key custody, rate limits, and HTTPS — none of which are in scope
here.

## License

MIT — see [`LICENSE`](LICENSE).
