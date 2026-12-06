"use strict";

(() => {
  const urls = {
    freedict: "https://download.freedict.org/dictionaries/eng-rus/2025.11.23/freedict-eng-rus-2025.11.23.stardict.tar.xz",
    kaikki: "https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl",
    simple: "https://kaikki.org/dictionary/downloads/simple/simple-extract.jsonl.gz",
    cefr: [
      "https://raw.githubusercontent.com/openlanguageprofiles/olp-en-cefrj/master/cefrj-vocabulary-profile-1.5.csv",
      "https://raw.githubusercontent.com/openlanguageprofiles/olp-en-cefrj/master/octanove-vocabulary-profile-c1c2-1.0.csv"
    ],
    frequency: "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt"
  };
  const sep = "\x1f";
  const posNames = { adj: "adjective", adv: "adverb", prep: "preposition", conj: "conjunction", pron: "pronoun", det: "determiner", intj: "interjection", num: "numeral", abbrev: "abbreviation", prep_phrase: "phrase", contraction: "contraction" };
  const skipPos = new Set(["name", "character", "symbol", "hard-redirect", "punct", "romanization"]);
  const styleTags = ["formal", "informal", "colloquial", "slang", "vulgar", "offensive", "derogatory", "humorous", "literary", "poetic", "archaic", "dated", "obsolete", "rare", "euphemistic", "childish", "Internet", "jargon", "technical"];
  const oddTags = new Set(["dialectal", "obsolete", "archaic", "nonstandard", "misspelling", "rare", "pronunciation-spelling", "eye-dialect"]);
  const skipFormTags = new Set(["table-tags", "inflection-template", "class", "romanization", "alternative", "canonical", "archaic", "obsolete", "dialectal"]);
  const componentTemplates = new Set(["af", "affix", "suffix", "prefix", "compound", "confix", "surf"]);
  const clean = text => text.replaceAll(sep, " ").replace(/\s+/gu, " ").trim();
  const posName = pos => posNames[pos] || pos;
  const hasTag = (tags, set) => (tags || []).some(tag => set.has(tag));

  function components(entry) {
    for (const template of entry.etymology_templates || []) {
      const args = template.args || {};
      if (args[1] !== "en") continue;
      let kind = template.name;
      let parts = Object.keys(args).filter(key => /^\d+$/.test(key) && key !== "1").sort((a, b) => Number(a) - Number(b)).map(key => args[key]);
      if (kind === "ety") {
        if (![":af", ":affix", ":compound", ":suffix", ":prefix"].includes(parts[0])) continue;
        kind = parts.shift().slice(1);
      } else if (!componentTemplates.has(kind)) continue;
      parts = parts.map(part => part.split("<")[0].trim());
      if (kind === "suffix") parts = parts.map((part, index) => index ? "-" + part.replace(/^-+/, "") : part);
      if (kind === "prefix") parts = parts.map((part, index) => index < parts.length - 1 ? part.replace(/-+$/, "") + "-" : part);
      if (parts.length >= 2 && parts.every(part => part && !part.includes(":"))) return parts;
    }
    return [];
  }

  function wiktionaryLines(entry) {
    if (!entry.word || skipPos.has(entry.pos)) return [];
    const key = entry.word.toLowerCase(), pos = posName(entry.pos);
    const senses = entry.senses || [];
    const lines = [];
    for (const sense of senses) {
      if (!sense.tags?.includes("form-of") || hasTag(sense.tags, oddTags) || !sense.form_of?.length) continue;
      const lemma = sense.form_of[0].word || "";
      const gloss = (sense.glosses || [""]).at(-1);
      const at = gloss.lastIndexOf(" of ");
      if (lemma && lemma.toLowerCase() !== key) lines.push([key, pos, clean(lemma), at >= 0 ? clean(gloss.slice(0, at)) : "", "", "", "", "", ""].join("\t"));
    }
    const real = senses.filter(sense => !sense.tags?.includes("form-of") && sense.glosses?.length);
    if (!real.length) return lines;
    const labels = styleTags.filter(tag => real[0].tags?.includes(tag));
    const forms = [...new Set((entry.forms || []).filter(form => form.form && form.form.toLowerCase() !== key && !hasTag(form.tags, skipFormTags)).map(form => form.form))];
    const synonyms = [...new Set([...(entry.synonyms || []).filter(synonym => !("sense" in synonym)), ...(real[0].synonyms || [])]
      .filter(synonym => synonym.word && synonym.word.toLowerCase() !== key && !("source" in synonym) && !hasTag(synonym.tags, oddTags)).map(synonym => synonym.word))];
    lines.push([key, pos, "", "", labels.join(","), forms.slice(0, 4).map(clean).join(sep), synonyms.slice(0, 4).map(clean).join(sep), components(entry).map(clean).join(sep), real.slice(0, 3).map(sense => [...clean(sense.glosses.at(-1))].slice(0, 250).join("")).join(sep)].join("\t"));
    return lines;
  }

  function simpleLine(entry) {
    if (!entry.word || skipPos.has(entry.pos)) return "";
    const senses = (entry.senses || []).filter(sense => sense.glosses?.length && !sense.tags?.includes("form-of"));
    if (!senses.length) return "";
    const example = (senses[0].examples || []).find(item => item.text)?.text || "";
    return [entry.word.toLowerCase(), posName(entry.pos), senses.slice(0, 3).map(sense => clean(sense.glosses.at(-1))).join(sep), clean(example)].join("\t");
  }

  function accentRank(sound) {
    if (hasTag(sound.tags, new Set(["US", "General-American", "California", "New-York", "Canada"]))) return 0;
    if (hasTag(sound.tags, new Set(["UK", "Received-Pronunciation", "Southern-England", "England"]))) return 1;
    return 2;
  }

  function csvRows(text) {
    const rows = [], row = [];
    let field = "", quoted = false;
    for (let i = 0; i <= text.length; i++) {
      const char = text[i];
      if (char === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (char === "," || char === "\n" || char === undefined)) {
        row.push(field.replace(/\r$/, "")); field = "";
        if (char !== ",") { if (row.some(Boolean)) rows.push(row.splice(0)); else row.length = 0; }
      } else field += char;
    }
    if (quoted) throw new Error("Malformed CEFR CSV");
    return rows;
  }

  async function* jsonLines(stream, onBytes = () => {}) {
    const reader = stream.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
    let pending = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
        if (!done) onBytes(value.byteLength);
        let from = 0, end;
        while ((end = pending.indexOf("\n", from)) !== -1) {
          const line = pending.slice(from, end).trim();
          if (line) yield JSON.parse(line);
          from = end + 1;
        }
        pending = pending.slice(from);
        if (pending.length > 16 * 1024 * 1024) throw new Error("Dictionary JSONL record exceeds 16 MiB");
        if (done) { if (pending.trim()) yield JSON.parse(pending); break; }
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }

  async function staging() {
    const name = `subplayer-dictionary-install-${Date.now()}-${Math.random()}`;
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("lines");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    let sequence = 0, batch = [];
    async function flush() {
      if (!batch.length) return;
      const rows = batch; batch = [];
      await new Promise((resolve, reject) => {
        const tx = db.transaction("lines", "readwrite"), store = tx.objectStore("lines");
        for (const [key, value] of rows) store.put(value, key);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error("Dictionary staging failed"));
      });
    }
    return {
      async add(type, line, rank = 0) {
        const word = line.split("\t", 1)[0];
        // Hex UTF-8 keys preserve the reference script's bytewise, stable sort.
        const key = Array.from(new TextEncoder().encode(word), byte => byte.toString(16).padStart(2, "0")).join("");
        batch.push([[type, key, rank, sequence++], line]);
        if (batch.length >= 2000) await flush();
      },
      async file(type, name, unique = false, signal) {
        await flush();
        const parts = [];
        await new Promise((resolve, reject) => {
          const tx = db.transaction("lines"), request = tx.objectStore("lines").openCursor(IDBKeyRange.bound([type], [type + "\0"]));
          let text = "", lastWord = "";
          request.onsuccess = () => {
            if (signal?.aborted) { tx.abort(); return; }
            const cursor = request.result;
            if (!cursor) { if (text) parts.push(new Blob([text])); return; }
            const word = cursor.key[1];
            if (!unique || word !== lastWord) text += cursor.value + "\n";
            lastWord = word;
            if (text.length >= 1024 * 1024) { parts.push(new Blob([text])); text = ""; }
            cursor.continue();
          };
          tx.oncomplete = resolve;
          tx.onabort = () => reject(signal?.reason || tx.error || new Error("Dictionary sorting failed"));
        });
        return new File(parts, name);
      },
      close() { db.close(); indexedDB.deleteDatabase(name); }
    };
  }

  function untar(bytes) {
    const files = [], decoder = new TextDecoder();
    for (let at = 0; at + 512 <= bytes.length;) {
      const header = bytes.subarray(at, at + 512);
      if (header.every(byte => byte === 0)) break;
      const name = decoder.decode(header.subarray(0, 100)).split("\0")[0].split("/").at(-1);
      const size = Number.parseInt(decoder.decode(header.subarray(124, 136)).replace(/\0/g, "").trim(), 8);
      if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > bytes.length) throw new Error("Malformed FreeDict tar archive");
      if (/^eng-rus\.(?:ifo|idx(?:\.gz)?|dict)$/.test(name)) files.push(new File([bytes.subarray(at + 512, at + 512 + size)], name));
      at += 512 + Math.ceil(size / 512) * 512;
    }
    if (files.length !== 3) throw new Error("FreeDict archive is missing dictionary files");
    return files;
  }

  async function download(onProgress = () => {}, signal) {
    const stage = await staging();
    const cleanup = () => stage.close();
    globalThis.addEventListener?.("pagehide", cleanup, { once: true });
    async function request(url) {
      signal?.throwIfAborted();
      const response = await fetch(url, { signal });
      if (!response.ok || !response.body) throw new Error(`Dictionary download failed: ${response.status} (${url})`);
      return response;
    }
    try {
      onProgress("eng-rus");
      const archive = await request(urls.freedict);
      const reader = new globalThis["xz-decompress"].XzReadableStream(archive.body).getReader();
      const chunks = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 512 * 1024 * 1024) throw new Error("FreeDict archive exceeds 512 MiB");
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      const files = untar(new Uint8Array(await new Blob(chunks).arrayBuffer()));
      onProgress("cefr.tsv");
      for (const url of urls.cefr) {
        const rows = csvRows(await (await request(url)).text());
        const headers = rows.shift() || [], wordAt = headers.indexOf("headword"), posAt = headers.indexOf("pos"), levelAt = headers.indexOf("CEFR");
        if (wordAt < 0 || posAt < 0 || levelAt < 0) throw new Error("Invalid CEFR CSV columns");
        for (const row of rows) {
          const level = row[levelAt]?.trim();
          for (const word of new Set((row[wordAt] || "").split("/").map(word => word.trim().toLowerCase()))) {
            if (word && level) await stage.add("cefr", [word, row[posAt].trim(), level].join("\t"));
          }
        }
      }
      onProgress("frequency.tsv");
      let rank = 0;
      for (const line of (await (await request(urls.frequency)).text()).split(/\r?\n/).filter(Boolean)) await stage.add("frequency", `${line.split(" ")[0]}\t${++rank}`);
      onProgress("simple.tsv");
      const simpleBytes = new Uint8Array(await (await request(urls.simple)).arrayBuffer());
      let simpleStream = new Blob([simpleBytes]).stream();
      if (simpleBytes[0] === 31 && simpleBytes[1] === 139) simpleStream = simpleStream.pipeThrough(new DecompressionStream("gzip"));
      for await (const entry of jsonLines(simpleStream)) {
        const line = simpleLine(entry);
        if (line) await stage.add("simple", line);
      }
      let bytes = 0, reported = 0;
      onProgress("wiktionary.tsv + audio/index.tsv: 0 MiB");
      for await (const entry of jsonLines((await request(urls.kaikki)).body, size => {
        bytes += size;
        if (bytes - reported >= 10 * 1024 * 1024) { reported = bytes; onProgress(`wiktionary.tsv + audio/index.tsv: ${Math.floor(bytes / 1024 / 1024)} MiB`); }
      })) {
        signal?.throwIfAborted();
        if (entry.lang_code !== "en") continue;
        for (const line of wiktionaryLines(entry)) await stage.add("wiktionary", line);
        if (entry.word) for (const sound of entry.sounds || []) {
          if (sound.mp3_url) await stage.add("audio", `${entry.word.toLowerCase()}\t${sound.mp3_url}`, accentRank(sound));
        }
      }
      onProgress("Sorting dictionaries…");
      for (const type of ["cefr", "frequency", "simple", "wiktionary", "audio"]) {
        signal?.throwIfAborted();
        const file = await stage.file(type, type === "audio" ? "index.tsv" : `${type}.tsv`, type === "audio", signal);
        if (!file.size) throw new Error(`Downloaded dictionary is empty: ${file.name}`);
        files.push(file);
      }
      return files;
    } finally {
      globalThis.removeEventListener?.("pagehide", cleanup);
      stage.close();
    }
  }

  globalThis.SubplayerDictionaryInstaller = { download, urls, wiktionaryLines, simpleLine, components, accentRank, csvRows, jsonLines, untar };
})();
