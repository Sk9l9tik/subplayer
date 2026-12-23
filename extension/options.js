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
  const PROFILES_KEY = "translationProfiles";
  const apiFields = ["translationUrl", "openRouterKey", "openRouterModel"];
  const defaults = { componentMode: "all", wordProvider: "yandex", translationUrl: "https://openrouter.ai/api/v1/chat/completions", openRouterKey: "", openRouterModel: "", ankiDeck: "Mining", ankiModel: "Lapis", ankiKey: "" };
  const form = document.getElementById("settings-form");
  const fields = Object.fromEntries(Array.from(form.elements).filter(element => element.name).map(element => [element.name, element]));
  const settingsFields = document.getElementById("settings-fields");
  const overrides = [...document.querySelectorAll('#model-options [name]')];
  const mapping = new Map();
  const lapis = ['Expression', 'ExpressionFurigana', 'ExpressionReading', 'MainDefinition', 'Glossary', 'Sentence', 'Frequency', 'MiscInfo', 'ExpressionAudio', 'SentenceAudio', 'Picture'];
  for (const source of [...lapis, 'Translation', 'SentenceTranslation', 'Source', 'URL']) {
    const label = document.createElement('label'); label.textContent = source;
    const input = document.createElement('input'); input.type = 'text'; input.maxLength = 256;
    input.defaultValue = lapis.includes(source) ? source : '';
    label.append(input); document.getElementById('field-map').append(label);
    mapping.set(source, input);
  }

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
  const manageButton = document.getElementById("manage-dictionaries");
  const profileSelect = document.getElementById("service-profile");
  const profileName = document.getElementById("profile-name");
  const providerSelect = document.getElementById("translation-provider");
  const saveProfile = document.getElementById("save-profile");
  const updateProfile = document.getElementById("update-profile");
  const deleteProfile = document.getElementById("delete-profile");
  let profiles = [];
  let selectedProfile = "";
  let installController;
  const translations = {
    "Subplayer — Settings": "Subplayer — Настройки",
    "Subplayer Settings": "Настройки Subplayer",
    "Subtitle appearance, dictionary lookup, translation and Anki export.": "Оформление субтитров, поиск по словарю, перевод и экспорт в Anki.",
    "General": "Общие", "Shortcuts": "Сочетания клавиш", "Appearance": "Внешний вид", "Dictionaries": "Словари", "Anki": "Anki", "Services": "Сервисы",
    "Click a shortcut and press a new combination. Backspace clears it, Esc cancels, ↺ restores the default. Firefox may reserve some combinations.": "Нажмите на сочетание и введите новое. Backspace — очистить, Esc — отменить, ↺ — вернуть исходное. Некоторые сочетания зарезервированы Firefox.",
    "Bare arrows follow the arrow setting in Services. Esc always closes a dialog.": "Стрелки без модификаторов зависят от настройки в разделе «Сервисы». Esc всегда закрывает диалог.",
    "Audio before speech (ms)": "Отступ до реплики (мс)", "Audio after speech (ms)": "Отступ после реплики (мс)",
    "Translation cache (minutes)": "Кеш переводов (минуты)",
    "0 disables and clears the local translation cache. Changes save automatically.": "0 отключает и очищает локальный кеш переводов. Изменения сохраняются автоматически.",
    "Import subtitles": "Импорт субтитров", "Previous sentence": "Предыдущее предложение", "Next sentence": "Следующее предложение",
    "Anki button": "Кнопка Anki", "Translate again": "Перевести ещё раз", "Submit Anki form": "Отправить форму Anki",
    "Replay segment": "Прослушать отрывок", "Record audio": "Записать аудио", "Download audio": "Скачать аудио",
    "Press keys…": "Нажмите клавиши…", "Restore shortcut": "Восстановить сочетание", "Shortcut already in use.": "Сочетание уже используется.",
    "Use Ctrl, Alt or Command with a key, or a function key.": "Нажмите клавишу с Ctrl, Alt или Command либо функциональную клавишу.",
    "Subtitle transcript (alternate)": "Панель субтитров (запасное сочетание)",
    "Toggle subtitles": "Включить или выключить субтитры", "Restore subtitle position": "Восстановить положение субтитров", "Open toolbar popup": "Открыть меню расширения",
    "Subtitle transcript": "Панель субтитров",
    "Transcript placement": "Расположение панели субтитров", "Sidebar": "Сбоку", "Over video": "Поверх видео",
    "To put the sidebar on the right, choose Customize sidebar in Firefox. Drag its edge to resize it.": "Чтобы перенести панель вправо, откройте «Настроить боковую панель» в Firefox. Чтобы изменить ширину, перетащите её границу.",
    "Transcript placement saved.": "Расположение панели субтитров сохранено.",
    "Player controls": "Панель плеера", "Quick export from dictionary": "Быстрый экспорт из словаря", "Close dialog": "Закрыть окно", "Previous / next sentence (if enabled)": "Предыдущее / следующее предложение (если включено)",
    "Mining button default action": "Действие кнопки + Anki", "Show Anki dialog": "Открыть окно Anki", "Update last card": "Обновить последнюю карточку", "Select cards to update": "Выбрать карточки для обновления", "Export card": "Экспортировать сразу", "None": "Отключить",
    "Tag by title, season or YouTube channel": "Добавлять теги по названию, сезону или YouTube-каналу",
    "Field mapping": "Сопоставление полей", "Enter Anki field names. Clear unused fields. Expression identifies duplicates.": "Укажите названия полей Anki. Очистите ненужные поля. По полю Expression проверяются дубликаты.",
    "Custom fields": "Пользовательские поля", "Add custom field": "Добавить поле",
    "Anki field name": "Название поля Anki", "Remove custom field": "Удалить поле",
    "Add fields that already exist on your Anki note type. Enter their values under Additional fields when exporting.": "Добавьте поля, которые уже есть в типе записи Anki. При экспорте их можно заполнить в разделе Additional fields.",
    "Each custom Anki field needs a unique name that is not already mapped above.": "Название пользовательского поля должно быть уникальным и не должно использоваться в настройках выше.",
    "Export queue": "Очередь экспорта", "Retry now": "Повторить сейчас", "Remove": "Удалить", "Remove this local export?": "Удалить этот экспорт из очереди?",
    "Pending cards and attachments stay on this device. Automatic retry every minute. Review errors before retrying manually.": "Карточки и вложения сохраняются локально. Повторная отправка — каждую минуту. Перед ручным повтором проверьте ошибки.",
    "Models and prompts": "Модели и промпты", "Blank models use the common list above. Prompts add instructions to the built-in format.": "Пустые поля используют общий список моделей выше. Промпты дополняют встроенные инструкции, сохраняя формат ответа.",
    "Translation model": "Модель перевода", "Definition model": "Модель определений", "Expression analysis model": "Модель разбора выражений",
    "Translation prompt": "Промпт перевода", "Definition prompt": "Промпт определений", "Expression prompt": "Промпт разбора выражений", "Context prompt": "Промпт объяснения в контексте", "Grammar prompt": "Промпт разбора грамматики",
    "Extension language": "Язык расширения", "Guide": "Руководство",
    "Import one JSON or TSV dictionary file. Importing replaces the current local dictionary.": "Импортируйте словарь в формате JSON или TSV. Новый словарь заменит текущий.",
    "Dictionary file": "Файл словаря", "Import dictionary": "Импортировать словарь", "Clear dictionary": "Очистить словарь",
    "Import dictionaries from files. Only the selected type is replaced; other installed dictionaries are kept.": "Импортируйте словари из файлов. Заменяется только выбранный тип; остальные установленные словари сохраняются.",
    "Dictionary type": "Тип словаря", "Detect from filename / JSON or TSV": "Определить по имени / JSON или TSV",
    "Frequency (frequency.tsv)": "Частотность (frequency.tsv)", "Pronunciations (audio/index.tsv)": "Произношение (audio/index.tsv)",
    "Install dictionaries": "Установка словарей", "Install / restore dictionaries": "Установить / восстановить словари", "Cancel": "Отмена",
    "Download the complete EngHelper set: FreeDict, Wiktionary, Simple English, CEFR and frequency dictionaries. Pronunciation files are not installed; import an audio index file manually if needed. The English dump is about 3.3 GB; keep this tab open. Reinstalling restores the original dictionaries and removes custom overrides.": "Загрузить полный набор EngHelper: FreeDict, Wiktionary, Simple English, CEFR и частотность. Файлы произношения не устанавливаются; при необходимости импортируйте индекс аудио вручную. Английский дамп занимает около 3,3 ГБ; не закрывайте вкладку. Повторная установка восстанавливает исходные словари и удаляет пользовательские замены.",
    "Choose dictionary files first.": "Сначала выберите файлы словаря.", "Installing dictionaries…": "Установка словарей…", "Sorting dictionaries…": "Сортировка словарей…",
    "Dictionaries installed.": "Словари установлены.", "Installation cancelled; previous dictionaries retained.": "Установка отменена; предыдущие словари сохранены.",
    "Could not install dictionaries.": "Не удалось установить словари.",
    "Importing dictionaries…": "Импорт словарей…",
    "Deck": "Колода", "Note type": "Тип записи", "AnkiConnect key": "Ключ AnkiConnect",
    "Show Explain meaning and Grammar in the dictionary": "Показывать кнопки Explain meaning и Grammar в словаре",
    "Sample screenshot": "Пример снимка",
    "Screenshot framing": "Кадрирование снимка", "Subtitle crop": "Область субтитров", "Full video frame": "Весь кадр видео",
    "Sentence context is sent to Yandex for English–Russian translation, even without a translation API key.": "Контекст предложения отправляется в Яндекс для перевода с английского на русский, даже без ключа API перевода.",
    "Retranslation API": "API повторного перевода", "API URL": "URL API",
    "Enter the chat completions API URL": "Введите URL чат-API перевода",
    "Base URL of the OpenAI-compatible chat API. OpenRouter is the default; for TokenHarbor use https://tokenharbor.ai/v1 with a thk_… key.": "Базовый URL OpenAI-совместимого чат-API. По умолчанию OpenRouter; для TokenHarbor используйте https://tokenharbor.ai/v1 с ключом thk_….",
    "API key": "API-ключ",
    "Left and right arrows": "Стрелки влево и вправо", "Player default": "Как в плеере",
    "Previous / next sentence": "Предыдущее / следующее предложение", "Model": "Модель",
    "Components": "Разбор слов и фразовых глаголов",
    "Word parts and phrasal verbs": "Части слов и фразовые глаголы",
    "Word parts only": "Только части слов", "Phrasal verbs only": "Только фразовые глаголы", "Hide all": "Скрыть всё",
    "When phrasal verbs are enabled, a configured model receives the phrase and sentence for analysis even with Yandex Translate. Charges may apply.": "Если включён разбор фразовых глаголов и настроена модель, она получает фразу и предложение даже при выборе Яндекс Переводчика. Запрос может быть платным.",
    "Missing dictionary fields": "Если в словаре не хватает данных",
    "The key is stored locally without encryption. Model mode sends the word and sentence to this API for missing translations or definitions. ↻ also sends recent translations. Charges may apply.": "Ключ хранится локально без шифрования. В режиме модели слово и предложение отправляются в API, если в словаре нет перевода или определения. Кнопка ↻ также отправляет предыдущие переводы. Возможна плата за запросы.",
    "Model IDs": "Идентификаторы моделей", "Enter model IDs": "Введите идентификаторы моделей",
    "Separate fallback model IDs with semicolons (;). OpenRouter IDs look like provider/model; TokenHarbor IDs are plain names.": "Разделяйте идентификаторы резервных моделей точкой с запятой (;). В OpenRouter они выглядят как провайдер/модель; в TokenHarbor — просто имена.",
    "All services OK.": "Все сервисы работают.",
    "Connection status": "Состояние подключений", "Check AnkiConnect, local dictionaries, and the current translation API fields with a streaming sample request. The API request may incur charges.": "Проверить AnkiConnect, локальные словари и текущие поля API перевода тестовым потоковым запросом. Запрос API может быть платным.",
    "Check services": "Проверить сервисы", "Save settings": "Сохранить настройки", "Settings sections": "Разделы настроек",
    "Language saved.": "Язык сохранён.", "Settings saved.": "Настройки сохранены.",
    "Installed dictionaries are disabled.": "Установленные словари отключены.",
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
    "Dictionary audio must be base64 MP3 data": "Аудио словаря должно быть MP3 в формате base64",
    "Configure installed and enabled dictionaries…": "Настроить установленные и включённые словари…",
    "Saved configuration": "Сохранённая конфигурация", "Current configuration": "Текущая конфигурация",
    "Configuration name": "Название конфигурации", "Save new configuration": "Сохранить новую конфигурацию",
    "Update selected": "Обновить выбранную", "Delete selected": "Удалить выбранную", "Provider": "Провайдер", "Custom API": "Другой API",
    "Selecting a configuration applies its API URL, key and models immediately. Save new configuration creates a separate copy; Update selected replaces it. Keys in saved configurations are stored locally without encryption. Deleting a configuration keeps the current API settings.": "Выбор конфигурации сразу применяет её URL API, ключ и модели. Сохранение новой создаёт отдельную копию; обновление заменяет выбранную. Ключи конфигураций хранятся локально без шифрования. Удаление конфигурации не меняет текущие настройки API.",
    "Enter a configuration name.": "Введите название конфигурации.", "Configuration saved.": "Конфигурация сохранена.",
    "Configuration applied.": "Конфигурация применена.", "Configuration deleted; current API settings kept.": "Конфигурация удалена; текущие настройки API сохранены.",
    "Could not save configuration.": "Не удалось сохранить конфигурацию.", "Could not apply configuration.": "Не удалось применить конфигурацию.",
    "Could not delete configuration.": "Не удалось удалить конфигурацию.", "Error": "Ошибка"

  };
  let language = "en";
  let dictionaryInfo = null;
  const t = text => language === "ru" ? translations[text] || text : text;
  const customMap = document.getElementById('custom-field-map');
  const addCustom = document.getElementById('add-custom-field');
  function customField(value) {
    const row = document.createElement('div');
    const input = document.createElement('input'); input.type = 'text'; input.maxLength = 256; input.value = value;
    input.dataset.i18nAria = 'Anki field name'; input.setAttribute('aria-label', t('Anki field name'));
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary';
    remove.dataset.i18n = 'Remove custom field'; remove.textContent = t('Remove custom field');
    remove.addEventListener('click', () => { row.remove(); addCustom.disabled = false; addCustom.focus(); });
    row.append(input, remove); customMap.append(row);
    addCustom.disabled = customMap.children.length >= 20;
    return input;
  }
  addCustom.addEventListener('click', () => customField('').focus());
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
    renderProfiles();
    if (status.dataset.severity) severity(status, status.dataset.severity);
  }
  const languageSelect = document.getElementById("settings-language");
  function setLanguage(value) {
    language = value === "ru" ? "ru" : "en";
    translatePage();
    window.dispatchEvent(new CustomEvent("subplayer-language-change", { detail: language }));
  }
  SubplayerOptionsPreferences(t, report).catch(error => report(error.message, 'error'));
  const placement = document.getElementById("transcript-placement");
  let savedPlacement = "side";
  browser.storage.local.get(["settingsLanguage", "transcriptPlacement"]).then(saved => {
    languageSelect.value = saved.settingsLanguage === "ru" ? "ru" : "en";
    setLanguage(languageSelect.value);
    languageSelect.disabled = false;
    savedPlacement = saved.transcriptPlacement === "overlay" ? "overlay" : "side";
    placement.value = savedPlacement;
    placement.disabled = false;
  }).catch(error => report(error.message || "Could not load settings.", "error"));
  placement.addEventListener("change", async () => {
    placement.disabled = true;
    try {
      await browser.storage.local.set({ transcriptPlacement: placement.value });
      savedPlacement = placement.value;
      report("Transcript placement saved.");
    } catch (error) {
      placement.value = savedPlacement;
      report(error.message || "Could not save settings.", "error");
    } finally { placement.disabled = false; }
  });
  languageSelect.addEventListener("change", async () => {
    try {
      await browser.storage.local.set({ settingsLanguage: languageSelect.value });
      setLanguage(languageSelect.value);
      report("Language saved.");
    } catch (error) { report(error.message || "Could not save language.", "error"); }
  });

  function severity(element, value) {
    element.dataset.severity = value;
    element.dataset.label = value === "error" ? t("Error") : value === "warning" ? t("Warning") : "";
    element.setAttribute("role", value === "error" ? "alert" : "status");
  }
  function report(message, level = "info") {
    status.textContent = translatedError(message);
    severity(status, level);
  }
  function showDictionaryStatus(info) {
    dictionaryInfo = info;
    dictionaryStatus.textContent = info && info.count
      ? `${info.name || (language === "ru" ? "Словарь" : "Dictionary")}: ${countEntries(info.count)}`
      : info?.files?.length ? t("Installed dictionaries are disabled.") : t("No dictionary imported.");
    if (info?.warnings?.length) dictionaryStatus.textContent += ` ${t("Warning")}: ${info.warnings.map(translatedError).join("; ")}`;
    severity(dictionaryStatus, info?.warnings?.length ? "warning" : "info");
    clearButton.disabled = !info?.count && !info?.files?.length;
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
      severity(dictionaryStatus, "error");
      clearButton.disabled = true;
    }
  }

  document.addEventListener("dictionarychange", refreshDictionaryStatus);

  function providerFor(url) {
    if (/^https:\/\/openrouter\.ai(?:\/|$)/i.test(url)) return "openrouter";
    if (/^https:\/\/tokenharbor\.ai(?:\/|$)/i.test(url)) return "tokenharbor";
    return "custom";
  }
  function renderProfiles() {
    profileSelect.replaceChildren(new Option(t("Current configuration"), ""), ...profiles.map(profile => {
      const provider = providerFor(profile.translationUrl);
      return new Option(`${profile.name} — ${provider === "custom" ? t("Custom API") : provider === "openrouter" ? "OpenRouter" : "TokenHarbor"}${profile.openRouterModel ? " · " + profile.openRouterModel : ""}`, profile.id);
    }));
    profileSelect.value = selectedProfile;
    updateProfile.disabled = deleteProfile.disabled = !selectedProfile;
  }
  function profileBusy(busy) {
    settingsFields.disabled = busy;
    profileSelect.disabled = saveProfile.disabled = busy;
    updateProfile.disabled = deleteProfile.disabled = busy || !selectedProfile;
  }
  function currentApi() {
    return Object.fromEntries(apiFields.map(key => [key, fields[key].value.trim()]));
  }
  async function storeProfiles(nextProfiles, nextSelected, api) {
    const values = { [PROFILES_KEY]: { profiles: nextProfiles, selectedId: nextSelected } };
    if (api) {
      const saved = await browser.storage.local.get(SETTINGS_KEY);
      values[SETTINGS_KEY] = { ...defaults, ...saved[SETTINGS_KEY], ...api };
    }
    await browser.storage.local.set(values);
    profiles = nextProfiles;
    selectedProfile = nextSelected;
    renderProfiles();
  }
  providerSelect.addEventListener("change", () => {
    if (providerSelect.value === "openrouter") fields.translationUrl.value = defaults.translationUrl;
    else if (providerSelect.value === "tokenharbor") fields.translationUrl.value = "https://tokenharbor.ai/v1";
  });
  fields.translationUrl.addEventListener("input", () => { providerSelect.value = providerFor(fields.translationUrl.value.trim()); });
  profileSelect.addEventListener("change", async () => {
    const profile = profiles.find(item => item.id === profileSelect.value);
    const nextSelected = profile?.id || "";
    profileBusy(true);
    try {
      const api = profile && Object.fromEntries(apiFields.map(key => [key, profile[key]]));
      await storeProfiles(profiles, nextSelected, api);
      if (profile) {
        apiFields.forEach(key => { fields[key].value = profile[key]; });
        providerSelect.value = providerFor(profile.translationUrl);
        profileName.value = profile.name;
        report("Configuration applied.");
      } else profileName.value = "";
    } catch (error) {
      profileSelect.value = selectedProfile;
      report(error.message || "Could not apply configuration.", "error");
    } finally { profileBusy(false); }
  });
  async function saveConfiguration(replace) {
    const name = profileName.value.trim();
    if (!name) { report("Enter a configuration name.", "warning"); profileName.focus(); return; }
    const api = currentApi();
    const profile = { id: replace ? selectedProfile : Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"), name, ...api };
    const nextProfiles = replace ? profiles.map(item => item.id === selectedProfile ? profile : item) : [...profiles, profile];
    profileBusy(true);
    try {
      await storeProfiles(nextProfiles, profile.id, api);
      report("Configuration saved.");
    } catch (error) { report(error.message || "Could not save configuration.", "error"); }
    finally { profileBusy(false); }
  }
  saveProfile.addEventListener("click", () => saveConfiguration(false));
  updateProfile.addEventListener("click", () => saveConfiguration(true));
  deleteProfile.addEventListener("click", async () => {
    profileBusy(true);
    try {
      await storeProfiles(profiles.filter(profile => profile.id !== selectedProfile), "");
      profileName.value = "";
      report("Configuration deleted; current API settings kept.");
    } catch (error) { report(error.message || "Could not delete configuration.", "error"); }
    finally { profileBusy(false); }
  });

  const retryButton = document.getElementById('retry-queue');
  function showQueue(jobs = []) {
    document.getElementById('queue-count').textContent = jobs.length;
    const list = document.getElementById('queue-list'); list.replaceChildren();
    for (const job of jobs) {
      const item = document.createElement('li');
      item.textContent = [job.message.word, job.target.ankiDeck, job.warning].filter(Boolean).join(' · ');
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary';
      remove.dataset.i18n = 'Remove'; remove.textContent = t('Remove');
      remove.addEventListener('click', () => {
        if (confirm(t('Remove this local export?'))) queueAction({ action: 'removeQueued', id: job.id });
      });
      item.append(remove); list.append(item);
    }
  }
  async function queueAction(message) {
    retryButton.disabled = true;
    try {
      const response = await browser.runtime.sendMessage(message);
      if (!response?.ok) throw new Error(response?.error || 'AnkiConnect');
      report(response.result.warning || `${t('Export queue')}: ${response.result.remaining}`, response.result.warning ? 'warning' : 'info');
      showQueue((await browser.storage.local.get('subplayerQueue')).subplayerQueue);
    } catch (error) { report(error.message, 'error'); }
    finally { retryButton.disabled = false; }
  }
  retryButton.addEventListener('click', () => queueAction({ action: 'retryQueue' }));
  browser.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.subplayerQueue) showQueue(changes.subplayerQueue.newValue);
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const settings = Object.fromEntries(Object.keys(defaults).map(key => [key, fields[key].value.trim()]));
    for (const input of overrides) if (input.value.trim()) settings[input.name] = input.value.trim();
    if (fields.showAnalysis.checked) settings.showAnalysis = true;
    if (fields.ankiMode.value !== 'dialog') settings.ankiMode = fields.ankiMode.value;
    if (!document.getElementById('auto-tags').checked) settings.ankiAutoTags = false;
    const mapped = [...mapping].filter(([, input]) => input.value.trim() !== input.defaultValue);
    if (mapped.length) settings.ankiFields = Object.fromEntries(mapped.map(([source, input]) => [source, input.value.trim()]));
    const used = new Set([...mapping.values()].map(input => input.value.trim()));
    const names = [];
    for (const input of customMap.querySelectorAll('input')) {
      const name = input.value.trim();
      if (!name) continue;
      if (used.has(name)) {
        report('Each custom Anki field needs a unique name that is not already mapped above.', 'error');
        input.focus(); return;
      }
      used.add(name); names.push(name);
    }
    if (names.length) settings.ankiCustomFields = names;
    try {
      const profile = profiles.find(item => item.id === selectedProfile);
      const nextSelected = profile && apiFields.every(key => profile[key] === settings[key]) ? selectedProfile : "";
      await browser.storage.local.set({ arrowMode: fields.arrowMode.value, screenshotMode: fields.screenshotMode.value, [SETTINGS_KEY]: settings, [PROFILES_KEY]: { profiles, selectedId: nextSelected } });
      selectedProfile = nextSelected;
      renderProfiles();
      report("Settings saved.");
    } catch (error) { report(error.message || "Could not save settings.", "error"); }
  });

  document.getElementById("test-connection").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    report("Checking connection…");
    try {
      const translationSettings = Object.fromEntries(apiFields.map(key => [key, fields[key].value.trim()]));
      for (const input of overrides) if (input.value.trim()) translationSettings[input.name] = input.value.trim();
      const response = await browser.runtime.sendMessage({ action: "status", checkTranslation: true, translationSettings });
      if (!response || !response.ok) throw new Error(response && response.error || "EngHelper connection failed.");
      const result = response.result || {};
      if (!result.warning) { report("All services OK."); return; }
      report(translatedError(result.warning), "warning");
    } catch (error) { report(error.message || "EngHelper connection failed.", "error"); }
    finally { button.disabled = false; }
  });

  function dictionaryBusy(busy) {
    importButton.disabled = busy;
    installButton.disabled = busy;
    manageButton.disabled = busy;
    dictionaryType.disabled = busy;
    file.disabled = busy;
    clearButton.disabled = busy || !dictionaryInfo?.count && !dictionaryInfo?.files?.length;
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
      report(error.name === "AbortError" ? "Installation cancelled; previous dictionaries retained." : error.message || "Could not install dictionaries.", error.name === "AbortError" ? "warning" : "error");
    } finally {
      installController = null;
      cancelInstall.hidden = true;
      installProgress.textContent = "";
      dictionaryBusy(false);
    }
  });

  importButton.addEventListener("click", async () => {
    if (!file.files?.length) { report("Choose dictionary files first.", "warning"); return; }
    dictionaryBusy(true);
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      const result = await globalThis.SubplayerDictionary.importFiles(file.files, dictionaryType.value);
      showDictionaryStatus(result);
      report(language === "ru"
        ? `Импортировано ${result.count} ${entryNoun(result.count)} из ${result.name}.`
        : `Imported ${result.count} entries from ${result.name}.`);
    } catch (error) { report(error.message || "Could not import dictionary.", "error"); }
    finally { dictionaryBusy(false); file.value = ""; }
  });

  clearButton.addEventListener("click", async () => {
    dictionaryBusy(true);
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      await globalThis.SubplayerDictionary.clear();
      await refreshDictionaryStatus();
      report("Local dictionary cleared.");
    } catch (error) { report(error.message || "Could not clear dictionary.", "error"); }
    finally { await refreshDictionaryStatus(); dictionaryBusy(false); }
  });

  (async () => {
    try {
      const saved = await browser.storage.local.get([SETTINGS_KEY, PROFILES_KEY, "arrowMode", "screenshotMode", "subplayerQueue"]);
      fields.arrowMode.value = saved.arrowMode || "player";
      fields.screenshotMode.value = saved.screenshotMode === "full" ? "full" : "crop";
      const settings = { ...defaults, ...(saved[SETTINGS_KEY] || {}) };
      Object.keys(defaults).forEach(key => { fields[key].value = settings[key] || ""; });
      for (const input of overrides) input.value = settings[input.name] || '';
      fields.showAnalysis.checked = settings.showAnalysis === true;
      fields.ankiMode.value = settings.ankiMode || 'dialog';
      document.getElementById('auto-tags').checked = settings.ankiAutoTags !== false;
      for (const [source, input] of mapping) input.value = settings.ankiFields?.[source] ?? input.defaultValue;
      if (Array.isArray(settings.ankiCustomFields)) settings.ankiCustomFields.slice(0, 20).forEach(name => {
        if (typeof name === 'string' && name.trim()) customField(name);
      });
      showQueue(saved.subplayerQueue);
      const stored = saved[PROFILES_KEY];
      profiles = Array.isArray(stored?.profiles) ? stored.profiles.filter(profile => profile && typeof profile.id === "string" && typeof profile.name === "string" && apiFields.every(key => typeof profile[key] === "string")) : [];
      const selected = profiles.find(profile => profile.id === stored?.selectedId && apiFields.every(key => profile[key] === settings[key]));
      selectedProfile = selected?.id || "";
      profileName.value = selected?.name || "";
      providerSelect.value = providerFor(settings.translationUrl);
      renderProfiles();
      settingsFields.disabled = false;
    } catch (error) { report(error.message || "Could not load settings.", "error"); }
    await refreshDictionaryStatus();
  })();
})();
