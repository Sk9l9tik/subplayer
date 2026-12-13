"use strict";

(() => {
  const CHUNK_SIZE = 4096;
  const MAX_LINE_SIZE = 1 << 20;
  const cache = new WeakMap();
  const decoder = new TextDecoder();
  const recognizedFiles = new Set(["wiktionary.tsv", "simple.tsv", "cefr.tsv", "frequency.tsv", "index.tsv"]);
  const preferredPos = {
    determiners: new Set("a an the my your his her its our their this that these those some any no every each another".split(" ")),
    intensifiers: new Set("very so too really pretty quite rather extremely most more less fairly".split(" ")),
    verbs: new Set("to will would can could must should may might shall do does did don't i you we they he she let's doesn't didn't won't can't please".split(" "))
  };

  function splitItems(value) {
    return value ? value.split("\x1f").filter(Boolean) : [];
  }

  function bytesCompare(a, b) {
    const left = new TextEncoder().encode(a);
    const right = new TextEncoder().encode(b);
    const length = Math.min(left.length, right.length);
    for (let i = 0; i < length; i++) if (left[i] !== right[i]) return left[i] - right[i];
    return left.length - right.length;
  }

  async function readLine(blob, offset) {
    const size = blob.size;
    if (offset >= size) return null;
    let start = Math.max(0, Math.min(offset, size - 1));
    while (start > 0) {
      const from = Math.max(0, start - CHUNK_SIZE);
      const bytes = new Uint8Array(await blob.slice(from, start).arrayBuffer());
      const newline = bytes.lastIndexOf(10);
      if (newline >= 0) { start = from + newline + 1; break; }
      start = from;
    }
    if (start > 0 && start === offset) {
      const previous = new Uint8Array(await blob.slice(start - 1, start).arrayBuffer());
      if (previous[0] === 10) start = offset;
    }
    let end = start;
    const parts = [];
    while (end < size && end - start <= MAX_LINE_SIZE) {
      const bytes = new Uint8Array(await blob.slice(end, Math.min(size, end + CHUNK_SIZE)).arrayBuffer());
      const newline = bytes.indexOf(10);
      if (newline >= 0) {
        parts.push(bytes.subarray(0, newline));
        end += newline + 1;
        const line = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
        let at = 0;
        for (const part of parts) { line.set(part, at); at += part.length; }
        if (line.at(-1) === 13) return { text: decoder.decode(line.subarray(0, -1)), start, end };
        return { text: decoder.decode(line), start, end };
      }
      parts.push(bytes);
      end += bytes.length;
    }
    if (end - start > MAX_LINE_SIZE) throw new Error("EngHelper TSV line exceeds the 1 MiB limit");
    const line = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let at = 0;
    for (const part of parts) { line.set(part, at); at += part.length; }
    return { text: decoder.decode(line), start, end };
  }

  async function rowsFor(blob, key) {
    if (Array.isArray(blob)) {
      const rows = [];
      for (const source of blob) rows.push(...await rowsFor(source, key));
      return rows;
    }
    if (!blob || !key) return [];
    let low = 0, high = blob.size;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      const line = await readLine(blob, middle);
      if (!line || bytesCompare(line.text.split("\t", 1)[0], key) < 0) low = line ? line.end : high;
      else high = line.start;
    }
    let line = await readLine(blob, low);
    const rows = [];
    while (line && line.text.split("\t", 1)[0] === key) {
      rows.push(line.text.split("\t"));
      if (line.end <= low || line.end >= blob.size) break;
      low = line.end;
      line = await readLine(blob, low);
    }
    return rows;
  }

  function filesByName(files) {
    const names = new Map();
    for (const file of files || []) {
      const name = file?.name;
      if (!name || !(recognizedFiles.has(name) || /^eng-rus\.(?:ifo|idx(?:\.gz)?|dict)$/.test(name))) continue;
      if (names.has(name)) throw new Error(`Duplicate dictionary file: ${name}`);
      names.set(name, file);
    }
    return names;
  }

  async function countLines(blob) {
    if (!blob) return 0;
    let lines = 0;
    let hasData = false;
    for (let start = 0; start < blob.size; start += CHUNK_SIZE) {
      const bytes = new Uint8Array(await blob.slice(start, Math.min(blob.size, start + CHUNK_SIZE)).arrayBuffer());
      hasData ||= bytes.length > 0;
      for (const byte of bytes) if (byte === 10) lines++;
      if (start + bytes.length === blob.size && bytes.at(-1) !== 10) lines++;
    }
    return hasData ? lines : 0;
  }

  async function prepare(files) {
    const byName = filesByName(files);
    const required = ["wiktionary.tsv", "simple.tsv", "cefr.tsv", "frequency.tsv"];
    const missing = required.filter(name => !byName.has(name));
    if (!byName.size) throw new Error("No supported dictionary files selected");
    const lexFiles = {
      wiktionary: byName.get("wiktionary.tsv"), simple: byName.get("simple.tsv"),
      cefr: byName.get("cefr.tsv"), frequency: byName.get("frequency.tsv"), audio: byName.get("index.tsv")
    };
    const freeFiles = [...byName.entries()].filter(([name]) => /^eng-rus\.(?:ifo|idx(?:\.gz)?|dict)$/.test(name)).map(([, file]) => file);
    let freedict;
    if (freeFiles.length && globalThis.SubplayerFreeDict?.prepare) freedict = await globalThis.SubplayerFreeDict.prepare(freeFiles);
    const columns = { wiktionary: 9, simple: 4, cefr: 3, frequency: 2, audio: 2 };
    for (const [name, file] of Object.entries(lexFiles)) {
      if (!file) continue;
      const first = await readLine(file, 0);
      if (!first?.text || first.text.split("\t").length < columns[name]) throw new Error(`${name}.tsv is empty or malformed`);
    }
    const count = await countLines(lexFiles.wiktionary || lexFiles.simple || lexFiles.cefr || lexFiles.frequency || lexFiles.audio) || freedict?.meta?.wordcount || 0;
    const bundle = {
      format: "enghelper", name: "Dictionaries", count, files: lexFiles, sourceFiles: [...byName.values()],
      ...(freedict ? { freedict } : {}),
      warnings: missing.length ? [`Missing optional files: ${missing.join(", ")}`] : []
    };
    cache.set(bundle, new Map());
    return bundle;
  }

  function posPreference(prev) {
    if (preferredPos.determiners.has(prev)) return ["adjective", "noun"];
    if (preferredPos.intensifiers.has(prev)) return ["adjective", "adverb"];
    if (preferredPos.verbs.has(prev)) return ["verb"];
    return [];
  }

  function pick(rows, preferred) {
    for (const pos of preferred) {
      const row = rows.find(candidate => candidate.length >= 9 && candidate[1] === pos);
      if (row) return row;
    }
    return rows.find(row => row.length >= 9) || null;
  }

  function shortInflection(value, prev) {
    if (value.includes("simple past and past participle")) {
      const auxiliaries = new Set(["have", "has", "had", "having", "be", "been", "being", "is", "are", "was", "were", "am", "get", "got", "gets", "'s", "'ve", "'d", "i've", "we've", "they've", "you've"]);
      const participle = (posPreference(prev).length > 0 && posPreference(prev)[0] !== "verb") || auxiliaries.has(prev);
      return participle ? "past participle" : "past tense";
    }
    for (const [from, to] of [["present participle", "present participle"], ["past participle", "past participle"], ["third-person singular", "3rd person singular"], ["simple past", "past tense"], ["comparative", "comparative"], ["superlative", "superlative"], ["plural", "plural"]])
      if (value.includes(from)) return to;
    return value;
  }

  async function componentMeaning(bundle, part) {
    const simpleRows = await rowsFor(bundle.files.simple, part.toLowerCase());
    let text = "";
    const simple = simpleRows.find(row => row.length > 2 && splitItems(row[2]).length);
    if (simple) text = splitItems(simple[2])[0];
    if (!text) {
      const wikt = (await rowsFor(bundle.files.wiktionary, part.toLowerCase())).find(row => row.length >= 9 && !row[2] && splitItems(row[8]).length);
      if (wikt) text = splitItems(wikt[8])[0];
    }
    for (const end of [". ", "; "]) {
      const at = text.indexOf(end);
      if (at >= 0) text = text.slice(0, at);
    }
    text = text.replace(/\.+$/, "");
    if (text.length > 90) text = `${text.slice(0, 87).replace(/\s+\S*$/, "")}…`;
    return text;
  }

  async function rankOf(bundle, word) {
    const row = (await rowsFor(bundle.files.frequency, word))[0];
    const rank = row?.[1] ? Number.parseInt(row[1], 10) : Number.MAX_SAFE_INTEGER;
    return Number.isFinite(rank) ? rank : Number.MAX_SAFE_INTEGER;
  }

  async function levelOf(bundle, word, pos) {
    const sources = Array.isArray(bundle.files.cefr) ? bundle.files.cefr : [bundle.files.cefr];
    const rows = [];
    for (const source of sources) rows.push(await rowsFor(source, word));
    const match = rows.flat().find(row => row.length > 2 && row[1] === pos);
    if (match?.[2]) return match[2];
    for (const source of rows) {
      const level = source.map(row => row[2]).filter(Boolean).sort()[0];
      if (level) return level;
    }
    return "";
  }

  async function freeLookup(bundle, word) {
    if (!globalThis.SubplayerFreeDict?.lookup) return null;
    for (const source of Array.isArray(bundle.freedict) ? bundle.freedict : [bundle.freedict]) {
      if (!source) continue;
      const result = await globalThis.SubplayerFreeDict.lookup(source, word);
      if (result) return result;
    }
    return null;
  }

  async function lookup(bundle, rawWord, sentence = "") {
    if (!bundle?.files || typeof rawWord !== "string") return null;
    const word = rawWord.toLowerCase();
    if (!word) return null;
    let memo = cache.get(bundle);
    if (!memo) { memo = new Map(); cache.set(bundle, memo); }
    const memoKey = `${word}\0${sentence}`;
    if (memo.has(memoKey)) return memo.get(memoKey);
    const words = sentence.toLowerCase().match(/[\p{L}\p{N}'-]+/gu) || [];
    const lookupWords = word.match(/[\p{L}\p{N}'-]+/gu) || [];
    let wordIndex = -1;
    for (let i = 0; lookupWords.length && i <= words.length - lookupWords.length; i++) {
      if (lookupWords.every((part, offset) => words[i + offset] === part)) { wordIndex = i; break; }
    }
    const prev = wordIndex > 0 ? words[wordIndex - 1] : "";
    let key = word;
    let rows = await rowsFor(bundle.files.wiktionary, key);
    let freeEntry = await freeLookup(bundle, word);
    let usedHeadword = "";
    if (rows.length === 0) {
      usedHeadword = freeEntry?.headword || "";
      if (usedHeadword) { key = usedHeadword.toLowerCase(); rows = await rowsFor(bundle.files.wiktionary, key); }
    }
    const info = {
      word: rawWord, headword: "", lemma: rows.length ? key : (usedHeadword || key), pos: "", inflection: "", level: "", levelEstimated: false,
      labels: [], forms: [], synonyms: [], components: [], definition: "", example: "", glosses: [], translation: "", ipa: "", senses: []
    };
    const preferred = posPreference(prev);
    if (rows.length) {
      const phraseVerb = word.includes(" ") && rows.find(candidate => candidate[1] === "verb");
      if (phraseVerb) info.phrasalLemma = phraseVerb[2] || word;
      let row = phraseVerb || pick(rows, preferred);
      if (row) {
        if (row[2]) {
          info.inflection = shortInflection(row[3], prev);
          info.lemma = row[2];
          const lemmaRows = (await rowsFor(bundle.files.wiktionary, info.lemma.toLowerCase())).filter(candidate => candidate.length >= 9 && !candidate[2]);
          if (lemmaRows.length) row = pick(lemmaRows, [row[1]]) || row;
        }
        info.pos = row[1];
        info.headword = info.lemma;
        if (!row[2]) {
          info.labels = row[4] ? row[4].split(",").filter(Boolean) : [];
          info.forms = splitItems(row[5]).filter(form => form !== "-");
          info.synonyms = splitItems(row[6]);
          info.glosses = splitItems(row[8]);
          info.components = await Promise.all(splitItems(row[7]).map(async part => ({ part, meaning: await componentMeaning(bundle, part) })));
        }
      }
    }
    for (const row of await rowsFor(bundle.files.simple, info.lemma.toLowerCase())) {
      if (row.length > 3 && (!info.pos || row[1] === info.pos)) {
        if (!info.pos) info.pos = row[1];
        info.definition = splitItems(row[2])[0] || "";
        if (info.definition.endsWith(",") || info.definition.endsWith(";")) info.definition = info.definition.slice(0, -1) + ".";
        info.example = row[3];
        break;
      }
    }
    if (!rows.length && !info.definition && !freeEntry) {
      memo.set(memoKey, null);
      if (memo.size > 128) memo.delete(memo.keys().next().value);
      return null;
    }
    info.level = await levelOf(bundle, info.lemma.toLowerCase(), info.pos);
    if (!info.level && info.lemma.toLowerCase() !== key) info.level = await levelOf(bundle, key, info.pos);
    if (!info.level && (rows.length || info.definition)) {
      const rank = Math.min(await rankOf(bundle, info.lemma.toLowerCase()), await rankOf(bundle, key));
      info.level = rank <= 5000 ? "B2" : rank <= 10000 ? "C1" : "C2";
      info.levelEstimated = true;
    }
    const free = freeEntry || await freeLookup(bundle, info.lemma || word);
    if (free) { info.ipa = free.ipa || ""; info.senses = free.senses || []; info.translation = info.senses.find(sense => sense.translations?.length)?.translations?.[0] || ""; }
    if (!info.headword) info.headword = info.lemma;
    info.audioUrl = (await rowsFor(bundle.files.audio, word))[0]?.[1] || (await rowsFor(bundle.files.audio, info.lemma.toLowerCase()))[0]?.[1] || "";
    memo.set(memoKey, info);
    if (memo.size > 128) memo.delete(memo.keys().next().value);
    return info;
  }

  globalThis.SubplayerEngHelper = { prepare, lookup };
})();
