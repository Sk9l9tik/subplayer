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
    let lastTrackIdentity = '';
    let domSecondary = '';
    let forceSuppression = false;
    const domCues = [];
    let domCue = null, lastDomTime = null, domSource = '';
    let youtubeIdentity = '', youtubeLanguage = '', youtubeUrl = '', youtubeEntryTime = -1;
    let youtubeCues = [], youtubeRequest = null, youtubePending = null, youtubeGeneration = 0;

    function clearYoutubeCues() {
      youtubeGeneration += 1;
      if (youtubeRequest) youtubeRequest.abort();
      youtubeRequest = null; youtubePending = null;
      youtubeUrl = ''; youtubeCues = []; youtubeEntryTime = -1;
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
    function syncYoutube(entries) {
      const identity = currentYoutubeIdentity();
      if (identity !== youtubeIdentity) {
        clearYoutubeCues(); clearDomCues(); youtubeIdentity = identity; youtubeLanguage = '';
      }
      if (!identity || !enabled || disposed) return;
      const language = menuLanguage();
      if (language !== youtubeLanguage) {
        youtubeLanguage = language;
        if (youtubeUrl && language !== timedLanguage(new URL(youtubeUrl))) clearYoutubeCues();
        clearDomCues();
        entries = null;
      }
      const id = identity.split('\n')[0];
      entries = entries || (root.performance ? root.performance.getEntriesByType('resource') : []);
      let latest = null;
      entries.slice(-300).forEach(function(entry) {
        if (entry.startTime < youtubeEntryTime) return;
        let url;
        try { url = new URL(entry.name); } catch (_) { return; }
        if (url.origin !== root.location.origin || url.pathname !== '/api/timedtext' || url.searchParams.get('v') !== id) return;
        if (youtubeLanguage && timedLanguage(url) !== youtubeLanguage) return;
        if (!latest || entry.startTime >= latest.startTime) latest = entry;
      });
      if (!latest) return;
      youtubeEntryTime = latest.startTime;
      if (latest.name === youtubeUrl) return;
      if (youtubeUrl) clearDomCues();
      const entryTime = youtubeEntryTime;
      clearYoutubeCues();
      youtubeEntryTime = entryTime; youtubeUrl = latest.name;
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
        if (youtubeCues.length) refreshText();
      }).catch(function() { }).finally(function() {
        root.clearTimeout(timeout);
        if (youtubeRequest === controller) youtubeRequest = null;
      });
    }

    function clearDomCues() {
      domCues.length = 0; domCue = null; lastDomTime = null;
      domSource = video.currentSrc || video.getAttribute('src') || '';
    }
    function finishDomCue(end) {
      if (domCue && end > domCue.start) {
        domCues.push({ start: domCue.start, end: end, text: domCue.text, estimated: true });
        if (domCues.length >= 5000) domCues.shift();
      }
      domCue = null;
    }
    function observeDom(text) {
      const source = video.currentSrc || video.getAttribute('src') || '';
      if (source !== domSource) clearDomCues();
      const now = video.currentTime;
      if (!Number.isFinite(now) || now < 0) return;
      if (video.seeking) { finishDomCue(lastDomTime); lastDomTime = null; return; }
      text = String(text || '').trim().slice(0, MAX_TEXT);
      if (lastDomTime !== null && (now < lastDomTime || now - lastDomTime > 2)) {
        finishDomCue(lastDomTime); lastDomTime = null;
      }
      if (domCue && domCue.text !== text) finishDomCue(now);
      if (text && !domCue) domCue = { start: lastDomTime === null ? Math.max(0, now - 2) : now, text: text };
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
      clearDomCues(); clearYoutubeCues(); youtubeIdentity = ''; youtubeLanguage = '';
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
      if (!binding.player || !binding.player.querySelectorAll) return null;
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
    function notifyTrackChange() {
      const identity = selectedTrack ? trackLabel(selectedTrack.label) || trackLabel(selectedTrack.language) : '';
      lastTrackIdentity = identity;
      if (trackChangeListener) trackChangeListener(selectedTrack ? { label: selectedTrack.label || '', language: selectedTrack.language || '' } : null);
    }
    function syncTracks() {
      const list = video.textTracks;
      const candidates = [];
      for (let i = 0; list && i < list.length; i += 1) {
        const track = list[i];
        if (/^(subtitles|captions)$/.test(track.kind)) candidates.push(track);
      }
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
      notifyTrackChange();
      const previousSecondary = secondaryTrack;
      secondaryTrack = secondaryLanguage === 'off' || secondaryLanguage === 'auto' ? null : candidates.find(function(track) {
        return track !== selectedTrack && (track.language || '').toLowerCase().split(/[-_]/)[0] === secondaryLanguage;
      }) || null;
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
        const rows = collect('.player-subs .sub-line', player, true).map(function(node) {
          const classLanguage = Array.from(node.classList).map(function(name) { return /^sub-([a-z]{2,3})$/i.exec(name); }).filter(Boolean)[0];
          const language = (classLanguage ? classLanguage[1] : node.getAttribute('lang') || '').toLowerCase().split(/[-_]/)[0];
          return { language: language, text: serializeText(node).trim() };
        }).filter(function(row) { return row.language && row.language !== 'en' && row.text; });
        const language = rows.length && rows[0].language;
        if (language) domSecondary = rows.filter(function(row) { return row.language === language; }).map(function(row) { return row.text; }).join('\n').slice(0, MAX_TEXT);
      }
      nodes = collect('.player-subs .sub-line.sub-en', player).filter(function(node) { return serializeText(node).trim(); });
      if (nodes.length) {
        if (secondaryLanguage !== 'auto' && secondaryLanguage !== 'off' && secondaryLanguage !== 'en') {
          domSecondary = collect('.player-subs .sub-line.sub-' + secondaryLanguage, player).map(serializeText).filter(function(text) { return text.trim(); }).join('\n').slice(0, MAX_TEXT);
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
      const secondary = text && text.trim() ? (loaded && secondaryLanguage !== 'auto' ? trackText(secondaryTrack) : domSecondary) : '';
      suppress(forceSuppression || loaded || !!(text && text.trim()));
      emit(text, secondary);
    }
    function bindEvents() {
      listen(video, 'loadedmetadata', function() { clearDomCues(); refreshText(); });
      listen(video, 'emptied', clearDomCues);
      listen(video, 'seeking', function() { finishDomCue(lastDomTime); lastDomTime = null; });
      listen(video, 'timeupdate', refreshText);
      listen(video, 'seeked', refreshText);
      listen(root, 'yt-navigate-finish', refreshText);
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
    function refresh() {
      if (disposed) return;
      const player = video.closest('.html5-video-player') || video.closest('.screen-player') ||
        video.closest('.video-js') || video.closest('.jwplayer') || video.closest('.plyr') ||
        video.closest('.shaka-video-container') || video.closest('.dplayer') || video.closest('#pjsdiv') || video.parentElement;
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
      secondaryLanguage = value === 'auto' ? 'auto' : typeof value === 'string' && /^[a-z]{2,3}$/.test(value) ? value : 'off';
      refreshText();
    }
    function setPreferredTrack(value) {
      preferredTrack = typeof value === 'string' ? value.trim().slice(0, 120) : '';
      refreshText();
    }
    function getSelectedTrack() {
      return selectedTrack ? { label: selectedTrack.label || '', language: selectedTrack.language || '' } : null;
    }
    function getSelectedCues() {
      if (!enabled || disposed || !binding) return [];
      const cues = selectedTrack && selectedTrack.cues;
      const result = [];
      for (let i = 0; cues && i < cues.length && i < 5000; i += 1) {
        const cue = cues[i];
        const text = cueText(cue).trim();
        if (text && Number.isFinite(cue.startTime) && Number.isFinite(cue.endTime) && cue.endTime > cue.startTime)
          result.push({ start: cue.startTime, end: cue.endTime, text: text });
      }
      if (cues && cues.length) return result;
      syncYoutube();
      if (youtubeCues.length) return youtubeCues.map(function(cue) { return { ...cue }; });
      observeDom(readDom());
      domCues.forEach(function(cue) { result.push({ ...cue }); });
      if (domCue) {
        const end = Math.min(Number.isFinite(video.duration) ? video.duration : Infinity, video.currentTime + 2);
        if (end > domCue.start) result.push({ start: domCue.start, end: end, text: domCue.text, estimated: true });
      }
      return result.sort(function(a, b) { return a.start - b.start || a.end - b.end; });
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
    return { setEnabled: setEnabled, setSecondaryLanguage: setSecondaryLanguage, setPreferredTrack: setPreferredTrack, getSelectedTrack: getSelectedTrack, getSelectedCues: getSelectedCues, whenCuesReady: whenCuesReady, getTrackControlState: getTrackControlState, cycleTrack: cycleTrack, setTrackChangeListener: setTrackChangeListener, refresh: refresh, dispose: dispose };
  }

  root.SubplayerCaptions = { attach: attach };
})(typeof globalThis !== 'undefined' ? globalThis : this);
