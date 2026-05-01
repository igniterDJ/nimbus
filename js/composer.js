/* ───────────── Composer ───────────── */
const ta = $("#input");
function autosize(t) {
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight, 240) + "px";
}
ta.addEventListener("input", () => autosize(ta));
ta.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    // While streaming, let Enter insert a newline so the user can keep drafting.
    if (abortController) return;
    e.preventDefault();
    send();
  }
});

/* ⌘N / Ctrl+N → new chat */
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n" && $("#app") && !$("#app").hidden) {
    e.preventDefault();
    newChat();
  }
});

/* ───────────── Voice input (Web Speech API) ─────────────
   Browser-native dictation. Chrome/Edge route audio to Google's recognizer;
   no audio is sent through proxy.py. Firefox/Safari support is incomplete —
   we feature-detect and disable the button if unavailable. */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let voiceRec = null;
let voiceListening = false;
let voiceBaseValue = "";   // textarea value at the moment we started listening

function startVoice() {
  if (!SpeechRec) {
    toast("Voice input isn't supported in this browser — try Chrome or Edge");
    return;
  }
  voiceRec = new SpeechRec();
  voiceRec.continuous = true;
  voiceRec.interimResults = true;
  voiceRec.lang = navigator.language || "en-US";

  const ta = $("#input");
  voiceBaseValue = ta.value;
  if (voiceBaseValue && !/[\s\n]$/.test(voiceBaseValue)) voiceBaseValue += " ";

  voiceRec.onresult = (e) => {
    let finals = "";
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finals += t;
      else interim += t;
    }
    if (finals) voiceBaseValue += finals;
    ta.value = voiceBaseValue + interim;
    autosize(ta);
  };
  voiceRec.onerror = (e) => {
    if (e.error === "not-allowed") {
      toast("Microphone permission denied — allow it in site settings");
    } else if (e.error === "no-speech") {
      // common, ignorable
    } else if (e.error === "network") {
      toast("Voice: network error (recognizer needs internet)");
    } else {
      toast(`Voice: ${e.error}`);
    }
  };
  voiceRec.onend = () => {
    voiceListening = false;
    const btn = $("#mic-btn");
    btn.classList.remove("listening");
    btn.setAttribute("aria-pressed", "false");
  };

  try {
    voiceRec.start();
    voiceListening = true;
    const btn = $("#mic-btn");
    btn.classList.add("listening");
    btn.setAttribute("aria-pressed", "true");
  } catch (err) {
    toast(`Voice: ${err.message || err}`);
  }
}

function stopVoice() {
  try { voiceRec?.stop(); } catch {}
}

function toggleVoice() {
  if (voiceListening) stopVoice();
  else startVoice();
}

if (!SpeechRec) {
  const btn = $("#mic-btn");
  btn.disabled = true;
  btn.title = "Voice input not supported in this browser — use Chrome or Edge";
} else {
  $("#mic-btn").addEventListener("click", toggleVoice);
}
