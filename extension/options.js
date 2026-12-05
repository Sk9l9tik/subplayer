"use strict";

(() => {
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

  function report(message) { status.textContent = message; }
  function showDictionaryStatus(info) {
    dictionaryStatus.textContent = info && info.count
      ? `${info.name || "Dictionary"}: ${info.count} entries`
      : "No dictionary imported.";
    clearButton.disabled = !info || !info.count;
  }
  async function refreshDictionaryStatus() {
    try {
      if (!globalThis.SubplayerDictionary) throw new Error("Dictionary tools are unavailable.");
      showDictionaryStatus(await globalThis.SubplayerDictionary.status());
    } catch (error) {
      dictionaryStatus.textContent = error.message || "Could not read dictionary status.";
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
      const details = `AnkiConnect: ${anki}; dictionary: ${dictionaryCount} entries; translation: ${translation}.`;
      report([details, result.warning ? `Warning: ${result.warning}` : ""].filter(Boolean).join(" "));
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
      report(`Imported ${result.count} entries from ${result.name}.`);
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
