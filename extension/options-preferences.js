'use strict';

globalThis.SubplayerOptionsPreferences = async function(t, report) {
  const prefs = SubplayerPreferences;
  const storage = browser.storage.local;
  const numbers = [...document.querySelectorAll('#general input[type=number]')];
  const saved = await storage.get(['playerShortcuts', ...numbers.map(input => input.name)]);
  for (const input of numbers) {
    const value = saved[input.name];
    if (Number.isInteger(value) && value >= 0 && value <= Number(input.max)) input.value = value;
    let previous = input.value;
    input.disabled = false;
    input.addEventListener('change', async () => {
      if (!input.reportValidity()) { input.value = previous; return; }
      input.disabled = true;
      try {
        await storage.set({ [input.name]: input.valueAsNumber });
        previous = input.value;
        report('Settings saved.');
      } catch (error) { input.value = previous; report(error.message, 'error'); }
      finally { input.disabled = false; }
    });
  }

  const keys = [...document.querySelectorAll('#shortcuts kbd')];
  const local = prefs.bindings(saved.playerShortcuts);
  const commands = await browser.commands?.getAll?.() || [];
  for (const key of keys) {
    const { command, action } = key.dataset;
    key.dataset.initial = key.textContent;
    const binding = command ? commands.find(item => item.name === command)?.shortcut ?? key.textContent : local[action];
    key.dataset.binding = binding;
    key.textContent = binding || '—';
    if (command && !browser.commands?.update) continue;
    const group = document.createElement('div'); group.className = 'keys';
    const edit = document.createElement('button'), reset = document.createElement('button');
    const label = key.previousElementSibling;
    label.id = 'label-' + (command || action);
    edit.setAttribute('aria-labelledby', label.id);
    reset.textContent = '↺'; reset.dataset.i18nAria = 'Restore shortcut';
    reset.setAttribute('aria-label', t('Restore shortcut'));
    key.replaceWith(group); edit.append(key); group.append(edit, reset);
    function cancel() {
      edit.setAttribute('aria-pressed', 'false');
      key.textContent = key.dataset.binding || '—';
    }
    async function change(binding, restoring = false) {
      cancel();
      if (binding && keys.some(other => other !== key && other.dataset.binding === binding)) {
        report('Shortcut already in use.', 'warning'); return;
      }
      edit.disabled = reset.disabled = true;
      try {
        if (command) {
          if (restoring) await browser.commands.reset(command);
          else await browser.commands.update({ name: command, shortcut: binding });
          const current = (await browser.commands.getAll()).find(item => item.name === command);
          if (current) binding = current.shortcut;
        } else {
          await storage.set({ playerShortcuts: { ...local, [action]: binding } });
          local[action] = binding;
        }
        key.dataset.binding = binding;
        report('Settings saved.');
      } catch (error) { report(error.message, 'error'); }
      finally { edit.disabled = reset.disabled = false; cancel(); }
    }
    reset.addEventListener('click', () => change(command ? key.dataset.initial : prefs.defaults[action], true));
    edit.addEventListener('blur', cancel);
    edit.addEventListener('click', () => {
      edit.focus(); edit.setAttribute('aria-pressed', 'true'); key.textContent = t('Press keys…');
    });
    edit.addEventListener('keydown', event => {
      if (edit.getAttribute('aria-pressed') !== 'true' || event.key === 'Tab') return;
      event.preventDefault();
      if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
      if (event.key === 'Escape') return cancel();
      if (event.key === 'Backspace') return change('');
      const binding = prefs.shortcut(event);
      if (!binding || !(event.altKey || event.ctrlKey || event.metaKey || /^F\d+$/.test(event.key))) {
        report('Use Ctrl, Alt or Command with a key, or a function key.', 'warning'); return;
      }
      change(binding);
    });
  }
};
