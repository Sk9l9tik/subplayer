'use strict';

(() => {
  const mime = 'audio/webm;codecs=opus';
  const maxBytes = Math.floor(650 * 1024 * 3 / 4);

  function prepare(channels, sampleRate) {
    const length = channels[0].length;
    const block = Math.max(1, Math.round(sampleRate * .01));
    const levels = [];
    let strongest = 0;
    // Use the loudest channel in each window, so a quiet or out-of-phase channel cannot hide speech.
    for (let from = 0; from < length; from += block) {
      const to = Math.min(length, from + block);
      let power = 0;
      for (const samples of channels) {
        let sum = 0;
        for (let i = from; i < to; i++) sum += samples[i] * samples[i];
        power = Math.max(power, sum / (to - from));
      }
      strongest = Math.max(strongest, power);
      levels.push(power);
    }
    const threshold = Math.max(.001, Math.min(.01, Math.sqrt(strongest) * .012)) ** 2;
    let first = -1, last = -1, active = 0;
    levels.forEach((power, index) => {
      if (power < threshold) return;
      if (first < 0) first = index;
      last = index;
      active += Math.min(block, length - index * block);
    });
    const quiet = active === 0 || active < Math.max(length * .03, Math.min(sampleRate * .08, length * .5));
    if (quiet) return { start: 0, end: length, gain: 1, quiet };
    // Ignore an isolated codec transient at a seek. Keep the first/last sustained sound, plus room for consonants.
    let sustainedFirst = -1, sustainedLast = -1, run = 0;
    for (let i = first; i <= last; i++) {
      run = levels[i] >= threshold ? run + 1 : 0;
      if (run < 5) continue;
      if (sustainedFirst < 0) sustainedFirst = i - 4;
      sustainedLast = i;
    }
    if (sustainedFirst >= 0) { first = sustainedFirst; last = sustainedLast; }
    const start = Math.max(0, first * block - Math.round(sampleRate * .06));
    const end = Math.min(length, (last + 1) * block + Math.round(sampleRate * .08));
    let peak = 0;
    for (const samples of channels) {
      for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
    }
    let energy = 0, measured = 0;
    for (let i = first; i <= last; i++) {
      if (levels[i] < threshold) continue;
      const count = Math.min(block, length - i * block);
      energy += levels[i] * count; measured += count;
    }
    const gain = Math.min(.16 / Math.sqrt(energy / measured), .82 / peak, 8);
    return { start, end, gain, quiet };
  }

  function markKeyframes(media) {
    function vint(at, identifier = false) {
      let length = 1, mask = 128;
      while (length <= 8 && !(media[at] & mask)) { length++; mask >>= 1; }
      if (length > 8 || at + length > media.length) throw new Error('Invalid recorded WebM');
      let value = identifier ? media[at] : media[at] & (mask - 1);
      for (let i = 1; i < length; i++) value = value * 256 + media[at + i];
      return { length, value };
    }
    function visit(start, end, depth) {
      for (let at = start; at < end;) {
        const id = vint(at, true), size = vint(at + id.length);
        const payload = at + id.length + size.length, next = Math.min(end, payload + size.value);
        if (payload > end) throw new Error('Invalid recorded WebM');
        if (depth < 2 && (id.value === 0x18538067 || id.value === 0x1f43b675)) visit(payload, next, depth + 1);
        else if (id.value === 0xa3) {
          const flags = payload + vint(payload).length + 2;
          if (flags >= next) throw new Error('Invalid recorded WebM');
          // Firefox omits audio keyframe flags; mpv can skip the first cluster in Anki.
          media[flags] |= 0x80;
        }
        at = next;
      }
    }
    visit(0, media.length, 0);
    return media;
  }

  function encode(context, buffer, signal) {
    return new Promise((resolve, reject) => {
      const destination = context.createMediaStreamDestination();
      destination.channelCount = buffer.numberOfChannels;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(destination); // Only the recording receives the processed audio.
      const parts = [];
      let recorder, timer, bytes = 0, finished = false;
      function finish(error) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        try { if (recorder?.state === 'recording') recorder.stop(); } catch (_) { }
        try { source.stop(); } catch (_) { }
        source.disconnect();
        destination.stream.getTracks().forEach(track => track.stop());
        if (error) reject(error);
        else if (!bytes) reject(new Error('The processed recording is empty. Try recording again.'));
        else resolve(new Blob(parts, { type: mime }));
      }
      function abort() { finish(signal.reason); }
      if (signal.aborted) { abort(); return; }
      signal.addEventListener('abort', abort, { once: true });
      try {
        recorder = new MediaRecorder(destination.stream, { mimeType: mime, audioBitsPerSecond: 64000 });
        recorder.addEventListener('dataavailable', event => {
          if (finished || !event.data.size) return;
          bytes += event.data.size;
          if (bytes > maxBytes) finish(new Error('Audio exceeds the export limit. Choose a shorter range.'));
          else parts.push(event.data);
        });
        recorder.addEventListener('error', () => finish(new Error('Could not encode processed audio. Try recording again.')));
        source.addEventListener('ended', () => { if (!finished && recorder.state === 'recording') recorder.stop(); }, { once: true });
        recorder.addEventListener('stop', () => finish(), { once: true });
        timer = setTimeout(() => finish(new Error('Audio processing timed out. Keep this video tab active and try again.')), buffer.duration * 1000 + 5000);
        recorder.start(250);
        source.start(context.currentTime + .025);
      } catch (error) { finish(error); }
    });
  }

  async function process(context, recording, signal) {
    const raw = markKeyframes(new Uint8Array(await recording.arrayBuffer()));
    signal.throwIfAborted();
    let decoded;
    try { decoded = await context.decodeAudioData(raw.slice().buffer); }
    catch (_) { throw new Error('Could not decode the recorded audio. Try another segment or video.'); }
    signal.throwIfAborted();
    // Browsers capture mono or stereo; retain both channels if present.
    const channels = Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, channel) => decoded.getChannelData(channel));
    const { start, end, gain, quiet } = prepare(channels, decoded.sampleRate);
    if (quiet) return { blob: new Blob([raw], { type: mime }), quiet };
    const edited = context.createBuffer(channels.length, end - start, decoded.sampleRate);
    channels.forEach((samples, channel) => {
      const target = edited.getChannelData(channel);
      for (let i = 0; i < target.length; i++) target[i] = samples[start + i] * gain;
    });
    const encoded = await encode(context, edited, signal);
    return { blob: new Blob([markKeyframes(new Uint8Array(await encoded.arrayBuffer()))], { type: mime }), quiet };
  }

  globalThis.SubplayerAudioProcessing = { mime, maxBytes, prepare, process };
})();
