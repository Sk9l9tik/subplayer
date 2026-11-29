#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SOURCE=${1:-"$HOME/eng-helper"}
SOURCE=$(CDPATH= cd -- "$SOURCE" && pwd)
DATA=${ENGHELPER_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/EngHelper}
DEST="$HOME/.mozilla/native-messaging-hosts"
mkdir -p "$DEST"
BUILD="$HERE/build"
cmake -S "$HERE" -B "$BUILD" -DENGHELPER_DIR="$SOURCE" -DCMAKE_BUILD_TYPE=Release
cmake --build "$BUILD" --target enghelper-bridge -j
install -m 755 "$BUILD/enghelper-bridge" "$HERE/enghelper-bridge"
chmod 755 "$HERE/host.py"
python3 - "$DEST/com.enghelper.subplayer.json" "$HERE/host.py" "$HERE/config.json" "$DATA" <<'PY'
import json, os, sys
manifest = {'name': 'com.enghelper.subplayer',
            'description': 'EngHelper Subplayer native bridge',
            'path': os.path.abspath(sys.argv[2]), 'type': 'stdio',
            'allowed_extensions': ['subplayer@enghelper.local']}
with open(sys.argv[1], 'w', encoding='utf-8') as f:
    json.dump(manifest, f, ensure_ascii=False)
    f.write('\n')
os.chmod(sys.argv[1], 0o644)
with open(sys.argv[3], 'w', encoding='utf-8') as f:
    json.dump({'dataDirectory': os.path.abspath(os.path.expanduser(sys.argv[4]))}, f)
    f.write('\n')
os.chmod(sys.argv[3], 0o600)
PY
printf 'Installed Firefox native host. EngHelper source: %s\nEngHelper data: %s\n' "$SOURCE" "$DATA"
printf 'Keep this native directory at its current path; reinstall after moving it.\n'
