"use strict";

browser.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") return browser.tabs.create({ url: browser.runtime.getURL("guide.html") });
});

const ACTIONS = new Set(["lookup", "lookupPreview", "explainPhrase", "explainContext", "explainGrammar", "retranslate",
  "export", "editLast", "checkAnki", "undoExport", "retryQueue", "removeQueued", "prefetch", "status"]);
const ANKI_ACTIONS = new Set(["export", "checkAnki", "editLast", "undoExport", "retryQueue", "removeQueued"]);
let pendingAnki = 0;
let warming = false;
let pending = 0;
let generation = 0;
const dictionaryEntries = new Map();
const bytes = value => new TextEncoder().encode(value).length;

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.enghelperSettings || changes.dictionaryRevision) {
    generation++;
    dictionaryEntries.clear();
  }
  if (changes.enghelperSettings || changes.dictionaryRevision || changes.translationCacheMinutes) {
    return SubplayerTranslationCache.invalidate(changes);
  }
});

function validate(message) {
  if (bytes(JSON.stringify(message)) > 2 * 1024 * 1024) throw new Error("Request is too large.");
  if (["editLast", "retryQueue"].includes(message.action)) return;
  if (["undoExport", "removeQueued"].includes(message.action)) {
    if (typeof message.id !== "string" || !message.id || message.id.length > 128) throw new Error("Invalid export ID.");
    return;
  }
  if (message.updateNoteId !== undefined && message.updateNoteId !== "last" &&
      (!Number.isSafeInteger(message.updateNoteId) || message.updateNoteId < 1)) throw new Error("Invalid note ID.");
  if (message.action === "prefetch") {
    if (typeof message.sentence !== "string" || bytes(message.sentence) > 8192 ||
        !Array.isArray(message.words) || message.words.length > 16 ||
        message.words.some(word => typeof word !== "string" || !word.trim() || bytes(word) > 256)) {
      throw new Error("Invalid dictionary prefetch.");
    }
    return;
  }
  if (message.action === "status") {
    if (message.checkTranslation !== undefined && typeof message.checkTranslation !== "boolean") throw new Error("Invalid translation check.");
    if (message.translationSettings !== undefined && (!message.translationSettings || typeof message.translationSettings !== "object" || Array.isArray(message.translationSettings))) throw new Error("Invalid translation settings.");
    return;
  }
  const limits = { word: 256, surface: 256, sentence: 8192, definition: 32768, translation: 32768, sentenceTranslation: 32768, source: 2048, url: 8192, videoAudio: 650 * 1024, picture: 700 * 1024 };
  for (const [field, limit] of Object.entries(limits)) {
    if (message[field] !== undefined && (typeof message[field] !== "string" || bytes(message[field]) > limit)) throw new Error(`Invalid or oversized field: ${field}`);
  }
  if (!message.word?.trim()) throw new Error("Word is required.");
  if (message.tags !== undefined && (!Array.isArray(message.tags) || message.tags.length > 32 || message.tags.some(tag => typeof tag !== "string" || bytes(tag) > 128))) throw new Error("Invalid tags.");
  if (message.previousTranslations !== undefined && (!Array.isArray(message.previousTranslations) || message.previousTranslations.length > 3 || message.previousTranslations.some(text => typeof text !== "string" || bytes(text) > 32768))) throw new Error("Invalid previous translations.");
}

async function dictionaryEntry(word, sentence) {
  const key = JSON.stringify([word, sentence]);
  if (dictionaryEntries.has(key)) {
    const hit = dictionaryEntries.get(key);
    dictionaryEntries.delete(key);
    dictionaryEntries.set(key, hit);
    return hit;
  }
  const entry = SubplayerDictionary.lookup(word, sentence);
  dictionaryEntries.set(key, entry);
  if (dictionaryEntries.size > 64) dictionaryEntries.delete(dictionaryEntries.keys().next().value);
  try { return await entry; }
  catch (error) {
    if (dictionaryEntries.get(key) === entry) dictionaryEntries.delete(key);
    throw error;
  }
}

