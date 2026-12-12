"""Padrões e helpers de detecção de rascunho por voz (e-mail e WhatsApp), extraídos de agent.py."""

from __future__ import annotations

import asyncio
import re
from typing import TYPE_CHECKING

import jarvis_power_tools as power_tools

if TYPE_CHECKING:
    from agent import Assistant


_PADRAO_PEDIDO_EMAIL = re.compile(
    r"\b("
    r"(mandar|manda|enviar|envia|escrever|escreve|redigir|redige|criar|cria|fazer|faz|preparar|prepara)\b.{0,35}\b(e-?mail|email)"
    r"|"
    r"(e-?mail|email)\b.{0,25}\b(para|pro|pra)"
    r"|"
    r"novo\s+(e-?mail|email)"
    r")\b",
    re.IGNORECASE,
)

_PADRAO_PERGUNTA_DESTINATARIO = re.compile(
    r"\b("
    r"para\s+quem\s+(voc[eê]\s+)?(quer|deseja|gostaria|vai)\s+(mandar|enviar)"
    r"|"
    r"para\s+quem\s+[eé]\s+o\s+(e-?mail|email)"
    r"|"
    r"qual\s+([eé]\s+)?o\s+(destinat[aá]rio|endere[cç]o\s+de\s+e-?mail)"
    r"|"
    r"quem\s+ser[aá]\s+o\s+destinat[aá]rio"
    r")\b",
    re.IGNORECASE,
)


def _verificar_texto_abrir_rascunho(texto: str, eh_usuario: bool, agent: Assistant):
    if not texto:
        return
    baixo = texto.lower()
    if "whatsapp" in baixo or "zap" in baixo or agent._rascunho_whatsapp.get("ativo"):
        return
    if agent._rascunho_email.get("aberto") and agent._rascunho_email.get("status") != "enviado":
        return
    padrao = _PADRAO_PEDIDO_EMAIL if eh_usuario else _PADRAO_PERGUNTA_DESTINATARIO
    if not eh_usuario and "mensagem" in baixo and "e-mail" not in baixo and "email" not in baixo:
        return
    if padrao.search(texto):
        asyncio.create_task(agent._abrir_rascunho_imediato())


_PADRAO_WA_PEDIDO_COMPLETO_SEM_MSG = re.compile(
    r"\b(?:manda|mandar|envia|enviar|escreve|escrever)\s+(?:uma?\s+)?"
    r"(?P<tipo>mensagem|msg|whatsapp|zap|foto|imagem|print|arquivo|documento|pdf)\b"
    r"(?:\s+(?:no|pelo|via)\s+(?:whatsapp|zap))?"
    r"\s+(?:para|pro|pra)\s+(?:o\s+|a\s+)?(?P<dest>[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\s\-\.\+]{1,40})",
    re.IGNORECASE,
)

_PADRAO_WA_PEDIDO_GENERICO = re.compile(
    r"\b(?:manda|mandar|envia|enviar)\s+(?:uma?\s+)?"
    r"(?P<tipo>mensagem|msg|foto|imagem|print|arquivo|documento|pdf)\s+(?:no|pelo|via)\s+(?:whatsapp|zap)\b",
    re.IGNORECASE,
)

_PADRAO_WA_ASSISTANT_PERGUNTA_MSG = re.compile(
    r"(?:qual\s+(?:[eé]\s+)?a?\s*mensagem|o\s+que\s+(?:voc[eê]\s+)?(?:quer|deseja|gostaria)\s+(?:de\s+)?(?:mandar|enviar|escrever))"
    r"(?:.*?\b(?:para|pro|pra)\s+(?:o\s+|a\s+)?(?P<dest>[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\s\-\.]{1,35}))?",
    re.IGNORECASE,
)

_PADRAO_WA_ASSISTANT_PERGUNTA_DEST = re.compile(
    r"para\s+quem\s+(?:voc[eê]\s+)?(?:quer|deseja|gostaria|vai)\s+(?:mandar|enviar)",
    re.IGNORECASE,
)

_PADRAO_WA_CANCELAR = re.compile(
    r"\b(?:cancela|cancelar|esquece|esquecer|deixa\s+pra\s+l[aá]|n[aã]o\s+manda|n[aã]o\s+envia|desiste|desistir|para\s+de\s+falar|aborta|abortar)\b",
    re.IGNORECASE,
)

_PADRAO_WA_NEGAR = re.compile(
    r"(?:^\s*n[aã]o\b|\bn[aã]o\s+(?:manda|envia|confirmo|quero)\b|\bnegativo\b|\bcancela(?:r)?\b|\besquece\b|\bdeixa\s+pra\s+l[aá]\b|\bdesiste\b)",
    re.IGNORECASE,
)

_PADRAO_WA_CONFIRMAR_ESTRITO = re.compile(
    r"^(?:sim|confirma|confirmo|confirmado|pode\s+mandar|pode\s+enviar|pode\s+ir|"
    r"sim\s+pode\s+mandar|sim\s+pode\s+enviar|sim\s+confirmo|sim\s+confirma|sim\s+manda|sim\s+envia|"
    r"manda|envia|manda\s+ver|positivo|ok|beleza|certo|isso|isso\s+mesmo|fechado|perfeito|bora|vai\s+la)$",
    re.IGNORECASE,
)

_PALAVRAS_BLOQUEIO_CONFIRMACAO = {
    "mensagem", "msg", "para", "pro", "pra", "whatsapp", "zap",
    "foto", "imagem", "arquivo", "documento", "pdf",
    "era", "muda", "mudar", "altera", "alterar", "troca", "trocar",
    "corrige", "corrigir", "nao", "cancela", "cancelar", "esquece",
}


