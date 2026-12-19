'use strict';

globalThis.SubplayerTranslation = function() {
  function send(message) {
    try { const api = typeof browser !== 'undefined' ? browser : chrome; return Promise.resolve(api.runtime.sendMessage(message)); }
    catch (error) { return Promise.reject(error); }
  }
  // Renders a partially streamed JSON answer as readable text; null while nothing usable arrived.
  function liveTranslation(content) {
    if (typeof content !== 'string' || !content.trim()) return null;
    const trimmed = content.replace(/^\s*```(?:json)?\s*\n?/, '').replace(/\s*```\s*$/, '').trim();
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.sentenceTranslation === 'string' && parsed.sentenceTranslation.trim()) {
        return { sentenceTranslation: parsed.sentenceTranslation, alignedSentence: typeof parsed.alignedSentence === 'string' ? parsed.alignedSentence : '' };
      }
    } catch { /* JSON is still incomplete */ }
    const match = /"sentenceTranslation"\s*:\s*"((?:[^"\\]|\\.)*)("?)/.exec(trimmed);
    if (match && match[1]) {
      const value = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, ' ');
      if (value.trim()) return { sentenceTranslation: value, alignedSentence: '' };
    }
    return null;
  }
  // Prefers a streaming port when the runtime supports it; falls back to sendMessage (one-shot) otherwise.
  function requestRetranslate(payload, onPartial) {
    const api = typeof browser !== 'undefined' ? browser : chrome;
    if (typeof api.runtime.connect === 'function') {
      return new Promise(resolve => {
        let port, settled = false;
        try { port = api.runtime.connect({ name: 'subplayer-retranslate' }); }
        catch { resolve(send(payload)); return; }
        port.onMessage.addListener(event => {
          if (settled) return;
          if (event && event.ok && event.partial) { if (onPartial) onPartial(event.partial); return; }
          settled = true;
          if (event && event.ok && event.result) resolve({ ok: true, result: event.result });
          else resolve({ ok: false, error: event && event.error || 'Retranslation failed' });
        });
        port.onDisconnect.addListener(() => { if (!settled) { settled = true; resolve({ ok: false, error: 'Retranslation failed' }); } });
        port.postMessage(payload);
      });
    }
    return send(payload);
  }
  return { send, liveTranslation, requestRetranslate };
};
