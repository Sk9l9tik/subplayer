const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {};
vm.runInNewContext(fs.readFileSync('extension/subtitles.js', 'utf8'), context);
const { parse, parseYoutube, activeAt, sentences } = context.SubplayerSubtitles;
const plain = value => JSON.parse(JSON.stringify(value));

test('SRT: BOM, CRLF, multiline, sorted timing and formatting', () => {
  const cues = parse('\uFEFF2\r\n00:00:03,000 --> 00:00:04,000\r\nlater\r\n\r\n1\r\n00:00:01,050 --> 00:00:02,500\r\n<b>Hello</b> &amp;\r\nworld\r\n');
  assert.deepEqual(plain(cues), [
    { start: 1.05, end: 2.5, text: 'Hello &\nworld' },
    { start: 3, end: 4, text: 'later' }
  ]);
});

test('VTT: cue identifiers, settings, voice tags and invalid timestamps', () => {
  const cues = parse('WEBVTT\n\nintro\n00:01.100 --> 00:02.200 align:start\n<v Alex>Hello</v> <c.green>there</c>\n\nbad\n00:99.000 --> 00:10.000\nskip\n');
  assert.deepEqual(plain(cues), [{ start: 1.1, end: 2.2, text: 'Hello there' }]);
});

test('YouTube JSON3 joins segments and exposes unplayed future cues', () => {
  const cues = parseYoutube(JSON.stringify({ events: [
    { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: 'Next sentence.' }] },
    { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hello ' }, { utf8: 'world.' }] }
  ] }));
  assert.deepEqual(plain(cues), [
    { start: 1, end: 3, text: 'Hello world.' }, { start: 3, end: 5, text: 'Next sentence.' }
  ]);
});

test('YouTube rolling window durations do not swallow future sentence boundaries', () => {
  const cues = parseYoutube(JSON.stringify({ events: [
    { tStartMs: 0, dDurationMs: 10000, wWinId: 1, segs: [{ utf8: 'Hello' }] },
    { tStartMs: 1000, wWinId: 1, segs: [{ utf8: '\n' }] },
    { tStartMs: 2000, dDurationMs: 10000, wWinId: 1, aAppend: 1, segs: [{ utf8: ' world.' }] },
    { tStartMs: 4000, dDurationMs: 2000, wWinId: 1, segs: [{ utf8: 'Next sentence.' }] }
  ] }));
  assert.deepEqual(plain(cues), [
    { start: 0, end: 2, text: 'Hello', estimated: true }, { start: 2, end: 4, text: 'world.', estimated: true }, { start: 4, end: 6, text: 'Next sentence.', estimated: true }
  ]);
  assert.deepEqual(plain(sentences(cues)).map(cue => cue.text), ['Hello world.', 'Next sentence.']);
  const cumulative = parseYoutube(JSON.stringify({ events: [
    { tStartMs: 0, dDurationMs: 10000, segs: [{ utf8: 'We need' }] },
    { tStartMs: 2000, dDurationMs: 10000, segs: [{ utf8: 'We need help.' }] },
    { tStartMs: 4000, dDurationMs: 2000, segs: [{ utf8: 'Next sentence.' }] }
  ] }));
  assert.deepEqual(plain(sentences(cumulative)).map(cue => cue.text), ['We need help.', 'Next sentence.']);
});

test('YouTube missing durations infer the next text event in the same window', () => {
  assert.deepEqual(plain(parseYoutube(JSON.stringify({ events: [
    { tStartMs: 0, wWinId: 1, segs: [{ utf8: 'First' }] },
    { tStartMs: 500, dDurationMs: 5000, wWinId: 2, segs: [{ utf8: 'Other window.' }] },
    { tStartMs: 2000, dDurationMs: 1000, wWinId: 1, segs: [{ utf8: 'sentence.' }] },
    { tStartMs: 9000, wWinId: 1, segs: [{ utf8: 'No end' }] }
  ] }))), [
    { start: 0, end: 2, text: 'First', estimated: true }, { start: .5, end: 5.5, text: 'Other window.' }, { start: 2, end: 3, text: 'sentence.', estimated: true }
  ]);
});

