const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, firefox } = require('playwright');

test('Word highlight preserves its saved color and ignores obsolete phrase colors', () => {
  const { normalize } = require('../extension/appearance.js');
  assert.equal(normalize().wordColor, '#dbd129');
  const restored = normalize({ wordColor: '#ff0000', phraseColor: '#1122ff' });
  assert.equal(restored.wordColor, '#ff0000');
  assert.equal(Object.hasOwn(restored, 'phraseColor'), false);
});

test('Appearance backups exclude credentials and reject invalid settings and positions', () => {
  const api = require('../extension/appearance.js');
  const data = api.backup({
    secret: 'token', subtitleAppearance: { size: 31, secret: 'token' },
    subtitleAppearanceSites: { example: { size: 40 } },
    subtitleAppearanceFullscreen: { size: 52 },
    subtitleAppearanceFullscreenSites: { watch: { size: 66 } },
    subtitlePositions: { example: { x: -0.2, y: 0.5 } }
  });
  assert.equal(JSON.stringify(data).includes('token'), false);
  assert.deepEqual(api.backup({ ...data, secret: 'token' }, true), data);
  assert.equal(api.resolve(data, 'example', true).size, 52);
  assert.equal(api.resolve(data, 'example', false).size, 40);
  assert.equal(api.resolve(data, 'watch', true).size, 66);
  assert.throws(() => api.backup({ ...data, subtitlePositions: { example: { x: 2, y: 0 } } }, true));
  data.subtitleAppearance.wordColor = 'invalid';
  assert.throws(() => api.backup(data, true));
});

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}

