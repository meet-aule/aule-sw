"""Run the backup pruning on synthetic folders: no server, no database, no real backup."""

import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("aule-backup-prune.sh")


class PruneTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "aule-sw"
        self.root.mkdir()

    def dump(self, name: str, sidecar: bool = True) -> Path:
        """A dump named as the backup script names it, in the day of its stamp."""
        stamp = name.split("-", 1)[1]
        day = self.root / f"{stamp[:4]}-{stamp[4:6]}-{stamp[6:8]}"
        day.mkdir(exist_ok=True)
        path = day / name
        path.write_bytes(b"synthetic dump")
        if sidecar:
            path.with_name(name + ".sha256").write_text("0" * 64 + "  " + name + "\n")
        return path

    def prune(self, keep: str = "10", *protect: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["bash", str(SCRIPT), str(self.root), keep, *protect],
            text=True,
            capture_output=True,
            timeout=30,
            check=False,
        )

    def left(self) -> list[str]:
        return sorted(
            str(path.relative_to(self.root)) for path in self.root.rglob("*") if path.is_file()
        )

    def every_six_hours(self, count: int, prefix_until: int = 0) -> list[Path]:
        """count dumps, oldest first, four a day from 2026-12-01; the first
        prefix_until carry the older name."""
        dumps = []
        for n in range(count):
            day, hour = divmod(n, 4)
            prefix = "capricorn" if n < prefix_until else "aule"
            dumps.append(self.dump(f"{prefix}-202612{1 + day:02d}T{6 * hour:02d}2500Z.sql.gz"))
        return dumps

    def test_keeps_exactly_the_ten_newest_across_days_and_both_names(self) -> None:
        dumps = self.every_six_hours(14, prefix_until=6)
        result = self.prune()
        self.assertEqual(result.returncode, 0, result.stderr)
        kept = [path.name for path in dumps[4:]]
        self.assertEqual(
            sorted(name for name in (Path(item).name for item in self.left()) if name.endswith(".gz")),
            sorted(kept),
        )
        # capricorn- dumps among the ten newest stay; older aule- ones go.
        self.assertTrue(any(name.startswith("capricorn-") for name in kept))
        self.assertIn("removed 4 older", result.stdout)

    def test_orders_by_the_stamp_in_the_name_not_by_modification_time(self) -> None:
        dumps = self.every_six_hours(11)
        # The oldest looks newest on disk; it still goes.
        dumps[0].touch()
        self.assertEqual(self.prune().returncode, 0)
        self.assertFalse(dumps[0].exists())
        self.assertTrue(all(path.exists() for path in dumps[1:]))

    def test_removes_the_checksums_and_the_day_folders_left_empty(self) -> None:
        dumps = self.every_six_hours(14)
        self.assertEqual(self.prune().returncode, 0)
        for path in dumps[:4]:
            self.assertFalse(path.with_name(path.name + ".sha256").exists())
        self.assertFalse((self.root / "2026-12-01").exists())
        for path in dumps[4:]:
            self.assertTrue(path.with_name(path.name + ".sha256").exists())

    def test_leaves_a_dump_being_written_alone(self) -> None:
        self.every_six_hours(14)
        part = self.root / "2026-12-01" / "aule-20261201T002500Z.sql.gz.part"
        part.write_bytes(b"half a dump")
        self.assertEqual(self.prune().returncode, 0)
        self.assertTrue(part.exists())
        # Its folder stays too, since it is not empty.
        self.assertEqual(sorted(path.name for path in part.parent.iterdir()), [part.name])

    def test_deletes_nothing_below_the_count(self) -> None:
        self.every_six_hours(9)
        # Dumps without a checksum do not count, and are not deleted for it.
        self.dump("aule-20261130T002500Z.sql.gz", sidecar=False)
        self.dump("aule-20261130T062500Z.sql.gz", sidecar=False)
        before = self.left()
        result = self.prune()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.left(), before)

    def test_never_deletes_the_dump_just_written(self) -> None:
        dumps = self.every_six_hours(12)
        # A clock set back gives the new dump the oldest stamp.
        written = self.dump("aule-20261130T002500Z.sql.gz")
        self.assertEqual(self.prune("10", str(written)).returncode, 0)
        self.assertTrue(written.exists())
        self.assertTrue(written.with_name(written.name + ".sha256").exists())
        self.assertFalse(dumps[0].exists())

    def hourly(self, count: int, plain_until: int = 0) -> list[Path]:
        """count dumps, oldest first, one an hour from 2026-12-01; the first
        plain_until unencrypted, as before the encryption, the rest .age."""
        dumps = []
        for n in range(count):
            day, hour = divmod(n, 24)
            suffix = ".sql.gz" if n < plain_until else ".sql.gz.age"
            dumps.append(self.dump(f"aule-202612{1 + day:02d}T{hour:02d}2500Z{suffix}"))
        return dumps

    def test_keeps_seven_days_of_hourly_dumps_encrypted_or_not_in_one_order(self) -> None:
        # Eight days, the first plain and then encrypted, after two capricorn- ones.
        older = [self.dump(f"capricorn-20261130T{hour}2500Z.sql.gz") for hour in ("12", "18")]
        dumps = self.hourly(192, plain_until=30)
        result = self.prune("168")
        self.assertEqual(result.returncode, 0, result.stderr)
        kept = sorted(Path(item).name for item in self.left() if not item.endswith(".sha256"))
        self.assertEqual(kept, sorted(path.name for path in dumps[24:]))
        # The plain ones newer than the cut stay beside the encrypted ones.
        self.assertTrue(any(name.endswith(".sql.gz") for name in kept))
        self.assertTrue(all(not path.exists() for path in older + dumps[:24]))
        self.assertIn("removed 26 older", result.stdout)

    def test_an_encrypted_dump_goes_with_its_checksum_and_its_part_stays(self) -> None:
        dumps = self.hourly(12)
        part = dumps[0].with_name(dumps[0].name + ".part")
        part.write_bytes(b"half a dump")
        self.assertEqual(self.prune().returncode, 0)
        for path in dumps[:2]:
            self.assertFalse(path.exists())
            self.assertFalse(path.with_name(path.name + ".sha256").exists())
        self.assertTrue(part.exists())
        # A newer encrypted dump without its checksum does not count: if it did,
        # the oldest of the ten would go.
        self.dump("aule-20261202T002500Z.sql.gz.age", sidecar=False)
        before = self.left()
        self.assertEqual(self.prune().returncode, 0)
        self.assertEqual(self.left(), before)

    def test_never_deletes_the_encrypted_dump_just_written(self) -> None:
        dumps = self.hourly(12)
        written = self.dump("aule-20261130T002500Z.sql.gz.age")
        self.assertEqual(self.prune("10", str(written)).returncode, 0)
        self.assertTrue(written.exists())
        self.assertTrue(written.with_name(written.name + ".sha256").exists())
        self.assertFalse(dumps[1].exists())

    def test_refuses_a_count_below_one(self) -> None:
        self.every_six_hours(12)
        before = self.left()
        for keep in ("0", "-1", "", "ten"):
            result = self.prune(keep)
            self.assertNotEqual(result.returncode, 0, keep)
            self.assertEqual(self.left(), before)


if __name__ == "__main__":
    unittest.main()
