const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}
async function inject(page) {
  await page.evaluate(() => {
    window.browser = { storage: {
      local: { get: async () => ({ subtitleAppearance: { lineHeight: 1.35 } }) },
      onChanged: { addListener(fn) { window.storageChanged = fn; } }
    }, runtime: { onMessage: { addListener(fn) { window.extensionMessage = fn; } } } };
  });
  for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
  await page.locator('input[type=file]').setInputFiles({ name: 'layout.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nOkay, now they are all physically connected. Step one is complete.\n') });
  await page.getByRole('button', { name: 'Okay,', exact: true }).waitFor();
}

test('wrapped backgrounds join and bottom captions clear visible player controls', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.setContent('<style>body{margin:0}.html5-video-player{position:relative;width:640px;height:360px}video{width:100%;height:100%}.ytp-chrome-bottom{position:absolute;bottom:12px;left:0;width:100%;height:64px;background:#555}</style><div class="html5-video-player"><video></video><div class="ytp-chrome-bottom"></div></div>');
    await inject(page);
    const caption = page.locator('.caption');
    const controls = page.locator('.ytp-chrome-bottom');
    const fragments = await page.locator('.caption-line').evaluate(el => Array.from(el.getClientRects(), r => ({ top: r.top, bottom: r.bottom })));
    assert.ok(fragments.length >= 2, 'fixture must wrap');
    for (let i = 1; i < fragments.length; i++) assert.ok(Math.abs(fragments[i].top - fragments[i - 1].bottom) <= 1, 'wrapped backgrounds must meet without gaps or overlap');
    for (const settings of [{ lineHeight: 1 }, { lineHeight: 1.35 }, { size: 48, lineHeight: 1, fontFamily: 'serif', italic: true }, { size: 34, lineHeight: 2, weight: 700 }]) {
      await page.evaluate(value => window.storageChanged({ subtitleAppearance: { newValue: value } }, 'local'), settings);
      const boxes = await page.locator('.caption-line').evaluate(el => Array.from(el.getClientRects(), r => ({ top: r.top, bottom: r.bottom })));
      assert.ok(boxes.length >= 2);
      for (let i = 1; i < boxes.length; i++) assert.ok(Math.abs(boxes[i].top - boxes[i - 1].bottom) <= 1, `line fragments must meet for ${JSON.stringify(settings)}`);
    }
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { lineHeight: 1.35 } } }, 'local'));
    assert.ok((await caption.boundingBox()).y + (await caption.boundingBox()).height <= (await controls.boundingBox()).y, 'captions must clear controls');
    await controls.evaluate(el => { el.style.height = '90px'; });
    await page.waitForFunction(() => {
      const caption = [...document.querySelectorAll('*')].find(el => el.shadowRoot)?.shadowRoot.querySelector('.caption');
      return caption && caption.getBoundingClientRect().bottom <= document.querySelector('.ytp-chrome-bottom').getBoundingClientRect().top;
    });
    const stableBottom = await caption.evaluate(el => el.style.bottom);
    for (const style of ['opacity:0', 'visibility:hidden', 'display:none', 'opacity:0;transform:translateY(30px)', 'opacity:1']) {
      await controls.evaluate((el, style) => { el.style.cssText = style + ';height:90px'; }, style);
      await page.evaluate(() => window.dispatchEvent(new Event('resize')));
      assert.equal(await caption.evaluate(el => el.style.bottom), stableBottom, 'YouTube controls must reserve stable space even while hidden');
    }
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { alignment: 'top', topOffset: 17 } } }, 'local'));
    assert.equal(await caption.evaluate(el => el.style.top), '17px');
    assert.equal(await caption.evaluate(el => el.style.bottom), '');
  } finally { await browser.close(); }
});