test('YouTube parser rejects malformed, empty and oversized responses and invalid timings', () => {
  for (const text of ['', '{', '{}', '{"events":null}', 'x'.repeat(2 * 1024 * 1024 + 1)]) assert.deepEqual(plain(parseYoutube(text)), []);
  assert.deepEqual(plain(parseYoutube(JSON.stringify({ events: [
    { dDurationMs: 1000, segs: [{ utf8: 'Missing start' }] },
    { tStartMs: -100, dDurationMs: 1000, segs: [{ utf8: 'Negative' }] },
    { tStartMs: 'invalid', dDurationMs: 1000, segs: [{ utf8: 'Invalid' }] },
    { tStartMs: 1000, dDurationMs: 0, segs: [{ utf8: 'Zero duration' }] },
    { tStartMs: 2000, dDurationMs: -100, segs: [{ utf8: 'Negative duration' }] },
    { tStartMs: 3000, dDurationMs: 1000, segs: [] },
    { tStartMs: 4000, dDurationMs: 1000, segs: [{ utf8: 'Valid.' }] }
  ] }))), [{ start: 4, end: 5, text: 'Valid.' }]);
});

test('active cues: boundaries, gaps, seeks and overlapping durations', () => {
  const cues = parse('00:00:00.000 --> 00:00:10.000\nlong\n\n00:00:01.000 --> 00:00:02.000\nshort\n');
  assert.deepEqual(plain(activeAt(cues, -1)), []);
  assert.deepEqual(plain(activeAt(cues, 1)).map(c => c.text), ['long', 'short']);
  assert.deepEqual(plain(activeAt(cues, 3)).map(c => c.text), ['long']);
  assert.deepEqual(plain(activeAt(cues, 10)), []);
  assert.deepEqual(plain(activeAt(cues, 0)).map(c => c.text), ['long']);
});

test('sentences join continuation cues and retain exact cue boundaries', () => {
  const cues = [{ start: 2, end: 4, text: 'world.' }, { start: 0, end: 2, text: 'Hello' }, { start: 4, end: 6, text: 'Next!' }];
  assert.deepEqual(plain(sentences(cues)), [
    { start: 0, end: 4, text: 'Hello world.', estimated: false },
    { start: 4, end: 6, text: 'Next!', estimated: false }
  ]);
  assert.equal(cues[0].text, 'world.');
});

test('multiple sentences per cue have contiguous, explicitly estimated timing', () => {
  assert.deepEqual(plain(sentences([{ start: 2, end: 11, text: 'One. Two.' }])), [
    { start: 2, end: 7, text: 'One.', estimated: true },
    { start: 7, end: 11, text: 'Two.', estimated: true }
  ]);
});

test('sentence segmentation preserves titles, initials, acronyms and decimals', () => {
  const text = 'Dr. A. Smith paid 3.14 dollars in the U.S. Army. Then he left.';
  const result = sentences([{ start: 0, end: 12, text }]);
  assert.deepEqual(plain(result).map(item => item.text), [
    'Dr. A. Smith paid 3.14 dollars in the U.S. Army.', 'Then he left.'
  ]);
  assert.equal(result[0].end, result[1].start);
  const across = sentences([{ start: 0, end: 2, text: 'Mr.' }, { start: 2, end: 4, text: 'Jones is here.' }]);
  assert.equal(across.length, 1);
});

test('sentence closing quotes, ellipsis and non-Latin terminal punctuation are recognized', () => {
  const result = sentences([{ start: 0, end: 12, text: '“Really?” Yes! Wait… Good. 你好。再见！' }]);
  assert.deepEqual(plain(result).map(item => item.text), ['“Really?”', 'Yes!', 'Wait…', 'Good.', '你好。', '再见！']);
  assert.equal(result[0].start, 0);
  assert.equal(result.at(-1).end, 12);
});

test('subtitle gaps and trailing fragments remain separate selectable ranges', () => {
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'Fragment' }, { start: 4, end: 6, text: 'After.' }, { start: 6, end: 8, text: 'Trailing' }
  ])), [
    { start: 0, end: 2, text: 'Fragment', estimated: false },
    { start: 4, end: 6, text: 'After.', estimated: false },
    { start: 6, end: 8, text: 'Trailing', estimated: false }
  ]);
});

