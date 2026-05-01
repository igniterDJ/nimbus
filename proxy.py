#!/usr/bin/env python3
"""Local launcher + CORS proxy for OpenAI-compatible chat endpoints.

Run `python3 proxy.py` (or `nimbus` after `pipx install`). The script:
  1. Serves chat.html at http://localhost:8000/
  2. Forwards POST /v1/* to the configured upstream, streaming SSE back
  3. Opens the chat UI in your default browser

The Authorization header is forwarded verbatim and never logged or stored.
The server binds to 127.0.0.1 only.

Default upstream is NVIDIA NIM (https://integrate.api.nvidia.com). Override
with --upstream, the NIMBUS_UPSTREAM env var, or the X-Upstream header
sent by the browser (set in the setup screen).
"""
import argparse
import http.server
import os
import socketserver
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

DEFAULT_UPSTREAM = os.environ.get("NIMBUS_UPSTREAM", "https://integrate.api.nvidia.com")
DEFAULT_PORT = int(os.environ.get("NIMBUS_PORT", "8000"))
DEFAULT_HOST = os.environ.get("NIMBUS_HOST", "127.0.0.1")
HERE = os.path.dirname(os.path.abspath(__file__))
CHAT_HTML = os.path.join(HERE, "chat.html")
MAX_BODY = 2 * 1024 * 1024  # 2 MiB cap on forwarded request bodies
ALLOWED_PREFIXES = ("/v1/", "/v1beta/")
ALLOWED_UPSTREAM_SCHEMES = ("http", "https")

# Static asset directories served alongside chat.html. Each entry maps a URL
# prefix to (subdir, allowed-extension, content-type). Anything that doesn't
# match exactly — wrong extension, traversal, hidden file — is 404'd.
STATIC_DIRS = {
    "/styles/": ("styles", ".css", "text/css; charset=utf-8"),
    "/js/":     ("js",     ".js", "application/javascript; charset=utf-8"),
}


def _normalize_upstream(raw):
    raw = (raw or "").strip().rstrip("/")
    if not raw:
        return None
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme not in ALLOWED_UPSTREAM_SCHEMES or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path}"


def _normalize_strip(raw):
    """Tight allow-list for X-Upstream-Strip: a short, leading path segment
    like "/v1" or "/openai". Anything weird returns "" (no strip)."""
    s = (raw or "").strip()
    if not s:
        return ""
    if not s.startswith("/") or len(s) > 32:
        return ""
    if any(c in s for c in (" ", "?", "#")) or ".." in s:
        return ""
    return s.rstrip("/")


