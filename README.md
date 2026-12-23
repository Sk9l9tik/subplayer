# Subplayer · EngHelper for Firefox

Open **Guide** in the extension popup or Settings for the built-in English and Russian instructions.

В меню расширения и в настройках есть **Руководство** на русском и английском. [Русская версия для чтения в репозитории](GUIDE.ru.md).

A small WebExtension that turns video captions into clickable words and phrases, looks them up in local dictionaries, translates sentence context, and opens an editable Anki export form. Runtime runs inside the extension, using JavaScript and a bundled WebAssembly XZ decoder for dictionary installation: no native host, EngHelper installation, Python, CMake or system C++ libraries are required.

## Install

Requires Firefox 142 or newer.

1. In Firefox, visit `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `extension/manifest.json`.
2. Open the extension popup and follow **Settings**, or open the add-on's Options from Firefox's extension manager. In **Dictionaries**, click **Install / restore dictionaries**, or import dictionary files. Sentence context is translated through Yandex; an optional OpenAI-compatible API key and semicolon-separated model IDs enable manual retranslation and optional model lookup. The default endpoint is OpenRouter; the **API URL** is configurable — for TokenHarbor use `https://tokenharbor.ai/v1` with a `thk_…` key and plain model names. No model is selected automatically; an empty key disables the translation API only.
3. For export, start Anki with AnkiConnect enabled at `http://127.0.0.1:8765`. Configure its API key if required. The default deck is `Mining` and the note type is `Lapis`; these must already exist. For other note types configure **Field mapping** below. **Check services** checks AnkiConnect and dictionary status and can send a billable sample request to the configured model.
4. Reload an existing video tab. Subplayer looks for accessible caption tracks and supported player caption elements automatically. To import an SRT/VTT file, open settings with `Alt+Shift+O` and choose **Import**.

The extension no longer calls the historical `native/` bridge. Existing registrations may be removed; see [legacy native documentation](native/README.md). Native environment variables and EngHelper configuration files are not read by the JavaScript implementation.

Temporary add-ons disappear after Firefox restarts. For regular Firefox installation, package with `npm run build:extension` and sign the add-on through Mozilla; unsigned ZIPs cannot be installed permanently in standard release Firefox.

## Version 0.1.4

- **Settings → Shortcuts** edits Firefox commands and player, dictionary, audio and export shortcuts. Click a binding and press a new combination; Backspace clears it and ↺ restores the default. Escape always closes the active dialog. **Services → Models and prompts** overrides the shared model list for translation, definitions (including context), and expression analysis (including grammar). Instructions supplement the built-in JSON format. **Explain meaning** and **Grammar** send the word and sentence to the model on demand and may cost money. Click a translation to use it in either export path. After ↻ you can restore the previous sentence translation without another API request.
- **Settings → Anki** controls the mining button: show the form (default), update the last Subplayer note directly, select matching notes to update, export directly, or disable mining. The dictionary checks the word via local AnkiConnect across decks for the configured note type. **Update…** appends an example and attachments to matching notes. The temporary **Undo** notice applies to the last operation only; it won't revert a subsequently edited note.
- **Field mapping** uses Lapis names by default. For Basic, for example, use `Expression → Front`, `Translation → Back`, `Sentence → Back` and clear unused fields. Several text sources can share a field. Automatic title, series/season and channel tags depend on available page metadata and can be disabled.
- **Export queue** keeps pending notes (including source links, dictionary data and media) unencrypted in local extension storage if AnkiConnect cannot be reached before writing. It retries every minute and on browser startup with the original deck/model/mapping and current AnkiConnect key. Keep the intended Anki profile open. Check failed or interrupted jobs in Anki before manually retrying or removing them. The extension never writes the collection directly.

## Use

