(function (root) {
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

  function attach(video, onText) {
    let enabled = false;
    let disposed = false;
    let binding = null;
    let lastText = null;
    let secondaryLanguage = 'off';
    let ccOwned = null;
    let selectedTrack = null;
    let secondaryTrack = null;
    let domSecondary = '';
    let forceSuppression = false;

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
      if (record.element.style.getPropertyValue('opacity') === '0' && record.element.style.getPropertyPriority('opacity') === 'important') {
        if (record.opacity) record.element.style.setProperty('opacity', record.opacity, record.opacityPriority);
        else record.element.style.removeProperty('opacity');
      }
      if (record.element.style.getPropertyValue('pointer-events') === 'none' && record.element.style.getPropertyPriority('pointer-events') === 'important') {
        if (record.pointer) record.element.style.setProperty('pointer-events', record.pointer, record.pointerPriority);
        else record.element.style.removeProperty('pointer-events');
      }
    }
    function cleanupBinding() {
      if (!binding) return;
      binding.listeners.forEach(function (remove) { remove(); });
      binding.observers.forEach(function (observer) { observer.disconnect(); });
      binding.styleRecords.forEach(restoreStyle);
      binding.modes.forEach(restoreMode);
      if (ccOwned && binding.player && binding.player.contains(ccOwned) && ccOwned.getAttribute('aria-pressed') === 'true') ccOwned.click();
      ccOwned = null;
      binding = null;
    }
    function listen(target, name, fn) {
      target.addEventListener(name, fn);
      binding.listeners.push(function () { target.removeEventListener(name, fn); });
    }
    function setMode(track, mode) {
      let record = binding.modes.find(function (item) { return item.track === track; });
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
      binding.modes.slice().forEach(function (record) {
        if (candidates.indexOf(record.track) === -1) {
          restoreMode(record);
          binding.modes.splice(binding.modes.indexOf(record), 1);
        }
      });
    }
    function styleRecord(element) {
      if (binding.styleRecords.some(function (item) { return item.element === element; })) return;
      const record = {
        element: element,
        opacity: element.style.getPropertyValue('opacity'),
        opacityPriority: element.style.getPropertyPriority('opacity'),
        pointer: element.style.getPropertyValue('pointer-events'),
        pointerPriority: element.style.getPropertyPriority('pointer-events')
      };
      binding.styleRecords.push(record);
      element.style.setProperty('opacity', '0', 'important');
      element.style.setProperty('pointer-events', 'none', 'important');
    }
    function syncTracks() {
      const list = video.textTracks;
      const candidates = [];
      for (let i = 0; list && i < list.length; i += 1) {
        const track = list[i];
        if (/^(subtitles|captions)$/.test(track.kind)) candidates.push(track);
      }
      restoreRemovedTracks(candidates);
      const english = function (track) { return /^en(?:[-_]|$)/i.test(track.language || ''); };
      if (candidates.indexOf(selectedTrack) === -1) selectedTrack = null;
      const showing = candidates.filter(function (track) { return track.mode === 'showing' && track !== selectedTrack; });
      if (showing.length) {
        const previousSelected = selectedTrack;
        selectedTrack = showing.find(english) || showing[0];
        if (previousSelected && previousSelected !== selectedTrack) {
          const record = binding.modes.find(function (item) { return item.track === previousSelected; });
          if (record && record.original === 'showing' && previousSelected.mode === record.written) record.original = 'disabled';
        }
      } else if (!selectedTrack) {
        selectedTrack = candidates.find(function (track) { return track.mode === 'showing' && english(track); }) ||
          candidates.find(function (track) { return track.mode === 'showing'; }) ||
          candidates.find(function (track) { return track.mode === 'disabled' && english(track); }) || candidates[0] || null;
      }
      const previousSecondary = secondaryTrack;
      secondaryTrack = secondaryLanguage === 'off' ? null : candidates.find(function (track) {
        return track !== selectedTrack && (track.language || '').toLowerCase().split(/[-_]/)[0] === secondaryLanguage;
      }) || null;
      if (previousSecondary && previousSecondary !== secondaryTrack && previousSecondary !== selectedTrack) {
        const record = binding.modes.find(function (item) { return item.track === previousSecondary; });
        if (record && record.original !== 'showing') {
          restoreMode(record); binding.modes.splice(binding.modes.indexOf(record), 1);
        }
      }
      candidates.forEach(function (track) {
        if ((track === selectedTrack || track === secondaryTrack) && track.mode !== 'hidden') setMode(track, 'hidden');
        else if (track !== selectedTrack && track.mode === 'showing') setMode(track, 'hidden');
      });
      Array.from(video.querySelectorAll('track')).forEach(function (element) {
        if (!binding.trackElements.has(element)) {
          binding.trackElements.add(element);
          listen(element, 'load', refreshText);
        }
      });
      candidates.forEach(function (track) {
        if (!binding.hookedTracks.has(track)) {
          binding.hookedTracks.add(track);
          listen(track, 'cuechange', refreshText);
        }
      });
      return !!(selectedTrack && selectedTrack.cues && selectedTrack.cues.length);
    }
    function cueText(cue) {
      try {
        if (typeof cue.getCueAsHTML === 'function') return cue.getCueAsHTML().textContent || '';
      } catch (_) {}
      return cue.text || '';
    }
    function trackText(track) {
      if (!track || !track.activeCues) return '';
      const parts = [];
      const cues = track.activeCues;
      for (let i = 0; cues && i < cues.length && parts.length < MAX_NODES; i += 1) parts.push(cueText(cues[i]));
      return parts.join(' ');
    }
    function visible(element) {
      if (!element || !element.isConnected) return false;
      for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
        if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
        const style = root.getComputedStyle ? root.getComputedStyle(node) : null;
        if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
      }
      return true;
    }
    function collect(selector, scope) {
      if (!scope) return [];
      let nodes = [];
      try { nodes = Array.from(scope.querySelectorAll(selector)).slice(0, MAX_NODES); } catch (_) {}
      if (scope.matches && scope.matches(selector)) nodes.unshift(scope);
      return nodes.filter(function (node) {
        return node.closest(PLAYERS) === video.closest(PLAYERS) && scope.querySelectorAll('video').length === 1 && visible(node);
      });
    }
    function readDom() {
      domSecondary = '';
      const player = binding.player;
      if (!player) return '';
      let nodes = collect('.ytp-caption-segment', player);
      if (nodes.length) return nodes.map(function (node) { return node.textContent || ''; }).join(' ').slice(0, MAX_TEXT);
      nodes = collect('.player-subs .sub-line.sub-en', player);
      if (nodes.length) {
        if (secondaryLanguage !== 'off' && secondaryLanguage !== 'en') {
          domSecondary = collect('.player-subs .sub-line.sub-' + secondaryLanguage, player).map(function (node) { return node.textContent || ''; }).join(' ').slice(0, MAX_TEXT);
        }
        return nodes.map(function (node) { return node.textContent || ''; }).join(' ').slice(0, MAX_TEXT);
      }
      for (let i = 0; i < ADAPTERS.length; i += 1) {
        nodes = collect(ADAPTERS[i], player);
        if (nodes.length) return nodes.map(function (node) { return node.textContent || ''; }).join(' ').slice(0, MAX_TEXT);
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
      binding.styleRecords = binding.styleRecords.filter(function (record) {
        if (player && record.element.isConnected && player.contains(record.element) && record.element.closest(PLAYERS) === knownPlayer) return true;
        restoreStyle(record); return false;
      });
      if (!player) return;
      const selectors = [
        '.ytp-caption-window-container', '.ytp-caption-segment', '.player-subs',
        '.video-js .vjs-text-track-display', '.jwplayer .jw-captions', '.plyr .plyr__captions',
        '.shaka-video-container .shaka-text-container', '.dplayer .dplayer-subtitle'
      ];
      selectors.forEach(function (selector) {
        collect(selector, player).forEach(styleRecord);
      });
    }
    function maybeEnableYoutube() {
      if (!binding.player || binding.youtubeAttempted) return;
      const button = binding.player.querySelector('.ytp-subtitles-button');
      if (!button) return;
      binding.youtubeAttempted = true;
      if (button.getAttribute('aria-pressed') === 'false') {
        button.click();
        ccOwned = button;
      }
    }
    function refreshText() {
      if (!enabled || disposed || !binding) return;
      maybeEnableYoutube();
      const loaded = syncTracks();
      const text = loaded ? trackText(selectedTrack) : readDom();
      const secondary = text && text.trim() ? (loaded ? trackText(secondaryTrack) : domSecondary) : '';
      suppress(forceSuppression || loaded || !!(text && text.trim()));
      emit(text, secondary);
    }
    function bindEvents() {
      listen(video, 'loadedmetadata', refreshText);
      listen(video, 'timeupdate', refreshText);
      listen(video, 'seeked', refreshText);
      const list = video.textTracks;
      if (list) ['addtrack', 'removetrack', 'change'].forEach(function (name) { listen(list, name, refreshText); });
      if (binding.player && root.MutationObserver) {
        const observer = new root.MutationObserver(function () { refreshText(); });
        observer.observe(binding.player, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-hidden', 'hidden'] });
        binding.observers.push(observer);
      }
    }
    function refresh() {
      if (disposed) return;
      const player = video.closest('.html5-video-player') || video.closest('.screen-player') ||
        video.closest('.video-js') || video.closest('.jwplayer') || video.closest('.plyr') ||
        video.closest('.shaka-video-container') || video.closest('.dplayer') || video.parentElement;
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
      secondaryLanguage = typeof value === 'string' && /^[a-z]{2,3}$/.test(value) ? value : 'off';
      refreshText();
    }
    refresh();
    return { setEnabled: setEnabled, setSecondaryLanguage: setSecondaryLanguage, refresh: refresh, dispose: dispose };
  }

  root.SubplayerCaptions = { attach: attach };
})(typeof globalThis !== 'undefined' ? globalThis : this);
