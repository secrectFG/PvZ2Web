#!/usr/bin/env python3
"""Run the portable game from this folder with Python's standard library."""

import argparse
import errno
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import socket
import subprocess
import sys
from urllib.request import urlopen
from urllib.parse import unquote, urlsplit

from server_saves import MAX_REQUEST_BYTES, SaveError, SaveStore


ROOT = Path(__file__).resolve().parent


class GameHandler(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map,
                          **{'.wasm': 'application/wasm', '.js': 'text/javascript',
                             '.webmanifest': 'application/manifest+json'})

    def end_headers(self):
        # Reload fixes immediately without disabling caching of the large pak.
        if self.path.startswith('/api/') or self.path.split('?', 1)[0].endswith(('/', '.html', '.js', '.css', '.webmanifest')):
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def json_response(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def protected_path(self):
        target = Path(self.translate_path(unquote(urlsplit(self.path).path))).resolve()
        root = self.server.save_store.directory
        return target == root or root in target.parents

    def do_GET(self):
        path = urlsplit(self.path).path
        try:
            if path == '/api/saves':
                self.json_response({'version': 1, 'saves': self.server.save_store.list()})
            elif path.startswith('/api/saves/'):
                slot_id = path[len('/api/saves/'):]
                meta, body = self.server.save_store.download(slot_id)
                self.send_response(200)
                self.send_header('Content-Type', 'application/zip')
                self.send_header('Content-Length', str(len(body)))
                self.send_header('X-Save-Revision', str(meta['revision']))
                self.end_headers()
                self.wfile.write(body)
            elif path.startswith('/api/'):
                self.json_response({'error': '找不到这个接口。'}, 404)
            elif self.protected_path():
                self.send_error(403)
            else:
                super().do_GET()
        except SaveError as error:
            self.json_response({'error': str(error)}, error.status)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (OSError, ValueError):
            self.json_response({'error': '读取服务器存档失败。'}, 500)

    def do_HEAD(self):
        if self.protected_path():
            self.send_error(403)
        else:
            super().do_HEAD()

    def do_POST(self):
        path = urlsplit(self.path).path
        if path != '/api/saves' and not path.startswith('/api/saves/'):
            self.json_response({'error': '找不到这个接口。'}, 404)
            return
        try:
            origin = self.headers.get('Origin')
            if origin and urlsplit(origin).netloc != self.headers.get('Host'):
                raise SaveError('只能从游戏页面同步存档。', 403)
            if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
                raise SaveError('请使用 JSON 提交存档。', 415)
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= MAX_REQUEST_BYTES:
                raise SaveError('请求过大或为空。', 413)
            self.connection.settimeout(20)
            payload = json.loads(self.rfile.read(size))
            slot_id = path[len('/api/saves/'):] if path != '/api/saves' else None
            meta = self.server.save_store.write(payload, slot_id)
            self.json_response({'save': meta})
        except SaveError as error:
            self.json_response({'error': str(error)}, error.status)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (ValueError, UnicodeError):
            self.json_response({'error': '请求格式无效。'}, 400)
        except OSError:
            self.json_response({'error': '写入服务器存档失败，请检查磁盘空间。'}, 500)


def lan_addresses():
    addresses = []
    for interface in ('en0', 'en1', 'en2'):
        try:
            result = subprocess.run(
                ['/usr/sbin/ipconfig', 'getifaddr', interface],
                capture_output=True, text=True, timeout=2,
            )
            address = result.stdout.strip()
            socket.inet_aton(address)
            if result.returncode == 0 and not address.startswith('127.') and address not in addresses:
                addresses.append(address)
        except (OSError, subprocess.TimeoutExpired):
            pass
    if not addresses:
        try:
            addresses = [address for address in socket.gethostbyname_ex(socket.gethostname())[2]
                         if not address.startswith('127.')]
        except OSError:
            pass
    return addresses


def show_urls(port):
    print('\n植物大战僵尸网页版')
    print('本机打开：http://127.0.0.1:{}/'.format(port))
    for address in lan_addresses():
        print('iPad 打开：http://{}:{}/'.format(address, port))
    print('iPad 和这台 Mac 请连接同一 Wi-Fi。')


def same_game_running(port):
    expected = (ROOT / 'index.html').read_bytes()
    try:
        with urlopen('http://127.0.0.1:{}/index.html'.format(port), timeout=2) as response:
            if response.status != 200 or response.read(len(expected) + 1) != expected:
                return False
        with urlopen('http://127.0.0.1:{}/api/saves'.format(port), timeout=2) as response:
            return json.load(response).get('version') == 1
    except (OSError, ValueError):
        return False


def open_game(port):
    if sys.platform == 'darwin':
        subprocess.Popen(['/usr/bin/open', 'http://127.0.0.1:{}/'.format(port)])


def load_default_port(config_path):
    if not config_path.exists():
        return 8081
    config = json.loads(config_path.read_text(encoding='utf-8'))
    port = config.get('port') if isinstance(config, dict) else None
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError('server-config.json 的 port 必须是 1 到 65535 之间的整数')
    return port


def main():
    parser = argparse.ArgumentParser(description='启动植物大战僵尸网页版服务器')
    parser.add_argument('--port', type=int, help='端口，默认读取 server-config.json；未配置时为 8081')
    parser.add_argument('--no-open', action='store_true', help='不自动打开本机浏览器')
    parser.add_argument('--save-dir', type=Path, default=ROOT / 'server-saves', help='服务器存档目录')
    args = parser.parse_args()
    if args.port is None:
        try:
            args.port = load_default_port(ROOT / 'server-config.json')
        except (OSError, ValueError) as error:
            parser.error(str(error))
    if not 0 <= args.port <= 65535:
        parser.error('端口必须在 0 到 65535 之间')
    if not (ROOT / 'index.html').is_file():
        print('找不到 index.html，请把启动脚本放在游戏目录中。', file=sys.stderr)
        return 1

    try:
        server = ThreadingHTTPServer(('0.0.0.0', args.port), partial(GameHandler, directory=str(ROOT)))
        server.save_store = SaveStore(args.save_dir)
    except OSError as error:
        if error.errno == errno.EADDRINUSE and same_game_running(args.port):
            show_urls(args.port)
            print('\n游戏服务器已经在运行，直接使用上面的网址即可。')
            print('停止服务请回到原来的服务器终端按 Control + C。')
            if not args.no_open:
                open_game(args.port)
            if sys.stdin.isatty():
                input('\n按回车关闭这个窗口……')
            return 0
        print('启动失败：{}。请检查端口 {} 是否被其他程序占用。'.format(error, args.port), file=sys.stderr)
        return 1

    show_urls(server.server_port)
    print('\n保持此终端窗口打开；停止服务器请按 Control + C。\n', flush=True)
    if not args.no_open:
        open_game(server.server_port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n服务器已停止。')
    finally:
        server.server_close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