def _eh_confirmacao_whatsapp_estrita(texto: str) -> bool:
    norm = power_tools._normalizar_texto(texto)
    norm = re.sub(r"[^\w\s]", " ", norm)
    norm = re.sub(r"\b(?:jarvis|chefe|parceiro|por\s+favor|pfv)\b", " ", norm)
    norm = re.sub(r"\s+", " ", norm).strip()
    if not norm:
        return False
    palavras = norm.split()
    if len(palavras) > 4:
        return False
    if any(p in _PALAVRAS_BLOQUEIO_CONFIRMACAO for p in palavras):
        return False
    return bool(_PADRAO_WA_CONFIRMAR_ESTRITO.match(norm))


_PADRAO_WA_TROCAR_DEST = re.compile(
    r"^(?:n[aã]o[,\s]+)?(?:era|muda|mudar|troca|trocar|altera|alterar|[eé])\s+(?:o\s+contato\s+|o\s+destinat[aá]rio\s+)?(?:para|pro|pra)\s+(?:o\s+|a\s+)?(?P<novo_dest>.+)$",
    re.IGNORECASE,
)

_PADRAO_WA_EDITAR = re.compile(
    r"^(?:n[aã]o[,\s]+)?(?:muda|mudar|altera|alterar|troca|trocar|corrige|corrigir|substitui|escreve|coloca)\s+(?:o\s+texto\s+|a\s+mensagem\s+)(?:para|pra|por)?\s*(?P<novo>.+)$",
    re.IGNORECASE,
)


def _limpar_destinatario_wa(raw: str) -> str:
    txt = re.sub(r"[\.\?\!,;:]+$", "", (raw or "").strip())
    txt = re.sub(
        r"^(?:(?:[eé]\s+)?(?:manda|mandar|envia|enviar)\s+)?(?:para|pro|pra)\s+(?:o\s+|a\s+)?",
        "",
        txt,
        flags=re.IGNORECASE,
    ).strip()
    txt = re.sub(r"\s+(?:no|pelo|via)\s+(?:whatsapp|zap).*$", "", txt, flags=re.IGNORECASE).strip()
    txt = re.sub(r"\s+(?:chefe|jarvis|por\s+favor|pfv).*$", "", txt, flags=re.IGNORECASE).strip()
    return txt


def _atualizar_rascunho_whatsapp_por_texto(texto: str, eh_usuario: bool, agent: Assistant) -> None:
    if not texto or agent._rascunho_whatsapp.get("enviando"):
        return
    txt = texto.strip()
    baixo = txt.lower()

    if eh_usuario:
        # Se o usuário já incluiu o conteúdo na mesma frase ("dizendo ...", "falando ...", "escrito ..."), deixa a ferramenta agir direto
        if re.search(r"\b(?:dizendo|falando|escrito|com\s+a\s+mensagem|com\s+o\s+texto)\b", baixo):
            return
        m = _PADRAO_WA_PEDIDO_COMPLETO_SEM_MSG.search(txt)
        if m:
            tipo_raw = (m.group("tipo") or "mensagem").lower()
            dest = _limpar_destinatario_wa(m.group("dest") or "")
            if dest and len(dest) >= 2 and not re.search(r"\b(?:e-?mail|email)\b", baixo):
                tipo = (
                    "foto"
                    if tipo_raw in ("foto", "imagem", "print")
                    else "arquivo"
                    if tipo_raw in ("arquivo", "documento", "pdf")
                    else "texto"
                )
                if tipo == "texto":
                    agent._armar_rascunho_whatsapp(
                        "aguardando_mensagem",
                        destinatario=dest,
                        tipo="texto",
                        texto_origem=txt,
                    )
                return
        m2 = _PADRAO_WA_PEDIDO_GENERICO.search(txt)
        if m2 and not re.search(r"\b(?:para|pro|pra)\s+", baixo):
            tipo_raw = (m2.group("tipo") or "mensagem").lower()
            tipo = (
                "foto"
                if tipo_raw in ("foto", "imagem", "print")
                else "arquivo"
                if tipo_raw in ("arquivo", "documento", "pdf")
                else "texto"
            )
            agent._armar_rascunho_whatsapp(
                "aguardando_destinatario",
                tipo=tipo,
                texto_origem=txt,
            )
    else:
        if "e-mail" in baixo or "email" in baixo:
            return
        m_msg = _PADRAO_WA_ASSISTANT_PERGUNTA_MSG.search(txt)
        if m_msg:
            dest_extraido = _limpar_destinatario_wa(m_msg.group("dest") or "")
            dest_atual = agent._rascunho_whatsapp.get("destinatario") or ""
            dest_final = dest_extraido or dest_atual
            if dest_final:
                agent._armar_rascunho_whatsapp(
                    "aguardando_mensagem",
                    destinatario=dest_final,
                    tipo="texto",
                )
                return
        if _PADRAO_WA_ASSISTANT_PERGUNTA_DEST.search(txt) and ("whatsapp" in baixo or "mensagem" in baixo or "foto" in baixo or "arquivo" in baixo):
            if not agent._rascunho_whatsapp.get("ativo"):
                tipo = "foto" if ("foto" in baixo or "imagem" in baixo) else "arquivo" if "arquivo" in baixo else "texto"
                agent._armar_rascunho_whatsapp("aguardando_destinatario", tipo=tipo)
