#!/usr/bin/env python3
"""Publish the repository's portable web bundle with verified full backups."""

import argparse
from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import uuid
from zoneinfo import ZoneInfo


REPO = Path(__file__).resolve().parents[1]
BUNDLE = REPO / 'wasm' / 'portable'
FILES = (
    'README.md', 'index.html', 'pvz-portable.html', 'pvz-portable.js',
    'pvz-portable.wasm', 'pvz-launcher.js', 'pvz-input.js', 'pvz-input.css',
    'pvz-controls.js', 'pvz-controls.css', 'pvz-server-saves.js', 'jszip.min.js',
    'manifest.webmanifest', 'apple-touch-icon.png', 'icon-512.png',
    'serve.py', 'server_saves.py', 'test_server_saves.py', '启动游戏服务器.command',
)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def fingerprint(root):
    result = {}
    for path in sorted(root.rglob('*')):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink():
            result[relative] = {'link': os.readlink(path)}
        elif path.is_file():
            digest = hashlib.sha256()
            with path.open('rb') as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(block)
            result[relative] = {'sha256': digest.hexdigest(), 'mode': path.stat().st_mode & 0o777}
        elif path.is_dir():
            result[relative] = {'directory': True}
    return result


def bundle_hashes(source):
    for name in FILES:
        if not (source / name).is_file() or (source / name).is_symlink():
            raise ValueError('发布文件缺失或是符号链接：' + str(source / name))
    if (source / 'pvz-portable.wasm').read_bytes()[:8] != b'\x00asm\x01\x00\x00\x00':
        raise ValueError('WASM 文件无效')
    return {name: hashlib.sha256((source / name).read_bytes()).hexdigest() for name in FILES}


def check_game(path):
    if not path.is_dir() or not all((path / name).is_file() for name in ('index.html', 'serve.py', 'pvz-portable.wasm')):
        raise ValueError('目标必须是已有游戏目录；新目录请使用 --initialize-from：' + str(path))


def port_available(port):
    if not 1 <= port <= 65535:
        raise ValueError('端口必须在 1 到 65535 之间')
    with socket.socket() as probe:
        probe.bind(('0.0.0.0', port))


def release_id():
    return datetime.now(ZoneInfo('Asia/Singapore')).strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:8]


@contextmanager
def release_lock(root):
    import fcntl
    root.mkdir(parents=True, exist_ok=True)
    with (root / '.release.lock').open('a') as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError('另一次发布正在进行，请稍后重试') from None
        yield


def make_backup(target, root, identifier):
    """Verify the complete snapshot before allowing any replacement."""
    backup = root / identifier
    backup.mkdir()
    before = fingerprint(target)
    shutil.copytree(target, backup / 'game', symlinks=True)
    if fingerprint(backup / 'game') != before or fingerprint(target) != before:
        raise ValueError('备份校验失败或游戏目录仍在变化；已停止发布，请先停止服务器')
    write_json(backup / 'backup.json', {
        'format': 1, 'target': str(target), 'id': identifier,
        'createdAt': datetime.now(ZoneInfo('Asia/Singapore')).isoformat(),
        'files': before,
    })
    return backup


def verify_backup(backup, target):
    target = Path(target).resolve()
    metadata = read_json(backup / 'backup.json')
    if metadata['format'] != 1 or metadata['target'] != str(target):
        raise ValueError('备份不属于这个游戏目录')
    if fingerprint(backup / 'game') != metadata['files']:
        raise ValueError('备份文件校验失败，不能回滚')


def swap_game(stage, target, verify):
    """Keep the previous directory until the new copy passes verification."""
    previous = target.with_name('.' + target.name + '.previous-' + uuid.uuid4().hex)
    os.replace(target, previous)
    try:
        os.replace(stage, target)
        verify(target)
    except BaseException:
        if target.exists():
            os.replace(target, stage)
        os.replace(previous, target)
        raise
    shutil.rmtree(previous)


def git_info():
    try:
        commit = subprocess.check_output(['git', '-C', str(REPO), 'rev-parse', 'HEAD'], text=True).strip()
        dirty = bool(subprocess.check_output(['git', '-C', str(REPO), 'status', '--porcelain'], text=True))
        return {'commit': commit, 'dirty': dirty}
    except (OSError, subprocess.CalledProcessError):
        return {'commit': None, 'dirty': None}


