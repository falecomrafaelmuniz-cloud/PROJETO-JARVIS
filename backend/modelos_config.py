"""Configuração centralizada dos modelos Gemini usados em todo o projeto JARVIS.

Permite trocar ou atualizar modelos em um único arquivo (ou via variáveis de ambiente)
sem precisar editar dezenas de pontos pelo código.
"""

from __future__ import annotations

import os

MODELO_LIVE_PADRAO: str = os.environ.get("JARVIS_LIVE_MODEL", "gemini-3.8-live").strip() or "gemini-3.8-live"
MODELO_LIVE_CLASSICO: str = (
    os.environ.get("JARVIS_LIVE_CLASSIC_MODEL", "gemini-2.5-flash-native-audio-preview-12-2025").strip()
    or "gemini-2.5-flash-native-audio-preview-12-2025"
)

MODELOS_RAPIDO: tuple[str, ...] = (
    "gemini-3.8-flash",
    "gemini-3.5-flash",
    "gemini-2.5-flash",
    "gemini-flash-latest",
)

MODELOS_PROFUNDO: tuple[str, ...] = (
    "gemini-3.1-pro-preview",
    "gemini-2.5-pro",
    "gemini-pro-latest",
    "gemini-3.8-flash",
)

MODELOS_WEB_AGENT: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-flash-latest",
    "gemini-3.8-flash",
)

MODELOS_VISAO: tuple[str, ...] = (
    "gemini-flash-lite-latest",
    "gemini-3.8-flash",
    "gemini-3.1-flash-lite",
    "gemini-flash-latest",
)

MODELOS_MULTIMODAL: tuple[str, ...] = (
    "gemini-2.5-flash",
    "gemini-flash-latest",
)

MODELOS_TEXTO_RAPIDO: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-flash-latest",
)

MODELO_PESQUISA: str = os.environ.get("GEMINI_RESEARCH_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
MODELO_PESQUISA_FALLBACK: str = (
    os.environ.get("GEMINI_RESEARCH_FALLBACK_MODEL", "gemini-flash-lite-latest").strip()
    or "gemini-flash-lite-latest"
)
MODELO_TELEFONE_TELEGRAM: str = os.environ.get("JARVIS_TELEGRAM_MODEL", "gemini-2.5-flash-lite").strip() or "gemini-2.5-flash-lite"
MODELO_EMBEDDING: str = os.environ.get("JARVIS_EMBEDDING_MODEL", "gemini-embedding-001").strip() or "gemini-embedding-001"
