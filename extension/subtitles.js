(function(root) {
  'use strict';

  function timestamp(value) {
    const match = String(value).trim().match(/^(\d{1,3}):([0-5]?\d):([0-5]?\d)[,.](\d{1,3})$/) || String(value).trim().match(/^([0-5]?\d):([0-5]?\d)[,.](\d{1,3})$/);
    if (!match) return NaN;
    if (match.length === 5) return (+match[1] * 3600) + (+match[2] * 60) + (+match[3]) + (+(match[4] + '00').slice(0, 3) / 1000);
    return (+match[1] * 60) + (+match[2]) + (+(match[3] + '00').slice(0, 3) / 1000);
  }

  function parse(text) {
    const source = String(text || '').slice(0, 2 * 1024 * 1024);
    const lines = source.replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n');
    const cues = [];
    for (let i = 0; i < lines.length; i += 1) {
      let timing = lines[i].trim();
      if (!timing.includes('-->')) {
        if (/^\d+$/.test(timing) && lines[i + 1] && lines[i + 1].includes('-->')) timing = lines[++i].trim();
        else continue;
      }
      const parts = timing.split('-->');
      const start = timestamp(parts[0]);
      const end = timestamp(parts[1].trim().split(/\s+/)[0]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
      const body = [];
      while (i + 1 < lines.length && lines[i + 1].trim()) body.push(lines[++i].trim());
      const value = body.join('\n').replace(/<br\s*\/?>/gi, '\n').replace(/<\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}>/g, '').replace(/<\/?(?:i|b|u|c(?:\.[^ >]+)?|v(?: [^>]*)?)>/gi, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
      if (value && cues.length < 20000) cues.push({ start: start, end: end, text: value.slice(0, 10000) });
    }
    return cues.sort(function(a, b) { return a.start - b.start || a.end - b.end; });
  }

  function parseYoutube(text) {
    const source = String(text || '');
    if (!source.trim() || source.length > 2 * 1024 * 1024) return [];
    if (/^\s*WEBVTT(?:\s|$)/.test(source)) return parse(source).filter(cue => cue.end > cue.start);
    let entries;
    try {
      if (source.trim().startsWith('{')) {
        const data = JSON.parse(source);
        if (!Array.isArray(data.events)) return [];
        entries = data.events.slice(0, 20000).map(function(event) {
          return {
            start: event.tStartMs, duration: event.dDurationMs, scale: 1000, window: event.wWinId,
            text: Array.isArray(event.segs) ? event.segs.map(function(segment) { return typeof segment.utf8 === 'string' ? segment.utf8 : ''; }).join('') : ''
          };
        });
      } else {
        if (!root.DOMParser) return [];
        const document = new root.DOMParser().parseFromString(source, 'text/xml');
        if (document.querySelector('parsererror')) return [];
        entries = Array.from(document.querySelectorAll('text,p')).slice(0, 20000).map(function(node) {
          const legacy = node.localName === 'text';
          return {
            start: node.getAttribute(legacy ? 'start' : 't'), duration: node.getAttribute(legacy ? 'dur' : 'd'),
            scale: legacy ? 1 : 1000, window: node.getAttribute('w') || undefined, text: node.textContent
          };
        });
      }
    } catch (_) { return []; }
    const cues = [], windows = new Map();
    entries.filter(function(entry) {
      return entry.start !== null && entry.start !== undefined && entry.start !== '' && Number.isFinite(Number(entry.start)) && Number(entry.start) >= 0 && String(entry.text || '').trim();
    }).sort(function(a, b) { return Number(a.start) / a.scale - Number(b.start) / b.scale; }).forEach(function(entry) {
      const start = Number(entry.start) / entry.scale;
      const missingDuration = entry.duration === null || entry.duration === undefined || entry.duration === '';
      const duration = missingDuration ? NaN : Number(entry.duration) / entry.scale;
      if (!missingDuration && (!Number.isFinite(duration) || duration <= 0)) return;
      const previous = windows.get(entry.window);
      const cue = { start: start, end: missingDuration ? Infinity : start + duration, text: String(entry.text).trim().slice(0, 10000) };
      if (previous && start > previous.start && previous.end > start) {
        previous.end = start;
        previous.estimated = true; cue.estimated = true;
      }
      windows.set(entry.window, cue);
      cues.push(cue);
    });
    return cues.filter(function(cue) { return Number.isFinite(cue.end) && cue.end > cue.start; });
  }

  const indexes = new WeakMap();
  function activeAt(cues, time) {
    if (!Number.isFinite(time) || !cues.length) return [];
    let low = 0;
    let high = cues.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (cues[mid].start <= time) low = mid + 1;
      else high = mid;
    }
    let prefix = indexes.get(cues);
    if (!prefix) {
      prefix = new Array(cues.length);
      let maxEnd = -Infinity;
      for (let i = 0; i < cues.length; i += 1) { maxEnd = Math.max(maxEnd, cues[i].end); prefix[i] = maxEnd; }
      indexes.set(cues, prefix);
    }
    let left = 0;
    let right = low;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (prefix[mid] > time) right = mid;
      else left = mid + 1;
    }
    const first = left;
    const active = [];
    for (let i = first; i < low; i += 1) if (cues[i].end > time) active.push(cues[i]);
    return active;
  }

  function sentences(cues) {
    const ordered = cues.filter(function(cue) {
      return Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.end > cue.start && String(cue.text || '').trim();
    }).map(function(cue) {
      return { start: cue.start, end: cue.end, text: String(cue.text).replace(/\s+/g, ' ').trim(), estimated: !!cue.estimated };
    }).sort(function(a, b) { return a.start - b.start || a.end - b.end; });
    const unique = [];
    function standalone(text) {
      return /[♪♫]|^\[[^\]]+\]$|^\([^)]*\)$|^(?:h?m{2,}|u+h+|a+h{2,}|м{2,})[.!?…]*$/iu.test(text);
    }
    ordered.forEach(function(cue, index) {
      const previous = ordered[index - 1], tail = unique[unique.length - 1];
      if (standalone(cue.text) || previous && standalone(previous.text)) {
        unique.push({ start: cue.start, end: cue.end, text: cue.text, estimated: cue.estimated });
        return;
      }
      if (previous && previous.text === cue.text && (cue.start < previous.end || previous.estimated && cue.estimated && cue.start === previous.end)) {
        tail.end = Math.max(tail.end, cue.end); tail.estimated = tail.estimated || cue.estimated;
        return;
      }
      if (previous && cue.start - previous.end < 1.5 && previous.text !== cue.text) {
        const before = previous.text.split(' '), after = cue.text.split(' ');
        const lastWord = before[before.length - 1], growingWord = after[before.length - 1];
        const expanding = (cue.start < previous.end || previous.estimated && cue.estimated) &&
          growingWord && growingWord.length > lastWord.length && growingWord.startsWith(lastWord) && /^[\p{L}\p{N}]/u.test(growingWord.slice(lastWord.length)) &&
          before.slice(0, -1).every(function(word, at) { return word === after[at]; }) && tail.text.endsWith(lastWord);
        if (expanding) {
          tail.text = tail.text.slice(0, -lastWord.length) + growingWord;
          before[before.length - 1] = growingWord;
        }
        const normalized = function(word) { return word.replace(/[.!?…。！？]+["'”’)}\]]*$/, ''); };
        const tokens = before.map(normalized), next = after.map(normalized);
        const minimum = expanding || before.length === 1 && after.length > 1 &&
          (cue.start < previous.end || previous.estimated && cue.estimated) ? 1 : 2;
        let shared = Math.min(tokens.length, next.length);
        while (shared >= minimum && !next.slice(0, shared).every(function(word, at) { return word === tokens[tokens.length - shared + at]; })) shared -= 1;
        if (shared >= minimum && (cue.start < previous.end || previous.estimated && cue.estimated ||
          !/[.!?…。！？]["'”’)}\]]*$/.test(previous.text))) {
          const last = before[before.length - 1], updated = after[shared - 1];
          if (updated.length > last.length && updated.startsWith(last)) tail.text = tail.text.slice(0, -last.length) + updated;
          const removed = after.slice(0, shared).join(' ').length;
          const remaining = after.slice(shared).join(' ');
          if (!remaining) { tail.end = Math.max(tail.end, cue.end); tail.estimated = true; return; }
          if (cue.end <= tail.end) { tail.text += ' ' + remaining; tail.estimated = true; return; }
          const transition = Math.max(tail.end, cue.start + (removed + 1) / cue.text.length * (cue.end - cue.start));
          tail.end = transition; tail.estimated = true;
          cue = { start: transition, end: cue.end, text: remaining, estimated: true };
        }
      }
      unique.push({ start: cue.start, end: cue.end, text: cue.text, estimated: cue.estimated });
    });
    const result = [];
    let batch = [], batchEnd = -Infinity;
    function flush() {
      if (!batch.length) return;
      let text = '';
      const pieces = batch.map(function(cue) {
        if (text) text += ' ';
        const from = text.length;
        text += cue.text;
        return { from: from, to: text.length, cue: cue };
      });
      // Paired dots mark a split cue; a lowercase continuation also signals unfinished speech.
      const continuations = new Set();
      for (let i = 1; i < pieces.length; i++) {
        const previous = pieces[i - 1], next = pieces[i];
        const tail = /(?:\.{3,}|…+)$/.exec(previous.cue.text);
        const head = /^(?:\.{3,}|…+)/.exec(next.cue.text);
        if (!tail || (!head && !/^\p{Ll}/u.test(next.cue.text))) continue;
        continuations.add(previous.from + tail.index);
        if (head) continuations.add(next.from);
      }
      let pieceIndex = 0;
      function add(from, to) {
        const selected = text.slice(from, to).trim();
        if (!selected) return;
        while (pieces[pieceIndex].to <= from) pieceIndex += 1;
        const covered = [];
        for (let index = pieceIndex; index < pieces.length && pieces[index].from < to; index += 1) covered.push(pieces[index]);
        const first = covered[0], last = covered[covered.length - 1];
        const start = first.cue.start + Math.max(0, from - first.from) / first.cue.text.length * (first.cue.end - first.cue.start);
        const end = Math.max.apply(null, covered.map(function(piece) {
          const fraction = Math.min(piece.to, to) - piece.from;
          return piece.cue.start + fraction / piece.cue.text.length * (piece.cue.end - piece.cue.start);
        }));
        const sentence = { start: start, end: end, text: selected, estimated: from > first.from || to < last.to || covered.some(function(piece) { return piece.cue.estimated; }) };
        while (result.length && sentence.start < result[result.length - 1].end - .000001 &&
          !standalone(result[result.length - 1].text) && !standalone(sentence.text)) {
          const previous = result.pop();
          sentence.start = Math.min(previous.start, sentence.start);
          sentence.end = Math.max(previous.end, sentence.end);
          sentence.text = previous.text + ' ' + sentence.text;
          sentence.estimated = previous.estimated || sentence.estimated;
        }
        result.push(sentence);
      }
      let from = 0;
      const punctuation = /[.!?…。！？]+["'”’)}\]]*/g;
      let match;
      while ((match = punctuation.exec(text))) {
        if (continuations.has(match.index)) continue;
        const after = match.index + match[0].length;
        if (after < text.length && !/\s/.test(text[after]) && !/[。！？]/.test(match[0])) continue;
        if (match[0][0] === '.') {
          const prefix = text.slice(Math.max(0, match.index - 128), match.index + 1);
          if (/(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e)|\b[A-Z]|\b(?:[A-Za-z]\.)+[A-Za-z])\.$/i.test(prefix) && after < text.length) continue;
        }
        let to = after;
        while (to < text.length && /\s/.test(text[to])) to += 1;
        add(from, to); from = to;
      }
      if (from < text.length) {
        let fragment = from, fragmentStart = pieces.find(function(piece) { return piece.to > from; }).cue.start;
        pieces.forEach(function(piece) {
          if (piece.to <= fragment) return;
          if (piece.from > fragment && piece.cue.end - fragmentStart > 10) {
            add(fragment, piece.from); fragment = piece.from; fragmentStart = piece.cue.start;
          }
        });
        add(fragment, text.length);
      }
      batch = []; batchEnd = -Infinity;
    }
    unique.forEach(function(cue) {
      if (batch.length && (cue.start - batchEnd >= 1.5 || standalone(cue.text) || !cue.estimated && cue.end - batch[0].start > 10)) flush();
      batch.push(cue); batchEnd = Math.max(batchEnd, cue.end);
      if (standalone(cue.text)) flush();
    });
    flush();
    return result.flatMap(function(sentence) {
      if (sentence.text.length <= 240) return [sentence];
      const chunks = [];
      let from = 0;
      while (from < sentence.text.length) {
        let to = Math.min(sentence.text.length, from + 240);
        if (to < sentence.text.length) {
          const space = sentence.text.lastIndexOf(' ', to);
          if (space > from) to = space;
        }
        chunks.push({
          start: sentence.start + from / sentence.text.length * (sentence.end - sentence.start),
          end: sentence.start + to / sentence.text.length * (sentence.end - sentence.start),
          text: sentence.text.slice(from, to), estimated: true
        });
        from = to;
        while (sentence.text[from] === ' ') from += 1;
        if (from < sentence.text.length) chunks[chunks.length - 1].end = sentence.start + from / sentence.text.length * (sentence.end - sentence.start);
      }
      return chunks;
    });
  }

  const terminal = /[.!?…。！？]["'”’)}\]]*$/u;
  function rollCaption(before, after) {
    const left = before.split(' '), right = after.split(' ');
    // A rolling display retains a suffix of the previous window; a new cue need not.
    const word = text => text.replace(/[.!?…。！？]+["'”’)}\]]*$/u, '');
    for (let shared = Math.min(left.length, right.length); shared > 0; shared -= 1) {
      const offset = left.length - shared;
      if (shared === 1 && (left.length !== 1 || terminal.test(before))) break;
      let i = 0;
      while (i < shared && word(left[offset + i]) === word(right[i])) i += 1;
      if (i < shared && !(i === shared - 1 && left.at(-1).length >= 3 &&
          /^[\p{L}\p{N}]/u.test(right[i].slice(left.at(-1).length)) && right[i].startsWith(left.at(-1)))) continue;
      return [...left.slice(0, offset), ...right].join(' ');
    }
    return null;
  }

  root.SubplayerSubtitles = { parse: parse, parseYoutube: parseYoutube, activeAt: activeAt, sentences: sentences, rollCaption: rollCaption, terminal: terminal };
})(typeof globalThis !== 'undefined' ? globalThis : this);
