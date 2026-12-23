const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

test('Anki draft survives close, can be restored or discarded, and clears after export', async () => {
  const browser = await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="root"></div><video></video><div id="caption"></div>');
    await page.evaluate(() => {
      window.saved = {};
      window.browser = { storage: { local: {
        get: async key => ({ [key]: window.saved[key] }),
        set: async data => Object.assign(window.saved, structuredClone(data)),
        remove: async key => delete window.saved[key]
      } } };
      window.state = { video: document.querySelector('video'), caption: document.querySelector('#caption'), audioClip: {
        node: document.createElement('div'), sentence: 'A sentence', record: async () => {}, busy: false, required: false
      } };
    });
    await page.addScriptTag({ path: 'extension/ui/anki-dialog.js' });
    await page.evaluate(() => {
      const button = text => { const el = document.createElement('button'); el.type = 'button'; el.textContent = text; return el; };
      const dialog = SubplayerAnkiDialog({ session: {}, MAX_TEXT: 8192, button, layoutDialog() {},
        mountDialog(state, panel) { document.querySelector('#root').replaceChildren(panel); state.dialog = panel; },
        closeDialog(state) { state.dialog.remove(); state.dialog = null; }, send: async () => ({ ok: true, result: {} }), setStatus() {} });
      window.openCard = () => dialog.openPanel(state, { word: 'word', sentence: 'A sentence', time: 0 }, {}, Promise.resolve({ ok: true, result: {} }), { targets: [], notify() {}, tags: [] });
      window.openCard();
    });
    await page.locator('[name=translation]').fill('draft translation');
    await page.waitForFunction(() => Object.keys(saved).length === 1);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.evaluate(() => window.openCard());
    await page.getByRole('button', { name: 'Restore draft' }).click();
    assert.equal(await page.locator('[name=translation]').inputValue(), 'draft translation');
    await page.locator('input[type=checkbox]').uncheck();
    await page.getByRole('button', { name: 'Export' }).click();
    await page.waitForFunction(() => Object.keys(saved).length === 0);
    await page.evaluate(() => window.openCard());
    await page.locator('[name=translation]').fill('another draft');
    await page.waitForFunction(() => Object.keys(saved).length === 1);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.evaluate(() => window.openCard());
    await page.getByRole('button', { name: 'Discard draft' }).click();
    await page.waitForFunction(() => Object.keys(saved).length === 0);
    await page.locator('[name=translation]').fill('expires');
    await page.waitForFunction(() => Object.keys(saved).length === 1);
    assert.deepEqual(await page.evaluate(() => Object.keys(saved)), ['subplayerAnkiDraft']);
    await page.evaluate(() => { saved.subplayerAnkiDraft.savedAt = Date.now() - 8 * 86400000; });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.evaluate(() => window.openCard());
    await page.waitForFunction(() => Object.keys(saved).length === 0);
    assert.equal(await page.getByRole('button', { name: 'Restore draft' }).count(), 0);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.evaluate(() => { browser.extension = { inIncognitoContext: true }; window.openCard(); });
    await page.locator('[name=translation]').fill('private');
    await page.getByRole('button', { name: 'Cancel' }).click();
    assert.deepEqual(await page.evaluate(() => Object.keys(saved)), []);
  } finally { await browser.close(); }
});
