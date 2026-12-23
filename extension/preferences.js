'use strict';

// Page actions are scoped to the player or its open dialog. Browser-wide commands
// stay registered with Firefox so the native sidebar retains the user gesture.
globalThis.SubplayerPreferences = (() => {
  const defaults = {
    controls: 'Alt+Shift+O', import: '', previous: 'Left', next: 'Right', close: 'Escape',
    mine: '', quickExport: 'Ctrl+Shift+Enter', translate: '', submit: '',
    replay: '', record: '', download: ''
  };
  function shortcut(event) {
    if (event.isComposing || event.getModifierState?.('AltGraph')) return '';
    const key = /^(Key[A-Z]|Digit\d)$/.test(event.code) ? event.code.slice(-1) :
      event.key.length === 1 ? event.key.toUpperCase() : event.key.replace(/^Arrow/, '');
    if (!/^(?:[A-Z0-9]|F(?:[1-9]|1\d)|Enter|Escape|Left|Right|Up|Down|Home|End|PageUp|PageDown)$/.test(key)) return '';
    return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.metaKey && 'Command', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
  }
  function bindings(saved) {
    return Object.fromEntries(Object.entries(defaults).map(([id, value]) =>
      [id, typeof saved?.[id] === 'string' ? saved[id] : value]));
  }
  function padding(value, fallback) {
    return Number.isInteger(value) && value >= 0 && value <= 2000 ? value : fallback;
  }
  return { defaults, shortcut, bindings, padding };
})();
