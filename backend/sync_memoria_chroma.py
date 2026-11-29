"""Sincroniza alterações de memórias da interface HUD com o ChromaDB local do Jarvis."""

import os
import sys
import json
import chromadb
from dotenv import load_dotenv
from google import genai


class MemoriaGemini:
    def __init__(self, chave: str):
        self.cliente = genai.Client(api_key=chave)

    def name(self) -> str:
        return "MemoriaGemini"

    def __call__(self, input):
        resposta = self.cliente.models.embed_content(
            model="gemini-embedding-001",
            contents=input,
        )
        if not resposta.embeddings or any(e.values is None for e in resposta.embeddings):
            raise ValueError("A API do Gemini não retornou embeddings válidos.")
        return [e.values for e in resposta.embeddings]

    def embed_query(self, input):
        return self.__call__(input)

    def embed_documents(self, input):
        return self.__call__(input)


def main() -> int:
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "Uso: sync_memoria_chroma.py <upsert|delete> <id>"}))
        return 1

    action = sys.argv[1].strip().lower()
    doc_id = sys.argv[2].strip()

    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    load_dotenv(os.path.join(repo_root, ".env"))
    api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print(json.dumps({"ok": False, "error": "GOOGLE_API_KEY não encontrada no .env"}))
        return 1

    chroma_dir = os.path.join(repo_root, "memoria_jarvis")
    client = chromadb.PersistentClient(path=chroma_dir)
    collection = client.get_or_create_collection(
        name="memorias_longo_prazo",
        embedding_function=MemoriaGemini(api_key),
    )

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