def deploy(target, port, source=BUNDLE, backup_root=None, initialize_from=None, restore=None):
    target = Path(target).expanduser().resolve()
    source = Path(source).resolve()
    backup_root = Path(backup_root).expanduser().resolve() if backup_root else target.parent / 'pvz-release-backups' / target.name
    if target == REPO or target in REPO.parents or REPO in target.parents:
        raise ValueError('发布目标必须在源码仓库之外')
    if target == backup_root or target in backup_root.parents or backup_root in target.parents:
        raise ValueError('备份目录与游戏目录不能相互包含')
    if source == target or target in source.parents or source in target.parents:
        raise ValueError('发布源与目标目录不能相互包含')
    expected = bundle_hashes(source) if restore is None else None
    port_available(port)
    identifier = release_id()
    target.parent.mkdir(parents=True, exist_ok=True)
    with release_lock(backup_root):
        if restore is not None:
            restore = Path(restore).expanduser().resolve()
            verify_backup(restore, target)
        if initialize_from:
            baseline = Path(initialize_from).expanduser().resolve()
            if target.exists():
                raise ValueError('--initialize-from 只用于尚不存在的新游戏目录')
            check_game(baseline)
            if baseline == target or target in baseline.parents or baseline in target.parents:
                raise ValueError('初始游戏目录与目标不能相互包含')
            with tempfile.TemporaryDirectory(prefix='.' + target.name + '.seed-', dir=target.parent) as temporary:
                seeded = Path(temporary) / 'game'
                # Preview starts with its own saves; keep resources and working engine.
                shutil.copytree(baseline, seeded, symlinks=True, ignore=shutil.ignore_patterns(
                    'server-saves', '__pycache__', '.DS_Store', '*.bak', '*.pre-*',
                    '.*backup*', '.server-*', '*.log'))
                os.replace(seeded, target)
        check_game(target)
        backup = make_backup(target, backup_root, identifier)
        with tempfile.TemporaryDirectory(prefix='.' + target.name + '.stage-', dir=target.parent) as temporary:
            stage = Path(temporary) / 'game'
            shutil.copytree((restore or backup) / 'game', stage, symlinks=True)
            if restore is None:
                for name in FILES:
                    destination = stage / name
                    # Replace the entry itself, never follow a deployed symlink.
                    if destination.is_symlink():
                        destination.unlink()
                    shutil.copy2(source / name, destination)
                if bundle_hashes(stage) != expected:
                    raise ValueError('待发布文件与仓库不一致，已停止发布')
            else:
                # Roll code back while retaining the newest player progress.
                saves = stage / 'server-saves'
                if saves.is_symlink():
                    saves.unlink()
                elif saves.exists():
                    shutil.rmtree(saves)
                if (backup / 'game/server-saves').exists():
                    shutil.copytree(backup / 'game/server-saves', saves, symlinks=True)
            if restore is not None:
                expected = bundle_hashes(stage)
            for name in ('server-config.json', 'release.json'):
                if (stage / name).is_symlink():
                    (stage / name).unlink()
            write_json(stage / 'server-config.json', {'port': port})
            write_json(stage / 'release.json', {
                'id': identifier, 'publishedAt': datetime.now(ZoneInfo('Asia/Singapore')).isoformat(),
                'target': str(target), 'port': port, 'backup': str(backup),
                'source': str(restore / 'game' if restore else source), 'git': git_info(), 'files': expected,
                'restoredFrom': str(restore) if restore else None,
            })
            ready = fingerprint(stage)
            def verify(path):
                if fingerprint(path) != ready:
                    raise ValueError('发布后校验失败，正在自动恢复原目录')
            swap_game(stage, target, verify)
        return {'version': identifier, 'target': str(target), 'backup': str(backup), 'url': f'http://127.0.0.1:{port}/'}


def main():
    parser = argparse.ArgumentParser(description='从仓库发布网页版；每次完整备份，校验失败自动恢复')
    parser.add_argument('action', choices=('publish', 'rollback'))
    parser.add_argument('--target', required=True, type=Path, help='游戏运行目录')
    parser.add_argument('--port', required=True, type=int, help='游戏端口，发布前必须空闲')
    parser.add_argument('--backup-root', type=Path, help='默认：游戏目录旁 pvz-release-backups/游戏目录名')
    parser.add_argument('--initialize-from', type=Path, help='新建验证游戏时，从已有游戏复制可运行基线和资源，不复制存档')
    parser.add_argument('--backup', type=Path, help='rollback 使用的备份目录')
    args = parser.parse_args()
    if args.action == 'rollback' and (not args.backup or args.initialize_from):
        parser.error('rollback 必须指定 --backup，且不能使用 --initialize-from')
    if args.action == 'publish' and args.backup:
        parser.error('--backup 只用于 rollback')
    try:
        result = deploy(args.target, args.port, backup_root=args.backup_root,
                        initialize_from=args.initialize_from, restore=args.backup)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, '发布停止：' + str(error) + '\n')
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print('启动：python3 ' + str(args.target.resolve() / 'serve.py') + ' --no-open')


if __name__ == '__main__':
    main()