- **Settings → General** sets recording margins (0–2000 ms, initially 150 ms before and 250 ms after). They stop at known neighboring sentences and media boundaries. Focus a range handle and press the arrows for 50 ms steps, or Shift + arrows to snap to sentences. Local processing trims outer silence, preserves internal pauses and normalizes the active signal. A near-silent recording warns instead of amplifying noise. Preview, download and Anki use the same WebM. Encoding can take roughly another clip duration.
- Imported SRT/VTT text and delay are remembered locally per video for up to ten recent entries. **Use site captions** removes the saved import. A changed media URL may count as a different video.
- Playback shows only interactive captions inside the video; no persistent in-page toolbar. Captions are mounted inside the player (outside its suppressed source-caption layer), so page and nested-container scrolling move them naturally with the video. Dictionary/export dialogs use a separate viewport overlay. Use the extension icon to open the appearance menu.
- Click a caption word to pause the video and open the dictionary card: definition, translation, level, part of speech and highlighted sentence context, when available from the imported dictionary or configured translation model. Click outside the card, press Escape or use Close to dismiss it. Playback resumes only if it was playing before the lookup. Editing the export form saves the latest draft locally outside private browsing. Reopen the same word and sentence on that page to restore or discard it. Only fields and the screenshot preference are saved, not media. The draft is cleared on successful export or queueing and expires after seven days (checked when opening the form).
- Open settings with `Alt+Shift+O` or right-click an interactive caption. **Close settings** hides the controls again. Settings contain subtitle import, delay and **Use selection** for selected page text.
- **Transcript** in the extension popup, `Alt+Shift+T` or `Ctrl+Shift+7` toggles the panel. It opens with an empty search and all available lines. The default Firefox sidebar reserves space beside the whole page. Use **Customize sidebar** in Firefox to move it to the right and drag its edge to resize it. For an overlay, choose **Settings → General → Transcript placement → Over video**. Click a timestamp or line to seek. For dictionary lookup, click a word on the video instead. The active line shows the second track when available. Scrolling pauses auto-follow for three seconds; **Follow** toggles it manually. Use ☆ to bookmark a line and ★ in the header to filter. Bookmark identifiers are saved in local extension storage by video and track; they do not store the transcript.
- Search across the available track, including later pages. **Whole word** finds the entered spelling, case-insensitively, not all inflections. **History only** means the player exposes live captions rather than a timed track: only observed lines with estimated times can be searched or revisited. Import SRT/VTT for the full list. The track limit is 20,000 cues.
- Hover to highlight a recognized expression, then click any part to look it up. Local rules cover common idioms, fixed expressions, collocations, conversational phrases and contractions (e.g. **would’ve → would have**). Common phrasal verbs include inflections and selected pronoun objects (**turned it off → turn off**); adjacent pairs also use local Wiktionary entries. Matches stay within a line and do not cross punctuation. Shift-click another word to select a range manually; hold Shift while hovering for a single word. The default highlight is `#dbd129`; custom colors are preserved.
- In **Services → Components**, choose both types of breakdown (default), word parts only, phrasal verbs only, or neither. With a configured model, the breakdown compares the verb and the full phrase, explains the particle in context and offers expandable bilingual examples and patterns. Without a model the card retains the local phrase and meaning.
- **↻** requests another sentence translation explicitly through the configured translation API (OpenRouter by default or any OpenAI-compatible gateway), sending the last three variants to avoid repetition while preserving dictionary fields. Responses stream into the card as they are generated, so the translation appears progressively instead of after a long pause. An API key and model IDs are required. The dictionary card has no audio playback controls. **+ Anki** opens sentence, word, definition, word/sentence translation, source, URL and tags in an editable export dialog. A pending lookup fills untouched definition/translation fields without overwriting your edits; lookup failures still allow manual editing. JavaScript exports directly to AnkiConnect using the configured deck and mapped note type, with the default tag `subplayer`. Dictionary pronunciation goes to `ExpressionAudio` (imported base64 MP3 or an on-demand Wikimedia MP3 download through AnkiConnect), recorded video audio to `SentenceAudio`, and the screenshot to `Picture`. Missing pronunciation does not prevent export. There is no offline Anki-collection fallback.
- Both export paths check duplicates via AnkiConnect before adding a note and include the clicked timestamp (YouTube `t` parameter, media fragment for other HTTP(S) sites where supported). Use `Ctrl+Shift+Enter` in the dictionary for direct export without a form or segment recording; the current frame is attached when available.
- **Video audio** starts recording on opening the form when supported. It provides start/end handles, segment replay, recording and download. Syntax-aware sentence boundaries select the initial clip; labels under the timeline show sentence text, with zoom controls on the right. Imported subtitles and accessible native tracks supply cue times. On YouTube, Subplayer attempts to load the full caption track from the same-origin timedtext URL already requested by the player, so the sentence can continue beyond the selected word and future sentence markers are available before playback reaches them. If that request is unavailable or fails, live DOM captions use observed caption history or the currently available text with estimated timing, explicitly marked in the form. Neither source provides word-level speech alignment. Moving a handle updates the export sentence and requests a fresh sentence translation, preserving manually edited translations during pending requests. Changing the range invalidates the previous recording. The export form uses a compact two-column layout where space permits. Clips are limited to 30 seconds; export requires recording the selected range when browser capture is available, video audio is optional when capture is unsupported.
- Screenshot attachment is checked by default. In **Settings → Anki**, choose the area around the subtitles (default) or the full video frame for both export paths. Open **Preview** to see the exact attachment with the current sentence and a bright underline under the selected word or phrase. Editing the word or sentence updates the preview without seeking the video. Cross-origin/DRM restrictions can prevent capture; uncheck the option to export without it.
- Click the extension's toolbar icon to open the appearance menu. It shows a subtitle preview and offers **Toggle subtitles** for the current tab and **Player controls** to open the in-page settings. Appearance changes are previewed as you edit and saved for the selected mode and scope; **Reset** restores the defaults.
- **Language / Язык** at the top of the appearance menu switches its interface between English and Russian and remembers the choice. This does not change subtitle or dictionary languages. Numeric appearance values can be typed directly beside their sliders; invalid values are not saved.
- The appearance menu controls subtitle text color, outline and shadow colors/thickness, background color/opacity and blur; left/center/right text alignment, top/bottom placement and position offsets; width; font size, weight and family; line height, letter spacing and italic style. These are the supported appearance settings exposed by `extension/appearance.js` and `extension/popup.js`; arbitrary CSS and image-subtitle styling controls are not supported.
- **Second subtitle track** in the toolbar popup lists the current video's available subtitle tracks other than the primary one. It is off by default. **Automatic (site subtitles)** uses the first visible non-English language in supported bilingual site captions such as inoriginal's English/Russian markup. An unavailable saved track adds no row. Each row keeps its own sentence context for word lookup. Subplayer does not generate translations or fetch a second YouTube transcript, and imported subtitles remain single-language.
- Wrapped subtitle backgrounds join without a blank band. Bottom-aligned subtitles move above recognized visible player controls/progress bars; YouTube and native browser controls keep a reserved bottom area even when hidden, so auto-hiding controls cannot move a hovered word. Line spacing respects the rendered font height to avoid overlapping rows. Your bottom offset remains a minimum, and top alignment remains available. On inoriginal-style players, replacement captions align to the original English subtitle row's bottom edge instead of reserving extra space above its wrapper or text. With a second language, the English row keeps that position where space permits. Recognized progress tracks and bottom controls remain minimum clearances for the whole caption block; hidden source rows retain their last measured anchor until the video size changes. Source subtitle line breaks and dash-prefixed dialogue turns are preserved. Custom/closed-shadow player controls may not be detectable.
- Press `Ctrl+Shift+8` to open the toolbar popup, `Alt+Shift+O` for player controls or `Alt+Shift+S` to toggle subtitles.
- Choose **Regular** or **Fullscreen** in Appearance, set a shared highlight color for words and phrases and save named styles in **Presets & backup**. JSON backup restores appearance, including presets, site names and positions, not service credentials or dictionaries.
- Hold `Alt` and drag a subtitle word to snap captions to the video center or edges. Positions are remembered per site, separately from Layout. `Ctrl+Shift+9` or **Appearance → Restore subtitle position** returns captions in the current tab to the configured placement without resetting the style. Firefox extension shortcuts can be reassigned in **Manage Extension Shortcuts**.
- In **Services**, set **Left and right arrows** to **Previous / next sentence** to jump between sentence starts, even when a sentence spans multiple captions. The default keeps the player shortcuts.
- **Missing dictionary fields** defaults to Yandex Translate for missing translations. Choose **Model** to request missing definitions and translations automatically. The card labels generated fields. If the model is unavailable, Yandex can still supply a translation.

