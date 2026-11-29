const apiKeysEl = document.getElementById("apiKeys");
const priorityEl = document.getElementById("priorityMode");
const lecturesEl = document.getElementById("lecturesText");
const fileInputEl = document.getElementById("fileInput");
const charCountEl = document.getElementById("charCount");
const statusEl = document.getElementById("status");
const testBtn = document.getElementById("testBtn");
const testOutputEl = document.getElementById("testOutput");

function parseKeys() {
  return apiKeysEl.value
    .split(/\r?\n/)
    .map(k => k.trim())
    .filter(Boolean);
}

function updateCount() {
  const len = lecturesEl.value.length;
  charCountEl.textContent = len > 0
    ? `${len.toLocaleString("pl-PL")} znaków zapisanych w pamięci wtyczki`
    : "0 znaków (puste = używa pliku wyklady.txt z folderu wtyczki)";
}

chrome.storage.local.get(["apiKeys", "priorityMode", "lecturesText"], data => {
  if (Array.isArray(data.apiKeys)) {
    apiKeysEl.value = data.apiKeys.join("\n");
  }
  if (data.priorityMode) {
    priorityEl.value = data.priorityMode;
  }
  if (typeof data.lecturesText === "string") {
    lecturesEl.value = data.lecturesText;
  }
  updateCount();
});

lecturesEl.addEventListener("input", updateCount);

fileInputEl.addEventListener("change", () => {
  const file = fileInputEl.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    lecturesEl.value = String(reader.result || "");
    updateCount();
  };
  reader.readAsText(file, "UTF-8");
});

document.getElementById("clearLectures").addEventListener("click", () => {
  lecturesEl.value = "";
  fileInputEl.value = "";
  updateCount();
});

document.getElementById("saveBtn").addEventListener("click", () => {
  chrome.storage.local.set(
    {
      apiKeys: parseKeys(),
      priorityMode: priorityEl.value,
      lecturesText: lecturesEl.value
    },
    () => {
      statusEl.textContent = "Zapisano!";
      setTimeout(() => (statusEl.textContent = ""), 2500);
    }
  );
});

testBtn.addEventListener("click", () => {
  const apiKeys = parseKeys();
  testOutputEl.style.display = "block";
  testOutputEl.textContent = "";

  if (apiKeys.length === 0) {
    const errDiv = document.createElement("div");
    errDiv.className = "test-err";
    errDiv.textContent = "Wklej najpierw co najmniej jeden klucz API.";
    testOutputEl.appendChild(errDiv);
    return;
  }

  testBtn.disabled = true;
  testBtn.textContent = "Sprawdzanie...";

  chrome.runtime.sendMessage(
    { type: "TEST_KEYS", payload: { apiKeys, priorityMode: priorityEl.value } },
    response => {
      testBtn.disabled = false;
      testBtn.textContent = "Testuj klucze";
      testOutputEl.textContent = "";

      if (chrome.runtime.lastError || !response?.ok) {
        const errDiv = document.createElement("div");
        errDiv.className = "test-err";
        errDiv.textContent = `Błąd testu: ${chrome.runtime.lastError?.message || response?.error || "nieznany"}`;
        testOutputEl.appendChild(errDiv);
        return;
      }

      response.results.forEach((item, idx) => {
        const line = document.createElement("div");
        line.className = item.ok ? "test-ok" : "test-err";
        line.textContent = item.ok
          ? `Klucz #${idx + 1} (...${item.keyTail}): OK — ${item.models.length} aktywnych modeli`
          : `Klucz #${idx + 1} (...${item.keyTail}): BŁĄD — ${item.error}`;
        testOutputEl.appendChild(line);

        if (item.ok && item.models.length > 0) {
          const modelsLine = document.createElement("div");
          modelsLine.className = "test-models";
          modelsLine.textContent = `Kolejność: ${item.models.slice(0, 5).join(" → ")}`;
          testOutputEl.appendChild(modelsLine);
        }
      });
    }
  );
});