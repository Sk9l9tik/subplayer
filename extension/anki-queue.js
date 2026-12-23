'use strict';

// The event page can be unloaded between alarms. Only the pending jobs persist,
// not credentials. Resolve a relative 'last' target before saving an update.
globalThis.SubplayerQueue = (() => {
  const alarm = 'subplayer-anki-retry';
  let writes = Promise.resolve();
  function serial(operation) {
    const result = writes.then(operation);
    writes = result.catch(() => {});
    return result;
  }
  async function load() {
    return (await browser.storage.local.get('subplayerQueue')).subplayerQueue || [];
  }
  async function save(jobs) {
    await browser.storage.local.set({ subplayerQueue: jobs });
    if (!jobs.length) await browser.alarms?.clear(alarm);
    else if (!await browser.alarms?.get(alarm)) browser.alarms?.create(alarm, { periodInMinutes: 1 });
  }
  function submit(message, entry, config) {
    return serial(async () => {
      try { return await SubplayerAnki.exportNote(message, entry, config); }
      catch (error) {
        if (!error.offline) throw error;
        if (message.updateNoteId === 'last') {
          if (!error.updateNoteId) throw error;
          message = { ...message, updateNoteId: error.updateNoteId };
        }
        const jobs = await load();
        const id = crypto.randomUUID();
        const { ankiDeck, ankiModel, ankiFields, ankiCustomFields } = config;
        jobs.push({ id, message, entry, target: { ankiDeck, ankiModel, ankiFields, ankiCustomFields }, created: Date.now() });
        await save(jobs);
        return { queued: true, id, remaining: jobs.length };
      }
    });
  }
  function remove(id) {
    return serial(async () => {
      const jobs = await load();
      const index = jobs.findIndex(job => job.id === id);
      if (index < 0) throw new Error('This export is no longer queued. Check Anki.');
      jobs.splice(index, 1);
      await save(jobs);
      return { remaining: jobs.length };
    });
  }
  function retry(manual = false) {
    return serial(async () => {
      const jobs = await load();
      if (!jobs.length) {
        await browser.alarms?.clear(alarm);
        return { remaining: 0 };
      }
      const { enghelperSettings } = await browser.storage.local.get('enghelperSettings');
      const ankiKey = enghelperSettings?.ankiKey?.trim();
      let warning = '';
      for (const job of [...jobs]) {
        if (job.warning && !manual) continue;
        // If the event page dies during a mutation, require review rather than
        // silently appending the same media a second time on the next alarm.
        job.warning = 'Delivery interrupted. Check Anki before retrying.';
        await save(jobs);
        try {
          await SubplayerAnki.exportNote(job.message, job.entry, { ...job.target, ankiKey });
          jobs.splice(jobs.indexOf(job), 1);
        } catch (error) {
          warning = String(error.message || error).slice(0, 500);
          if (error.offline) {
            delete job.warning;
            await save(jobs);
            break;
          }
          job.warning = warning;
        }
        await save(jobs);
      }
      return { remaining: jobs.length, warning };
    });
  }
  function resume() { return retry().catch(error => console.warn('Anki queue:', error.message)); }
  browser.runtime.onStartup?.addListener(resume);
  browser.runtime.onInstalled.addListener(({ reason }) => { if (reason === 'update') return resume(); });
  browser.alarms?.onAlarm.addListener(event => { if (event.name === alarm) return resume(); });
  return { submit, retry, remove, undo: (token, config) => serial(() => SubplayerAnki.undo(token, config)) };
})();