## Compatibility and limits

- Supports HTML5 `<video>` players with browser-accessible subtitle/caption TextTracks, including loading a disabled track in hidden mode, plus imported SRT and WebVTT files. One primary track is selected, plus an optional matching secondary language rather than merging every language. Each frame gets its own overlay, including embedded players where Firefox permits content scripts.
- DOM-caption adapters cover YouTube, the supplied inoriginal `.player-subs .sub-line.sub-en` player markup, and recognized Video.js, JW Player, Plyr, Shaka and DPlayer caption containers. These are best-effort adapters, not universal site compatibility. The inoriginal adapter is based on the supplied markup; live access to the linked page was unavailable during development.
- On YouTube, Subplayer attempts to enable CC through the player's caption button when it is off, then replaces the displayed caption layer. It does not fetch private transcripts. If the player exposes no text or caption control, enable captions manually or import a file. Site layout changes may require updates.
- While Subplayer is enabled, original track/DOM caption presentation is suppressed to avoid duplicate lines; disabling it or removing the video restores extension-owned changes. Caption loading and DOM updates continue in the background.
- Does not recognize burned-in captions, perform speech recognition, bypass DRM, or promise compatibility with every site's private caption system. Import a subtitle file when a site exposes no caption text.
- Fullscreen works when the player container enters fullscreen. Browser fullscreen of the video element alone and picture-in-picture cannot display injected page controls.
- Imported subtitle timing is relative to the video's timeline. After a successful import, adjust **Subtitle delay (seconds)** from -3600 to 3600 in 0.1-second steps; positive values show cues later and negative values show them earlier. Each successful import resets the delay to zero. Choose **Use site captions** to stop using the imported file and immediately return to native captions (or YouTube's caption fallback); this also resets the delay.
- Subtitle cue times are not word-level speech alignment. Sentence snapping depends on punctuation and available cue history; live DOM captions may not expose a complete transcript. Multiple sentences within a cue receive approximate proportional times, not verified speech boundaries. Browser stream buffering and recording-stop latency can include neighboring audio at clip boundaries; exact speech cuts are not guaranteed.
- EngHelper's screen OCR, global Wayland hotkey and Qt overlay controls are not part of this extension. Dictionary installation and file import provide native-style morphology, context-sensitive part of speech, Simple English definitions/examples and CEFR/frequency levels. The JSON/TSV format below remains an alternative. Runtime does not read arbitrary local paths: explicitly select files in Options. Direct offline Anki collection writes are not used.

