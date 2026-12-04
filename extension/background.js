"use strict";

const HOST = "com.enghelper.subplayer";
const ACTIONS = new Set(["lookup", "export", "status"]);
let pending = 0;
const lookups = new Map();

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id || !message || !ACTIONS.has(message.action)) {
    return undefined;
  }
  if (new TextEncoder().encode(JSON.stringify(message)).length > 900 * 1024) {
    return Promise.resolve({ ok: false, error: "Request is too large." });
  }
  const key = message.action === "lookup" ? JSON.stringify([message.word, message.sentence]) : null;
  const cached = key && lookups.get(key);
  if (cached && Date.now() - cached.time < 300000) return Promise.resolve(cached.response);
  if (pending >= 4) {
    return Promise.resolve({ ok: false, error: "EngHelper is busy. Try again shortly." });
  }
  pending++;
  return browser.runtime.sendNativeMessage(HOST, message)
    .then(response => {
      if (key && response && response.ok && response.result && !response.result.warning && JSON.stringify(response).length < 16000) {
        lookups.delete(key);
        lookups.set(key, { time: Date.now(), response });
        if (lookups.size > 32) lookups.delete(lookups.keys().next().value);
      }
      return response;
    })
    .catch(error => ({
      ok: false,
      error: `EngHelper bridge: ${error.message}. See native setup in the README.`
    }))
    .finally(() => { pending--; });
});

function toggle(tab) {
  if (tab && tab.id !== undefined) {
    browser.tabs.sendMessage(tab.id, { action: "toggle" }).catch(() => {});
  }
}
browser.commands.onCommand.addListener(command => {
  if (command === "toggle-subtitles") {
    browser.tabs.query({ active: true, currentWindow: true }).then(tabs => toggle(tabs[0]));
  }
});