test('icon popup loads saved appearance, previews edits, persists, resets and sends actions', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 600 } });
    await page.route('http://subplayer.test/**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
    });
    await page.addInitScript(() => {
      window.saved = JSON.parse(sessionStorage.getItem('saved') || 'null') || { subtitleAppearance: { size: 42, color: '#aabbcc' } };
      window.messages = [];
      window.subtitleTracks = [{ value: 'track:["subtitles","ru","russian subtitles",0]', label: 'Russian subtitles', language: 'ru' }];
      window.subtitlesEnabled = sessionStorage.getItem('enabled') !== 'false';
      window.browser = {
        storage: { local: {
          get: async () => window.saved,
          set: async value => { Object.assign(window.saved, structuredClone(value)); sessionStorage.setItem('saved', JSON.stringify(window.saved)); }
        } },
        tabs: {
          query: async () => [{ id: 7 }],
          sendMessage: async (id, message) => { if (message.action === 'subtitleState') return { ok: true, enabled: window.subtitlesEnabled, moved: !!sessionStorage.moved };
            if (message.action === 'subtitleTracks') return { tracks: window.subtitleTracks };
            window.messages.push({ id, message });
            if (message.action === 'resetPosition') { sessionStorage.removeItem('moved'); return { ok: true, moved: false }; }
            if (message.action === 'toggle') { window.subtitlesEnabled = message.enabled; sessionStorage.setItem("enabled", window.subtitlesEnabled); return { ok: true, enabled: window.subtitlesEnabled }; } return { ok: true }; }
        }
      };
    });
    await page.goto('http://subplayer.test/popup.html');
    assert.equal(await page.locator('#menu-toggle').count(), 0);
    assert.equal(await page.getByRole('tab').count(), 0);
    assert.equal(await page.locator('#appearance-panel').isVisible(), true);
    assert.equal(await page.getByRole('button', { name: 'Toggle subtitles' }).isVisible(), true);
    assert.equal(await page.getByRole('button', { name: 'Player controls' }).isVisible(), true);
    assert.equal(await page.getByRole('link', { name: 'Settings', exact: true }).getAttribute('href'), 'options.html?tab=7');
    assert.equal(await page.locator('#settings-language').count(), 0);
    const size = page.getByLabel('Subtitle Size', { exact: true });
    await size.waitFor();
    assert.equal(await size.inputValue(), '42');
    assert.equal(await page.locator('.preview').evaluate(el => getComputedStyle(el).color), 'rgb(170, 187, 204)');
    await size.evaluate(el => { el.value = '48'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.getByRole('status').filter({ hasText: 'Appearance saved' }).waitFor();
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.size), 48);
    assert.equal(await page.locator('.preview').evaluate(el => getComputedStyle(el).fontSize), '48px');
    await page.reload();
    await size.waitFor();
    assert.equal(await size.inputValue(), '48');
    const sizeValue = page.getByLabel('Subtitle Size value', { exact: true });
    await sizeValue.fill('52');
    await sizeValue.press('Enter');
    await page.waitForFunction(() => window.saved.subtitleAppearance.size === 52);
    assert.equal(await size.inputValue(), '52');
    await sizeValue.fill('999');
    await sizeValue.press('Enter');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.size), 52);
    assert.equal(await page.locator('#status').getAttribute('data-severity'), 'warning');
    assert.equal(await page.locator('#status').getAttribute('data-label'), 'Warning');
    await sizeValue.fill('');
    await sizeValue.press('Enter');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.size), 52);
    await sizeValue.fill('52');
    await page.evaluate(() => browser.storage.local.set({ settingsLanguage: 'ru' }));
    await page.reload();
    await page.getByRole('heading', { name: 'Внешний вид', exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
    assert.equal(await page.locator('#appearance-size-value').inputValue(), '52', 'leaving invalid input restores the saved value');
    const russianSize = page.getByLabel('Размер субтитров — значение', { exact: true });
    await russianSize.fill('54');
    await page.getByRole('status').filter({ hasText: 'Внешний вид сохранён' }).waitFor();
    assert.equal(await page.locator('#appearance-size').inputValue(), '54');
    await page.reload();
    await page.getByRole('heading', { name: 'Внешний вид', exact: true }).waitFor();
    assert.equal(await page.locator('#appearance-size').inputValue(), '54');
    await page.evaluate(() => browser.storage.local.set({ settingsLanguage: 'en' }));
    await page.reload();
    await page.getByRole('heading', { name: 'Appearance', exact: true }).waitFor();
    const trackPicker = page.getByLabel('Second subtitle track', { exact: true });
    await trackPicker.selectOption({ label: 'Russian subtitles' });
    const russianTrack = await page.evaluate(() => window.subtitleTracks[0].value);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.secondaryLanguage), russianTrack);
    await page.evaluate(() => { window.subtitleTracks = [{ value: 'track:["subtitles","en","english",0]', label: 'English', language: 'en' }]; });
    await trackPicker.locator('option').filter({ hasText: 'Saved track unavailable' }).waitFor({ state: 'attached' });
    assert.deepEqual(await trackPicker.locator('option').allTextContents(), ['Off', 'Automatic (site subtitles)', 'English', 'Saved track unavailable']);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.secondaryLanguage), russianTrack, 'a primary switch should not overwrite the saved choice');
    await trackPicker.selectOption('auto');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.secondaryLanguage), 'auto');
    const secondaryGroup = page.locator('[data-secondary-appearance="true"]');
    assert.equal(await secondaryGroup.isVisible(), true);
    const secondarySize = page.getByLabel('Second subtitle size', { exact: true });
    await secondarySize.fill('30');
    await page.waitForFunction(() => window.saved.subtitleAppearance.secondaryAppearance.size === 30);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.size), 54, 'secondary styling must not overwrite primary settings');
    await page.getByLabel('Second subtitle track', { exact: true }).selectOption('off');
    assert.equal(await secondaryGroup.isVisible(), false);
    await page.reload();
    await page.getByLabel('Second subtitle track', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Second subtitle track', { exact: true }).inputValue(), 'off');
    assert.equal(await secondaryGroup.isVisible(), false);
    await page.getByLabel('Subtitle Text Alignment', { exact: true }).selectOption('left');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.textAlignment), 'left');
    assert.equal(await page.locator('.preview').evaluate(el => getComputedStyle(el).textAlign), 'left');
    await page.getByLabel('Subtitle left offset', { exact: true }).fill('40');
    await page.getByLabel('Subtitle right offset', { exact: true }).fill('60');
    await page.waitForFunction(() => window.saved.subtitleAppearance.leftOffset === 40 && window.saved.subtitleAppearance.rightOffset === 60);
    const previewStageBox = await page.locator('.preview-stage').boundingBox();
    const previewBox = await page.locator('.preview').boundingBox();
    assert.ok(previewBox.x >= previewStageBox.x && previewBox.x + previewBox.width <= previewStageBox.x + previewStageBox.width, 'preview stays inside stage after horizontal insets');
    await page.getByLabel('Subtitle right offset', { exact: true }).fill('100');
    await page.waitForFunction(() => window.saved.subtitleAppearance.rightOffset === 100);
    const adjustedPreviewBox = await page.locator('.preview').boundingBox();
    assert.notEqual(adjustedPreviewBox.width, previewBox.width, 'right inset changes preview bounds');
    await page.getByLabel('Subtitle blur', { exact: true }).check();
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.blur), true);
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    assert.equal(await size.inputValue(), '34');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.blur), false);
    assert.deepEqual(await page.evaluate(() => {
      const { width, textAlignment, alignment, bottomOffset } = window.saved.subtitleAppearance;
      return [width, textAlignment, alignment, bottomOffset];
    }), [60, 'left', 'bottom', 95]);
    assert.equal(await page.locator('#reset-position').isVisible(), false);
    const toggle = page.getByRole('button', { name: 'Toggle subtitles' });
    await toggle.click();
    await page.waitForFunction(() => window.messages.length === 1);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(await toggle.locator('.action-icon').textContent(), '○');
    assert.deepEqual(await page.evaluate(() => window.messages[0]), { id: 7, message: { action: 'toggle', enabled: false } });
    await page.evaluate(() => { sessionStorage.moved = '1'; });
    await page.reload();
    await page.locator('#toggle-subtitles[aria-pressed=false]').waitFor();
    const saved = await page.evaluate(() => window.saved);
    const restore = page.locator('#reset-position');
    const buttonBox = await restore.boundingBox();
    const siteBox = await page.locator('.site-scope').boundingBox();
    assert.ok(buttonBox.x > siteBox.x + siteBox.width && Math.abs(buttonBox.y + buttonBox.height / 2 - siteBox.y - siteBox.height / 2) < 1);
    await restore.click();
    await restore.waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => window.saved), saved);
    await page.waitForFunction(() => window.messages[0]?.message.action === 'resetPosition');
    await toggle.click();
    await page.waitForFunction(() => window.messages.length === 2);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.equal(await toggle.locator('.action-icon').textContent(), '◉');
    await page.evaluate(() => { window.close = () => {}; });
    await page.getByRole('button', { name: 'Player controls' }).click();
    await page.waitForFunction(() => window.messages.length === 3);
    assert.deepEqual(await page.evaluate(() => window.messages[2].message), { action: 'settings', open: true });
    await page.locator('#transcript').click();
    await page.waitForFunction(() => window.messages.length === 4);
    assert.deepEqual(await page.evaluate(() => window.messages[3].message), { action: 'transcript' });
    await page.evaluate(() => { window.browser.sidebarAction = { toggle() { window.sidebarOpened = true; } }; });
    const transcript = page.locator('.quick-actions #transcript');
    assert.ok((await transcript.boundingBox()).y < (await page.locator('.appearance h1').boundingBox()).y);
    await transcript.click();
    assert.equal(await page.evaluate(() => window.sidebarOpened), true);
    assert.equal(await page.evaluate(() => window.messages.length), 4, 'native sidebar does not also open the overlay');
    await page.evaluate(() => { window.browser.tabs.sendMessage = async () => { throw new Error('No receiver'); }; });
    await page.getByRole('button', { name: 'Toggle subtitles' }).click();
    await page.getByRole('status').filter({ hasText: 'Unavailable on this page' }).waitFor();
    assert.equal(await toggle.isEnabled(), true);
  } finally { await browser.close(); }
});

