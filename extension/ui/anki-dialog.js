'use strict';

globalThis.SubplayerAnkiDialog = function({ session, MAX_TEXT, button, layoutDialog, mountDialog, closeDialog, send, setStatus }) {
  function sourceContext(time) {
    const seconds = Math.max(0, Number(time) || 0), whole = Math.floor(seconds);
    const stamp = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map(value => String(value).padStart(2, '0')).join(':');
    const url = new URL(location.href);
    if (/^(www\.|m\.)?youtube\.com$/.test(url.hostname) || url.hostname === 'youtu.be') url.searchParams.set('t', whole + 's');
    else if (/^https?:$/.test(url.protocol)) url.hash = 't=' + seconds.toFixed(3);
    return { source: (document.title || location.hostname) + ' · ' + stamp, url: url.href };
  }
  function openPanel(state, context, result, lookup) {
    state.lookupGeneration++;
    const panel = document.createElement('form'); panel.className = 'panel'; panel.setAttribute('aria-label', 'Anki Export');
    const title = document.createElement('h2'); title.textContent = 'Anki Export'; panel.append(title);
    const values = { word: context.word, translation: result.translation || '', sentence: state.audioClip?.sentence || context.sentence, definition: result.definition || '', sentenceTranslation: result.sentenceTranslation || '', ...sourceContext(context.time ?? state.video.currentTime), tags: '' };
    const fields = {}, edited = new Set(), manuallySized = new WeakSet();
    const maxTextareaHeight = Math.min(240, Math.max(64, Math.floor(window.innerHeight * 0.3)));
    const fitTextarea = input => {
      if (manuallySized.has(input)) return;
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight + 2, maxTextareaHeight) + 'px';
    };
    const extra = document.createElement('details'), summary = document.createElement('summary');
    extra.className = 'extra-fields'; summary.textContent = 'Additional fields'; extra.append(summary);
    extra.addEventListener('toggle', () => {
      if (extra.open) extra.querySelectorAll('textarea').forEach(fitTextarea);
      layoutDialog(state, panel);
    });
    for (const name of Object.keys(values)) {
      const label = document.createElement('label'); label.textContent = name; label.dataset.field = name;
      const input = document.createElement(['sentence', 'definition', 'translation', 'sentenceTranslation'].includes(name) ? 'textarea' : 'input');
      input.name = name; input.value = String(values[name]).slice(0, MAX_TEXT); label.append(input);
      if (input.tagName === 'TEXTAREA') {
        input.rows = 1;
        input.addEventListener('pointerdown', () => manuallySized.add(input), { once: true });
      }
      (['definition', 'source', 'url', 'tags'].includes(name) ? extra : panel).append(label); fields[name] = input;
      input.addEventListener('input', () => edited.add(name));
    }
    const picture = document.createElement('input'); picture.type = 'checkbox'; picture.checked = true;
    const pictureLabel = document.createElement('label'); pictureLabel.className = 'picture-option'; pictureLabel.append(picture, document.createTextNode('Attach screenshot (if available)')); panel.append(pictureLabel);
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status');
    const actions = document.createElement('div'); actions.className = 'actions';
    const save = button('Export'), cancel = button('Cancel'); save.type = 'submit'; save.classList.add('primary');
    const clip = state.audioClip;
    // Freeze the paused frame and caption geometry before audio recording seeks the video.
    const frame = captureFrame(state);
    const preview = document.createElement('details'), heading = document.createElement('summary');
    const image = document.createElement('img'); image.alt = 'Anki screenshot';
    const output = document.createElement('div');
    preview.className = 'screenshot-preview'; heading.textContent = 'Preview'; preview.append(heading, output);
    if (frame) panel.append(preview);
    let attachment;
    function getPicture() {
      const word = fields.word.value === context.word ? context.highlight : fields.word.value;
      return attachment ??= screenshot(frame, fields.sentence.value.slice(0, MAX_TEXT), word);
    }
    function updatePreview() {
      if (state.dialog !== panel) return;
      preview.hidden = !picture.checked;
      if (preview.open && picture.checked) {
        const data = getPicture();
        if (data) {
          image.src = 'data:image/jpeg;base64,' + data;
          if (!image.isConnected) output.replaceChildren(image);
        } else output.textContent = 'Screenshot unavailable';
      }
      layoutDialog(state, panel);
    }
    panel.refreshScreenshot = () => {
      attachment = null;
      if (preview.open && picture.checked) updatePreview();
    };
    image.addEventListener('load', () => { if (state.dialog === panel) layoutDialog(state, panel); });
    preview.addEventListener('toggle', updatePreview);
    picture.addEventListener('change', updatePreview);
    fields.word.addEventListener('input', panel.refreshScreenshot);
    fields.sentence.addEventListener('input', panel.refreshScreenshot);
    let translationGeneration = 0, translatedSentence = context.sentence, translationTimer;
    clip.onSentenceChange = sentence => {
      fields.sentence.value = sentence.slice(0, MAX_TEXT); edited.add('sentence'); fitTextarea(fields.sentence);
      panel.refreshScreenshot();
      if (sentence === translatedSentence) return;
      translatedSentence = sentence; fields.sentenceTranslation.value = ''; edited.delete('sentenceTranslation');
      clearTimeout(translationTimer);
      const generation = ++translationGeneration;
      translationTimer = setTimeout(() => {
        if (state.disposed || state.dialog !== panel || generation !== translationGeneration) return;
        send({ action: 'lookup', word: context.word, sentence }).then(response => {
          if (state.disposed || state.dialog !== panel || generation !== translationGeneration) return;
          if (response?.ok && response.result?.sentenceTranslation) {
            if (!edited.has('sentenceTranslation')) {
              fields.sentenceTranslation.value = String(response.result.sentenceTranslation).slice(0, MAX_TEXT);
              fitTextarea(fields.sentenceTranslation);
            }
          } else message.textContent = 'Sentence translation unavailable; edit manually';
        }).catch(() => {
          if (!state.disposed && state.dialog === panel && generation === translationGeneration) message.textContent = 'Sentence translation unavailable; edit manually';
        });
      }, 160);
    };
    cancel.addEventListener('click', () => closeDialog(state));
    actions.append(cancel, save); panel.append(clip.node, extra, message, actions); mountDialog(state, panel);
    Object.values(fields).filter(input => input.tagName === 'TEXTAREA' && !extra.contains(input)).forEach(fitTextarea);
    layoutDialog(state, panel);
    fields.sentence.focus();
    if (clip.sentence !== context.sentence) clip.onSentenceChange(clip.sentence);
    clip.record().catch(error => {
      if (state.dialog === panel) message.textContent = String(error.message || error).slice(0, MAX_TEXT);
    });
    lookup.then(response => {
      if (state.disposed || state.dialog !== panel || save.disabled) return;
      const found = response && response.ok && response.result;
      if (!found || typeof found !== 'object') { message.textContent = response && response.error || 'Lookup failed; fields can be edited manually'; return; }
      for (const name of ['definition', 'translation']) {
        if (!edited.has(name) && found[name]) {
          fields[name].value = String(found[name]).slice(0, MAX_TEXT);
          if (fields[name].tagName === 'TEXTAREA' && !extra.contains(fields[name])) fitTextarea(fields[name]);
        }
      }
      if (!translationGeneration && !edited.has('sentenceTranslation') && found.sentenceTranslation) {
        fields.sentenceTranslation.value = String(found.sentenceTranslation).slice(0, MAX_TEXT);
        fitTextarea(fields.sentenceTranslation);
      }
      if (found.warning) message.textContent = 'Warning: ' + String(found.warning).slice(0, MAX_TEXT);
      layoutDialog(state, panel);
    }).catch(error => {
      if (!state.disposed && state.dialog === panel && !save.disabled) message.textContent = String(error.message || error).slice(0, MAX_TEXT);
    });
    panel.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      if (clip.busy || clip.required) { message.textContent = clip.busy ? 'Wait for the audio segment to finish' : 'Record the selected audio range before exporting'; return; }
      save.disabled = true; message.textContent = 'Exporting…';
      const data = { action: 'export' };
      if (clip.data) data.videoAudio = clip.data;
      for (const name of Object.keys(fields)) data[name] = fields[name].value.slice(0, MAX_TEXT);
      data.tags = fields.tags.value.split(',').map(tag => tag.trim()).filter(Boolean);
      if (picture.checked) {
        data.picture = getPicture();
        if (!data.picture) { message.textContent = 'Screenshot unavailable; export was not sent'; save.disabled = false; return; }
      }
      try {
        const response = await send(data);
        if (state.disposed || state.dialog !== panel) return;
        message.textContent = response && response.ok ? 'Exported' : response && response.error || 'Export failed'; setStatus(state, message.textContent);
        if (response && response.ok) closeDialog(state);
      } catch (error) { if (state.dialog === panel) message.textContent = String(error.message || error).slice(0, MAX_TEXT); }
      finally { if (state.dialog === panel) save.disabled = false; }
    });
  }
  function captureFrame({ video, caption }) {
    try {
      if (!video.videoWidth || !video.videoHeight) return null;
      const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const videoRect = video.getBoundingClientRect(), rect = caption.getBoundingClientRect();
      const scaleX = canvas.width / (videoRect.width || canvas.width), scaleY = canvas.height / (videoRect.height || canvas.height);
      const lineHeight = (Number.parseFloat(getComputedStyle(caption).lineHeight) || 20) * scaleY;
      return {
        canvas, lineHeight,
        centerX: rect.width ? (rect.left + rect.width / 2 - videoRect.left) * scaleX : canvas.width / 2,
        centerY: rect.height ? (rect.top + rect.height / 2 - videoRect.top) * scaleY : canvas.height * .8,
        cropWidth: Math.min(canvas.width, Math.max(lineHeight * 8, rect.width * scaleX + lineHeight * 6)),
        cropHeight: Math.min(canvas.height, Math.max(lineHeight * 5, rect.height * scaleY + lineHeight * 4))
      };
    } catch (_) { return null; }
  }
  function screenshot(frame, sentence, word) {
    if (!frame) return null;
    try {
      const { canvas: source, centerX, centerY, lineHeight } = frame;
      const full = session.screenshotMode === 'full';
      const sourceWidth = full ? source.width : frame.cropWidth;
      const scale = full ? 1 : Math.min(1, 800 / sourceWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      const context = canvas.getContext('2d'); if (!context) return null;
      const size = Math.max(16, Math.round(Math.min(canvas.width / 32, lineHeight * scale * 1.35)));
      const paddingX = Math.max(12, Math.round(size * .9)), paddingY = Math.max(8, Math.round(size * .55));
      const maxTextWidth = Math.max(1, canvas.width - paddingX * 2);
      const tokens = String(sentence || '').trim().split(/\s+/).filter(Boolean);
      context.font = `600 ${size}px system-ui,sans-serif`;
      const lines = [];
      let line = [];
      for (const token of tokens) {
        if (line.length && context.measureText([...line, token].join(' ')).width > maxTextWidth) {
          lines.push(line); line = [];
        }
        line.push(token);
      }
      if (line.length) lines.push(line);
      const textLineHeight = Math.ceil(size * 1.55);
      const boxHeight = lines.length * textLineHeight + paddingY * 2;
      const sourceHeight = full ? source.height : Math.min(source.height, Math.max(frame.cropHeight, boxHeight / scale));
      canvas.height = Math.max(1, Math.round(sourceHeight * scale));
      context.font = `600 ${size}px system-ui,sans-serif`;
      const cropX = Math.max(0, Math.min(source.width - sourceWidth, centerX - sourceWidth / 2));
      const cropY = Math.max(0, Math.min(source.height - sourceHeight, centerY - sourceHeight / 2));
      context.drawImage(source, cropX, cropY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
      if (lines.length) {
        const boxWidth = Math.min(canvas.width, Math.max(...lines.map(items => context.measureText(items.join(' ')).width)) + paddingX * 2);
        const x = Math.max(0, Math.min(canvas.width - boxWidth, (full ? centerX : canvas.width / 2) - boxWidth / 2));
        const y = Math.max(0, Math.min(canvas.height - boxHeight, (full ? centerY : canvas.height / 2) - boxHeight / 2));
        context.fillStyle = 'rgba(0,0,0,.82)'; context.fillRect(x, y, boxWidth, boxHeight);
        const phrase = String(word || '').toLowerCase().match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
        const clean = token => (token.toLowerCase().match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/u) || [''])[0];
        const normalized = tokens.map(clean);
        let phraseStart = -1;
        if (phrase.length) phraseStart = normalized.findIndex((_, index) => phrase.every((part, offset) => normalized[index + offset] === part));
        let tokenIndex = 0;
        lines.forEach((items, index) => {
          const text = items.join(' '), textWidth = context.measureText(text).width;
          const left = x + (boxWidth - textWidth) / 2;
          const baseline = Math.round(y + paddingY + index * textLineHeight + size);
          context.fillStyle = '#fff'; context.fillText(text, left, baseline);
          const start = Math.max(0, phraseStart - tokenIndex), end = Math.min(items.length, phraseStart + phrase.length - tokenIndex);
          if (phraseStart >= 0 && end > start) {
            const prefix = start ? items.slice(0, start).join(' ') + ' ' : '';
            const barX = Math.round(left + context.measureText(prefix).width);
            const barY = baseline + Math.ceil(size * .26);
            const width = Math.round(left + context.measureText(items.slice(0, end).join(' ')).width) - barX;
            const thickness = Math.max(4, Math.round(size * .2));
            context.fillStyle = '#000'; context.fillRect(barX - 1, barY - 1, width + 2, thickness + 2);
            context.fillStyle = '#ffef00'; context.fillRect(barX, barY, width, thickness);
          }
          tokenIndex += items.length;
        });
      }
      for (const quality of [.94, .84, .72]) {
        const image = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        if (image && image.length <= 700 * 1024) return image;
      }
      return null;
    } catch (_) { return null; }
  }
  return { openPanel, captureFrame, screenshot, sourceContext };
};
