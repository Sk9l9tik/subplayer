'use strict';

globalThis.SubplayerTranscriptStyles = `
  .transcript{position:fixed;display:flex;flex-direction:column;pointer-events:auto;overflow:hidden;background:#19191df7;color:#ededf1;border:1px solid #494950;border-radius:10px;box-shadow:0 6px 24px #0005;font:14px/1.45 system-ui,sans-serif}
  .transcript header,.transcript footer{display:flex;align-items:center;gap:5px;padding:7px 9px;flex-wrap:wrap}
  .transcript header{border-bottom:1px solid #38383f}.transcript strong{flex:1;font-size:15px}
  .transcript .button{padding:4px 7px;font-size:12px;background:transparent;border-color:transparent;color:#c6c6cd}
  .transcript .button:hover{background:#39393f;color:white}.transcript .button[aria-pressed=true]{color:#ffe885;background:#413b23}
  .transcript input{min-width:0;flex:1;background:#101014;border:1px solid #505057;border-radius:6px;font:inherit;padding:5px 8px;color:inherit}
  .transcript-search{display:flex;width:100%;align-items:center;gap:5px}.transcript-list{flex:1;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
  .transcript-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:6px;align-items:start;padding:9px 5px;cursor:pointer;border-left:3px solid transparent}
  .transcript-row:hover{background:#26262c}.transcript-row[aria-current]{background:#303038;border-color:var(--highlight)}
  .transcript-row .timestamp{font-variant-numeric:tabular-nums;min-width:53px;text-align:right;padding:2px 3px;color:#aaaab4}
  .transcript-row[aria-current] .timestamp{color:white}.transcript-row[aria-current] .timestamp:before{content:'▶ ';font-size:9px;color:var(--highlight)}
  .transcript-text{white-space:pre-line;overflow-wrap:anywhere}.transcript-translation{display:block;color:#b5bfcd;font-size:13px;margin-top:3px}
  .transcript-translation:empty{display:none}.transcript .bookmark{font-size:17px;line-height:1;padding:2px 4px}
  .transcript:not(.native) .transcript-token.hit{text-decoration:underline 2px var(--highlight);text-underline-offset:3px}
  .transcript footer{border-top:1px solid #38383f;color:#bbbbc6;font-size:12px}.transcript footer span{flex:1}
`;