test('subtitle text and selection paint stay inside wrapped backgrounds and separate language rows', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 850 } });
    await page.setContent('<section class="screen-player"><video style="width:800px;height:720px"></video><div class="player-subs"><div class="sub-line sub-en">to the head of Great Wall\nknee-deep, this</div><div class="sub-line sub-ru">Нижние субтитры\nи вторая строка</div></div></section>');
    await page.evaluate(() => {
      window.browser = { storage: {
        local: { get: async () => ({ subtitleAppearance: { secondaryLanguage: 'ru' } }) },
        onChanged: { addListener(fn) { window.storageChanged = fn; } }
      }, runtime: { onMessage: { addListener() {} } } };
    });
    for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
    await page.getByRole('button', { name: 'Great', exact: true }).waitFor();
    for (const settings of [
      { size: 48, lineHeight: 1 },
      { size: 48, lineHeight: 1, shadowWidth: 0, secondaryAppearance: { size: 24, lineHeight: 1, shadowWidth: 0 } },
      { size: 34, lineHeight: 1, outlineWidth: 5, shadowWidth: 10, secondaryAppearance: { size: 48, lineHeight: 1, outlineWidth: 5, shadowWidth: 10 } },
      { size: 48, lineHeight: 2, fontFamily: 'serif', italic: true, secondaryAppearance: { size: 24, lineHeight: 2 } }
    ]) {
      await page.evaluate(settings => window.storageChanged({ subtitleAppearance: { newValue: { ...settings, secondaryLanguage: 'ru' } } }, 'local'), settings);
      const rows = await page.locator('.caption-row').evaluateAll(rows => rows.map(row => {
        const line = row.querySelector('.caption-line');
        const fragments = [...line.getClientRects()].map(box => ({ top: box.top, bottom: box.bottom }));
        const words = [...row.querySelectorAll('.word')].map(word => {
          const range = document.createRange(); range.selectNodeContents(word);
          const text = range.getBoundingClientRect();
          return { top: text.top, bottom: text.bottom };
        });
        return { fragments, words };
      }));
      assert.equal(rows.length, 2);
      const captionBox = await page.locator('.caption').boundingBox();
      assert.ok(rows[0].fragments[0].top >= captionBox.y - 0.1 && rows[1].fragments.at(-1).bottom <= captionBox.y + captionBox.height + 0.1, 'caption bounds must contain the first and last backgrounds without clipping');
      for (const [index, row] of rows.entries()) {
        assert.ok(row.fragments.length >= 2, 'fixture must include wrapped lines in each language');
        const value = index ? settings.secondaryAppearance || {} : settings;
        const paintInset = Math.max(3, (value.outlineWidth || 0) + ((value.shadowWidth ?? 1) > 0 ? (value.shadowWidth ?? 1) + 2 : 0));
        for (const word of row.words) {
          const fragment = row.fragments.find(box => word.top >= box.top - 0.1 && word.bottom <= box.bottom + 0.1);
          assert.ok(fragment, 'text must fit in one background fragment');
          assert.ok(word.top - paintInset >= fragment.top - 0.1 && word.bottom + paintInset <= fragment.bottom + 0.1, 'line backgrounds must reserve space for text outline and shadow');
        }
        for (let i = 1; i < row.fragments.length; i++) assert.ok(row.fragments[i].top >= row.fragments[i - 1].bottom - 0.1, 'later lines must not paint over earlier lines');
      }
      assert.ok(rows[1].fragments[0].top >= rows[0].fragments.at(-1).bottom - 0.1, 'secondary background must not cover primary subtitles');
      const word = page.getByRole('button', { name: 'Great', exact: true });
      await word.hover();
      await word.focus();
      await word.evaluate(el => el.classList.add('selected'));
      const highlight = await word.evaluate(el => {
        const frame = getComputedStyle(el, '::before'), box = el.getBoundingClientRect();
        const fragments = [...el.parentElement.getClientRects()];
        return { insets: [frame.top, frame.bottom], top: box.top + parseFloat(frame.top), bottom: box.bottom - parseFloat(frame.bottom), fragments: fragments.map(r => ({ top: r.top, bottom: r.bottom })) };
      });
      assert.deepEqual(highlight.insets, ["1px", "1px"]);
      assert.ok(highlight.fragments.some(box => highlight.top >= box.top - 0.1 && highlight.bottom <= box.bottom + 0.1), 'selected, hovered and focused word frame must stay inside its line background');
    }
  } finally { await browser.close(); }
});

test('native controls reserve bottom space but unrelated player controls do not', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.setContent('<div class="video-js"><video controls style="width:640px;height:360px"></video></div><div class="video-js"><div class="vjs-control-bar" style="position:fixed;bottom:0;height:300px;width:100%"></div></div>');
    await inject(page);
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { bottomOffset: 24 } } }, 'local'));
    const caption = page.locator('.caption');
    assert.ok(await caption.evaluate(el => parseFloat(el.style.bottom)) >= 48, 'native player controls need a safe reserved area');
    await page.locator('video').evaluate(el => { el.controls = false; });
    await page.locator('video').dispatchEvent('resize');
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    assert.equal(await caption.evaluate(el => el.style.bottom), '24px');
  } finally { await browser.close(); }
});

