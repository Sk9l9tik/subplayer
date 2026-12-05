"use strict";

(() => {
  const MAX_BYTES = 32 * 1024 * 1024;
  const TEXT_FIELDS = ["word", "definition", "translation", "ipa", "level", "pos", "example", "inflection"];
  const LIST_FIELDS = ["synonyms", "forms", "labels", "glosses"];
  const normalize = word => word.trim().toLowerCase();
  function text(value, field, limit = 8192) {
    if (value === undefined) return "";
    if (typeof value !== "string" || value.length > limit) throw new Error(`Invalid dictionary field: ${field}`);
    return value;
  }
  function list(value, field) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 256) throw new Error(`Invalid dictionary list: ${field}`);
    return value.map(item => text(item, field));
  }
  function entry(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid dictionary entry");
    const result = {};
    for (const field of TEXT_FIELDS) result[field] = text(value[field], field, field === "word" ? 256 : 8192);
    result.word = result.word.trim();
    if (!result.word) throw new Error("Dictionary word is required");
    for (const field of LIST_FIELDS) result[field] = list(value[field], field);
    for (const field of ["senses", "components"]) {
      if (value[field] !== undefined && (!Array.isArray(value[field]) || value[field].length > 256)) throw new Error(`Invalid dictionary list: ${field}`);
    }
    result.senses = (value.senses || []).map(sense => {
      if (!sense || typeof sense !== "object") throw new Error("Invalid dictionary sense");
      return { pos: text(sense.pos, "pos"), definition: text(sense.definition, "definition"), translations: list(sense.translations, "translations") };
    });
    result.components = (value.components || []).map(component => {
      if (!component || typeof component !== "object") throw new Error("Invalid dictionary component");
      return { part: text(component.part, "part"), meaning: text(component.meaning, "meaning") };
    });
    result.audio = text(value.audio, "audio", 512 * 1024);
    if (result.audio && (result.audio.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(result.audio))) throw new Error("Dictionary audio must be base64 MP3 data");
    result.key = normalize(result.word);
    result.formKeys = result.forms.map(normalize).filter(Boolean);
    return result;
  }
  function parse(source, name) {
    if (new TextEncoder().encode(source).length > MAX_BYTES) throw new Error("Dictionary exceeds 32 MiB");
    source = source.replace(/^\uFEFF/, "");
    let values;
    if (/\.json$/i.test(name)) {
      values = JSON.parse(source);
      if (!Array.isArray(values)) throw new Error("Dictionary JSON must be an array of entries");
    } else if (/\.tsv$/i.test(name)) {
      const lines = source.split(/\r?\n/);
      const headers = lines.shift().split("\t");
      if (!headers.includes("word") || new Set(headers).size !== headers.length || headers.some(field => ![...TEXT_FIELDS, ...LIST_FIELDS].includes(field))) throw new Error("TSV requires a word header and supported, unique column names");
      values = lines.filter(line => line.trim()).map((line, index) => {
        const columns = line.split("\t");
        if (columns.length !== headers.length) throw new Error(`Wrong column count on TSV row ${index + 2}`);
        const value = {};
        headers.forEach((field, i) => { value[field] = LIST_FIELDS.includes(field) ? columns[i].split("|").map(item => item.trim()).filter(Boolean) : columns[i]; });
        return value;
      });
    } else throw new Error("Choose a .json or .tsv dictionary");
    if (!values.length || values.length > 100000) throw new Error("Dictionary must contain 1–100000 entries");
    const entries = values.map(entry);
    if (new Set(entries.map(item => item.key)).size !== entries.length) throw new Error("Dictionary contains duplicate words (case-insensitive)");
    return entries;
  }
  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("subplayer-dictionary", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("entries", { keyPath: "key" }).createIndex("forms", "formKeys", { multiEntry: true });
        db.createObjectStore("meta");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function read(store, key, index) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(store);
        const table = tx.objectStore(store);
        const request = (index ? table.index(index) : table).get(key);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || new Error("Dictionary read failed"));
      });
    } finally { db.close(); }
  }
  async function replace(entries, name) {
    const db = await open();
    const meta = { name, count: entries.length };
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["entries", "meta"], "readwrite");
        const table = tx.objectStore("entries");
        table.clear();
        entries.forEach(item => table.add(item));
        tx.objectStore("meta").put(meta, "current");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error("Dictionary import failed; previous dictionary retained"));
      });
    } finally { db.close(); }
    await browser.storage.local.set({ dictionaryRevision: Date.now() + ":" + Math.random() });
    return meta;
  }
  globalThis.SubplayerDictionary = {
    parse,
    async importFile(file) {
      if (file.size > MAX_BYTES) throw new Error("Dictionary exceeds 32 MiB");
      return replace(parse(await file.text(), file.name), file.name);
    },
    clear: () => replace([], ""),
    status: async () => await read("meta", "current") || { name: "", count: 0 },
    async lookup(word) {
      const key = normalize(word);
      return await read("entries", key) || await read("entries", key, "forms") || null;
    }
  };
})();
