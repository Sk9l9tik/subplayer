'use strict';

(() => {
  const style = document.createElement('style');
  style.textContent = SubplayerStyles + SubplayerTranscriptStyles;
  document.head.prepend(style);
  const button = text => {
    const node = document.createElement('button');
    node.type = 'button'; node.className = 'button'; node.textContent = text;
    return node;
  };
  let tabId, version, timer, generation = 0;
  function send(cue) {
    if (!version) return;
    browser.tabs.sendMessage(tabId, { action: 'transcriptControl', version, start: cue.start, text: cue.text }).catch(() => {});
  }
  const renderer = SubplayerRenderer({ button });
  const view = SubplayerTranscript({ button, ...renderer })({ remote: { send, close: () => browser.sidebarAction.close() } });
  document.body.append(view.panel);
  let closeKey;
  browser.storage?.local.get('playerShortcuts').then(saved => { closeKey = saved.playerShortcuts?.close; });
  browser.storage?.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.playerShortcuts) closeKey = changes.playerShortcuts.newValue?.close;
  });
  window.addEventListener('keydown', event => {
    if (closeKey && event.key !== 'Escape' && SubplayerPreferences.shortcut(event) === closeKey) {
      event.preventDefault(); browser.sidebarAction.close();
    }
  }, true);

  // Only send the cue list when it changes. Also refresh while paused: a timed track can finish loading then.
  async function poll(epoch, open = false) {
    const data = await browser.tabs.sendMessage(tabId, { action: 'transcriptSnapshot', version, open }).catch(() => null);
    if (epoch !== generation) return;
    if (data?.version) {
      version = data.version;
      view.update(data);
    } else if (version || open) {
      version = null;
      view.reset();
    }
    timer = setTimeout(() => poll(epoch), data ? 250 : 1000);
  }
  async function connect() {
    const epoch = ++generation;
    clearTimeout(timer);
    version = null; view.reset();
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab || epoch !== generation) return;
    tabId = tab.id;
    poll(epoch, true);
  }
  browser.tabs.onActivated.addListener(async info => {
    const current = await browser.windows.getCurrent();
    if (info.windowId === current.id) connect();
  });
  browser.tabs.onUpdated.addListener((id, change) => {
    if (id === tabId && change.status === 'loading') connect();
  });
  // Firefox owns the outer width. Start with a compact 370 × 0.7 px column and honor splitter changes.
  let width = innerWidth;
  if (localStorage.sidebarResized) view.panel.classList.add('resized');
  window.addEventListener('resize', () => {
    if (width && innerWidth !== width) {
      view.panel.classList.add('resized');
      localStorage.sidebarResized = '1';
    }
    width = innerWidth;
    view.recenter();
  });
  connect();
})();
