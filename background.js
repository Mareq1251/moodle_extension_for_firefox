const PREFIXES_BY_MODE = {
  quota: [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3-flash",
    "gemma-4-31b",
    "gemma-4-26b"
  ],
  search: [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3-flash",
    "gemma-4-31b",
    "gemma-4-26b"
  ]
};

const EXCLUDED_KEYWORDS = [
  "tts", "image", "live", "audio", "transcribe",
  "translate", "embedding", "robotics", "computer-use"
];

let bundledLecturesCache = null;
const modelsCache = new Map();
const cooldownUntil = new Map();

async function getSettings() {
  const data = await chrome.storage.local.get([
    "apiKeys",
    "priorityMode",
    "lecturesText"
  ]);

  let lectures = (data.lecturesText || "").trim();
  if (!lectures) {
    if (bundledLecturesCache === null) {
      try {
        const res = await fetch(chrome.runtime.getURL("wyklady.txt"));
        bundledLecturesCache = await res.text();
      } catch {
        bundledLecturesCache = "";
      }
    }
    lectures = bundledLecturesCache;
  }

  return {
    apiKeys: Array.isArray(data.apiKeys) ? data.apiKeys : [],
    priorityMode: data.priorityMode || "quota",
    lectures
  };
}

// === MINI-RAG ===
function tokenize(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(w => w.length >= 3)
    .map(w => (w.length >= 6 ? w.slice(0, 5) : w));
}

