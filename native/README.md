# Historical Firefox native bridge (Linux)

**Not used by the current extension.** Lookup, local dictionary import, OpenRouter translation and AnkiConnect export now run in JavaScript under `extension/`. The current manifest has no `nativeMessaging` permission and never calls this host. Use the [current setup and dictionary schema](../README.md), not the installer below.

If an older version registered this host, removing `~/.mozilla/native-messaging-hosts/com.enghelper.subplayer.json` unregisters it for ordinary Linux Firefox. Existing EngHelper installations/data are not modified by the new extension. Native keys, environment variables and config files are not migrated automatically; set keys/model and import converted JSON/TSV in extension Options.

The remaining instructions document the old implementation for reference and legacy tests only. That bridge reads EngHelper's headers and dictionaries without modifying the EngHelper project.

## Setup

Requires Python 3, CMake, a C++20 compiler, zlib and libcurl development packages. No Qt, OCR or desktop overlay is loaded.

```sh
sh native/install.sh "$HOME/eng-helper"
```

The argument is the EngHelper **source** directory, containing `src/` and `tools/anki_add.py`. It defaults to `~/eng-helper`. Dictionary data is separate: `${XDG_DATA_HOME:-~/.local/share}/EngHelper`, populated by EngHelper's existing dictionary downloader. For custom data:

```sh
ENGHELPER_DATA_DIR=/absolute/path/to/data sh native/install.sh "$HOME/eng-helper"
```

The installer builds inside `native/build/`, copies the worker to `native/enghelper-bridge`, saves the data path in `native/config.json`, and registers `~/.mozilla/native-messaging-hosts/com.enghelper.subplayer.json`. Run it again after native-source updates: building in `native/build/` alone does not update the worker Firefox launches. The host refuses audio exports through an outdated worker before creating a card. It makes no changes in EngHelper. Keep Subplayer at its current path, or reinstall after moving it. Remove that manifest to unregister. Sandboxed Firefox installations may need additional native-host access.

## Translation and Anki

- Offline dictionary data uses EngHelper's FreeDict, Wiktionary, Simple English, CEFR and frequency readers.
- Contextual translation first uses EngHelper's Yandex HTML translator, preserving the selected word's markup when available.
- Missing definitions use OpenRouter if configured, otherwise Ollama. If Yandex fails, sentence translation and word alignment also use that model path. OpenRouter reads `OPENROUTER_API_KEY` or `~/.config/EngHelper/openrouter.key` (respecting `XDG_CONFIG_HOME`), exactly as EngHelper does.
- To avoid cloud translation, start Firefox with `ENGHELPER_LOCAL_ONLY=1`; this skips Yandex and OpenRouter and uses local Ollama (`translategemma:4b`). This can require substantial model memory even though the extension itself is lightweight.
- Firefox must inherit runtime environment variables. The installer persists the dictionary path, not API keys or translation mode.
- Lookup returns available dictionary information with a warning if translation fails. Export fetches dictionary pronunciation through EngHelper's `Pronunciations` cache/source selection and requires a recorded video clip. Dictionary data and pronunciation recordings are separate; an unavailable recording cannot be replaced with speech synthesis. Missing/empty dictionary audio now fails explicitly instead of creating a card without pronunciation.
- Export uses the `Mining` deck and `Lapis` note type: dictionary audio goes to `ExpressionAudio`, video audio to `SentenceAudio`. It uses AnkiConnect on `127.0.0.1:8765`, or EngHelper's existing offline helper when Anki is not running. The offline path requires the `anki` Python package and an unambiguous Anki profile. Errors are shown in the extension. Duplicate-card and model errors are not suppressed.

## Protocol

Host `com.enghelper.subplayer`, restricted to extension ID `subplayer@enghelper.local`. Firefox native messages are a four-byte little-endian length and UTF-8 JSON. Only `status`, `lookup`, and `export` actions are accepted. Requests are limited to 900 KiB and responses to 1 MiB; field and tag limits apply. Each request has a 120-second worker timeout. No network listener, shell commands supplied by pages, or filesystem paths from page messages.

`lookup`: `{action, word, sentence}` → `{ok, result: {word, definition, translation, sentenceTranslation, ipa, level, pos, warning, example, inflection, synonyms, forms, labels, glosses}}`. `example` and `inflection` are strings; `synonyms`, `forms`, `labels` and `glosses` are arrays of strings (empty when unavailable).

`export`: `{action, word, sentence, definition, translation, sentenceTranslation, source, url, tags: [...], picture?: "base64 JPEG", videoAudio: "base64 WebM/Opus"}`. `videoAudio` is raw base64, without a data-URI prefix, limited to 650 KiB of encoded text. The 900 KiB total request limit still applies to audio, image and text combined. Edited text is escaped before Anki HTML generation. Tag whitespace is normalized to underscores. `status` reports the dictionary path and availability without calling services.

## Offline verification

```sh
cmake -S native -B native/build -DENGHELPER_DIR="$HOME/eng-helper" -DCMAKE_BUILD_TYPE=Release
cmake --build native/build -j2
npm run test:native
# After installation, exercise the exact worker Firefox launches too:
ENGHELPER_TEST_WORKER="$PWD/native/enghelper-bridge" npm run test:native
```

Tests use a temporary host directory and mock AnkiConnect. If port 8765 is occupied they skip the export test instead of contacting your Anki instance. Tests neither register the host nor add real cards.