async function dispatch(message) {
  const stored = await browser.storage.local.get("enghelperSettings");
  if (message.action === "retryQueue") return SubplayerQueue.retry(true);
  if (message.action === "removeQueued") return SubplayerQueue.remove(message.id);
  const preferences = stored.enghelperSettings || {};
  const { ankiKey, ankiDeck, ankiModel, ankiFields, ankiCustomFields } = preferences;
  const config = SubplayerLookup.settings(ANKI_ACTIONS.has(message.action) ? { ankiKey, ankiDeck, ankiModel } : preferences);
  Object.assign(config, { ankiFields, ankiCustomFields });
  if (message.action === "undoExport") return SubplayerQueue.undo(message.id, config);
  if (message.action === "checkAnki") {
    const notes = await SubplayerAnki.findNotes(message.word, config);
    return { notes };
  }
  if (message.action === "explainGrammar") return SubplayerLookup.explainGrammar(message, config);
  if (message.action === "explainContext") return SubplayerLookup.explainContext(message, config);
  if (message.action === "editLast") return SubplayerAnki.editLast(config);
  if (message.action === "explainPhrase") return SubplayerLookup.explainPhrase(message, config);
  if (message.action === "status") {
    const dictionary = await SubplayerDictionary.status();
    let available = false, warning = "";
    try { available = (await SubplayerAnki.status(config)).available === true; }
    catch (error) { warning = error.message; }
    const translationConfig = message.checkTranslation && message.translationSettings !== undefined ? SubplayerLookup.settings(message.translationSettings) : config;
    const translationConfigured = !!(translationConfig.openRouterKey && (translationConfig.modelLists?.translation || translationConfig.openRouterModels).length);
    let translationAvailable = null;
    if (message.checkTranslation && translationConfigured) {
      try {
        await SubplayerLookup.retranslateStream({ word: "hello", sentence: "Say hello." }, null, translationConfig, () => {});
        translationAvailable = true;
      } catch (error) {
        translationAvailable = false;
        warning = [warning, "Translation API: " + String(error.message || error).slice(0, 1000)].filter(Boolean).join("; ");
      }
    }
    return {
      lookup: true, export: available, dictionariesAvailable: dictionary.count > 0, dictionary,
      translationConfigured, translationAvailable,
      exportAudioFields: ["ExpressionAudio", "SentenceAudio"], warning
    };
  }
  const entry = await dictionaryEntry(message.word, message.sentence || "");
  if (message.action === "lookupPreview") return SubplayerLookup.localResult(message, entry, config);
  if (message.action === "retranslate") return SubplayerLookup.retranslate(message, entry, config);
  return message.action === "lookup"
    ? SubplayerLookup.lookup(message, entry, config)
    : SubplayerQueue.submit(message, entry, config);
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id || !message || !ACTIONS.has(message.action)) return undefined;
  try { validate(message); }
  catch (error) { return Promise.resolve({ ok: false, error: error.message }); }
  // Do not consume an interactive lookup slot or invoke remote translation.
  if (message.action === "prefetch") {
    if (warming || pending) return Promise.resolve({ ok: true });
    warming = true;
    const revision = generation;
    return (async () => {
      try {
        for (const word of new Set(message.words)) {
          if (revision !== generation || pending) break;
          await dictionaryEntry(word, message.sentence);
        }
        return { ok: true };
      } catch { return { ok: false }; }
      finally { warming = false; }
    })();
  }
  // An offline duplicate probe must not crowd out dictionary or model lookups.
  const anki = ANKI_ACTIONS.has(message.action);
  if ((anki ? pendingAnki : pending) >= 4) return Promise.resolve({ ok: false, error: "EngHelper is busy. Try again shortly." });
  if (anki) pendingAnki++; else pending++;
  const run = async () => ({ ok: true, result: await dispatch(message) });
  const cacheable = !sender.tab?.incognito && ['lookup', 'explainPhrase'].includes(message.action);
  return (cacheable ? SubplayerTranslationCache.lookup(message, run) : run())
    .catch(error => ({ ok: false, error: String(error.message || error).slice(0, 1000) }))
    .finally(() => { if (anki) pendingAnki--; else pending--; });
});

function post(port, event) {
  try { port.postMessage(event); } catch { /* port already closed */ }
}

if (browser.runtime.onConnect) browser.runtime.onConnect.addListener(port => {
  if (port.name !== "subplayer-retranslate") return;
  let handled = false;
  port.onMessage.addListener(async message => {
    if (handled || !message || message.action !== "retranslate") return;
    handled = true;
    try { validate(message); }
    catch (error) { post(port, { ok: false, error: error.message }); port.disconnect(); return; }
    if (pending >= 4) { post(port, { ok: false, error: "EngHelper is busy. Try again shortly." }); port.disconnect(); return; }
    pending++;
    try {
      const [stored, entry] = await Promise.all([
        browser.storage.local.get("enghelperSettings"),
        dictionaryEntry(message.word, message.sentence || "")
      ]);
      const config = SubplayerLookup.settings(stored.enghelperSettings);
      const result = await SubplayerLookup.retranslateStream(message, entry, config, partial => post(port, { ok: true, partial }));
      post(port, { ok: true, result });
    } catch (error) {
      post(port, { ok: false, error: String(error.message || error).slice(0, 1000) });
    } finally {
      pending--;
      port.disconnect();
    }
  });
});

// Firefox requires sidebarAction.toggle() during the user gesture, before any await.
// Keep the placement available synchronously even when the event page wakes for a command.
if (browser.sidebarAction) {
  browser.storage.local.get('transcriptPlacement').then(({ transcriptPlacement }) => {
    localStorage.transcriptPlacement = transcriptPlacement === 'overlay' ? 'overlay' : 'side';
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.transcriptPlacement) {
      localStorage.transcriptPlacement = changes.transcriptPlacement.newValue === 'overlay' ? 'overlay' : 'side';
    }
  });
}
const toggling = new Set();
browser.commands.onCommand.addListener(async command => {
  if (command === 'toggle-transcript-alt') command = 'toggle-transcript';
  if (command !== "toggle-subtitles" && command !== "reset-position" && command !== "toggle-transcript") return;
  if (command === 'toggle-transcript' && browser.sidebarAction && localStorage.transcriptPlacement !== 'overlay') {
    return browser.sidebarAction.toggle();
  }
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return;
  if (command === "reset-position") return browser.tabs.sendMessage(tab.id, { action: "resetPosition" }).catch(() => {});
  if (command === "toggle-transcript") return browser.tabs.sendMessage(tab.id, { action: "transcript" }).catch(() => {});
  if (toggling.has(tab.id)) return;
  toggling.add(tab.id);
  try {
    const state = await browser.tabs.sendMessage(tab.id, { action: "subtitleState" });
    if (typeof state?.enabled === "boolean") await browser.tabs.sendMessage(tab.id, { action: "toggle", enabled: !state.enabled });
  } catch (_) { /* No content script on restricted pages. */ }
  finally { toggling.delete(tab.id); }
});
