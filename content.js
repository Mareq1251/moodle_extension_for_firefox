const style = document.createElement("style");
style.textContent = `
  .que .info {
    position: relative;
  }
  .que[data-ai-state="loading"] .info {
    cursor: progress;
  }
  /* Mikro-kropka dla opcji wyboru — widoczna TYLKO przy prawym Ctrl */
  body.ai-show .ai-hint-high::after {
    content: ".";
    color: rgba(0, 0, 0, 0.28);
    font-size: 0.9em;
    margin-left: 2px;
  }
  body.ai-show .ai-hint-low::after {
    content: ".";
    color: rgba(180, 110, 0, 0.42);
    font-size: 0.9em;
    margin-left: 2px;
  }
  /* Podpowiedź tekstowa dla dopasowania (select), Cloze i pytań otwartych */
  .ai-inline-hint {
    display: none;
    margin-left: 4px;
    font-size: 11px;
    font-weight: normal;
    user-select: none;
    pointer-events: none;
  }
  body.ai-show .ai-inline-hint.ai-high {
    display: inline;
    color: rgba(0, 0, 0, 0.42);
  }
  body.ai-show .ai-inline-hint.ai-low {
    display: inline;
    color: rgba(180, 110, 0, 0.55);
  }
  /* Dyskretny status w rogu bloku .info — widoczny TYLKO przy prawym Ctrl */
  body.ai-show .que[data-ai-state="loading"] .info::after {
    content: "•";
    position: absolute;
    top: 2px;
    right: 4px;
    font-size: 10px;
    color: rgba(100, 100, 100, 0.45);
  }
  body.ai-show .que[data-ai-state="error"] .info::after {
    content: "•";
    position: absolute;
    top: 2px;
    right: 4px;
    font-size: 10px;
    color: rgba(200, 40, 40, 0.55);
  }
`;
document.head.appendChild(style);

window.addEventListener("keydown", e => {
  if (e.code === "ControlRight") document.body.classList.add("ai-show");
});
window.addEventListener("keyup", e => {
  if (e.code === "ControlRight") document.body.classList.remove("ai-show");
});
window.addEventListener("blur", () => {
  document.body.classList.remove("ai-show");
});

// === CZYSTY TEKST + EKSTRAKCJA LATEX (MathJax / KaTeX) ===
function cleanClonedNode(clone) {
  clone.querySelectorAll(".ai-inline-hint, .accesshide, .sr-only").forEach(n => n.remove());

  clone.querySelectorAll(".katex").forEach(k => {
    const ann = k.querySelector('annotation[encoding="application/x-tex"]');
    if (ann) k.replaceWith(document.createTextNode(` $${ann.textContent.trim()}$ `));
  });

  clone.querySelectorAll('script[type^="math/tex"]').forEach(s => {
    const tex = s.textContent.trim();
    const prev = s.previousElementSibling;
    if (prev && (prev.classList.contains("MathJax") || prev.classList.contains("MathJax_Preview"))) {
      prev.remove();
    }
    s.replaceWith(document.createTextNode(` $${tex}$ `));
  });

  clone.querySelectorAll("mjx-container").forEach(m => {
    const tex = m.getAttribute("data-tex") || m.querySelector("mjx-assistive-mml")?.textContent;
    if (tex) m.replaceWith(document.createTextNode(` $${tex.trim()}$ `));
  });

  return clone.textContent.replace(/\s+/g, " ").trim();
}

function getCleanText(el) {
  if (!el) return "";
  return cleanClonedNode(el.cloneNode(true));
}