test('popup enables captions on an already open tab and toggles even without a state reply', async () => {
  const browser = await launch();
  try {
    const video = await browser.newPage();
    await video.setContent('<div class="screen-player"><video style="width:640px;height:360px"></video><div class="player-subs"><div class="sub-line sub-en">Hello</div></div></div>');
    await video.evaluate(() => {
      window.browser = { runtime: { onMessage: { addListener(fn) { window.receive = fn; } }, sendMessage: async () => ({ ok: true }) } };
    });
    const popup = await browser.newPage();
    popup.setDefaultTimeout(5000);
    await popup.exposeFunction('sendMessage', (_, message) => video.evaluate(message => {
      if (!window.receive) throw new Error('Could not establish connection. Receiving end does not exist.');
      if (window.legacy && message.action === 'subtitleState') return;
      return window.receive(message);
    }, message));
    const injectedStyles = [];
    await popup.exposeFunction('insertCSS', async (_, { file }) => {
      injectedStyles.push(file);
      await video.addStyleTag({ path: 'extension/' + file });
    });
    await popup.exposeFunction('executeScript', async (_, { file }) => {
      await video.addScriptTag({ path: 'extension/' + file });
    });
    await popup.addInitScript(manifest => {
      window.browser = {
        runtime: { getManifest: () => manifest }, storage: { local: { get: async () => ({}) } },
        tabs: { query: async () => [{ id: 7, url: 'https://video.test/' }], sendMessage, insertCSS, executeScript }
      };
    }, require('../extension/manifest.json'));
    await popup.goto(require('node:url').pathToFileURL('extension/popup.html').href);
    const toggle = popup.locator('#toggle-subtitles');
    for (const enabled of [true, false, true]) {
      await toggle.click();
      await popup.locator(`#toggle-subtitles[aria-pressed=${enabled}]`).waitFor();
      assert.equal(await toggle.locator('.action-icon').textContent(), enabled ? '◉' : '○');
      assert.equal(await video.locator('.word').isVisible(), enabled);
      await video.evaluate(() => { window.legacy = true; });
    }
    assert.equal(await video.locator('.caption').count(), 1);
    assert.deepEqual(injectedStyles, ['shared.css']);
    const theme = await video.evaluate(() => ({
      hostPage: getComputedStyle(document.documentElement).getPropertyValue('--subplayer-accent').trim(),
      overlays: Array.from(document.querySelectorAll('[data-subplayer-ui="player"]'), host => {
        const styles = getComputedStyle(host);
        return [styles.getPropertyValue('--subplayer-accent').trim(), styles.getPropertyValue('--accent').trim()];
      })
    }));
    assert.deepEqual(theme, { hostPage: '', overlays: [['#4e87ad', '#4e87ad'], ['#4e87ad', '#4e87ad']] });
  } finally { await browser.close(); }
});