class Proxy(http.server.BaseHTTPRequestHandler):
    server_version = "nimbus-proxy/2.0"

    def _cors(self, origin=None):
        allow = None
        if origin == "null":
            allow = "null"
        elif origin and origin.startswith(("http://localhost", "http://127.0.0.1")):
            allow = origin
        if allow:
            self.send_header("Access-Control-Allow-Origin", allow)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Upstream, X-Upstream-Strip, X-Goog-Api-Key")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors(self.headers.get("Origin"))
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/chat.html"):
            self._serve_html()
            return
        if path == "/healthz":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"ok")
            return
        for prefix, (subdir, ext, ctype) in STATIC_DIRS.items():
            if path.startswith(prefix):
                self._serve_static(path[len(prefix):], subdir, ext, ctype)
                return
        if path.startswith(ALLOWED_PREFIXES):
            self._forward("GET", body=b"")
            return
        self.send_response(404)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(b"not found")

    def _serve_static(self, name, subdir, ext, ctype):
        # Tight allow-list: bare filename ending in the expected extension. No
        # nested paths, no traversal, no hidden files. Anything else 404s.
        if (not name
                or "/" in name or "\\" in name
                or name.startswith(".")
                or ".." in name
                or not name.endswith(ext)):
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"not found")
            return
        full = os.path.join(HERE, subdir, name)
        try:
            with open(full, "rb") as f:
                data = f.read()
        except FileNotFoundError:
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"not found")
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _serve_html(self):
        try:
            with open(CHAT_HTML, "rb") as f:
                data = f.read()
        except FileNotFoundError:
            self.send_response(500)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"chat.html not found next to proxy.py")
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if not self.path.startswith(ALLOWED_PREFIXES):
            self.send_response(403)
            self._cors(self.headers.get("Origin"))
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"only /v1/* paths are forwarded")
            return

        length = int(self.headers.get("Content-Length", "0") or 0)
        if length > MAX_BODY:
            self.send_response(413)
            self._cors(self.headers.get("Origin"))
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"request body too large")
            return
        body = self.rfile.read(length) if length else b""
        self._forward("POST", body=body)

    def _forward(self, method, body):
        upstream_base = (
            _normalize_upstream(self.headers.get("X-Upstream"))
            or self.server.upstream
        )
        # Some upstreams (Gemini's OpenAI-compat endpoint) host their chat API
        # under a non-/v1 path. The browser sends X-Upstream-Strip so the proxy
        # can drop a leading prefix (e.g. "/v1") before forwarding.
        strip = _normalize_strip(self.headers.get("X-Upstream-Strip"))
        path = self.path
        if strip:
            if path.startswith(strip + "/"):
                path = path[len(strip):]
            elif path == strip:
                path = "/"
        url = upstream_base + path
        req = urllib.request.Request(url, data=body if method == "POST" else None, method=method)
        auth = self.headers.get("Authorization")
        if auth:
            req.add_header("Authorization", auth)
        # Gemini's native API authenticates via x-goog-api-key. Forward it when
        # the browser supplies it (the OpenAI-compat surface uses Authorization
        # instead, so only one of these will be present per request).
        goog_key = self.headers.get("x-goog-api-key")
        if goog_key:
            req.add_header("x-goog-api-key", goog_key)
        if method == "POST":
            req.add_header("Content-Type", self.headers.get("Content-Type", "application/json"))
        req.add_header("Accept", self.headers.get("Accept", "text/event-stream"))

        try:
            upstream = urllib.request.urlopen(req, timeout=300)
        except urllib.error.HTTPError as e:
            self.send_response(e.code)
            self._cors(self.headers.get("Origin"))
            self.send_header("Content-Type", e.headers.get("Content-Type", "text/plain"))
            self.end_headers()
            self.wfile.write(e.read())
            return
        except Exception as e:
            self.send_response(502)
            self._cors(self.headers.get("Origin"))
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(f"proxy error: {e}".encode())
            return

        self.send_response(upstream.status)
        self._cors(self.headers.get("Origin"))
        for k, v in upstream.headers.items():
            kl = k.lower()
            if kl in ("content-length", "transfer-encoding", "connection",
                      "access-control-allow-origin", "access-control-allow-methods",
                      "access-control-allow-headers", "vary"):
                continue
            self.send_header(k, v)
        self.end_headers()

        try:
            while True:
                chunk = upstream.read(1024)
                if not chunk:
                    break
                self.wfile.write(chunk)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            try:
                upstream.close()
            except Exception:
                pass
        finally:
            try:
                upstream.close()
            except Exception:
                pass

    def log_message(self, fmt, *args):
        sys.stderr.write("[proxy] " + (fmt % args) + "\n")


class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    upstream = DEFAULT_UPSTREAM


def _open_browser(url):
    try:
        webbrowser.open(url)
    except Exception:
        pass


def main(argv=None):
    p = argparse.ArgumentParser(
        prog="nimbus",
        description="Local CORS proxy + UI launcher for OpenAI-compatible chat APIs.",
    )
    p.add_argument("--upstream", default=DEFAULT_UPSTREAM,
                   help=f"Upstream API base URL (default: {DEFAULT_UPSTREAM}). "
                        "The browser can override this per-session via the setup screen.")
    p.add_argument("--port", type=int, default=DEFAULT_PORT,
                   help=f"Port to bind on (default: {DEFAULT_PORT}).")
    p.add_argument("--host", default=DEFAULT_HOST,
                   help=f"Host to bind on (default: {DEFAULT_HOST}). Keep this on loopback.")
    p.add_argument("--no-browser", action="store_true",
                   help="Don't auto-open the chat UI in a browser.")
    args = p.parse_args(argv)

    upstream = _normalize_upstream(args.upstream)
    if not upstream:
        p.error(f"invalid --upstream: {args.upstream!r}")

    url = f"http://{args.host}:{args.port}/"
    ThreadedServer.upstream = upstream
    with ThreadedServer((args.host, args.port), Proxy) as srv:
        print(f"Nimbus chat running at {url}")
        print(f"  -> proxying /v1/* to {upstream}")
        print("  -> press Ctrl-C to stop")
        if not args.no_browser:
            threading.Timer(0.4, _open_browser, args=(url,)).start()
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            print("\nbye")


if __name__ == "__main__":
    main()
