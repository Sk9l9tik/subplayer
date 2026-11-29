(function (root) {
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
      const value = body.join(' ').replace(/<\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}>/g, '').replace(/<\/?(?:i|b|u|c(?:\.[^ >]+)?|v(?: [^>]*)?)>/gi, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
      if (value && cues.length < 20000) cues.push({ start: start, end: end, text: value.slice(0, 10000) });
    }
    return cues.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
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

  root.SubplayerSubtitles = { parse: parse, activeAt: activeAt };
})(typeof globalThis !== 'undefined' ? globalThis : this);