test('unpunctuated streams have bounded cue-aligned fallback groups', () => {
  const result = sentences(Array.from({ length: 20 }, (_, index) => ({ start: index * 2, end: index * 2 + 2, text: `phrase ${index}` })));
  assert.equal(result.length, 4);
  for (let index = 0; index < result.length; index++) {
    assert.equal(result[index].start, index * 10);
    assert.equal(result[index].end, index * 10 + 10);
    assert.equal(result[index].estimated, false);
  }
});

test('overlapping cues preserve the complete audio context without duplicating identical text', () => {
  const cues = [{ start: 0, end: 6, text: 'Long first.' }, { start: 2, end: 4, text: 'Second.' }];
  assert.deepEqual(plain(sentences(cues)), [{ start: 0, end: 6, text: 'Long first. Second.', estimated: false }]);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 6, text: 'One. Two.' }, { start: 2, end: 4, text: 'Nested.' }
  ])), [{ start: 0, end: 6, text: 'One. Two. Nested.', estimated: true }]);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 3, text: 'Same.' }, { start: 2, end: 5, text: 'Same.' }, { start: 5, end: 7, text: 'Again.' }
  ])), [
    { start: 0, end: 5, text: 'Same.', estimated: false }, { start: 5, end: 7, text: 'Again.', estimated: false }
  ]);
});

test('rolling captions remove shared words and keep the first observed sentence start', () => {
  for (const estimated of [false, true]) {
    const result = plain(sentences([
      { start: 0, end: 2, text: 'We need to', estimated },
      { start: estimated ? 2 : 1, end: 4, text: 'need to get', estimated },
      { start: estimated ? 4 : 3, end: 6, text: 'to get home.', estimated }
    ]));
    assert.deepEqual(result, [{ start: 0, end: 6, text: 'We need to get home.', estimated: true }]);
  }
});

test('cumulative caption updates retain punctuation and sentence boundaries', () => {
  assert.equal(sentences([
    { start: 0, end: 1, text: 'We', estimated: true },
    { start: 1, end: 2, text: 'We need', estimated: true },
    { start: 2, end: 3, text: 'We need help.', estimated: true }
  ])[0].text, 'We need help.');
  const result = plain(sentences([
    { start: 0, end: 2, text: 'Hello world', estimated: true },
    { start: 2, end: 4, text: 'Hello world. Next sentence.', estimated: true }
  ]));
  assert.deepEqual(result.map(item => item.text), ['Hello world.', 'Next sentence.']);
  assert.equal(result[0].start, 0);
  assert.equal(result[0].end, result[1].start);
  assert.equal(result[1].end, 4);
});

test('rolling windows with repeated sentence beginnings only append new words', () => {
  const cues = [
    'That\'s just how they do stuff. They have like four different',
    'They have like four different privilege modes and it\'s all so stupid.',
    'They have like four different privilege modes and it\'s all so stupid. So, once we enter a new mode.'
  ].map((text, index) => ({ start: index * 2, end: index * 2 + 2, text, estimated: true }));
  assert.deepEqual(plain(sentences(cues)).map(item => item.text), [
    'That\'s just how they do stuff.', 'They have like four different privilege modes and it\'s all so stupid.',
    'So, once we enter a new mode.'
  ]);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'Hello world', estimated: true },
    { start: 2, end: 4, text: 'Hello world again', estimated: true },
    { start: 4, end: 6, text: 'Hello world again. Next sentence.', estimated: true }
  ])).map(item => item.text), ['Hello world again.', 'Next sentence.']);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'We need', estimated: true },
    { start: 0, end: 2, text: 'We need help.', estimated: true },
    { start: 2, end: 4, text: 'We need help.', estimated: true }
  ])).map(item => item.text), ['We need help.']);
});