## Dictionaries: installation and file import

In **Settings → Dictionaries**, click **Install / restore dictionaries** to download the text dictionary set: FreeDict `eng-rus.ifo`, `eng-rus.idx` (or `.idx.gz`) and `eng-rus.dict`, plus `wiktionary.tsv`, `simple.tsv`, `cefr.tsv` and `frequency.tsv`. The installer uses the same FreeDict archive, Kaikki English/Simple English dumps, CEFR-J/Octanove CSV profiles and FrequencyWords list. It does not install pronunciation indexes or MP3 files. You can still import an `audio/index.tsv` pronunciation index manually; an already-imported index is retained when reinstalling the text dictionaries.

The English dump is approximately 3.3 GB, so allow time, network traffic and substantial free browser-profile disk space. Keep the settings tab open. The installer processes JSONL incrementally and stages sorted rows in IndexedDB rather than holding the raw dump in memory. **Cancel** or a download/preparation failure retains the active dictionaries. Once installation succeeds, the file list shows stored names and sizes. Reinstalling replaces imported dictionary overrides with the original text set but retains any previously imported pronunciation index; **Clear dictionary** removes all active dictionary data.

The file import above the installer accepts individual dictionary types. Choose the type explicitly for a differently named TSV, or use automatic detection with the standard filenames. For FreeDict, select its `.ifo`, `.idx`/`.idx.gz` and `.dict` files together. Only that type is replaced; the other installed types remain. These native TSVs are sorted and headerless, unlike the custom TSV format below. Files are copied into IndexedDB, so moving the originals does not break lookup; large dictionaries are queried through bounded slices. No conversion script or native host is required. Disk/storage limits still apply.

