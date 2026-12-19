'use strict';

globalThis.SubplayerSelection = function({ states, send, showWord }) {
  const particles = new Set('about across after ahead along around aside away back by down forward in into off on out over through together under up'.split(' '));
  const phrasalVerbs = new Map(Object.entries({
    'turn out': ['turn', 'turned', 'turning', 'turns'],
    'end up': ['end', 'ends', 'ended', 'ending'], 'eat up': ['eat', 'eats', 'ate', 'eaten', 'eating'],
    'stick out': ['stick', 'sticks', 'stuck', 'sticking'],
    'break down': ['break', 'broke', 'broken', 'breaking', 'breaks'], 'bring up': ['bring', 'brought', 'bringing', 'brings'],
    'call off': ['call', 'called', 'calling', 'calls'], 'carry on': ['carry', 'carried', 'carrying', 'carries'],
    'come back': ['come', 'came', 'coming', 'comes'], 'come in': ['come', 'came', 'coming', 'comes'], 'come out': ['come', 'came', 'coming', 'comes'],
    'find out': ['find', 'found', 'finding', 'finds'], 'get along': ['get', 'got', 'gotten', 'getting', 'gets'], 'get back': ['get', 'got', 'gotten', 'getting', 'gets'],
    'get up': ['get', 'got', 'gotten', 'getting', 'gets'], 'give up': ['give', 'gave', 'given', 'giving', 'gives'],
    'go on': ['go', 'went', 'gone', 'going', 'goes'], 'go out': ['go', 'went', 'gone', 'going', 'goes'], 'grow up': ['grow', 'grew', 'grown', 'growing', 'grows'],
    'look after': ['look', 'looked', 'looking', 'looks'], 'look for': ['look', 'looked', 'looking', 'looks'], 'look up': ['look', 'looked', 'looking', 'looks'],
    'pick up': ['pick', 'picked', 'picking', 'picks'], 'put on': ['put', 'putting', 'puts'], 'run away': ['run', 'ran', 'running', 'runs'],
    'set up': ['set', 'setting', 'sets'], 'take off': ['take', 'took', 'taken', 'taking', 'takes'], 'turn on': ['turn', 'turned', 'turning', 'turns'],
    'wake up': ['wake', 'woke', 'woken', 'waking', 'wakes'], 'work out': ['work', 'worked', 'working', 'works'], 'roll out': ['roll', 'rolled', 'rolling', 'rolls']
  }));

  function bindWord(state, word, token, sentence, row) {
    word.addEventListener('click', async event => {
      event.preventDefault(); event.stopPropagation();
      if (Array.from(states).some(other => other.dialog?.classList.contains('panel'))) return;
      if (event.altKey || state.press?.drag) return;
      const click = state.pendingClick = { started: performance.now() };
      const generation = state.lookupGeneration;
      let selected = token;
      let highlight = selected;
      let selectedWords = [word];
      let isPhrase = false, phrasal = false;
      if (event.shiftKey && state.phraseStart && row.contains(state.phraseStart)) {
        let first = state.phraseStart, last = word;
        if (first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING) [first, last] = [last, first];
        const range = document.createRange(); range.setStartBefore(first); range.setEndAfter(last); selected = range.toString().trim();
        highlight = selected; selectedWords = Array.from(row.querySelectorAll('.word')).filter(node => range.intersectsNode(node));
        state.phraseStart = null; isPhrase = true;
      } else {
        state.phraseStart = word;
        const neighbor = (node, direction) => {
          const sibling = node[direction + 'Sibling'];
          if (sibling?.nodeType === Node.TEXT_NODE && /^[ \t]*$/.test(sibling.textContent)) {
            const adjacent = sibling[direction + 'Sibling'];
            return adjacent?.nodeType === Node.ELEMENT_NODE && adjacent.classList.contains('word') ? adjacent : null;
          }
          return null;
        };
        const previous = neighbor(word, 'previous');
        const next = neighbor(word, 'next');
        for (const [first, last] of [[previous, word], [word, next]]) {
          if (!first || !last || !/[a-z]$/i.test(first.textContent) || !/^[a-z]/i.test(last.textContent)) continue;
          const verb = first.textContent.toLowerCase(), particle = last.textContent.toLowerCase();
          if (!particles.has(particle)) continue;
          let lemma = Array.from(phrasalVerbs).find(([phrase, forms]) => forms.includes(verb) && phrase.endsWith(' ' + particle))?.[0];
          if (!lemma) {
            const preview = await send({ action: 'lookupPreview', word: verb + ' ' + particle, sentence }).catch(() => null);
            if (state.pendingClick !== click || state.lookupGeneration !== generation || state.disposed || !state.visible) return;
            lemma = preview?.result?.phrasalLemma;
          }
          if (!lemma) continue;
          selected = lemma; selectedWords = [first, last]; phrasal = true;
          const range = document.createRange(); range.setStartBefore(first); range.setEndAfter(last);
          highlight = range.toString().replace(/^[^a-z]+|[^a-z]+$/gi, '');
          state.phraseStart = null; isPhrase = true;
          break;
        }
      }
      showWord(state, selected, sentence, isPhrase || event.shiftKey, word, highlight, selectedWords, phrasal);
    });
    word.addEventListener('mouseenter', event => {
      if (event.shiftKey && !event.altKey && !state.phraseStart && !state.caption.querySelector('.selected')) {
        showWord(state, token, sentence, false, word);
      }
    });
  }
  return { bindWord };
};
