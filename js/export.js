/* ───────────── Export ─────────────
   Download the active conversation as Markdown or JSON. No network round-trip;
   everything is built from local state. JSON includes the raw message log,
   model, system prompt, timestamps. Markdown is a human-readable transcript. */
function safeFilename(s) {
  return (s || "chat").replace(/[^\w\d.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "chat";
}
function downloadBlob(filename, mime, text) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function exportActiveAsJSON() {
  const c = activeChat();
  if (!c) { toast("Nothing to export"); return; }
  const payload = {
    schema: "nimbus.chat/v1",
    exportedAt: new Date().toISOString(),
    title: c.title,
    model: c.model,
    upstream: state.upstream,
    systemPrompt: c.systemPrompt || "",
    createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : null,
    messages: c.messages.map(m => ({
      role: m.role,
      content: m.content,
      reasoning: m.reasoning || undefined,
      stopped: m.stopped || undefined,
      ts: m.ts ? new Date(m.ts).toISOString() : null,
    })),
  };
  downloadBlob(`nimbus-${safeFilename(c.title)}.json`, "application/json",
    JSON.stringify(payload, null, 2));
  toast("Exported · JSON");
}
function exportActiveAsMarkdown() {
  const c = activeChat();
  if (!c) { toast("Nothing to export"); return; }
  const lines = [];
  lines.push(`# ${c.title || "Nimbus chat"}`);
  lines.push("");
  lines.push(`- **Model**: \`${c.model}\``);
  if (state.upstream) lines.push(`- **Upstream**: \`${state.upstream}\``);
  if (c.createdAt) lines.push(`- **Started**: ${new Date(c.createdAt).toISOString()}`);
  lines.push(`- **Exported**: ${new Date().toISOString()}`);
  lines.push("");
  if ((c.systemPrompt || "").trim()) {
    lines.push("## System prompt");
    lines.push("");
    lines.push("> " + c.systemPrompt.trim().split("\n").join("\n> "));
    lines.push("");
  }
  lines.push("---");
  lines.push("");
  for (const m of c.messages) {
    if (m.role === "error") {
      lines.push(`### ⚠️ Error`);
      lines.push("");
      lines.push("```");
      lines.push(m.content || "");
      lines.push("```");
      lines.push("");
      continue;
    }
    const who = m.role === "user" ? "You" : (c.model || "Assistant");
    lines.push(`### ${who}`);
    lines.push("");
    if (m.role === "assistant" && (m.reasoning || "").trim()) {
      lines.push("<details><summary>Thinking</summary>");
      lines.push("");
      lines.push("```");
      lines.push(m.reasoning);
      lines.push("```");
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }
    lines.push(m.content || "");
    if (m.stopped) {
      lines.push("");
      lines.push("_(generation stopped)_");
    }
    lines.push("");
  }
  downloadBlob(`nimbus-${safeFilename(c.title)}.md`, "text/markdown", lines.join("\n"));
  toast("Exported · Markdown");
}
$("#export-md-btn").addEventListener("click", exportActiveAsMarkdown);
$("#export-json-btn").addEventListener("click", exportActiveAsJSON);
