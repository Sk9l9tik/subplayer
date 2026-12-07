"use strict";

(() => {
  const trigger = document.getElementById("manage-dictionaries");
  if (!trigger) return;
  const labels = {
    "Dictionary manager": "Менеджер словарей", "Close": "Закрыть", "Installed dictionaries": "Установленные словари",
    "Custom JSON / TSV": "Пользовательские JSON / TSV", "Wiktionary": "Wiktionary", "Simple English": "Simple English",
    "CEFR": "CEFR", "Frequency": "Частотность", "FreeDict translations": "Переводы FreeDict", "Pronunciation index": "Индекс произношения",
    "Enabled": "Включён", "Priority": "Приоритет", "Delete": "Удалить", "Import source": "Импортировать источник",
    "Source name (optional)": "Название источника (необязательно)", "Dictionary group": "Группа словаря", "Dictionary files": "Файлы словаря",
    "No dictionaries in this group.": "В этой группе нет словарей.", "No dictionaries installed.": "Нет установленных словарей.",
    "Higher priority is searched first within each group; other sources are used when the word is missing. Custom JSON / TSV fields override native dictionaries.": "Внутри группы сначала используется больший приоритет; если слова нет, поиск продолжается в других источниках. Поля пользовательских JSON / TSV дополняют и переопределяют основные словари.",
    "Imports here add independent sources, not replacements. Supported: JSON, headered TSV, EngHelper TSV and StarDict files; Yomitan ZIP archives are not supported.": "Здесь импорт добавляет независимые источники, не заменяя остальные. Поддерживаются JSON, TSV с заголовками, TSV EngHelper и файлы StarDict; ZIP-архивы Yomitan не поддерживаются.",
    "Delete this dictionary source?": "Удалить этот источник словаря?", "Saved.": "Сохранено.", "Imported.": "Импортировано.",
    "Working…": "Обработка…", "Could not update dictionaries.": "Не удалось обновить словари.", "Error": "Ошибка"
  };
  const groups = { custom: "Custom JSON / TSV", wiktionary: "Wiktionary", simple: "Simple English", cefr: "CEFR", frequency: "Frequency", freedict: "FreeDict translations", audio: "Pronunciation index" };
  const t = value => document.documentElement.lang === "ru" ? labels[value] || value : value;
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  const dialog = node("dialog", "", "dictionary-manager");
  dialog.id = "dictionary-manager";
  dialog.setAttribute("aria-labelledby", "dictionary-manager-title");
  const heading = node("h2", t("Dictionary manager")); heading.id = "dictionary-manager-title";
  const close = node("button", t("Close")); close.type = "button";
  const header = node("div", "", "dictionary-manager-header"); header.append(heading, close);
  const body = node("fieldset");
  const explanation = node("p", "", "help"), formatHelp = node("p", "", "help");
  const list = node("div", "", "dictionary-manager-list");
  const form = node("form", "", "dictionary-manager-import");
  function field(caption, input) {
    const label = node("label"); label.append(node("span", t(caption)), input); return label;
  }
  const type = node("select"); type.id = "manager-dictionary-type";
  for (const [value, name] of Object.entries(groups)) { const option = node("option", t(name)); option.value = value; type.append(option); }
  const name = node("input"); name.type = "text"; name.maxLength = 256; name.id = "manager-dictionary-name";
  const file = node("input"); file.type = "file"; file.multiple = true; file.id = "manager-dictionary-files";
  file.accept = ".json,.tsv,.ifo,.idx,.gz,.dict,application/json,text/tab-separated-values,text/plain";
  const submit = node("button", t("Import source")); submit.type = "submit";
  form.append(field("Dictionary group", type), field("Source name (optional)", name), field("Dictionary files", file), formatHelp, submit);
  body.append(explanation, list, form);
  const message = node("p", "", "dictionary-manager-message"); message.setAttribute("role", "status"); message.setAttribute("aria-live", "polite");
  dialog.append(header, body, message); document.body.append(dialog);
  let busy = false;
  async function refresh() {
    const sources = await SubplayerDictionary.listSources();
    list.replaceChildren();
    if (!sources.length) list.append(node("p", t("No dictionaries installed."), "help"));
    for (const [type, title] of Object.entries(groups)) {
      const items = sources.filter(source => source.type === type).sort((a, b) => b.priority - a.priority);
      if (!items.length) continue;
      const group = node("section", "", "dictionary-manager-group"); group.dataset.type = type;
      group.append(node("h3", t(title)));
      for (const source of items) {
        const row = node("div", "", "dictionary-source"); row.dataset.sourceId = source.id;
        const info = node("div", "", "dictionary-source-info");
        info.append(node("strong", source.name));
        const size = source.files.reduce((sum, file) => sum + file.size, 0);
        info.append(node("p", `${source.count} ${document.documentElement.lang === "ru" ? "записей" : "records"}${size ? ` · ${(size / 1024 / 1024).toFixed(2)} MiB` : ""}`, "help"));
        if (source.files.length) info.append(node("p", source.files.map(file => file.name).join(", "), "help"));
        const enabled = node("input"); enabled.type = "checkbox"; enabled.checked = source.enabled;
        enabled.setAttribute("aria-label", t("Enabled") + ": " + source.name);
        enabled.addEventListener("change", () => run(() => SubplayerDictionary.updateSource(source.id, { enabled: enabled.checked })));
        const priority = node("input"); priority.type = "number"; priority.value = source.priority; priority.min = -1000000; priority.max = 1000000; priority.step = 1;
        priority.setAttribute("aria-label", t("Priority") + ": " + source.name);
        priority.addEventListener("change", () => run(() => SubplayerDictionary.updateSource(source.id, { priority: Number(priority.value) })));
        const remove = node("button", t("Delete")); remove.type = "button"; remove.className = "dictionary-source-delete";
        remove.setAttribute("aria-label", t("Delete") + ": " + source.name);
        remove.addEventListener("click", () => { if (confirm(t("Delete this dictionary source?"))) run(() => SubplayerDictionary.removeSource(source.id)); });
        row.append(info, field("Enabled", enabled), field("Priority", priority), remove); group.append(row);
      }
      list.append(group);
    }
  }
  async function run(action, success = "Saved.") {
    if (busy) return;
    busy = true; body.disabled = true; message.classList.remove("error"); message.dataset.severity = "info"; message.dataset.label = ""; message.setAttribute("role", "status"); message.textContent = t("Working…");
    try {
      await action(); await refresh(); message.textContent = t(success);
      document.dispatchEvent(new CustomEvent("dictionarychange"));
    } catch (error) {
      message.textContent = error.message || t("Could not update dictionaries."); message.classList.add("error"); message.dataset.severity = "error"; message.dataset.label = t("Error"); message.setAttribute("role", "alert");
      await refresh().catch(() => { });
    } finally { busy = false; body.disabled = false; }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    run(async () => { await SubplayerDictionary.importSource(file.files, type.value, name.value); file.value = ""; name.value = ""; }, "Imported.");
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => trigger.focus());
  trigger.addEventListener("click", async () => {
    dialog.showModal(); message.textContent = "";
    await run(() => Promise.resolve(), "");
  });
  function translate() {
    heading.textContent = t("Dictionary manager"); close.textContent = t("Close"); submit.textContent = t("Import source");
    explanation.textContent = t("Higher priority is searched first within each group; other sources are used when the word is missing. Custom JSON / TSV fields override native dictionaries.");
    formatHelp.textContent = t("Imports here add independent sources, not replacements. Supported: JSON, headered TSV, EngHelper TSV and StarDict files; Yomitan ZIP archives are not supported.");
    if (message.dataset.severity === "error") message.dataset.label = t("Error");
    const captions = ["Dictionary group", "Source name (optional)", "Dictionary files"];
    [...form.children].filter(element => element.tagName === "LABEL").forEach((label, index) => { label.firstChild.textContent = t(captions[index]); });
    [...type.options].forEach(option => { option.textContent = t(groups[option.value]); });
    if (dialog.open && !busy) refresh().catch(error => { message.textContent = error.message; message.classList.add("error"); });
  }
  window.addEventListener("subplayer-language-change", translate);
  translate();
})();
