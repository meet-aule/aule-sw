"""Synthetic backup files only; no backup contents or remote connections."""

import hashlib
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "offsite_health", Path(__file__).with_name("offsite-health.py")
)
health = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(health)
NOW = 1_800_000_000


class OffsiteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.backups = self.root / "backups"
        day = self.backups / "2026-11-23"
        day.mkdir(parents=True)
        self.backup = day / "aule-20261123T120000Z.sql.gz"
        self.backup.write_bytes(b"synthetic dump" * 512)
        os.utime(self.backup, (NOW - 60, NOW - 60))
        self.sidecar = self.backup.with_name(self.backup.name + ".sha256")
        self.sidecar.write_text(
            hashlib.sha256(self.backup.read_bytes()).hexdigest()
            + "  "
            + self.backup.name
            + "\n"
        )
        self.report = self.root / "latest.json"

    def publish(self, status: int = 0) -> bool:
        return health.publish(self.backups, self.report, status, NOW)

    def test_valid_copy_exposes_only_health_and_expires(self) -> None:
        self.assertTrue(self.publish())
        self.assertTrue(health.healthy(self.report, NOW))
        self.assertTrue(health.healthy(self.report, NOW + 26 * 3600))
        self.assertFalse(health.healthy(self.report, NOW + 26 * 3600 + 1))
        self.assertEqual(
            set(json.loads(self.report.read_text())),
            {"version", "ok", "verified_at", "backup_at"},
        )
        self.assertEqual(self.report.stat().st_mode & 0o777, 0o644)
        self.assertNotIn(self.backup.name, self.report.read_text())

    def test_a_newer_file_of_another_kind_is_not_taken_for_a_backup(self) -> None:
        # Encrypted dumps are no longer made; a stray one cannot stand in for a dump.
        stray = self.backup.with_name("aule-20261123T180000Z.sql.gz.gpg")
        stray.write_bytes(b"synthetic" * 512)
        os.utime(stray, (NOW, NOW))
        stray.with_name(stray.name + ".sha256").write_text("0" * 64 + "  " + stray.name + "\n")
        self.assertTrue(self.publish())
        self.assertEqual(
            json.loads(self.report.read_text())["backup_at"], self.backup.stat().st_mtime
        )

    def test_an_encrypted_dump_counts_and_its_checksum_is_verified(self) -> None:
        # The copy holds ciphertext only: it checks the file it has, not the database.
        encrypted = self.backup.with_name("aule-20261123T130000Z.sql.gz.age")
        encrypted.write_bytes(b"age-encryption.org/v1\nsynthetic" * 512)
        os.utime(encrypted, (NOW - 30, NOW - 30))
        sidecar = encrypted.with_name(encrypted.name + ".sha256")
        sidecar.write_text(
            hashlib.sha256(encrypted.read_bytes()).hexdigest() + "  " + encrypted.name + "\n"
        )
        self.assertTrue(self.publish())
        self.assertEqual(json.loads(self.report.read_text())["backup_at"], NOW - 30)
        sidecar.write_text("0" * 64 + "  " + encrypted.name + "\n")
        self.assertFalse(self.publish())

    def test_shared_status_directory_must_be_owned_and_not_writable_by_others(
        self,
    ) -> None:
        self.root.chmod(0o777)
        with self.assertRaises(ValueError):
            self.publish()
        self.root.chmod(0o755)
        self.assertTrue(self.publish())
        with (
            patch.object(health.sys, "argv", ["health", "check", str(self.report)]),
            patch.object(health.time, "time", return_value=NOW),
        ):
            with patch.object(
                health.pwd, "getpwnam", return_value=SimpleNamespace(pw_uid=os.getuid())
            ):
                self.assertEqual(health.main(), 0)
                self.report.chmod(0o666)
                self.assertEqual(health.main(), 1)
                self.report.chmod(0o644)
            with patch.object(
                health.pwd,
                "getpwnam",
                return_value=SimpleNamespace(pw_uid=os.getuid() + 1),
            ):
                self.assertEqual(health.main(), 1)

    def test_failed_pull_replaces_previous_success(self) -> None:
        self.assertTrue(self.publish())
        self.assertFalse(self.publish(23))
        self.assertFalse(health.healthy(self.report, NOW))

    def test_corruption_and_missing_checksum_fail(self) -> None:
        self.backup.write_bytes(b"corrupted dump" * 512)
        os.utime(self.backup, (NOW - 60, NOW - 60))
        self.assertFalse(self.publish())
        self.sidecar.unlink()
        self.assertFalse(self.publish())

    def test_old_future_and_small_backups_fail(self) -> None:
        for modified in (NOW - 7 * 3600 - 1, NOW + 1):
            os.utime(self.backup, (modified, modified))
            self.assertFalse(self.publish())
        self.backup.write_bytes(b"cut off")
        os.utime(self.backup, (NOW - 60, NOW - 60))
        self.assertFalse(self.publish())

    def test_symlinks_and_checksum_for_another_file_fail(self) -> None:
        saved = self.backup.with_suffix(".saved")
        self.backup.rename(saved)
        self.backup.symlink_to(saved)
        self.assertFalse(self.publish())
        self.backup.unlink()
        saved.rename(self.backup)
        self.sidecar.write_text("0" * 64 + "  another.sql.gz\n")
        self.assertFalse(self.publish())

    def test_missing_or_malformed_status_fails_closed(self) -> None:
        self.assertFalse(health.healthy(self.report, NOW))
        for value in ("not json", "null", "[]", "{}", '{"ok":true}'):
            self.report.write_text(value)
            self.assertFalse(health.healthy(self.report, NOW))
        self.publish()
        self.assertFalse(health.healthy(self.report, NOW - 1))


if __name__ == "__main__":
    unittest.main()
