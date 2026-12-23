(function(root) {
  'use strict';

  const MAX_TEXT = 8192;
  const MAX_NODES = 80;
  const PLAYERS = '.html5-video-player,.screen-player,.video-js,.jwplayer,.plyr,.shaka-video-container,.dplayer';
  const ADAPTERS = [
    '.video-js .vjs-text-track-display',
    '.jwplayer .jw-captions',
    '.plyr .plyr__captions',
    '.shaka-video-container .shaka-text-container',
    '.dplayer .dplayer-subtitle'
  ];
  const SITE_ADAPTERS = [
    '#pjsdiv_subtitle',
    '[id$="_subtitle"]',
    '[id$="-subtitle"]',
    '.pjs-subtitle',
    '.pjs_subtitle'
  ];

  function attach(video, onText) {
    let enabled = false;
    let disposed = false;
    let binding = null;
    let lastText = null;
    let secondaryLanguage = 'off';
    let ccOwned = null, pendingCcOff = null;
    let selectedTrack = null;
    let secondaryTrack = null;
    let preferredTrack = '';
    let manualTrack = null;
    let siteTrackDetected = false;
    let trackChangeListener = null;
    const trackKeys = new WeakMap();
    let domSecondary = '';
    let forceSuppression = false;
    const domCues = [];
    let domCue = null, domPublished = [], domObserved = '', domChangedAt = -Infinity, lastDomTime = null, domSource = '';
    let youtubeIdentity = '', youtubeLanguage = '', youtubeUrl = '', youtubeEntryTime = -1, youtubeMetadataAt = -Infinity;
    let youtubeCues = [], youtubeTranscript = [], youtubeRequest = null, youtubePending = null, youtubeGeneration = 0;
    const youtubeTried = new Set();

    function clearYoutubeCues() {
      youtubeGeneration += 1;
      if (youtubeRequest) youtubeRequest.abort();
      youtubeRequest = null; youtubePending = null;
      youtubeUrl = ''; youtubeCues = []; youtubeTranscript = [];
    }
    function resetYoutube(identity = '') {
      clearYoutubeCues();
      youtubeIdentity = identity; youtubeLanguage = ''; youtubeEntryTime = -1; youtubeMetadataAt = -Infinity;
      youtubeTried.clear();
    }
    function currentYoutubeIdentity() {
      if (!binding || !binding.player || !binding.player.matches('.html5-video-player') ||
        !/(^|\.)youtube\.com$/.test(root.location.hostname)) return '';
      const url = new URL(root.location.href);
      const id = url.searchParams.get('v') || (/^\/(?:embed|shorts)\/([^/]+)/.exec(url.pathname) || [])[1];
      return id ? id + '\n' + (video.currentSrc || video.getAttribute('src') || '') : '';
    }
    function menuLanguage() {
      for (const label of binding.player.querySelectorAll('.ytp-menuitem-label')) {
        if (!/^(?:Субтитры|Subtitles(?:\/CC)?|Captions)$/i.test(label.textContent.trim())) continue;
        const value = label.closest('.ytp-menuitem')?.querySelector('.ytp-menuitem-content')?.textContent.trim();
        if (!value) continue;
        const target = value.split(/→|->/).pop().trim();
        if (/^(?:Английский|English)(?:\s|$)/i.test(target)) return 'en';
        if (/^(?:Русский|Russian)(?:\s|$)/i.test(target)) return 'ru';
        return '';
      }
      return youtubeIdentity === currentYoutubeIdentity() ? youtubeLanguage : '';
    }
    function timedLanguage(url) {
      return (url.searchParams.get('tlang') || url.searchParams.get('lang') || '').split(/[-_]/)[0].toLowerCase();
    }
    function timedUrl(value, id) {
      if (typeof value !== 'string' || value.length > 16384) return null;
      try {
        const url = new URL(value, root.location.origin);
        return url.origin === root.location.origin && url.pathname === '/api/timedtext' &&
          !url.username && !url.password && !url.searchParams.has('sq') && url.searchParams.get('v') === id ? url : null;
      } catch (_) { return null; }
    }
    function metadataUrl(id, language) {
      // Firefox content scripts see the page's player API through its unwrapped object.
      const player = binding.player.wrappedJSObject || binding.player;
      let response;
      try { response = player.getPlayerResponse?.(); } catch (_) { }
      for (const current of [() => response, () => (root.wrappedJSObject || root).ytInitialPlayerResponse]) {
        try {
          const data = current();
          if (data?.videoDetails?.videoId !== id) continue;
          const info = data.captions?.playerCaptionsTracklistRenderer;
          const tracks = info?.captionTracks;
          if (!Array.isArray(tracks)) continue;
          const audio = info.audioTracks?.[info.defaultAudioTrackIndex || 0];
          const index = audio?.defaultCaptionTrackIndex;
          const order = Number.isInteger(index) && index >= 0 && index < tracks.length ? [index] : [];
          for (let i = 0; i < Math.min(tracks.length, 100); i += 1) if (i !== index) order.push(i);
          for (const i of order) {
            const url = timedUrl(tracks[i]?.baseUrl, id);
            if (url && (!language || timedLanguage(url) === language) && !youtubeTried.has(url.href)) return url.href;
          }
        } catch (_) { }
      }
      return '';
    }
    function syncYoutube(entries) {
      const identity = currentYoutubeIdentity();
      if (identity !== youtubeIdentity) {
        resetYoutube(identity); clearDomCues(domObserved);
      }
      if (!identity || !enabled || disposed) return;
      const language = menuLanguage();
      if (language !== youtubeLanguage) {
        youtubeLanguage = language;
        if (youtubeUrl && language !== timedLanguage(new URL(youtubeUrl))) clearYoutubeCues();
        youtubeTried.clear(); youtubeEntryTime = -1; youtubeMetadataAt = -Infinity;
        clearDomCues(domObserved);
        entries = null;
      }
      const id = identity.split('\n')[0];
      entries = entries || (root.performance ? root.performance.getEntriesByType('resource') : []);
      let latest = null;
      entries.slice(-300).forEach(function(entry) {
        if (entry.startTime < youtubeEntryTime) return;
        const url = timedUrl(entry.name, id);
        if (!url || youtubeLanguage && timedLanguage(url) !== youtubeLanguage) return;
        if (!latest || entry.startTime >= latest.time) latest = { url: url.href, time: entry.startTime };
      });
      let url = '';
      if (latest) {
        youtubeEntryTime = latest.time;
        if (latest.url !== youtubeUrl) url = latest.url;
      } else if (!youtubeUrl && Date.now() - youtubeMetadataAt >= 500) {
        youtubeMetadataAt = Date.now();
        url = metadataUrl(id, language);
      }
      if (!url || youtubeTried.has(url) || youtubeTried.size >= 40) return;
      youtubeTried.add(url);
      if (youtubeUrl) clearDomCues(domObserved);
      clearYoutubeCues();
      youtubeUrl = url;
      const generation = youtubeGeneration;
      const controller = new root.AbortController();
      youtubeRequest = controller;
      const timeout = root.setTimeout(function() { controller.abort(); }, 10000);
      youtubePending = root.fetch(youtubeUrl, { credentials: 'same-origin', signal: controller.signal }).then(async function(response) {
        const limit = 2 * 1024 * 1024;
        if (!response.ok || Number(response.headers.get('content-length')) > limit) { controller.abort(); return ''; }
        if (!response.body) return response.text();
        const reader = response.body.getReader(), decoder = new root.TextDecoder();
        let size = 0, text = '';
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) return text + decoder.decode();
            size += chunk.value.byteLength;
            if (size > limit) { controller.abort(); await reader.cancel(); return ''; }
            text += decoder.decode(chunk.value, { stream: true });
          }
        } finally { reader.releaseLock(); }
      }).then(function(text) {
        if (generation !== youtubeGeneration || !enabled || disposed || identity !== currentYoutubeIdentity()) return;
        if (text.length <= 2 * 1024 * 1024) youtubeCues = root.SubplayerSubtitles.parseYoutube(text);
        if (youtubeCues.length) {
          youtubeTranscript = root.SubplayerSubtitles.sentences(youtubeCues);
          refreshText();
        }
      }).catch(function() { }).finally(function() {
        root.clearTimeout(timeout);
        if (youtubeRequest === controller) { youtubeRequest = null; youtubePending = null; }
      });
    }

    function clearDomCues(observed = '') {
      domCues.length = 0; domCue = null; domPublished = []; domObserved = observed; domChangedAt = -Infinity; lastDomTime = null;
      domSource = video.currentSrc || video.getAttribute('src') || '';
    }
    function domRows(end) {
      if (!domCue || !Number.isFinite(end) || end <= domCue.start) return [];
      return root.SubplayerSubtitles.sentences([{ ...domCue, end: end, estimated: true }]);
    }
    function hasDomCue(cue) {
      return domCues.some(previous => previous.text === cue.text &&
        Math.min(previous.end, cue.end) > Math.max(previous.start, cue.start));
    }
    function finishDomCue(end) {
      for (const cue of domRows(end)) if (!hasDomCue(cue)) domCues.push(cue);
      if (domCues.length > 5000) domCues.splice(0, domCues.length - 5000);
      domCue = null; domPublished = [];
    }
    function observeDom(text) {
      const source = video.currentSrc || video.getAttribute('src') || '';
      if (source !== domSource) clearDomCues(domObserved);
      const now = video.currentTime;
      if (!Number.isFinite(now) || now < 0 || video.seeking) return;
      if (lastDomTime !== null && (now < lastDomTime || now - lastDomTime > 2)) {
        finishDomCue(lastDomTime); lastDomTime = null;
      }
      text = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
      if (text !== domObserved) {
        const api = root.SubplayerSubtitles;
        let rolled = domCue && text && api.rollCaption(domCue.text, text);
        if (!rolled && domCue && text && now - domChangedAt < .55 && !api.terminal.test(domCue.text) &&
            !domObserved.includes(' ') && !text.includes(' ')) rolled = domCue.text + ' ' + text;
        domObserved = text; domChangedAt = now;
        if (rolled && rolled.length <= MAX_TEXT) domCue.text = rolled;
        else {
          finishDomCue(now);
          if (text) domCue = { start: lastDomTime === null ? Math.max(0, now - 2) : now, text: text };
        }
        // While a player is still adding words, only expose complete sentences.
        const end = Math.min(Number.isFinite(video.duration) ? video.duration : Infinity, now + 2);
        domPublished = domRows(end).filter(cue => api.terminal.test(cue.text) && !hasDomCue(cue));
      }
      lastDomTime = now;
    }

    function emit(text, secondary) {
      text = String(text || '').slice(0, MAX_TEXT);
      secondary = String(secondary || '').slice(0, MAX_TEXT);
      const key = text + '\u0000' + secondary;
      if (key === lastText) return;
      lastText = key;
      onText(text, secondary);
    }
    function restoreMode(record) {
      if (record.track.mode === record.written) record.track.mode = record.original;
    }
    function restoreStyle(record) {
      if (record.element.style.getPropertyValue('clip-path') === 'inset(100%)' && record.element.style.getPropertyPriority('clip-path') === 'important') {
        if (record.clipPath) record.element.style.setProperty('clip-path', record.clipPath, record.clipPathPriority);
        else record.element.style.removeProperty('clip-path');
      }
      if (record.element.style.getPropertyValue('pointer-events') === 'none' && record.element.style.getPropertyPriority('pointer-events') === 'important') {
        if (record.pointer) record.element.style.setProperty('pointer-events', record.pointer, record.pointerPriority);
        else record.element.style.removeProperty('pointer-events');
      }
    }
    function cleanupBinding() {
      clearDomCues(); resetYoutube();
      if (!binding) return;
      binding.listeners.forEach(function(remove) { remove(); });
      binding.observers.forEach(function(observer) { observer.disconnect(); });
      binding.styleRecords.forEach(restoreStyle);
      binding.modes.forEach(restoreMode);
      if (ccOwned && binding.player && binding.player.contains(ccOwned) && ccOwned.getAttribute('aria-pressed') === 'true') {
        pendingCcOff = { button: ccOwned, until: Date.now() + 1000 };
        ccOwned.click();
      }
      ccOwned = null;
      binding = null;
    }
    function listen(target, name, fn) {
      target.addEventListener(name, fn);
      binding.listeners.push(function() { target.removeEventListener(name, fn); });
    }
    function setMode(track, mode) {
      let record = binding.modes.find(function(item) { return item.track === track; });
      if (!record) {
        record = { track: track, original: track.mode, written: mode };
        binding.modes.push(record);
      } else if (track.mode !== record.written) {
        record.original = track.mode;
      }
      record.written = mode;
      if (track.mode !== mode) track.mode = mode;
    }
    function restoreRemovedTracks(candidates) {
      binding.modes.slice().forEach(function(record) {
        if (candidates.indexOf(record.track) === -1) {
          restoreMode(record);
          binding.modes.splice(binding.modes.indexOf(record), 1);
        }
      });
    }
    function styleRecord(element) {
      let record = binding.styleRecords.find(function(item) { return item.element === element; });
      if (!record) {
        record = {
          element: element,
          clipPath: element.style.getPropertyValue('clip-path'),
          clipPathPriority: element.style.getPropertyPriority('clip-path'),
          pointer: element.style.getPropertyValue('pointer-events'),
          pointerPriority: element.style.getPropertyPriority('pointer-events')
        };
        binding.styleRecords.push(record);
      }
      const clipPath = element.style.getPropertyValue('clip-path');
      const clipPathPriority = element.style.getPropertyPriority('clip-path');
      const pointer = element.style.getPropertyValue('pointer-events');
      const pointerPriority = element.style.getPropertyPriority('pointer-events');
      if (clipPath !== 'inset(100%)' || clipPathPriority !== 'important') {
        record.clipPath = clipPath;
        record.clipPathPriority = clipPathPriority;
        element.style.setProperty('clip-path', 'inset(100%)', 'important');
      }
      if (pointer !== 'none' || pointerPriority !== 'important') {
        record.pointer = pointer;
        record.pointerPriority = pointerPriority;
        element.style.setProperty('pointer-events', 'none', 'important');
      }
    }
    function trackLabel(value) { return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
    function matchingTrack(candidates, value) {
      const wanted = trackLabel(value);
      return wanted && candidates.find(function(track) {
        return trackLabel(track.label) === wanted || trackLabel(track.language) === wanted;
      }) || null;
    }
    function activeSiteTrack(candidates) {
      if (!candidates.length || !binding?.player) return null;
      const options = Array.from(binding.player.querySelectorAll('[aria-selected="true"],[aria-checked="true"],[aria-current],[aria-pressed="true"],[class]')).filter(function(node) {
        const semantic = ['aria-selected', 'aria-checked', 'aria-current', 'aria-pressed'].some(function(name) { return node.getAttribute(name) === 'true' || name === 'aria-current' && !!node.getAttribute(name); });
        const optionLike = /^(LI|OPTION|BUTTON)$/.test(node.tagName) || ['option', 'menuitemradio', 'radio'].includes(node.getAttribute('role'));
        const activeClass = optionLike && Array.from(node.classList || []).some(function(name) { return /^(?:active|selected|current)(?:[-_].*)?$|(?:[-_])(?:active|selected|current)$/i.test(name); });
        return node !== binding.player && (semantic || activeClass);
      });
      for (let i = options.length - 1; i >= 0; i -= 1) {
        const option = options[i];
        const labels = [option.getAttribute('aria-label'), option.getAttribute('title'), option.getAttribute('data-label'), option.textContent]
          .filter(Boolean).map(trackLabel);
        const match = candidates.find(function(track) { return labels.indexOf(trackLabel(track.label)) !== -1; });
        if (match) return match;
      }
      return null;
    }
    function trackLanguage(track) { return (track.language || '').toLowerCase().split(/[-_]/)[0]; }
    function nativeTracks(candidates) {
      const groups = new Map();
      const entries = candidates.map(function(track) {
        const parts = [track.kind, (track.language || '').toLowerCase().slice(0, 35), trackLabel(track.label).slice(0, 160)];
        const group = JSON.stringify(parts);
        if (!groups.has(group)) groups.set(group, new Set());
        const used = groups.get(group);
        if (trackKeys.has(track)) used.add(trackKeys.get(track));
        return { track, parts, used };
      });
      return entries.map(function({ track, parts, used }) {
        // Identically labelled tracks retain their own identities if a sibling is added or removed.
        if (!trackKeys.has(track)) {
          let index = 0;
          while (used.has(index)) index += 1;
          trackKeys.set(track, index); used.add(index);
        }
        return { track, value: 'track:' + JSON.stringify([...parts, trackKeys.get(track)]) };
      });
    }
    function syncTracks() {
      const candidates = trackCandidates();
      restoreRemovedTracks(candidates);
      const english = function(track) { return /^en(?:[-_]|$)/i.test(track.language || ''); };
      const previousSelected = selectedTrack;
      if (candidates.indexOf(selectedTrack) === -1) selectedTrack = null;
      if (candidates.indexOf(manualTrack) === -1) manualTrack = null;
      const language = candidates.length && currentYoutubeIdentity() && menuLanguage();
      const siteSelected = language ? candidates.find(track => track.language?.toLowerCase().split(/[-_]/)[0] === language) : activeSiteTrack(candidates);
      const showing = siteSelected ? [] : candidates.filter(function(track) { return track.mode === 'showing' && track !== selectedTrack; });
      siteTrackDetected = !!siteSelected;
      if (siteSelected) { selectedTrack = siteSelected; manualTrack = null; }
      else if (manualTrack) selectedTrack = manualTrack;
      else {
        const preferred = !showing.length && matchingTrack(candidates, preferredTrack);
        if (preferred) selectedTrack = preferred;
        if (showing.length) selectedTrack = showing.find(english) || showing[0];
        else if (!selectedTrack) {
          selectedTrack = candidates.find(function(track) { return track.mode === 'showing' && english(track); }) ||
            candidates.find(function(track) { return track.mode === 'showing'; }) ||
            candidates.find(function(track) { return track.mode === 'disabled' && english(track); }) || candidates[0] || null;
        }
      }
      if (language && selectedTrack?.language && !siteSelected) selectedTrack = null;
      if (previousSelected !== selectedTrack) clearDomCues();
      if (previousSelected && previousSelected !== selectedTrack) {
        const record = binding.modes.find(function(item) { return item.track === previousSelected; });
        if (record && record.original === 'showing' && previousSelected.mode === record.written) record.original = 'disabled';
      }
      if (trackChangeListener) trackChangeListener(getSelectedTrack());
      const previousSecondary = secondaryTrack;
      secondaryTrack = null;
      if (secondaryLanguage.startsWith('track:')) {
        secondaryTrack = nativeTracks(candidates).find(entry => entry.track !== selectedTrack && entry.value === secondaryLanguage)?.track || null;
      } else if (secondaryLanguage !== 'off' && secondaryLanguage !== 'auto') {
        secondaryTrack = candidates.find(track => track !== selectedTrack && trackLanguage(track) === secondaryLanguage) || null;
      }
      if (previousSecondary && previousSecondary !== secondaryTrack && previousSecondary !== selectedTrack) {
        const record = binding.modes.find(function(item) { return item.track === previousSecondary; });
        if (record && record.original !== 'showing') {
          restoreMode(record); binding.modes.splice(binding.modes.indexOf(record), 1);
        }
      }
      candidates.forEach(function(track) {
        if ((track === selectedTrack || track === secondaryTrack) && track.mode !== 'hidden') setMode(track, 'hidden');
        else if (track !== selectedTrack && track.mode === 'showing') setMode(track, 'hidden');
      });
      Array.from(video.querySelectorAll('track')).forEach(function(element) {
        if (!binding.trackElements.has(element)) {
          binding.trackElements.add(element);
          listen(element, 'load', refreshText);
        }
      });
      candidates.forEach(function(track) {
        if (!binding.hookedTracks.has(track)) {
          binding.hookedTracks.add(track);
          listen(track, 'cuechange', refreshText);
        }
      });
      return !!(selectedTrack && selectedTrack.cues && selectedTrack.cues.length);
    }
    function serializeText(node) {
      let text = '';
      let count = 0;
      function visit(current) {
        if (!current || count >= MAX_NODES || text.length >= MAX_TEXT) return;
        count += 1;
        if (current.nodeType === 3) {
          text += (current.nodeValue || '').slice(0, MAX_TEXT - text.length);
        } else if (current.nodeType === 1) {
          if (current.nodeName === 'BR') text += '\n';
          else {
            const block = /^(DIV|P|LI|SECTION|ARTICLE)$/.test(current.nodeName);
            if (block && text && !text.endsWith('\n')) text += '\n';
            for (let child = current.firstChild; child && count < MAX_NODES && text.length < MAX_TEXT; child = child.nextSibling) visit(child);
            if (block && text && !text.endsWith('\n')) text += '\n';
          }
        } else if (current.nodeType === 11) {
          for (let child = current.firstChild; child && count < MAX_NODES && text.length < MAX_TEXT; child = child.nextSibling) visit(child);
        }
      }
      visit(node);
      return text.replace(/\n+$/, '');
    }
    function cueText(cue) {
      try {
        if (typeof cue.getCueAsHTML === 'function') return serializeText(cue.getCueAsHTML());
      } catch (_) { }
      return String(cue.text || '').replace(/<br\s*\/?>/gi, '\n');
    }
    function trackText(track) {
      if (!track || !track.activeCues) return '';
      const parts = [];
      const cues = track.activeCues;
      for (let i = 0; cues && i < cues.length && parts.length < MAX_NODES; i += 1) parts.push(cueText(cues[i]));
      return parts.join('\n');
    }
    function visible(element, opacitySensitive) {
      if (!element || !element.isConnected) return false;
      for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
        if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
        const style = root.getComputedStyle ? root.getComputedStyle(node) : null;
        if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
        if (opacitySensitive) {
          if (style && style.opacity === '0') return false;
        }
      }
      return true;
    }
    function collect(selector, scope, opacitySensitive) {
      if (!scope) return [];
      let nodes = [];
      try { nodes = Array.from(scope.querySelectorAll(selector)).slice(0, MAX_NODES); } catch (_) { }
      if (scope.matches && scope.matches(selector)) nodes.unshift(scope);
      return nodes.filter(function(node) {
        return node.closest(PLAYERS) === video.closest(PLAYERS) && scope.querySelectorAll('video').length === 1 && visible(node, opacitySensitive);
      });
    }
    function domAlternatives(player) {
      return collect('.player-subs .sub-line', player, true).map(function(node) {
        const match = Array.from(node.classList).map(name => /^sub-([a-z]{2,3})$/i.exec(name)).find(Boolean);
        const language = (match ? match[1] : node.getAttribute('lang') || '').toLowerCase().split(/[-_]/)[0];
        return { language, text: serializeText(node).trim() };
      }).filter(row => /^[a-z]{2,3}$/.test(row.language) && row.language !== 'en' && row.language !== 'off' && row.text);
    }
    function readDom() {
      domSecondary = '';
      const player = binding.player;
      if (!player) return '';
      let nodes = collect('.ytp-caption-segment', player);
      if (nodes.length) {
        let previousLine = null;
        return nodes.map(node => {
          const line = node.closest('.caption-visual-line');
          const separator = line && previousLine && line !== previousLine ? '\n' : ' ';
          previousLine = line;
          return separator + serializeText(node);
        }).join('').trim().slice(0, MAX_TEXT);
      }
      if (secondaryLanguage === 'auto') {
        const rows = domAlternatives(player);
        const language = rows.length && rows[0].language;
        if (language) domSecondary = rows.filter(function(row) { return row.language === language; }).map(function(row) { return row.text; }).join('\n').slice(0, MAX_TEXT);
      }
      nodes = collect('.player-subs .sub-line.sub-en', player).filter(function(node) { return serializeText(node).trim(); });
      if (nodes.length) {
        if (secondaryLanguage !== 'auto' && secondaryLanguage !== 'off' && secondaryLanguage !== 'en') {
          domSecondary = domAlternatives(player).filter(row => row.language === secondaryLanguage).map(row => row.text).join('\n').slice(0, MAX_TEXT);
        }
        return nodes.map(serializeText).join('\n').slice(0, MAX_TEXT);
      }
      nodes = collect(SITE_ADAPTERS.join(','), player).filter(function(node) { return serializeText(node).trim(); });
      if (nodes.length) return nodes.map(serializeText).join('\n').slice(0, MAX_TEXT);
      for (let i = 0; i < ADAPTERS.length; i += 1) {
        nodes = collect(ADAPTERS[i], player);
        if (nodes.length) return nodes.map(serializeText).join('\n').slice(0, MAX_TEXT);
      }
      return '';
    }
    function suppress(shouldSuppress) {
      const player = binding.player;
      if (!shouldSuppress) {
        binding.styleRecords.forEach(restoreStyle);
        binding.styleRecords = [];
        return;
      }
      const knownPlayer = video.closest(PLAYERS);
      binding.styleRecords = binding.styleRecords.filter(function(record) {
        if (player && record.element.isConnected && player.contains(record.element) && record.element.closest(PLAYERS) === knownPlayer) return true;
        restoreStyle(record); return false;
      });
      if (!player) return;
      const selectors = [
        '.ytp-caption-window-container', '.ytp-caption-segment', '.player-subs',
        '.video-js .vjs-text-track-display', '.jwplayer .jw-captions', '.plyr .plyr__captions',
        '.shaka-video-container .shaka-text-container', '.dplayer .dplayer-subtitle',
        SITE_ADAPTERS.join(',')
      ];
      selectors.forEach(function(selector) {
        collect(selector, player).forEach(styleRecord);
      });
    }
    function maybeEnableYoutube() {
      if (!binding.player) return;
      const button = binding.player.querySelector('.ytp-subtitles-button');
      if (!button || binding.youtubeAttempted === button) return;
      const pressed = button.getAttribute('aria-pressed');
      if (pressed === null) return;
      // A fast off/on can arrive before YouTube acknowledges our previous CC click.
      if (pressed === 'true' && pendingCcOff?.button === button && Date.now() < pendingCcOff.until) return;
      pendingCcOff = null;
      binding.youtubeAttempted = button;
      if (pressed === 'false') {
        button.click();
        ccOwned = button;
      }
    }
    function refreshText() {
      if (!enabled || disposed || !binding) return;
      maybeEnableYoutube();
      const loaded = syncTracks();
      if (!loaded) syncYoutube();
      if (loaded && secondaryLanguage === 'auto') {
        domSecondary = '';
        if (/^en(?:[-_]|$)/i.test(selectedTrack.language || '')) readDom();
      }
      let text = loaded ? trackText(selectedTrack) : readDom();
      // Page translators can replace the visible segments without changing YouTube's CC selection.
      if (!loaded && youtubeCues.length && /\p{Script=Cyrillic}/u.test(text) &&
          timedLanguage(new URL(youtubeUrl)) === 'en') {
        const original = root.SubplayerSubtitles.activeAt(youtubeCues, video.currentTime).map(cue => cue.text).join('\n');
        if (original) text = original;
      }
      if (loaded) clearDomCues(); else observeDom(text);
      const nativeSecondary = secondaryLanguage.startsWith('track:') || loaded && secondaryLanguage !== 'auto';
      const secondary = text && text.trim() ? (nativeSecondary ? trackText(secondaryTrack) : domSecondary) : '';
      suppress(forceSuppression || loaded || !!(text && text.trim()));
      emit(text, secondary);
    }
    function bindEvents() {
      listen(video, 'loadedmetadata', function() { clearDomCues(domObserved); refreshText(); });
      listen(video, 'emptied', function() { clearDomCues(domObserved); });
      listen(video, 'seeking', function() { finishDomCue(lastDomTime); lastDomTime = null; });
      listen(video, 'timeupdate', refreshText);
      listen(video, 'seeked', refreshText);
      listen(root, 'yt-navigate-finish', refreshText);
      listen(root, 'yt-player-updated', refreshText);
      if (root.PerformanceObserver && currentYoutubeIdentity()) {
        const observer = new root.PerformanceObserver(function(list) {
          if (enabled && !disposed && !(selectedTrack && selectedTrack.cues && selectedTrack.cues.length)) syncYoutube(list.getEntries());
        });
        observer.observe({ type: 'resource', buffered: true });
        binding.observers.push(observer);
      }
      const list = video.textTracks;
      if (list) ['addtrack', 'removetrack', 'change'].forEach(function(name) { listen(list, name, refreshText); });
      if (binding.player && root.MutationObserver) {
        const observer = new root.MutationObserver(function() { refreshText(); });
        observer.observe(binding.player, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-hidden', 'aria-selected', 'aria-checked', 'aria-current', 'aria-pressed', 'hidden', 'lang', 'style'] });
        binding.observers.push(observer);
      }
    }
    function playerForVideo() {
      return video.closest('.html5-video-player') || video.closest('.screen-player') ||
        video.closest('.video-js') || video.closest('.jwplayer') || video.closest('.plyr') ||
        video.closest('.shaka-video-container') || video.closest('.dplayer') || video.closest('#pjsdiv') || video.parentElement;
    }
    function refresh() {
      if (disposed) return;
      const player = playerForVideo();
      if (!binding || binding.player !== player) {
        cleanupBinding();
        binding = { player: player, listeners: [], observers: [], styleRecords: [], modes: [], trackElements: new Set(), hookedTracks: new Set(), youtubeAttempted: false };
      }
      if (!enabled) return;
      if (!binding.eventsBound) {
        bindEvents();
        binding.eventsBound = true;
      }
      maybeEnableYoutube();
      lastText = null;
      refreshText();
    }
    function setEnabled(value, replacing) {
      if (disposed) return;
      value = !!value;
      replacing = value && !!replacing;
      forceSuppression = replacing;
      if (enabled === value) { if (value) refresh(); return; }
      enabled = value;
      if (!enabled) {
        forceSuppression = false;
        cleanupBinding();
        emit('');
      } else refresh();
    }
    function dispose() {
      if (disposed) return;
      setEnabled(false);
      disposed = true;
      cleanupBinding();
    }
    function setSecondaryLanguage(value) {
      secondaryLanguage = typeof value === 'string' && (/^(?:auto|[a-z]{2,3})$/.test(value) || value.startsWith('track:')) ? value : 'off';
      refreshText();
    }
    function setPreferredTrack(value) {
      preferredTrack = typeof value === 'string' ? value.trim().slice(0, 120) : '';
      refreshText();
    }
    function getSelectedTrack() {
      return selectedTrack ? { label: selectedTrack.label || '', language: selectedTrack.language || '' } : null;
    }
    // A stable source lets the open transcript skip rescanning the entire track on every timeupdate.
    function transcriptSource() {
      const native = selectedTrack?.cues;
      if (enabled && native?.length) return { source: selectedTrack, count: native.length, last: native[native.length - 1] };
      syncYoutube();
      if (youtubeTranscript.length) return { source: youtubeTranscript, count: youtubeTranscript.length };
      return { source: domPublished.at(-1), count: domCues.length + domPublished.length, last: domCues.at(-1), partial: true };
    }
    function getSelectedCues({ transcript = false } = {}) {
      if (!enabled || disposed || !binding) return [];
      const cues = selectedTrack && selectedTrack.cues;
      const result = [];
      for (let i = 0; cues && i < cues.length && i < 20000; i += 1) {
        const cue = cues[i];
        const text = cueText(cue).trim();
        if (text && Number.isFinite(cue.startTime) && Number.isFinite(cue.endTime) && cue.endTime > cue.startTime)
          result.push({ start: cue.startTime, end: cue.endTime, text: text });
      }
      if (cues && cues.length) return result;
      syncYoutube();
      if (youtubeCues.length) return (transcript ? youtubeTranscript : youtubeCues).map(function(cue) { return { ...cue }; });
      const end = Math.min(Number.isFinite(video.duration) ? video.duration : Infinity, video.currentTime + 2);
      const current = transcript ? domPublished : domRows(end).filter(cue => !hasDomCue(cue));
      return [...domCues, ...current].map(cue => ({ ...cue })).sort(function(a, b) { return a.start - b.start || a.end - b.end; });
    }
    async function whenCuesReady() {
      if (!enabled || disposed || selectedTrack && selectedTrack.cues && selectedTrack.cues.length) return;
      syncYoutube();
      while (youtubePending) {
        const pending = youtubePending;
        await pending;
        if (pending === youtubePending) return;
      }
    }
    function trackCandidates() {
      const list = video.textTracks, candidates = [];
      for (let i = 0; list && i < list.length; i += 1) if (/^(subtitles|captions)$/.test(list[i].kind)) candidates.push(list[i]);
      return candidates;
    }
    function getSecondaryTracks() {
      const candidates = trackCandidates();
      const showing = candidates.filter(track => track.mode === 'showing');
      const primary = enabled && candidates.includes(selectedTrack) ? selectedTrack : activeSiteTrack(candidates) ||
        showing.find(track => trackLanguage(track) === 'en') || showing[0] ||
        candidates.find(track => track === selectedTrack || trackLanguage(track) === 'en') || candidates[0];
      const tracks = nativeTracks(candidates).filter(entry => entry.track !== primary).map(function({ track, value }) {
        return { value, language: trackLanguage(track), label: (track.label || track.language || '').trim().slice(0, 160) };
      });
      const player = binding?.player || playerForVideo();
      if (!primary?.cues?.length && collect('.player-subs .sub-line.sub-en', player).some(node => serializeText(node).trim())) {
        for (const language of new Set(domAlternatives(player).map(row => row.language))) {
          tracks.push({ value: language, language, label: '' });
        }
      }
      return tracks;
    }
    function getTrackControlState() {
      const candidates = trackCandidates();
      return { available: candidates.length > 1 && !activeSiteTrack(candidates), selected: getSelectedTrack(), count: candidates.length };
    }
    function cycleTrack() {
      const candidates = trackCandidates();
      if (candidates.length < 2 || activeSiteTrack(candidates)) return null;
      const current = candidates.indexOf(manualTrack || selectedTrack);
      manualTrack = candidates[(current + 1 + candidates.length) % candidates.length];
      refreshText();
      return getSelectedTrack();
    }
    function setTrackChangeListener(callback) {
      trackChangeListener = typeof callback === 'function' ? callback : null;
      if (trackChangeListener) trackChangeListener(getSelectedTrack());
    }
    refresh();
    return { setEnabled: setEnabled, setSecondaryLanguage: setSecondaryLanguage, setPreferredTrack: setPreferredTrack, getSelectedTrack: getSelectedTrack, getSelectedCues: getSelectedCues, transcriptSource: transcriptSource, whenCuesReady: whenCuesReady, getTrackControlState: getTrackControlState, getSecondaryTracks: getSecondaryTracks, cycleTrack: cycleTrack, setTrackChangeListener: setTrackChangeListener, refresh: refresh, dispose: dispose };
  }

  root.SubplayerCaptions = { attach: attach };
})(typeof globalThis !== 'undefined' ? globalThis : this);
