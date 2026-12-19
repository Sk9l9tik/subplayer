'use strict';

globalThis.SubplayerVocabulary = function(send) {
  function prefetch(state, text) {
    clearTimeout(state.prefetchTimer);
    state.prefetchTimer = setTimeout(() => {
      if (state.disposed || !state.visible || !state.captionText || state.dialog || document.hidden) return;
      const rect = state.video.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return;
      // Only warm the local index. Never send speculative translations or model requests.
      const words = [...new Set(text.match(/[a-zA-Z]+(?:['’-][a-zA-Z]+)*/g))].filter(word => word.length <= 64).slice(0, 16);
      const sentence = text.replace(/[ \t]*\r?\n\s*/g, (gap, index) =>
        /[.!?…]$/.test(text.slice(0, index)) || /^[-–—]/.test(text.slice(index + gap.length)) ? '\n' : ' ');
      if (words.length) send({ action: 'prefetch', words, sentence }).catch(() => {});
    }, 220);
  }
  function recordLatency(state) {
    const start = state.pendingClick?.started;
    if (start == null) return;
    state.pendingClick.started = null;
    const end = performance.now();
    state.lastCardLatencyMs = end - start;
    performance.clearMeasures('subplayer:click-to-card');
    performance.measure('subplayer:click-to-card', { start, end });
  }
  return { prefetch, recordLatency };
};