test('Appearance color controls update the preview and persist on both settings surfaces', async () => {
  const browser = await launch();
  try {
    for (const surface of ['popup.html', 'options.html']) {
      const page = await browser.newPage();
      await page.route('http://colors.test/**', async route => {
        const file = new URL(route.request().url()).pathname.slice(1);
        const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
        await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
      });
      await page.addInitScript(() => {
        window.saved = JSON.parse(sessionStorage.getItem('saved') || '{}');
        window.browser = {
          storage: { local: {
            get: async () => window.saved,
            set: async values => { Object.assign(window.saved, structuredClone(values)); sessionStorage.setItem('saved', JSON.stringify(window.saved)); }
          } },
          tabs: { query: async () => [] }
        };
      });
      await page.goto('http://colors.test/' + surface);
      await page.locator('#appearance-wordColor').waitFor();
      assert.equal(await page.getByLabel('Phrase highlight', { exact: true }).count(), 0);
      const colors = { color: '#df2357', outlineColor: '#2f8c31', shadowColor: '#167ce9', backgroundColor: '#ab6912', wordColor: '#aaaa00' };
      for (const [key, color] of Object.entries(colors)) {
        const control = page.locator('#appearance-' + key);
        await control.fill(color);
        await page.waitForFunction(([key, color]) => window.saved.subtitleAppearance?.[key] === color, [key, color]);
        assert.equal(await control.inputValue(), color);
      }
      const preview = page.locator('.preview');
      assert.equal(await preview.evaluate(el => getComputedStyle(el).color), 'rgb(223, 35, 87)');
      assert.equal(await preview.evaluate(el => el.style.webkitTextStrokeColor), 'rgb(47, 140, 49)');
      assert.match(await preview.evaluate(el => el.style.textShadow), /rgb\(22, 124, 233\)/);
      assert.equal(await preview.evaluate(el => el.style.getPropertyValue('--subtitle-background')), 'rgba(171, 105, 18, 0.8)');
      await page.reload();
      await page.locator('#appearance-color').waitFor();
      for (const [key, color] of Object.entries(colors)) assert.equal(await page.locator('#appearance-' + key).inputValue(), color);
      assert.equal(await preview.evaluate(el => getComputedStyle(el).color), 'rgb(223, 35, 87)');
      const status = page.locator(surface === 'options.html' ? '#appearance-status' : '#status');
      const size = page.locator('#appearance-size-value');
      await size.fill('999');
      assert.equal(await status.getAttribute('data-severity'), 'warning');
      assert.equal(await status.getAttribute('data-label'), 'Warning');
      const warning = await status.evaluate(el => ({ color: getComputedStyle(el).color, border: getComputedStyle(el).borderLeftColor, prefix: getComputedStyle(el, '::before').content }));
      assert.match(warning.prefix, /Warning/);
      await page.evaluate(() => {
        window.saveLocal = browser.storage.local.set;
        browser.storage.local.set = async () => { throw new Error('Storage unavailable'); };
      });
      await size.fill('42');
      await status.filter({ hasText: 'Storage unavailable' }).waitFor();
      assert.equal(await status.getAttribute('role'), 'alert');
      assert.equal(await status.getAttribute('data-severity'), 'error');
      assert.equal(await status.getAttribute('data-label'), 'Error');
      const error = await status.evaluate(el => ({ color: getComputedStyle(el).color, border: getComputedStyle(el).borderLeftColor }));
      assert.notEqual(error.color, warning.color);
      assert.notEqual(error.border, warning.border);
      await page.evaluate(() => { browser.storage.local.set = window.saveLocal; });
      await size.fill('44');
      await status.filter({ hasText: 'Appearance saved' }).waitFor();
      await page.locator('#profile-tools summary').click();
      await page.locator('#preset-name').fill('Regular');
      await page.locator('#save-preset').click();
      await page.locator('#profile-mode').selectOption('fullscreen');
      await size.fill('60');
      await page.locator('#preset-name').fill('Large');
      await page.locator('#save-preset').click();
      assert.equal(await page.locator('#preset-list option').count(), 2);
      const download = page.waitForEvent('download');
      await page.locator('#export-appearance').click();
      const data = await fs.readFile(await (await download).path());
      assert.equal(JSON.parse(data).data.subtitleAppearanceFullscreen.size, 60);
      await page.locator('#preset-list').selectOption('Regular');
      await page.locator('#apply-preset').click();
      assert.equal(await size.inputValue(), '44');
      page.once('dialog', dialog => dialog.accept());
      await page.locator('#appearance-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: data });
      await page.waitForFunction(() => window.saved.subtitleAppearanceFullscreen.size === 60);
      await page.locator('#profile-mode').selectOption('regular');
      assert.equal(await size.inputValue(), '44');
      assert.equal(await status.getAttribute('data-severity'), 'info');
      assert.equal(await status.getAttribute('data-label'), '');
      await page.close();
    }
  } finally { await browser.close(); }
});

test('inline HSV picker supports pointer, keyboard and HEX edits and persists site/global colors', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 600 } });
    await page.route('http://editor.test/**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      await route.fulfill({ body: await fs.readFile('extension/' + file), contentType: file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' });
    });
    await page.addInitScript(() => {
      const initial = {
        subtitleAppearance: { color: '#ffffff', secondaryLanguage: 'ru' },
        subtitleAppearanceSites: { 'watch.example.test': { color: '#123456', secondaryLanguage: 'ru' }, 'other.example.test': { color: '#abcdef' } }
      };
      window.windowCreateCalls = 0;
      window.closed = false;
      window.close = () => { window.closed = true; };
      window.browser = {
        windows: { create: async () => { window.windowCreateCalls++; } },
        tabs: { query: async () => [{ id: 7, url: 'https://watch.example.test/video' }] },
        storage: { local: {
          get: async () => JSON.parse(localStorage.getItem('saved') || JSON.stringify(initial)),
          set: async values => { const saved = await browser.storage.local.get(); localStorage.setItem('saved', JSON.stringify({ ...saved, ...values })); }
        } }
      };

    });
    await page.goto('http://editor.test/popup.html');
    assert.equal(await page.locator('#site-appearance').isChecked(), true);
    assert.match(await page.locator('#appearance-site').textContent(), /watch\.example\.test/);
    for (const prefix of ['', 'secondaryAppearance.']) {
      for (const [key, color] of Object.entries({ color: '#df2357', outlineColor: '#2f8c31', shadowColor: '#167ce9', backgroundColor: '#ab6912' })) {
        const control = page.locator('[id="appearance-' + prefix + key + '"]');
        assert.equal(await control.getAttribute('type'), 'text');
        const row = control.locator('xpath=../..');
        const swatch = row.locator('button.color-swatch');
        await swatch.click();
        const palette = row.locator('.color-picker');
        assert.equal(await palette.isVisible(), true);
        assert.equal(await page.locator('.color-picker:visible').count(), 1);
        assert.equal(await page.locator('input[type=color]').count(), 0);
        assert.equal(await page.evaluate(() => window.windowCreateCalls), 0, 'color changes do not open another window');
        const bounds = await palette.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 420 && bounds.width === 270 && bounds.y >= 0 && bounds.y + bounds.height <= 601, `compact picker fits the popup: ${JSON.stringify(bounds)}`);
        assert.equal(await palette.evaluate(el => getComputedStyle(el).position), 'absolute', 'picker overlays subsequent controls');
        const hex = palette.locator('.color-hex');
        await hex.fill('#ff0000');
        const hue = palette.locator('.color-hue');
        await hue.fill('120');
        assert.equal(await hex.inputValue(), '#00ff00');
        await hue.focus();
        await hue.press('ArrowRight');
        assert.notEqual(await hex.inputValue(), '#00ff00', 'hue supports keyboard changes');
        await hue.fill('0');
        const square = palette.locator('.color-square');
        await square.click({ position: { x: 126, y: 71 } });
        assert.equal(await hex.inputValue(), '#804040', 'SV square produces the selected color');
        await square.press('ArrowLeft');
        assert.notEqual(await hex.inputValue(), '#804040', 'SV square supports arrow keys');
        await hex.fill(color.toUpperCase());
        await hex.fill('#oops');
        assert.equal(await hex.getAttribute('aria-invalid'), 'true');
        await swatch.focus();
        assert.equal(await hex.inputValue(), color, 'invalid HEX restores the last valid color on blur');
        assert.equal(await swatch.getAttribute('aria-expanded'), 'true');
        await swatch.press('Escape');
        assert.equal(await palette.isVisible(), false);
        assert.equal(await swatch.evaluate(el => document.activeElement === el), true);
        assert.equal(await control.inputValue(), color);
        await page.waitForFunction(([prefix, key, color]) => {
          const profile = JSON.parse(localStorage.getItem('saved')).subtitleAppearanceSites['watch.example.test'];
          return (prefix ? profile.secondaryAppearance[key] : profile[key]) === color;
        }, [prefix, key, color]);
      }
    }
    let saved = await page.evaluate(() => JSON.parse(localStorage.getItem('saved')));
    assert.equal(saved.subtitleAppearance.color, '#ffffff');
    assert.equal(saved.subtitleAppearanceSites['watch.example.test'].color, '#df2357');
    assert.equal(saved.subtitleAppearanceSites['other.example.test'].color, '#abcdef');
    assert.equal(await page.locator('.preview').evaluate(el => getComputedStyle(el).color), 'rgb(223, 35, 87)');
    await page.reload();
    await page.locator('#appearance-color').waitFor();
    assert.equal(await page.locator('#site-appearance').isChecked(), true);
    assert.equal(await page.locator('#appearance-color').inputValue(), '#df2357');
    await page.locator('#site-appearance').uncheck();
    const globalColor = page.locator('#appearance-color');
    await globalColor.fill('#40a070');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('saved')).subtitleAppearance.color === '#40a070');
    saved = await page.evaluate(() => JSON.parse(localStorage.getItem('saved')));
    assert.equal(Object.hasOwn(saved.subtitleAppearanceSites, 'watch.example.test'), false);
    await page.reload();
    await page.locator('#appearance-color').waitFor();
    assert.equal(await page.locator('#appearance-color').inputValue(), '#40a070');
    assert.equal(await page.evaluate(() => window.windowCreateCalls), 0);

    await page.goto('http://editor.test/options.html');
    const optionsControl = page.locator('#appearance-color');
    await optionsControl.waitFor();
    const optionsRow = optionsControl.locator('xpath=../..');
    const optionsSwatch = optionsRow.locator('button.color-swatch');
    const nextRow = page.locator('#appearance-outlineColor').locator('xpath=../..');
    await optionsSwatch.scrollIntoViewIfNeeded();
    const nextRowTop = await nextRow.evaluate(el => el.offsetTop);
    await optionsSwatch.click();
    const optionsPalette = optionsRow.locator('.color-picker');
    assert.equal(await optionsPalette.isVisible(), true, 'settings uses the same inline picker');
    assert.equal(await optionsPalette.evaluate(el => getComputedStyle(el).position), 'absolute');
    assert.equal(await page.locator('input[type=color]').count(), 0);
    const optionsBounds = await optionsPalette.boundingBox();
    assert.equal(optionsBounds.width, 270, 'settings picker is compact, not an unstyled full-width row');
    assert.equal(await nextRow.evaluate(el => el.offsetTop), nextRowTop, 'opening the palette does not move following settings');
    const optionsSquare = optionsPalette.locator('.color-square');
    assert.equal((await optionsSquare.boundingBox()).height, 142, 'settings renders the saturation/value square');
    assert.match(await optionsSquare.evaluate(el => getComputedStyle(el).backgroundImage), /linear-gradient/);
    assert.match(await optionsPalette.locator('.color-hue').evaluate(el => getComputedStyle(el).backgroundImage), /linear-gradient/);
    assert.equal((await optionsPalette.locator('.color-sample').boundingBox()).width, 32);
    const optionsHex = optionsPalette.locator('.color-hex');
    await optionsHex.fill('#ff0000');
    await optionsPalette.locator('.color-hue').fill('120');
    assert.equal(await optionsControl.inputValue(), '#00ff00');
    await optionsPalette.locator('.color-hue').fill('0');
    await optionsSquare.click({ position: { x: 126, y: 71 } });
    assert.equal(await optionsControl.inputValue(), '#804040');
    await optionsHex.fill('#aabbcc');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('saved')).subtitleAppearance.color === '#aabbcc');
    await optionsHex.press('Escape');
    assert.equal(await optionsPalette.isVisible(), false);
    await page.reload();
    await optionsControl.waitFor();
    assert.equal(await optionsControl.inputValue(), '#aabbcc', 'settings palette edits survive reload');
  } finally { await browser.close(); }
});