test('long cumulative caption chains keep their full prefix beyond the recent timing window', () => {
  const windows = [
    'They have like four different',
    'They have like four different privilege modes',
    'They have like four different privilege modes and',
    'They have like four different privilege modes and it is',
    'They have like four different privilege modes and it is all so stupid.'
  ];
  for (const estimated of [false, true]) {
    const cues = windows.map((text, index) => ({ start: index * 2, end: index * 2 + 2 + (estimated ? 0 : 1), text, estimated }));
    assert.deepEqual(plain(sentences(cues)), [{ start: 0, end: cues.at(-1).end, text: windows.at(-1), estimated: true }]);
    assert.deepEqual(cues.map(cue => cue.text), windows, 'source caption snapshots must not be changed');
  }
});

test('rolling multi-sentence snapshots with equal or nested ends append each phrase once', () => {
  const windows = [
    "So, to set up the router, we're just going to enable. Okay, why did this",
    "to set up the router, we're just going to enable. Okay, why did this arrow turn into a [__] hashtag?",
    "to set up the router, we're just going to enable. Okay, why did this arrow turn into a [__] hashtag? Well, this little [__] carrot",
    "to set up the router, we're just going to enable. Okay, why did this arrow turn into a [__] hashtag? Well, this little [__] carrot to enable."
  ];
  for (const estimated of [false, true]) {
    for (const ends of [[686.191, 686.191, 686.191, 686.191], [686.191, 686, 685.5, 685]]) {
      const cues = windows.map((text, index) => ({ start: 678 + index * 1.5, end: ends[index], text, estimated }));
      const result = plain(sentences(cues));
      assert.deepEqual(result.map(item => item.text), [
        "So, to set up the router, we're just going to enable.",
        'Okay, why did this arrow turn into a [__] hashtag?',
        'Well, this little [__] carrot to enable.'
      ]);
      assert.equal(result[0].start, 678);
      assert.equal(result.at(-1).end, 686.191);
      result.forEach((sentence, index) => {
        assert.ok(sentence.end > sentence.start);
        if (index) assert.equal(sentence.start, result[index - 1].end);
      });
      assert.deepEqual(cues.map(cue => cue.text), windows, 'source snapshots are unchanged');
    }
  }
});

test('deduplication preserves deliberate repetitions, separate speech and unrelated overlaps', () => {
  assert.equal(sentences([{ start: 0, end: 2, text: 'Very very good.' }])[0].text, 'Very very good.');
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'Thank you.' }, { start: 2, end: 4, text: 'Thank you.' }
  ])).map(item => item.text), ['Thank you.', 'Thank you.']);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'Thank you.' }, { start: 2, end: 4, text: 'Thank you. Goodbye.' }
  ])).map(item => item.text), ['Thank you.', 'Thank you.', 'Goodbye.']);
  assert.equal(sentences([
    { start: 0, end: 2, text: 'No', estimated: true }, { start: 2, end: 4, text: 'No!', estimated: true }
  ])[0].text, 'No No!');
  assert.equal(sentences([
    { start: 0, end: 2, text: 'We are' }, { start: 2, end: 4, text: 'are ready.' }
  ])[0].text, 'We are are ready.');
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'We are ready.' }, { start: 5, end: 7, text: 'We are ready.' }
  ])).map(item => item.text), ['We are ready.', 'We are ready.']);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'We are ready to begin.' }, { start: 2, end: 4, text: 'We are ready to begin.' }
  ])).map(item => item.text), ['We are ready to begin.', 'We are ready to begin.']);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'We need help.', estimated: true },
    { start: 2, end: 4, text: 'We need support.', estimated: true }
  ])).map(item => item.text), ['We need help.', 'We need support.']);
  assert.deepEqual(plain(sentences([
    { start: 0, end: 2, text: 'We need help.', estimated: true },
    { start: 5, end: 7, text: 'Please listen.', estimated: true },
    { start: 7, end: 9, text: 'We need support.', estimated: true }
  ])).map(item => item.text), ['We need help.', 'Please listen.', 'We need support.']);
});

