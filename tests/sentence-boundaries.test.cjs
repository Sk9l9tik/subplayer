const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

async function withRange(fixture, check) {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(({ now, duration = 12 }) => {
      const video = document.querySelector('video');
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => now, set() {} });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => duration });
      video.pause = () => {}; video.play = () => Promise.resolve();
      window.lookupRequests = [];
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        if (request.action === 'lookup') window.lookupRequests.push(request);
        return { ok: true, result: {} };
      } } };
    }, fixture);
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    const timestamp = seconds => '00:00:' + String(seconds).padStart(2, '0') + ',000';
    const subtitles = fixture.cues.map(([start, end, text], index) => `${index + 1}\n${timestamp(start)} --> ${timestamp(end)}\n${text}\n`).join('\n');
    await page.locator('input[type=file]').setInputFiles({ name: 'boundaries.srt', mimeType: 'text/plain', buffer: Buffer.from(subtitles) });
    if (fixture.offset) await page.getByLabel('Subtitle delay (seconds)').evaluate((input, offset) => {
      input.value = String(offset); input.dispatchEvent(new Event('change', { bubbles: true }));
    }, fixture.offset);
    const words = fixture.word ? page.getByRole('button', { name: fixture.word, exact: true }) : page.locator('.caption .word');
    const selected = words.nth(fixture.occurrence || 0);
    if (fixture.syntheticClick) await selected.evaluate(node => node.click());
    else await selected.click();
    const context = await page.locator('.menu .context').textContent();
    if (fixture.beforeMark !== undefined) {
      assert.equal(await page.locator('.context mark').evaluate(mark => mark.previousSibling.textContent), fixture.beforeMark);
    }
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    assert.equal(context, await panel.locator('[name=sentence]').inputValue(), 'card and Anki show the same sentence');
    assert.equal(await page.evaluate(() => window.lookupRequests[0].sentence), context, 'lookup uses the displayed sentence');
    await check(panel, page);
  } finally { await browser.close(); }
}

async function assertRange(panel, start, end, sentence) {
  assert.ok(Math.abs(Number(await panel.getByLabel('Audio start').inputValue()) - start) < 1e-9, 'audio start matches the subtitle boundary');
  assert.ok(Math.abs(Number(await panel.getByLabel('Audio end').inputValue()) - end) < 1e-9, 'audio end matches the subtitle boundary');
  assert.equal(await panel.locator('[name=sentence]').inputValue(), sentence);
}

test('initial selection uses whole word boundaries around the clicked word within a long sentence', async () => {
  const text = 'First alpha beta gamma target delta epsilon zeta last.';
  const time = at => 10 + at / text.length * 20;
  await withRange({ now: 11, duration: 40, word: 'target', cues: [[10, 30, text]] }, async panel => {
    await assertRange(panel, time(text.indexOf('gamma')), time(text.indexOf(' epsilon')), text);
    await panel.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await panel.getByRole('button', { name: text, exact: true }).click();
    await assertRange(panel, 10, 30, text);
  });
});

test('initial word window clips at the beginning and end of its sentence', async () => {
  const text = 'First alpha beta gamma target delta epsilon zeta last.';
  await withRange({ now: 11, duration: 40, word: 'First', cues: [[10, 30, text]] }, async panel => {
    await assertRange(panel, 10, 10 + text.indexOf(' beta') / text.length * 20, text);
  });
  await withRange({ now: 11, duration: 40, word: 'last', cues: [[10, 30, text]] }, async panel => {
    await assertRange(panel, 10 + text.indexOf('zeta') / text.length * 20, 30, text);
  });
});

test('initial word window selects the clicked repeated occurrence rather than the first or playback time', async () => {
  const text = 'target alpha beta gamma target delta epsilon zeta last.';
  const time = at => 10 + at / text.length * 20;
  await withRange({ now: 11, duration: 40, word: 'target', occurrence: 1, cues: [[10, 30, text]] }, async panel => {
    await assertRange(panel, time(text.indexOf('gamma')), time(text.indexOf(' epsilon')), text);
  });
});

test('initial word window cannot enter adjacent sentences sharing its subtitle cue', async () => {
  const text = 'Before. This sentence contains target and keeps going for a while. After.';
  const sentence = 'This sentence contains target and keeps going for a while.';
  const time = at => at / text.length * 30;
  await withRange({ now: 1, duration: 40, word: 'target', cues: [[0, 30, text]] }, async panel => {
    const start = Number(await panel.getByLabel('Audio start').inputValue());
    const end = Number(await panel.getByLabel('Audio end').inputValue());
    assert.ok(start >= time(text.indexOf('This')) && start < time(text.indexOf('target')));
    assert.ok(end > time(text.indexOf('target') + 'target'.length) && end <= time(text.indexOf('After.')));
    assert.equal(await panel.locator('[name=sentence]').inputValue(), sentence);
  });
});

