"""Sincroniza memórias entre HUD, Memorias_do_Jarvis.txt, ChromaDB local e Google Drive pessoal."""

import hashlib
import json
import os
import re
import sys
import chromadb
from dotenv import load_dotenv
from google import genai
from modelos_config import MODELO_EMBEDDING


class MemoriaGemini:
    def __init__(self, chave: str):
        self.cliente = genai.Client(api_key=chave)

    def name(self) -> str:
        return "MemoriaGemini"

    def __call__(self, input):
        resposta = self.cliente.models.embed_content(
            model=MODELO_EMBEDDING,
            contents=input,
        )
        if not resposta.embeddings or any(e.values is None for e in resposta.embeddings):
            raise ValueError("A API do Gemini não retornou embeddings válidos.")
        return [e.values for e in resposta.embeddings]

    def embed_query(self, input):
        return self.__call__(input)

    def embed_documents(self, input):
        return self.__call__(input)


def _repo_root() -> str:
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _sha256(text: str) -> str:
    return hashlib.sha256((text or "").strip().encode("utf-8")).hexdigest()


def _parse_blocks(raw: str) -> list[dict]:
    blocks = [b.strip() for b in re.split(r"\n-{20,}\s*\n?", raw or "") if b.strip()]
    parsed = []
    for i, block in enumerate(blocks):
        lines = block.splitlines()
        numero = str(i + 1).zfill(4)
        data_utc = ""
        doc_id = f"mem-{i + 1}"
        body_lines = []
        for line in lines:
            m_num = re.match(r"^Memória\s+(\S+)", line, re.IGNORECASE)
            if m_num:
                numero = m_num.group(1).strip()
                continue
            m_date = re.match(r"^Data de gravação \(UTC\):\s*(.+)$", line, re.IGNORECASE)
            if m_date:
                data_utc = m_date.group(1).strip()
                continue
            m_id = re.match(r"^ID local:\s*(.+)$", line, re.IGNORECASE)
            if m_id:
                doc_id = m_id.group(1).strip()
                continue
            body_lines.append(line)
        body = "\n".join(body_lines).strip()
        if body:
            parsed.append({"id": doc_id, "numero": numero, "data_utc": data_utc, "body": body})
    return parsed


def _serialize_blocks(blocks: list[dict]) -> str:
    parts = []
    for b in blocks:
        parts.append(
            f"Memória {b['numero']}\n"
            f"Data de gravação (UTC): {b['data_utc']}\n"
            f"ID local: {b['id']}\n\n"
            f"{b['body']}\n\n"
            f"----------------------------------------"
        )
    return ("\n\n".join(parts) + "\n") if parts else ""


def _get_chroma_collection(root: str):
    load_dotenv(os.path.join(root, ".env"))
    api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
    if not api_key:
        return None
    chroma_dir = os.path.join(root, "memoria_jarvis")
    client = chromadb.PersistentClient(path=chroma_dir)
    return client.get_or_create_collection(
        name="memorias_longo_prazo",
        embedding_function=MemoriaGemini(api_key),
    )


def _reconcile_chroma(collection, blocks: list[dict]) -> None:
    if collection is None:
        return
    try:
        existing = collection.get(include=["documents"])
        existing_ids = existing.get("ids") or []
        existing_docs = existing.get("documents") or []
        existing_map = {eid: doc for eid, doc in zip(existing_ids, existing_docs)}
    except Exception:
        existing_map = {}

    desired_map = {}
    for b in blocks:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", b["body"]) if p.strip()]
        if len(paragraphs) <= 1:
            if paragraphs:
                desired_map[b["id"]] = paragraphs[0]
        else:
            for idx, p in enumerate(paragraphs):
                desired_map[f"{b['id']}::{idx}"] = p

    to_delete = [eid for eid in existing_map.keys() if eid not in desired_map]
    if to_delete:
        try:
            collection.delete(ids=to_delete)
        except Exception:
            pass

    to_upsert_ids = []
    to_upsert_docs = []
    for doc_id, body in desired_map.items():
        if existing_map.get(doc_id) != body:
            to_upsert_ids.append(doc_id)
            to_upsert_docs.append(body)

    if to_upsert_ids:
        collection.upsert(ids=to_upsert_ids, documents=to_upsert_docs)


