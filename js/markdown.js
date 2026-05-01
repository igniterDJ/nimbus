/* ───────────── Markdown ───────────── */
// Common LaTeX → Unicode replacements. Models occasionally emit `$\rightarrow$`
// or `$\approx$` inside otherwise plain markdown; without a math renderer
// those would surface as raw text. Substituting Unicode keeps the output
// readable without pulling in KaTeX.
const TEX_REPLACEMENTS = {
  "\\rightarrow": "→", "\\Rightarrow": "⇒", "\\to": "→",
  "\\leftarrow": "←", "\\Leftarrow": "⇐", "\\gets": "←",
  "\\leftrightarrow": "↔", "\\Leftrightarrow": "⇔",
  "\\approx": "≈", "\\neq": "≠", "\\ne": "≠",
  "\\leq": "≤", "\\le": "≤", "\\geq": "≥", "\\ge": "≥",
  "\\times": "×", "\\div": "÷", "\\pm": "±", "\\mp": "∓",
  "\\cdot": "·", "\\bullet": "•", "\\circ": "∘",
  "\\infty": "∞", "\\partial": "∂", "\\nabla": "∇",
  "\\sum": "Σ", "\\prod": "Π", "\\int": "∫",
  "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\delta": "δ",
  "\\epsilon": "ε", "\\theta": "θ", "\\lambda": "λ", "\\mu": "μ",
  "\\pi": "π", "\\sigma": "σ", "\\phi": "φ", "\\omega": "ω",
};

function preprocessMarkdown(text) {
  if (!text) return text;

  // 1. Strip "Copy" lines that some models bake in by copying rendered chat
  //    output (each of our code blocks renders a "Copy" button overlay,
  //    which then gets parroted back as plain text). Standalone "Copy" lines
  //    that aren't part of the surrounding prose are almost always artifacts.
  text = text.replace(/^[ \t]*Copy[ \t]*$\n?/gm, "");

  // 2. Inline math: `$\rightarrow$`, `$\approx$`, etc. Replace TeX commands
  //    with their Unicode equivalents and drop the surrounding $ delimiters.
  //    Skips dollar pairs that don't contain a backslash so we don't mangle
  //    legitimate currency text like "$5 → $10".
  text = text.replace(/\$([^$\n]{1,80})\$/g, (m, inner) => {
    if (!inner.includes("\\")) return m;
    let out = inner;
    for (const [k, v] of Object.entries(TEX_REPLACEMENTS)) {
      out = out.split(k).join(v);
    }
    return out;
  });

  // 3. Tab-delimited tables → GFM pipe tables. Models sometimes emit tables
  //    using literal tabs (paste-friendly for Notion/Sheets) instead of
  //    pipes, which marked won't recognise. Detect a run of 2+ consecutive
  //    lines that all have the same number of tab-separated columns and
  //    rewrite them as a proper GFM table so marked renders them.
  text = text.replace(/(^[^\n\t]*\t[^\n]*\n){2,}/gm, (block) => {
    const lines = block.replace(/\n$/, "").split("\n");
    const rows = lines.map(l => l.split("\t").map(c => c.trim()));
    const cols = rows[0].length;
    if (cols < 2 || !rows.every(r => r.length === cols)) return block;
    const header = "| " + rows[0].join(" | ") + " |";
    const sep    = "|" + " --- |".repeat(cols);
    const body   = rows.slice(1).map(r => "| " + r.join(" | ") + " |").join("\n");
    return "\n" + header + "\n" + sep + "\n" + body + "\n\n";
  });

  return text;
}

function renderMarkdown(text) {
  if (window.marked) {
    try {
      marked.setOptions({ gfm: true, breaks: true });
      const html = marked.parse(preprocessMarkdown(text));
      // Always sanitize: model output is untrusted and can contain raw HTML.
      if (window.DOMPurify) {
        return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
      }
      return html;
    } catch {}
  }
  return "<pre><code>" + escHTML(text) + "</code></pre>";
}
function enhanceCodeBlocks(root) {
  for (const pre of root.querySelectorAll("pre")) {
    if (pre.querySelector(".code-head")) continue;
    const code = pre.querySelector("code");
    let lang = "code";
    if (code) {
      const m = (code.className || "").match(/language-(\S+)/);
      if (m) lang = m[1];
    }
    const head = document.createElement("div");
    head.className = "code-head";
    head.innerHTML = `<span class="lang">${escHTML(lang)}</span>`;
    const btn = document.createElement("button");
    btn.className = "copy-btn";
    btn.type = "button";
    btn.textContent = "Copy";
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const text = code ? code.innerText : pre.innerText;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = "Copy"; }, 1300);
      } catch { btn.textContent = "Failed"; }
    });
    head.appendChild(btn);
    pre.insertBefore(head, pre.firstChild);
  }
}
