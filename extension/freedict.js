"use strict";

(() => {
  const MAX_INDEX_BYTES = 64 * 1024 * 1024;
  const MAX_ENTRIES = 2_000_000;
  const MAX_ARTICLE_BYTES = 1024 * 1024;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const irregular = new Map(Object.entries({
    fell: "fall", fallen: "fall", got: "get", gotten: "get", gave: "give", given: "give",
    went: "go", gone: "go", came: "come", took: "take", taken: "take", made: "make",
    ran: "run", broke: "break", broken: "break", brought: "bring", threw: "throw", thrown: "throw",
    held: "hold", kept: "keep", left: "leave", stood: "stand", sat: "sit", woke: "wake",
    woken: "wake", wore: "wear", worn: "wear", blew: "blow", blown: "blow", drew: "draw",
    drawn: "draw", drove: "drive", driven: "drive", ate: "eat", eaten: "eat", found: "find",
    fought: "fight", grew: "grow", grown: "grow", hung: "hang", laid: "lay", led: "lead",
    lit: "light", paid: "pay", rode: "ride", ridden: "ride", rose: "rise", risen: "rise",
    saw: "see", seen: "see", sold: "sell", sent: "send", shook: "shake", shaken: "shake",
    shot: "shoot", spoke: "speak", spoken: "speak", stuck: "stick", struck: "strike",
    swore: "swear", sworn: "swear", told: "tell", thought: "think", tore: "tear", torn: "tear",
    wound: "wind", won: "win", wrote: "write", written: "write", did: "do", done: "do",
    knew: "know", known: "know", caught: "catch", bought: "buy", built: "build", dug: "dig",
    fed: "feed", felt: "feel", flew: "fly", flown: "fly", forgot: "forget", heard: "hear",
    hid: "hide", hidden: "hide", meant: "mean", met: "meet", slept: "sleep", spent: "spend",
    swept: "sweep", was: "be", were: "be", been: "be", is: "be", are: "be", am: "be",
    has: "have", had: "have", does: "do", would: "will", could: "can", might: "may"
  }));
  const particles = new Set("up down out off on in over away back along through around about apart for into forward after across by".split(" "));

  function stripPunctuation(value) {
    return value.replace(/^[^\p{L}\p{N}'-]+|[^\p{L}\p{N}'-]+$/gu, "");
  }

  function normalize(value) {
    return stripPunctuation(String(value ?? "").replace(/[‘’ʼ´`]/g, "'").trim()).toLocaleLowerCase("en-US").replace(/^'+|'+$/g, "");
  }

  function uncontracted(word) {
    const irregularForms = { "won't": "will", "can't": "can", "shan't": "shall", "ain't": "be" };
    if (irregularForms[word]) return irregularForms[word];
    for (const suffix of ["n't", "'m", "'re", "'ve", "'ll", "'d", "'s"]) {
      if (word.length > suffix.length && word.endsWith(suffix)) return word.slice(0, -suffix.length);
    }
    return "";
  }

  function baseForms(word) {
    const out = [word];
    const suffixes = [["'s", ""], ["ies", "y"], ["ied", "y"], ["ier", "y"], ["iest", "y"], ["ily", "y"], ["ly", ""], ["es", ""], ["s", ""], ["ed", ""], ["ed", "e"], ["d", ""], ["ing", ""], ["ing", "e"], ["er", ""], ["est", ""], ["ness", ""]];
    for (const [suffix, replacement] of suffixes) {
      if (word.length <= suffix.length + 1 || !word.endsWith(suffix)) continue;
      const base = word.slice(0, -suffix.length);
      out.push(base + replacement);
      if (!replacement && base.length > 2 && base.at(-1) === base.at(-2)) out.push(base.slice(0, -1));
    }
    return [...new Set(out)];
  }

  function findFile(files, extension) {
    return files.find(file => String(file.name).toLowerCase().endsWith(extension));
  }

  async function bytesOf(blob, limit = MAX_INDEX_BYTES) {
    if (!blob || !Number.isSafeInteger(blob.size) || blob.size > limit) throw new Error("Invalid or oversized StarDict file");
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function decompressGzip(blob) {
    if (typeof DecompressionStream !== "function") throw new Error("Gzip decompression is unavailable in this browser");
    const stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
    const reader = stream.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_INDEX_BYTES) {
          await reader.cancel();
          throw new Error("StarDict index exceeds 64 MiB");
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const output = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    return output;
  }

  function parseIndex(bytes, dictSize, expectedWordCount) {
    if (!bytes.length || bytes.length > MAX_INDEX_BYTES) throw new Error("Invalid StarDict index size");
    const entries = [];
    let position = 0;
    while (position < bytes.length) {
      let end = position;
      while (end < bytes.length && bytes[end] !== 0) end++;
      if (end === position || end === bytes.length || end + 9 > bytes.length) throw new Error("Malformed StarDict index record");
      if (end - position > 256) throw new Error("StarDict headword is too long");
      const key = normalize(decoder.decode(bytes.subarray(position, end)));
      const view = new DataView(bytes.buffer, bytes.byteOffset + end + 1, 8);
      const offset = view.getUint32(0, false), size = view.getUint32(4, false);
      if (!key || size > MAX_ARTICLE_BYTES || offset + size > dictSize) throw new Error("StarDict index points outside the dictionary");
      entries.push({ key, offset, size });
      if (entries.length > MAX_ENTRIES) throw new Error("StarDict has too many index entries");
      position = end + 9;
    }
    if (expectedWordCount !== null && expectedWordCount !== entries.length) throw new Error("StarDict word count does not match its index");
    entries.sort((a, b) => a.key.localeCompare(b.key, "en"));
    return entries;
  }

  async function prepare(inputFiles) {
    const files = Array.from(inputFiles || []).filter(file => file && typeof file.name === "string");
    const infoFile = findFile(files, ".ifo");
    const dictFile = findFile(files, ".dict");
    const compressedIndex = findFile(files, ".idx.gz");
    const plainIndex = findFile(files, ".idx");
    if (!infoFile || !dictFile || (!compressedIndex && !plainIndex)) throw new Error("Select a StarDict .ifo, .idx or .idx.gz, and .dict file");
    if (dictFile.size > 2 * 1024 * 1024 * 1024) throw new Error("StarDict dictionary exceeds 2 GiB");
    const infoText = decoder.decode(await bytesOf(infoFile, 64 * 1024));
    const meta = {};
    for (const line of infoText.split(/\r?\n/)) {
      const divider = line.indexOf("=");
      if (divider > 0) meta[line.slice(0, divider).trim()] = line.slice(divider + 1).trim();
    }
    if (meta.sametypesequence !== "h") throw new Error("Only StarDict HTML dictionaries (sametypesequence=h) are supported");
    const expectedWordCount = meta.wordcount === undefined ? null : Number(meta.wordcount);
    if (expectedWordCount !== null && (!Number.isInteger(expectedWordCount) || expectedWordCount < 1 || expectedWordCount > MAX_ENTRIES)) throw new Error("Invalid StarDict wordcount");
    const indexBlob = compressedIndex || plainIndex;
    const indexBytes = compressedIndex ? await decompressGzip(indexBlob) : await bytesOf(indexBlob);
    if (meta.idxfilesize !== undefined && Number(meta.idxfilesize) !== indexBytes.length) throw new Error("StarDict idxfilesize does not match its index");
    const entries = parseIndex(indexBytes, dictFile.size, expectedWordCount);
    return {
      format: "stardict-h",
      meta: { bookname: meta.bookname || dictFile.name.replace(/\.dict$/i, ""), wordcount: entries.length },
      entries,
      dict: dictFile
    };
  }

  function htmlText(node) {
    return node.nodeValue.replace(/\[\[([^\]]+)\]\]/g, (_match, content) => content.split("|").at(-1)).trim();
  }

  function parseArticle(html, entry) {
    const document = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
    const stack = [];
    const groups = [];
    const firstSense = entry.senses.length;
    let outerLi = 0;
    let pos = "";
    const addTranslation = (sense, value) => {
      const plain = value.replace(/\u0301/g, "");
      if (!sense.translations.some(existing => existing.replace(/\u0301/g, "") === plain)) sense.translations.push(value);
    };
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = htmlText(node);
        if (!value || /^[\s/,;.]+$/.test(value)) return;
        const fonts = stack.filter(element => element.tagName === "FONT");
        const font = fonts.at(-1);
        const grammar = font?.classList.contains("grammar") || false;
        const gray = !grammar && font?.getAttribute("color")?.toLowerCase() === "gray";
        const divDepth = stack.filter(element => element.tagName === "DIV").length;
        if (gray) {
          if (!entry.ipa) entry.ipa = `/${value}/`;
        } else if (grammar) {
          pos = value;
        } else if (stack.at(-1)?.tagName === "DIV" && divDepth >= 2) {
          const senses = entry.senses;
          if (senses.length === firstSense || senses.at(-1).pos !== pos) {
            senses.push({ pos, definition: "", translations: [] });
            groups.push(0);
          }
          const group = groups.at(-1);
          if (group !== 0 && senses.at(-1).translations.length === 0) {
            while (groups.length >= 2 && groups.at(-2) === group && senses.at(-2).translations.length === 0) {
              senses[senses.length - 2].definition += ` ${senses.at(-1).definition}`;
              senses.pop(); groups.pop();
            }
          }
          addTranslation(senses.at(-1), value);
        } else {
          const nested = stack.filter(element => element.tagName === "LI").length >= 2;
          entry.senses.push({ pos, definition: value, translations: [] });
          groups.push(nested ? outerLi : 0);
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.tagName === "LI" && stack.every(element => element.tagName !== "LI")) outerLi++;
      stack.push(node);
      for (const child of node.childNodes) visit(child);
      stack.pop();
    }
    for (const child of document.body.childNodes) visit(child);
  }

  function lowerBound(entries, key) {
    let low = 0, high = entries.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (entries[middle].key.localeCompare(key, "en") < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  async function readEntry(bundle, key) {
    const start = lowerBound(bundle.entries, key);
    if (bundle.entries[start]?.key !== key) return null;
    const result = { word: key, headword: key, ipa: "", senses: [] };
    for (let index = start; index < bundle.entries.length && bundle.entries[index].key === key; index++) {
      const record = bundle.entries[index];
      if (record.size === 0) continue;
      const buffer = await bundle.dict.slice(record.offset, record.offset + record.size).arrayBuffer();
      if (buffer.byteLength !== record.size) continue;
      parseArticle(decoder.decode(buffer), result);
    }
    return result.senses.length ? result : null;
  }

  async function lookup(bundle, rawWord) {
    if (!bundle || bundle.format !== "stardict-h" || !Array.isArray(bundle.entries) || !bundle.dict || typeof bundle.dict.slice !== "function") throw new Error("Invalid prepared FreeDict bundle");
    const word = normalize(rawWord);
    if (!word) return null;
    const candidates = [word, uncontracted(word)].filter(Boolean);
    for (const candidate of candidates) {
      const forms = [candidate];
      if (irregular.has(candidate)) forms.push(irregular.get(candidate));
      forms.push(...baseForms(candidate));
      for (const form of [...new Set(forms)]) {
        const entry = await readEntry(bundle, form);
        if (entry) return entry;
      }
    }
    return null;
  }

  async function lookupPhrasal(bundle, rawWord, nextWords) {
    const word = normalize(rawWord);
    if (!word || !Array.isArray(nextWords) || !nextWords.length) return null;
    const particle = normalize(nextWords[0]);
    if (!particles.has(particle)) return null;
    const bases = baseForms(word);
    if (irregular.has(word)) bases.unshift(irregular.get(word));
    for (let count = Math.min(nextWords.length, 2); count > 0; count--) {
      const tail = nextWords.slice(0, count).map(normalize);
      if (tail.some(item => !item || !particles.has(item) && count === 1)) continue;
      for (const base of bases) {
        const entry = await readEntry(bundle, `${base} ${tail.join(" ")}`);
        if (entry) return { entry, consumed: count };
      }
    }
    return null;
  }

  globalThis.SubplayerFreeDict = { prepare, lookup, lookupPhrasal, normalize };
})();
