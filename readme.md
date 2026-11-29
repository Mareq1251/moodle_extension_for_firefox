# Moodle AI Helper

Rozszerzenie do przeglądarki **Mozilla Firefox** wspierające rozwiązywanie testów i quizów na platformie Moodle (motyw `boost` oraz inne standardowe motywy oparte na `mod_quiz`) z wykorzystaniem modeli **Google Gemini** oraz własnych materiałów wykładowych.

---

## Możliwości

- **Obsługiwane typy pytań Moodle:**
  - wybór jednokrotny (`radio`),
  - wybór wielokrotny (`checkbox`),
  - dopasowanie (`matching` / listy `<select>`),
  - pytania otwarte / krótka odpowiedź (`shortanswer`),
  - pytania wielolukowe **Cloze** (`multianswer` — mieszane listy rozwijane i pola tekstowe).
- **Ekstrakcja wzorów i obrazków:** automatyczne wyciąganie czystego kodu **LaTeX** (MathJax / KaTeX) oraz przesyłanie obrazków zawartych w pytaniach.
- **Baza wiedzy z wykładów + Mini-RAG:** możliwość wgrania własnych notatek w pliku `.txt`:
  - do **90 000 znaków** (ok. 45–50 stron A4) dla modeli Gemini — przesyłany jest cały tekst notatek,
  - powyżej limitu (lub dla modeli Gemma przy progu **14 000 znaków**) — lokalny filtr **Mini-RAG** dobiera najbardziej dopasowane akapity.
- **Tryb pojedynczy i zbiorczy (Batch):** rozwiązywanie jednego pytania lub wszystkich pytań na stronie w jednym zapytaniu do API.
- **Dyskretny interfejs:** podpowiedzi są domyślnie ukryte i wyświetlają się wyłącznie podczas przytrzymania **prawego klawisza `Ctrl`**.
- **Lokalny cache (`sessionStorage`):** raz uzyskane odpowiedzi są zapamiętywane w ramach sesji karty.

---

## Instalacja w Firefox

### Opcja 1: Instalacja na stałe z podpisanego pliku `.xpi` (zalecana)
1. Pobierz podpisany plik `.xpi` (z zakładki *Releases* lub z [panelu dewelopera Mozilli](https://addons.mozilla.org/pl/developers/addons)).
2. Przeciągnij plik `.xpi` na otwarte okno Firefoksa **lub** otwórz `about:addons` → kliknij ikonę koła zębatego → **Zainstaluj dodatek z pliku...** i wskaż plik `.xpi`.
3. Potwierdź instalację.

### Opcja 2: Instalacja tymczasowa (tryb deweloperski)
1. Sklonuj lub pobierz repozytorium na dysk.
2. Wpisz w pasek adresu Firefoksa `about:debugging#/runtime/this-firefox`.
3. Kliknij **Wczytaj tymczasowy dodatek...** i wybierz plik `manifest.json` z folderu projektu.
*(Uwaga: dodatek tymczasowy znika po zamknięciu przeglądarki.)*

---

## Konfiguracja przed pierwszym użyciem

1. Otwórz w Firefoksie `about:addons` i kliknij nazwę zainstalowanego dodatku.
2. W zakładce **Uprawnienia i dane** włącz oba przełączniki dostępu (w zakładce *Szczegóły* możesz dodatkowo zezwolić na działanie w oknach prywatnych).
3. Przejdź do zakładki **Opcje**:
   - wklej swój klucz (lub kilka kluczy) API z [Google AI Studio](https://aistudio.google.com/apikey),
   - opcjonalnie wgraj plik tekstowy z notatkami (`.txt`),
   - kliknij **Zapisz ustawienia**,
   - kliknij **Testuj klucze**, aby zweryfikować połączenie z API (zielony status `OK`).

---

## Obsługa podczas quizu

Rozszerzenie uruchamia się automatycznie na stronach pasujących do wzorca `*://*/*mod/quiz/*`.

| Akcja | Działanie |
| :--- | :--- |
| **Kliknięcie w blok `.info`** (pole z numerem pytania) | Wysyła pojedyncze pytanie do analizy |
| **`Shift + kliknięcie` w blok `.info`** | Tryb **Batch** — rozwiązuje wszystkie nierozwiązane pytania na stronie w jednym zapytaniu |
| **Przytrzymanie prawego `Ctrl`** | Wyświetla podpowiedzi oraz status przetwarzania (puszczenie klawisza natychmiast wszystko ukrywa) |

### Oznaczenia wizualne (widoczne tylko przy prawym `Ctrl`)
- **Ciemnoszara kropka `.` lub szary tekst `→ opcja` / `(odpowiedź)`:** wysoka pewność odpowiedzi opartej na wgranych notatkach (`WYKLAD`).
- **Pomarańczowa kropka `.` lub pomarańczowy tekst:** odpowiedź spoza wgranych notatek (`SIEC`) lub niższa pewność modelu.
- **Kropka w prawym górnym rogu bloku `.info`:**
  - szara — trwa przetwarzanie zapytania (dodatkowo kursor zmienia się na `progress`),
  - czerwona — błąd zapytania (np. limit API `429` lub brak sieci; szczegóły w konsoli `F12`).

---

## Jak przygotować plik z notatkami (`.txt`)

Aby zmaksymalizować skuteczność i nie przekraczać limitów TPM darmowego API Google:
- Staraj się zmieścić notatki w **90 000 znaków** — wtedy model analizuje 100% materiału semantycznie, bez filtrowania.
- Oddzielaj osobne zagadnienia i sekcje **pustą linią** (podwójny `Enter`), aby w razie uruchomienia Mini-RAG skrypt mógł dzielić tekst na spójne akapity.
- Wzory matematyczne warto zapisywać w składni **LaTeX** (`$...$` lub `$$...$$`).
- Usuń zbędne stopki, numery slajdów i spisy treści ze zrzutów PDF.

---

## Aktualizacja i podpisywanie nowej wersji (`.xpi`)

1. Wprowadź zmiany w kodzie (np. w `content.js` lub `background.js`).
2. Zwiększ numer wersji w `manifest.json` (np. `"version": "2.2"`).
3. Spakuj **zawartość folderu rozszerzenia** (nie sam folder nadrzędny — `manifest.json` musi być w głównym katalogu archiwum) do pliku `.zip`.
4. Wejdź na [addons.mozilla.org/pl/developers/addons](https://addons.mozilla.org/pl/developers/addons), kliknij **Nowa wersja**, wybierz dystrybucję **Samodzielnie (Unlisted)** i prześlij plik `.zip`.
5. Na pytanie o przesłanie kodu źródłowego wybierz **Nie** (kod nie jest minifikowany ani budowany przez bundlery).
6. Po automatycznym podpisaniu (1–5 min) pobierz gotowy plik `.xpi`.

---

## Znane ograniczenia

- Rozszerzenie nie działa w **Safe Exam Browser (SEB)**, ponieważ SEB uruchamia własną, odizolowaną przeglądarkę bez dodatków.
- Niestandardowe typy pytań (np. *przeciągnij i upuść / drag & drop*, *CodeRunner*, *STACK*) nie są obecnie obsługiwane przez parser DOM.
- Domyślna kolorystyka podpowiedzi jest zoptymalizowana pod jasny motyw Moodle (`boost`). W przypadku korzystania z zewnętrznych rozszerzeń przyciemniających (np. Dark Reader) zaleca się ich wyłączenie na domenie Moodle.