test('dictionary context joins a split sentence and marks the clicked repetition only', async () => {
  await withRange({ now: 3, word: 'target', beforeMark: 'One target and another ', cues: [
    [0, 2, 'Before. One target and'], [2, 4, 'another target. After.']
  ] }, async panel => {
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'One target and another target.');
  });
});

test('initial word window remains valid when a subtitle extends past the media end', async () => {
  await withRange({ now: 3, duration: 5, word: 'last', cues: [[2, 30, 'Selected sentence with last.']] }, async panel => {
    await assertRange(panel, 2, 5, 'Selected sentence with last.');
  });
});

test('trailing unpunctuated cue remains selectable and expandable with synchronized text', async () => {
  await withRange({ now: 3, cues: [[0, 2, 'Before.'], [2, 4, 'Selected fragment']] }, async panel => {
    await assertRange(panel, 2, 4, 'Selected fragment');
    await panel.getByLabel('Audio start').press('Home');
    await assertRange(panel, 0, 4, 'Before. Selected fragment');
    await panel.getByLabel('Audio start').press('Shift+ArrowRight');
    await assertRange(panel, 2, 4, 'Selected fragment');
  });
});

test('active fragment before a subtitle gap does not select an unrelated future sentence', async () => {
  await withRange({ now: 1, cues: [[0, 2, 'Selected fragment'], [4, 6, 'After.']] }, async panel => {
    await assertRange(panel, 0, 2, 'Selected fragment');
    await panel.getByLabel('Audio end').press('End');
    await assertRange(panel, 0, 6, 'Selected fragment After.');
  });
});

test('overlapping subtitle cues isolate the clicked sentence while preserving the audio window', async () => {
  await withRange({ now: 3, cues: [[0, 4, 'Selected sentence.'], [2, 6, 'Overlapping.']] }, async panel => {
    await assertRange(panel, 0, 4, 'Selected sentence.');
  });
  await withRange({ now: 3, cues: [[0, 6, 'Longer first cue.'], [2, 4, 'Nested second cue.']] }, async panel => {
    await assertRange(panel, 0, 6, 'Longer first cue.');
  });
});

test('an unpunctuated subtitle stream can be selected in short coherent cue-aligned segments', async () => {
  await withRange({ now: 21, duration: 60, cues: Array.from({ length: 20 }, (_, index) => [index * 2, index * 2 + 2, `phrase ${index}`]) }, async panel => {
    const start = Number(await panel.getByLabel('Audio start').inputValue());
    const end = Number(await panel.getByLabel('Audio end').inputValue());
    assert.ok(start >= 20 && start <= 21 && end > 21 && end <= 22 && end - start <= 5, `initial selection ${start}–${end} stays within its current unpunctuated cue`);
    assert.match(await panel.locator('[name=sentence]').inputValue(), /phrase 10/);
    await panel.getByLabel('Audio end').press('End');
    await panel.getByLabel('Audio start').press('ArrowRight');
    assert.ok(Number(await panel.getByLabel('Audio start').inputValue()) > start, 'start boundary can move right');
    await panel.getByLabel('Audio start').press('Home');
    await panel.getByLabel('Audio end').press('ArrowLeft');
    assert.ok(Number(await panel.getByLabel('Audio end').inputValue()) < 40, 'end boundary can move left');
  });
});

test('multiple sentences in one timed cue use estimated syntactic boundaries', async () => {
  await withRange({ now: 1, cues: [[0, 4, 'Selected sentence. Another sentence.'], [4, 6, 'After.']] }, async panel => {
    await assertRange(panel, 0, 2.11111111111111, 'Selected sentence.');
    await panel.getByLabel('Audio end').press('Shift+ArrowRight');
    await assertRange(panel, 0, 4, 'Selected sentence. Another sentence.');
    await panel.getByLabel('Audio end').press('End');
    await assertRange(panel, 0, 6, 'Selected sentence. Another sentence. After.');
  });
});

test('clicked word selects its reconstructed sentence even when rolling cue timing points into the previous sentence', async () => {
  await withRange({ now: 3, duration: 20, word: 'deliberately', cues: [
    [0, 10, 'Cisco router interfaces are disabled by default.'],
    [2, 12, 'disabled by default. We deliberately turn them on.'],
    [12, 14, 'After.']
  ] }, async panel => {
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'We deliberately turn them on.');
    await assertRange(panel, 10, 12, 'We deliberately turn them on.');
  });
});

