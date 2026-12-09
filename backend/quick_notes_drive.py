from __future__ import annotations

import base64
import hashlib
import json
import mimetypes
import os
import re
import shutil
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from googleapiclient.http import MediaInMemoryUpload

from google_workspace import FOLDER_MIME_TYPE, GoogleWorkspaceError, google_workspace


BACKEND_DIR = Path(__file__).resolve().parent
LOCAL_NOTES_ROOT = BACKEND_DIR / "workspace_arquivos" / "anotacoes"
ROOT_FOLDER_NAME = "Anotações do JARVIS"
MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024
_NOTE_ID_RE = re.compile(r"^[A-Za-z0-9-]{16,64}$")
_ATTACHMENT_ID_RE = re.compile(r"^[^/\\\x00-\x1f]{1,255}$")
_ROOT_DESCRIPTION = "JARVIS_PRIVATE_QUICK_NOTES_V1"
_NOTE_DESCRIPTION_PREFIX = "JARVIS_QUICK_NOTE_V1:"
_ATTACHMENT_FOLDER_DESCRIPTION_PREFIX = "JARVIS_QUICK_NOTE_ATTACHMENTS_V1:"
_ATTACHMENT_DESCRIPTION_PREFIX = "JARVIS_QUICK_NOTE_ATTACHMENT_V1:"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _drive():
    return google_workspace._service("drive", "v3")


