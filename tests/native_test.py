"""Offline bridge checks; exports are intercepted by a local mock AnkiConnect."""
import contextlib
import http.server
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / 'native/build/enghelper-bridge'
DATA = os.environ.get('ENGHELPER_DATA_DIR', str(Path.home() / '.local/share/EngHelper'))


def frame(request):
    raw = json.dumps(request, ensure_ascii=False).encode()
    return struct.pack('<I', len(raw)) + raw


class NativeTests(unittest.TestCase):
    def host(self, raw):
        with tempfile.TemporaryDirectory() as folder:
            shutil.copy(ROOT / 'native/host.py', folder)
            (Path(folder) / 'enghelper-bridge').symlink_to(WORKER)
            env = dict(os.environ, ENGHELPER_DATA_DIR=DATA)
            result = subprocess.run(['python3', str(Path(folder) / 'host.py')],
                                    input=raw, capture_output=True, timeout=15, env=env, check=True)
        output = result.stdout
        responses = []
        while output:
            size, = struct.unpack('<I', output[:4])
            responses.append(json.loads(output[4:4 + size]))
            output = output[4 + size:]
        return responses

    def test_framing_multiple_requests_and_validation(self):
        result = self.host(frame({'action': 'status'}) + frame({'action': 'shell'}) +
                           frame({'action': 'lookup', 'word': 1}) +
                           frame({'action': 'lookup', 'word': 'hello', 'tags': [1]}))
        self.assertTrue(result[0]['ok'])
        self.assertTrue(result[0]['result']['lookup'])
        self.assertFalse(result[1]['ok'])
        self.assertFalse(result[2]['ok'])
        self.assertFalse(result[3]['ok'])

    def test_truncated_and_oversized_frames_terminate_safely(self):
        self.assertFalse(self.host(struct.pack('<I', 100) + b'{}')[0]['ok'])
        responses = self.host(struct.pack('<I', 10_000_000) + frame({'action': 'status'}))
        self.assertEqual(len(responses), 1)
        self.assertFalse(responses[0]['ok'])

    def test_offline_dictionary_lookup(self):
        result = self.host(frame({'action': 'lookup', 'word': 'hello', 'sentence': ''}))[0]
        self.assertTrue(result['ok'], result)
        self.assertEqual(result['result']['word'], 'hello')
        if Path(DATA, 'wiktionary.tsv').exists():
            self.assertTrue(result['result']['definition'] or result['result']['translation'])

    def test_export_preserves_edits_and_escapes_html(self):
        captured = []
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                captured.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                payload = b'{"result":12345,"error":null}'
                self.send_response(200)
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            def log_message(self, *args):
                pass
        try:
            server = http.server.HTTPServer(('127.0.0.1', 8765), Handler)
        except OSError:
            self.skipTest('Port 8765 in use; refusing to touch a real Anki instance')
        with contextlib.closing(server):
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                result = self.host(frame({'action': 'export', 'word': 'hello',
                    'sentence': 'Say hello now', 'definition': '<script>edited</script>',
                    'translation': 'привет', 'sentenceTranslation': 'Скажи привет',
                    'source': 'Example <video>', 'url': 'javascript:alert(1)',
                    'tags': ['mine', 'two words']}))[0]
            finally:
                server.shutdown()
                thread.join()
        self.assertTrue(result['ok'], result)
        self.assertEqual(len(captured), 1)
        note = captured[0]['params']['note']
        self.assertEqual(note['fields']['Expression'], 'hello')
        self.assertEqual(note['fields']['MainDefinition'], '<div>&lt;script&gt;edited&lt;/script&gt;</div>')
        self.assertIn('<b>hello</b>', note['fields']['Sentence'])
        self.assertIn('Example &lt;video&gt;', note['fields']['MiscInfo'])
        self.assertNotIn('href="javascript:', note['fields']['MiscInfo'])
        self.assertIn('mine', note['tags'])
        self.assertIn('two_words', note['tags'])


if __name__ == '__main__':
    unittest.main()
