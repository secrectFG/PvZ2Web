"""Exercise full backups, publication failure recovery and save-preserving rollback."""

import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import release_web as release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / 'source'
        self.source.mkdir()
        for name in release.FILES:
            (self.source / name).write_bytes(b'new ' + name.encode())
        (self.source / 'pvz-portable.wasm').write_bytes(b'\x00asm\x01\x00\x00\x00')
        self.target = self.root / 'game'
        shutil.copytree(self.source, self.target)
        (self.target / 'index.html').write_text('working old page')
        (self.target / 'main.pak').write_bytes(b'game resources')
        (self.target / 'properties').mkdir()
        (self.target / 'properties/default.xml').write_text('properties')
        (self.target / 'server-saves').mkdir()
        (self.target / 'server-saves/progress.zip').write_bytes(b'original save')
        self.patched_port = patch.object(release, 'port_available')
        self.patched_port.start()
        self.addCleanup(self.patched_port.stop)
        self.patched_git = patch.object(release, 'git_info', return_value={'commit': 'test', 'dirty': True})
        self.patched_git.start()
        self.addCleanup(self.patched_git.stop)

    def publish(self, **kwargs):
        return release.deploy(self.target, 8082, source=self.source, **kwargs)

    def test_complete_backup_and_source_exact_publication(self):
        before = release.fingerprint(self.target)
        result = self.publish()
        backup = Path(result['backup'])
        self.assertEqual(release.fingerprint(backup / 'game'), before)
        release.verify_backup(backup, self.target)
        self.assertEqual(release.bundle_hashes(self.target), release.bundle_hashes(self.source))
        self.assertEqual((self.target / 'main.pak').read_bytes(), b'game resources')
        self.assertEqual((self.target / 'server-saves/progress.zip').read_bytes(), b'original save')
        self.assertEqual(json.loads((self.target / 'server-config.json').read_text())['port'], 8082)
        self.assertNotIn(self.target, backup.parents)

    def test_failed_backup_never_replaces_game(self):
        before = release.fingerprint(self.target)
        copy = shutil.copytree
        def corrupt_copy(source, destination, *args, **kwargs):
            result = copy(source, destination, *args, **kwargs)
            (Path(destination) / 'index.html').write_text('damaged copy')
            return result
        with patch.object(release.shutil, 'copytree', side_effect=corrupt_copy):
            with self.assertRaisesRegex(ValueError, '备份校验失败'):
                self.publish()
        self.assertEqual(release.fingerprint(self.target), before)

    def test_after_swap_failure_restores_original_directory(self):
        stage = self.root / 'stage'
        shutil.copytree(self.source, stage)
        before = release.fingerprint(self.target)
        def fail(_):
            raise ValueError('verification failed')
        with self.assertRaisesRegex(ValueError, 'verification failed'):
            release.swap_game(stage, self.target, fail)
        self.assertEqual(release.fingerprint(self.target), before)

    def test_rollback_backs_up_current_game_and_preserves_latest_saves(self):
        initial = self.publish()
        (self.target / 'server-saves/progress.zip').write_bytes(b'new progress')
        before_rollback = release.fingerprint(self.target)
        restored = self.publish(restore=Path(initial['backup']))
        self.assertEqual((self.target / 'index.html').read_text(), 'working old page')
        self.assertEqual((self.target / 'server-saves/progress.zip').read_bytes(), b'new progress')
        self.assertEqual(release.fingerprint(Path(restored['backup']) / 'game'), before_rollback)
        self.assertNotEqual(restored['backup'], initial['backup'])

    def test_corrupted_backup_is_rejected_without_mutation(self):
        initial = self.publish()
        (Path(initial['backup']) / 'game/index.html').write_text('corrupted')
        before = release.fingerprint(self.target)
        with self.assertRaisesRegex(ValueError, '备份文件校验失败'):
            self.publish(restore=Path(initial['backup']))
        self.assertEqual(release.fingerprint(self.target), before)

    def test_new_preview_has_playable_baseline_backup_and_independent_saves(self):
        preview = self.root / 'preview'
        result = release.deploy(preview, 8082, source=self.source, initialize_from=self.target)
        baseline = Path(result['backup']) / 'game'
        self.assertEqual((baseline / 'index.html').read_text(), 'working old page')
        self.assertEqual((baseline / 'main.pak').read_bytes(), b'game resources')
        self.assertFalse((preview / 'server-saves').exists())
        self.assertEqual((self.target / 'server-saves/progress.zip').read_bytes(), b'original save')

    def test_nested_backup_directory_is_rejected(self):
        before = release.fingerprint(self.target)
        with self.assertRaisesRegex(ValueError, '不能相互包含'):
            self.publish(backup_root=self.target / 'backups')
        self.assertEqual(release.fingerprint(self.target), before)


if __name__ == '__main__':
    unittest.main()