test('Appearance palette follows its swatch and dismisses outside the picker on both surfaces', async () => {
  const browser = await launch();
  try {
    for (const surface of ['popup.html', 'options.html']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.route('http://palette.test/**', async route => {
        const file = new URL(route.request().url()).pathname.slice(1);
        const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
        await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
      });
      await page.addInitScript(() => {
        window.browser = {
          storage: { local: { get: async () => ({}), set: async () => {} } },
          tabs: { query: async () => [] }
        };
      });
      await page.goto('http://palette.test/' + surface);
      const control = page.locator('#appearance-color');
      const row = control.locator('xpath=../..');
      const swatch = row.locator('.color-swatch');
      const palette = row.locator('.color-picker');
      await swatch.click();
      for (const width of [1280, 760, 420]) {
        await page.setViewportSize({ width, height: 720 });
        await palette.scrollIntoViewIfNeeded();
        await page.waitForFunction(() => {
          const swatch = document.querySelector('#appearance-color').previousElementSibling;
          const palette = document.getElementById('appearance-color-picker');
          const arrow = getComputedStyle(palette, '::before');
          const arrowCenter = palette.getBoundingClientRect().left + palette.clientLeft + parseFloat(arrow.left) + parseFloat(arrow.width) / 2;
          const box = swatch.getBoundingClientRect();
          return Math.abs(arrowCenter - (box.left + box.width / 2)) <= 1;
        }, null, { timeout: 3000 });
        const bounds = await palette.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, `${surface} palette stays in the viewport at ${width}px`);
      }
      await palette.locator('.color-square').click({ position: { x: 80, y: 50 } });
      assert.equal(await palette.isVisible(), true, 'selecting a color keeps the picker open');
      await palette.locator('.color-hex').fill('#2468ac');
      assert.equal(await control.inputValue(), '#2468ac');
      await row.locator('label').first().click();
      assert.equal(await palette.isVisible(), false, 'clicking the row label dismisses the picker');
      await swatch.click();
      await control.click();
      assert.equal(await palette.isVisible(), false, 'the inline HEX field is outside the picker');
      await swatch.click();
      await page.getByLabel('Subtitle Outline Color', { exact: true }).focus();
      assert.equal(await palette.isVisible(), false, 'moving keyboard focus to another control dismisses the picker');
      await swatch.click();
      await swatch.click();
      assert.equal(await palette.isVisible(), false, 'swatch still toggles the picker');
      await swatch.click();
      await palette.locator('.color-hex').press('Escape');
      assert.equal(await palette.isVisible(), false);
      assert.equal(await swatch.evaluate(el => document.activeElement === el), true);
      await swatch.click();
      await page.locator('.preview').click();
      assert.equal(await palette.isVisible(), false, 'clicking outside the row dismisses the picker');
      await page.close();
    }
  } finally { await browser.close(); }
});

