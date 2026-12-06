"use strict";

(() => {
  const navigation = [...document.querySelectorAll('.sidebar nav a')];
  const sections = navigation.map(link => document.querySelector(link.hash));
  function updateNavigation() {
    const threshold = parseFloat(getComputedStyle(sections[0]).scrollMarginTop) + 24;
    let current = sections[0];
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= threshold) current = section;
    }
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) current = sections[sections.length - 1];
    for (const link of navigation) {
      if (link.hash === "#" + current.id) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }
  window.addEventListener("scroll", updateNavigation, { passive: true });
  window.addEventListener("resize", updateNavigation);
  window.addEventListener("hashchange", updateNavigation);
  const appearance = document.getElementById("appearance-panel");
  new ResizeObserver(updateNavigation).observe(appearance);
  const SETTINGS_KEY = "enghelperSettings";
  const defaults = { openRouterKey: "", openRouterModel: "", ankiDeck: "Mining", ankiModel: "Lapis", ankiKey: "" };
  const form = document.getElementById("settings-form");
  const fields = Object.fromEntries(Array.from(form.elements).filter(element => element.name).map(element => [element.name, element]));
  const settingsFields = document.getElementById("settings-fields");
  const status = document.getElementById("status");
  const dictionaryStatus = document.getElementById("dictionary-status");
  const file = document.getElementById("dictionary-file");
  const importButton = document.getElementById("import-dictionary");
  const clearButton = document.getElementById("clear-dictionary");
  const dictionaryType = document.getElementById("dictionary-type");
  const dictionaryFiles = document.getElementById("dictionary-files");
  const installButton = document.getElementById("install-dictionaries");
  const cancelInstall = document.getElementById("cancel-install");
  const installProgress = document.getElementById("install-progress");
  let installController;
  const translations = {
    "Subplayer — Settings": "Subplayer — Настройки",
    "Subplayer Settings": "Настройки Subplayer",
    "Subtitle appearance, dictionary lookup, translation and Anki export.": "Оформление субтитров, поиск по словарю, перевод и экспорт в Anki.",
    "General": "Общие", "Appearance": "Внешний вид", "Dictionaries": "Словари", "Anki": "Anki", "Services": "Сервисы",
    "Extension language": "Язык расширения",
    "Import one JSON or TSV dictionary file. Importing replaces the current local dictionary.": "Импортируйте словарь в формате JSON или TSV. Новый словарь заменит текущий.",
    "Dictionary file": "Файл словаря", "Import dictionary": "Импортировать словарь", "Clear dictionary": "Очистить словарь",
    "Import dictionaries from files. Only the selected type is replaced; other installed dictionaries are kept.": "Импортируйте словари из файлов. Заменяется только выбранный тип; остальные установленные словари сохраняются.",
    "Dictionary type": "Тип словаря", "Detect from filename / JSON or TSV": "Определить по имени / JSON или TSV",
    "Frequency (frequency.tsv)": "Частотность (frequency.tsv)", "Pronunciations (audio/index.tsv)": "Произношение (audio/index.tsv)",
    "Install dictionaries": "Установка словарей", "Install / restore dictionaries": "Установить / восстановить словари", "Cancel": "Отмена",
    "Download the complete EngHelper set: FreeDict, Wiktionary, Simple English, CEFR, frequency and pronunciation index. The English dump is about 3.3 GB; keep this tab open. Reinstalling restores the original dictionaries and removes custom overrides. MP3 pronunciations are downloaded on demand.": "Загрузить полный набор EngHelper: FreeDict, Wiktionary, Simple English, CEFR, частотность и индекс произношений. Английский дамп занимает около 3,3 ГБ; не закрывайте вкладку. Повторная установка восстанавливает исходные словари и удаляет пользовательские замены. MP3 произношений загружаются по запросу.",
    "Choose dictionary files first.": "Сначала выберите файлы словаря.", "Installing dictionaries…": "Установка словарей…", "Sorting dictionaries…": "Сортировка словарей…",
    "Dictionaries installed.": "Словари установлены.", "Installation cancelled; previous dictionaries retained.": "Установка отменена; предыдущие словари сохранены.",
    "Could not install dictionaries.": "Не удалось установить словари.",
    "Importing dictionaries…": "Импорт словарей…",
    "Deck": "Колода", "Note type": "Тип записи", "AnkiConnect key": "Ключ AnkiConnect",
    "Sentence context is sent to Yandex for English–Russian translation, even without an OpenRouter key.": "Контекст предложения отправляется в Яндекс для перевода с английского на русский, даже без ключа OpenRouter.",
    "OpenRouter translation": "Перевод через OpenRouter", "OpenRouter API key": "API-ключ OpenRouter",
    "The key is stored locally in your browser profile without encryption. Only pressing ↻ sends the selected word, sentence and recent translations to OpenRouter; normal lookup uses dictionaries and Yandex.": "Ключ хранится в профиле браузера без шифрования. Только нажатие ↻ отправляет выбранное слово, предложение и предыдущие переводы в OpenRouter; обычный поиск использует словари и Яндекс.",
    "OpenRouter model": "Модель OpenRouter", "Enter a model ID": "Введите идентификатор модели",
    "Separate fallback model IDs with semicolons (;).": "Разделяйте идентификаторы резервных моделей точкой с запятой (;).",
    "Connection status": "Состояние подключений", "Check AnkiConnect availability, local dictionary status, and translation settings.": "Проверить AnkiConnect, состояние локального словаря и настройки перевода.",
    "Check services": "Проверить сервисы", "Save settings": "Сохранить настройки", "Settings sections": "Разделы настроек",
    "Language saved.": "Язык сохранён.", "Settings saved.": "Настройки сохранены.",
    "No dictionary imported.": "Словарь не импортирован.", "Could not read dictionary status.": "Не удалось получить состояние словаря.",
    "Dictionary tools are unavailable.": "Инструменты словаря недоступны.", "Choose a JSON or TSV dictionary file first.": "Сначала выберите файл словаря JSON или TSV.",
    "Local dictionary cleared.": "Локальный словарь очищен.", "Checking connection…": "Проверка подключения…",
    "EngHelper connection failed.": "Не удалось подключиться к EngHelper.", "AnkiConnect": "AnkiConnect",
    "available": "доступен", "unavailable": "недоступен", "configured": "настроен", "not configured": "не настроен",
    "dictionary": "словарь", "entries": "записей", "translation": "перевод", "Warning": "Предупреждение",
    "Imported": "Импортировано", "Settings sections": "Разделы настроек", "record": "запись", "records": "записи", "of records": "записей",
    "Could not save language.": "Не удалось сохранить язык.", "Could not save settings.": "Не удалось сохранить настройки.", "Could not load language.": "Не удалось загрузить язык.", "Could not load settings.": "Не удалось загрузить настройки.", "Could not import dictionary.": "Не удалось импортировать словарь.", "Could not clear dictionary.": "Не удалось очистить словарь.",
    "Dictionary exceeds 32 MiB": "Размер словаря превышает 32 МиБ", "Dictionary JSON must be an array of entries": "JSON словаря должен содержать массив записей",
    "TSV requires a word header and supported, unique column names": "В TSV необходим столбец word и уникальные поддерживаемые названия столбцов",
    "Choose a .json or .tsv dictionary": "Выберите словарь в формате .json или .tsv",
    "Dictionary must contain 1–100000 entries": "Словарь должен содержать от 1 до 100 000 записей",
    "Dictionary contains duplicate words (case-insensitive)": "В словаре есть повторяющиеся слова (без учёта регистра)",
    "Dictionary word is required": "Для записи словаря требуется слово", "Invalid dictionary entry": "Некорректная запись словаря",
    "Dictionary audio must be base64 MP3 data": "Аудио словаря должно быть MP3 в формате base64"

  };
  let language = "en";
  let dictionaryInfo = null;
  const t = text => language === "ru" ? translations[text] || text : text;
  function entryNoun(count) {
    const remainder100 = count % 100;
    const remainder10 = count % 10;
    return remainder100 >= 11 && remainder100 <= 14 || remainder10 === 0 || remainder10 >= 5 ? "записей" : remainder10 === 1 ? "запись" : "записи";
  }
  function countEntries(count) {
    if (language !== "ru") return `${count} entries`;
    const remainder100 = count % 100;
    const remainder10 = count % 10;
    const word = remainder100 >= 11 && remainder100 <= 14 ? "of records" : remainder10 === 1 ? "record" : remainder10 >= 2 && remainder10 <= 4 ? "records" : "of records";
    return `${count} ${t(word)}`;
  }
  function translatedError(message) {
    if (language !== "ru") return message;
    const field = message.match(/^Invalid dictionary field: (.+)$/);
    if (field) return `Некорректное поле словаря: ${field[1]}`;
    const row = message.match(/^Wrong column count on TSV row (\d+)$/);
    if (row) return `Неверное число столбцов в строке TSV ${row[1]}`;
    return t(message);
  }
  function translatePage() {
    document.documentElement.lang = language;
    document.title = t("Subplayer — Settings");
    for (const element of document.querySelectorAll("[data-i18n]")) {
      const text = t(element.dataset.i18n);
      const textNode = Array.from(element.childNodes).find(node => node.nodeType === Node.TEXT_NODE);
      if (textNode) textNode.nodeValue = text;
      else element.textContent = text;
    }
    for (const element of document.querySelectorAll("[data-i18n-placeholder]")) element.placeholder = t(element.dataset.i18nPlaceholder);
    for (const element of document.querySelectorAll("[data-i18n-aria]")) element.setAttribute("aria-label", t(element.dataset.i18nAria));
    showDictionaryStatus(dictionaryInfo);
  }
  const languageSelect = document.getElementById("settings-language");
  function setLanguage(value) {
    language = value === "ru" ? "ru" : "en";
    translatePage();
    window.dispatchEvent(new CustomEvent("subplayer-language-change", { detail: language }));
  }
  browser.storage.local.get("settingsLanguage").then(saved => {
    languageSelect.value = saved.settingsLanguage === "ru" ? "ru" : "en";
    setLanguage(languageSelect.value);
    languageSelect.disabled = false;
  }).catch(error => report(error.message || "Could not load language."));
  languageSelect.addEventListener("change", async () => {
    try {
      await browser.storage.local.set({ settingsLanguage: languageSelect.value });
      setLanguage(languageSelect.value);
      report("Language saved.");
    } catch (error) { report(error.message || "Could not save language."); }
  });

  function report(message) { status.textContent = translatedError(message); }
  function showDictionaryStatus(info) {
    dictionaryInfo = info;
    dictionaryStatus.textContent = info && info.count
      ? `${info.name || (language === "ru" ? "Словарь" : "Dictionary")}: ${countEntries(info.count)}`
      : t("No dictionary imported.");
    if (info?.warnings?.length) dictionaryStatus.textContent += ` ${t("Warning")}: ${info.warnings.map(translatedError).join("; ")}`;
    clearButton.disabled = !info || !info.count;
    dictionaryFiles.replaceChildren(...(info?.files || []).map(file => {
      const item = document.createElement("li");
      item.textContent = file.name + (file.size === null ? "" : ` — ${(file.size / 1024 / 1024).toFixed(2)} MiB`);
      return item;
    }));
  }
  async function refreshDictionaryStatus() {
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      showDictionaryStatus(await globalThis.SubplayerDictionary.status());
    } catch (error) {
      dictionaryStatus.textContent = translatedError(error.message || "Could not read dictionary status.");
      clearButton.disabled = true;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const settings = Object.fromEntries(Object.keys(defaults).map(key => [key, fields[key].value.trim()]));
    try {
      await browser.storage.local.set({ [SETTINGS_KEY]: settings });
      report("Settings saved.");
    } catch (error) { report(error.message || "Could not save settings."); }
  });

  document.getElementById("test-connection").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    report("Checking connection…");
    try {
      const response = await browser.runtime.sendMessage({ action: "status" });
      if (!response || !response.ok) throw new Error(response && response.error || "EngHelper connection failed.");
      const result = response.result || {};
      const anki = result.export ? "available" : "unavailable";
      const dictionaryCount = Number.isFinite(result.dictionary && result.dictionary.count) ? result.dictionary.count : 0;
      const translation = result.translationConfigured ? "configured" : "not configured";
      const details = `${t("AnkiConnect")}: ${t(anki)}; ${t("dictionary")}: ${countEntries(dictionaryCount)}; ${t("translation")}: ${t(translation)}.`;
      report([details, result.warning ? `${t("Warning")}: ${translatedError(result.warning)}` : ""].filter(Boolean).join(" "));
    } catch (error) { report(error.message || "EngHelper connection failed."); }
    finally { button.disabled = false; }
  });

  function dictionaryBusy(busy) {
    importButton.disabled = busy;
    installButton.disabled = busy;
    dictionaryType.disabled = busy;
    file.disabled = busy;
    clearButton.disabled = busy || !dictionaryInfo?.count;
  }
  cancelInstall.addEventListener("click", () => installController?.abort());
  installButton.addEventListener("click", async () => {
    dictionaryBusy(true);
    installController = new AbortController();
    cancelInstall.hidden = false;
    report("Installing dictionaries…");
    try {
      const result = await SubplayerDictionary.installDefaults(message => { installProgress.textContent = t(message); }, installController.signal);
      showDictionaryStatus(result);
      report("Dictionaries installed.");
    } catch (error) {
      report(error.name === "AbortError" ? "Installation cancelled; previous dictionaries retained." : error.message || "Could not install dictionaries.");
    } finally {
      installController = null;
      cancelInstall.hidden = true;
      installProgress.textContent = "";
      dictionaryBusy(false);
    }
  });

  importButton.addEventListener("click", async () => {
    if (!file.files?.length) { report("Choose dictionary files first."); return; }
    dictionaryBusy(true);
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      const result = await globalThis.SubplayerDictionary.importFiles(file.files, dictionaryType.value);
      showDictionaryStatus(result);
      report(language === "ru"
        ? `Импортировано ${result.count} ${entryNoun(result.count)} из ${result.name}.`
        : `Imported ${result.count} entries from ${result.name}.`);
    } catch (error) { report(error.message || "Could not import dictionary."); }
    finally { dictionaryBusy(false); file.value = ""; }
  });

  clearButton.addEventListener("click", async () => {
    dictionaryBusy(true);
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      await globalThis.SubplayerDictionary.clear();
      await refreshDictionaryStatus();
      report("Local dictionary cleared.");
    } catch (error) { report(error.message || "Could not clear dictionary."); }
    finally { await refreshDictionaryStatus(); dictionaryBusy(false); }
  });

  (async () => {
    try {
      const saved = await browser.storage.local.get(SETTINGS_KEY);
      const settings = { ...defaults, ...(saved[SETTINGS_KEY] || {}) };
      Object.keys(defaults).forEach(key => { fields[key].value = settings[key] || ""; });
    } catch (error) { report(error.message || "Could not load settings."); }
    finally { settingsFields.disabled = false; }
    await refreshDictionaryStatus();
  })();
})();