function selectRelevantContext(fullText, queryText, maxChars) {
  if (!fullText || fullText.length <= maxChars) return fullText;

  const rawBlocks = fullText.split(/\n{2,}/);
  const chunks = [];
  let buffer = "";

  for (const block of rawBlocks) {
    if ((buffer + "\n\n" + block).length <= 1200) {
      buffer = buffer ? buffer + "\n\n" + block : block;
    } else {
      if (buffer) chunks.push(buffer);
      buffer = block.length > 1400 ? block.slice(0, 1400) : block;
    }
  }
  if (buffer) chunks.push(buffer);

  const queryTerms = new Set(tokenize(queryText));
  if (queryTerms.size === 0) return fullText.slice(0, maxChars);

  const scored = chunks.map((text, idx) => {
    const chunkTerms = tokenize(text);
    let score = 0;
    for (const term of chunkTerms) {
      if (queryTerms.has(term)) score++;
    }
    return { idx, text, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const selected = [];
  let total = 0;
  for (const item of scored) {
    if (total + item.text.length + 4 > maxChars) continue;
    selected.push(item);
    total += item.text.length + 4;
    if (total >= maxChars * 0.92) break;
  }

  selected.sort((a, b) => a.idx - b.idx);
  return selected.map(s => s.text).join("\n\n");
}

// === WYKRYWANIE MODELI I COOLDOWN ===
function matchesPrefix(id, prefix) {
  if (id === prefix) return true;
  if (!id.startsWith(prefix + "-")) return false;
  if (!prefix.includes("lite") && id.includes("lite")) return false;
  return true;
}

function modelMetadata(id) {
  const isGemma = id.startsWith("gemma");
  return {
    id,
    search: id.startsWith("gemini-2.5"),
    system: !isGemma,
    maxChars: isGemma ? 14000 : 90000
  };
}

function filterAndOrderModels(rawModels, priorityMode) {
  const prefixes = PREFIXES_BY_MODE[priorityMode] || PREFIXES_BY_MODE.quota;
  const validIds = rawModels
    .filter(m => m.supportedGenerationMethods?.includes("generateContent"))
    .map(m => m.name.replace(/^models\//, ""))
    .filter(id => !EXCLUDED_KEYWORDS.some(kw => id.includes(kw)));

  const ordered = [];
  const seen = new Set();

  for (const prefix of prefixes) {
    for (const id of validIds) {
      if (matchesPrefix(id, prefix) && !seen.has(id)) {
        seen.add(id);
        ordered.push(modelMetadata(id));
      }
    }
  }
  return ordered;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getAvailableModels(apiKey, priorityMode) {
  const cacheKey = `${apiKey.slice(-6)}::${priorityMode}`;
  if (modelsCache.has(cacheKey)) return modelsCache.get(cacheKey);

  const prefixes = PREFIXES_BY_MODE[priorityMode] || PREFIXES_BY_MODE.quota;

  try {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
      {},
      8000
    );
    const data = await res.json();
    if (res.ok && Array.isArray(data.models)) {
      const ordered = filterAndOrderModels(data.models, priorityMode);
      if (ordered.length > 0) {
        modelsCache.set(cacheKey, ordered);
        return ordered;
      }
    }
  } catch {
    // Fallback na domyślne prefiksy
  }

  return prefixes.map(modelMetadata);
}

function isCoolingDown(keyId) {
  const until = cooldownUntil.get(keyId);
  if (!until) return false;
  if (Date.now() > until) {
    cooldownUntil.delete(keyId);
    return false;
  }
  return true;
}

function setCooldown(keyId, minutes) {
  cooldownUntil.set(keyId, Date.now() + minutes * 60 * 1000);
}

async function callGoogleWithFallback({
  systemPrompt,
  buildUserPrompt,
  queryForRag,
  images = [],
  timeoutMs = 15000
}) {
  const { apiKeys, priorityMode, lectures } = await getSettings();
  if (apiKeys.length === 0) {
    throw new Error("Brak klucza API. Dodaj go w about:addons -> Opcje.");
  }

  let lastError = "Wszystkie modele/klucze są chwilowo niedostępne lub w cooldownie.";

  for (const apiKey of apiKeys) {
    const keyTail = apiKey.slice(-6);
    if (isCoolingDown(`KEY::${keyTail}`)) continue;

    const models = await getAvailableModels(apiKey, priorityMode);

    for (const model of models) {
      const cdKey = `${keyTail}::${model.id}`;
      if (isCoolingDown(cdKey)) continue;

      try {
        const context = selectRelevantContext(lectures, queryForRag, model.maxChars);
        const userText = buildUserPrompt(context);

        const parts = [{ text: model.system ? userText : `${systemPrompt}\n\n${userText}` }];
        for (const img of images) {
          if (img?.data && img?.mimeType) {
            parts.push({
              inline_data: { mime_type: img.mimeType, data: img.data }
            });
          }
        }

        const body = {
          contents: [{ role: "user", parts }],
          generationConfig: { temperature: 0.0 }
        };

        if (model.system) {
          body.system_instruction = { parts: [{ text: systemPrompt }] };
        }
        if (model.search) {
          body.tools = [{ google_search: {} }];
        } else if (model.system) {
          body.generationConfig.responseMimeType = "application/json";
        }

        const response = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          },
          timeoutMs
        );

        const data = await response.json();

        if (!response.ok) {
          const msg = data.error?.message || `HTTP ${response.status}`;
          lastError = `[${model.id}] ${msg}`;

          if (response.status === 401 || response.status === 403) {
            setCooldown(`KEY::${keyTail}`, 1440);
            break;
          }
          if (response.status === 404) {
            setCooldown(cdKey, 1440);
          } else if (response.status === 429) {
            const isDaily = /per day|daily|RPD/i.test(msg);
            setCooldown(cdKey, isDaily ? 60 : 5);
          } else if (response.status === 503) {
            setCooldown(cdKey, 2);
          }
          continue;
        }

        const rawText = data.candidates?.[0]?.content?.parts
          ?.map(p => p.text || "")
          .join("") || "";

        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          lastError = `[${model.id}] Nieprawidłowy JSON`;
          continue;
        }

        return JSON.parse(jsonMatch[0]);
      } catch (err) {
        lastError = err.name === "AbortError"
          ? `[${model.id}] Timeout (${timeoutMs / 1000}s)`
          : `[${model.id}] ${err.message}`;
      }
    }
  }

  throw new Error(lastError);
}

// === FORMATOWANIE PYTAŃ I PROMPTY ===
function formatQuestionBlock(q) {
  let text = `TYP: ${q.qType}\nPYTANIE:\n${q.question}`;
  if (q.kind === "choice" && q.options?.length) {
    text += "\nOPCJE:\n" + q.options.map((o, i) => `[${i}] ${o}`).join("\n");
  } else if (q.kind === "matching" && q.rows?.length) {
    text += "\nDOPASOWANIA:\n" + q.rows
      .map((r, i) => `Wiersz ${i}: "${r.prompt}" | Wybory: ${r.choices.map((c, j) => `[${j}] ${c}`).join(", ")}`)
      .join("\n");
  }
  return text;
}

const SINGLE_SYSTEM_PROMPT = `Jesteś precyzyjnym asystentem egzaminacyjnym.
ZASADY:
1. Najpierw szukaj odpowiedzi WYŁĄCZNIE w sekcji MATERIAŁY Z WYKŁADÓW.
2. Dopiero gdy w materiałach brakuje informacji, użyj wyszukiwarki Google lub wiedzy ogólnej.
3. Zwróć WYŁĄCZNIE poprawny obiekt JSON w formacie:
{
  "reasoning": "krótka analiza krok po kroku",
  "source": "WYKLAD" albo "SIEC",
  "confidence": "HIGH" albo "LOW",
  "correct_indices": [0],
  "matching_answers": ["tekst opcji dla wiersza 0"],
  "cloze_answers": ["odpowiedź dla LUKA_0", "odpowiedź dla LUKA_1"],
  "text_answer": "krótka odpowiedź dla pytania otwartego"
}
Wypełnij pole odpowiednie dla typu pytania (pozostałe zostaw puste: [] lub "").`;

const BATCH_SYSTEM_PROMPT = `Jesteś precyzyjnym asystentem egzaminacyjnym. Rozwiąż WSZYSTKIE podane pytania.
ZASADY:
1. Najpierw szukaj odpowiedzi WYŁĄCZNIE w sekcji MATERIAŁY Z WYKŁADÓW.
2. Dopiero gdy brakuje informacji, użyj wyszukiwarki Google lub wiedzy ogólnej.
3. Zwróć WYŁĄCZNIE obiekt JSON:
{
  "results": [
    {
      "id": "id_pytania",
      "source": "WYKLAD" albo "SIEC",
      "confidence": "HIGH" albo "LOW",
      "correct_indices": [0],
      "matching_answers": [],
      "cloze_answers": [],
      "text_answer": ""
    }
  ]
}`;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "TEST_KEYS") {
    (async () => {
      try {
        const { apiKeys = [], priorityMode = "quota" } = msg.payload || {};
        modelsCache.clear();
        cooldownUntil.clear();

        const results = [];
        for (const apiKey of apiKeys) {
          const keyTail = apiKey.slice(-6);
          try {
            const res = await fetchWithTimeout(
              `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
              {},
              10000
            );
            const data = await res.json();

            if (!res.ok) {
              results.push({
                ok: false,
                keyTail,
                error: data.error?.message || `HTTP ${res.status}`,
                models: []
              });
              continue;
            }

            const ordered = filterAndOrderModels(data.models || [], priorityMode);
            if (ordered.length === 0) {
              results.push({
                ok: false,
                keyTail,
                error: "Klucz działa, ale brak obsługiwanych modeli tekstowych.",
                models: []
              });
            } else {
              results.push({
                ok: true,
                keyTail,
                models: ordered.map(m => m.id)
              });
            }
          } catch (err) {
            results.push({
              ok: false,
              keyTail,
              error: err.name === "AbortError" ? "Timeout (10s)" : err.message,
              models: []
            });
          }
        }
        sendResponse({ ok: true, results });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === "SOLVE_QUESTION") {
    (async () => {
      try {
        const q = msg.payload;
        const block = formatQuestionBlock(q);
        const result = await callGoogleWithFallback({
          systemPrompt: SINGLE_SYSTEM_PROMPT,
          buildUserPrompt: ctx => `MATERIAŁY Z WYKŁADÓW:\n${ctx}\n\n---\n${block}`,
          queryForRag: block,
          images: q.images || [],
          timeoutMs: 15000
        });
        sendResponse({ ok: true, result });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === "SOLVE_BATCH") {
    (async () => {
      try {
        const questions = msg.payload.questions || [];
        const allBlocks = questions
          .map(q => `=== ID: ${q.id} ===\n${formatQuestionBlock(q)}`)
          .join("\n\n");
        const allImages = questions.flatMap(q => q.images || []).slice(0, 6);

        const result = await callGoogleWithFallback({
          systemPrompt: BATCH_SYSTEM_PROMPT,
          buildUserPrompt: ctx => `MATERIAŁY Z WYKŁADÓW:\n${ctx}\n\n---\n${allBlocks}`,
          queryForRag: allBlocks,
          images: allImages,
          timeoutMs: 25000
        });
        sendResponse({ ok: true, results: result.results || [] });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }
});