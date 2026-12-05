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
  const translations = {
    "Subplayer — Settings": "Subplayer — Настройки",
    "Subplayer Settings": "Настройки Subplayer",
    "Subtitle appearance, dictionary lookup, translation and Anki export.": "Оформление субтитров, поиск по словарю, перевод и экспорт в Anki.",
    "General": "Общие", "Appearance": "Внешний вид", "Dictionaries": "Словари", "Anki": "Anki", "Services": "Сервисы",
    "Extension language": "Язык расширения",
    "Import one JSON or TSV dictionary file. Importing replaces the current local dictionary.": "Импортируйте словарь в формате JSON или TSV. Новый словарь заменит текущий.",
    "Dictionary file": "Файл словаря", "Import dictionary": "Импортировать словарь", "Clear dictionary": "Очистить словарь",
    "Deck": "Колода", "Note type": "Тип записи", "AnkiConnect key": "Ключ AnkiConnect",
    "OpenRouter translation": "Перевод через OpenRouter", "OpenRouter API key": "API-ключ OpenRouter",
    "The key is stored locally in your browser profile without encryption. When configured, the selected word and sentence are sent to OpenRouter for lookup.": "Ключ хранится в профиле браузера без шифрования. При его настройке выбранное слово и предложение отправляются в OpenRouter для поиска.",
    "OpenRouter model": "Модель OpenRouter", "Enter a model ID": "Введите идентификатор модели",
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
    clearButton.disabled = !info || !info.count;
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

  importButton.addEventListener("click", async () => {
    if (!file.files || !file.files[0]) { report("Choose a JSON or TSV dictionary file first."); return; }
    importButton.disabled = true;
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      const result = await globalThis.SubplayerDictionary.importFile(file.files[0]);
      showDictionaryStatus(result);
      report(language === "ru"
        ? `Импортировано ${result.count} ${entryNoun(result.count)} из ${result.name}.`
        : `Imported ${result.count} entries from ${result.name}.`);
    } catch (error) { report(error.message || "Could not import dictionary."); }
    finally { importButton.disabled = false; file.value = ""; }
  });

  clearButton.addEventListener("click", async () => {
    clearButton.disabled = true;
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      await globalThis.SubplayerDictionary.clear();
      await refreshDictionaryStatus();
      report("Local dictionary cleared.");
    } catch (error) { report(error.message || "Could not clear dictionary."); }
    finally { await refreshDictionaryStatus(); }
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
