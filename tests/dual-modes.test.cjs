const { test } = require('node:test');
const assert = require('node:assert/strict');
const { firefox, chromium } = require('playwright');

test('site selecting the secondary as primary preserves the latest native selection on cleanup', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<video></video>');
    await page.addScriptTag({ path: 'extension/captions.js' });
    const result = await page.evaluate(() => {
      const make = (language, mode) => Object.assign(new EventTarget(), { kind: 'subtitles', language, mode, cues: [{ text: language }], activeCues: [{ text: language }] });
      const en = make('en', 'showing'), ru = make('ru', 'disabled');
      const list = Object.assign(new EventTarget(), { 0: en, 1: ru, length: 2 });
      const video = document.querySelector('video'); Object.defineProperty(video, 'textTracks', { value: list });
      let primary;
      const source = SubplayerCaptions.attach(video, text => { primary = text; });
      source.setSecondaryLanguage('ru'); source.setEnabled(true);
      ru.mode = 'showing'; list.dispatchEvent(new Event('change'));
      const switched = primary;
      source.dispose();
      return { switched, modes: [en.mode, ru.mode] };
    });
    assert.deepEqual(result, { switched: 'ru', modes: ['disabled', 'showing'] });
  } finally { await browser.close(); }
});