**Configure installed and enabled dictionaries…** opens the grouped dictionary manager. Import there to add independent sources without replacing existing ones; enable/disable, change priority or delete each source separately. Higher priorities are searched first within a group, falling back to other sources for missing words or parts of speech. Custom JSON/TSV fields take precedence over native dictionaries and missing fields are filled from other sources. Supported formats remain JSON, headered TSV, EngHelper TSV and StarDict; Yomitan ZIP archives are not supported. The file import above the installer still replaces the selected default source. Reinstallation restores default text sources and removes the legacy custom override, but keeps independently added manager sources and pronunciation indexes. **Clear dictionary** removes every source, including disabled ones.

The lookup uses the same local lexical rules: inflected words resolve to their lemma; the preceding word helps select a part of speech; Simple English supplies the definition and example; Wiktionary supplies usage labels, forms, synonyms, components and glosses; CEFR falls back to frequency-based estimates. FreeDict supplies IPA and grouped Russian senses. The existing card opens with click or Shift+hover, pauses playback, and passes the result to **+ Anki** without a native connection. Exact online translations may differ between providers; imported local fields are not model-generated substitutes.

## Local dictionary format

Import one UTF-8 custom `.json` or headered `.tsv` file in Options. Import replaces the previous custom dictionary atomically after validation and keeps installed native dictionary types; matching custom entries take precedence over native entries. Invalid files keep the previous data. Data persists in IndexedDB across page/background restarts. Clearing extension/profile data removes it. Limits: 32 MiB per file, 1–100,000 entries, case-insensitively unique words, 256 characters per word, 8,192 per text field and 256 items per list. Lookup is case-insensitive, exact-word first, then an imported `forms` alias. Ambiguous form aliases resolve to the alphabetically first matching headword.

JSON is an array of objects. Only `word` is required; optional text fields are `definition`, `translation`, `ipa`, `level`, `pos`, `example`, `inflection`. Optional string arrays are `synonyms`, `forms`, `labels`, `glosses`. Nested `senses` and `components` are supported as below; optional `audio` is raw base64 MP3 data, at most 512 KiB of encoded text (no data-URL prefix or local file path).

```json
[
  {
    "word": "walk",
    "definition": "to move on foot",
    "translation": "идти пешком",
    "ipa": "/wɔːk/",
    "level": "A1",
    "pos": "verb",
    "forms": ["walks", "walked", "walking"],
    "synonyms": ["stroll"],
    "senses": [{"pos": "verb", "definition": "move on foot", "translations": ["ходить"]}],
    "components": [{"part": "walk", "meaning": "move on foot"}]
  }
]
```

TSV has a required header row with `word` and any optional text/string-array columns above. Use literal tab characters between columns; list items use `|`. Every row must have the same number of columns. Quoted tabs/newlines and nested `senses`, `components`, `audio` columns are not supported in TSV. Example (columns separated by tabs):