def _query_files(drive, query: str) -> list[dict[str, Any]]:
    files: list[dict[str, Any]] = []
    page_token = None
    while True:
        page = google_workspace._execute(
            drive.files().list(
                q=query,
                pageSize=1000,
                pageToken=page_token,
                orderBy="createdTime",
                fields=(
                    "nextPageToken,files(id,name,mimeType,size,modifiedTime,"
                    "createdTime,parents,description,trashed)"
                ),
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
        )
        files.extend(page.get("files", []))
        page_token = page.get("nextPageToken")
        if not page_token:
            return files


def _find_named_files(
    drive, parent_id: str, name: str, mime_type: str
) -> list[dict[str, Any]]:
    return _query_files(
        drive,
        f"'{google_workspace._escape_drive_query(parent_id)}' in parents "
        f"and name = '{google_workspace._escape_drive_query(name)}' "
        f"and mimeType = '{google_workspace._escape_drive_query(mime_type)}' "
        "and trashed = false",
    )


def _get_or_create_root_id(drive) -> str:
    folders = _find_named_files(drive, "root", ROOT_FOLDER_NAME, FOLDER_MIME_TYPE)
    matching = [
        folder for folder in folders
        if folder.get("description") == _ROOT_DESCRIPTION
    ]
    if matching:
        return matching[0]["id"]

    folder = google_workspace._execute(
        drive.files().create(
            body={
                "name": ROOT_FOLDER_NAME,
                "mimeType": FOLDER_MIME_TYPE,
                "parents": ["root"],
                "description": _ROOT_DESCRIPTION,
            },
            fields="id,name,mimeType,parents,description",
            supportsAllDrives=True,
        )
    )
    return folder["id"]


def _validate_note_id(note_id: str) -> str:
    cleaned = str(note_id or "").strip()
    if not _NOTE_ID_RE.fullmatch(cleaned):
        raise GoogleWorkspaceError("O identificador da anotação é inválido.")
    return cleaned


def _find_note_file(drive, root_id: str, note_id: str) -> dict[str, Any] | None:
    note_id = _validate_note_id(note_id)
    matches = [
        item
        for item in _find_named_files(
            drive,
            root_id,
            f"note-{note_id}.json",
            "application/json",
        )
        if item.get("description") == f"{_NOTE_DESCRIPTION_PREFIX}{note_id}"
    ]
    if len(matches) > 1:
        raise GoogleWorkspaceError("Há arquivos duplicados para esta anotação no Google Drive.")
    return matches[0] if matches else None


def _normalize_attachment(item: Any) -> dict[str, Any]:
    if not isinstance(item, dict):
        raise GoogleWorkspaceError("O arquivo de uma anotação contém metadados inválidos.")
    attachment_id = str(item.get("id") or "")
    if not _ATTACHMENT_ID_RE.fullmatch(attachment_id):
        raise GoogleWorkspaceError("Uma anotação contém um identificador de anexo inválido.")
    name = str(item.get("name") or attachment_id)
    size = item.get("size", 0)
    if not isinstance(size, int) or size < 0:
        raise GoogleWorkspaceError("Uma anotação contém o tamanho de anexo inválido.")
    uploaded_at = str(item.get("uploadedAt") or "")
    result = {
        "id": attachment_id,
        "name": name,
        "size": size,
        "uploadedAt": uploaded_at,
    }
    mime_type = item.get("mimeType")
    if isinstance(mime_type, str) and mime_type:
        result["mimeType"] = mime_type
    return result


def _normalize_note(raw: Any, expected_id: str = "") -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise GoogleWorkspaceError("O arquivo de uma anotação no Drive está inválido.")
    note_id = _validate_note_id(str(raw.get("id") or expected_id))
    if expected_id and note_id != expected_id:
        raise GoogleWorkspaceError("O ID no arquivo da anotação não corresponde ao arquivo do Drive.")
    title = raw.get("title")
    content = raw.get("content")
    created_at = raw.get("createdAt")
    updated_at = raw.get("updatedAt")
    if not all(isinstance(value, str) for value in (title, content, created_at, updated_at)):
        raise GoogleWorkspaceError("A anotação no Drive contém campos obrigatórios inválidos.")
    attachments = raw.get("attachments", [])
    if not isinstance(attachments, list):
        raise GoogleWorkspaceError("A lista de anexos da anotação está inválida.")
    number = raw.get("number")
    if not isinstance(number, int) or isinstance(number, bool) or number < 1:
        number = 0
    return {
        "id": note_id,
        "number": number,
        "title": title,
        "content": content,
        "createdAt": created_at,
        "updatedAt": updated_at,
        "attachments": [_normalize_attachment(item) for item in attachments],
    }


def _note_creation_order(note: dict[str, Any]) -> tuple[float, str]:
    created_at = str(note.get("createdAt") or "")
    try:
        parsed = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        timestamp = parsed.timestamp()
    except (ValueError, OverflowError, OSError):
        timestamp = float("inf")
    return timestamp, str(note.get("id") or "")


def _assign_stable_note_numbers(notes: list[dict[str, Any]]) -> set[str]:
    numbered: set[int] = set()
    missing: list[dict[str, Any]] = []
    changed_ids: set[str] = set()

    for note in sorted(notes, key=_note_creation_order):
        number = note.get("number")
        if (
            isinstance(number, int)
            and not isinstance(number, bool)
            and number > 0
            and number not in numbered
        ):
            numbered.add(number)
            continue
        note["number"] = 0
        missing.append(note)

    next_number = max(numbered, default=0) + 1
    for note in missing:
        note["number"] = next_number
        changed_ids.add(note["id"])
        next_number += 1
    return changed_ids


def _read_note_file(drive, metadata: dict[str, Any]) -> dict[str, Any]:
    content = google_workspace._execute(
        drive.files().get_media(fileId=metadata["id"])
    )
    try:
        raw = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise GoogleWorkspaceError("O arquivo de uma anotação no Drive não contém JSON válido.") from error
    description = str(metadata.get("description") or "")
    expected_id = (
        description[len(_NOTE_DESCRIPTION_PREFIX) :]
        if description.startswith(_NOTE_DESCRIPTION_PREFIX)
        else ""
    )
    return _normalize_note(raw, expected_id)


def _note_media(note: dict[str, Any]) -> MediaInMemoryUpload:
    content = json.dumps(note, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return MediaInMemoryUpload(content, mimetype="application/json", resumable=False)


def _create_note_file(drive, root_id: str, note: dict[str, Any]) -> None:
    google_workspace._execute(
        drive.files().create(
            body={
                "name": f"note-{note['id']}.json",
                "mimeType": "application/json",
                "parents": [root_id],
                "description": f"{_NOTE_DESCRIPTION_PREFIX}{note['id']}",
            },
            media_body=_note_media(note),
            fields="id,name,mimeType,parents,description",
            supportsAllDrives=True,
        )
    )


def _update_note_file(drive, metadata: dict[str, Any], note: dict[str, Any]) -> None:
    google_workspace._execute(
        drive.files().update(
            fileId=metadata["id"],
            media_body=_note_media(note),
            fields="id,name,mimeType,parents,description",
            supportsAllDrives=True,
        )
    )


def _get_note(drive, root_id: str, note_id: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
    metadata = _find_note_file(drive, root_id, note_id)
    if not metadata:
        return None
    return _read_note_file(drive, metadata), metadata


def _get_or_create_attachment_folder(drive, root_id: str, note_id: str) -> str:
    note_id = _validate_note_id(note_id)
    folder_name = f"attachments-{note_id}"
    description = f"{_ATTACHMENT_FOLDER_DESCRIPTION_PREFIX}{note_id}"
    matches = [
        item
        for item in _find_named_files(drive, root_id, folder_name, FOLDER_MIME_TYPE)
        if item.get("description") == description
    ]
    if matches:
        return matches[0]["id"]

    folder = google_workspace._execute(
        drive.files().create(
            body={
                "name": folder_name,
                "mimeType": FOLDER_MIME_TYPE,
                "parents": [root_id],
                "description": description,
            },
            fields="id,name,mimeType,parents,description",
            supportsAllDrives=True,
        )
    )
    return folder["id"]


def _find_attachment_file(
    drive, folder_id: str, note_id: str, attachment_id: str
) -> dict[str, Any] | None:
    if not _ATTACHMENT_ID_RE.fullmatch(attachment_id or ""):
        raise GoogleWorkspaceError("O identificador do anexo é inválido.")
    description = (
        f"{_ATTACHMENT_DESCRIPTION_PREFIX}{_validate_note_id(note_id)}:{attachment_id}"
    )
    matches = [
        item
        for item in _query_files(
            drive,
            f"'{google_workspace._escape_drive_query(folder_id)}' in parents "
            f"and name = '{google_workspace._escape_drive_query(attachment_id)}' "
            "and trashed = false",
        )
        if item.get("description") == description
    ]
    if len(matches) > 1:
        raise GoogleWorkspaceError("Há arquivos duplicados para este anexo no Google Drive.")
    return matches[0] if matches else None


def _safe_filename(name: str) -> str:
    basename = os.path.basename((name or "").replace("\\", "/"))
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", basename).strip(" .")
    return cleaned or "arquivo"


def _upload_attachment_bytes(
    drive,
    root_id: str,
    note_id: str,
    attachment_id: str,
    name: str,
    mime_type: str,
    content: bytes,
) -> dict[str, Any]:
    if len(content) > MAX_ATTACHMENT_BYTES:
        raise GoogleWorkspaceError(
            f"Cada anexo pode ter no máximo {MAX_ATTACHMENT_BYTES // (1024 * 1024)} MB."
        )
    attachment_id = str(attachment_id or "")
    if not _ATTACHMENT_ID_RE.fullmatch(attachment_id):
        raise GoogleWorkspaceError("O identificador do anexo é inválido.")
    folder_id = _get_or_create_attachment_folder(drive, root_id, note_id)
    existing = _find_attachment_file(drive, folder_id, note_id, attachment_id)
    if existing:
        return {
            "id": attachment_id,
            "name": name,
            "size": int(existing.get("size") or len(content)),
            "uploadedAt": str(existing.get("createdTime") or _now()),
            "mimeType": str(existing.get("mimeType") or mime_type),
        }

    clean_name = _safe_filename(name)
    media = MediaInMemoryUpload(
        content,
        mimetype=mime_type or "application/octet-stream",
        resumable=False,
    )
    created = google_workspace._execute(
        drive.files().create(
            body={
                "name": attachment_id,
                "mimeType": mime_type or "application/octet-stream",
                "parents": [folder_id],
                "description": (
                    f"{_ATTACHMENT_DESCRIPTION_PREFIX}{note_id}:{attachment_id}"
                ),
            },
            media_body=media,
            fields="id,name,mimeType,size,createdTime,parents,description",
            supportsAllDrives=True,
        )
    )
    return {
        "id": attachment_id,
        "name": clean_name,
        "size": len(content),
        "uploadedAt": str(created.get("createdTime") or _now()),
        "mimeType": mime_type or "application/octet-stream",
    }


def _read_attachment_bytes(
    drive,
    root_id: str,
    note_id: str,
    attachment_id: str,
) -> tuple[dict[str, Any], bytes] | None:
    folder_name = f"attachments-{_validate_note_id(note_id)}"
    folder_description = f"{_ATTACHMENT_FOLDER_DESCRIPTION_PREFIX}{note_id}"
    folder_matches = [
        item
        for item in _find_named_files(drive, root_id, folder_name, FOLDER_MIME_TYPE)
        if item.get("description") == folder_description
    ]
    if not folder_matches:
        return None
    if len(folder_matches) > 1:
        raise GoogleWorkspaceError("Há pastas duplicadas de anexos para esta anotação.")
    metadata = _find_attachment_file(
        drive,
        folder_matches[0]["id"],
        note_id,
        attachment_id,
    )
    if not metadata:
        return None
    content = google_workspace._execute(
        drive.files().get_media(fileId=metadata["id"])
    )
    return metadata, content


def _trash_file(drive, file_id: str) -> None:
    google_workspace._execute(
        drive.files().update(
            fileId=file_id,
            body={"trashed": True},
            fields="id,trashed",
            supportsAllDrives=True,
        )
    )


def _load_local_notes() -> list[tuple[Path, dict[str, Any], list[Path]]]:
    if not LOCAL_NOTES_ROOT.exists():
        return []
    if not LOCAL_NOTES_ROOT.is_dir() or LOCAL_NOTES_ROOT.is_symlink():
        raise GoogleWorkspaceError("A pasta local de anotações não é segura para migração.")

    loaded: list[tuple[Path, dict[str, Any], list[Path]]] = []
    for note_dir in sorted(LOCAL_NOTES_ROOT.iterdir()):
        if not note_dir.is_dir() or note_dir.is_symlink():
            continue
        note_id = _validate_note_id(note_dir.name)
        unexpected_entries = {
            entry.name for entry in note_dir.iterdir()
        } - {"note.json", "files"}
        if unexpected_entries:
            raise GoogleWorkspaceError(
                f"A pasta local da anotação {note_id} contém itens não reconhecidos; a migração foi interrompida."
            )
        note_path = note_dir / "note.json"
        if not note_path.is_file() or note_path.is_symlink():
            raise GoogleWorkspaceError(
                f"A anotação local {note_id} não possui um arquivo note.json válido."
            )
        try:
            note = _normalize_note(json.loads(note_path.read_text(encoding="utf-8")), note_id)
        except (OSError, UnicodeError, json.JSONDecodeError) as error:
            raise GoogleWorkspaceError(
                f"Não foi possível ler a anotação local {note_id} para migrá-la."
            ) from error

        attachments_dir = note_dir / "files"
        attachment_paths: list[Path] = []
        if attachments_dir.exists():
            if not attachments_dir.is_dir() or attachments_dir.is_symlink():
                raise GoogleWorkspaceError(
                    f"A pasta de anexos da anotação {note_id} não é segura para migração."
                )
            for attachment_path in sorted(attachments_dir.iterdir()):
                if not attachment_path.is_file() or attachment_path.is_symlink():
                    raise GoogleWorkspaceError(
                        f"Há um item de anexo inválido na anotação {note_id}."
                    )
                if not _ATTACHMENT_ID_RE.fullmatch(attachment_path.name):
                    raise GoogleWorkspaceError(
                        f"Um anexo da anotação {note_id} possui um nome inválido."
                    )
                attachment_paths.append(attachment_path)
        loaded.append((note_dir, note, attachment_paths))
    return loaded


def _verify_migrated_note(
    drive,
    root_id: str,
    local_note: dict[str, Any],
    attachment_paths: list[Path],
) -> None:
    remote = _get_note(drive, root_id, local_note["id"])
    if not remote:
        raise GoogleWorkspaceError(
            f"A verificação da anotação {local_note['id']} falhou; os dados locais foram mantidos."
        )
    remote_note, _ = remote
    for key in ("title", "content", "createdAt"):
        if remote_note[key] != local_note[key]:
            raise GoogleWorkspaceError(
                f"A verificação da anotação {local_note['id']} falhou; os dados locais foram mantidos."
            )

    remote_attachments = {item["id"] for item in remote_note["attachments"]}
    for path in attachment_paths:
        if path.name not in remote_attachments:
            raise GoogleWorkspaceError(
                f"A verificação de um anexo da anotação {local_note['id']} falhou; os dados locais foram mantidos."
            )
        remote_file = _read_attachment_bytes(drive, root_id, local_note["id"], path.name)
        if not remote_file:
            raise GoogleWorkspaceError(
                f"A verificação de um anexo da anotação {local_note['id']} falhou; os dados locais foram mantidos."
            )
        _, remote_content = remote_file
        local_content = path.read_bytes()
        if hashlib.sha256(remote_content).digest() != hashlib.sha256(local_content).digest():
            raise GoogleWorkspaceError(
                f"A verificação de um anexo da anotação {local_note['id']} falhou; os dados locais foram mantidos."
            )


def _migrate_local_notes(drive, root_id: str) -> None:
    local_notes = _load_local_notes()
    if not local_notes:
        return

    for _, note, attachment_paths in local_notes:
        remote = _get_note(drive, root_id, note["id"])
        if remote:
            remote_note, _ = remote
            if remote_note["content"] != note["content"] or remote_note["title"] != note["title"]:
                raise GoogleWorkspaceError(
                    f"Já existe uma anotação diferente com o ID {note['id']} no Drive; os dados locais foram mantidos."
                )
            note = remote_note
        else:
            _create_note_file(drive, root_id, note)

        known_attachments = {item["id"] for item in note["attachments"]}
        for attachment_path in attachment_paths:
            attachment_id = attachment_path.name
            existing = _find_attachment_file(
                drive,
                _get_or_create_attachment_folder(drive, root_id, note["id"]),
                note["id"],
                attachment_id,
            )
            content = attachment_path.read_bytes()
            display_name = re.sub(r"^[a-z0-9]{8}-", "", attachment_id)
            mime_type = mimetypes.guess_type(display_name)[0] or "application/octet-stream"
            if existing:
                attachment = {
                    "id": attachment_id,
                    "name": display_name,
                    "size": int(existing.get("size") or len(content)),
                    "uploadedAt": str(existing.get("createdTime") or _now()),
                    "mimeType": str(existing.get("mimeType") or mime_type),
                }
            else:
                attachment = _upload_attachment_bytes(
                    drive,
                    root_id,
                    note["id"],
                    attachment_id,
                    display_name,
                    mime_type,
                    content,
                )
            if attachment_id not in known_attachments:
                note["attachments"].append(attachment)
                known_attachments.add(attachment_id)
                metadata = _find_note_file(drive, root_id, note["id"])
                if not metadata:
                    raise GoogleWorkspaceError(
                        f"A anotação {note['id']} desapareceu durante a migração."
                    )
                _update_note_file(drive, metadata, note)

    for _, note, attachment_paths in local_notes:
        _verify_migrated_note(drive, root_id, note, attachment_paths)

    for note_dir, _, _ in local_notes:
        shutil.rmtree(note_dir)
    if LOCAL_NOTES_ROOT.exists() and not any(LOCAL_NOTES_ROOT.iterdir()):
        LOCAL_NOTES_ROOT.rmdir()


def _prepare_drive():
    drive = _drive()
    root_id = _get_or_create_root_id(drive)
    _migrate_local_notes(drive, root_id)
    return drive, root_id


def _list_note_files(drive, root_id: str) -> list[dict[str, Any]]:
    note_files = [
        item
        for item in _query_files(
            drive,
            f"'{google_workspace._escape_drive_query(root_id)}' in parents "
            "and mimeType = 'application/json' and trashed = false",
        )
        if str(item.get("description") or "").startswith(_NOTE_DESCRIPTION_PREFIX)
    ]
    return note_files


def _list_notes_with_stable_numbers(drive, root_id: str) -> list[dict[str, Any]]:
    records = [
        (metadata, _read_note_file(drive, metadata))
        for metadata in _list_note_files(drive, root_id)
    ]
    changed_ids = _assign_stable_note_numbers([note for _, note in records])
    for metadata, note in records:
        if note["id"] in changed_ids:
            _update_note_file(drive, metadata, note)
    return [note for _, note in records]


def list_quick_notes() -> list[dict[str, Any]]:
    drive, root_id = _prepare_drive()
    notes = _list_notes_with_stable_numbers(drive, root_id)
    return sorted(notes, key=lambda note: note["updatedAt"], reverse=True)


def get_quick_note(note_id: str) -> dict[str, Any] | None:
    drive, root_id = _prepare_drive()
    result = _get_note(drive, root_id, note_id)
    return result[0] if result else None


def create_quick_note(title: str, content: str) -> dict[str, Any]:
    drive, root_id = _prepare_drive()
    existing_notes = _list_notes_with_stable_numbers(drive, root_id)
    now = _now()
    note = {
        "id": uuid.uuid4().hex,
        "number": max((item["number"] for item in existing_notes), default=0) + 1,
        "title": str(title or "").strip() or "Anotação rápida",
        "content": str(content or ""),
        "createdAt": now,
        "updatedAt": now,
        "attachments": [],
    }
    _create_note_file(drive, root_id, note)
    return note


def update_quick_note(note_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
    drive, root_id = _prepare_drive()
    result = _get_note(drive, root_id, note_id)
    if not result:
        return None
    note, metadata = result
    if "title" in updates:
        note["title"] = str(updates["title"] or "").strip() or "Anotação rápida"
    if "content" in updates:
        note["content"] = str(updates["content"])
    note["updatedAt"] = _now()
    _update_note_file(drive, metadata, note)
    return note


def delete_quick_note(note_id: str) -> bool:
    drive, root_id = _prepare_drive()
    metadata = _find_note_file(drive, root_id, note_id)
    if not metadata:
        return False

    folder_name = f"attachments-{_validate_note_id(note_id)}"
    folder_description = f"{_ATTACHMENT_FOLDER_DESCRIPTION_PREFIX}{note_id}"
    folders = [
        item
        for item in _find_named_files(drive, root_id, folder_name, FOLDER_MIME_TYPE)
        if item.get("description") == folder_description
    ]
    for folder in folders:
        for item in _query_files(drive, f"'{folder['id']}' in parents and trashed = false"):
            _trash_file(drive, item["id"])
        _trash_file(drive, folder["id"])
    _trash_file(drive, metadata["id"])
    return True


def save_quick_note_attachments(
    note_id: str, files: list[dict[str, Any]]
) -> list[dict[str, Any]] | None:
    max_encoded_bytes = ((MAX_ATTACHMENT_BYTES + 2) // 3) * 4
    if sum(
        len(str(item.get("contentBase64") or ""))
        for item in files
        if isinstance(item, dict)
    ) > max_encoded_bytes:
        raise GoogleWorkspaceError(
            f"O total de anexos por envio pode ter no máximo {MAX_ATTACHMENT_BYTES // (1024 * 1024)} MB."
        )
    drive, root_id = _prepare_drive()
    result = _get_note(drive, root_id, note_id)
    if not result:
        return None
    note, metadata = result

    for item in files:
        if not isinstance(item, dict):
            raise GoogleWorkspaceError("O formato do anexo enviado é inválido.")
        name = _safe_filename(str(item.get("name") or "arquivo"))
        mime_type = str(item.get("mimeType") or "application/octet-stream")
        encoded = str(item.get("contentBase64") or "")
        try:
            content = base64.b64decode(encoded, validate=True)
        except (ValueError, TypeError) as error:
            raise GoogleWorkspaceError("O conteúdo de um anexo está inválido.") from error
        attachment_id = f"{uuid.uuid4().hex[:8]}-{name}"
        attachment = _upload_attachment_bytes(
            drive,
            root_id,
            note["id"],
            attachment_id,
            name,
            mime_type,
            content,
        )
        note["attachments"].append(attachment)
        note["updatedAt"] = _now()
        try:
            _update_note_file(drive, metadata, note)
        except Exception as error:
            try:
                remote = _read_attachment_bytes(drive, root_id, note["id"], attachment_id)
                if remote:
                    _trash_file(drive, remote[0]["id"])
            except Exception as rollback_error:
                raise GoogleWorkspaceError(
                    "O anexo foi enviado ao Drive, mas não foi possível registrar ou reverter a operação. "
                    f"Falha ao salvar: {error}; falha ao reverter: {rollback_error}"
                ) from error
            raise
    return note["attachments"]


def get_quick_note_attachment(note_id: str, attachment_id: str) -> dict[str, Any] | None:
    drive, root_id = _prepare_drive()
    result = _get_note(drive, root_id, note_id)
    if not result:
        return None
    note, _ = result
    if not any(item["id"] == attachment_id for item in note["attachments"]):
        return None
    downloaded = _read_attachment_bytes(drive, root_id, note["id"], attachment_id)
    if not downloaded:
        return None
    metadata, content = downloaded
    name = next(
        item["name"] for item in note["attachments"] if item["id"] == attachment_id
    )
    return {
        "name": name,
        "mimeType": str(metadata.get("mimeType") or "application/octet-stream"),
        "contentBase64": base64.b64encode(content).decode("ascii"),
    }


def delete_quick_note_attachment(note_id: str, attachment_id: str) -> bool:
    drive, root_id = _prepare_drive()
    result = _get_note(drive, root_id, note_id)
    if not result:
        return False
    note, metadata = result
    if not any(item["id"] == attachment_id for item in note["attachments"]):
        return False
    downloaded = _read_attachment_bytes(drive, root_id, note["id"], attachment_id)
    if not downloaded:
        return False
    _trash_file(drive, downloaded[0]["id"])
    note["attachments"] = [
        item for item in note["attachments"] if item["id"] != attachment_id
    ]
    note["updatedAt"] = _now()
    _update_note_file(drive, metadata, note)
    return True


def _dispatch(action: str, payload: dict[str, Any]) -> Any:
    if action == "list":
        return list_quick_notes()
    if action == "get":
        return get_quick_note(str(payload.get("id") or ""))
    if action == "create":
        return create_quick_note(
            str(payload.get("title") or ""),
            str(payload.get("content") or ""),
        )
    if action == "update":
        updates = payload.get("updates")
        if not isinstance(updates, dict):
            raise GoogleWorkspaceError("Os campos da atualização são inválidos.")
        return update_quick_note(str(payload.get("id") or ""), updates)
    if action == "delete":
        return delete_quick_note(str(payload.get("id") or ""))
    if action == "upload":
        files = payload.get("files")
        if not isinstance(files, list):
            raise GoogleWorkspaceError("A lista de anexos é inválida.")
        return save_quick_note_attachments(str(payload.get("id") or ""), files)
    if action == "download":
        return get_quick_note_attachment(
            str(payload.get("id") or ""),
            str(payload.get("fileId") or ""),
        )
    if action == "delete_attachment":
        return delete_quick_note_attachment(
            str(payload.get("id") or ""),
            str(payload.get("fileId") or ""),
        )
    raise GoogleWorkspaceError("Ação de anotação desconhecida.")


def main() -> int:
    try:
        action = sys.argv[1] if len(sys.argv) > 1 else ""
        payload = json.load(sys.stdin)
        if not isinstance(payload, dict):
            raise GoogleWorkspaceError("A solicitação de anotação é inválida.")
        result = _dispatch(action, payload)
        print(json.dumps({"ok": True, "data": result}, ensure_ascii=False))
        return 0
    except (GoogleWorkspaceError, OSError, ValueError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        return 1
    except Exception as error:
        print(
            json.dumps(
                {"ok": False, "error": "Falha inesperada ao acessar as anotações no Google Drive."},
                ensure_ascii=False,
            )
        )
        print(f"quick_notes_drive error: {type(error).__name__}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