test('captions live in the player and scroll with document and nested content', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 850 } });
    await page.setContent('<style>body{margin:0;height:2200px}.scroller{margin-top:250px;width:900px;height:520px;overflow:auto}.spacer{height:120px}.screen-player{width:800px;height:400px;border:5px solid #222;padding:10px;transform:scale(.9);transform-origin:top left;overflow:hidden}video{display:block;width:760px;height:360px}</style><div class="scroller"><div class="spacer"></div><section class="screen-player"><video></video></section><div style="height:1000px"></div></div>');
    await inject(page);
    assert.equal(await page.evaluate(() => document.querySelector('.screen-player').contains(document.querySelector('video').__subplayerState.host)), true, 'caption DOM belongs to the player');
    const geometry = () => page.evaluate(() => {
      const s = document.querySelector('video').__subplayerState;
      const v = s.video.getBoundingClientRect(), r = s.root.getBoundingClientRect();
      return { videoY: v.y, rootY: r.y, videoX: v.x, rootX: r.x, videoWidth: v.width, rootWidth: r.width, style: s.root.getAttribute('style') };
    });
    const before = await geometry();
    assert.ok(Math.abs(before.videoY - before.rootY) < 1);
    assert.ok(Math.abs(before.videoX - before.rootX) < 1);
    assert.ok(Math.abs(before.videoWidth - before.rootWidth) < 1);
    await page.evaluate(() => window.scrollTo(0, 100));
    await page.waitForFunction(() => window.scrollY === 100);
    const documentScroll = await geometry();
    assert.ok(Math.abs(documentScroll.rootY - before.rootY + 100) < 1);
    assert.equal(documentScroll.style, before.style, 'document scrolling must not rewrite caption coordinates');
    await page.locator('.scroller').evaluate(el => { el.scrollTop = 60; });
    await page.waitForFunction(() => document.querySelector('.scroller').scrollTop === 60);
    const nestedScroll = await geometry();
    assert.ok(Math.abs(nestedScroll.rootY - documentScroll.rootY + 60) < 1);
    assert.equal(nestedScroll.style, before.style, 'nested scrolling must not rewrite caption coordinates');
    await page.getByRole('button', { name: 'Okay,', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1000 && box.y + box.height <= 850, 'transformed/clipped player must not clip the viewport dictionary');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.locator('video').evaluate(el => el.remove());
    await page.locator('.caption').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.screen-player').evaluate(el => el.style.position), '', 'owned parent positioning is restored on cleanup');
  } finally { await browser.close(); }
});

test('caption mounting follows nested player scrolling and fullscreen wrappers', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 850 } });
    await page.setContent('<style>body{margin:0}.video-js{width:800px;height:500px}.scroll{height:450px;overflow:auto}.inner{width:780px;height:800px}video{display:block;width:760px;height:360px;margin-top:60px}</style><div class="video-js"><div class="scroll"><div class="inner"><video></video></div></div></div>');
    await inject(page);
    assert.equal(await page.evaluate(() => document.querySelector('video').__subplayerState.host.parentNode === document.querySelector('.inner')), true);
    const before = await page.locator('.root').boundingBox();
    await page.locator('.scroll').evaluate(el => { el.scrollTop = 40; });
    await page.waitForFunction(() => document.querySelector('.scroll').scrollTop === 40);
    const after = await page.locator('.root').boundingBox();
    assert.ok(Math.abs(after.y - before.y + 40) < 1);
    await page.locator('.scroll').evaluate(el => { el.style.overflow = 'visible'; });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.host.parentNode === document.querySelector('.video-js'));
    await page.locator('.inner').evaluate(el => el.requestFullscreen());
    await page.waitForFunction(() => document.fullscreenElement === document.querySelector('.inner') && document.fullscreenElement.contains(document.querySelector('video').__subplayerState.host));
    assert.equal(await page.evaluate(() => document.fullscreenElement.contains(document.querySelector('video').__subplayerState.host)), true);
    await page.getByRole('button', { name: 'Okay,', exact: true }).click();
    const box = await page.getByRole('dialog', { name: 'Dictionary' }).boundingBox();
    assert.ok(box.y >= 0 && box.x >= 0 && box.x + box.width <= 1000 && box.y + box.height <= 850);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForFunction(() => !document.fullscreenElement && document.querySelector('video').__subplayerState.host.parentNode === document.querySelector('.video-js'));
  } finally { await browser.close(); }
});

