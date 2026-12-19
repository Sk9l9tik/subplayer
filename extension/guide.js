"use strict";

const language = document.querySelector("select");
function showGuide(value) {
  language.value = value === "ru" ? "ru" : "en";
  document.documentElement.lang = language.value;
  document.title = language.value === "ru" ? "Subplayer — Руководство" : "Subplayer — Guide";
}

language.addEventListener("change", () => showGuide(language.value));
if (typeof browser !== "undefined" && browser.storage) {
  language.disabled = true;
  browser.storage.local.get("settingsLanguage").then(saved => showGuide(saved.settingsLanguage || navigator.language.split("-")[0]))
    .catch(() => showGuide("en")).finally(() => { language.disabled = false; });
}