// === OBRAZKI -> BASE64 ===
async function imageToBase64(img) {
  try {
    if (!img.complete || img.naturalWidth < 28 || img.naturalHeight < 28) return null;

    const maxDim = 1024;
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (w > maxDim || h > maxDim) {
      const ratio = Math.min(maxDim / w, maxDim / h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    return { mimeType: "image/jpeg", data: dataUrl.split(",")[1] };
  } catch {
    try {
      const res = await fetch(img.src, { credentials: "include" });
      const blob = await res.blob();
      return await new Promise(resolve => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const base64 = String(reader.result || "").split(",")[1];
          resolve(base64 ? { mimeType: blob.type || "image/png", data: base64 } : null);
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }
}

async function extractImages(queEl) {
  const imgs = Array.from(queEl.querySelectorAll(".qtext img, .answer img, .formulation img")).slice(0, 3);
  const results = [];
  for (const img of imgs) {
    const encoded = await imageToBase64(img);
    if (encoded) results.push(encoded);
  }
  return results;
}

// === HASH I CACHE ===
function simpleHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  }
  return "ai_q_" + (h >>> 0).toString(36);
}

// === PARSOWANIE PYTAŃ MOODLE ===
function parseQuestionDOM(queEl) {
  const qtextEl = queEl.querySelector(".qtext");
  const formulationEl = queEl.querySelector(".formulation");

  // 1. Pytania wielolukowe (Cloze / multianswer oraz gapselect)
  const clozeSelector = 'select, input[type="text"], input[type="number"]';
  const clozeContainer = queEl.classList.contains("multianswer")
    ? (formulationEl || qtextEl)
    : (qtextEl || (!queEl.querySelector(".answer") ? formulationEl : null));

  const clozeEls = clozeContainer ? Array.from(clozeContainer.querySelectorAll(clozeSelector)) : [];
  if (clozeEls.length > 0) {
    const clone = clozeContainer.cloneNode(true);
    const cloneControls = Array.from(clone.querySelectorAll(clozeSelector));

    cloneControls.forEach((ctrl, idx) => {
      let marker;
      if (ctrl.tagName === "SELECT") {
        const opts = Array.from(ctrl.options)
          .map(o => o.text.trim())
          .filter(t => t && !/^wybierz|^choose/i.test(t));
        marker = ` [LUKA_${idx}: wybierz jedną z opcji: ${opts.join(" | ")}] `;
      } else {
        marker = ` [LUKA_${idx}: wpisz krótką odpowiedź] `;
      }
      ctrl.replaceWith(document.createTextNode(marker));
    });

    const question = cleanClonedNode(clone);
    return {
      kind: "cloze",
      qType: "Pytanie wielolukowe (Cloze — wypełnij tablicę cloze_answers dokładnie w kolejności LUKA_0, LUKA_1...)",
      question,
      clozeEls,
      cacheKey: simpleHash(question)
    };
  }

  const question = getCleanText(qtextEl || formulationEl);

  // 2. Dopasowanie (<select> w .answer)
  const selects = Array.from(queEl.querySelectorAll(".answer select"));
  if (selects.length > 0) {
    const rows = selects.map(sel => {
      const tr = sel.closest("tr") || sel.parentElement;
      const promptEl = tr?.querySelector(".text, td:first-child");
      const prompt = getCleanText(promptEl);
      const choices = Array.from(sel.options)
        .map(o => o.text.trim())
        .filter(t => t && !/^wybierz|^choose/i.test(t));
      return { prompt, choices, selectEl: sel };
    });

    const sig = question + "|" + rows.map(r => r.prompt + r.choices.join(",")).join("|");
    return {
      kind: "matching",
      qType: "Dopasowanie (podaj dokładny tekst poprawnej opcji dla każdego wiersza w matching_answers)",
      question,
      rows: rows.map(({ prompt, choices }) => ({ prompt, choices })),
      selectEls: rows.map(r => r.selectEl),
      cacheKey: simpleHash(sig)
    };
  }

  // 3. Wybór (radio / checkbox)
  const hasRadioOrCheck = !!queEl.querySelector('.answer input[type="radio"], .answer input[type="checkbox"]');
  if (hasRadioOrCheck) {
    const isMultiple = !!queEl.querySelector('.answer input[type="checkbox"]');
    let optionEls = Array.from(queEl.querySelectorAll(".answer > div"));
    if (optionEls.length === 0) {
      optionEls = Array.from(queEl.querySelectorAll(".answer tr, .answer label"));
    }

    const options = optionEls.map(el => getCleanText(el));
    const sig = question + "|" + options.join("|");

    return {
      kind: "choice",
      qType: isMultiple
        ? "Wielokrotny wybór (może być kilka poprawnych opcji)"
        : "Jednokrotny wybór (dokładnie jedna poprawna opcja)",
      question,
      options,
      optionEls,
      cacheKey: simpleHash(sig)
    };
  }

  // 4. Pojedyncze pytanie otwarte / krótkiej odpowiedzi
  const textInput = queEl.querySelector('input[type="text"], input[type="number"], textarea');
  if (textInput) {
    return {
      kind: "open",
      qType: "Pytanie otwarte / krótka odpowiedź (wpisz zwięzłą, konkretną odpowiedź w text_answer)",
      question,
      inputEl: textInput,
      cacheKey: simpleHash(question)
    };
  }

  return null;
}

// === WYŚWIETLANIE PODPOWIEDZI ===
function applyResult(queEl, parsed, result) {
  if (!result) return;
  const isHigh = result.source === "WYKLAD" && result.confidence === "HIGH";

  queEl.querySelectorAll(".ai-hint-high, .ai-hint-low").forEach(el => {
    el.classList.remove("ai-hint-high", "ai-hint-low");
  });
  queEl.querySelectorAll(".ai-inline-hint").forEach(el => el.remove());

  if (parsed.kind === "choice" && Array.isArray(result.correct_indices)) {
    const cls = isHigh ? "ai-hint-high" : "ai-hint-low";
    result.correct_indices.forEach(idx => {
      if (parsed.optionEls[idx]) parsed.optionEls[idx].classList.add(cls);
    });
  } else if (parsed.kind === "matching" && Array.isArray(result.matching_answers)) {
    parsed.selectEls.forEach((sel, idx) => {
      const ans = result.matching_answers[idx];
      if (!ans) return;
      const span = document.createElement("span");
      span.className = `ai-inline-hint ${isHigh ? "ai-high" : "ai-low"}`;
      span.textContent = `→ ${ans}`;
      sel.insertAdjacentElement("afterend", span);
    });
  } else if (parsed.kind === "cloze" && Array.isArray(result.cloze_answers)) {
    parsed.clozeEls.forEach((el, idx) => {
      const ans = result.cloze_answers[idx];
      if (!ans) return;
      const span = document.createElement("span");
      span.className = `ai-inline-hint ${isHigh ? "ai-high" : "ai-low"}`;
      span.textContent = el.tagName === "SELECT" ? `→ ${ans}` : `(${ans})`;
      el.insertAdjacentElement("afterend", span);
    });
  } else if (parsed.kind === "open" && result.text_answer) {
    const span = document.createElement("span");
    span.className = `ai-inline-hint ${isHigh ? "ai-high" : "ai-low"}`;
    span.textContent = `(${result.text_answer})`;
    parsed.inputEl.insertAdjacentElement("afterend", span);
  }

  queEl.dataset.aiState = "done";
}

// === ROZWIĄZYWANIE POJEDYNCZE I BATCH ===
async function solveSingle(queEl) {
  if (queEl.dataset.aiState === "loading") return;
  const parsed = parseQuestionDOM(queEl);
  if (!parsed || !parsed.question) return;

  queEl.dataset.aiState = "loading";
  const images = await extractImages(queEl);

  chrome.runtime.sendMessage(
    {
      type: "SOLVE_QUESTION",
      payload: {
        kind: parsed.kind,
        qType: parsed.qType,
        question: parsed.question,
        options: parsed.options,
        rows: parsed.rows,
        images
      }
    },
    response => {
      if (chrome.runtime.lastError || !response?.ok) {
        queEl.dataset.aiState = "error";
        console.warn("AI Helper error:", chrome.runtime.lastError?.message || response?.error);
        return;
      }
      try {
        sessionStorage.setItem(parsed.cacheKey, JSON.stringify(response.result));
      } catch {}
      applyResult(queEl, parsed, response.result);
    }
  );
}

async function solveAllBatch() {
  const queEls = Array.from(document.querySelectorAll(".que")).filter(
    el => el.dataset.aiState !== "done" && el.dataset.aiState !== "loading"
  );
  if (queEls.length === 0) return;

  const items = [];
  for (let i = 0; i < queEls.length; i++) {
    const parsed = parseQuestionDOM(queEls[i]);
    if (!parsed || !parsed.question) continue;
    queEls[i].dataset.aiState = "loading";
    const images = await extractImages(queEls[i]);
    items.push({
      id: `q${i}`,
      queEl: queEls[i],
      parsed,
      payload: {
        id: `q${i}`,
        kind: parsed.kind,
        qType: parsed.qType,
        question: parsed.question,
        options: parsed.options,
        rows: parsed.rows,
        images
      }
    });
  }

  if (items.length === 0) return;

  chrome.runtime.sendMessage(
    { type: "SOLVE_BATCH", payload: { questions: items.map(it => it.payload) } },
    response => {
      if (chrome.runtime.lastError || !response?.ok) {
        items.forEach(it => (it.queEl.dataset.aiState = "error"));
        console.warn("AI Helper batch error:", chrome.runtime.lastError?.message || response?.error);
        return;
      }

      const byId = new Map((response.results || []).map(r => [r.id, r]));
      items.forEach(it => {
        const res = byId.get(it.id);
        if (!res) {
          it.queEl.dataset.aiState = "error";
          return;
        }
        try {
          sessionStorage.setItem(it.parsed.cacheKey, JSON.stringify(res));
        } catch {}
        applyResult(it.queEl, it.parsed, res);
      });
    }
  );
}

// === INICJALIZACJA I PRZYWRACANIE Z CACHE ===
document.querySelectorAll(".que").forEach(queEl => {
  const parsed = parseQuestionDOM(queEl);
  if (parsed) {
    try {
      const cached = sessionStorage.getItem(parsed.cacheKey);
      if (cached) applyResult(queEl, parsed, JSON.parse(cached));
    } catch {}
  }

  const trigger = queEl.querySelector(".info");
  if (!trigger) return;

  trigger.addEventListener("click", e => {
    if (e.shiftKey) {
      solveAllBatch();
    } else {
      solveSingle(queEl);
    }
  });
});