globalThis.SubplayerTranscript = function({ session, button, splitWords }) {
  const pageSize = 80;
  const normalize = text => text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim();
  function timestamp(seconds) {
    const pad = n => String(Math.floor(n)).padStart(2, '0');
    return (seconds >= 3600 ? pad(seconds / 3600) + ':' : '') + pad(seconds / 60 % 60) + ':' + pad(seconds % 60);
  }
  // Local storage identifiers, not raw page URLs or subtitle text.
  function id(text) {
    let value = 2166136261;
    for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return (value >>> 0).toString(36);
  }
  const cueKey = cue => Math.round(cue.start * 1000) + ':' + id(cue.text);
  let openTranscript;
  return function createTranscript(state, listen, closeSettings) {
    const { video, portal, tools, remote } = state;
    const panel = document.createElement('aside'); panel.className = 'transcript'; panel.translate = false;
    panel.setAttribute('aria-label', 'Subtitle transcript');
    const header = document.createElement('header'), title = document.createElement('strong'); title.textContent = 'Transcript';
    const searchBar = document.createElement('div'); searchBar.className = 'transcript-search';
    const search = document.createElement('input'); search.type = 'search'; search.placeholder = 'Search subtitles'; search.setAttribute('aria-label', search.placeholder);
    const follow = button('Follow'), saved = button('★'), exact = button('Whole word'), close = button('×');
    saved.title = 'Bookmarks only'; close.title = 'Close transcript';
    for (const control of [saved, close]) control.setAttribute('aria-label', control.title);
    const list = document.createElement('div'); list.className = 'transcript-list';
    const footer = document.createElement('footer'), status = document.createElement('span'); status.setAttribute('role', 'status');
    const previous = button('‹'), next = button('›'); previous.setAttribute('aria-label', 'Previous results'); next.setAttribute('aria-label', 'Next results');
    searchBar.append(search, exact); header.append(title, follow, saved, close, searchBar);
    footer.append(status, previous, next); panel.append(header, list, footer);
    let source, cues = [], results = [], page = 0, active, frame, secondary, delay = 0;
    let storageKey, loading, bookmarks = new Set(), following = true, onlySaved = false, wholeWord = false;
    const translations = new Map();
    const storage = typeof browser !== 'undefined' && browser.storage?.local;
    function scope() {
      const media = video.currentSrc || video.getAttribute('src') || '';
      const url = new URL(location.href);
      const page = /(^|\.)youtube\.com$/.test(url.hostname) ? url.pathname + ':' + url.searchParams.get('v') : location.pathname + location.search;
      const track = state.imported ? [cueKey(cues[0]), cueKey(cues.at(-1)), cues.length] : state.captionSource.getSelectedTrack();
      return 'transcript:' + id(JSON.stringify([location.origin, page, media.startsWith('blob:') ? '' : media.split('?')[0], track]));
    }
    async function loadBookmarks(key) {
      storageKey = key; bookmarks = new Set(); translations.clear();
      const pending = bookmarks;
      if (!storage?.get) return;
      try {
        const data = (await storage.get(key))[key];
        if (state.disposed || bookmarks !== pending || !Array.isArray(data)) return;
        bookmarks = new Set([...data, ...pending]);
        if (panel.isConnected && onlySaved) filter();
        else for (const row of list.children) mark(row.querySelector('.bookmark'), row.cue);
      } catch { status.textContent = 'Cannot load bookmarks'; }
    }
    async function persistBookmarks() {
      const key = storageKey;
      await loading;
      if (key !== storageKey) return;
      try { await storage.set({ [key]: [...bookmarks] }); }
      catch { status.textContent = 'Bookmark not saved'; }
    }
    function mark(control, cue) {
      const on = bookmarks.has(cueKey(cue));
      control.textContent = on ? '★' : '☆'; control.setAttribute('aria-pressed', String(on));
      control.title = on ? 'Remove bookmark' : 'Bookmark line'; control.setAttribute('aria-label', control.title);
    }
    function bookmark(control, cue) {
      const key = cueKey(cue);
      if (bookmarks.has(key)) bookmarks.delete(key); else bookmarks.add(key);
      if (onlySaved) filter(); else mark(control, cue);
      if (storage?.set) persistBookmarks();
    }
    // Only the optional overlay lives in the page. Firefox owns the sidebar's viewport and splitter.
    function layout() {
      if (!panel.isConnected) return 0;
      const rect = video.getBoundingClientRect(), full = document.fullscreenElement;
      const hidden = !state.visible || !rect.width || !rect.height || (full && (full === video || !full.contains(video))) ||
        rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth;
      panel.classList.toggle('hidden', hidden);
      if (hidden) return 0;
      const viewport = document.scrollingElement?.clientWidth || innerWidth;
      const width = Math.min(360, Math.max(282, rect.width * .36), rect.width - 12, viewport - 12);
      const parent = portal.getBoundingClientRect();
      const sx = parent.width / portal.offsetWidth || 1, sy = parent.height / portal.offsetHeight || 1;
      const top = Math.max(0, rect.top) + 5, bottom = Math.min(innerHeight, rect.bottom - 59);
      const left = Math.min(viewport, rect.right) - width - 6;
      panel.style.left = (left - parent.left) / sx + 'px'; panel.style.top = (top - parent.top) / sy + 'px';
      panel.style.width = width / sx + 'px'; panel.style.height = Math.max(0, bottom - top) / sy + 'px';
      panel.style.setProperty('--highlight', session.appearance.wordColor);
      return rect.width - width < 200 ? 0 : width + 12;
    }
    function seek(cue) {
      if (remote) return remote.send(cue);
      video.currentTime = Math.max(0, cue.start + state.offset);
      schedule();
    }
    let resumeTimer;
    function setFollow(value) {
      clearTimeout(resumeTimer); resumeTimer = null;
      following = value; follow.setAttribute('aria-pressed', String(value));
      if (value) recenter();
    }
    function pauseFollow() {
      if (!following && !resumeTimer) return;
      following = false; follow.setAttribute('aria-pressed', 'false');
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => setFollow(true), 3000);
    }
    function rowFor(cue, query) {
      const row = document.createElement('div'); row.className = 'transcript-row'; row.cue = cue;
      const time = button(timestamp(Math.max(0, cue.start + delay))); time.classList.add('timestamp'); time.title = 'Jump to line';
      const text = document.createElement('div'); text.className = 'transcript-text';
      for (const [index, token] of splitWords(cue.text).entries()) {
        if (!index || index % 2 === 0) { text.append(token); continue; }
        const word = document.createElement('span'); word.className = 'transcript-token'; word.textContent = token;
        const normalized = normalize(token);
        if (!remote && query && (wholeWord ? normalized === query : normalized.includes(query))) word.classList.add('hit');
        text.append(word);
      }
      const translation = document.createElement('span'); translation.className = 'transcript-translation'; text.append(translation);
      const star = button(''); star.classList.add('bookmark'); mark(star, cue);
      row.append(time, text, star);
      row.addEventListener('click', event => {
        if (event.target === star) bookmark(star, cue);
        else seek(cue);
      });
      return row;
    }
    function render() {
      const start = page * pageSize, end = Math.min(start + pageSize, results.length);
      const query = normalize(search.value);
      list.replaceChildren(...results.slice(start, end).map(cue => rowFor(cue, query)));
      list.scrollTop = 0;
      previous.hidden = next.hidden = results.length <= pageSize;
      previous.disabled = !page; next.disabled = end === results.length;
      const count = !results.length ? (cues.length ? 'No matches' : 'Waiting for subtitles') :
        (start || end < results.length ? `${start + 1}–${end} / ` : '') + results.length + ' lines';
      status.textContent = count + (source?.partial ? ' · History only' : '');
      paint(true);
    }
    function filter(reset = false) {
      exact.setAttribute('aria-pressed', String(wholeWord)); saved.setAttribute('aria-pressed', String(onlySaved));
      const query = normalize(search.value);
      results = cues.filter(cue => {
        if (onlySaved && !bookmarks.has(cueKey(cue))) return false;
        if (!query) return true;
        const text = normalize(cue.text);
        return text.includes(query) && (!wholeWord || splitWords(text).some((part, i) => i % 2 && part === query));
      });
      if (reset) page = 0;
      const index = following && active ? results.indexOf(active) : -1;
      page = index >= 0 ? Math.floor(index / pageSize) : Math.min(page, Math.max(0, Math.ceil(results.length / pageSize) - 1));
      render();
    }
    function paint(center) {
      for (const row of list.children) {
        const current = row.cue === active;
        if (current) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
        const translation = translations.get(cueKey(row.cue)) || (current && secondary) || '';
        const line = row.querySelector('.transcript-translation');
        if (line.textContent !== translation) line.textContent = translation;
        if (current && following && center) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - row.offsetHeight) / 2;
      }
    }
    function recenter() {
      if (!following || !active) return;
      const index = results.indexOf(active);
      if (index < 0) return;
      const target = Math.floor(index / pageSize);
      if (target !== page) { page = target; render(); } else paint(true);
    }
    let version, trackKey, latestTranslation;
    function snapshot(previousVersion) {
      const current = state.imported ? { source: state.cues } : state.captionSource.transcriptSource();
      if (!source || source.source !== current.source || source.count !== current.count || source.last !== current.last || delay !== state.offset) {
        source = current; delay = state.offset;
        cues = state.imported ? state.cues : state.captionSource.getSelectedCues({ transcript: true });
        const key = scope();
        if (key !== trackKey) latestTranslation = null;
        trackKey = key;
        version = crypto.getRandomValues(new Uint32Array(3)).join('-');
      }
      const currentCue = source.partial && source.source ? cues.find(cue => cue.start === source.source.start && cue.text === source.source.text) :
        SubplayerSubtitles.activeAt(cues, video.currentTime - delay).at(-1);
      return { version, key: trackKey, delay, partial: !!source.partial,
        cues: version !== previousVersion ? cues : undefined, current: currentCue ? cueKey(currentCue) : '',
        secondary: !state.imported && state.secondaryText || '', color: session.appearance.wordColor, translation: latestTranslation };
    }
    function update(data) {
      const last = active, previousSecondary = secondary;
      if (data.cues) {
        if (remote) { source = { partial: data.partial }; delay = data.delay; cues = data.cues; }
        if (data.key !== storageKey) loading = loadBookmarks(data.key);
      }
      if (data.translation) translations.set(data.translation.key, data.translation.text);
      if (remote) panel.style.setProperty('--highlight', data.color);
      if (data.cues || data.current !== (active ? cueKey(active) : '')) {
        active = data.current ? cues.find(cue => cueKey(cue) === data.current) : null;
      }
      secondary = data.secondary;
      if (data.cues) {
        const scroll = list.scrollTop;
        filter();
        if (!following && source.partial) list.scrollTop = scroll;
      } else if (last !== active && following && active && results.includes(active)) recenter();
      else if (last !== active || previousSecondary !== secondary || data.translation) paint(false);
    }
    function sync() {
      if (state.disposed || !state.visible || !panel.isConnected) return;
      update(snapshot(version));
    }
    function control(message) {
      if (!version || message.version !== version || message.offset !== undefined) return false;
      const cue = cues.find(item => item.start === message.start && item.text === message.text);
      if (!cue) return false;
      seek(cue);
      return true;
    }
    function schedule() {
      if (!panel.isConnected || frame) return;
      frame = requestAnimationFrame(() => { frame = null; sync(); });
    }
    function reset() {
      clearTimeout(resumeTimer); resumeTimer = null;
      search.value = ''; onlySaved = wholeWord = false; following = true; page = 0;
      follow.setAttribute('aria-pressed', 'true');
      source = null; cues = results = []; active = null; version = null;
      list.replaceChildren(); previous.hidden = next.hidden = true;
      for (const control of [exact, saved]) control.setAttribute('aria-pressed', 'false');
      status.textContent = 'Waiting for subtitles';
    }
    function toggle(open = !panel.isConnected) {
      if (remote) return remote.close();
      reset();
      if (!open) {
        if (openTranscript === toggle) openTranscript = null;
        panel.remove(); closeSettings(); return;
      }
      if (openTranscript && openTranscript !== toggle) openTranscript(false);
      openTranscript = toggle;
      tools.before(panel); closeSettings(); sync();
      search.focus({ preventScroll: true });
    }
    close.addEventListener('click', () => toggle(false));
    search.addEventListener('input', () => { if (!search.value) wholeWord = false; filter(true); });
    saved.addEventListener('click', () => { onlySaved = !onlySaved; filter(true); });
    exact.addEventListener('click', () => { wholeWord = !wholeWord; filter(true); });
    follow.addEventListener('click', () => setFollow(!following));
    previous.addEventListener('click', () => { pauseFollow(); page--; render(); });
    next.addEventListener('click', () => { pauseFollow(); page++; render(); });
    for (const name of ['wheel', 'touchmove']) list.addEventListener(name, pauseFollow, { passive: true });
    for (const name of ['click', 'pointerdown', 'keydown', 'keyup', 'keypress']) panel.addEventListener(name, event => event.stopPropagation());
    panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); toggle(false); } });
    if (remote) {
      panel.classList.add('native');
      return { panel, reset, update, recenter };
    }
    state.listeners.push(() => { clearTimeout(resumeTimer); if (openTranscript === toggle) openTranscript = null; });
    for (const name of ['timeupdate', 'seeked', 'loadedmetadata']) listen(video, name, schedule);
    listen(window, 'scroll', layout, true);
    function clearSelection() { list.querySelectorAll('.selected').forEach(node => node.classList.remove('selected')); }
    function setTranslation(cue, value) {
      latestTranslation = { key: cueKey(cue), text: value };
      translations.set(latestTranslation.key, value); paint(false);
    }
    return { panel, toggle, layout, schedule, seek, clearSelection, setTranslation, snapshot, control };
  };
};