test('stored appearance and storage changes update in-video captions without playback UI', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<main></main>');
    await page.evaluate(() => {
      window.browser = { storage: {
        local: { get: async () => ({ subtitleAppearance: { size: 40, width: 80, alignment: 'top', topOffset: 30, leftOffset: 12, rightOffset: 18 } }) },
        onChanged: { addListener(fn) { window.storageChanged = fn; } }
      }, runtime: { onMessage: { addListener(fn) { window.extensionMessage = fn; } } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    assert.equal(await page.evaluate(() => window.extensionMessage({ action: 'toggle' })), undefined);
    await page.evaluate(() => { const video = document.createElement('video'); video.style.cssText = 'width:640px;height:360px'; document.body.append(video); });
    await page.locator('input[type=file]').setInputFiles({ name: 'fixture.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nAppearance sample\n') });
    const caption = page.locator('.caption');
    await page.getByRole('button', { name: 'Appearance', exact: true }).waitFor();
    assert.equal(await caption.evaluate(el => el.style.fontSize), '40px');
    assert.ok((await caption.boundingBox()).width > 0);
    assert.equal(await caption.evaluate(el => el.style.top), '30px');
    const videoBox = await page.locator('video').boundingBox();
    const captionBox = await caption.boundingBox();
    assert.ok(captionBox.x >= videoBox.x && captionBox.x + captionBox.width <= videoBox.x + videoBox.width, 'caption stays inside video after horizontal insets');
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { size: 40, width: 80, alignment: 'top', topOffset: 30, leftOffset: 12, rightOffset: 50 } } }, 'local'));
    const adjustedCaptionBox = await caption.boundingBox();
    assert.notEqual(adjustedCaptionBox.width, captionBox.width, 'right inset changes caption bounds');
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { size: 40, width: 80, alignment: 'top', topOffset: 30, leftOffset: 500, rightOffset: 500 } } }, 'local'));
    const extremeCaptionBox = await caption.boundingBox();
    assert.ok(extremeCaptionBox.x >= videoBox.x && extremeCaptionBox.x + extremeCaptionBox.width <= videoBox.x + videoBox.width, `extreme insets do not overflow video: ${JSON.stringify({ extremeCaptionBox, videoBox })}`);
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { color: '#ff3388', wordColor: '#cb4567', phraseColor: '#785634', size: 28, bottomOffset: 17, backgroundOpacity: 0.5, blur: true, textAlignment: 'right' } } }, 'local'));
    assert.equal(await caption.evaluate(el => el.style.getPropertyValue('--word-highlight')), '#cb4567');
    assert.equal(await caption.evaluate(el => el.style.getPropertyValue('--phrase-highlight')), '');
    assert.equal(await caption.evaluate(el => getComputedStyle(el).color), 'rgb(255, 51, 136)');
    const hoveredWord = caption.locator('.word').first();
    await hoveredWord.evaluate(el => el.classList.add('selected'));
    assert.equal(await hoveredWord.evaluate(el => getComputedStyle(el).color), 'rgb(255, 51, 136)', 'hovered subtitle words keep the configured subtitle color');
    assert.equal(await caption.evaluate(el => el.style.fontSize), '28px');
    assert.equal(await caption.evaluate(el => el.style.bottom), '17px');
    assert.equal(await caption.evaluate(el => el.style.top), '');
    assert.equal(await caption.evaluate(el => el.style.left), '20%');
    assert.equal(await caption.evaluate(el => el.style.right), '');
    assert.equal(await caption.evaluate(el => getComputedStyle(el).maxWidth), 'none');
    assert.equal(await caption.evaluate(el => getComputedStyle(el).textAlign), 'right');
    assert.equal(await caption.evaluate(el => el.style.getPropertyValue('--subtitle-background')), 'rgba(0, 0, 0, 0.5)');
    assert.equal(await page.locator('.bar').isVisible(), false);
    assert.deepEqual(await page.evaluate(() => window.extensionMessage({ action: 'settings', open: true })), { ok: true });
    assert.equal(await page.locator('.bar').isVisible(), true);
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: {} }, 'local'));
    assert.equal(await caption.evaluate(el => el.style.fontSize), '34px');
  } finally { await browser.close(); }
});

