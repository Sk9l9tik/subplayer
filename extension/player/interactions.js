'use strict';

globalThis.SubplayerInteractions = function({ state, listen, position, savePosition, display }) {
  const { video, caption } = state;

  function measure() {
    const rect = video.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const box = caption.getBoundingClientRect();
    const lines = Array.from(caption.querySelectorAll('.caption-row .caption-line'), line => line.getBoundingClientRect());
    if (!lines.length) return null;
    const sx = rect.width / (parseFloat(state.root.style.width) || rect.width);
    const sy = rect.height / (parseFloat(state.root.style.height) || rect.height);
    // Start from the rendered offset: a long cue may have clamped a saved position.
    const [x, y] = caption.style.translate.split(/\s+/).map(parseFloat);
    return {
      rect, sx, sy, x: (x || 0) * sx, y: (y || 0) * sy,
      left: rect.left - Math.min(...lines.map(line => line.left)),
      right: rect.right - Math.max(...lines.map(line => line.right)),
      top: rect.top - box.top, bottom: rect.bottom - box.bottom
    };
  }
  function snap(value, min, max) {
    if (value <= min + 6) return min;
    if (value >= max - 6) return max;
    const center = (min + max) / 2;
    return Math.abs(value - center) <= 6 ? center : value;
  }
  function paint(press) {
    press.frame = null;
    if (state.disposed || state.press !== press) return;
    const { rect, sx, sy, x, y, left, right, top, bottom } = press.bounds;
    const dx = x + snap(press.dx, left, right);
    const dy = y + snap(press.dy, top, bottom);
    state.manual = Math.abs(dx) < 1 && Math.abs(dy) < 1 ? null : { x: dx / rect.width, y: dy / rect.height };
    caption.style.translate = state.manual ? `${dx / sx}px ${dy / sy}px` : '';
  }

  // Keep the pressed word alive through pointerup and its subsequent click.
  listen(caption, 'pointerdown', event => {
    const word = event.target.closest('.word');
    if (!word || event.button !== 0 || !event.isPrimary) return;
    event.stopPropagation();
    word.setPointerCapture(event.pointerId);
    state.press = { id: event.pointerId, drag: event.altKey, x: event.clientX, y: event.clientY };
    if (event.altKey) {
      event.preventDefault();
      state.press.bounds = measure();
      caption.classList.add('dragging');
    }
  });
  listen(caption, 'pointermove', event => {
    const press = state.press;
    if (!press?.bounds || press.released || press.id !== event.pointerId) return;
    press.dx = event.clientX - press.x;
    press.dy = event.clientY - press.y;
    if (press.frame == null) press.frame = requestAnimationFrame(() => paint(press));
  });
  function release(event) {
    const press = state.press;
    if (!press || press.released || (event.pointerId !== undefined && event.pointerId !== press.id)) return;
    press.released = true;
    caption.classList.remove('dragging');
    if (press.frame != null) {
      cancelAnimationFrame(press.frame);
      paint(press);
    }
    if (press.dx !== undefined && !state.disposed) {
      position(state);
      savePosition(state);
    }
    setTimeout(() => {
      if (state.press !== press || state.disposed) return;
      state.press = null;
      if (press.pending) display(state, ...press.pending);
    }, 0);
  }
  listen(caption, 'pointerup', release);
  listen(caption, 'lostpointercapture', release);
  listen(caption, 'pointercancel', release);
  listen(window, 'blur', release);
};
