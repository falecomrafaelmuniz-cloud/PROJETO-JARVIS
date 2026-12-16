"""Base de Conhecimento, RAG, Especialistas Customizados, Arquivos e Sites do JARVIS.

Gerencia localmente em ``backend/especialistas_conhecimento/`` (nunca versionado):
- ``kb.json`` com cards de aprendizado (instruções + arquivos anexados) e sites de
  referência por especialista.
- ``custom_agents.json`` com especialistas personalizados criados pelo usuário no HUD.
- ``arquivos/<agente_id>/`` com os arquivos enviados pelo usuário via botão ``+``.
- ``textos/`` com o texto integral (até 60.000 chars) para indexação RAG no ChromaDB
  sem inchar o ``kb.json``.
- Senhas de login para sites NUNCA são gravadas em JSON: vão criptografadas para o
  Gerenciador de Credenciais do Windows via ``jarvis_web_agent.salvar_credencial_cofre``.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sys
import unicodedata
from typing import Any
import xml.etree.ElementTree as ET
import zipfile

from modelos_config import MODELO_EMBEDDING, MODELOS_MULTIMODAL
import usuario_perfil

logger = logging.getLogger("jarvis_especialistas_kb")

BASE_DIR = Path(__file__).resolve().parent
KB_ROOT_DIR = BASE_DIR / "especialistas_conhecimento"
KB_JSON_PATH = KB_ROOT_DIR / "kb.json"
CUSTOM_AGENTS_PATH = KB_ROOT_DIR / "custom_agents.json"
KB_FILES_DIR = KB_ROOT_DIR / "arquivos"
KB_TEXTS_DIR = KB_ROOT_DIR / "textos"
CHROMA_DIR = BASE_DIR.parent / "memoria_jarvis"

_MAX_EXTRACTED_CHARS = 60_000
_MAX_KB_PREVIEW_CHARS = 4_000
_MAX_MULTIMODAL_MEDIA_BYTES = 15 * 1024 * 1024  # 15 MB

DEFAULT_CUSTOM_AGENT_TOOLS: list[str] = [
    "navegar_e_consultar_site",
    "pesquisar_na_web",
    "pesquisar_noticias_tempo_real",
    "ler_ou_resumir_documento_ou_pdf",
    "buscar_no_google_drive",
    "ler_arquivo_google_drive",
    "buscar_na_memoria",
    "salvar_na_memoria",
]

_TEXT_EXTENSIONS = {
    ".txt",
    ".md",
    ".markdown",
    ".csv",
    ".tsv",
    ".json",
    ".jsonl",
    ".xml",
    ".html",
    ".htm",
    ".yaml",
    ".yml",
    ".ini",
    ".cfg",
    ".conf",
    ".log",
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".css",
    ".scss",
    ".sql",
    ".sh",
    ".ps1",
    ".bat",
    ".rtf",
    ".tex",
}

_IMAGE_MIME_MAP = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
}

_MEDIA_MIME_MAP = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
}


def _carregar_env_se_necessario() -> None:
    if os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"):
        return
    for env_path in (BASE_DIR / ".env", BASE_DIR.parent / ".env"):
        if env_path.is_file():
            try:
                from dotenv import load_dotenv

                load_dotenv(env_path, override=False)
                if os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"):
                    return
            except Exception:
                pass


def _obter_api_key() -> str:
    _carregar_env_se_necessario()
    return (os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY") or "").strip()


def garantir_estrutura_kb() -> None:
    KB_ROOT_DIR.mkdir(parents=True, exist_ok=True)
    KB_FILES_DIR.mkdir(parents=True, exist_ok=True)
    KB_TEXTS_DIR.mkdir(parents=True, exist_ok=True)
    if not KB_JSON_PATH.exists():
        KB_JSON_PATH.write_text(json.dumps({"agents": {}}, indent=2, ensure_ascii=False), encoding="utf-8")
    if not CUSTOM_AGENTS_PATH.exists():
        CUSTOM_AGENTS_PATH.write_text("[]", encoding="utf-8")


def carregar_kb() -> dict[str, Any]:
    garantir_estrutura_kb()
    try:
        raw = json.loads(KB_JSON_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and isinstance(raw.get("agents"), dict):
            return raw
    except Exception as exc:
        logger.warning("Falha ao ler kb.json: %s", exc)
    return {"agents": {}}


def salvar_kb(dados: dict[str, Any]) -> None:
    garantir_estrutura_kb()
    if not isinstance(dados, dict):
        dados = {"agents": {}}
    if not isinstance(dados.get("agents"), dict):
        dados["agents"] = {}
    tmp = KB_JSON_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(dados, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, KB_JSON_PATH)


def carregar_agentes_customizados() -> list[dict[str, Any]]:
    garantir_estrutura_kb()
    try:
        raw = json.loads(CUSTOM_AGENTS_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, list):
            validos: list[dict[str, Any]] = []
            for item in raw:
                if isinstance(item, dict) and str(item.get("id") or "").strip():
                    validos.append(item)
            return validos
    except Exception as exc:
        logger.warning("Falha ao ler custom_agents.json: %s", exc)
    return []


def salvar_agentes_customizados(lista: list[dict[str, Any]]) -> None:
    garantir_estrutura_kb()
    limpa = [x for x in (lista or []) if isinstance(x, dict) and str(x.get("id") or "").strip()]
    tmp = CUSTOM_AGENTS_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(limpa, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, CUSTOM_AGENTS_PATH)


def _chamar_gemini_multimodal(data: bytes, mime_type: str, prompt: str) -> str | None:
    api_key = _obter_api_key()
    if not api_key:
        return None
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        part = types.Part.from_bytes(data=data, mime_type=mime_type)
        for modelo in MODELOS_MULTIMODAL:
            try:
                resp = client.models.generate_content(model=modelo, contents=[prompt, part])
                texto = (getattr(resp, "text", "") or "").strip()
                if texto:
                    return texto[:_MAX_EXTRACTED_CHARS]
            except Exception as exc_m:
                logger.warning("Gemini multimodal (%s) falhou para %s: %s", modelo, mime_type, exc_m)
    except Exception as exc:
        logger.warning("Erro inicializando cliente Gemini multimodal: %s", exc)
    return None


def _extrair_texto_puro(caminho: Path) -> str:
    for enc in ("utf-8", "utf-8-sig", "latin-1"):
        try:
            txt = caminho.read_text(encoding=enc)
            return txt.strip()[:_MAX_EXTRACTED_CHARS]
        except UnicodeDecodeError:
            continue
    return caminho.read_text(encoding="utf-8", errors="replace").strip()[:_MAX_EXTRACTED_CHARS]


def _extrair_docx(caminho: Path) -> str:
    try:
        import docx  # type: ignore

        doc = docx.Document(str(caminho))
        partes: list[str] = []
        for p in doc.paragraphs:
            t = (p.text or "").strip()
            if t:
                partes.append(t)
        for table in doc.tables:
            for row in table.rows:
                vals = [(cell.text or "").strip() for cell in row.cells]
                if any(vals):
                    partes.append(" | ".join(vals))
        return "\n".join(partes).strip()[:_MAX_EXTRACTED_CHARS]
    except ImportError:
        pass

    partes_xml: list[str] = []
    with zipfile.ZipFile(caminho, "r") as zf:
        if "word/document.xml" not in zf.namelist():
            return ""
        xml_bytes = zf.read("word/document.xml")
    root = ET.fromstring(xml_bytes)
    for elem in root.iter():
        if elem.tag.endswith("}p"):
            pedacos = [t.text for t in elem.iter() if t.tag.endswith("}t") and t.text]
            linha = "".join(pedacos).strip()
            if linha:
                partes_xml.append(linha)
    return "\n".join(partes_xml).strip()[:_MAX_EXTRACTED_CHARS]


def _col_ref_to_index(ref: str) -> int:
    letras = "".join(ch for ch in (ref or "") if ch.isalpha()).upper()
    idx = 0
    for ch in letras:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _extrair_xlsx_zip(caminho: Path) -> str:
    with zipfile.ZipFile(caminho, "r") as zf:
        nomes = set(zf.namelist())
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in nomes:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.iter():
                if si.tag.endswith("}si"):
                    pedacos = [t.text for t in si.iter() if t.tag.endswith("}t") and t.text]
                    shared_strings.append("".join(pedacos))

        sheet_names: list[str] = []
        if "xl/workbook.xml" in nomes:
            try:
                wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
                for sh in wb_root.iter():
                    if sh.tag.endswith("}sheet"):
                        sheet_names.append(sh.attrib.get("name") or f"Aba {len(sheet_names) + 1}")
            except Exception:
                pass

        sheet_files = sorted(
            [n for n in nomes if re.match(r"^xl/worksheets/sheet\d+\.xml$", n)],
            key=lambda s: int(re.search(r"(\d+)", Path(s).stem).group(1)),  # type: ignore[union-attr]
        )

        blocos: list[str] = []
        for idx_aba, sfile in enumerate(sheet_files[:6]):
            aba_titulo = sheet_names[idx_aba] if idx_aba < len(sheet_names) else Path(sfile).stem
            s_root = ET.fromstring(zf.read(sfile))
            linhas_txt: list[str] = []
            row_count = 0
            for row in s_root.iter():
                if not row.tag.endswith("}row"):
                    continue
                row_count += 1
                if row_count > 120:
                    linhas_txt.append("... (linhas adicionais omitidas)")
                    break
                cells_map: dict[int, str] = {}
                max_col = -1
                for cell in row:
                    if not cell.tag.endswith("}c"):
                        continue
                    col_idx = _col_ref_to_index(cell.attrib.get("r", ""))
                    ctype = cell.attrib.get("t", "")
                    val = ""
                    if ctype == "inlineStr":
                        val = "".join(t.text for t in cell.iter() if t.tag.endswith("}t") and t.text)
                    else:
                        v_el = next((c for c in cell if c.tag.endswith("}v")), None)
                        raw_v = (v_el.text or "").strip() if v_el is not None and v_el.text else ""
                        if ctype == "s" and raw_v.isdigit():
                            si_idx = int(raw_v)
                            val = shared_strings[si_idx] if 0 <= si_idx < len(shared_strings) else raw_v
                        else:
                            val = raw_v
                    if col_idx <= 20:
                        cells_map[col_idx] = val
                        if col_idx > max_col:
                            max_col = col_idx
                if max_col >= 0:
                    vals = [cells_map.get(i, "") for i in range(max_col + 1)]
                    if any(v.strip() for v in vals):
                        linhas_txt.append(" | ".join(vals))
            if linhas_txt:
                blocos.append(f"--- Aba: {aba_titulo} ---\n" + "\n".join(linhas_txt))
        return "\n\n".join(blocos).strip()[:_MAX_EXTRACTED_CHARS]


def _extrair_xlsx(caminho: Path) -> str:
    try:
        import openpyxl  # type: ignore

        wb = openpyxl.load_workbook(caminho, read_only=True, data_only=True)
        try:
            blocos: list[str] = []
            for sheet_name in wb.sheetnames[:6]:
                ws = wb[sheet_name]
                linhas: list[str] = []
                for row_idx, row in enumerate(ws.iter_rows(values_only=True), start=1):
                    if row_idx > 120:
                        linhas.append("... (linhas adicionais omitidas)")
                        break
                    vals = [str(c) if c is not None else "" for c in row[:20]]
                    if any(v.strip() for v in vals):
                        linhas.append(" | ".join(vals))
                if linhas:
                    blocos.append(f"--- Aba: {sheet_name} ---\n" + "\n".join(linhas))
            return "\n\n".join(blocos).strip()[:_MAX_EXTRACTED_CHARS]
        finally:
            wb.close()
    except ImportError:
        return _extrair_xlsx_zip(caminho)


def _extrair_pptx(caminho: Path) -> str:
    with zipfile.ZipFile(caminho, "r") as zf:
        slide_files = sorted(
            [n for n in zf.namelist() if re.match(r"^ppt/slides/slide\d+\.xml$", n)],
            key=lambda s: int(re.search(r"(\d+)", Path(s).stem).group(1)),  # type: ignore[union-attr]
        )
        slides_txt: list[str] = []
        for idx, sf in enumerate(slide_files[:60], start=1):
            root = ET.fromstring(zf.read(sf))
            pedacos = [t.text.strip() for t in root.iter() if t.tag.endswith("}t") and t.text and t.text.strip()]
            if pedacos:
                slides_txt.append(f"--- Slide {idx} ---\n" + " ".join(pedacos))
        return "\n\n".join(slides_txt).strip()[:_MAX_EXTRACTED_CHARS]


def _extrair_pdf(caminho: Path, titulo_card: str = "") -> tuple[str, str]:
    try:
        import pypdf

        reader = pypdf.PdfReader(str(caminho))
        if reader.is_encrypted:
            for senha_tent in usuario_perfil.obter_senhas_pdf_padrao():
                try:
                    if reader.decrypt(senha_tent):
                        break
                except Exception:
                    continue
        paginas: list[str] = []
        for idx, page in enumerate(reader.pages[:80], start=1):
            txt = (page.extract_text() or "").strip()
            if txt:
                paginas.append(f"--- Página {idx} ---\n{txt}")
        conteudo = "\n\n".join(paginas).strip()
        if len(conteudo) >= 50:
            return "ok", conteudo[:_MAX_EXTRACTED_CHARS]
    except Exception as exc:
        logger.warning("Leitura pypdf falhou para %s: %s", caminho.name, exc)

    try:
        raw_bytes = caminho.read_bytes()
        if len(raw_bytes) <= 20 * 1024 * 1024:
            ctx = f" do card '{titulo_card}'" if titulo_card else ""
            prompt = (
                f"Você está indexando o PDF digitalizado '{caminho.name}'{ctx} para a base de conhecimento "
                "de um Agente Especialista do JARVIS. Extraia em Português do Brasil todo o texto relevante, "
                "regras, tabelas, datas, valores e pontos-chave para que o especialista possa consultar depois."
            )
            res = _chamar_gemini_multimodal(raw_bytes, "application/pdf", prompt)
            if res:
                return "multimodal", res
    except Exception as exc_mm:
        logger.warning("Fallback multimodal PDF falhou para %s: %s", caminho.name, exc_mm)

    size_kb = max(1, round(caminho.stat().st_size / 1024))
    return "binario", f"PDF salvo em disco ({caminho.name}, {size_kb} KB). Use ler_ou_resumir_documento_ou_pdf se precisar abrir."


def extrair_conteudo_arquivo(caminho: str, mime: str = "", titulo_card: str = "") -> tuple[str, str]:
    """Extrai conteúdo textual/visual de qualquer arquivo enviado a um especialista."""
    path = Path(caminho)
    if not path.is_file():
        return "erro", f"Arquivo não encontrado no disco: {caminho}"

    nome = path.name
    ext = path.suffix.lower()
    mime_low = (mime or "").strip().lower()
    size_bytes = path.stat().st_size
    size_kb = max(1, round(size_bytes / 1024))

    try:
        if ext in _TEXT_EXTENSIONS or mime_low.startswith("text/") or mime_low in {
            "application/json",
            "application/xml",
            "application/javascript",
        }:
            txt = _extrair_texto_puro(path)
            return ("ok", txt or f"(Arquivo de texto vazio: {nome})")

        if ext == ".pdf" or mime_low == "application/pdf":
            return _extrair_pdf(path, titulo_card=titulo_card)

        if ext == ".docx":
            txt = _extrair_docx(path)
            if txt:
                return "ok", txt
            return "binario", f"Documento Word sem texto extraível: {nome} ({size_kb} KB)."

        if ext in {".xlsx", ".xlsm"}:
            txt = _extrair_xlsx(path)
            if txt:
                return "ok", txt
            return "binario", f"Planilha Excel sem células legíveis: {nome} ({size_kb} KB)."

        if ext == ".pptx":
            txt = _extrair_pptx(path)
            if txt:
                return "ok", txt
            return "binario", f"Apresentação sem texto extraível: {nome} ({size_kb} KB)."

        if ext in _IMAGE_MIME_MAP or mime_low.startswith("image/"):
            mm_mime = _IMAGE_MIME_MAP.get(ext) or (mime_low if mime_low.startswith("image/") else "image/png")
            if size_bytes <= _MAX_MULTIMODAL_MEDIA_BYTES:
                ctx = f" (card '{titulo_card}')" if titulo_card else ""
                prompt = (
                    f"Analise e transcreva detalhadamente em Português do Brasil esta imagem '{nome}'{ctx} "
                    "salva no conhecimento de um Agente Especialista do JARVIS: descreva tudo que aparece, "
                    "textos, números, tabelas, regras, parâmetros gráficos ou detalhes clínicos/técnicos."
                )
                res = _chamar_gemini_multimodal(path.read_bytes(), mm_mime, prompt)
                if res:
                    return "multimodal", res
            try:
                from PIL import Image

                with Image.open(path) as im:
                    w, h = im.size
                    fmt = im.format or ext.lstrip(".").upper() or "IMG"
                return "binario", f"Imagem {fmt} ({w}x{h} px, {size_kb} KB) salva em {path}."
            except Exception:
                return "binario", f"Imagem salva em disco: {nome} ({size_kb} KB)."

        if ext in _MEDIA_MIME_MAP or mime_low.startswith("audio/") or mime_low.startswith("video/"):
            mm_mime = _MEDIA_MIME_MAP.get(ext) or mime_low or "application/octet-stream"
            if size_bytes <= _MAX_MULTIMODAL_MEDIA_BYTES:
                ctx = f" (card '{titulo_card}')" if titulo_card else ""
                prompt = (
                    f"Transcreva e resuma em Português do Brasil o conteúdo principal do arquivo '{nome}'{ctx} "
                    "para a base de conhecimento do especialista do JARVIS."
                )
                res = _chamar_gemini_multimodal(path.read_bytes(), mm_mime, prompt)
                if res:
                    return "multimodal", res
            return "binario", f"Mídia salva em disco: {nome} ({ext or mime_low}, {size_kb} KB)."

    except Exception as exc:
        logger.warning("Falha na extração de %s: %s", nome, exc)
        return "erro", f"Arquivo salvo em disco ({nome}, {size_kb} KB); falha na leitura automática: {exc}"

    return (
        "binario",
        f"Arquivo salvo em disco: {nome} ({ext or mime_low or 'binário'}, {size_kb} KB). Caminho: {path}",
    )


def _dividir_em_chunks(texto: str, chunk_size: int = 1000, overlap: int = 150) -> list[str]:
    limpo = re.sub(r"\n{3,}", "\n\n", (texto or "").strip())
    if not limpo:
        return []
    if len(limpo) <= chunk_size:
        return [limpo]
    step = max(200, chunk_size - max(0, overlap))
    chunks: list[str] = []
    pos = 0
    total = len(limpo)
    while pos < total:
        fim = min(total, pos + chunk_size)
        if fim < total:
            corte = limpo.rfind("\n", pos + int(chunk_size * 0.6), fim)
            if corte == -1:
                corte = limpo.rfind(" ", pos + int(chunk_size * 0.6), fim)
            if corte > pos:
                fim = corte
        pedaco = limpo[pos:fim].strip()
        if pedaco:
            chunks.append(pedaco)
        if fim >= total:
            break
        pos = max(pos + 1, fim - overlap)
    return chunks


def _ler_texto_completo_arquivo_kb(arq: dict[str, Any]) -> str:
    txt_path = str(arq.get("texto_arquivo") or "").strip()
    if txt_path and Path(txt_path).is_file():
        try:
            return Path(txt_path).read_text(encoding="utf-8", errors="replace").strip()
        except Exception:
            pass
    return str(arq.get("texto_extraido") or "").strip()


class _EspecialistaEmbeddingFn:
    def __init__(self, api_key: str) -> None:
        from google import genai

        self.cliente = genai.Client(api_key=api_key)

    def name(self) -> str:
        return "EspecialistaGeminiEmbedder"

    def __call__(self, input: list[str]) -> list[list[float]]:
        lote = input if isinstance(input, list) else [str(input)]
        resp = self.cliente.models.embed_content(model=MODELO_EMBEDDING, contents=lote)
        if not resp.embeddings or any(e.values is None for e in resp.embeddings):
            raise ValueError("Gemini retornou embeddings vazios.")
        return [list(e.values) for e in resp.embeddings]

    def embed_query(self, input: list[str]) -> list[list[float]]:
        return self.__call__(input)

    def embed_documents(self, input: list[str]) -> list[list[float]]:
        return self.__call__(input)


def _obter_colecao_rag():
    api_key = _obter_api_key()
    if not api_key:
        return None
    try:
        import chromadb

        CHROMA_DIR.mkdir(parents=True, exist_ok=True)
        client = chromadb.PersistentClient(path=str(CHROMA_DIR))
        return client.get_or_create_collection(
            name="especialistas_kb_chunks",
            embedding_function=_EspecialistaEmbeddingFn(api_key),
        )
    except Exception as exc:
        logger.warning("ChromaDB indisponível para RAG de especialistas: %s", exc)
        return None


def _coletar_documentos_chunk_especialista(agente_id: str) -> list[tuple[str, str, dict[str, str]]]:
    aid = (agente_id or "").strip().lower()
    kb = carregar_kb()
    agent_data = (kb.get("agents") or {}).get(aid)
    if not isinstance(agent_data, dict):
        return []

    itens: list[tuple[str, str, dict[str, str]]] = []
    for card in agent_data.get("cards") or []:
        if not isinstance(card, dict) or not card.get("ativo", True):
            continue
        card_id = str(card.get("id") or "card")
        titulo = str(card.get("titulo") or "Card").strip()
        instr = str(card.get("instrucoes") or "").strip()
        if instr:
            for c_idx, chunk in enumerate(_dividir_em_chunks(f"[Card: {titulo}]\n{instr}")):
                doc_id = hashlib.sha256(f"{aid}:{card_id}:instr:{c_idx}:{chunk}".encode("utf-8")).hexdigest()[:24]
                itens.append((doc_id, chunk, {"agente_id": aid, "card_id": card_id, "fonte": titulo}))

        for arq in card.get("arquivos") or []:
            if not isinstance(arq, dict):
                continue
            arq_id = str(arq.get("id") or arq.get("nome") or "arq")
            nome_arq = str(arq.get("nome") or "arquivo").strip()
            texto_full = _ler_texto_completo_arquivo_kb(arq)
            if not texto_full:
                continue
            for a_idx, chunk in enumerate(_dividir_em_chunks(texto_full)):
                rotulo = f"[Card: {titulo} | Arquivo: {nome_arq}]\n{chunk}"
                doc_id = hashlib.sha256(f"{aid}:{card_id}:{arq_id}:{a_idx}:{chunk}".encode("utf-8")).hexdigest()[:24]
                itens.append((doc_id, rotulo, {"agente_id": aid, "card_id": card_id, "fonte": nome_arq}))
    return itens


def reconciliar_rag_especialista(agente_id: str) -> dict[str, Any]:
    """Sincroniza chunks dos cards/arquivos ativos do especialista na coleção ChromaDB."""
    aid = (agente_id or "").strip().lower()
    if not aid:
        return {"ok": False, "indexed": 0}
    desejados = _coletar_documentos_chunk_especialista(aid)
    colecao = _obter_colecao_rag()
    if colecao is None:
        return {"ok": True, "mode": "keyword_fallback", "indexed": len(desejados)}

    try:
        existentes = colecao.get(where={"agente_id": aid}, include=["documents"])
        existentes_ids = list(existentes.get("ids") or [])
    except Exception:
        existentes_ids = []

    desejados_map = {doc_id: (txt, meta) for doc_id, txt, meta in desejados}
    remover = [eid for eid in existentes_ids if eid not in desejados_map]
    if remover:
        try:
            colecao.delete(ids=remover)
        except Exception:
            pass

    adicionar_ids = [doc_id for doc_id in desejados_map if doc_id not in set(existentes_ids)]
    for i in range(0, len(adicionar_ids), 25):
        lote_ids = adicionar_ids[i : i + 25]
        lote_docs = [desejados_map[k][0] for k in lote_ids]
        lote_metas = [desejados_map[k][1] for k in lote_ids]
        colecao.upsert(ids=lote_ids, documents=lote_docs, metadatas=lote_metas)

    return {"ok": True, "mode": "chromadb", "indexed": len(desejados), "added": len(adicionar_ids), "removed": len(remover)}


def _strip_accents_low(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s or "") if not unicodedata.combining(c)).lower()


def buscar_rag_especialista(agente_id: str, consulta: str, top_k: int = 6) -> list[str]:
    """Retorna os trechos mais relevantes para a pergunta entre todos os cards/arquivos do especialista."""
    aid = (agente_id or "").strip().lower()
    q = (consulta or "").strip()
    if not aid or not q:
        return []

    colecao = _obter_colecao_rag()
    if colecao is not None:
        try:
            total = colecao.get(where={"agente_id": aid}, include=[])
            qtd_existentes = len(total.get("ids") or [])
            if qtd_existentes == 0:
                reconciliar_rag_especialista(aid)
                total = colecao.get(where={"agente_id": aid}, include=[])
                qtd_existentes = len(total.get("ids") or [])
            if qtd_existentes > 0:
                res = colecao.query(
                    query_texts=[q],
                    n_results=min(max(1, top_k), qtd_existentes),
                    where={"agente_id": aid},
                )
                docs = (res.get("documents") or [[]])[0]
                if docs:
                    return [str(d).strip() for d in docs if str(d).strip()]
        except Exception as exc:
            logger.warning("Busca RAG Chroma falhou para %s (usando fallback lexical): %s", aid, exc)

    # Fallback determinístico por sobreposição de palavras-chave
    chunks = _coletar_documentos_chunk_especialista(aid)
    if not chunks:
        return []
    termos = [t for t in re.findall(r"[a-z0-9]{3,}", _strip_accents_low(q)) if len(t) >= 3]
    if not termos:
        return [txt for _, txt, _ in chunks[:top_k]]

    ranqueado: list[tuple[int, int, str]] = []
    for idx, (_, txt, _) in enumerate(chunks):
        norm_txt = _strip_accents_low(txt)
        score = sum(norm_txt.count(t) for t in termos)
        if score > 0:
            ranqueado.append((score, -idx, txt))
    ranqueado.sort(reverse=True)
    if ranqueado:
        return [item[2] for item in ranqueado[:top_k]]
    return [txt for _, txt, _ in chunks[: min(2, top_k)]]


def obter_contexto_conhecimento_especialista(
    agente_id: str,
    max_chars: int = 12000,
    consulta: str = "",
) -> str:
    """Formata cards ativos, trechos RAG relevantes para `consulta` e sites cadastrados."""
    aid = (agente_id or "").strip().lower()
    if not aid:
        return ""

    kb = carregar_kb()
    agent_data = (kb.get("agents") or {}).get(aid)
    if not isinstance(agent_data, dict):
        return ""

    cards = [c for c in (agent_data.get("cards") or []) if isinstance(c, dict) and c.get("ativo", True)]
    sites = [s for s in (agent_data.get("sites") or []) if isinstance(s, dict) and s.get("ativo", True)]

    if not cards and not sites:
        return ""

    blocos: list[str] = []

    if cards:
        linhas_cards = ["=== CARDS DE APRENDIZADO E INSTRUÇÕES DO USUÁRIO ==="]
        for idx, card in enumerate(cards, start=1):
            titulo = str(card.get("titulo") or f"Card {idx}").strip()
            instr = str(card.get("instrucoes") or "").strip()
            linhas_cards.append(f"\n[Card {idx}] {titulo}")
            if instr:
                linhas_cards.append(f"Instruções ensinadas: {instr}")
            arquivos = [a for a in (card.get("arquivos") or []) if isinstance(a, dict)]
            if arquivos:
                for arq in arquivos:
                    nome_arq = str(arq.get("nome") or arq.get("arquivo_salvo") or "arquivo").strip()
                    caminho_arq = str(arq.get("caminho") or "").strip()
                    status_arq = str(arq.get("extracao_status") or "ok").strip()
                    cab = f"  • Arquivo: {nome_arq} ({status_arq})"
                    if caminho_arq:
                        cab += f" [caminho: {caminho_arq}]"
                    linhas_cards.append(cab)
                    if not consulta:
                        txt_arq = str(arq.get("texto_extraido") or "").strip()
                        if txt_arq:
                            linhas_cards.append(f"    Prévia extraída:\n    {txt_arq[:1600]}")
        blocos.append("\n".join(linhas_cards))

    if consulta and cards:
        trechos_rag = buscar_rag_especialista(aid, consulta, top_k=6)
        if trechos_rag:
            linhas_rag = ["=== TRECHOS MAIS RELEVANTES DOS ARQUIVOS (RAG) ==="]
            for i_r, trecho in enumerate(trechos_rag, start=1):
                linhas_rag.append(f"\n[Trecho RAG {i_r}]\n{trecho[:1400]}")
            blocos.append("\n".join(linhas_rag))

    if sites:
        linhas_sites = ["=== SITES DE REFERÊNCIA E FONTES WEB CADASTRADAS ==="]
        for idx, site in enumerate(sites, start=1):
            nome_s = str(site.get("nome") or f"Site {idx}").strip()
            url_s = str(site.get("url") or "").strip()
            instr_s = str(site.get("instrucoes") or "").strip()
            usuario_s = str(site.get("usuario") or "").strip()
            tem_cofre = bool(site.get("tem_senha_cofre"))
            auth_tag = (
                f"[AUTO-LOGIN ATIVO NO COFRE DO WINDOWS ({usuario_s or 'usuário cadastrado'}) — basta chamar navegar_e_consultar_site(url=..., objetivo=...)]"
                if tem_cofre
                else "[Sessão persistente no Chrome do JARVIS]"
            )
            linhas_sites.append(f"\n[Site {idx}] {nome_s} — {url_s} {auth_tag}")
            if instr_s:
                linhas_sites.append(f"O que consultar / instruções: {instr_s}")
        blocos.append("\n".join(linhas_sites))

    texto_final = "\n\n".join(blocos).strip()
    if len(texto_final) > max_chars:
        texto_final = texto_final[: max(0, max_chars - 32)].rstrip() + "\n... (conhecimento truncado)"
    return texto_final


def _executar_cli() -> int:
    parser = argparse.ArgumentParser(description="CLI Base de Conhecimento dos Especialistas JARVIS")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ext = sub.add_parser("extract_file")
    p_ext.add_argument("--path", required=True)
    p_ext.add_argument("--mime", default="")
    p_ext.add_argument("--title", default="")

    p_rag = sub.add_parser("reindex_rag")
    p_rag.add_argument("--agent", required=True)

    sub.add_parser("sync_drive")

    p_save = sub.add_parser("save_credential")
    p_save.add_argument("--url", required=True)
    p_save.add_argument("--user", default="")
    p_save.add_argument("--name", default="")
    p_save.add_argument("--metodo", default="senha", choices=["senha", "google", "chrome"])
    p_save.add_argument("--editando", default="", help="domínio do site que está sendo editado (mantém o número na lista)")

    p_del = sub.add_parser("delete_credential")
    p_del.add_argument("--url", required=True)

    p_open = sub.add_parser("open_site")
    p_open.add_argument("--url", required=True)

    sub.add_parser("list_vault")

    args = parser.parse_args()

    if args.cmd == "extract_file":
        garantir_estrutura_kb()
        status, texto_full = extrair_conteudo_arquivo(args.path, mime=args.mime, titulo_card=args.title)
        texto_arquivo = ""
        if texto_full and len(texto_full) > _MAX_KB_PREVIEW_CHARS:
            stem = Path(args.path).stem or "arquivo"
            uid = hashlib.sha256(f"{args.path}:{len(texto_full)}".encode("utf-8")).hexdigest()[:10]
            dest = KB_TEXTS_DIR / f"{stem}_{uid}.txt"
            dest.write_text(texto_full, encoding="utf-8")
            texto_arquivo = str(dest)
        print(
            json.dumps(
                {
                    "ok": status != "erro",
                    "status": status,
                    "texto": texto_full[:_MAX_KB_PREVIEW_CHARS],
                    "texto_arquivo": texto_arquivo,
                },
                ensure_ascii=False,
            )
        )
        return 0

    if args.cmd == "reindex_rag":
        res = reconciliar_rag_especialista(args.agent)
        print(json.dumps(res, ensure_ascii=False))
        return 0

    if args.cmd == "sync_drive":
        import sync_dados_jarvis_drive

        res = sync_dados_jarvis_drive.sincronizar_dados_jarvis()
        print(json.dumps(res, ensure_ascii=False))
        return 0

    import jarvis_web_agent

    if args.cmd == "save_credential" and args.editando:
        senha_edit = sys.stdin.read().rstrip("\r\n") if args.metodo == "senha" else ""
        res = jarvis_web_agent.editar_item_cofre(
            dominio_antigo=args.editando,
            site_ou_dominio=args.url,
            usuario=args.user,
            senha=senha_edit,
            apelido=args.name or args.url,
            metodo=args.metodo,
        )
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1

    if args.cmd == "save_credential" and args.metodo in ("google", "chrome"):
        # Sem senha: usa o botão do Google (conta opcional) ou as senhas salvas no Chrome
        res = jarvis_web_agent.salvar_login_google_cofre(
            site_ou_dominio=args.url,
            conta_google=args.user if args.metodo == "google" else "",
            apelido=args.name or args.url,
            botao_google=args.metodo == "google",
        )
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1

    if args.cmd == "save_credential":
        senha = sys.stdin.read().rstrip("\r\n")
        res = jarvis_web_agent.salvar_credencial_cofre(
            site_ou_dominio=args.url,
            usuario=args.user,
            senha=senha,
            apelido=args.name or args.url,
        )
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1

    if args.cmd == "delete_credential":
        res = jarvis_web_agent.remover_credencial_cofre(args.url)
        print(json.dumps(res, ensure_ascii=False))
        return 0

    if args.cmd == "open_site":
        res = asyncio.run(jarvis_web_agent.abrir_navegador_chrome_jarvis(url=args.url))
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1

    if args.cmd == "list_vault":
        items = jarvis_web_agent.listar_credenciais_cofre()
        print(json.dumps({"ok": True, "items": items}, ensure_ascii=False))
        return 0

    return 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass
    sys.exit(_executar_cli())
