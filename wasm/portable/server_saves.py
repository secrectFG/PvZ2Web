"""Persistent, versioned save slots for the LAN game server (standard library only)."""

import base64
import binascii
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import struct
import threading
import unicodedata
import uuid
import zipfile


MAX_REQUEST_BYTES = 48 * 1024 * 1024
MAX_SAVE_BYTES = 32 * 1024 * 1024
MAX_EXPANDED_BYTES = 64 * 1024 * 1024


class SaveError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def clean_name(value, fallback):
    value = unicodedata.normalize('NFC', str(value or ''))
    value = ''.join(c for c in value if not unicodedata.category(c).startswith('C'))
    return value.strip()[:80] or fallback


def player_name(data):
    """users.dat: version(u32), count(u16), [UTF-8 name(u16 length), useSeq, id]."""
    try:
        count = struct.unpack_from('<H', data, 4)[0]
        if count > 200:
            return ''
        offset, players = 6, []
        for _ in range(count):
            length = struct.unpack_from('<H', data, offset)[0]
            offset += 2
            name = data[offset:offset + length].decode('utf-8')
            offset += length
            sequence, _ = struct.unpack_from('<II', data, offset)
            offset += 8
            players.append((sequence, name))
        return max(players)[1] if players else ''
    except (struct.error, UnicodeError, ValueError):
        return ''


def decode_archive(encoded):
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, TypeError, binascii.Error):
        raise SaveError('存档数据不是有效的 Base64。')
    if len(raw) > MAX_SAVE_BYTES:
        raise SaveError('存档 ZIP 超过 32 MiB。', 413)
    files = {}
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            if len(entries) > 4096:
                raise SaveError('存档文件过多。')
            if sum(entry.file_size for entry in entries) > MAX_EXPANDED_BYTES:
                raise SaveError('存档解压后超过 64 MiB。', 413)
            for entry in entries:
                name = entry.filename
                path = PurePosixPath(name)
                if ('\\' in name or '\x00' in name or path.is_absolute()
                        or '..' in path.parts or not path.parts or path.parts[0] != 'userdata'):
                    raise SaveError('存档只能包含 userdata/ 内的文件。')
                if entry.is_dir():
                    continue
                if len(path.parts) < 2 or name in files:
                    raise SaveError('存档文件路径无效或重复。')
                files[name] = archive.read(entry)
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError, EOFError):
        raise SaveError('无法读取存档 ZIP。')
    if not files:
        raise SaveError('没有可保存的存档文件。')
    digest = hashlib.sha256()
    for name, data in sorted(files.items()):
        digest.update(name.encode('utf-8') + b'\x00')
        digest.update(struct.pack('<Q', len(data)))
        digest.update(data)
    return raw, digest.hexdigest(), clean_name(player_name(files.get('userdata/users.dat', b'')), '未命名玩家')


class SaveStore:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()

    @staticmethod
    def public(meta):
        return {key: value for key, value in meta.items() if key not in ('creationKey', 'digest')}

    def _all(self):
        return [json.loads(path.read_text(encoding='utf-8')) for path in self.directory.glob('*.json')]

    def list(self):
        with self.lock:
            return [self.public(meta) for meta in sorted(self._all(), key=lambda m: m['updatedAt'], reverse=True)]

    def _read(self, slot_id):
        if not re.fullmatch(r'[0-9a-f]{32}', slot_id):
            raise SaveError('找不到这个服务器存档。', 404)
        path = self.directory / (slot_id + '.json')
        if not path.is_file():
            raise SaveError('找不到这个服务器存档。', 404)
        return json.loads(path.read_text(encoding='utf-8'))

    def download(self, slot_id):
        with self.lock:
            meta = self._read(slot_id)
            data = (self.directory / slot_id / (str(meta['revision']) + '.zip')).read_bytes()
            return self.public(meta), data

    def _label(self, player, device, created_at, exclude=None):
        used = {m['name'].casefold() for m in self._all() if m['id'] != exclude}
        candidates = [player, player + ' · ' + device, player + ' · ' + device + ' · ' + created_at[:10]]
        for candidate in candidates:
            if candidate.casefold() not in used:
                return candidate
        number = 2
        while candidates[-1].casefold() + ' (' + str(number) + ')' in used:
            number += 1
        return candidates[-1] + ' (' + str(number) + ')'

    def write(self, payload, slot_id=None):
        if not isinstance(payload, dict):
            raise SaveError('请求格式无效。')
        raw, digest, player = decode_archive(payload.get('archive'))
        device = clean_name(payload.get('deviceName'), '未知设备')
        now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')
        with self.lock:
            if slot_id:
                meta = self._read(slot_id)
                # A retry after a lost response can acknowledge already committed bytes.
                if meta['digest'] == digest:
                    return self.public(meta)
                if payload.get('revision') != meta['revision']:
                    raise SaveError('另一台设备已更新此存档，请重新选择存档，或将本机进度另存为新存档。', 409)
            else:
                key = payload.get('creationKey')
                if not isinstance(key, str) or not re.fullmatch(r'[a-zA-Z0-9-]{16,80}', key):
                    raise SaveError('缺少存档创建标识。')
                existing = next((m for m in self._all() if m['creationKey'] == key), None)
                if existing:
                    if existing['digest'] != digest:
                        raise SaveError('此存档已经创建，请刷新列表后继续。', 409)
                    return self.public(existing)
                slot_id = uuid.uuid4().hex
                meta = {'id': slot_id, 'createdAt': now, 'revision': 0, 'creationKey': key}
            meta.update(name=self._label(player, device, meta['createdAt'], slot_id),
                        playerName=player, deviceName=device, updatedAt=now,
                        revision=meta['revision'] + 1, size=len(raw), digest=digest)
            folder = self.directory / slot_id
            folder.mkdir(exist_ok=True)
            archive_path = folder / (str(meta['revision']) + '.zip')
            archive_path.write_bytes(raw)
            index_path = self.directory / (slot_id + '.json')
            temporary = index_path.with_suffix('.tmp')
            temporary.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding='utf-8')
            temporary.replace(index_path)
            # Retain five earlier versions, in addition to the current snapshot.
            versions = sorted(folder.glob('*.zip'), key=lambda p: int(p.stem), reverse=True)
            for old in versions[6:]:
                old.unlink()
            return self.public(meta)
