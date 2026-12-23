'use strict';

globalThis.SubplayerAudioEditor = function({ session, button, sectionTitle }) {
  function audioClip(state, word, captionText, wordOffset = -1) {
    let { video, now, sentences, estimated, hasCues, selectedSentence, highlightOffset, rangeStart, rangeEnd, start, end, viewStart, viewEnd } = SubplayerSentenceRange(state, word, captionText, wordOffset);
    const node = document.createElement('div'); node.className = 'audio-clip'; node.append(sectionTitle('Video audio'));
    const text = document.createElement('div'), range = document.createElement('div'), hints = document.createElement('div'), markers = document.createElement('div');
    text.className = 'audio-range-text'; range.className = 'audio-range'; range.setAttribute('aria-label', 'Audio range'); hints.className = 'audio-range-hints'; markers.className = 'audio-markers';
    const inputs = ['start', 'end'].map(name => {
      const input = document.createElement('input'); input.type = 'range'; input.min = String(viewStart); input.max = String(viewEnd); input.step = 'any'; input.value = String(name === 'start' ? start : end); input.className = 'audio-range-' + name; input.setAttribute('aria-label', 'Audio ' + name); range.append(input); return input;
    });
    let clip;
    function updateRange() {
      const low = Number(inputs[0].value), high = Number(inputs[1].value), span = viewEnd - viewStart || 1;
      text.textContent = 'Range: ' + low.toFixed(3) + '–' + high.toFixed(3) + ' s';
      range.style.setProperty('--start', ((low - viewStart) / span * 100) + '%'); range.style.setProperty('--end', ((high - viewStart) / span * 100) + '%');
      hints.textContent = 'Start: ' + low.toFixed(3) + ' s   End: ' + high.toFixed(3) + ' s';
      markers.querySelectorAll('button').forEach(button => button.classList.toggle('selected', sentences[Number(button.dataset.index)].start < high && sentences[Number(button.dataset.index)].end > low));
    }
    function renderMarkers() {
      markers.replaceChildren();
      let previousPosition = -1, previousRow = 0;
      sentences.forEach((sentence, index) => {
        if (sentence.start < viewStart || sentence.start > viewEnd || markers.childElementCount >= 100) return;
        const marker = button(''), label = document.createElement('span');
        label.className = 'audio-marker-label'; label.textContent = sentence.text; marker.append(label);
        const position = (sentence.start - viewStart) / (viewEnd - viewStart || 1);
        const row = position - previousPosition < .25 ? 1 - previousRow : 0;
        previousPosition = position; previousRow = row;
        marker.title = sentence.text; marker.setAttribute('aria-label', sentence.text); marker.className = 'audio-marker'; marker.dataset.index = String(index);
        marker.classList.toggle('near-start', position < .2); marker.classList.toggle('near-end', position > .8);
        marker.classList.toggle('staggered', row === 1);
        marker.style.left = (position * 100) + '%';
        marker.addEventListener('click', () => {
          if (sentence.start < viewStart || sentence.end > viewEnd) setView(sentence.start, sentence.end);
          inputs[0].value = String(sentence.start); inputs[1].value = String(sentence.end);
          selectedSentence = sentence.text; clip.sentence = selectedSentence;
          if (clip.onSentenceChange) clip.onSentenceChange(selectedSentence);
          updateRange(); invalidate();
        });
        markers.append(marker);
      });
      updateRange();
    }
    function setView(low, high) {
      if (low < viewStart || high > viewEnd) {
        const width = Math.min(rangeEnd - rangeStart, Math.max(viewEnd - viewStart, high - low + 2));
        viewStart = Math.max(rangeStart, Math.min((low + high - width) / 2, rangeEnd - width)); viewEnd = viewStart + width;
      }
      inputs.forEach(input => { input.min = String(viewStart); input.max = String(viewEnd); });
      renderMarkers();
    }
    function sentenceIndexAt(value, endHandle) {
      const index = sentences.findIndex(sentence => endHandle ? sentence.start < value && value <= sentence.end : sentence.start <= value && value < sentence.end);
      if (index >= 0) return index;
      return sentences.reduce((best, sentence, current) => {
        const distance = value < sentence.start ? sentence.start - value : value > sentence.end ? value - sentence.end : 0;
        const bestSentence = sentences[best];
        const bestDistance = value < bestSentence.start ? bestSentence.start - value : value > bestSentence.end ? value - bestSentence.end : 0;
        return distance < bestDistance ? current : best;
      }, 0);
    }
    function applySentenceRange(changed) {
      let low = Number(inputs[0].value), high = Number(inputs[1].value);
      if (high - low < .1) {
        if (changed) { low = Math.max(rangeStart, Math.min(low, rangeEnd - .1)); high = Math.min(rangeEnd, low + .1); }
        else { high = Math.min(rangeEnd, Math.max(high, rangeStart + .1)); low = Math.max(rangeStart, high - .1); }
        inputs[0].value = String(low); inputs[1].value = String(high);
      }
      if (!hasCues) { updateRange(); invalidate(); return; }
      setView(low, high);
      let selected = sentences.filter(sentence => sentence.start < high && sentence.end > low);
      if (!selected.length) selected = [sentences[sentenceIndexAt(changed ? high : low, changed === 1)]];
      selectedSentence = selected.map(sentence => sentence.text).join(' ');
      if (clip) { clip.sentence = selectedSentence; if (clip.onSentenceChange) clip.onSentenceChange(selectedSentence); }
      updateRange(); invalidate();
    }
    inputs[0].addEventListener('input', () => applySentenceRange(0));
    inputs[1].addEventListener('input', () => applySentenceRange(1));
    inputs.forEach((input, changed) => input.addEventListener('keydown', event => {
      const step = { ArrowLeft: -.05, ArrowDown: -.05, ArrowRight: .05, ArrowUp: .05 }[event.key];
      if (step && !event.shiftKey) {
        event.preventDefault(); event.stopPropagation();
        const value = Number(input.value), other = Number(inputs[1 - changed].value);
        const low = changed ? Math.min(rangeEnd, other + .1) : rangeStart;
        const high = changed ? rangeEnd : Math.max(rangeStart, other - .1);
        const boundary = Math.max(low, Math.min(high, Number((value + step).toFixed(6))));
        if (boundary === value) return;
        setView(Math.min(boundary, other), Math.max(boundary, other));
        input.value = String(boundary);
        applySentenceRange(changed);
        return;
      }
      if (!hasCues) return;
      let delta;
      switch (event.key) {
        case 'ArrowLeft': case 'ArrowDown': delta = -1; break;
        case 'ArrowRight': case 'ArrowUp': delta = 1; break;
        case 'PageDown': delta = -10; break;
        case 'PageUp': delta = 10; break;
        case 'Home': delta = -sentences.length; break;
        case 'End': delta = sentences.length; break;
        default: return;
      }
      event.preventDefault();
      const first = sentenceIndexAt(Number(inputs[0].value), false);
      const last = sentenceIndexAt(Number(inputs[1].value), true);
      const index = changed ? Math.max(first, Math.min(sentences.length - 1, last + delta)) : Math.max(0, Math.min(last, first + delta));
      const boundary = changed ? sentences[index].end : sentences[index].start;
      if (Number(input.value) === boundary) return;
      setView(Math.min(sentences[index].start, Number(inputs[0].value)), Math.max(sentences[index].end, Number(inputs[1].value)));
      input.value = String(boundary);
      applySentenceRange(changed);
    }));
    const timeline = document.createElement('div'), track = document.createElement('div'), zoom = document.createElement('div');
    timeline.className = 'audio-timeline'; track.className = 'audio-timeline-track'; zoom.className = 'audio-zoom';
    const zoomIn = button('+'), zoomOut = button('−'); zoomIn.setAttribute('aria-label', 'Zoom in'); zoomOut.setAttribute('aria-label', 'Zoom out');
    zoom.append(zoomIn, zoomOut); track.append(range, markers); timeline.append(track, zoom);
    function changeZoom(scale) {
      const low = Number(inputs[0].value), high = Number(inputs[1].value);
      const width = Math.min(rangeEnd - rangeStart, Math.max(high - low + .5, (viewEnd - viewStart) * scale));
      const center = (low + high) / 2;
      viewStart = Math.max(rangeStart, Math.min(center - width / 2, rangeEnd - width)); viewEnd = viewStart + width;
      inputs.forEach(input => { input.min = String(viewStart); input.max = String(viewEnd); });
      renderMarkers();
    }
    zoomIn.addEventListener('click', () => changeZoom(.5)); zoomOut.addEventListener('click', () => changeZoom(2));
    const note = document.createElement('div'); note.className = 'audio-note';
    if (estimated) note.textContent = 'Estimated timing — available subtitle text only';
    renderMarkers(); node.append(text, timeline, hints, note);
    const replay = button('Replay segment'), record = button('Record'), download = button('Download audio');
    replay.dataset.action = 'replay'; record.dataset.action = 'record'; download.dataset.action = 'download';
    const actions = document.createElement('div'); actions.className = 'audio-actions'; actions.append(replay, record, download);
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status'); node.append(actions, message);
    const processing = SubplayerAudioProcessing, { mime, maxBytes } = processing;
    const unsupported = typeof video.captureStream !== 'function' && typeof video.mozCaptureStream !== 'function'
      ? 'This browser cannot capture video audio. Try Firefox or Chromium.'
      : typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(mime) || typeof AudioContext !== 'function'
        ? 'This browser cannot record or process WebM/Opus audio. Update Firefox or Chromium.'
        : video.readyState === 0 ? 'Video audio is not loaded. Play the video and reopen this form.' : '';
    const supported = !unsupported;
    const recordingLimit = 30;
    function captureRange(low, high) {
      const seconds = (value, fallback) => (Number.isFinite(value) ? Math.min(2000, Math.max(0, value)) : fallback) / 1000;
      const before = seconds(session?.audioBeforeMs, 150), after = seconds(session?.audioAfterMs, 250);
      const previous = sentences.reduce((time, item) => item.end <= low + 1e-6 ? Math.max(time, item.end) : time, rangeStart);
      const next = sentences.reduce((time, item) => item.start >= high - 1e-6 ? Math.min(time, item.start) : time, rangeEnd);
      const available = Math.max(0, recordingLimit - (high - low));
      const left = Math.max(0, Math.min(low - previous, before));
      const right = Math.max(0, Math.min(next - high, after));
      const scale = Math.min(1, available / (left + right || 1));
      return [low - left * scale, high + right * scale];
    }
    const idle = new Set();
    clip = { node, data: '', busy: false, required: supported, sentence: selectedSentence, highlightOffset, onSentenceChange: null, dispose,
      async record() {
        if (!supported || disposed) return;
        if (!clip.busy) await run(true);
        if (clip.busy) await new Promise(resolve => idle.add(resolve));
      }
    };
    let url = '', audio = null, cancel = null, disposed = false, quietRecording = false;
    function valid() { return Number(inputs[1].value) > Number(inputs[0].value) && Number(inputs[1].value) - Number(inputs[0].value) <= recordingLimit; }
    function updateButtons() {
      record.disabled = !supported || clip.busy || !valid(); replay.disabled = clip.busy || !valid(); download.disabled = !clip.data || clip.busy;
      inputs.forEach(input => { input.disabled = clip.busy; });
      if (!clip.busy) { idle.forEach(resolve => resolve()); idle.clear(); }
    }
    function clearRecording() {
      clip.data = ''; if (audio) { audio.pause(); audio = null; }
      if (url) { URL.revokeObjectURL(url); url = ''; }
    }
    function invalidate() {
      clearRecording(); clip.required = supported; record.textContent = 'Record again';
      message.textContent = valid() ? 'Range changed — record again before exporting' : 'Choose a range longer than 0 and no longer than 30 seconds'; updateButtons();
    }
    async function run(recording) {
      if (clip.busy || !valid()) return;
      if (audio) audio.pause();
      if (!recording && url) {
        const preview = audio = new Audio(url);
        preview.addEventListener('ended', () => { if (audio === preview && !quietRecording) message.textContent = 'Segment finished'; });
        preview.play().catch(error => { if (audio === preview) message.textContent = 'Replay failed: ' + error.message; }); return;
      }
      const handles = inputs.map(input => Number(input.value));
      const [selectedStart, selectedEnd] = recording ? captureRange(...handles) : handles;
      const duration = selectedEnd - selectedStart;
      clip.busy = true; updateButtons();
      message.textContent = recording ? `Recording ${selectedStart.toFixed(3)}–${selectedEnd.toFixed(3)} s…` : 'Playing segment…';
      const previousTime = video.currentTime, previousRate = video.playbackRate;
      let stream = null, recorder = null, interval = null, timeout = null, seekTimeout = null, seekDone = null, checkEnd = null, failed = false, finished = false;
      let context, resumeTimer, rejectSeek;
      const controller = new AbortController();
      const chunks = []; let bytes = 0;
      function closeContext() { if (context && context.state !== 'closed') context.close().catch(() => {}); }
      function abort(reason) {
        controller.abort();
        if (!finished) stop(reason);
        closeContext();
      }
      function cleanup() {
        clearInterval(interval); clearTimeout(timeout); clearTimeout(seekTimeout); video.removeEventListener('seeked', seekDone); video.removeEventListener('timeupdate', checkEnd);
        if (stream) stream.getTracks().forEach(track => track.stop());
        video.pause(); video.playbackRate = previousRate;
        try { video.currentTime = previousTime; } catch (_) { }
      }
      function stop(error) {
        if (finished) return;
        finished = true; failed = !!error;
        if (error && !disposed) message.textContent = error;
        if (recorder && recorder.state !== 'inactive') { video.pause(); recorder.stop(); }
        cleanup();
        if (failed) rejectSeek?.(new Error(error));
        if (!recording || !recorder || failed) {
          closeContext(); if (cancel === abort) cancel = null;
          clip.busy = false; updateButtons();
        }
        if (!recording && !error && !disposed) message.textContent = 'Segment finished';
      }
      cancel = abort;
      try {
        if (recording) {
          clearRecording(); clip.required = true;
          context = new AudioContext();
          await Promise.race([context.resume(), new Promise((_, reject) => {
            resumeTimer = setTimeout(() => reject(new Error('Browser blocked audio processing. Click Record to retry.')), 3000);
          })]).finally(() => clearTimeout(resumeTimer));
        }
        if (disposed || finished) return;
        video.pause(); video.playbackRate = 1;
        // Firefox capture can include a decoder preroll and run ahead of the video clock.
        const firefoxCapture = recording && typeof video.mozCaptureStream === 'function';
        const captureStart = firefoxCapture && selectedStart > 0 ? selectedStart + Math.min(.01, duration / 10) : selectedStart;
        if (Math.abs(video.currentTime - captureStart) > .001) await new Promise((resolve, reject) => {
          seekDone = () => { clearTimeout(seekTimeout); resolve(); };
          video.addEventListener('seeked', seekDone, { once: true });
          rejectSeek = reject;
          seekTimeout = setTimeout(() => reject(new Error('Video seek timed out. Buffer the segment or try another position.')), 5000); video.currentTime = captureStart;
        });
        if (disposed || finished) return;
        let deadline = Infinity;
        if (!recording) await video.play();
        if (disposed || finished) return;
        if (recording) {
          const captureMethods = [video.captureStream, video.mozCaptureStream].filter((method, index, all) => typeof method === 'function' && all.indexOf(method) === index);
          let tracks = [];
          for (const capture of captureMethods) {
            let candidate;
            try { candidate = capture.call(video); } catch (_) { continue; }
            const candidateTracks = candidate.getAudioTracks().filter(track => track.readyState === 'live');
            if (candidateTracks.length) { stream = candidate; tracks = candidateTracks; break; }
            candidate.getTracks().forEach(track => track.stop());
          }
          if (!tracks.length) throw new Error('No accessible audio track. Select an audio track or try a local video; some sites restrict capture.');
          recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, audioBitsPerSecond: 64000 });
          recorder.addEventListener('dataavailable', event => {
            bytes += event.data.size;
            if (bytes <= maxBytes && !failed && event.data.size) chunks.push(event.data);
          });
          recorder.addEventListener('error', () => stop('Video audio recording failed. Try another range or video.'));
          recorder.addEventListener('stop', async () => {
            if (failed || disposed) return;
            if (!finished) { stop('Audio capture ended early. Wait for the video to buffer and try again.'); return; }
            try {
              if (bytes > maxBytes) throw new Error('Audio exceeds the export size limit; choose a shorter range');
              if (!bytes) throw new Error('No audio was recorded. Check the audio track and try again.');
              message.textContent = 'Processing audio…';
              const { blob, quiet } = await processing.process(context, new Blob(chunks, { type: mime }), controller.signal);
              const data = await new Promise((resolve, reject) => {
                const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(new Error('Could not read recorded audio')); reader.readAsDataURL(blob);
              });
              if (disposed) return;
              if (data.length > 650 * 1024) throw new Error('Audio exceeds the export size limit; choose a shorter range');
              url = URL.createObjectURL(blob); clip.data = data; clip.required = false; quietRecording = quiet;
              record.textContent = 'Record again';
              message.textContent = quiet ? 'Warning: recording is almost silent. Check the audio track or adjust the range; you can still export.' : 'Recorded — ready to export';
            } catch (error) { if (!disposed) message.textContent = error.message; }
            finally {
              closeContext(); if (cancel === abort) cancel = null;
              clip.busy = false; updateButtons();
            }
          });
          recorder.start(250);
          deadline = performance.now() + duration * 1000 - (firefoxCapture ? Math.min(30, duration * 100) : 0);
          await video.play();
          if (disposed || finished) return;
        }
        checkEnd = () => {
          if (video.currentTime >= selectedEnd || (performance.now() >= deadline && video.currentTime >= selectedEnd - .08)) stop();
          else if (video.ended || video.paused) stop('Playback stopped before the end; record again');
        };
        video.addEventListener('timeupdate', checkEnd);
        interval = setInterval(checkEnd, 10);
        timeout = setTimeout(() => stop('Playback timed out; try a shorter range'), 35000);
      } catch (error) { stop('Video audio unavailable: ' + (error.message || error)); }
    }
    function dispose() { disposed = true; if (cancel) cancel('Cancelled'); clearRecording(); clip.busy = false; updateButtons(); }
    record.addEventListener('click', () => run(true)); replay.addEventListener('click', () => run(false));
    download.addEventListener('click', () => {
      if (!url || clip.busy) return;
      const link = document.createElement('a'); link.href = url; link.download = 'subplayer-audio.webm'; node.append(link); link.click(); link.remove();
    });
    range.title = 'Arrow keys: adjust by 50 ms. Shift + arrow keys: jump between sentences.';
    message.textContent = unsupported || 'Record the selected range before exporting (up to 30 seconds)';
    updateButtons(); return clip;
  }
  return { audioClip };
};
