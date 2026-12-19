'use strict';

globalThis.SubplayerSentenceRange = function(state, word, captionText, wordOffset) {
    const video = state.video, now = video.currentTime || 0;
    const offset = state.imported ? state.offset : 0;
    const maximum = Number.isFinite(video.duration) ? video.duration : Infinity;
    const normalize = text => text.replace(/\s+/g, ' ').trim().toLowerCase();
    const source = normalize(captionText), anchor = normalize(word);
    const sourceOffset = wordOffset >= 0 ? captionText.slice(0, wordOffset).replace(/\s+/g, ' ').trimStart().length : 0;
    const sourceAt = source.indexOf(anchor, sourceOffset);
    function nearestMatch(items, time, delay = 0, window = null) {
      let best = null;
      items.forEach((item, index) => {
        if (window && (item.start + delay >= window.end || item.end + delay <= window.start)) return;
        const text = normalize(item.text);
        for (let at = text.indexOf(anchor); anchor && at >= 0; at = text.indexOf(anchor, at + 1)) {
          if (/[\p{L}\p{N}]['’-]?$/u.test(text.slice(Math.max(0, at - 3), at)) || /^['’-]?[\p{L}\p{N}]/u.test(text.slice(at + anchor.length, at + anchor.length + 3))) continue;
          let before = 0, after = 0;
          while (before < 80 && at > before && sourceAt > before && text[at - before - 1] === source[sourceAt - before - 1]) before++;
          while (after < 80 && at + anchor.length + after < text.length && sourceAt + anchor.length + after < source.length && text[at + anchor.length + after] === source[sourceAt + anchor.length + after]) after++;
          const score = text === source && at === sourceAt ? Infinity : before + after;
          const distance = Math.max(item.start + delay - time, time - item.end - delay, 0);
          if (!best || score > best.score || score === best.score && distance < best.distance) best = { item, index, at, text, score, distance };
        }
      });
      return best;
    }
    let cues = state.imported ? state.cues : state.captionSource.getSelectedCues();
    const captionWindow = { start: Math.max(0, now - 2), end: Math.min(maximum, now + 2) };
    let cueMatch = nearestMatch(SubplayerSubtitles.activeAt(cues, now - offset), now, offset) || nearestMatch(cues, now, offset, captionWindow);
    if (!cueMatch && captionText.trim() && (!cues.length || now < cues.at(-1).end + offset + .5)) {
      cues = [{ start: captionWindow.start - offset, end: captionWindow.end - offset, text: captionText, estimated: true }];
      cueMatch = nearestMatch(cues, now, offset);
    }
    const sentences = SubplayerSubtitles.sentences(cues).map(item => ({
      start: Math.max(0, item.start + offset), end: Math.min(maximum, item.end + offset), text: item.text, estimated: item.estimated
    })).filter(item => item.end > item.start);
    const estimated = cues.some(cue => cue.estimated) || sentences.some(sentence => sentence.estimated);
    const hasCues = sentences.length > 0 && now < sentences.at(-1).end + .5;
    const selectedCue = cueMatch?.item;
    const fraction = cueMatch ? Math.min(.999, (cueMatch.at + anchor.length / 2) / cueMatch.text.length) : .5;
    let wordTime = Math.max(0, Math.min(maximum, selectedCue && hasCues ? selectedCue.start + offset + (selectedCue.end - selectedCue.start) * fraction : now));
    const sentenceMatch = hasCues ? nearestMatch(sentences, wordTime, 0, selectedCue ? { start: selectedCue.start + offset, end: selectedCue.end + offset } : captionWindow) : null;
    const firstSentence = sentenceMatch ? sentenceMatch.index : -1;
    if (sentenceMatch && (wordTime < sentenceMatch.item.start || wordTime > sentenceMatch.item.end)) {
      wordTime = sentenceMatch.item.start + (sentenceMatch.at + anchor.length / 2) / sentenceMatch.text.length * (sentenceMatch.item.end - sentenceMatch.item.start);
    }
    let start = Math.max(0, wordTime - 2.5), end = Math.min(maximum, wordTime + 2.5);
    if (firstSentence >= 0) {
      const sentence = sentences[firstSentence];
      start = Math.max(start, sentence.start); end = Math.min(end, sentence.end);
      if (selectedCue && !sentence.estimated && !/[.!?…。！？]/.test(sentence.text) && sentence.text !== selectedCue.text.trim()) {
        start = Math.max(start, selectedCue.start + offset); end = Math.min(end, selectedCue.end + offset);
      }
    }
    if (!hasCues) { start = Math.max(0, Math.min(start, maximum - .1)); end = Math.min(maximum, Math.max(start + .1, end)); }
    const rangeStart = hasCues ? (Number.isFinite(maximum) && maximum > 0 ? 0 : Math.max(0, sentences[0].start - 15)) : Math.max(0, start - 15);
    const rangeEnd = hasCues ? (Number.isFinite(maximum) && maximum > 0 ? maximum : sentences.at(-1).end + 15) : Math.min(maximum, end + 15);
    const viewWidth = Math.min(rangeEnd - rangeStart, Math.max(rangeEnd - rangeStart > 16 ? 12 : 0, end - start + 4));
    const center = (start + end) / 2;
    let viewStart = Math.max(rangeStart, Math.min(center - viewWidth / 2, rangeEnd - viewWidth));
    let viewEnd = viewStart + viewWidth;
    return { video, now, sentences, estimated, hasCues, selectedCue, firstSentence, rangeStart, rangeEnd, start, end, viewStart, viewEnd };
};