test('clicking a repeated word in the second active cue keeps that occurrence', async () => {
  await withRange({ now: 3, duration: 20, word: 'target', occurrence: 1, cues: [
    [0, 10, 'First target sentence.'],
    [2, 12, 'Second target sentence.']
  ] }, async panel => {
    await assertRange(panel, 2, 12, 'Second target sentence.');
  });
});

test('rolling caption exports use the reconstructed sentence rather than the raw current window', async () => {
  await withRange({ now: 5, cues: [[0, 2, 'We need to'], [2, 4, 'need to get'], [4, 6, 'to get home.']] }, async panel => {
    await assertRange(panel, 0, 6, 'We need to get home.');
    assert.equal(await panel.locator('.audio-marker').count(), 1);
    assert.equal(await panel.locator('.audio-marker').getAttribute('title'), 'We need to get home.');
  });
});

test('short-media selected range is centered when possible and clamped at the media edge', async () => {
  await withRange({ now: 9, duration: 12, cues: [[0, 2, 'Before.'], [8, 10, 'Selected.'], [10, 12, 'After.']] }, async panel => {
    const view = await panel.evaluate(node => {
      const input = node.querySelector('.audio-range-start'), range = node.querySelector('.audio-range');
      const style = getComputedStyle(range), rail = getComputedStyle(range, '::before');
      const low = Number(input.value), high = Number(node.querySelector('.audio-range-end').value);
      const span = Number(input.max) - Number(input.min);
      return { min: Number(input.min), max: Number(input.max), selectedCenter: (low + high) / 2,
        viewportCenter: (Number(input.min) + Number(input.max)) / 2,
        pinkCenter: (parseFloat(style.getPropertyValue('--start')) + parseFloat(style.getPropertyValue('--end'))) / 2,
        railLeft: parseFloat(rail.left), railRight: parseFloat(rail.right), railWidth: range.clientWidth - parseFloat(rail.left) - parseFloat(rail.right), span };
    });
    assert.equal(view.min, 6);
    assert.equal(view.max, 12);
    assert.equal(view.selectedCenter, 9);
    assert.equal(view.viewportCenter, view.selectedCenter);
    assert.ok(Math.abs(view.pinkCenter - 50) < 1e-6);
    assert.ok(view.span > 0 && view.railWidth > 0);
  });

  await withRange({ now: 11, duration: 12, cues: [[0, 2, 'Before.'], [10, 12, 'Selected.']] }, async panel => {
    assert.equal(await panel.getByLabel('Audio start').getAttribute('min'), '6');
    assert.equal(await panel.getByLabel('Audio start').getAttribute('max'), '12');
    await assertRange(panel, 10, 12, 'Selected.');
  });
});

test('sentence-start ticks align with slider thumb centers and hide starts outside the zoomed view', async () => {
  await withRange({ now: 11, duration: 20, cues: [[0, 10, 'Long opening.'], [10, 12, 'Selected.'], [12, 20, 'After.']] }, async panel => {
    const times = { 'Long opening.': 0, 'Selected.': 10, 'After.': 12 };
    const checkPositions = async () => {
      const positions = await panel.evaluate((node, times) => {
        const input = node.querySelector('.audio-range-start'), rect = input.getBoundingClientRect();
        return Array.from(node.querySelectorAll('.audio-marker'), marker => {
          const tick = marker.getBoundingClientRect(), time = times[marker.title];
          return { title: marker.title, time, min: Number(input.min), max: Number(input.max), actual: tick.left + tick.width / 2,
            expected: rect.left + 10 + (time - Number(input.min)) / (Number(input.max) - Number(input.min)) * (rect.width - 20) };
        });
      }, times);
      assert.ok(positions.length > 0);
      for (const position of positions) {
        assert.ok(position.time >= position.min && position.time <= position.max, `offscreen sentence start: ${JSON.stringify(position)}`);
        assert.ok(Math.abs(position.actual - position.expected) < 1, `misaligned sentence-start tick: ${JSON.stringify(position)}`);
      }
    };
    assert.ok(Number(await panel.getByLabel('Audio start').getAttribute('min')) > 0);
    assert.deepEqual(await panel.locator('.audio-marker').evaluateAll(nodes => nodes.map(node => node.title)), ['Selected.', 'After.']);
    await checkPositions();
    await panel.getByRole('button', { name: 'Zoom out', exact: true }).click();
    assert.equal(await panel.locator('.audio-marker').first().getAttribute('title'), 'Long opening.');
    await checkPositions();
    await panel.getByRole('button', { name: 'After.', exact: true }).click();
    await assertRange(panel, 12, 20, 'After.');
    await panel.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await checkPositions();
  });
});

