/* ───────────── Attachments ─────────────
   Files (text or PDF) are extracted to plain text in the browser and prefixed
   to the user's message before sending. The model only ever sees text, so this
   works with any NIM model — no vision/file API required. Per-file cap is
   1 MiB raw / 200 000 chars extracted. Nothing leaves the machine until you
   hit Send. */
const MAX_ATTACH_BYTES = 1 * 1024 * 1024;
const MAX_ATTACH_CHARS = 200_000;
let pendingAttachments = [];   // [{ id, name, kind, bytes, text, error }]
let attachSeq = 0;

const TEXT_EXT = /\.(txt|md|markdown|json|csv|tsv|log|py|js|mjs|ts|tsx|jsx|html|css|scss|yml|yaml|toml|ini|cfg|sh|bash|zsh|c|h|cc|cpp|hpp|go|rs|java|kt|swift|rb|php|sql|xml|svg)$/i;

function fmtBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}

function isTextLike(file) {
  if (file.type && file.type.startsWith("text/")) return true;
  if (file.type === "application/json") return true;
  if (TEXT_EXT.test(file.name)) return true;
  return false;
}

async function readTextFile(file) {
  return await file.text();
}

async function readPdfFile(file) {
  if (!window.pdfjsLib) throw new Error("PDF library not loaded yet — try again in a moment");
  const buf = await file.arrayBuffer();
  const doc = await pdfjsLib.getDocument({ data: buf }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items.map(it => ("str" in it ? it.str : "")).join(" ");
    out.push(pageText);
    if (out.join("\n\n").length > MAX_ATTACH_CHARS) break;
  }
  return out.join("\n\n");
}

async function ingestFile(file) {
  const id = ++attachSeq;
  const slot = { id, name: file.name, kind: "?", bytes: file.size, text: "", error: null, loading: true };
  pendingAttachments.push(slot);
  renderAttachStrip();

  try {
    if (file.size > MAX_ATTACH_BYTES) {
      throw new Error(`exceeds ${fmtBytes(MAX_ATTACH_BYTES)} cap`);
    }
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (isPdf) {
      slot.kind = "pdf";
      slot.text = await readPdfFile(file);
    } else if (isTextLike(file)) {
      slot.kind = "text";
      slot.text = await readTextFile(file);
    } else {
      throw new Error("unsupported file type — only text and PDF");
    }
    if (slot.text.length > MAX_ATTACH_CHARS) {
      slot.text = slot.text.slice(0, MAX_ATTACH_CHARS) + "\n…[truncated]";
    }
  } catch (e) {
    slot.error = e.message || String(e);
    toast(`${slot.name}: ${slot.error}`);
  } finally {
    slot.loading = false;
    renderAttachStrip();
  }
}

function removeAttachment(id) {
  pendingAttachments = pendingAttachments.filter(a => a.id !== id);
  renderAttachStrip();
}

function clearAttachments() {
  pendingAttachments = [];
  renderAttachStrip();
}

function renderAttachStrip() {
  const strip = $("#attach-strip");
  if (!pendingAttachments.length) {
    strip.hidden = true;
    strip.innerHTML = "";
    return;
  }
  strip.hidden = false;
  strip.innerHTML = "";
  for (const a of pendingAttachments) {
    const chip = document.createElement("div");
    chip.className = "attach-chip" + (a.error ? " err" : "") + (a.loading ? " loading" : "");
    const sizeLabel = a.error ? a.error : fmtBytes(a.bytes);
    chip.innerHTML = `
      <span class="kind">${a.error ? "⚠" : (a.kind === "pdf" ? "PDF" : "TXT")}</span>
      <span class="name" title="${escHTML(a.name)}">${escHTML(a.name)}</span>
      <span class="size">${escHTML(sizeLabel)}</span>
      <button class="x" type="button" aria-label="Remove" data-id="${a.id}">×</button>
    `;
    chip.querySelector(".x").addEventListener("click", () => removeAttachment(a.id));
    strip.appendChild(chip);
  }
}

function buildAttachmentPrefix() {
  const ready = pendingAttachments.filter(a => !a.error && a.text);
  if (!ready.length) return "";
  const parts = ready.map(a => {
    const lang = a.kind === "pdf" ? "" : "";
    return `[Attached file: ${a.name}]\n\`\`\`${lang}\n${a.text}\n\`\`\``;
  });
  return parts.join("\n\n") + "\n\n";
}

/* Attach: button, picker, drag-drop */
$("#attach-btn").addEventListener("click", () => $("#attach-input").click());
$("#attach-input").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  for (const f of files) ingestFile(f);
  e.target.value = "";   // allow re-picking the same file
});

// Drag-drop on the whole window — drop a file anywhere and it gets attached.
// Showing a fullscreen veil only when the dragged payload is actually files,
// so dragging text selections or window contents doesn't flicker the UI.
const dropVeil = $("#drop-veil");
let dragDepth = 0;

function dragHasFiles(e) {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  // DataTransferItemList exposes "Files" when files are being dragged.
  for (const t of types) if (t === "Files") return true;
  return false;
}

function showVeil() {
  // Don't pop the veil if the chat isn't visible (e.g., still on the setup
  // screen) — there's nowhere meaningful for the file to land yet.
  const app = $("#app");
  if (!app || app.hidden) return;
  dropVeil.hidden = false;
}
function hideVeil() {
  dropVeil.hidden = true;
}

window.addEventListener("dragenter", (e) => {
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  showVeil();
});
window.addEventListener("dragover", (e) => {
  // Must preventDefault on dragover for drop to fire at all.
  if (!dragHasFiles(e)) return;
  e.preventDefault();
});
window.addEventListener("dragleave", (e) => {
  if (!dragHasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) hideVeil();
});
window.addEventListener("drop", (e) => {
  // Always preventDefault on a window-level drop — otherwise the browser
  // navigates away to render the file. We then ingest only if the chat is
  // open and there are real files attached.
  e.preventDefault();
  dragDepth = 0;
  hideVeil();
  const app = $("#app");
  if (!app || app.hidden) return;
  const files = Array.from(e.dataTransfer?.files || []);
  for (const f of files) ingestFile(f);
});
