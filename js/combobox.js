/* ───────────── Combobox factory ─────────────
   Works against the v2 markup: a <button class="combo-trigger">
   containing a single <span class="picked-value">. The span carries
   class "placeholder" (no value yet) or "picked" (committed value).
   ──────────────────────────────────────────── */
function makeCombobox(rootSel, { onCommit, items = MODELS, placeholder } = {}) {
  const root    = typeof rootSel === "string" ? document.querySelector(rootSel) : rootSel;
  const trigger = root.querySelector(".combo-trigger");
  const valEl   = trigger.querySelector(".picked-value");
  const panel   = root.querySelector(".combo-panel");
  const search  = root.querySelector(".combo-search-input");
  const list    = root.querySelector(".combo-list");
  const count   = root.querySelector(".combo-count");
  const placeholderText = placeholder || valEl.textContent;
  let currentItems = items.slice();
  let activeIdx = -1;

  function getValue() {
    return valEl.classList.contains("picked") ? valEl.textContent : "";
  }
  function setValue(v) {
    if (v) {
      valEl.textContent = v;
      valEl.classList.remove("placeholder");
      valEl.classList.add("picked");
    } else {
      valEl.textContent = placeholderText;
      valEl.classList.add("placeholder");
      valEl.classList.remove("picked");
    }
  }

  function open() {
    if (panel.classList.contains("open")) return;
    panel.classList.add("open");
    trigger.setAttribute("aria-expanded", "true");
    search.value = "";
    filter("");
    setTimeout(() => search.focus(), 10);
  }
  function close() {
    panel.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");
    activeIdx = -1;
  }
  function commit(v) {
    const val = (v || "").trim();
    if (!val) return;
    setValue(val);
    onCommit?.(val);
    close();
  }
  function highlight(text, q) {
    if (!q) return escHTML(text);
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const tok of tokens) {
      const i = text.toLowerCase().indexOf(tok);
      if (i >= 0) {
        return escHTML(text.slice(0, i)) + '<span class="hi">' + escHTML(text.slice(i, i + tok.length)) + '</span>' + escHTML(text.slice(i + tok.length));
      }
    }
    return escHTML(text);
  }
  const norm = (s) => s.toLowerCase().replace(/[\s\-_/.]+/g, "");
  function matches(model, q) {
    const raw = model.toLowerCase();
    const n = norm(model);
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    return tokens.every(t => raw.includes(t) || n.includes(norm(t)));
  }
  function filter(q) {
    q = (q || "").trim();
    const filtered = q ? currentItems.filter(m => matches(m, q)) : currentItems.slice();
    list.innerHTML = "";
    activeIdx = -1;

    const exact = currentItems.includes(q);
    if (q && !exact) {
      const ci = document.createElement("div");
      ci.className = "combo-item custom";
      ci.dataset.value = q;
      ci.setAttribute("role", "option");
      ci.innerHTML = `
        <span class="idx">[+]</span>
        <span><span class="name">Use custom: ${escHTML(q)}</span></span>
        <span class="tag">custom</span>`;
      list.appendChild(ci);
    }
    if (filtered.length === 0 && (!q || exact)) {
      const e = document.createElement("div");
      e.className = "combo-item empty";
      e.textContent = "no matches";
      list.appendChild(e);
    } else {
      filtered.forEach((m, i) => {
        const [pub, name] = splitModel(m);
        const it = document.createElement("div");
        it.className = "combo-item";
        it.dataset.value = m;
        it.setAttribute("role", "option");
        it.innerHTML = `
          <span class="idx">${pad3(i + 1)}</span>
          <span>${pub ? `<span class="pub">${escHTML(pub)} /</span> ` : ""}<span class="name">${highlight(name, q)}</span></span>
          <span class="tag">${tagFor(m)}</span>`;
        list.appendChild(it);
      });
    }

    const total = currentItems.length;
    count.textContent = (q && !exact)
      ? `${filtered.length} match${filtered.length === 1 ? "" : "es"}`
      : `${filtered.length} / ${total}`;
  }
  function setItems(next) {
    currentItems = (next && next.length) ? next.slice() : items.slice();
    if (panel.classList.contains("open")) filter(search.value);
  }
  function setActive(i) {
    const opts = list.querySelectorAll(".combo-item:not(.empty)");
    opts.forEach(el => el.classList.remove("active"));
    if (i < 0 || i >= opts.length) { activeIdx = -1; return; }
    activeIdx = i;
    opts[i].classList.add("active");
    opts[i].scrollIntoView({ block: "nearest" });
  }

  trigger.addEventListener("click", (e) => {
    e.preventDefault();
    if (panel.classList.contains("open")) close();
    else open();
  });
  trigger.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
      e.preventDefault();
      open();
    } else if (e.key === "Escape") {
      close();
    }
  });

  search.addEventListener("input", () => filter(search.value));
  search.addEventListener("keydown", (e) => {
    const opts = list.querySelectorAll(".combo-item:not(.empty)");
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(Math.min((activeIdx < 0 ? -1 : activeIdx) + 1, opts.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(Math.max(activeIdx - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeIdx >= 0 && opts[activeIdx]) commit(opts[activeIdx].dataset.value);
      else if (opts.length === 1) commit(opts[0].dataset.value);
      else if (search.value.trim()) commit(search.value);
    } else if (e.key === "Escape") {
      close();
      trigger.focus();
    }
  });

  list.addEventListener("mousedown", (e) => {
    const it = e.target.closest(".combo-item");
    if (!it || it.classList.contains("empty")) return;
    e.preventDefault();
    commit(it.dataset.value);
  });

  document.addEventListener("mousedown", (e) => {
    if (!root.contains(e.target)) close();
  });

  function getItems() { return currentItems.slice(); }
  return { open, close, commit, getValue, setValue, setItems, getItems };
}
