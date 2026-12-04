#!/usr/bin/env python3
import base64, binascii, json, os, struct, subprocess, sys
from html.parser import HTMLParser


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)

    def handle_starttag(self, tag, attrs):
        if tag == 'br':
            self.parts.append(' ')


def plain_text(value):
    parser = PlainText()
    parser.feed(value)
    return ''.join(parser.parts).strip()

MAX_REQUEST = 900 * 1024
MAX_RESPONSE = 1024 * 1024
WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'enghelper-bridge')
CONFIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'config.json')
DEFAULT_DATA = os.path.join(os.environ.get('XDG_DATA_HOME') or os.path.expanduser('~/.local/share'), 'EngHelper')
if os.path.exists(CONFIG):
    with open(CONFIG, encoding='utf-8') as config_file:
        DEFAULT_DATA = json.load(config_file)['dataDirectory']
DATA = os.environ.get('ENGHELPER_DATA_DIR') or DEFAULT_DATA
ACTIONS = {'lookup', 'export', 'status'}
STRING_FIELDS = {'action', 'word', 'sentence', 'definition', 'translation',
                 'sentenceTranslation', 'picture', 'source', 'url', 'videoAudio'}
MAX_FIELDS = {'word': 256, 'sentence': 8192, 'definition': 32768,
              'translation': 32768, 'sentenceTranslation': 32768,
              'picture': 700 * 1024, 'source': 2048, 'url': 8192,
              'videoAudio': 650 * 1024}

def exact(n):
    b = sys.stdin.buffer.read(n)
    if len(b) != n:
        raise EOFError('truncated request')
    return b

def validate(request):
    if not isinstance(request, dict) or request.get('action') not in ACTIONS:
        raise ValueError('invalid request')
    for key in STRING_FIELDS & request.keys():
        if not isinstance(request[key], str):
            raise ValueError('invalid field: ' + key)
        if key in MAX_FIELDS and len(request[key].encode('utf-8')) > MAX_FIELDS[key]:
            raise ValueError('field too large: ' + key)
    if request.get('videoAudio'):
        if request['action'] != 'export':
            raise ValueError('videoAudio is only supported for export')
        try:
            audio = base64.b64decode(request['videoAudio'], validate=True)
        except (ValueError, binascii.Error):
            raise ValueError('invalid videoAudio base64') from None
        if not audio.startswith(b'\x1a\x45\xdf\xa3'):
            raise ValueError('videoAudio must be WebM')
    if 'tags' in request and (not isinstance(request['tags'], list) or
                              any(not isinstance(tag, str) or len(tag.encode('utf-8')) > 128
                                  for tag in request['tags']) or len(request['tags']) > 32):
        raise ValueError('invalid tags')
    if request['action'] in ('lookup', 'export') and not request.get('word'):
        raise ValueError('word is required')
    if request['action'] == 'export' and not request.get('videoAudio'):
        raise ValueError('videoAudio is required for export')

def main():
    while True:
        header = sys.stdin.buffer.read(4)
        if not header:
            return
        if len(header) != 4:
            return
        size = struct.unpack('<I', header)[0]
        if size > MAX_REQUEST:
            response = {'ok': False, 'error': 'request too large'}
            write_response(response)
            return
        try:
            raw = exact(size)
            request = json.loads(raw.decode('utf-8'))
            validate(request)
            request = {key: value for key, value in request.items() if key in STRING_FIELDS or key == 'tags'}
            request['tagsText'] = '\n'.join('_'.join(tag.split()) for tag in request.pop('tags', []))
            compact = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            if request['action'] == 'export':
                status = subprocess.run([WORKER, DATA], input=b'{"action":"status"}',
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                        timeout=10, check=False)
                capabilities = json.loads(status.stdout).get('result', {})
                if capabilities.get('exportAudioFields') != ['ExpressionAudio', 'SentenceAudio']:
                    raise ValueError('Native worker is outdated: run sh native/install.sh to update Anki audio export')
            result = subprocess.run([WORKER, DATA], input=compact, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, timeout=120, check=False)
            if len(result.stdout) > MAX_RESPONSE:
                raise ValueError('response too large')
            response = json.loads(result.stdout)
            if not isinstance(response, dict):
                raise ValueError('invalid worker response')
            if response.get('ok') and isinstance(response.get('result'), dict):
                for html_key, text_key in (('sentenceTranslationHtml', 'sentenceTranslation'),
                                           ('translationHtml', 'translation')):
                    value = response['result'].pop(html_key, '')
                    if value:
                        response['result'][text_key] = plain_text(value)
        except EOFError as exc:
            write_response({'ok': False, 'error': str(exc)})
            return
        except Exception as exc:
            response = {'ok': False, 'error': str(exc)[:1000]}
        write_response(response)

def write_response(response):
    payload = json.dumps(response, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(payload) > MAX_RESPONSE:
        payload = b'{"ok":false,"error":"response too large"}'
    sys.stdout.buffer.write(struct.pack('<I', len(payload)) + payload)
    sys.stdout.buffer.flush()

if __name__ == '__main__':
    main()
