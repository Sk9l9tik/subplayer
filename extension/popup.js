"use strict";

(() => {
  const api = window.SubplayerAppearance;
  const params = new URLSearchParams(location.search);
  const embedded = params.get("embedded") === "1" && window.frameElement;
  const sourceTab = params.get("tab");
  if (embedded) {
    document.documentElement.classList.add("embedded");
    new ResizeObserver(() => { window.frameElement.style.height = Math.ceil(document.body.getBoundingClientRect().height) + "px"; }).observe(document.body);
  }
  function currentTabs() {
    return /^\d+$/.test(sourceTab || "")
      ? browser.tabs.get(Number(sourceTab)).then(tab => [tab])
      : browser.tabs.query({ active: true, currentWindow: true });
  }
  const KEY = "subtitleAppearance";
  const SITES_KEY = "subtitleAppearanceSites";
  const LANGUAGE_KEY = "settingsLanguage";
  let hostname = "";
  const FULL = 'subtitleAppearanceFullscreen';
  const FULL_SITES = 'subtitleAppearanceFullscreenSites';
  const PRESETS = 'subtitleAppearancePresets';
  const profileKeys = [KEY, SITES_KEY, FULL, FULL_SITES, PRESETS, 'subtitlePositions'];
  let profiles = {};
  let language = "en";
  const siteScope = document.getElementById("site-appearance");
  const siteLabel = document.getElementById("appearance-site");
  const translations = {
    'Edit mode': 'Режим оформления', 'Regular': 'Обычный', 'Fullscreen': 'Полноэкранный',
    'Word highlight': 'Выделение слова', 'Transcript': 'Текст субтитров',
    'Second subtitle track': 'Вторая дорожка субтитров', 'Saved track unavailable': 'Сохранённая дорожка недоступна',
    'Unnamed track': 'Дорожка без названия',
    'Choose another subtitle track from the current video. No automatic translation.': 'Выберите другую дорожку субтитров текущего видео. Автоматического перевода нет.',
    'Presets & backup': 'Пресеты и резервная копия', 'Preset name': 'Название пресета',
    'Save preset': 'Сохранить пресет', 'Saved presets': 'Сохранённые пресеты', 'Apply': 'Применить', 'Delete': 'Удалить',
    'Enter a preset name': 'Введите название пресета', 'Replace this preset?': 'Заменить этот пресет?',
    'Delete this preset?': 'Удалить этот пресет?', 'Export JSON': 'Экспорт JSON', 'Import JSON': 'Импорт JSON',
    'Appearance only, including presets, site names and positions.': 'Только оформление, включая пресеты, имена сайтов и позиции.',
    'Replace all appearance settings, presets and positions?': 'Заменить всё оформление, пресеты и позиции?',
    'Invalid appearance file': 'Неверный файл оформления', 'Could not export appearance': 'Не удалось экспортировать оформление',
    "Automatic (site subtitles)": "Автоматически (субтитры сайта)", "Error": "Ошибка", "Warning": "Предупреждение",
    "Choose color": "Выбрать цвет", "Color picker": "Палитра", "Hue": "Оттенок", "Saturation and brightness": "Насыщенность и яркость",
    "Could not save language": "Не удалось сохранить язык", "Enter a valid value.": "Введите допустимое значение.", "Value is outside the supported range.": "Значение вне допустимого диапазона.", "Subtitle Font Family must be 120 characters or fewer.": "Название шрифта должно содержать не более 120 символов.", "Unavailable on this page. Open a regular webpage and try again.": "Недоступно на этой странице. Откройте обычную веб-страницу и попробуйте снова.", "No active tab is available.": "Нет активной вкладки.", "No video player responded.": "Видеоплеер не ответил.",
    "Settings": "Настройки", "Subtitle appearance": "Внешний вид субтитров", "Dictionary, translation & Anki / Словари, перевод и Anki": "Словари, перевод и Anki", "Language": "Язык", "Settings language": "Язык настроек", "Save appearance for this website": "Сохранять оформление для этого сайта", "Site-specific appearance enabled": "Индивидуальное оформление включено", "Using global appearance": "Используется общее оформление", "No website available; site-specific appearance is unavailable.": "Сайт недоступен; индивидуальное оформление недоступно.", "APPEARANCE": "ВНЕШНИЙ ВИД", "LIVE PREVIEW": "ПРЕДПРОСМОТР", "SAMPLE CAPTION": "ПРИМЕР СУБТИТРОВ", "Changes update as you edit": "Изменения применяются сразу", "Player actions": "Действия плеера", "Toggle subtitles": "Включить/выключить субтитры", "Player controls": "Настройки плеера", "MAKE IT YOURS": "НАСТРОЙТЕ ПОД СЕБЯ", "Appearance": "Внешний вид", "Reset": "Сбросить", "Restore subtitle position": "Вернуть позицию субтитров", "Second subtitles appear only when the site exposes that language. No automatic translation.": "Вторые субтитры доступны, только если сайт предоставляет этот язык. Автоматического перевода нет.",
    "Languages": "Языки", "Styling and Hover": "Стиль и наведение", "Layout": "Расположение", "Typography": "Типографика", "Second subtitle appearance": "Внешний вид вторых субтитров", "Second subtitle color": "Цвет вторых субтитров", "Second subtitle outline color": "Цвет обводки вторых субтитров", "Second subtitle outline thickness": "Толщина обводки вторых субтитров", "Second subtitle shadow color": "Цвет тени вторых субтитров", "Second subtitle shadow thickness": "Толщина тени вторых субтитров", "Second subtitle background color": "Цвет фона вторых субтитров", "Second subtitle background opacity": "Непрозрачность фона вторых субтитров", "Second subtitle blur": "Размытие вторых субтитров", "Second subtitle text alignment": "Выравнивание вторых субтитров", "Second subtitle size": "Размер вторых субтитров", "Second subtitle font thickness": "Толщина шрифта вторых субтитров", "Second subtitle font family": "Шрифт вторых субтитров", "Second subtitle line height": "Высота строки вторых субтитров", "Second subtitle letter spacing": "Межбуквенный интервал вторых субтитров", "Second subtitle italic": "Курсив вторых субтитров", "Second subtitle language": "Второй язык субтитров", "Off": "Выкл.", "Russian": "Русский", "English": "Английский", "Spanish": "Испанский", "French": "Французский", "German": "Немецкий", "Italian": "Итальянский", "Portuguese": "Португальский", "Japanese": "Японский", "Korean": "Корейский", "Chinese": "Китайский", "Ukrainian": "Украинский", "Arabic": "Арабский", "Turkish": "Турецкий", "Polish": "Польский", "Subtitle Color": "Цвет субтитров", "Subtitle Outline Color": "Цвет обводки субтитров", "Subtitle Outline Thickness": "Толщина обводки субтитров", "Subtitle Shadow Color": "Цвет тени субтитров", "Subtitle Shadow Thickness": "Толщина тени субтитров", "Subtitle Background Color": "Цвет фона субтитров", "Subtitle Background Opacity": "Непрозрачность фона субтитров", "Subtitle blur": "Размытие субтитров", "Subtitle Alignment": "Расположение субтитров", "Bottom": "Снизу", "Top": "Сверху", "Subtitle Text Alignment": "Выравнивание текста субтитров", "Left": "Слева", "Center": "По центру", "Right": "Справа", "Subtitle position offset from bottom": "Смещение от нижнего края", "Subtitle position offset from top": "Смещение от верхнего края", "Subtitle left offset": "Смещение слева", "Subtitle right offset": "Смещение справа", "Subtitles Width (%)": "Ширина субтитров (%)", "Subtitle Size": "Размер субтитров", "Subtitle Font Thickness": "Толщина шрифта субтитров", "Subtitle Font Family": "Шрифт субтитров", "Line height": "Высота строки", "Letter spacing": "Межбуквенный интервал", "Italic": "Курсив", "Appearance saved": "Внешний вид сохранён", "Saving…": "Сохранение…", "Saving defaults…": "Сохранение настроек по умолчанию…", "Default appearance saved": "Настройки внешнего вида сброшены", "Appearance controls are unavailable.": "Настройки внешнего вида недоступны.", "Could not save appearance": "Не удалось сохранить внешний вид", "Could not save defaults": "Не удалось сохранить настройки", "Could not load saved appearance": "Не удалось загрузить настройки", "Connecting to this tab…": "Подключение к этой вкладке…", "Sent to the current tab": "Отправлено в текущую вкладку"
  };
  const t = text => language === "ru" ? translations[text] || text : text;
  const controls = document.getElementById("controls");
  const preview = document.querySelector(".preview");
  const status = document.getElementById("appearance-status") || document.getElementById("status");
  const definitions = [
    { group: "Languages", key: "secondaryLanguage", label: "Second subtitle track", type: "select" },
    { group: "Styling and Hover", key: "color", label: "Subtitle Color", type: "color" },
    { group: "Styling and Hover", key: "wordColor", label: "Word highlight", type: "color" },
    { group: "Styling and Hover", key: "outlineColor", label: "Subtitle Outline Color", type: "color" },
    { group: "Styling and Hover", key: "outlineWidth", label: "Subtitle Outline Thickness", type: "range", min: 0, max: 5, step: 0.1 },
    { group: "Styling and Hover", key: "shadowColor", label: "Subtitle Shadow Color", type: "color" },
    { group: "Styling and Hover", key: "shadowWidth", label: "Subtitle Shadow Thickness", type: "range", min: 0, max: 10, step: 0.1 },
    { group: "Styling and Hover", key: "backgroundColor", label: "Subtitle Background Color", type: "color" },
    { group: "Styling and Hover", key: "backgroundOpacity", label: "Subtitle Background Opacity", type: "range", min: 0, max: 1, step: 0.01 },
    { group: "Styling and Hover", key: "blur", label: "Subtitle blur", type: "checkbox" },
    { group: "Layout", key: "alignment", label: "Subtitle Alignment", type: "select", options: [["bottom", "Bottom"], ["top", "Top"]] },
    { group: "Layout", key: "textAlignment", label: "Subtitle Text Alignment", type: "select", options: [["left", "Left"], ["center", "Center"], ["right", "Right"]] },
    { group: "Layout", key: "bottomOffset", label: "Subtitle position offset from bottom", type: "range", min: 0, max: 500, step: 1 },
    { group: "Layout", key: "topOffset", label: "Subtitle position offset from top", type: "range", min: 0, max: 500, step: 1 },
    { group: "Layout", key: "leftOffset", label: "Subtitle left offset", type: "range", min: 0, max: 500, step: 1 },
    { group: "Layout", key: "rightOffset", label: "Subtitle right offset", type: "range", min: 0, max: 500, step: 1 },
    { group: "Layout", key: "width", label: "Subtitles Width (%)", type: "range", min: 10, max: 100, step: 1 },
    { group: "Typography", key: "size", label: "Subtitle Size", type: "range", min: 8, max: 96, step: 1 },
    { group: "Typography", key: "weight", label: "Subtitle Font Thickness", type: "range", min: 100, max: 900, step: 100 },
    { group: "Typography", key: "fontFamily", label: "Subtitle Font Family", type: "text", maxLength: 120 },
    { group: "Typography", key: "lineHeight", label: "Line height", type: "range", min: 1, max: 3, step: 0.05 },
    { group: "Typography", key: "letterSpacing", label: "Letter spacing", type: "range", min: -2, max: 10, step: 0.1 },
    { group: "Typography", key: "italic", label: "Italic", type: "checkbox" },
    { group: "Second subtitle appearance", key: "secondaryAppearance.color", label: "Second subtitle color", type: "color", requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.outlineColor", label: "Second subtitle outline color", type: "color", requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.outlineWidth", label: "Second subtitle outline thickness", type: "range", min: 0, max: 5, step: 0.1, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.shadowColor", label: "Second subtitle shadow color", type: "color", requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.shadowWidth", label: "Second subtitle shadow thickness", type: "range", min: 0, max: 10, step: 0.1, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.backgroundColor", label: "Second subtitle background color", type: "color", requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.backgroundOpacity", label: "Second subtitle background opacity", type: "range", min: 0, max: 1, step: 0.01, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.blur", label: "Second subtitle blur", type: "checkbox", requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.textAlignment", label: "Second subtitle text alignment", type: "select", options: [["left", "Left"], ["center", "Center"], ["right", "Right"]], requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.size", label: "Second subtitle size", type: "range", min: 8, max: 96, step: 1, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.weight", label: "Second subtitle font thickness", type: "range", min: 100, max: 900, step: 100, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.fontFamily", label: "Second subtitle font family", type: "text", maxLength: 120, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.lineHeight", label: "Second subtitle line height", type: "range", min: 1, max: 3, step: 0.05, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.letterSpacing", label: "Second subtitle letter spacing", type: "range", min: -2, max: 10, step: 0.1, requiresDual: true },
    { group: "Second subtitle appearance", key: "secondaryAppearance.italic", label: "Second subtitle italic", type: "checkbox", requiresDual: true }
  ];
  const fields = new Map();
  let settings;
  const mode = document.getElementById('profile-mode');
  const presetName = document.getElementById('preset-name');
  const presetList = document.getElementById('preset-list');
  const applyPreset = document.getElementById('apply-preset');
  const deletePreset = document.getElementById('delete-preset');
  const fileInput = document.getElementById('appearance-file');
  const fullscreen = () => mode.value === 'fullscreen';
  const sitesKey = () => fullscreen() ? FULL_SITES : SITES_KEY;
  let operation = 0;
  let initialized = false;
  let openColorField;
  let subtitleTracks = [];

  function updateTrackPicker() {
    const input = fields.get('secondaryLanguage').input;
    const names = new Intl.DisplayNames([language], { type: 'language' });
    const options = [new Option(t('Off'), 'off'), new Option(t('Automatic (site subtitles)'), 'auto')];
    const used = new Map();
    for (const track of subtitleTracks) {
      const label = track.label || (/^[a-z]{2,3}$/.test(track.language) && names.of(track.language)) || t('Unnamed track');
      const count = (used.get(label) || 0) + 1;
      used.set(label, count);
      options.push(new Option(count > 1 ? `${label} (${count})` : label, track.value));
    }
    let value = settings.secondaryLanguage;
    if (!options.some(option => option.value === value)) {
      const legacy = subtitleTracks.find(track => track.language === value);
      if (legacy) value = legacy.value;
      else {
        const unavailable = new Option(t('Saved track unavailable'), '');
        unavailable.disabled = true;
        options.push(unavailable);
        value = '';
      }
    }
    input.replaceChildren(...options);
    input.value = value;
  }

  function closeColorPicker() {
    if (!openColorField) return;
    openColorField.palette.hidden = true;
    openColorField.swatch.setAttribute("aria-expanded", "false");
    openColorField = null;
  }

  function positionColorPicker() {
    if (!openColorField) return;
    const { row, swatch, palette } = openColorField;
    const box = swatch.getBoundingClientRect();
    const center = box.left + box.width / 2 - row.getBoundingClientRect().left - row.clientLeft;
    const left = Math.max(0, Math.min(center - 24, row.clientWidth - palette.offsetWidth));
    palette.style.left = left + "px";
    palette.style.setProperty("--picker-arrow-left", center - left - palette.clientLeft - 6 + "px");
  }

  function report(message, params = [], level = "info") {
    status.textContent = [t(message), ...params].join("");
    status.dataset.severity = level;
    status.dataset.label = level === "error" ? t("Error") : level === "warning" ? t("Warning") : "";
    status.setAttribute("role", level === "error" ? "alert" : "status");
  }
  function translateStatic() {
    document.documentElement.lang = language;
    document.title = "Subplayer — " + t("Settings");
    const eyebrow = document.querySelector(".preview-card .eyebrow");
    eyebrow.firstChild.textContent = t("LIVE PREVIEW") + " ";
    eyebrow.lastChild.textContent = " " + t("SAMPLE CAPTION");
    document.querySelector(".quick-actions").setAttribute("aria-label", t("Player actions"));
    for (const [id, text] of [["toggle-subtitles", "Toggle subtitles"], ["player-controls", "Player controls"], ["transcript", "Transcript"]]) {
      const control = document.getElementById(id);
      if (control) control.lastChild.textContent = t(text);
    }
    for (const [selector, text] of [[".preview-note", "Changes update as you edit"], [".appearance .section-heading .eyebrow", "MAKE IT YOURS"], [".appearance .section-heading h1, .appearance .section-heading h3", "Appearance"], ["#reset", "Reset"], ["#reset-position", "Restore subtitle position"], [".appearance-note", "Choose another subtitle track from the current video. No automatic translation."]]) document.querySelector(selector).textContent = t(text);
    document.querySelector(".options-link").textContent = t("Settings");
    const guide = document.querySelector(".guide-link");
    if (guide) guide.textContent = language === "ru" ? "Руководство" : "Guide";
    document.getElementById("appearance-panel").setAttribute("aria-label", t("Subtitle appearance"));
    for (const title of controls.querySelectorAll(".group-title")) title.textContent = t(title.dataset.translation);
    for (const field of fields.values()) {
      field.label.textContent = t(field.definition.label);
      if (field.valueInput) field.valueInput.setAttribute("aria-label", t(field.definition.label) + (language === "ru" ? " — значение" : " value"));
      if (field.definition.options) field.definition.options.forEach(([, title], index) => { field.input.options[index].textContent = t(title); });
      if (field.palette) {
        field.swatch.setAttribute("aria-label", t("Choose color") + ": " + t(field.definition.label));
        field.palette.setAttribute("aria-label", t("Color picker") + ": " + t(field.definition.label));
        field.square.setAttribute("aria-label", t(field.definition.label) + " — " + t("Saturation and brightness"));
        field.hue.setAttribute("aria-label", t(field.definition.label) + " — " + t("Hue"));
        field.hexInput.setAttribute("aria-label", t(field.definition.label) + " — HEX");
      }
    }
    document.querySelector(".preview").setAttribute("aria-label", language === "ru" ? "Предпросмотр субтитров" : "Live subtitle preview");
    for (const label of document.querySelectorAll('[data-profile-label]')) label.textContent = t(label.dataset.profileLabel);
    presetName.placeholder = t('Preset name');
    presetName.setAttribute('aria-label', t('Preset name'));
    presetList.setAttribute('aria-label', t('Saved presets'));
    siteScope.nextSibling.textContent = ' ' + t('Save appearance for this website');
    siteScope.setAttribute("aria-label", t("Save appearance for this website"));
    siteLabel.textContent = hostname ? `${t(siteScope.checked ? "Site-specific appearance enabled" : "Using global appearance")}: ${hostname}` : t("No website available; site-specific appearance is unavailable.");
  }
  window.addEventListener("subplayer-language-change", event => {
    language = event.detail === "ru" ? "ru" : "en";
    if (initialized) { translateStatic(); updateTrackPicker(); }
  });
  function setEnabled(enabled) {
    controls.querySelectorAll("input,select,button").forEach(element => { element.disabled = !enabled; });
    document.getElementById('profile-tools').disabled = !enabled;
    siteScope.disabled = !enabled || !hostname;
    document.getElementById("reset").disabled = !enabled;
  }
  function selectProfile() {
    siteScope.checked = !!hostname && Object.hasOwn(profiles[sitesKey()] || {}, hostname);
    settings = api.resolve(profiles, hostname, fullscreen());
    if (!initialized) render();
    translateStatic(); updateTrackPicker(); display(); updateSecondaryControls();
  }
  function showPresets(selected) {
    const items = profiles[PRESETS] || [];
    presetList.replaceChildren(...items.map(item => new Option(item.name, item.name)));
    if (selected) presetList.value = selected;
    presetList.disabled = applyPreset.disabled = deletePreset.disabled = !items.length;
    presetName.value = '';
  }
  function settingValue(source, key) { return key.startsWith("secondaryAppearance.") ? source.secondaryAppearance[key.split(".")[1]] : source[key]; }
  function withSetting(source, key, value) {
    if (!key.startsWith("secondaryAppearance.")) return { ...source, [key]: value };
    const property = key.split(".")[1];
    return { ...source, secondaryAppearance: { ...source.secondaryAppearance, [property]: value } };
  }
  function updateSecondaryControls() {
    const section = controls.querySelector('[data-secondary-appearance="true"]');
    if (section) {
      section.hidden = settings.secondaryLanguage === "off";
      if (section.hidden && openColorField && section.contains(openColorField.row)) closeColorPicker();
    }
  }
  function saveAppearance() {
    const scoped = siteScope.checked && hostname;
    const key = scoped ? sitesKey() : fullscreen() ? FULL : KEY;
    profiles[key] = scoped ? { ...profiles[key], [hostname]: settings } : settings;
    return browser.storage.local.set({ [key]: profiles[key] });
  }
  function controlFor(definition, value) {
    const row = document.createElement("div"); row.className = "field" + (definition.type === "checkbox" ? " toggle" : "");
    const label = document.createElement("label"); label.htmlFor = "appearance-" + definition.key; label.textContent = t(definition.label);
    const wrap = document.createElement("div"); wrap.className = "field-control";
    const input = document.createElement(definition.type === "select" ? "select" : "input");
    input.id = label.htmlFor;
    if (definition.type === "select") definition.options?.forEach(([key, title]) => { const option = document.createElement("option"); option.value = key; option.textContent = t(title); input.append(option); });
    else input.type = definition.type;
    if (definition.type === "range") { input.min = definition.min; input.max = definition.max; input.step = definition.step; const valueInput = document.createElement("input"); valueInput.type = "number"; valueInput.id = input.id + "-value"; valueInput.min = definition.min; valueInput.max = definition.max; valueInput.step = definition.step; valueInput.setAttribute("aria-label", language === "ru" ? t(definition.label) + " — значение" : definition.label + " value"); wrap.append(input, valueInput); fields.set(definition.key, { input, valueInput, definition, label }); }
    else { if (definition.maxLength) input.maxLength = definition.maxLength; wrap.append(input); fields.set(definition.key, { input, definition, label }); }
    row.append(label, wrap);
    if (definition.type === "color") {
      row.classList.add("color-field");
      const field = fields.get(definition.key);
      input.type = "text"; input.className = "color-hex"; input.maxLength = 7; input.placeholder = "#RRGGBB"; input.spellcheck = false; input.autocomplete = "off";
      const swatch = document.createElement("button"); swatch.type = "button"; swatch.className = "color-swatch";
      const palette = document.createElement("div"); palette.className = "color-picker"; palette.id = input.id + "-picker"; palette.hidden = true; palette.setAttribute("role", "group");
      swatch.setAttribute("aria-controls", palette.id); swatch.setAttribute("aria-expanded", "false");
      const square = document.createElement("div"); square.className = "color-square"; square.tabIndex = 0; square.setAttribute("role", "slider"); square.setAttribute("aria-valuemin", "0"); square.setAttribute("aria-valuemax", "100");
      const cursor = document.createElement("span"); cursor.className = "color-cursor"; square.append(cursor);
      const hueRow = document.createElement("div"); hueRow.className = "color-hue-row";
      const sample = document.createElement("span"); sample.className = "color-sample";
      const hue = document.createElement("input"); hue.type = "range"; hue.className = "color-hue"; hue.min = 0; hue.max = 360; hue.step = 1;
      const hexLabel = document.createElement("label"); hexLabel.className = "color-hex-label";
      const hexTitle = document.createElement("span"); hexTitle.textContent = "HEX"; hexLabel.append(hexTitle);
      const hexInput = document.createElement("input"); hexInput.type = "text"; hexInput.className = "color-hex"; hexInput.maxLength = 7; hexInput.spellcheck = false; hexInput.autocomplete = "off";
      hexLabel.append(hexInput); hueRow.append(sample, hue); palette.append(square, hueRow, hexLabel);
      Object.assign(field, { swatch, palette, square, cursor, hue, sample, hexInput, row, hsv: [0, 0, 1] });
      function pickColor() {
        const [h, s, v] = field.hsv;
        const channel = n => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, "0"); };
        input.value = field.color = "#" + channel(5) + channel(3) + channel(1);
        inputChanged(definition.key, input);
      }
      function pickPosition(event) {
        const box = square.getBoundingClientRect();
        field.hsv[1] = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
        field.hsv[2] = Math.max(0, Math.min(1, 1 - (event.clientY - box.top) / box.height));
        pickColor();
      }
      square.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        event.preventDefault(); square.focus(); square.setPointerCapture(event.pointerId); pickPosition(event);
      });
      square.addEventListener("pointermove", event => { if (square.hasPointerCapture(event.pointerId)) pickPosition(event); });
      square.addEventListener("pointerup", event => { if (square.hasPointerCapture(event.pointerId)) square.releasePointerCapture(event.pointerId); });
      square.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const index = event.key === "ArrowLeft" || event.key === "ArrowRight" ? 1 : 2;
        const step = event.shiftKey ? 0.1 : 0.01;
        field.hsv[index] = Math.max(0, Math.min(1, field.hsv[index] + (event.key === "ArrowRight" || event.key === "ArrowUp" ? step : -step)));
        pickColor();
      });
      hue.addEventListener("input", () => { field.hsv[0] = Number(hue.value); pickColor(); });
      hexInput.addEventListener("input", () => inputChanged(definition.key, hexInput));
      hexInput.addEventListener("blur", () => { hexInput.value = settingValue(settings, definition.key); hexInput.removeAttribute("aria-invalid"); });
      swatch.addEventListener("click", () => {
        const wasOpen = openColorField === field;
        closeColorPicker();
        if (!wasOpen) {
          openColorField = field; palette.hidden = false; swatch.setAttribute("aria-expanded", "true");
          positionColorPicker(); palette.scrollIntoView({ block: "nearest" });
        }
      });
      wrap.prepend(swatch); row.append(palette);
    }
    return row;
  }
  function render() {
    let group, groupName;
    for (const definition of definitions) {
      if (definition.group !== groupName) { groupName = definition.group; group = document.createElement("section"); group.className = "group"; if (definition.requiresDual) group.dataset.secondaryAppearance = "true"; const title = document.createElement("h2"); title.className = "group-title"; title.dataset.translation = groupName; title.textContent = t(groupName); group.append(title); controls.append(group); }
      group.append(controlFor(definition, settingValue(settings, definition.key)));
    }
    updateSecondaryControls();
  }
  function display() {
    for (const [key, field] of fields) {
      const value = settingValue(settings, key);
      if (field.definition.type === "checkbox") field.input.checked = value;
      else if (key !== 'secondaryLanguage' && field.input.value !== String(value)) field.input.value = value;
      if (field.valueInput && document.activeElement !== field.valueInput) field.valueInput.value = String(value);
      if (field.palette) {
        field.input.removeAttribute("aria-invalid");
        field.swatch.style.backgroundColor = value;
        if (field.color !== value) {
          const [r, g, b] = [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255);
          const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
          const hue = delta ? 60 * (max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) : field.hsv[0];
          field.hsv = [hue, max ? delta / max : 0, max]; field.color = value;
        }
        const [h, s, v] = field.hsv;
        field.hexInput.value = value; field.hexInput.removeAttribute("aria-invalid");
        field.sample.style.backgroundColor = value; field.hue.value = h;
        field.square.style.backgroundColor = `hsl(${h}, 100%, 50%)`;
        field.square.setAttribute("aria-valuenow", Math.round(s * 100));
        field.square.setAttribute("aria-valuetext", `${t("Saturation and brightness")}: ${Math.round(s * 100)}%, ${Math.round(v * 100)}%`);
        field.cursor.style.left = s * 100 + "%"; field.cursor.style.top = (1 - v) * 100 + "%"; field.cursor.style.backgroundColor = value;
      }
    }
    api.apply(preview, settings);
    const stageWidth = preview.parentElement ? preview.parentElement.clientWidth : 0;
    const hasHorizontalInsets = settings.leftOffset || settings.rightOffset;
    const leftInset = hasHorizontalInsets ? Math.min(settings.leftOffset * 0.25, stageWidth) : 0;
    const rightInset = hasHorizontalInsets ? Math.min(settings.rightOffset * 0.25, Math.max(0, stageWidth - leftInset)) : 0;
    if (hasHorizontalInsets) {
      const available = Math.max(0, stageWidth - leftInset - rightInset);
      const renderedWidth = available * settings.width / 100;
      const extra = (available - renderedWidth) / 2;
      preview.style.width = renderedWidth + "px";
      preview.style.marginLeft = leftInset + extra + "px";
      preview.style.marginRight = rightInset + extra + "px";
      preview.style.maxWidth = "";
      preview.style.justifySelf = "start";
    } else {
      preview.style.width = settings.width + "%";
      preview.style.marginLeft = "";
      preview.style.marginRight = "";
      preview.style.maxWidth = "";
      preview.style.justifySelf = "";
    }
    preview.style.filter = "blur(var(--subtitle-blur, 0px))";
    const available = Math.max(0, preview.parentElement.clientHeight - preview.offsetHeight);
    const offset = Math.min(available, (settings.alignment === "top" ? settings.topOffset : settings.bottomOffset) * 0.25);
    preview.style.alignSelf = settings.alignment === "top" ? "start" : "end";
    preview.style.marginTop = settings.alignment === "top" ? offset + "px" : "0";
    preview.style.marginBottom = settings.alignment === "bottom" ? offset + "px" : "0";
  }
  function parsed(field, source = field.input) {
    const { definition } = field;
    if (definition.type === "checkbox") return source.checked;
    if (definition.type === "color") return /^#[0-9a-f]{6}$/i.test(source.value) ? source.value.toLowerCase() : null;
    if (definition.type === "select") return source.value;
    if (definition.type === "text") return source.value;
    if (source.value.trim() === "") return null;
    const value = Number(source.value);
    if (!Number.isFinite(value) || value < definition.min || value > definition.max || (source === field.valueInput && Math.abs((value - definition.min) / definition.step - Math.round((value - definition.min) / definition.step)) > 1e-7)) return null;
    return value;
  }
  function inputChanged(key, source) {
    const field = fields.get(key), value = parsed(field, source);
    if (value === null) { source.setAttribute("aria-invalid", "true"); report("", [t(field.definition.label), ": ", t("Enter a valid value.")], "warning"); return; }
    source.removeAttribute("aria-invalid");
    if (field.definition.type === "text" && value.length > 120) { report("Subtitle Font Family must be 120 characters or fewer.", [], "warning"); return; }
    const candidate = api.normalize(withSetting(settings, key, value));
    if (settingValue(candidate, key) !== value) { report("", [t(field.definition.label), ": ", t("Value is outside the supported range.")], "warning"); return; }
    if (key === 'secondaryLanguage' && settings.secondaryLanguage === value) return;
    settings = candidate;
    if (key === 'secondaryLanguage') updateTrackPicker();
    display(); updateSecondaryControls(); report("Saving…");
    const current = ++operation;
    saveAppearance().then(() => { if (current === operation) report("Appearance saved"); }).catch(error => { if (current === operation) report("Could not save appearance", [": ", error.message || error], "error"); });
  }
  const toggleButton = document.getElementById("toggle-subtitles");
  const restorePosition = document.getElementById("reset-position");
  let toggleRequested = false;
  function showSubtitleState(response) {
    if (typeof response?.moved === "boolean") restorePosition.hidden = !response.moved;
    if (typeof response?.enabled !== "boolean") return;
    toggleButton.setAttribute("aria-pressed", String(response.enabled));
    toggleButton.querySelector(".action-icon").textContent = response.enabled ? "◉" : "○";
  }
  async function action(message, closeOnSuccess) {
    report("Connecting to this tab…");
    try {
      const tabs = await currentTabs();
      if (!tabs.length || tabs[0].id === undefined) throw new Error("No active tab is available.");
      if (message.action === "toggle") {
        const tabId = tabs[0].id;
        try {
          const state = await browser.tabs.sendMessage(tabId, { action: "subtitleState" });
          // Older content scripts handle toggle but don't answer subtitleState.
          if (typeof state?.enabled === "boolean") message.enabled = !state.enabled;
        } catch (error) {
          if (!error.message?.includes("Receiving end does not exist")) throw error;
          // Tabs open before installation may not have the content scripts yet.
          const [scripts] = browser.runtime.getManifest().content_scripts;
          for (const file of scripts.css || []) {
            await browser.tabs.insertCSS(tabId, { file, allFrames: scripts.all_frames, matchAboutBlank: scripts.match_about_blank });
          }
          for (const file of scripts.js) {
            try {
              await browser.tabs.executeScript(tabId, { file, allFrames: scripts.all_frames, matchAboutBlank: scripts.match_about_blank });
            } catch (error) {
              // Firefox can't return a module's final function assignment to the popup.
              if (!error.message?.includes("non-structured-clonable")) throw error;
            }
          }
          message.enabled = true;
        }
      }
      const response = await browser.tabs.sendMessage(tabs[0].id, message);
      if (!response || response.ok !== true) throw new Error(response && response.error || "No video player responded.");
      showSubtitleState(response);
      report("Sent to the current tab");
      if (closeOnSuccess && !embedded) window.close();
    } catch (error) { report("Unavailable on this page. Open a regular webpage and try again.", [" (", t(error.message || String(error)), ")"], "warning"); }
  }
  toggleButton.addEventListener("click", async () => {
    toggleRequested = true;
    toggleButton.disabled = true;
    try { await action({ action: "toggle" }, false); }
    finally { toggleButton.disabled = false; }
  });
  restorePosition.addEventListener("click", () => action({ action: "resetPosition" }, false));
  document.getElementById("player-controls").addEventListener("click", () => action({ action: "settings", open: true }, true));
  document.getElementById("transcript")?.addEventListener("click", async () => {
    if (profiles.transcriptPlacement === 'overlay' || !browser.sidebarAction) return action({ action: 'transcript' }, true);
    try {
      await browser.sidebarAction.toggle();
      if (!embedded) window.close();
    } catch (error) { report(error.message, [], 'error'); }
  });
  async function persist(values, selected) {
    setEnabled(false);
    report('Saving…');
    ++operation;
    try {
      await browser.storage.local.set(values);
      Object.assign(profiles, values);
      if (values[PRESETS]) showPresets(selected);
      if (values.subtitlePositions) restorePosition.hidden = !Object.hasOwn(values.subtitlePositions, hostname);
      report('Appearance saved');
    } catch (error) {
      report('Could not save appearance', [': ', error.message], 'error');
    } finally {
      selectProfile(); setEnabled(true);
    }
  }
  mode.addEventListener('change', selectProfile);
  siteScope.addEventListener('change', () => {
    const key = sitesKey();
    const sites = { ...profiles[key] };
    if (siteScope.checked) sites[hostname] = settings;
    else delete sites[hostname];
    persist({ [key]: sites });
  });
  function applyProfile(value) {
    const key = sitesKey();
    if (siteScope.checked) persist({ [key]: { ...profiles[key], [hostname]: value } });
    else persist({ [fullscreen() ? FULL : KEY]: value });
  }
  document.getElementById('reset').addEventListener('click', () => applyProfile(api.normalize(api.defaults)));
  document.getElementById('save-preset').addEventListener('click', () => {
    const name = presetName.value.trim();
    if (!name) return report('Enter a preset name', [], 'warning');
    const items = profiles[PRESETS] || [];
    if (items.some(item => item.name === name) && !confirm(t('Replace this preset?'))) return;
    persist({ [PRESETS]: [...items.filter(item => item.name !== name), { name, settings }] }, name);
  });
  applyPreset.addEventListener('click', () => applyProfile(profiles[PRESETS][presetList.selectedIndex].settings));
  deletePreset.addEventListener('click', () => {
    if (confirm(t('Delete this preset?'))) persist({ [PRESETS]: profiles[PRESETS].filter(item => item.name !== presetList.value) });
  });
  document.getElementById('export-appearance').addEventListener('click', async () => {
    try {
      const data = api.backup(await browser.storage.local.get(profileKeys));
      const blob = new Blob([JSON.stringify({ format: 'subplayer-appearance-v1', data })], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'subplayer-appearance.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (_) { report('Could not export appearance', [], 'error'); }
  });
  document.getElementById('import-appearance').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = '';
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error();
      const backup = JSON.parse(await file.text());
      if (backup.format !== 'subplayer-appearance-v1') throw new Error();
      const data = api.backup(backup.data, true);
      if (confirm(t('Replace all appearance settings, presets and positions?'))) persist(data);
    } catch (_) { report('Invalid appearance file', [], 'error'); }
  });
  function changedControl(event) {
    const id = event.target.id.replace("appearance-", "").replace(/-value$/, "");
    const field = fields.get(id);
    if (!field) return;
    const source = event.target;
    if (source === field.valueInput || source !== field.input || field.definition.type !== "range") inputChanged(id, source);
  }
  controls.addEventListener("input", event => {
    const id = event.target.id.replace("appearance-", "").replace(/-value$/, "");
    if (fields.has(id)) inputChanged(id, event.target);
  });
  controls.addEventListener("focusout", event => {
    const id = event.target.id.replace("appearance-", "").replace(/-value$/, "");
    const field = fields.get(id);
    if (field && (event.target === field.valueInput || field.definition.type === "color")) {
      event.target.value = String(settingValue(settings, id));
      event.target.removeAttribute("aria-invalid");
    }
  });
  function dismissColorPicker(event) {
    if (openColorField && !openColorField.swatch.contains(event.target) && !openColorField.palette.contains(event.target)) closeColorPicker();
  }
  document.addEventListener("pointerdown", dismissColorPicker, true);
  document.addEventListener("focusin", dismissColorPicker);
  window.addEventListener("resize", positionColorPicker);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !openColorField) return;
    event.preventDefault(); event.stopPropagation();
    const swatch = openColorField.swatch;
    closeColorPicker(); swatch.focus();
  });
  controls.addEventListener("change", changedControl);
  controls.addEventListener("keydown", event => { if (event.key === "Enter" && event.target.type === "number") { event.preventDefault(); changedControl(event); } });
  if (document.fonts) document.fonts.addEventListener("loadingdone", () => { if (initialized) display(); });
  setEnabled(false);
  if (!api || !browser.storage || !browser.storage.local) { report("Appearance controls are unavailable.", [], "error"); return; }
  const activeTab = browser.tabs ? currentTabs().catch(() => []) : Promise.resolve([]);
  const hasPlayerTab = /^\d+$/.test(sourceTab || "") || !toggleButton.closest("[hidden]");
  if (hasPlayerTab) activeTab.then(async ([tab]) => {
    if (tab?.id === undefined) return;
    const response = await browser.tabs.sendMessage(tab.id, { action: "subtitleState" });
    if (!toggleRequested) showSubtitleState(response);
  }).catch(() => {});
  Promise.all([browser.storage.local.get([...profileKeys, LANGUAGE_KEY, 'transcriptPlacement']), activeTab]).then(([result, tabs]) => {
    try { hostname = new URL(tabs[0] && tabs[0].url).hostname.toLowerCase().replace(/\.$/, ""); } catch (_) { hostname = ""; }
    language = result[LANGUAGE_KEY] === "ru" ? "ru" : "en";
    if (tabs[0]?.id !== undefined) document.querySelector(".options-link").href = "options.html?tab=" + tabs[0].id;
    profiles = { ...result };
    selectProfile(); showPresets(); initialized = true; setEnabled(true);
    const tabId = tabs[0]?.id;
    if (!hasPlayerTab || tabId === undefined) return;
    async function refreshTracks() {
      if (!document.hidden) {
        const response = await browser.tabs.sendMessage(tabId, { action: 'subtitleTracks' }).catch(() => null);
        const tracks = Array.isArray(response?.tracks) ? response.tracks : [];
        if (JSON.stringify(subtitleTracks) !== JSON.stringify(tracks)) {
          subtitleTracks = tracks;
          updateTrackPicker();
        }
      }
      setTimeout(refreshTracks, 750);
    }
    refreshTracks();
  }).catch(error => { report("Could not load saved appearance", [": ", error.message || error], "error"); });
})();
