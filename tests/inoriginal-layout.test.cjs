const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

test('inoriginal replacement captions share the original bottom edge without reserving its row height', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent('<style>body{margin:0}.screen-player{position:relative;width:800px;height:500px}video{width:100%;height:100%}.player-subs{position:absolute;bottom:80px;width:100%;height:120px}.sub-line{position:absolute;bottom:32px}.site-timeline{position:absolute;bottom:50px;width:100%;height:4px;background:blue}</style><section class="screen-player"><video class="player-video"></video><div class="site-timeline"></div><div class="player-subs"><div class="sub-line sub-en">No, he is a Chihuahua.</div></div></section><section class="screen-player"><div class="player-subs" style="position:fixed;top:100px;height:400px"></div></section>');
    await page.evaluate(() => {
      window.browser = { storage: {
        local: { get: async () => ({}) },
        onChanged: { addListener(fn) { window.storageChanged = fn; } }
      }, runtime: { onMessage: { addListener() {} } } };
    });
    for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
    await page.getByRole('button', { name: 'Chihuahua.', exact: true }).waitFor();
    const caption = page.locator('.caption');
    const lane = page.locator('.player-subs').first();
    assert.deepEqual(await lane.evaluate(el => [getComputedStyle(el).clipPath, getComputedStyle(el).pointerEvents, getComputedStyle(el).opacity]), ['inset(100%)', 'none', '1']);
    const box = await caption.boundingBox();
    const timeline = await page.locator('.site-timeline').boundingBox();
    const nativeBox = await page.locator('.sub-en').first().boundingBox();
    assert.ok(Math.abs(box.y + box.height - nativeBox.y - nativeBox.height) <= 1, 'replacement subtitles must occupy the native bottom edge, not stack above the native row');
    assert.ok(box.y + box.height <= timeline.y, 'native subtitle position already clears the timeline');
    const stable = await caption.evaluate(el => el.style.bottom);
    assert.equal(stable, '112px');
    await lane.evaluate(el => { const row = document.createElement('div'); row.className = 'sub-line sub-ru'; row.textContent = 'Перевод'; el.append(row); });
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { secondaryLanguage: 'ru', bottomOffset: 24 } } }, 'local'));
    await page.getByRole('button', { name: 'Перевод', exact: true }).waitFor();
    const primaryBox = await page.locator('.caption-row').first().boundingBox();
    assert.ok(Math.abs(primaryBox.y + primaryBox.height - nativeBox.y - nativeBox.height) <= 1, 'secondary captions must not displace the primary from its native baseline when there is room');
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { secondaryLanguage: 'off' } } }, 'local'));
    for (const style of ['opacity:0', 'display:none', 'opacity:1']) {
      await lane.evaluate((el, style) => { el.style.cssText = style; }, style);
      await page.evaluate(() => window.dispatchEvent(new Event('resize')));
      assert.equal(await caption.evaluate(el => el.style.bottom), stable, 'source lane hiding must not move captions');
      if (style === 'display:none') {
        await caption.waitFor({ state: 'hidden' });
        assert.equal(await lane.isVisible(), false, 'no source or replacement captions show when the source is hidden');
      } else {
        await caption.waitFor({ state: 'visible' });
        assert.deepEqual(await lane.evaluate(el => [el.style.clipPath, el.style.pointerEvents]), ['inset(100%)', 'none'], 'visible source replacement must retain suppression after site style changes');
      }
    }
    await lane.evaluate(el => { el.style.height = '150px'; });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    assert.equal(await caption.evaluate(el => el.style.bottom), stable, 'a taller source wrapper must not add extra lift');
    await page.locator('.sub-en').first().evaluate(el => { el.style.bottom = '16px'; });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.caption.style.bottom === '96px');
    await page.evaluate(() => {
      document.body.style.height = '1800px'; window.scrollTo(0, 450);
      document.querySelector('.sub-en').textContent = 'Below viewport';
      window.dispatchEvent(new Event('resize'));
    });
    await page.getByRole('button', { name: 'Below', exact: true }).waitFor();
    assert.equal(await caption.evaluate(el => el.style.bottom), '96px', 'source anchoring is relative to the video even above the viewport');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => {
      const player = document.querySelector('.screen-player'); player.style.height = '480px';
      const lane = player.querySelector('.player-subs'); lane.style.cssText = 'top:0;bottom:auto;height:100%;opacity:0';
      lane.querySelector('.sub-en').style.bottom = '100px';
    });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    const beforeNested = await caption.evaluate(el => el.style.bottom);
    await lane.evaluate(el => {
      const nested = document.createElement('div'); nested.className = 'video-js';
      nested.innerHTML = '<div class="player-subs"><div class="sub-line sub-en" style="position:fixed;top:260px;left:0;width:500px;height:20px">Other player</div></div>';
      el.append(nested);
    });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    assert.equal(await caption.evaluate(el => el.style.bottom), beforeNested, 'nested player rows must not inflate the inset');
    const rowBox = await page.locator('.sub-en').first().boundingBox();
    const fullHeightBox = await caption.boundingBox();
    assert.ok(Math.abs(fullHeightBox.y + fullHeightBox.height - rowBox.y - rowBox.height) <= 1, 'full-height wrappers must still anchor to the suppressed row bottom');
    await page.evaluate(() => {
      const track = document.querySelector('.site-timeline');
      track.classList.add('progress-track'); track.style.bottom = '110px';
      const spacer = document.createElement('div'); spacer.style.cssText = 'position:absolute;bottom:150px;width:100%;height:4px';
      document.querySelector('.screen-player').append(spacer);
      window.dispatchEvent(new Event('resize'));
    });
    await page.waitForFunction(() => [...document.querySelectorAll('*')].some(el => el.shadowRoot?.querySelector('.caption')?.style.bottom === '120px'));
    const lowerBox = await caption.boundingBox();
    const lowerTrack = await page.locator('.site-timeline').boundingBox();
    assert.ok(lowerBox.y + lowerBox.height <= lowerTrack.y, 'captions clear the identified track without reserving the entire source lane');
    await page.locator('.site-timeline').evaluate(el => { el.style.bottom = '90px'; });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.caption.style.bottom === '100px');
    await page.locator('.site-timeline').evaluate(el => { el.style.opacity = '0'; });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    assert.equal(await caption.evaluate(el => el.style.bottom), '100px', 'fading the newly positioned progress track must not shift captions');
    await page.evaluate(() => { document.querySelector('.sub-en').innerHTML = '<div>- First turn.</div><div>- Second turn.</div>'; });
    await page.getByRole('button', { name: 'Second', exact: true }).waitFor();
    assert.equal(await page.locator('.caption-row').textContent(), '- First turn.\n- Second turn.');
    const firstWord = await page.getByRole('button', { name: 'First', exact: true }).boundingBox();
    const secondWord = await page.getByRole('button', { name: 'Second', exact: true }).boundingBox();
    assert.ok(secondWord.y >= firstWord.y + firstWord.height, 'dialogue rows do not overlap');
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { alignment: 'top', topOffset: 17 } } }, 'local'));
    assert.equal(await caption.evaluate(el => el.style.top), '17px');
    assert.equal(await caption.evaluate(el => el.style.bottom), '');
  } finally { await browser.close(); }
});


test('inoriginal center controls and source rows do not lift captions into the middle', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
    await page.setContent('<style>body{margin:0}.screen-player{position:relative;width:1100px;height:900px}video{width:100%;height:100%}.player-controls{position:absolute;top:50%;width:100%;height:50%}.player-subs{position:absolute;inset:0}.sub-line{position:absolute;top:50%}.progress-track{position:absolute;bottom:90px;width:100%;height:4px;background:blue}</style><section class="screen-player"><video></video><div class="player-controls"></div><div class="progress-track"></div><div class="player-subs"><div class="sub-line sub-en">Bottom caption</div></div></section>');
    for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
    await page.getByRole('button', { name: 'Bottom', exact: true }).waitFor();
    const caption = page.locator('.caption');
    assert.equal(await caption.evaluate(el => el.style.bottom), '100px');
    await page.locator('.progress-track').evaluate(el => el.remove());
    await page.locator('.screen-player').evaluate(el => { el.style.height = '880px'; });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.caption.style.bottom === '95px');
    const box = await caption.boundingBox();
    assert.ok(box.y > 650, 'unrecognized controls must not push captions to the screen center');
  } finally { await browser.close(); }
});
