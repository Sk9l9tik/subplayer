const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {};
vm.runInNewContext(fs.readFileSync('extension/subtitles.js', 'utf8'), context);
const { parse, activeAt } = context.SubplayerSubtitles;
const plain = value => JSON.parse(JSON.stringify(value));

test('SRT: BOM, CRLF, multiline, sorted timing and formatting', () => {
  const cues = parse('\uFEFF2\r\n00:00:03,000 --> 00:00:04,000\r\nlater\r\n\r\n1\r\n00:00:01,050 --> 00:00:02,500\r\n<b>Hello</b> &amp;\r\nworld\r\n');
  assert.deepEqual(plain(cues), [
    { start: 1.05, end: 2.5, text: 'Hello & world' },
    { start: 3, end: 4, text: 'later' }
  ]);
});

test('VTT: cue identifiers, settings, voice tags and invalid timestamps', () => {
  const cues = parse('WEBVTT\n\nintro\n00:01.100 --> 00:02.200 align:start\n<v Alex>Hello</v> <c.green>there</c>\n\nbad\n00:99.000 --> 00:10.000\nskip\n');
  assert.deepEqual(plain(cues), [{ start: 1.1, end: 2.2, text: 'Hello there' }]);
});

test('active cues: boundaries, gaps, seeks and overlapping durations', () => {
  const cues = parse('00:00:00.000 --> 00:00:10.000\nlong\n\n00:00:01.000 --> 00:00:02.000\nshort\n');
  assert.deepEqual(plain(activeAt(cues, -1)), []);
  assert.deepEqual(plain(activeAt(cues, 1)).map(c => c.text), ['long', 'short']);
  assert.deepEqual(plain(activeAt(cues, 3)).map(c => c.text), ['long']);
  assert.deepEqual(plain(activeAt(cues, 10)), []);
  assert.deepEqual(plain(activeAt(cues, 0)).map(c => c.text), ['long']);
});
