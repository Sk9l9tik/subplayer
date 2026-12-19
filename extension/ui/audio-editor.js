'use strict';

globalThis.SubplayerAudioEditor = function({ button, sectionTitle }) {
  function audioClip(state, word, captionText, wordOffset = -1) {
    let { video, now, sentences, estimated, hasCues, selectedCue, firstSentence, rangeStart, rangeEnd, start, end, viewStart, viewEnd } = SubplayerSentenceRange(state, word, captionText, wordOffset);
    const node = document.createElement('div'); node.className = 'audio-clip'; node.append(sectionTitle('Video audio'));
    const text = document.createElement('div'), range = document.createElement('div'), hints = document.createElement('div'), markers = document.createElement('div');
    text.className = 'audio-range-text'; range.className = 'audio-range'; range.setAttribute('aria-label', 'Audio range'); hints.className = 'audio-range-hints'; markers.className = 'audio-markers';
    const inputs = ['start', 'end'].map(name => {
      const input = document.createElement('input'); input.type = 'range'; input.min = String(viewStart); input.max = String(viewEnd); input.step = 'any'; input.value = String(name === 'start' ? start : end); input.className = 'audio-range-' + name; input.setAttribute('aria-label', 'Audio ' + name); range.append(input); return input;
    });
    let clip, selectedSentence = firstSentence >= 0 ? sentences[firstSentence].text : captionText;
    if (selectedCue && firstSentence >= 0 && !sentences[firstSentence].estimated && !/[.!?…。！？]/.test(selectedSentence) && selectedSentence !== selectedCue.text.trim()) selectedSentence = selectedCue.text.trim();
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
    const actions = document.createElement('div'); actions.className = 'audio-actions'; actions.append(replay, record, download);
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status'); node.append(actions, message);
    const mime = 'audio/webm;codecs=opus';
    const supported = !!(video.captureStream || video.mozCaptureStream) && typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime) && video.readyState > 0;
    const idle = new Set();
    clip = { node, data: '', busy: false, required: supported, sentence: selectedSentence, onSentenceChange: null, dispose,
      async record() {
        if (!supported || disposed) return;
        if (!clip.busy) await run(true);
        if (clip.busy) await new Promise(resolve => idle.add(resolve));
      }
    };
    let url = '', audio = null, cancel = null, disposed = false;
    function valid() { return Number(inputs[1].value) > Number(inputs[0].value) && Number(inputs[1].value) - Number(inputs[0].value) <= 30; }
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
        const selectedDuration = Number(inputs[1].value) - Number(inputs[0].value);
        audio = new Audio(url);
        audio.addEventListener('timeupdate', () => {
          if (audio && audio.currentTime >= selectedDuration) { audio.pause(); message.textContent = 'Segment finished'; }
        });
        audio.play().catch(error => { if (!disposed) message.textContent = 'Replay failed: ' + error.message; }); return;
      }
      clip.busy = true; updateButtons(); message.textContent = recording ? 'Recording…' : 'Playing segment…';
      const previousTime = video.currentTime, previousRate = video.playbackRate;
      let stream = null, recorder = null, interval = null, timeout = null, seekTimeout = null, seekDone = null, checkEnd = null, failed = false, finished = false;
      const chunks = []; let bytes = 0;
      function cleanup() {
        clearInterval(interval); clearTimeout(timeout); clearTimeout(seekTimeout); video.removeEventListener('seeked', seekDone); video.removeEventListener('timeupdate', checkEnd);
        if (stream) stream.getTracks().forEach(track => track.stop());
        video.pause(); video.playbackRate = previousRate;
        try { video.currentTime = previousTime; } catch (_) { }
        if (cancel === stop) cancel = null;
      }
      function stop(error) {
        if (finished) return;
        finished = true; failed = !!error;
        if (error && !disposed) message.textContent = error;
        if (recorder && recorder.state !== 'inactive') { video.pause(); recorder.stop(); }
        cleanup();
        if (!recording || !recorder || failed) { clip.busy = false; updateButtons(); }
        if (!recording && !error && !disposed) message.textContent = 'Segment finished';
      }
      cancel = stop;
      try {
        video.pause(); video.playbackRate = 1;
        const selectedStart = Number(inputs[0].value), selectedEnd = Number(inputs[1].value);
        const duration = selectedEnd - selectedStart;
        // Firefox capture can include a decoder preroll and run ahead of the video clock.
        const firefoxCapture = recording && typeof video.mozCaptureStream === 'function';
        const captureStart = firefoxCapture && selectedStart > 0 ? selectedStart + Math.min(.01, duration / 10) : selectedStart;
        if (Math.abs(video.currentTime - captureStart) > .001) await new Promise((resolve, reject) => {
          seekDone = () => { clearTimeout(seekTimeout); resolve(); };
          video.addEventListener('seeked', seekDone, { once: true });
          seekTimeout = setTimeout(() => reject(new Error('Video seek timed out')), 5000); video.currentTime = captureStart;
        });
        if (disposed || finished) return;
        let deadline = Infinity;
        if (!recording) await video.play();
        if (disposed || finished) return;
        if (recording) {
          clearRecording(); clip.required = true;
          const captureMethods = [video.captureStream, video.mozCaptureStream].filter((method, index, all) => typeof method === 'function' && all.indexOf(method) === index);
          let tracks = [];
          for (const capture of captureMethods) {
            let candidate;
            try { candidate = capture.call(video); } catch (_) { continue; }
            const candidateTracks = candidate.getAudioTracks().filter(track => track.readyState === 'live');
            if (candidateTracks.length) { stream = candidate; tracks = candidateTracks; break; }
            candidate.getTracks().forEach(track => track.stop());
          }
          if (!tracks.length) throw new Error('Video audio capture unavailable (no accessible audio track)');
          recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, audioBitsPerSecond: 64000 });
          recorder.addEventListener('dataavailable', event => {
            bytes += event.data.size;
            if (bytes > 498000) { stop('Audio exceeds the export size limit; choose a shorter range'); return; }
            if (!failed && event.data.size) chunks.push(event.data);
          });
          recorder.addEventListener('error', () => stop('Video audio recording failed'));
          recorder.addEventListener('stop', async () => {
            if (failed || disposed) return;
            try {
              const recording = new Blob(chunks, { type: mime });
              if (!recording.size) throw new Error('No audio was recorded');
              const media = new Uint8Array(await recording.arrayBuffer());
              function vint(at, identifier = false) {
                let length = 1, mask = 128;
                while (length <= 8 && !(media[at] & mask)) { length++; mask >>= 1; }
                if (length > 8 || at + length > media.length) throw new Error('Invalid recorded WebM');
                let value = identifier ? media[at] : media[at] & (mask - 1);
                for (let i = 1; i < length; i++) value = value * 256 + media[at + i];
                return { length, value };
              }
              function markKeyframes(start, end) {
                for (let at = start; at < end;) {
                  const id = vint(at, true), size = vint(at + id.length);
                  const payload = at + id.length + size.length, next = Math.min(end, payload + size.value);
                  if (payload > end) throw new Error('Invalid recorded WebM');
                  if (id.value === 0x18538067 || id.value === 0x1f43b675) markKeyframes(payload, next);
                  else if (id.value === 0xa3) {
                    const flags = payload + vint(payload).length + 2;
                    if (flags >= next) throw new Error('Invalid recorded WebM');
                    // Firefox omits audio keyframe flags; mpv then skips the first cluster in Anki.
                    media[flags] |= 0x80;
                  }
                  at = next;
                }
              }
              markKeyframes(0, media.length);
              const blob = new Blob([media], { type: mime });
              const data = await new Promise((resolve, reject) => {
                const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(new Error('Could not read recorded audio')); reader.readAsDataURL(blob);
              });
              if (disposed) return;
              if (data.length > 650 * 1024) throw new Error('Audio exceeds the export size limit; choose a shorter range');
              clip.data = data; clip.required = false; url = URL.createObjectURL(blob); record.textContent = 'Record again'; message.textContent = 'Recorded — ready to export';
            } catch (error) { if (!disposed) message.textContent = error.message; }
            finally { clip.busy = false; updateButtons(); }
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
    message.textContent = supported ? 'Record the selected range before exporting (up to 30 seconds)' : 'Video audio recording is unavailable in this browser or video';
    updateButtons(); return clip;
  }
  return { audioClip };
};
