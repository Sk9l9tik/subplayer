const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium, firefox } = require('playwright');

require('../extension/ui/audio-processing.js');

test('PCM processing preserves inner pauses and does not boost near silence', () => {
  const rate = 1000;
  const left = new Float32Array(2000), right = new Float32Array(2000);
  right.fill(.04, 300, 700); right.fill(.04, 1000, 1600);
  right[0] = .025; // Seek transient, not sustained audio.
  const result = SubplayerAudioProcessing.prepare([left, right], rate);
  assert.equal(result.start, 240);
  assert.equal(result.end, 1680);
  assert.ok(Math.abs(result.gain - 4) < .01);
  assert.equal(result.quiet, false);
  left.fill(.0004); right.fill(0); right.fill(.01, 700, 720);
  assert.deepEqual(SubplayerAudioProcessing.prepare([left, right], rate), { start: 0, end: 2000, gain: 1, quiet: true });
});

function amplitude(samples, start, end, frequency) {
  let sine = 0, cosine = 0;
  for (let i = start; i < end; i++) {
    const angle = 2 * Math.PI * frequency * i / 48000;
    sine += samples[i] * Math.sin(angle); cosine += samples[i] * Math.cos(angle);
  }
  return 2 * Math.hypot(sine, cosine) / (end - start);
}

for (const [playback, title] of Object.entries({
  ffmpeg: 'real WebM export trims edge silence and raises the active audio level',
  mpv: 'Anki mpv playback preserves the complete recorded WebM without losing its first cluster',
  silent: 'custom padding applies to capture and a silent audio track warns without blocking export'
})) test(title, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'subplayer-audio-'));
  let browser;
  try {
    const mediaPath = join(directory, 'sentences.webm');
    execFileSync(process.env.SUBPLAYER_FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=30:d=6',
      '-f', 'lavfi', '-i', playback === 'silent' ? 'anullsrc=r=48000:cl=mono:d=6'
        : "aevalsrc='if(between(t,2.30,3.70),0.035*sin(2*PI*if(lt(t,3),600,700)*t),if(between(t,2,4),0,0.12*sin(2*PI*if(lt(t,2),300,900)*t)))':s=48000:d=6",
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
      window.requests = [];
      const createObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => { window.previewBlob = blob; return createObjectURL(blob); };
      window.browser = { storage: { local: { get: async () => ({ audioBeforeMs: 100, audioAfterMs: 350 }) }, onChanged: { addListener() {} } },
        runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
          window.requests.push(request); return { ok: true, result: {} };
        } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    const targetCue = '2\n00:00:02,000 --> 00:00:04,000\nTarget sentence.\n';
    const cues = playback === 'silent' ? targetCue : '1\n00:00:00,000 --> 00:00:02,000\nBefore.\n\n' + targetCue + '\n3\n00:00:04,000 --> 00:00:06,000\nAfter.\n';
    await page.locator('input[type=file]').setInputFiles({ name: 'sentences.srt', mimeType: 'text/plain', buffer: Buffer.from(cues) });
    t.diagnostic(JSON.stringify(await page.evaluate(() => ({ currentTime: document.querySelector('video').currentTime, duration: document.querySelector('video').duration }))));
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '2');
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '4');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Target sentence.');
    if (playback === 'silent') {
      await panel.getByText('Recording 1.900–4.350 s…', { exact: true }).waitFor();
      await panel.getByText(/Warning: recording is almost silent/).waitFor({ timeout: 15000 });
    } else await panel.getByText('Recorded — ready to export', { exact: true }).waitFor({ timeout: 15000 });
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
    if (playback === 'silent') {
      const samples = new Float32Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 4);
      assert.ok(Math.abs(samples.length / 48000 - 2.45) < .12, 'silent clip keeps its padded duration');
      assert.ok(samples.every(sample => Math.abs(sample) < .001), 'silent export does not amplify noise');
      return;
    }
    if (playback === 'mpv') {
      assert.ok(decoded.length > 48000 * 4, 'export includes at least one second of PCM');
      const pcmPath = join(directory, 'mpv.wav');
      execFileSync(process.env.SUBPLAYER_MPV || 'mpv', ['--no-config', '--no-video', '--gapless-audio=no', '--ao=pcm', '--ao-pcm-file=' + pcmPath, clipPath]);
      const played = decode(pcmPath), samples = new Float32Array(played.buffer, played.byteOffset, played.byteLength / 4);
      const head = [600, 700].map(frequency => amplitude(samples, 7200, 14400, frequency));
      t.diagnostic(JSON.stringify({ player: 'mpv', duration: samples.length / 48000, head }));
      assert.ok(Math.abs(played.length - decoded.length) <= 3840, 'mpv must play the complete recording, not skip its first cluster');
      assert.ok(head[0] > .12 && head[0] > head[1] * 2, 'Anki playback must begin with the normalized first half');
      return;
    }
    const samples = new Float32Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 4);
    const duration = samples.length / 48000;
    const head = [300, 600, 700, 900].map(frequency => amplitude(samples, 7200, 14400, frequency));
    const tail = [300, 600, 700, 900].map(frequency => amplitude(samples, samples.length - 14400, samples.length - 7200, frequency));
    t.diagnostic(JSON.stringify({ duration, head, tail }));
    assert.ok(head[1] > .12 && tail[2] > .12, 'both tones are preserved and normalized from 0.035');
    assert.ok(amplitude(samples, 0, samples.length, 300) < .01 && amplitude(samples, 0, samples.length, 900) < .01, 'neighboring sentence tones must not leak into the clip');
    assert.ok(duration >= 1.4 && duration < 1.8, `expected most of the 0.6s edge silence to be removed, got ${duration}s`);
  } finally {
    if (browser) await browser.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
