"""Perfil local e preferências privadas do usuário do JARVIS.

Lê ``backend/usuario_perfil.json`` (ignorado pelo Git) e variáveis de ambiente
para evitar senhas de PDF, handles ou nomes pessoais chumbados no código-fonte público.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

_BACKEND_DIR = Path(__file__).resolve().parent
_PERFIL_PATH = _BACKEND_DIR / "usuario_perfil.json"


def carregar_perfil_usuario() -> dict[str, Any]:
    if _PERFIL_PATH.is_file():
        try:
            dados = json.loads(_PERFIL_PATH.read_text(encoding="utf-8"))
            if isinstance(dados, dict):
                return dados
        except Exception:
            pass
    return {}


def obter_nome_usuario() -> str:
    env_nome = (os.environ.get("JARVIS_USER_NAME") or "").strip()
    if env_nome:
        return env_nome
    perfil = carregar_perfil_usuario()
    nome = str(perfil.get("nome") or "").strip()
    return nome or "Chefe"


def obter_senhas_pdf_padrao() -> list[str]:
    """Retorna senhas padrão locais para tentar desbloquear PDFs protegidos, terminando com ''."""
    lista: list[str] = []
    env_pw = (os.environ.get("JARVIS_PDF_PASSWORDS") or "").strip()
    if env_pw:
        for item in env_pw.split(","):
            s = item.strip()
            if s and s not in lista:
                lista.append(s)

    perfil = carregar_perfil_usuario()
    raw = perfil.get("pdf_senhas_padrao")
    if isinstance(raw, list):
        for item in raw:
            s = str(item or "").strip()
            if s and s not in lista:
                lista.append(s)

    if "" not in lista:
        lista.append("")
    return lista


def obter_tiktok_handle_padrao() -> str:
    env_tk = (os.environ.get("JARVIS_TIKTOK_HANDLE") or "").strip()
    if env_tk:
        return env_tk.lstrip("@")
    perfil = carregar_perfil_usuario()
    tk = str(perfil.get("tiktok_handle_padrao") or "").strip()
    return tk.lstrip("@")