test('per-site appearance checkbox isolates edits and reset from global and other sites', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route('https://*.example.test/**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
    });
    await page.addInitScript(() => {
      window.saved = {
        subtitleAppearance: { size: 34, color: '#ffffff', secondaryLanguage: 'auto', secondaryAppearance: { size: 26 } },
        subtitleAppearanceSites: { 'other.example.test': { size: 48, color: '#ff0000', secondaryLanguage: 'auto', secondaryAppearance: { size: 32 } } }
      };
      window.browser = {
        storage: { local: {
          get: async keys => Object.fromEntries(keys.map(key => [key, structuredClone(window.saved[key])])),
          set: async values => { Object.assign(window.saved, structuredClone(values)); }
        } },
        tabs: { query: async () => [{ id: 1, url: location.href }], sendMessage: async () => ({ ok: true }) }
      };
    });
    await page.goto('https://watch.example.test/popup.html');
    const size = page.getByLabel('Subtitle Size', { exact: true });
    await size.waitFor();
    assert.equal(await size.inputValue(), '34');
    await page.getByLabel('Save appearance for this website').check();
    await page.waitForFunction(() => window.saved.subtitleAppearanceSites['watch.example.test']);
    const secondaryGroup = page.locator('[data-secondary-appearance="true"]');
    const secondarySize = page.getByLabel('Second subtitle size', { exact: true });
    assert.equal(await secondaryGroup.isVisible(), true);
    assert.equal(await secondarySize.inputValue(), '26');
    await secondarySize.fill('30');
    await page.waitForFunction(() => window.saved.subtitleAppearanceSites['watch.example.test']?.secondaryAppearance?.size === 30);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.secondaryAppearance.size), 26);
    await page.getByLabel('Subtitle left offset', { exact: true }).fill('24');
    await page.getByLabel('Subtitle right offset', { exact: true }).fill('36');
    await page.waitForFunction(() => window.saved.subtitleAppearanceSites['watch.example.test']?.leftOffset === 24 && window.saved.subtitleAppearanceSites['watch.example.test']?.rightOffset === 36);
    assert.notEqual(await page.evaluate(() => window.saved.subtitleAppearance.leftOffset), 24);
    assert.notEqual(await page.evaluate(() => window.saved.subtitleAppearance.rightOffset), 36);
    await size.evaluate(el => { el.value = '50'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => window.saved.subtitleAppearanceSites['watch.example.test']?.size === 50);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.size), 34);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearanceSites['other.example.test'].size), 48);
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.waitForFunction(() => window.saved.subtitleAppearanceSites['watch.example.test']?.size === 34);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearanceSites['watch.example.test'].secondaryAppearance.size), 24);
    assert.equal(await secondaryGroup.isVisible(), false, 'reset hides secondary controls when dual subtitles are off');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearanceSites['other.example.test'].size), 48);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearanceSites['other.example.test'].secondaryAppearance.size), 32);
    await page.getByLabel('Save appearance for this website').uncheck();
    await size.evaluate(el => { el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => window.saved.subtitleAppearance.size === 40);
    assert.equal(await page.evaluate(() => Object.hasOwn(window.saved.subtitleAppearanceSites, 'watch.example.test')), false);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearanceSites['other.example.test'].size), 48);
  } finally { await browser.close(); }
});

