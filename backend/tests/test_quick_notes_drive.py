import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import quick_notes_drive


class QuickNotesMigrationTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.root = Path(self.temp_dir.name) / "anotacoes"
        self.note_id = "3f3ef0f3-a8d1-4f1b-810c-a81ffedbe9ee"
        self.note_dir = self.root / self.note_id
        self.note_dir.mkdir(parents=True)
        note = {
            "id": self.note_id,
            "title": "Rascunho",
            "content": "Conteúdo preservado",
            "createdAt": "2025-01-01T00:00:00+00:00",
            "updatedAt": "2025-01-01T00:00:00+00:00",
        }
        (self.note_dir / "note.json").write_text(
            json.dumps(note, ensure_ascii=False),
            encoding="utf-8",
        )

    def test_keeps_local_note_when_drive_verification_fails(self):
        with (
            patch.object(quick_notes_drive, "LOCAL_NOTES_ROOT", self.root),
            patch.object(quick_notes_drive, "_get_note", return_value=None),
            patch.object(quick_notes_drive, "_create_note_file") as create_note,
            patch.object(
                quick_notes_drive,
                "_verify_migrated_note",
                side_effect=quick_notes_drive.GoogleWorkspaceError("verification failed"),
            ),
        ):
            with self.assertRaises(quick_notes_drive.GoogleWorkspaceError):
                quick_notes_drive._migrate_local_notes(object(), "drive-root")

        create_note.assert_called_once()
        self.assertTrue((self.note_dir / "note.json").is_file())

    def test_removes_only_verified_note_directories(self):
        preserved_file = self.root / "keep.txt"
        preserved_file.write_text("unrelated", encoding="utf-8")
        verify_observed_local_data = []

        def verify_before_cleanup(*_args):
            verify_observed_local_data.append((self.note_dir / "note.json").is_file())

        with (
            patch.object(quick_notes_drive, "LOCAL_NOTES_ROOT", self.root),
            patch.object(quick_notes_drive, "_get_note", return_value=None),
            patch.object(quick_notes_drive, "_create_note_file") as create_note,
            patch.object(
                quick_notes_drive,
                "_verify_migrated_note",
                side_effect=verify_before_cleanup,
            ),
        ):
            quick_notes_drive._migrate_local_notes(object(), "drive-root")

        create_note.assert_called_once()
        self.assertEqual(verify_observed_local_data, [True])
        self.assertFalse(self.note_dir.exists())
        self.assertEqual(preserved_file.read_text(encoding="utf-8"), "unrelated")

    def test_drive_folder_is_created_under_the_authorized_users_root(self):
        class FakeRequest:
            def __init__(self, result):
                self.result = result

            def execute(self):
                return self.result

        class FakeFiles:
            def __init__(self):
                self.created_body = None

            def list(self, **_kwargs):
                return FakeRequest({"files": []})

            def create(self, **kwargs):
                self.created_body = kwargs["body"]
                return FakeRequest({"id": "private-root"})

        class FakeDrive:
            def __init__(self):
                self.file_api = FakeFiles()

            def files(self):
                return self.file_api

        drive = FakeDrive()
        with patch.object(
            quick_notes_drive.google_workspace,
            "_execute",
            side_effect=lambda request: request.execute(),
        ):
            folder_id = quick_notes_drive._get_or_create_root_id(drive)

        self.assertEqual(folder_id, "private-root")
        self.assertEqual(drive.file_api.created_body["parents"], ["root"])
        self.assertNotIn("permissions", drive.file_api.created_body)
        self.assertNotIn("appProperties", drive.file_api.created_body)

    def test_migration_verification_rejects_changed_attachment_bytes(self):
        attachment_id = "deadbeef-nota privada.txt"
        attachment_path = self.note_dir / "files" / attachment_id
        attachment_path.parent.mkdir()
        attachment_path.write_bytes(b"original")
        note = {
            "id": self.note_id,
            "title": "Rascunho",
            "content": "Conteúdo preservado",
            "createdAt": "2025-01-01T00:00:00+00:00",
            "updatedAt": "2025-01-01T00:00:00+00:00",
            "attachments": [{"id": attachment_id, "name": "nota privada.txt"}],
        }
        with (
            patch.object(quick_notes_drive, "_get_note", return_value=(note, {})),
            patch.object(
                quick_notes_drive,
                "_read_attachment_bytes",
                return_value=({}, b"changed"),
            ),
        ):
            with self.assertRaises(quick_notes_drive.GoogleWorkspaceError):
                quick_notes_drive._verify_migrated_note(
                    object(),
                    "drive-root",
                    note,
                    [attachment_path],
                )


class QuickNoteNumberingTests(unittest.TestCase):
    def test_existing_numbers_stay_fixed_when_notes_are_reordered(self):
        notes = [
            {
                "id": "older-note",
                "number": 1,
                "createdAt": "2025-01-01T00:00:00+00:00",
                "updatedAt": "2025-03-01T00:00:00+00:00",
            },
            {
                "id": "newer-note",
                "number": 0,
                "createdAt": "2025-02-01T00:00:00+00:00",
                "updatedAt": "2025-02-01T00:00:00+00:00",
            },
        ]

        changed_ids = quick_notes_drive._assign_stable_note_numbers(notes)

        self.assertEqual(
            {note["id"]: note["number"] for note in notes},
            {"older-note": 1, "newer-note": 2},
        )
        self.assertEqual(changed_ids, {"newer-note"})

    def test_legacy_notes_are_numbered_by_creation_time(self):
        notes = [
            {
                "id": "newer-note",
                "createdAt": "2025-02-01T00:00:00+00:00",
            },
            {
                "id": "older-note",
                "createdAt": "2025-01-01T00:00:00+00:00",
            },
        ]

        changed_ids = quick_notes_drive._assign_stable_note_numbers(notes)

        self.assertEqual(
            {note["id"]: note["number"] for note in notes},
            {"older-note": 1, "newer-note": 2},
        )
        self.assertEqual(changed_ids, {"newer-note", "older-note"})

    def test_backfilled_number_is_written_back_to_drive(self):
        metadata = {"id": "drive-file"}
        note = {
            "id": "legacy-note",
            "number": 0,
            "createdAt": "2025-01-01T00:00:00+00:00",
        }
        drive = object()
        with (
            patch.object(
                quick_notes_drive,
                "_list_note_files",
                return_value=[metadata],
            ),
            patch.object(quick_notes_drive, "_read_note_file", return_value=note),
            patch.object(quick_notes_drive, "_update_note_file") as update_note,
        ):
            notes = quick_notes_drive._list_notes_with_stable_numbers(drive, "root")

        self.assertEqual(notes[0]["number"], 1)
        update_note.assert_called_once_with(drive, metadata, note)


class QuickNoteDeletionTests(unittest.TestCase):
    def test_deletes_note_without_downloading_its_contents(self):
        note_id = "3f3ef0f3-a8d1-4f1b-810c-a81ffedbe9ee"
        drive = object()
        metadata = {"id": "drive-note-file"}
        with (
            patch.object(quick_notes_drive, "_prepare_drive", return_value=(drive, "root")),
            patch.object(quick_notes_drive, "_find_note_file", return_value=metadata),
            patch.object(quick_notes_drive, "_find_named_files", return_value=[]),
            patch.object(quick_notes_drive, "_get_note", side_effect=AssertionError),
            patch.object(quick_notes_drive, "_trash_file") as trash_file,
        ):
            deleted = quick_notes_drive.delete_quick_note(note_id)

        self.assertTrue(deleted)
        trash_file.assert_called_once_with(drive, metadata["id"])


if __name__ == "__main__":
    unittest.main()
