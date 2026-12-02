import base64
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from http.server import ThreadingHTTPServer
import io
import json
from pathlib import Path
import struct
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import uuid
import zipfile

from serve import GameHandler, load_default_port
from server_saves import SaveError, SaveStore


def payload(player='小明', device='iPad', content=b'progress', key=None, extra=None):
    name = player.encode('utf-8')
    users = struct.pack('<IHH', 14, 1, len(name)) + name + struct.pack('<II', 10, 1)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr('userdata/users.dat', users)
        archive.writestr('userdata/user1.dat', content)
        for path, data in (extra or {}).items():
            archive.writestr(path, data)
    return {'archive': base64.b64encode(buffer.getvalue()).decode(),
            'deviceName': device, 'creationKey': key or uuid.uuid4().hex}


class SaveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = SaveStore(self.temp.name)

    def test_names_idempotence_and_restart(self):
        first = payload()
        saves = [self.store.write(first), self.store.write(payload()),
                 self.store.write(payload()), self.store.write(payload())]
        self.assertEqual(saves[0]['name'], '小明')
        self.assertEqual(saves[1]['name'], '小明 · iPad')
        self.assertEqual(saves[2]['name'], '小明 · iPad · ' + saves[2]['createdAt'][:10])
        self.assertTrue(saves[3]['name'].endswith(' (2)'))
        self.assertEqual(self.store.write(first)['id'], saves[0]['id'])
        reopened = SaveStore(self.temp.name)
        self.assertEqual(len(reopened.list()), 4)
        self.assertEqual(reopened.download(saves[0]['id'])[1], base64.b64decode(first['archive']))

    def test_revisions_conflicts_and_history(self):
        save = self.store.write(payload())
        for revision in range(1, 9):
            update = payload(content=str(revision).encode())
            update['revision'] = revision
            save = self.store.write(update, save['id'])
        self.assertEqual(save['revision'], 9)
        self.assertEqual(len(list((Path(self.temp.name) / save['id']).glob('*.zip'))), 6)
        stale = payload(content=b'other device')
        stale['revision'] = 1
        with self.assertRaises(SaveError) as error:
            self.store.write(stale, save['id'])
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.store.download(save['id'])[0]['revision'], 9)

    def test_concurrent_writers_and_names(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            saves = list(pool.map(self.store.write, [payload() for _ in range(4)]))
        self.assertEqual(len({save['name'] for save in saves}), 4)
        slot = saves[0]
        def update(content):
            data = payload(content=content)
            data['revision'] = 1
            try: return self.store.write(data, slot['id'])['revision']
            except SaveError as error: return error.status
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(update, [b'first', b'second'])), [2, 409])

    def test_archive_validation(self):
        for path in ['userdata/../../outside', '/userdata/file', 'other/file', 'userdata\\file']:
            with self.subTest(path=path), self.assertRaises(SaveError):
                self.store.write(payload(extra={path: b'bad'}))
        with self.assertRaises(SaveError):
            self.store.write({'archive': 'not-a-zip', 'creationKey': uuid.uuid4().hex})

    def test_http_roundtrip_and_private_files(self):
        web_root = Path(self.temp.name) / 'site'
        web_root.mkdir()
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(GameHandler, directory=str(web_root)))
        server.save_store = SaveStore(web_root / 'server-saves')
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = 'http://127.0.0.1:' + str(server.server_port)
        request = Request(base + '/api/saves', json.dumps(payload()).encode(), {'Content-Type': 'application/json'})
        with urlopen(request) as response:
            slot = json.load(response)['save']
        with urlopen(base + '/api/saves/' + slot['id']) as response:
            self.assertEqual(response.headers['X-Save-Revision'], '1')
            self.assertTrue(zipfile.is_zipfile(io.BytesIO(response.read())))
        with urlopen(base + '/api/saves') as response:
            self.assertEqual(len(json.load(response)['saves']), 1)
            self.assertEqual(response.headers['Cache-Control'], 'no-store')
        request.add_header('Origin', 'http://other.example')
        with self.assertRaises(HTTPError) as error:
            urlopen(request)
        self.assertEqual(error.exception.code, 403)
        for method in ('GET', 'HEAD'):
            with self.subTest(method=method), self.assertRaises(HTTPError) as error:
                urlopen(Request(base + '/server-saves/' + slot['id'] + '.json', method=method))
            self.assertEqual(error.exception.code, 403)


class ServerConfigTests(unittest.TestCase):
    def test_default_and_published_ports(self):
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder) / 'server-config.json'
            self.assertEqual(load_default_port(config), 8081)
            config.write_text('{"port": 8082}')
            self.assertEqual(load_default_port(config), 8082)
            for port in [0, 65536, True, '8082', None]:
                config.write_text(json.dumps({'port': port}))
                with self.subTest(port=port), self.assertRaises(ValueError):
                    load_default_port(config)


if __name__ == '__main__':
    unittest.main()
