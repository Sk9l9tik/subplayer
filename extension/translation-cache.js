'use strict';

// Keep a bounded snapshot across Firefox event-page unloads. Never persist the
// request, page URL or provider credentials as part of a cache key.
globalThis.SubplayerTranslationCache = (() => {
  const entries = new Map(), storage = browser.storage.local;
  const alarm = 'subplayer-translation-expiry';
  let ttl, revision = 0, writes = Promise.resolve();
  const lifetime = value => (Number.isInteger(value) && value >= 0 && value <= 43200 ? value : 5) * 60000;
  function prune() {
    const now = Date.now();
    for (const [key, item] of entries) {
      if (!item?.response?.ok || !(item.time <= now && now - item.time < ttl)) entries.delete(key);
    }
  }
  function save() {
    if (!storage.set) return;
    writes = writes.then(async () => {
      const snapshot = [...entries];
      if (snapshot.length) {
        const when = Math.min(...snapshot.map(([, value]) => value.time)) + ttl;
        browser.alarms?.create(alarm, { when });
        await storage.set({ translationCache: snapshot });
      } else {
        await browser.alarms?.clear(alarm);
        await storage.remove('translationCache');
      }
    }).catch(() => {}); // Cache failures must not prevent a lookup.
    return writes;
  }
  const ready = storage.get(['translationCacheMinutes', 'translationCache']).then(saved => {
    ttl ??= lifetime(saved.translationCacheMinutes);
    if (revision) return;
    if (!Array.isArray(saved.translationCache)) return;
    for (const pair of saved.translationCache.slice(-32)) {
      if (Array.isArray(pair) && typeof pair[0] === 'string') entries.set(pair[0], pair[1]);
    }
    prune();
    if (entries.size !== saved.translationCache.length) return save();
    if (entries.size) browser.alarms?.create(alarm, { when: Math.min(...[...entries.values()].map(v => v.time)) + ttl });
  }).catch(() => {});
  browser.alarms?.onAlarm.addListener(event => {
    if (event.name === alarm) return ready.then(() => { prune(); return save(); });
  });
  function invalidate(changes) {
    revision++;
    if (changes.translationCacheMinutes) ttl = lifetime(changes.translationCacheMinutes.newValue);
    entries.clear();
    return save();
  }
  async function lookup(message, fetchResult) {
    const start = revision;
    await ready;
    if (!ttl || start !== revision) return fetchResult();
    const request = JSON.stringify([message.action, message.word, message.sentence, message.surface]);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(request));
    const key = new Uint8Array(digest).join('-');
    prune();
    if (entries.has(key)) return entries.get(key).response;
    const response = await fetchResult();
    if (revision === start && response.ok && !response.result?.warning && JSON.stringify(response).length < 16000) {
      entries.set(key, { time: Date.now(), response });
      if (entries.size > 32) entries.delete(entries.keys().next().value);
      await save();
    }
    return response;
  }
  return { lookup, invalidate };
})();
