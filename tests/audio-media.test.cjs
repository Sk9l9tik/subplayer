const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium, firefox } = require('playwright');

function amplitude(samples, start, end, frequency) {
  let sine = 0, cosine = 0;
  for (let i = start; i < end; i++) {
    const angle = 2 * Math.PI * frequency * i / 48000;
    sine += samples[i] * Math.sin(angle); cosine += samples[i] * Math.cos(angle);
  }
  return 2 * Math.hypot(sine, cosine) / (end - start);
}

for (const playback of ['ffmpeg', 'mpv']) test(playback === 'ffmpeg'
  ? 'real WebM recording preserves the selected range onset and duration'
  : 'Anki mpv playback preserves the complete recorded WebM without losing its first cluster', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'subplayer-audio-'));
  let browser;
  try {
    const mediaPath = join(directory, 'sentences.webm');
    execFileSync(process.env.SUBPLAYER_FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=30:d=6',
      '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*if(lt(t,2),300,if(lt(t,3),600,if(lt(t,4),700,900)))*t)':s=48000:d=6",
      '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', mediaPath]);
    browser = process.env.SUBPLAYER_BROWSER === 'firefox'
      ? await firefox.launch({ headless: true })
      : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    const mediaUrl = 'data:video/webm;base64,' + readFileSync(mediaPath).toString('base64');
    await page.route('https://fixture.test/', route => route.fulfill({ contentType: 'text/html', body: `<video src="${mediaUrl}" style="width:640px;height:360px" preload="auto"></video>` }));
    await page.goto('https://fixture.test/');
    await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
    await page.evaluate(async () => {
      const video = document.querySelector('video');
      await new Promise(resolve => { video.addEventListener('seeked', resolve, { once: true }); video.currentTime = 2.5; });
      window.requests = []; window.recordingChunks = [];
      const Recorder = window.MediaRecorder;
      window.MediaRecorder = class extends Recorder {
        constructor(...args) { super(...args); this.addEventListener('dataavailable', event => window.recordingChunks.push(event.data)); }
      };
      const createObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => { window.previewBlob = blob; return createObjectURL(blob); };
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        window.requests.push(request); return { ok: true, result: {} };
      } } };
    });
    for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'sentences.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nBefore.\n\n2\n00:00:02,000 --> 00:00:04,000\nTarget sentence.\n\n3\n00:00:04,000 --> 00:00:06,000\nAfter.\n') });
    t.diagnostic(JSON.stringify(await page.evaluate(() => ({ currentTime: document.querySelector('video').currentTime, duration: document.querySelector('video').duration }))));
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '2');
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '4');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Target sentence.');
    await panel.getByRole('button', { name: 'Record', exact: true }).click();
    await panel.getByText('Recorded — ready to export', { exact: true }).waitFor({ timeout: 15000 });
    await panel.locator('input[type=checkbox]').uncheck();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.requests.some(request => request.action === 'export'));
    const request = await page.evaluate(() => window.requests.find(request => request.action === 'export'));
    const encoded = Buffer.from(request.videoAudio, 'base64');
    assert.equal(encoded.subarray(0, 4).toString('hex'), '1a45dfa3', 'Anki export requires WebM');
    const preview = await page.evaluate(async () => Array.from(new Uint8Array(await window.previewBlob.arrayBuffer())));
    assert.deepEqual(encoded, Buffer.from(preview), 'preview, download and Anki must use the same WebM bytes');
    const clipPath = join(directory, 'clip.webm'); writeFileSync(clipPath, encoded);
    const decode = path => execFileSync(process.env.SUBPLAYER_FFMPEG || 'ffmpeg', ['-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', '48000', 'pipe:1']);
    const decoded = decode(clipPath);
    if (playback === 'mpv') {
      const original = await page.evaluate(async () => Array.from(new Uint8Array(await new Blob(window.recordingChunks).arrayBuffer())));
      const originalPath = join(directory, 'original.webm'); writeFileSync(originalPath, Buffer.from(original));
      assert.deepEqual(decoded, decode(originalPath), 'keyframe correction must preserve every decoded audio sample');
      const pcmPath = join(directory, 'mpv.wav');
      execFileSync(process.env.SUBPLAYER_MPV || 'mpv', ['--no-config', '--no-video', '--gapless-audio=no', '--ao=pcm', '--ao-pcm-file=' + pcmPath, clipPath]);
      const played = decode(pcmPath), samples = new Float32Array(played.buffer, played.byteOffset, played.byteLength / 4);
      const head = [600, 700].map(frequency => amplitude(samples, 0, 4800, frequency));
      t.diagnostic(JSON.stringify({ player: 'mpv', duration: samples.length / 48000, head }));
      assert.ok(Math.abs(played.length - decoded.length) <= 480, 'mpv must play the complete recording, not skip its first cluster');
      assert.ok(head[0] > .08 && head[0] > head[1] * 2, 'Anki playback must begin with the first half of the recorded sentence');
      return;
    }
    const samples = new Float32Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 4);
    const duration = samples.length / 48000;
    const head = [300, 600, 700, 900].map(frequency => amplitude(samples, 0, 4800, frequency));
    const tail = [300, 600, 700, 900].map(frequency => amplitude(samples, samples.length - 4800, samples.length, frequency));
    t.diagnostic(JSON.stringify({ duration, head, tail, onset: Array.from({ length: 5 }, (_, index) => [300, 600, 700].map(frequency => amplitude(samples, index * 960, (index + 1) * 960, frequency))) }));
    assert.ok(head[1] > .08 && tail[2] > .08, 'target audio must cover both ends, not be replaced with silence');
    assert.ok(head[0] < .01 && tail[3] < .01, 'neighboring sentence tones must not leak into the clip');
    assert.ok(Math.abs(duration - 2) <= .025, `encoded duration ${duration}s must match the 2s sentence within 25ms`);
  } finally {
    if (browser) await browser.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
