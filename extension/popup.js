"use strict";

(() => {
  const api = window.SubplayerAppearance;
  const KEY = "subtitleAppearance";
  const controls = document.getElementById("controls");
  const preview = document.querySelector(".preview");
  const status = document.getElementById("status");
  const definitions = [
    { group: "Languages", key: "secondaryLanguage", label: "Second subtitle language", type: "select", options: [["off", "Off"], ["ru", "Russian"], ["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"], ["pt", "Portuguese"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"], ["uk", "Ukrainian"], ["ar", "Arabic"], ["tr", "Turkish"], ["pl", "Polish"]] },
    { group: "Styling and Hover", key: "color", label: "Subtitle Color", type: "color" },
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
    { group: "Layout", key: "width", label: "Subtitles Width (%)", type: "range", min: 10, max: 100, step: 1 },
    { group: "Typography", key: "size", label: "Subtitle Size", type: "range", min: 8, max: 96, step: 1 },
    { group: "Typography", key: "weight", label: "Subtitle Font Thickness", type: "range", min: 100, max: 900, step: 100 },
    { group: "Typography", key: "fontFamily", label: "Subtitle Font Family", type: "text", maxLength: 120 },
    { group: "Typography", key: "lineHeight", label: "Line height", type: "range", min: 1, max: 3, step: 0.05 },
    { group: "Typography", key: "letterSpacing", label: "Letter spacing", type: "range", min: -2, max: 10, step: 0.1 },
    { group: "Typography", key: "italic", label: "Italic", type: "checkbox" }
  ];
  const fields = new Map();
  let settings;
  let operation = 0;
  let initialized = false;

  function report(message) { status.textContent = message; }
  function setEnabled(enabled) { controls.querySelectorAll("input,select,button").forEach(element => { element.disabled = !enabled; }); document.getElementById("reset").disabled = !enabled; }
  function controlFor(definition, value) {
    const row = document.createElement("div"); row.className = "field" + (definition.type === "checkbox" ? " toggle" : "");
    const label = document.createElement("label"); label.htmlFor = "appearance-" + definition.key; label.textContent = definition.label;
    const wrap = document.createElement("div"); wrap.className = "field-control";
    const input = document.createElement(definition.type === "select" ? "select" : "input");
    input.id = label.htmlFor;
    if (definition.type === "select") definition.options.forEach(([key, title]) => { const option = document.createElement("option"); option.value = key; option.textContent = title; input.append(option); });
    else input.type = definition.type;
    if (definition.type === "range") { input.min = definition.min; input.max = definition.max; input.step = definition.step; const output = document.createElement("output"); output.htmlFor = input.id; wrap.append(input, output); fields.set(definition.key, { input, output, definition }); }
    else { if (definition.maxLength) input.maxLength = definition.maxLength; wrap.append(input); fields.set(definition.key, { input, definition }); }
    row.append(label, wrap); return row;
  }
  function render() {
    let group, groupName;
    for (const definition of definitions) {
      if (definition.group !== groupName) { groupName = definition.group; group = document.createElement("section"); group.className = "group"; const title = document.createElement("h2"); title.className = "group-title"; title.textContent = groupName; group.append(title); controls.append(group); }
      group.append(controlFor(definition, settings[definition.key]));
    }
  }
  function display() {
    for (const [key, field] of fields) {
      const value = settings[key];
      if (field.definition.type === "checkbox") field.input.checked = value;
      else field.input.value = value;
      if (field.output) field.output.value = String(value);
    }
    api.apply(preview, settings);
    preview.style.width = settings.width + "%";
    preview.style.filter = "blur(var(--subtitle-blur, 0px))";
    const available = Math.max(0, preview.parentElement.clientHeight - preview.offsetHeight);
    const offset = Math.min(available, (settings.alignment === "top" ? settings.topOffset : settings.bottomOffset) * 0.25);
    preview.style.alignSelf = settings.alignment === "top" ? "start" : "end";
    preview.style.marginTop = settings.alignment === "top" ? offset + "px" : "0";
    preview.style.marginBottom = settings.alignment === "bottom" ? offset + "px" : "0";
  }
  function parsed(field) {
    const { input, definition } = field;
    if (definition.type === "checkbox") return input.checked;
    if (definition.type === "color" || definition.type === "select") return input.value;
    if (definition.type === "text") return input.value;
    if (input.value.trim() === "") return null;
    const value = Number(input.value);
    if (!Number.isFinite(value) || value < definition.min || value > definition.max) return null;
    return value;
  }
  function inputChanged(key) {
    const field = fields.get(key), value = parsed(field);
    if (value === null) { report(`${field.definition.label}: enter a valid value.`); return; }
    if (field.definition.type === "text" && value.length > 120) { report("Subtitle Font Family must be 120 characters or fewer."); return; }
    const candidate = api.normalize({ ...settings, [key]: value });
    if (candidate[key] !== value) { report(`${field.definition.label}: value is outside the supported range.`); return; }
    settings = candidate; display(); report("Saving…");
    const current = ++operation;
    browser.storage.local.set({ [KEY]: settings }).then(() => { if (current === operation) report("Appearance saved"); }).catch(error => { if (current === operation) report(`Could not save appearance: ${error.message || error}`); });
  }
  async function action(message, closeOnSuccess) {
    report("Connecting to this tab…");
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tabs.length || tabs[0].id === undefined) throw new Error("No active tab is available.");
      const response = await browser.tabs.sendMessage(tabs[0].id, message);
      if (!response || response.ok !== true) throw new Error(response && response.error || "No video player responded.");
      report("Sent to the current tab");
      if (closeOnSuccess) window.close();
    } catch (error) { report(`Unavailable on this page. Open a regular webpage and try again. (${error.message || error})`); }
  }
  document.getElementById("toggle-subtitles").addEventListener("click", () => action({ action: "toggle" }, false));
  document.getElementById("player-controls").addEventListener("click", () => action({ action: "settings", open: true }, true));
  document.getElementById("reset").addEventListener("click", () => {
    if (!initialized) return;
    settings = api.normalize(api.defaults); display(); report("Saving defaults…");
    const current = ++operation;
    browser.storage.local.set({ [KEY]: settings }).then(() => { if (current === operation) report("Default appearance saved"); }).catch(error => { if (current === operation) report(`Could not save defaults: ${error.message || error}`); });
  });
  controls.addEventListener("input", event => { const key = event.target.id.replace("appearance-", ""); if (fields.has(key)) inputChanged(key); });
  controls.addEventListener("change", event => { const key = event.target.id.replace("appearance-", ""); if (fields.has(key) && event.target.type !== "range") inputChanged(key); });
  if (document.fonts) document.fonts.addEventListener("loadingdone", () => { if (initialized) display(); });
  setEnabled(false);
  if (!api || !browser.storage || !browser.storage.local) { report("Appearance controls are unavailable."); return; }
  browser.storage.local.get(KEY).then(result => {
    settings = api.normalize(result[KEY] || api.defaults); initialized = true; render(); display(); setEnabled(true);
  }).catch(error => { report(`Could not load saved appearance: ${error.message || error}`); });
})();
