const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

test('Alt drag coalesces moves, snaps, flushes the last frame and saves once', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox' ? await firefox.launch()
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent(`<div id="root" style="position:relative;width:800px;height:400px">
      <video style="width:100%;height:100%"></video>
      <div class="caption" style="position:absolute;top:300px;width:100%;height:40px">
        <div class="caption-row"><div class="caption-line" style="width:200px;margin:auto"><button class="word">Drag</button></div></div>
      </div></div>`);
    await page.addScriptTag({ path: 'extension/player/interactions.js' });
    await page.evaluate(() => {
      const video = document.querySelector('video'), caption = document.querySelector('.caption');
      const state = { video, caption, root: document.querySelector('#root') };
      window.counts = { layout: 0, saves: 0, reads: 0, frames: 0 };
      const rect = video.getBoundingClientRect.bind(video);
      video.getBoundingClientRect = () => { counts.reads++; return rect(); };
      const raf = requestAnimationFrame.bind(window);
      window.requestAnimationFrame = fn => { counts.frames++; return raf(fn); };
      SubplayerInteractions({ state, listen: (node, name, fn) => node.addEventListener(name, fn),
        position: () => counts.layout++, savePosition: () => counts.saves++ });
      caption.addEventListener('pointerdown', event => {
        window.moveBy = (dx, dy) => caption.dispatchEvent(new PointerEvent('pointermove', {
          pointerId: event.pointerId, clientX: event.clientX + dx, clientY: event.clientY + dy
        }));
      });
    });
    await page.locator('.word').hover();
    await page.keyboard.down('Alt');
    await page.mouse.down();
    const result = await page.evaluate(async () => {
      const before = counts.frames;
      for (let i = 1; i <= 118; i++) moveBy(3, -i);
      const frames = counts.frames - before;
      await new Promise(requestAnimationFrame);
      return { ...counts, frames, translate: document.querySelector('.caption').style.translate };
    });
    assert.deepEqual(result, { frames: 1, reads: 1, saves: 0, layout: 0, translate: '0px -120px' });
    const end = await page.evaluate(() => {
      moveBy(299, -298);
      window.dispatchEvent(new Event('blur'));
      return { ...counts, translate: document.querySelector('.caption').style.translate };
    });
    assert.equal(end.translate, '300px -300px');
    await page.mouse.up();
    await page.keyboard.up('Alt');
    assert.deepEqual(await page.evaluate(() => [counts.layout, counts.saves, counts.reads]), [1, 1, 1]);
  } finally { await browser.close(); }
});
