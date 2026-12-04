"""Offline bridge checks; exports are intercepted by a local mock AnkiConnect."""
import base64
import importlib.util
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
WORKER = Path(os.environ.get('ENGHELPER_TEST_WORKER', ROOT / 'native/build/enghelper-bridge')).resolve()
DATA = os.environ.get('ENGHELPER_DATA_DIR', str(Path.home() / '.local/share/EngHelper'))


def frame(request):
    raw = json.dumps(request, ensure_ascii=False).encode()
    return struct.pack('<I', len(raw)) + raw


class AudioValidationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('native_host', ROOT / 'native/host.py')
        cls.host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.host)

    def test_video_audio_validation(self):
        valid = base64.b64encode(b'\x1a\x45\xdf\xa3webm audio').decode()
        self.host.validate({'action': 'export', 'word': 'hello', 'videoAudio': valid})
        with self.assertRaisesRegex(ValueError, 'videoAudio is required'):
            self.host.validate({'action': 'export', 'word': 'hello', 'videoAudio': ''})
        with self.assertRaisesRegex(ValueError, 'videoAudio is required'):
            self.host.validate({'action': 'export', 'word': 'hello'})
        for audio in (1, 'not base64!', 'data:audio/webm;base64,' + valid,
                      base64.b64encode(b'not webm').decode(), 'A' * (650 * 1024 + 4)):
            with self.subTest(audio_type=type(audio).__name__, size=len(str(audio))):
                with self.assertRaises(ValueError):
                    self.host.validate({'action': 'export', 'word': 'hello', 'videoAudio': audio})
        with self.assertRaises(ValueError):
            self.host.validate({'action': 'lookup', 'word': 'hello', 'videoAudio': valid})


class NativeTests(unittest.TestCase):
    def host(self, raw, data=DATA, worker=WORKER):
        with tempfile.TemporaryDirectory() as folder:
            shutil.copy(ROOT / 'native/host.py', folder)
            (Path(folder) / 'enghelper-bridge').symlink_to(worker)
            env = dict(os.environ, ENGHELPER_DATA_DIR=str(data))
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

    def test_outdated_worker_is_rejected_before_creating_a_note(self):
        with tempfile.TemporaryDirectory() as folder:
            worker = Path(folder) / 'old-worker'
            actions = Path(folder) / 'actions.jsonl'
            worker.write_text('#!/usr/bin/env python3\n'
                              'import json, sys\n'
                              'request = json.load(sys.stdin)\n'
                              f'with open({str(actions)!r}, "a") as log:\n'
                              '    log.write(request["action"] + "\\n")\n'
                              'print(json.dumps({"ok": True, "result": {"export": True}}))\n')
            worker.chmod(0o755)
            result = self.host(frame({'action': 'export', 'word': 'hello',
                'videoAudio': base64.b64encode(b'\x1a\x45\xdf\xa3webm audio').decode()}),
                worker=worker)[0]
            self.assertFalse(result['ok'], result)
            self.assertIn('Native worker is outdated', result['error'])
            self.assertIn('native/install.sh', result['error'])
            self.assertEqual(actions.read_text().splitlines(), ['status'])

    def test_offline_dictionary_lookup(self):
        result = self.host(frame({'action': 'lookup', 'word': 'hello', 'sentence': ''}))[0]
        self.assertTrue(result['ok'], result)
        self.assertEqual(result['result']['word'], 'hello')
        for key in ('example', 'inflection'):
            self.assertIsInstance(result['result'][key], str)
        for key in ('synonyms', 'forms', 'labels', 'glosses'):
            self.assertIsInstance(result['result'][key], list)
            self.assertTrue(all(isinstance(value, str) for value in result['result'][key]))
        self.assertIsInstance(result['result']['components'], list)
        for component in result['result']['components']:
            self.assertEqual(set(component), {'part', 'meaning'})
            self.assertTrue(all(isinstance(value, str) for value in component.values()))
        self.assertIsInstance(result['result']['senses'], list)
        self.assertLessEqual(len(result['result']['senses']), 3)
        for sense in result['result']['senses']:
            self.assertEqual(set(sense), {'pos', 'definition', 'translations'})
            self.assertIsInstance(sense['pos'], str)
            self.assertIsInstance(sense['definition'], str)
            self.assertIsInstance(sense['translations'], list)
            self.assertTrue(all(isinstance(value, str) for value in sense['translations']))
        if Path(DATA, 'wiktionary.tsv').exists():
            self.assertTrue(result['result']['definition'] or result['result']['translation'])

    def test_export_serializes_dictionary_and_video_audio_into_lapis_fields(self):
        captured = []
        anki_error = None
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                captured.append(request)
                payload = json.dumps({'result': None if anki_error else 12345, 'error': anki_error}).encode()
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
        with tempfile.TemporaryDirectory() as data_dir:
            audio_dir = Path(data_dir) / 'audio'
            audio_dir.mkdir()
            (audio_dir / 'index.tsv').write_text('hello\thttps://upload.wikimedia.org/audio/en-us-test.ogg\n')
            (audio_dir / 'hello.mp3').write_bytes(b'dictionary audio fixture')
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                result = self.host(frame({'action': 'export', 'word': 'hello',
                    'sentence': 'Say hello now', 'definition': '<script>edited</script>',
                    'translation': 'привет', 'sentenceTranslation': 'Скажи привет',
                    'source': 'Example <video>', 'url': 'javascript:alert(1)',
                    'videoAudio': base64.b64encode(b'\x1a\x45\xdf\xa3webm audio').decode(),
                    'tags': ['mine', 'two words']}), data_dir)[0]
                anki_error = 'cannot save audio attachment'
                failed = self.host(frame({'action': 'export', 'word': 'hello',
                    'videoAudio': base64.b64encode(b'\x1a\x45\xdf\xa3webm audio').decode()}), data_dir)[0]
            finally:
                server.shutdown()
                thread.join()
                server.server_close()
        self.assertTrue(result['ok'], result)
        self.assertFalse(failed['ok'], failed)
        self.assertEqual(failed['error'], 'cannot save audio attachment')
        self.assertEqual(len(captured), 2)
        self.assertEqual(captured[0]['action'], 'addNote')
        note = captured[0]['params']['note']
        self.assertEqual(note['fields']['Expression'], 'hello')
        self.assertEqual(note['fields']['MainDefinition'], '<div>&lt;script&gt;edited&lt;/script&gt;</div>')
        self.assertIn('<b>hello</b>', note['fields']['Sentence'])
        self.assertIn('Example &lt;video&gt;', note['fields']['MiscInfo'])
        self.assertNotIn('[sound:', note['fields']['MiscInfo'])
        self.assertEqual(len(note['audio']), 2)
        dictionary_audio, video_audio = note['audio']
        self.assertEqual(dictionary_audio['path'], str(audio_dir / 'hello.mp3'))
        self.assertEqual(dictionary_audio['fields'], ['ExpressionAudio'])
        self.assertEqual(video_audio['data'], base64.b64encode(b'\x1a\x45\xdf\xa3webm audio').decode())
        self.assertTrue(video_audio['filename'].endswith('.webm'))
        self.assertEqual(video_audio['fields'], ['SentenceAudio'])
        self.assertNotIn('href="javascript:', note['fields']['MiscInfo'])
        self.assertIn('mine', note['tags'])
        self.assertIn('two_words', note['tags'])
        self.assertIn('subplayer', note['tags'])
        self.assertNotIn('enghelper', note['tags'])


if __name__ == '__main__':
    unittest.main()