def _load_sync_state(root: str) -> dict:
    path = os.path.join(root, ".memoria_sync_state.json")
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def _save_sync_state(root: str, content_hash: str) -> None:
    path = os.path.join(root, ".memoria_sync_state.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"last_synced_hash": content_hash}, f, indent=2)


def _get_drive_client(root: str):
    token_candidates = [
        os.path.join(root, "backend", "token.json"),
        os.path.join(root, "token.json"),
    ]
    if not any(os.path.exists(p) for p in token_candidates):
        return None
    backend_dir = os.path.join(root, "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    from google_workspace import GoogleWorkspace
    return GoogleWorkspace()


def sync_pull(root: str) -> dict:
    local_path = os.path.join(root, "Memorias_do_Jarvis.txt")
    local_raw = ""
    if os.path.exists(local_path):
        with open(local_path, "r", encoding="utf-8") as f:
            local_raw = f.read()

    client = _get_drive_client(root)
    if client is None:
        return {"ok": True, "synced": False, "reason": "google_not_connected"}

    try:
        _, drive_raw = client.read_jarvis_memories_archive()
    except Exception as exc:
        return {"ok": False, "synced": False, "error": str(exc)}

    local_hash = _sha256(local_raw)
    drive_hash = _sha256(drive_raw)
    state = _load_sync_state(root)
    last_hash = state.get("last_synced_hash", "")

    collection = _get_chroma_collection(root)

    if drive_hash == local_hash:
        blocks = _parse_blocks(local_raw)
        _reconcile_chroma(collection, blocks)
        if last_hash != local_hash:
            _save_sync_state(root, local_hash)
        return {"ok": True, "synced": True, "direction": "up_to_date"}

    if not local_raw.strip() or (drive_hash != last_hash and local_hash == last_hash):
        # Drive é mais novo -> atualiza PC e ChromaDB
        with open(local_path, "w", encoding="utf-8") as f:
            f.write(drive_raw)
        blocks = _parse_blocks(drive_raw)
        _reconcile_chroma(collection, blocks)
        _save_sync_state(root, drive_hash)
        return {"ok": True, "synced": True, "direction": "drive_to_local"}

    if local_hash != last_hash and (not drive_raw.strip() or drive_hash == last_hash):
        # Local é mais novo -> envia para o Drive
        client.write_jarvis_memories_archive(local_raw)
        _save_sync_state(root, local_hash)
        return {"ok": True, "synced": True, "direction": "local_to_drive"}

    # Ambos mudaram offline -> mescla por ID sem perder nenhuma memória
    drive_blocks = _parse_blocks(drive_raw)
    local_blocks = _parse_blocks(local_raw)
    merged_map = {b["id"]: b for b in drive_blocks}
    for b in local_blocks:
        if b["id"] not in merged_map:
            merged_map[b["id"]] = b
    merged_blocks = list(merged_map.values())
    merged_raw = _serialize_blocks(merged_blocks)
    with open(local_path, "w", encoding="utf-8") as f:
        f.write(merged_raw)
    client.write_jarvis_memories_archive(merged_raw)
    _reconcile_chroma(collection, merged_blocks)
    _save_sync_state(root, _sha256(merged_raw))
    return {"ok": True, "synced": True, "direction": "merged"}


def sync_push(root: str) -> dict:
    local_path = os.path.join(root, "Memorias_do_Jarvis.txt")
    local_raw = ""
    if os.path.exists(local_path):
        with open(local_path, "r", encoding="utf-8") as f:
            local_raw = f.read()

    client = _get_drive_client(root)
    if client is None:
        return {"ok": True, "synced": False, "reason": "google_not_connected"}

    try:
        client.write_jarvis_memories_archive(local_raw)
        _save_sync_state(root, _sha256(local_raw))
        return {"ok": True, "synced": True, "direction": "local_to_drive"}
    except Exception as exc:
        return {"ok": False, "synced": False, "error": str(exc)}


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "Uso: sync_memoria_chroma.py <upsert|delete|pull|push> [id]"}))
        return 1

    action = sys.argv[1].strip().lower()
    root = _repo_root()

    if action == "pull":
        print(json.dumps(sync_pull(root)))
        return 0

    if action == "push":
        print(json.dumps(sync_push(root)))
        return 0

    if action == "reconcile":
        local_path = os.path.join(root, "Memorias_do_Jarvis.txt")
        local_raw = ""
        if os.path.exists(local_path):
            with open(local_path, "r", encoding="utf-8") as f:
                local_raw = f.read()
        blocks = _parse_blocks(local_raw)
        collection = _get_chroma_collection(root)
        _reconcile_chroma(collection, blocks)
        print(json.dumps({"ok": True, "action": "reconcile", "count": collection.count() if collection else 0}))
        return 0

    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "ID obrigatório"}))
        return 1

    doc_id = sys.argv[2].strip()
    collection = _get_chroma_collection(root)
    if collection is None:
        print(json.dumps({"ok": False, "error": "GOOGLE_API_KEY não encontrada no .env"}))
        return 1

    if action == "upsert":
        text = sys.stdin.read().strip()
        if not text:
            print(json.dumps({"ok": False, "error": "Texto vazio"}))
            return 1
        collection.upsert(ids=[doc_id], documents=[text])
        print(json.dumps({"ok": True, "action": "upsert", "id": doc_id}))
        return 0

    if action == "delete":
        try:
            collection.delete(ids=[doc_id])
        except Exception:
            pass
        print(json.dumps({"ok": True, "action": "delete", "id": doc_id}))
        return 0

    print(json.dumps({"ok": False, "error": f"Ação desconhecida: {action}"}))
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