test('labels for selected and following sentence starts stay distinct near the right edge', async () => {
  await withRange({ now: 11, duration: 20, cues: [[0, 10, 'Opening.'], [10, 12, 'Selected.'], [12, 20, 'Following.']] }, async panel => {
    await panel.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await panel.getByRole('button', { name: 'Zoom in', exact: true }).click();
    const labels = await panel.evaluate(node => {
      const bounds = node.querySelector('.audio-markers').getBoundingClientRect();
      return Array.from(node.querySelectorAll('.audio-marker'), marker => {
        const rect = marker.querySelector('.audio-marker-label').getBoundingClientRect();
        return { title: marker.title, left: rect.left, right: rect.right, top: rect.top, bounds: { left: bounds.left, right: bounds.right } };
      });
    });
    assert.deepEqual(labels.map(label => label.title), ['Selected.', 'Following.']);
    for (const label of labels) {
      assert.ok(label.left >= label.bounds.left - 1 && label.right <= label.bounds.right + 1, `clipped label: ${JSON.stringify(label)}`);
    }
    assert.ok(labels[0].right <= labels[1].left || labels[0].top !== labels[1].top, 'adjacent labels do not overlap');
    await panel.getByRole('button', { name: 'Following.', exact: true }).click();
    await assertRange(panel, 12, 20, 'Following.');
  });
});

test('sound-only selection stays on the selected noise rather than following noises and speech', async () => {
  await withRange({ now: 1, word: 'yelping', cues: [[0, 2, '[yelping]'], [2, 4, '[yelping]'], [4, 6, 'The hero speaks.']] }, async panel => {
    await assertRange(panel, 0, 2, '[yelping]');
  });
});

test('song context is the selected lyric cue, not everything up to an ellipsis', async () => {
  await withRange({ now: 3, word: 'target', cues: [[0, 2, '♪ First line ♪'], [2, 4, '♪ Selected target lyric ♪'], [4, 6, '♪ Last line... ♪']] }, async panel => {
    await assertRange(panel, 2, 4, '♪ Selected target lyric ♪');
  });
});

test('a clicked final word is retained when the next sentence starts with the same word', async () => {
  await withRange({ now: 1, word: 'less', cues: [[0, 2, 'Do it in five steps or less.'], [2, 4, 'Less is more.']] }, async panel => {
    await assertRange(panel, 0, 2, 'Do it in five steps or less.');
  });
});

test('partial-word cumulative snapshots keep the final word in its original sentence', async () => {
  const prefix = 'Today we go from idea to production in five steps or ';
  await withRange({ now: 3, word: 'less', cues: [[0, 6, prefix + 'les'], [1, 6, prefix + 'less. Do you need code?']] }, async panel => {
    assert.equal(await panel.locator('[name=sentence]').inputValue(), prefix + 'less.');
    assert.ok(Number(await panel.getByLabel('Audio start').inputValue()) < 4);
    assert.ok(Number(await panel.getByLabel('Audio end').inputValue()) <= 6);
  });
});

test('a giant punctuation-free cue keeps lookup and export near the selected word, not the whole transcript', async () => {
  const text = Array.from({ length: 140 }, (_, index) => `word${index}`).join(' ');
  for (const index of [2, 70, 137]) {
    const word = `word${index}`;
    await withRange({ now: 3, duration: 40, word, syntheticClick: true, cues: [[0, 30, text]] }, async (panel, page) => {
      const context = await panel.locator('[name=sentence]').inputValue();
      assert.ok(context.length <= 240);
      assert.ok(context.split(' ').includes(word), `selected ${word} stays in context`);
      assert.equal(await page.evaluate(() => window.lookupRequests[0].sentence), context);
    });
  }
});

test('negative subtitle delay does not create a negative recording start', async () => {
  await withRange({ now: .5, offset: -1, cues: [[0, 2, 'Selected sentence.'], [2, 4, 'After.']] }, async panel => {
    await assertRange(panel, 0, 1, 'Selected sentence.');
    assert.equal(await panel.getByLabel('Audio start').getAttribute('min'), '0');
  });
});

test('subtitle cues extending beyond the video are bounded by media duration', async () => {
  await withRange({ now: 3, duration: 5, cues: [[2, 8, 'Selected sentence.']] }, async panel => {
    await assertRange(panel, 2, 5, 'Selected sentence.');
    assert.equal(await panel.getByLabel('Audio end').getAttribute('max'), '5');
  });
});