test('content scripts apply the matching site appearance profile and fall back to global values', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route('https://*.example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<video style="width:640px;height:360px"></video>' }));
    await page.addInitScript(() => {
      window.browser = { storage: {
        local: { get: async () => ({ subtitleAppearance: { size: 30 }, subtitleAppearanceSites: { 'watch.example.test': { size: 46 } } }) },
        onChanged: { addListener(fn) { window.storageChanged = fn; } }
      }, runtime: { onMessage: { addListener() {} } } };
    });
    async function inject(expectedSize) {
      for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
      await page.waitForFunction(size => document.querySelector('video')?.__subplayerState?.caption.style.fontSize === `${size}px`, expectedSize);
    }
    await page.goto('https://watch.example.test/'); await inject(46);
    assert.equal(await page.locator('.caption').evaluate(el => el.style.fontSize), '46px');
    await page.goto('https://other.example.test/'); await inject(30);
    assert.equal(await page.locator('.caption').evaluate(el => el.style.fontSize), '30px');
    await page.evaluate(() => storageChanged({ subtitleAppearanceSites: { newValue: { 'other.example.test': { size: 52 } } } }, 'local'));
    assert.equal(await page.locator('.caption').evaluate(el => el.style.fontSize), '52px');
  } finally { await browser.close(); }
});
