# Subplayer · EngHelper for Firefox

A small, dependency-free WebExtension that turns video captions into clickable words and phrases, looks them up through your local EngHelper code, and opens an editable Anki export form.

## Install (Linux)

Requires Firefox 142 or newer. All extension and bridge files live in this project; EngHelper is not modified.

1. For EngHelper integration, use your existing EngHelper installation and dictionaries. This machine's source directory is `~/eng-helper`, not `~/EngHelper`. The bridge reads its headers; it does not start its screen overlay or OCR engine. Without the optional bridge you can still display/import subtitles and open a manually editable export form.
2. To enable lookup and Anki export, build and register the native host:

   ```sh
   sh native/install.sh "$HOME/eng-helper"
   ```

   See [native setup](native/README.md) for dependencies, dictionary paths and translation configuration. Registration is per-user, for ordinary Linux Firefox (sandboxed Flatpak/Snap Firefox may need additional native-host access).
3. In Firefox, visit `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `extension/manifest.json`.
4. Reload an existing video tab. Subplayer looks for accessible caption tracks and supported player caption elements automatically. To import an SRT/VTT file, open settings with `Alt+Shift+O` and choose **Import**.

Temporary add-ons disappear after Firefox restarts. For regular Firefox installation, package with `npm run build:extension` and sign the add-on through Mozilla; unsigned ZIPs cannot be installed permanently in standard release Firefox.

## Use

- Playback shows only interactive captions inside the video; no persistent in-page toolbar. Use the extension icon to open the appearance menu.
- Click a caption word to pause the video and open the dictionary card: definition, translation, pronunciation, level, part of speech and highlighted sentence context, when returned by EngHelper. Closing it does not resume playback automatically.
- Open settings with `Alt+Shift+O` or right-click an interactive caption. **Close settings** hides the controls again. Settings contain subtitle import, delay and **Use selection** for selected page text.
- Shift-click another word to select a range; hold Shift while hovering to look up a word.
- **Speak** uses the browser's installed speech synthesis voices, not a recorded video clip.
- **+ Anki** opens sentence, word, definition, word/sentence translation, source, URL and tags in an editable export dialog. A pending lookup fills untouched definition/translation fields without overwriting your edits; lookup failures still allow manual editing. The native bridge uses EngHelper's `Mining` deck and `Lapis` note type.
- Optional screenshots use a downscaled video frame. Cross-origin/DRM restrictions can prevent capture; uncheck the option to export without it.
- Click the extension's toolbar icon to open the appearance menu. It shows a subtitle preview and offers **Toggle subtitles** for the current tab and **Player controls** to open the in-page settings. Appearance changes are previewed as you edit and saved persistently as global settings, applying to videos across tabs; **Reset** restores the defaults.
- The appearance menu controls subtitle text color, outline and shadow colors/thickness, background color/opacity and blur; left/center/right text alignment, top/bottom placement and position offsets; width; font size, weight and family; line height, letter spacing and italic style. These are the supported appearance settings exposed by `extension/appearance.js` and `extension/popup.js`; arbitrary CSS and image-subtitle styling controls are not supported.
- **Second subtitle language** enables a second row when the video exposes a matching subtitle track, or supported bilingual DOM captions such as inoriginal's English/Russian markup. It is off by default; unavailable languages add no row. Each row keeps its own sentence context for word lookup. This does not generate translations or fetch a second YouTube transcript. Imported subtitles remain single-language.
- Wrapped subtitle backgrounds join without a blank band. Bottom-aligned subtitles move above recognized visible player controls/progress bars; YouTube and native browser controls keep a reserved bottom area even when hidden, so auto-hiding controls cannot move a hovered word. Line spacing respects the rendered font height to avoid overlapping rows. Your bottom offset remains a minimum, and top alignment remains available. Custom/closed-shadow player controls may not be detectable.
- The existing keyboard shortcuts remain available: `Alt+Shift+O` opens settings and `Alt+Shift+S` toggles subtitles. The Firefox extension shortcut settings can change the toggle shortcut. The toolbar icon now opens the appearance menu.

## Compatibility and limits

- Supports HTML5 `<video>` players with browser-accessible subtitle/caption TextTracks, including loading a disabled track in hidden mode, plus imported SRT and WebVTT files. One primary track is selected, plus an optional matching secondary language rather than merging every language. Each frame gets its own overlay, including embedded players where Firefox permits content scripts.
- DOM-caption adapters cover YouTube, the supplied inoriginal `.player-subs .sub-line.sub-en` player markup, and recognized Video.js, JW Player, Plyr, Shaka and DPlayer caption containers. These are best-effort adapters, not universal site compatibility. The inoriginal adapter is based on the supplied markup; live access to the linked page was unavailable during development.
- On YouTube, Subplayer attempts to enable CC through the player's caption button when it is off, then replaces the displayed caption layer. It does not fetch private transcripts. If the player exposes no text or caption control, enable captions manually or import a file. Site layout changes may require updates.
- While Subplayer is enabled, original track/DOM caption presentation is suppressed to avoid duplicate lines; disabling it or removing the video restores extension-owned changes. Caption loading and DOM updates continue in the background.
- Does not recognize burned-in captions, perform speech recognition, bypass DRM, or promise compatibility with every site's private caption system. Import a subtitle file when a site exposes no caption text.
- Fullscreen works when the player container enters fullscreen. Browser fullscreen of the video element alone and picture-in-picture cannot display injected page controls.
- Imported subtitle timing is relative to the video's timeline. After a successful import, adjust **Subtitle delay (seconds)** from -3600 to 3600 in 0.1-second steps; positive values show cues later and negative values show them earlier. Each successful import resets the delay to zero. Choose **Use site captions** to stop using the imported file and immediately return to native captions (or YouTube's caption fallback); this also resets the delay. Audio/video clip mining is not implemented. The reference image's audio trimming and “update last card” functions are not included.
- EngHelper's screen OCR, global Wayland hotkey and Qt overlay controls remain separate; this extension integrates the word-learning workflow, not every desktop control.

## Performance and privacy

No framework, bundler, WASM, OCR model, continuously running animation loop, or extension-side translation model. Caption updates are event-driven; imported cues use a cached interval index and binary search. File size, cue count, bridge request size and concurrent native requests are bounded. Native work starts only after a user selects a word or exports a note; it does not keep EngHelper's desktop process loaded. These are design choices, not measured claims of being the fastest extension.

The extension runs on video pages and reads caption text. Only a selected word/phrase and its sentence are sent to the local native bridge for lookup. Export also sends the edited fields, source URL and optional screenshot. Translation normally sends selected context to Yandex; missing definitions and fallback translation may go to OpenRouter or local Ollama. See native setup for a local-only mode. No analytics. The native host is restricted to this extension's fixed ID; it does not expose an HTTP server. Page content is rendered as text, not executable HTML.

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
```

Alternatively install Playwright's Chromium or set `SUBPLAYER_CHROMIUM` to an existing Chromium executable and run `npm run test:browser`. These tests exercise the real browser DOM, not a packaged add-on/native-host connection. Native build and protocol checks are documented in `native/README.md`; they never write real Anki cards.