test('YouTube hover lookup does not chase fading player controls or repeatedly pause', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.setContent('<style>body{margin:80px 0}.html5-video-player{position:relative;width:800px;height:500px}video{width:100%;height:100%}.ytp-chrome-bottom{position:absolute;bottom:0;width:100%;height:64px}</style><div class="html5-video-player"><video></video><div class="ytp-chrome-bottom"></div></div>');
    await inject(page);
    await page.evaluate(() => {
      window.pauseCalls = 0; window.lookups = 0;
      document.querySelector('video').pause = () => { window.pauseCalls++; document.querySelector('.ytp-chrome-bottom').style.opacity = '0'; };
      window.browser.runtime.sendMessage = async request => {
        if (request.action === 'lookup') window.lookups++;
        return { ok: true, result: { definition: 'A stable definition' } };
      };
    });
    const word = page.getByRole('button', { name: 'Okay,', exact: true });
    await word.hover();
    assert.equal(await page.evaluate(() => window.pauseCalls), 0, 'plain hover must not pause');
    await page.mouse.move(900, 800);
    const before = await word.boundingBox();
    await page.keyboard.down('Shift');
    await word.hover();
    await page.keyboard.up('Shift');
    await page.getByText('A stable definition', { exact: true }).waitFor();
    for (let i = 0; i < 6; i++) {
      await page.locator('.ytp-chrome-bottom').evaluate((el, i) => { el.style.opacity = String(i % 2); }, i);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const after = await word.boundingBox();
      assert.equal(after.y, before.y, 'hovered word must stay at its original position');
    }
    assert.equal(await page.evaluate(() => window.pauseCalls), 1);
    assert.equal(await page.evaluate(() => window.lookups), 1);
  } finally { await browser.close(); }
});

test('growing captions fill a second line below the first and roll up only on line three', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="html5-video-player"><video style="width:700px;height:420px"></video><div class="ytp-caption-window-container"></div></div>');
    for (const path of ['subtitles', 'captions', 'appearance', 'content']) await page.addScriptTag({ path: 'extension/' + path + '.js' });
    await page.evaluate(() => {
      const animate = Element.prototype.animate;
      window.rolls = [];
      Element.prototype.animate = function(frames, options) {
        const animation = animate.call(this, frames, options);
        window.rolls.push(animation);
        return animation;
      };
    });
    const setLines = async lines => {
      await page.locator('.ytp-caption-window-container').evaluate((container, lines) => {
        container.replaceChildren(...lines.map(text => {
          const line = document.createElement('span'), segment = document.createElement('span');
          line.className = 'caption-visual-line';
          segment.className = 'ytp-caption-segment';
          segment.textContent = text;
          line.append(segment);
          return line;
        }));
      }, lines);
      await page.waitForFunction(({ node, text }) => node.firstElementChild?.textContent === text,
        { node: await page.locator('.caption').elementHandle(), text: lines.join('\n') }, { timeout: 3000 });
    };
    const finishRoll = () => page.evaluate(async () => {
      const animations = window.rolls.splice(0);
      await Promise.all(animations.map(animation => animation.finished));
      return animations.length;
    });
    const top = async word => (await page.getByRole('button', { name: word, exact: true }).boundingBox()).y;
    await setLines(['First']);
    const upper = await top('First');
    await setLines(['First', 'Second']);
    assert.equal(await finishRoll(), 0);
    const lower = await top('Second');
    assert.ok(lower > upper);
    assert.equal(await top('First'), upper);
    await setLines(['First', 'Second', 'Third']);
    assert.equal(await finishRoll(), 1);
    assert.equal(await top('Second'), upper);
    assert.equal(await top('Third'), lower);
    await setLines(['Second', 'Third']);
    assert.equal(await top('Second'), upper);
    await setLines(['Third']);
    assert.equal(await finishRoll(), 2);
    assert.equal(await top('Third'), upper);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setLines(['Third', 'Fourth']);
    await setLines(['Fourth', 'Fifth']);
    assert.equal(await finishRoll(), 0);
    assert.equal(await top('Fourth'), upper);
  } finally { await browser.close(); }
});