```tsv
word	definition	translation	forms
walk	to move on foot	идти пешком	walks|walked|walking
```

## Performance and privacy

`extension/content.js` connects the modules listed in `manifest.json`: player lifecycle, layout and drag in `player/`, rendering, selection and audio boundaries in `subtitles/`, dialogs and recording in `ui/`, messaging and vocabulary in `services/`. The browser fixtures load the same manifest list.

`extension/shared.css` defines the extension accent, control styles, focus rings and text selection. Page-specific layouts stay in their own stylesheets. On video sites, only the extension's two overlay hosts inherit the theme tokens; the host page is not restyled.

After 220 ms of stable visible text, up to 16 English words from the cue warm a 64-entry local dictionary cache. Prefetch never requests model or translation services. Interactive requests take priority. The latest synchronous click-to-card mount time is available in browser performance tools as `subplayer:click-to-card` (milliseconds, no word or URL).

No framework, runtime bundler, OCR model, continuously running animation loop, or extension-side translation model. The dictionary installer includes the small MIT-licensed `xz-decompress` WebAssembly decoder (`extension/vendor/xz.js`); extension CSP permits local WASM compilation, not remote scripts. Caption updates are event-driven; imported cues use a cached interval index and binary search. Lookup/export messages are limited to 2 MiB and four concurrent operations; dictionary downloads are separate and much larger. Up to 32 successful lookup and phrase results are cached in local extension storage, excluding private tabs. **Settings → General → Translation cache (minutes)** sets the lifetime (default 5; 0 disables and clears it). Changing the lifetime, dictionary or service settings invalidates cached results. Explicit retranslation bypasses the cache. These are design choices, not measured claims of being the fastest extension.

The extension reads caption text on video pages. Local dictionary lookup stays in the browser's IndexedDB. When phrasal verb components are enabled, clicking a recognized phrase sends its base form, subtitle wording and sentence to the configured model for a separate, potentially billable explanation even with Yandex selected. In Model mode, missing dictionary fields trigger a request with the word and sentence to the configured chat-completions endpoint. Pressing **↻** also sends recent translation variants. Both operations may incur charges. Model/API errors preserve local results with a warning. When mining is enabled, opening the dictionary sends the word to local AnkiConnect to check for duplicates. Explicit exports and queued retries also send edited card fields, source URL and selected attachments. API keys are stored in browser local storage without encryption, not synced, and not returned in lookup/status responses. No analytics. Remote and imported content is rendered as text; Anki HTML is escaped. Sentence context is also sent to `https://translate.yandex.net/` for English–Russian translation without a user key. Leaving the OpenRouter key empty disables only OpenRouter, not Yandex.

Installing dictionaries contacts `download.freedict.org`, `kaikki.org` and `raw.githubusercontent.com`; it sends no subtitle context. On-demand pronunciation exports ask AnkiConnect to fetch the selected `upload.wikimedia.org` MP3. Dictionary downloads are initiated by the install button, not by opening a video.

## Development and verification

Requires Node 20+ for development tools; Node is not needed to run the extension. All npm dependencies are development-only.

```sh
npm ci --ignore-scripts
npm test
npm run lint:extension
npm run build:extension
```

Browser smoke tests use Playwright with a mocked messaging API:

```sh
npx playwright install firefox
SUBPLAYER_BROWSER=firefox npm run test:browser
# Real WebM recording/decoding boundary regression (also requires ffmpeg):
SUBPLAYER_BROWSER=firefox npm run test:audio
```

Alternatively install Playwright's Chromium or set `SUBPLAYER_CHROMIUM` to an existing Chromium executable and run `npm run test:browser`. These tests exercise the real browser DOM and IndexedDB with mocked extension messaging. Service unit tests mock OpenRouter/AnkiConnect responses and never add real cards or use API credits. They do not establish live API compatibility, AnkiConnect browser-origin authorization, or successful export from an installed add-on. The files under `native/` and `test:native` remain historical and are not required to build or run the extension.