test('partial-word rolling snapshots do not repeat the cumulative prefix', () => {
  const windows = [
    "Today, I'm going to show you how to go from idea to production in five",
    "Today, I'm going to show you how to go from idea to production in five steps or les",
    "Today, I'm going to show you how to go from idea to production in five steps or less. Do you nee",
    "Today, I'm going to show you how to go from idea to production in five steps or less. Do you need to know code?"
  ];
  const cues = windows.map((text, index) => ({ start: index, end: index + 1, text, estimated: true }));
  for (let count = 1; count <= cues.length; count++) {
    assert.equal(sentences(cues.slice(0, count)).map(item => item.text).join(' '), windows[count - 1]);
  }
  assert.deepEqual(cues.map(cue => cue.text), windows);
  assert.equal(sentences([
    { start: 0, end: 1, text: 'Toda', estimated: true },
    { start: 1, end: 2, text: 'Today', estimated: true }
  ])[0].text, 'Today');
});

test('sound-only cues never absorb subsequent noises or speech', () => {
  const cues = [
    { start: 0, end: 2, text: '[yelping]', estimated: true },
    { start: 2, end: 4, text: '[yelping]', estimated: true },
    { start: 4, end: 6, text: 'Then the hero speaks.', estimated: true }
  ];
  assert.deepEqual(plain(sentences(cues)), cues);
  const overlapping = [
    { start: 0, end: 2, text: 'Mmmm', estimated: true },
    { start: 1.9, end: 4, text: 'Mmmm', estimated: true },
    { start: 3.9, end: 6, text: 'Then the hero speaks.', estimated: true }
  ];
  assert.deepEqual(plain(sentences(overlapping)), overlapping);
});

test('lyric cues stay bounded even without sentence punctuation', () => {
  const cues = ['♪ First lyric ♪', '♪ Second lyric ♪', '♪ First lyric ♪'].map((text, index) => ({ start: index * 2, end: index * 2 + 2, text }));
  assert.deepEqual(plain(sentences(cues)).map(item => item.text), cues.map(cue => cue.text));
  const unmarked = Array.from({ length: 20 }, (_, index) => ({ start: index * 2, end: index * 2 + 2, text: index === 19 ? 'last line...' : `line ${index}` }));
  const result = sentences(unmarked);
  assert.equal(result.length, 4);
  assert.ok(result.every(item => item.end - item.start <= 10));
});

test('giant single cues and estimated overlapping streams have bounded text even before eventual punctuation', () => {
  const text = Array.from({ length: 180 }, (_, index) => `word${index}`).join(' ');
  for (const suffix of ['', '.']) {
    for (const cues of [
      [{ start: 0, end: 90, text: text + suffix }],
      Array.from({ length: 9 }, (_, index) => ({ start: index, end: 90, text: text.slice(0, Math.floor(text.length * (index + 1) / 9)), estimated: true }))
    ]) {
      const result = sentences(cues);
      assert.ok(result.length > 1);
      assert.ok(result.every(item => item.text.length <= 240));
      assert.ok(result.every(item => item.end > item.start));
      assert.equal(result.map(item => item.text).join(' '), cues.at(-1).text);
      for (let index = 1; index < result.length; index++) assert.equal(result[index].start, result[index - 1].end);
    }
  }
});

test('sentence timing is relative to the source cue clock and ignores empty or invalid cues', () => {
  assert.deepEqual(plain(sentences([
    { start: -1, end: 1, text: 'Offset.' }, { start: 1, end: 1, text: 'Zero duration' },
    { start: 2, end: 3, text: '  ' }, { start: NaN, end: 3, text: 'Invalid' }
  ])), [{ start: -1, end: 1, text: 'Offset.', estimated: false }]);
  assert.deepEqual(plain(sentences([])), []);
});

test('ellipsis continues adjacent cues without crossing pauses or new sentences', () => {
  const split = (first, second, start = 1) => plain(sentences([
    { start: 0, end: 1, text: first }, { start, end: 4, text: second }
  ]));
  for (const [a, b] of [['I was...', 'going home.'], ['Она…', '… не знала.'], ['Then...', '...I left.']]) {
    assert.deepEqual(split(a, b), [{ start: 0, end: 4, text: a + ' ' + b, estimated: false }]);
  }
  assert.equal(split('Wait…', 'Stop!').length, 2);
  assert.equal(split('Wait...', 'please.', 3).length, 2);
});
