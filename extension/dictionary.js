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
  let nativeData;
  async function replace(entries, name, bundle) {
    const previous = await read("meta", "current");
    if (bundle === undefined) bundle = await read("meta", "enghelper");
    const customCount = entries ? entries.length : previous?.customCount ?? (previous?.mode === "enghelper" ? 0 : previous?.count || 0);
    const customName = entries ? name : previous?.customName ?? (previous?.mode === "enghelper" ? "" : previous?.name || "");
    const db = await open();
    const revision = Date.now() + ":" + Math.random();
    const meta = bundle ? {
      name: bundle.name, count: bundle.count + customCount, mode: "enghelper", revision, warnings: bundle.warnings || [],
      customCount, customName,
      files: (bundle.sourceFiles || Object.values(bundle.files).filter(Boolean)).map(file => ({ name: file.name === "index.tsv" ? "audio/index.tsv" : file.name, size: file.size }))
        .concat(customCount ? [{ name: customName, size: null }] : [])
    } : { name, count: customCount };
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["entries", "meta"], "readwrite");
        const table = tx.objectStore("entries");
        if (entries) {
          table.clear();
          entries.forEach(item => table.add(item));
        }
        tx.objectStore("meta").put(meta, "current");
        if (bundle) tx.objectStore("meta").put(bundle, "enghelper");
        else tx.objectStore("meta").delete("enghelper");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error("Dictionary import failed; previous dictionary retained"));
      });
    } finally { db.close(); }
    nativeData = null;
    await browser.storage.local.set({ dictionaryRevision: revision });
    return meta;
  }
  const legacy = {
    parse,
    async importFile(file) {
      if (/^(?:wiktionary|simple|cefr|frequency|index)\.tsv$|^eng-rus\.(?:ifo|idx(?:\.gz)?|dict)$/.test(file.name)) return this.importEngHelperFiles([file]);
      if (file.size > MAX_BYTES) throw new Error("Dictionary exceeds 32 MiB");
      return replace(parse(await file.text(), file.name), file.name);
    },
    async importFiles(files, type = "auto") {
      files = Array.from(files);
      if (!files.length) throw new Error("Choose dictionary files first.");
      if (["wiktionary", "simple", "cefr", "frequency", "audio"].includes(type)) {
        if (files.length !== 1) throw new Error("Select one TSV file for this dictionary type");
        return this.importEngHelperFiles([new File([files[0]], type === "audio" ? "index.tsv" : `${type}.tsv`)]);
      }
      if (type === "freedict") {
        files = files.map(file => {
          const extension = file.name.match(/\.(ifo|idx(?:\.gz)?|dict)$/i)?.[1];
          if (!extension) throw new Error("Select StarDict .ifo, .idx or .idx.gz, and .dict files");
          return new File([file], `eng-rus.${extension.toLowerCase()}`);
        });
      }
      if (type === "freedict" || files.length > 1) return this.importEngHelperFiles(files);
      return this.importFile(files[0]);
    },
    async importEngHelperFiles(files) {
      const previous = await read("meta", "enghelper");
      const sources = new Map((previous?.sourceFiles || Object.values(previous?.files || {}).filter(Boolean)).map(file => [file.name, file]));
      for (const file of files) {
        if (file.name === "eng-rus.idx") sources.delete("eng-rus.idx.gz");
        if (file.name === "eng-rus.idx.gz") sources.delete("eng-rus.idx");
        sources.set(file.name, file);
      }
      const bundle = await SubplayerEngHelper.prepare([...sources.values()]);
      if (!bundle.freedict && previous?.freedict) bundle.freedict = previous.freedict;
      return replace(null, bundle.name, bundle);
    },
    async installDefaults(onProgress, signal) {
      const previous = await read("meta", "enghelper");
      const files = await SubplayerDictionaryInstaller.download(onProgress, signal);
      const retainedAudio = (previous?.sourceFiles || Object.values(previous?.files || {}).filter(Boolean)).find(file => file.name === "index.tsv");
      if (retainedAudio) files.push(retainedAudio);
      signal?.throwIfAborted();
      const bundle = await SubplayerEngHelper.prepare(files);
      signal?.throwIfAborted();
      return replace([], bundle.name, bundle);
    },
    clear: () => replace([], "", null),
    status: async () => await read("meta", "current") || { name: "", count: 0 },
    async lookup(word, sentence = "") {
      const meta = await read("meta", "current");
      const key = normalize(word);
      const custom = await read("entries", key) || await read("entries", key, "forms");
      if (custom) return custom;
      if (meta?.mode === "enghelper") {
        if (nativeData?.revision !== meta.revision) nativeData = { revision: meta.revision, bundle: await read("meta", "enghelper") };
        return SubplayerEngHelper.lookup(nativeData.bundle, word, sentence);
      }
      return null;
    }
  };

  const types = ["custom", "wiktionary", "simple", "cefr", "frequency", "freedict", "audio"];
  const nativeNames = { wiktionary: "wiktionary.tsv", simple: "simple.tsv", cefr: "cefr.tsv", frequency: "frequency.tsv", audio: "index.tsv" };
  function descriptor(id, type, name, data, priority = 0) {
    const files = data.bundle?.sourceFiles || [];
    return {
      id, type, name, enabled: true, priority, count: data.entries?.length ?? data.bundle?.count ?? 0,
      files: files.map(file => ({ name: file.name === "index.tsv" ? "audio/index.tsv" : file.name, size: file.size }))
    };
  }
  async function allEntries() {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("entries"), request = tx.objectStore("entries").getAll();
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  async function sourceState() {
    const registry = await read("meta", "sources"), current = await legacy.status();
    const state = { registry, current, sources: registry ? registry.sources.slice() : [], writes: new Map(), deletes: [] };
    if (registry) return state;
    const bundle = await read("meta", "enghelper");
    if (bundle) {
      for (const type of types.filter(type => type !== "custom")) {
        const files = (bundle.sourceFiles || Object.values(bundle.files).filter(Boolean)).filter(file => type === "freedict" ? /^eng-rus\./.test(file.name) : file.name === nativeNames[type]);
        if (!files.length) continue;
        const prepared = await SubplayerEngHelper.prepare(files), id = "legacy:" + type;
        const data = { bundle: prepared };
        state.sources.push(descriptor(id, type, type === "freedict" ? "FreeDict eng-rus" : nativeNames[type], data));
        state.writes.set(id, data);
      }
    }
    const entries = await allEntries();
    if (entries.length) {
      const id = "legacy:custom", data = { entries };
      state.sources.push(descriptor(id, "custom", current.customName || current.name, data));
      state.writes.set(id, data);
    }
    return state;
  }
  async function saveSources(state) {
    const revision = Date.now() + ":" + Math.random();
    const active = state.sources.filter(source => source.enabled);
    const meta = {
      name: "Dictionaries", mode: "managed", revision, count: active.reduce((sum, source) => sum + source.count, 0),
      files: state.sources.flatMap(source => source.files.length ? source.files : [{ name: source.name, size: null }]), warnings: []
    };
    const db = await open();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["entries", "meta"], "readwrite"), store = tx.objectStore("meta");
        const check = store.get("sources"), current = store.get("current");
        current.onsuccess = () => {
          if (check.result?.revision !== state.registry?.revision || current.result?.revision !== state.current?.revision) { tx.abort(); return; }
          for (const [id, data] of state.writes) store.put(data, "source:" + id);
          for (const id of state.deletes) store.delete("source:" + id);
          store.put({ revision, sources: state.sources }, "sources");
          store.put(meta, "current");
          store.delete("enghelper");
          tx.objectStore("entries").clear();
        };
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error("Dictionaries changed in another tab; reopen the manager and try again."));
      });
    } finally { db.close(); }
    nativeData = null;
    await browser.storage.local.set({ dictionaryRevision: revision });
    return meta;
  }
  async function prepareSource(files, type) {
    if (!types.includes(type)) throw new Error("Choose a supported dictionary type");
    files = Array.from(files);
    if (!files.length) throw new Error("Choose dictionary files first.");
    if (type === "custom") {
      if (files.length !== 1) throw new Error("Select one JSON or headered TSV dictionary");
      if (files[0].size > MAX_BYTES) throw new Error("Dictionary exceeds 32 MiB");
      return { entries: parse(await files[0].text(), files[0].name) };
    }
    if (type === "freedict") {
      files = files.map(file => {
        const extension = file.name.match(/\.(ifo|idx(?:\.gz)?|dict)$/i)?.[1];
        if (!extension) throw new Error("Select StarDict .ifo, .idx or .idx.gz, and .dict files");
        return new File([file], "eng-rus." + extension.toLowerCase());
      });
    } else {
      if (files.length !== 1) throw new Error("Select one TSV file for this dictionary type");
      files = [new File([files[0]], nativeNames[type])];
    }
    return { bundle: await SubplayerEngHelper.prepare(files) };
  }
  async function importManaged(files, type = "auto") {
    files = Array.from(files);
    if (!files.length) throw new Error("Choose dictionary files first.");
    const state = await sourceState();
    if (type === "auto") {
      if (files.length === 1 && !Object.values(nativeNames).includes(files[0].name) && !/^eng-rus\./.test(files[0].name)) type = "custom";
      else {
        for (const nativeType of types.filter(type => type !== "custom")) {
          const selected = files.filter(file => nativeType === "freedict" ? /^eng-rus\./.test(file.name) : file.name === nativeNames[nativeType]);
          if (!selected.length) continue;
          const data = await prepareSource(selected, nativeType), id = "legacy:" + nativeType;
          state.sources = state.sources.filter(source => source.id !== id);
          state.sources.push(descriptor(id, nativeType, nativeType === "freedict" ? "FreeDict eng-rus" : nativeNames[nativeType], data));
          state.writes.set(id, data);
        }
        if (!state.writes.size) throw new Error("No supported dictionary files selected");
        return saveSources(state);
      }
    }
    const data = await prepareSource(files, type), id = "legacy:" + type;
    state.sources = state.sources.filter(source => source.id !== id);
    state.sources.push(descriptor(id, type, files[0].name, data));
    state.writes.set(id, data);
    return saveSources(state);
  }
  async function managedLookup(registry, word, sentence) {
    if (nativeData?.revision !== registry.revision) {
      const bundle = { files: {}, freedict: [] }, custom = [];
      const sources = registry.sources.filter(source => source.enabled).sort((a, b) => b.priority - a.priority);
      for (const source of sources) {
        const data = await read("meta", "source:" + source.id);
        if (data?.entries) {
          const entries = new Map(), forms = new Map();
          for (const item of data.entries) { entries.set(item.key, item); for (const form of item.formKeys) if (!forms.has(form) || item.key < forms.get(form).key) forms.set(form, item); }
          custom.push({ entries, forms });
        }
        if (data?.bundle) {
          for (const [type, file] of Object.entries(data.bundle.files)) if (file) (bundle.files[type] ||= []).push(file);
          if (data.bundle.freedict) bundle.freedict.push(data.bundle.freedict);
        }
      }
      nativeData = { revision: registry.revision, bundle, custom };
    }
    const key = normalize(word), candidates = nativeData.custom.map(source => source.entries.get(key) || source.forms.get(key)).filter(Boolean);
    const native = await SubplayerEngHelper.lookup(nativeData.bundle, word, sentence);
    if (native) candidates.push(native);
    if (!candidates.length) return null;
    const result = { ...candidates[0] };
    for (const candidate of candidates.slice(1)) for (const [field, value] of Object.entries(candidate)) {
      if (result[field] === undefined || result[field] === "" || Array.isArray(result[field]) && !result[field].length) result[field] = value;
    }
    return result;
  }
  globalThis.SubplayerDictionary = {
    ...legacy,
    async listSources() { return (await sourceState()).sources; },
    async importSource(files, type, name = "") {
      files = Array.from(files);
      const data = await prepareSource(files, type), state = await sourceState();
      if (state.sources.length >= 64) throw new Error("At most 64 dictionary sources are supported");
      const id = "import:" + Date.now() + ":" + Math.random();
      name = text(name, "name", 256).trim() || files[0].name;
      const priority = Math.max(0, ...state.sources.filter(source => source.type === type).map(source => source.priority)) + 1;
      state.sources.push(descriptor(id, type, name, data, priority));
      state.writes.set(id, data);
      await saveSources(state);
      return id;
    },
    async updateSource(id, changes) {
      const state = await sourceState(), source = state.sources.find(source => source.id === id);
      if (!source) throw new Error("Dictionary source not found");
      if (changes.enabled !== undefined) {
        if (typeof changes.enabled !== "boolean") throw new Error("Invalid source enabled state");
        source.enabled = changes.enabled;
      }
      if (changes.priority !== undefined) {
        if (!Number.isInteger(changes.priority) || Math.abs(changes.priority) > 1000000) throw new Error("Invalid dictionary priority");
        source.priority = changes.priority;
      }
      return saveSources(state);
    },
    async removeSource(id) {
      const state = await sourceState();
      if (!state.sources.some(source => source.id === id)) throw new Error("Dictionary source not found");
      state.sources = state.sources.filter(source => source.id !== id);
      state.writes.delete(id); state.deletes.push(id);
      return saveSources(state);
    },
    async importFile(file) {
      return await read("meta", "sources") ? importManaged([file]) : legacy.importFile(file);
    },
    async importFiles(files, type = "auto") {
      return await read("meta", "sources") ? importManaged(files, type) : legacy.importFiles(files, type);
    },
    async importEngHelperFiles(files) {
      return await read("meta", "sources") ? importManaged(files) : legacy.importEngHelperFiles(files);
    },
    async installDefaults(onProgress, signal) {
      if (!await read("meta", "sources")) return legacy.installDefaults(onProgress, signal);
      const files = await SubplayerDictionaryInstaller.download(onProgress, signal), state = await sourceState();
      for (const type of types.filter(type => !["custom", "audio"].includes(type))) {
        const selected = files.filter(file => type === "freedict" ? /^eng-rus\./.test(file.name) : file.name === nativeNames[type]);
        const data = await prepareSource(selected, type), id = "legacy:" + type;
        state.sources = state.sources.filter(source => source.id !== id);
        state.sources.push(descriptor(id, type, type === "freedict" ? "FreeDict eng-rus" : nativeNames[type], data));
        state.writes.set(id, data);
      }
      state.sources = state.sources.filter(source => source.id !== "legacy:custom");
      state.deletes.push("legacy:custom");
      signal?.throwIfAborted();
      return saveSources(state);
    },
    async clear() {
      const db = await open(), revision = Date.now() + ":" + Math.random();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["entries", "meta"], "readwrite");
          tx.objectStore("entries").clear(); tx.objectStore("meta").clear();
          tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
        });
      } finally { db.close(); }
      nativeData = null;
      await browser.storage.local.set({ dictionaryRevision: revision });
      return { name: "", count: 0 };
    },
    async lookup(word, sentence = "") {
      const registry = await read("meta", "sources");
      return registry ? managedLookup(registry, word, sentence) : legacy.lookup(word, sentence);
    }
  };
})();
