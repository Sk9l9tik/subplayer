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
    'set up': ['set', 'setting', 'sets'], 'take off': ['take', 'took', 'taken', 'taking', 'takes'], 'turn on': ['turn', 'turned', 'turning', 'turns'], 'turn off': ['turn', 'turned', 'turning', 'turns'],
    'wake up': ['wake', 'woke', 'woken', 'waking', 'wakes'], 'work out': ['work', 'worked', 'working', 'works'], 'roll out': ['roll', 'rolled', 'rolling', 'rolls']
  }));

  const expressions = new Map();
  function register(type, phrases) {
    for (const phrase of phrases) expressions.set(phrase, { type });
  }
  register('Idiom', ['a piece of cake', 'break the ice', 'under the weather', 'once in a blue moon',
    'the last straw', 'out of the blue', 'on the same page', 'cost an arm and a leg', 'hit the nail on the head']);
  register('Fixed expression', ['as far as i know', 'as a matter of fact', 'for the time being', 'in other words',
    'at the end of the day', 'by the way', 'in the meantime', 'on the other hand', 'so far so good']);
  register('Conversational expression', ['you might as well', 'might as well', 'you know what i mean',
    'let me know', 'you never know', 'if you ask me', 'what do you mean', 'give me a break', 'no way']);
  for (const [forms, objects] of [
    ['make makes making made', ['a decision', 'a mistake', 'an effort', 'a difference', 'a choice']],
    ['take takes took taking taken', ['a break', 'a look', 'a chance', 'responsibility']],
    ['pay pays paid paying', ['attention', 'a visit']], ['keep keeps kept keeping', ['a promise', 'in mind']]
  ]) {
    for (const verb of forms.split(' ')) for (const object of objects) {
      expressions.set(verb + ' ' + object, { type: 'Collocation', lemma: forms.split(' ')[0] + ' ' + object });
    }
  }
  for (const [short, lemma] of Object.entries({
    gonna: 'going to', gotta: 'got to', wanna: 'want to', kinda: 'kind of', sorta: 'sort of',
    lemme: 'let me', gimme: 'give me', dunno: "don't know", "would've": 'would have',
    "should've": 'should have', "could've": 'could have', "might've": 'might have', "must've": 'must have'
  })) expressions.set(short, { type: 'Contraction', lemma });
  const objects = new Set('it them him her me us you this that these those'.split(' '));
  const separable = new Set(['turn off', 'turn on', 'pick up', 'put on', 'take off', 'set up', 'call off', 'bring up', 'look up', 'wake up', 'work out']);
  for (const [lemma, forms] of phrasalVerbs) {
    const particle = lemma.split(' ')[1];
    for (const verb of forms) {
      expressions.set(verb + ' ' + particle, { phrasal: true, lemma });
      if (separable.has(lemma)) for (const object of objects) {
        expressions.set(`${verb} ${object} ${particle}`, { phrasal: true, lemma });
      }
    }
  }
  const maxWords = Math.max(...Array.from(expressions.keys(), phrase => phrase.split(' ').length));
  function neighbor(node, direction) {
    const space = node[direction + 'Sibling'];
    if (space?.nodeType !== Node.TEXT_NODE || !/^[ \t]*$/.test(space.textContent)) return null;
    const adjacent = space[direction + 'Sibling'];
    return adjacent?.classList?.contains('word') ? adjacent : null;
  }
  // Search longest first, within a bounded run of words separated only by horizontal space.
  function recognize(word) {
    const words = [word];
    for (let i = 1; i < maxWords; i++) {
      const previous = neighbor(words[0], 'previous'), next = neighbor(words.at(-1), 'next');
      if (previous) words.unshift(previous);
      if (next) words.push(next);
      if (!previous && !next) break;
    }
    const clicked = words.indexOf(word);
    const tokens = words.map(node => node.textContent.toLowerCase().replace(/’/g, "'"));
    for (let length = Math.min(maxWords, words.length); length; length--) {
      for (let i = Math.max(0, clicked - length + 1); i <= clicked && i + length <= words.length; i++) {
        const match = expressions.get(tokens.slice(i, i + length).join(' '));
        if (match) return { ...match, words: words.slice(i, i + length) };
      }
    }
  }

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
      let isPhrase = false, phrasal = false, type = '';
      if (event.shiftKey && state.phraseStart && row.contains(state.phraseStart)) {
        let first = state.phraseStart, last = word;
        if (first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING) [first, last] = [last, first];
        const range = document.createRange(); range.setStartBefore(first); range.setEndAfter(last); selected = range.toString().trim();
        highlight = selected; selectedWords = Array.from(row.querySelectorAll('.word')).filter(node => range.intersectsNode(node));
        state.phraseStart = null; isPhrase = true;
      } else {
        state.phraseStart = word;
        const match = recognize(word);
        if (match) {
          selectedWords = match.words; type = match.type;
          const range = document.createRange(); range.setStartBefore(selectedWords[0]); range.setEndAfter(selectedWords[selectedWords.length - 1]);
          highlight = range.toString(); selected = match.lemma || highlight;
          phrasal = !!match.phrasal; state.phraseStart = null; isPhrase = true;
        }
        const previous = neighbor(word, 'previous');
        const next = neighbor(word, 'next');
        for (const [first, last] of isPhrase ? [] : [[previous, word], [word, next]]) {
          if (!first || !last || !/[a-z]$/i.test(first.textContent) || !/^[a-z]/i.test(last.textContent)) continue;
          const verb = first.textContent.toLowerCase(), particle = last.textContent.toLowerCase();
          if (!particles.has(particle)) continue;
          const preview = await send({ action: 'lookupPreview', word: verb + ' ' + particle, sentence }).catch(() => null);
          if (state.pendingClick !== click || state.lookupGeneration !== generation || state.disposed || !state.visible || !word.isConnected) return;
          const lemma = preview?.result?.phrasalLemma;
          if (!lemma) continue;
          selected = lemma; selectedWords = [first, last]; phrasal = true;
          const range = document.createRange(); range.setStartBefore(first); range.setEndAfter(last);
          highlight = range.toString().replace(/^[^a-z]+|[^a-z]+$/gi, '');
          state.phraseStart = null; isPhrase = true;
          break;
        }
      }
      showWord(state, selected, sentence, isPhrase || event.shiftKey, word, highlight, selectedWords, phrasal, type);
    });
    word.addEventListener('mouseenter', event => {
      if (!event.shiftKey && !event.altKey) {
        const match = recognize(word);
        if (match?.words.length > 1) {
          match.words.forEach(node => node.classList.add('expression-hover'));
          word.addEventListener('mouseleave', () => match.words.forEach(node => node.classList.remove('expression-hover')), { once: true });
        }
      }
      if (event.shiftKey && !event.altKey && !state.phraseStart && !state.caption.querySelector('.selected') && !row.querySelector('.selected')) {
        showWord(state, token, sentence, false, word);
      }
    });
  }
  return { bindWord };
};
