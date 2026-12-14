"""Ferramentas do JARVIS na nuvem (sem depender do PC).

Mixin com as ferramentas que funcionam só com contas na internet:
Google Agenda (inclui as consultas da clínica, que já são espelhadas no Agenda),
Gmail e a memória compartilhada com o JARVIS do PC (arquivo
"Memorias_do_Jarvis.txt" na pasta "Memórias do Jarvis" do Google Drive).

Todas as chamadas ao Google são síncronas, por isso rodam via asyncio.to_thread
para não travar o event loop da voz.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from livekit.agents import function_tool

from google_workspace import GoogleWorkspaceError, google_workspace

FUSO = ZoneInfo("America/Sao_Paulo")
LIMITE_TEXTO = 6000


def _json_curto(dados, limite: int = LIMITE_TEXTO) -> str:
    texto = json.dumps(dados, ensure_ascii=False, default=str)
    return texto if len(texto) <= limite else texto[:limite] + "…"


def _intervalo_do_dia(dia: str) -> tuple[str, str]:
    """Converte 'hoje', 'amanha' ou 'AAAA-MM-DD' no intervalo daquele dia (fuso de São Paulo)."""
    valor = (dia or "hoje").strip().lower()
    agora = datetime.now(FUSO)
    if valor in ("", "hoje"):
        base = agora
    elif valor in ("amanha", "amanhã"):
        base = agora + timedelta(days=1)
    else:
        base = datetime.fromisoformat(valor[:10]).replace(tzinfo=FUSO)
    inicio = base.replace(hour=0, minute=0, second=0, microsecond=0)
    fim = inicio + timedelta(days=1)
    return inicio.isoformat(), fim.isoformat()


class NuvemToolsMixin:
    """Ferramentas de voz do JARVIS na nuvem."""

    # ---------------------------------------------------------------- Agenda
    @function_tool
    async def ver_agenda(self, dia: str = "hoje") -> str:
        """Lista os compromissos e consultas de um dia no Google Agenda.

        Args:
            dia: "hoje", "amanha" ou uma data no formato AAAA-MM-DD.
        """
        try:
            inicio, fim = _intervalo_do_dia(dia)
            eventos = await asyncio.to_thread(
                google_workspace.list_calendar_events, inicio, fim, "primary", "", 50
            )
        except (GoogleWorkspaceError, ValueError) as erro:
            return f"Não consegui ler a agenda: {erro}"
        if not eventos:
            return f"Nenhum compromisso em {dia}."
        return _json_curto(eventos)

    @function_tool
    async def buscar_na_agenda(self, termo: str, dias_a_frente: int = 30) -> str:
        """Procura compromissos futuros pelo nome (ex.: nome de um paciente).

        Args:
            termo: texto a procurar no título ou na descrição do evento.
            dias_a_frente: quantos dias à frente procurar (padrão 30).
        """
        agora = datetime.now(FUSO)
        fim = agora + timedelta(days=max(1, min(int(dias_a_frente or 30), 365)))
        try:
            eventos = await asyncio.to_thread(
                google_workspace.list_calendar_events,
                agora.isoformat(),
                fim.isoformat(),
                "primary",
                termo,
                25,
            )
        except GoogleWorkspaceError as erro:
            return f"Não consegui buscar na agenda: {erro}"
        return _json_curto(eventos) if eventos else f"Nada encontrado para '{termo}'."

    @function_tool
    async def criar_compromisso(
        self,
        titulo: str,
        inicio: str,
        fim: str = "",
        local: str = "",
        descricao: str = "",
    ) -> str:
        """Cria um compromisso no Google Agenda. Antes de chamar, confirme em voz alta
        com o usuário o título, o dia e o horário, e só chame depois do "sim".

        Args:
            titulo: título do compromisso.
            inicio: data e hora de início, ex.: 2026-12-15T14:30.
            fim: data e hora de término (opcional; padrão 1 hora depois).
            local: local (opcional).
            descricao: observações (opcional).
        """
        try:
            evento = await asyncio.to_thread(
                google_workspace.create_calendar_event,
                titulo,
                inicio,
                fim,
                descricao,
                local,
            )
        except GoogleWorkspaceError as erro:
            return f"Não consegui criar o compromisso: {erro}"
        return "Compromisso criado: " + _json_curto(evento, 1500)

    # ----------------------------------------------------------------- Gmail
    @function_tool
    async def ver_emails(self, busca: str = "in:inbox is:unread", quantidade: int = 8) -> str:
        """Lista e-mails do Gmail (por padrão, os não lidos da caixa de entrada).

        Args:
            busca: filtro no formato de busca do Gmail, ex.: "from:fulano newer_than:2d".
            quantidade: quantos e-mails listar (até 25).
        """
        try:
            emails = await asyncio.to_thread(
                google_workspace.list_gmail_messages, busca, quantidade
            )
        except GoogleWorkspaceError as erro:
            return f"Não consegui ler o Gmail: {erro}"
        return _json_curto(emails) if emails else "Nenhum e-mail encontrado."

    @function_tool
    async def ler_email(self, id_email: str) -> str:
        """Lê o conteúdo completo de um e-mail pelo id retornado em ver_emails.

        Args:
            id_email: id do e-mail.
        """
        try:
            email = await asyncio.to_thread(google_workspace.read_gmail_message, id_email)
        except GoogleWorkspaceError as erro:
            return f"Não consegui abrir o e-mail: {erro}"
        return _json_curto(email)

    @function_tool
    async def responder_email(self, id_email: str, texto: str) -> str:
        """Responde a um e-mail. Antes de chamar, leia em voz alta para quem vai e o
        texto da resposta, e só chame depois que o usuário disser para enviar.

        Args:
            id_email: id do e-mail a responder.
            texto: texto da resposta.
        """
        try:
            resultado = await asyncio.to_thread(
                google_workspace.reply_gmail_message, id_email, texto
            )
        except GoogleWorkspaceError as erro:
            return f"Não consegui responder: {erro}"
        return "Resposta enviada: " + _json_curto(resultado, 800)

    @function_tool
    async def enviar_email(self, para: str, assunto: str, texto: str) -> str:
        """Envia um e-mail novo. Antes de chamar, leia em voz alta o destinatário,
        o assunto e o texto, e só chame depois que o usuário disser para enviar.

        Args:
            para: endereço de e-mail do destinatário.
            assunto: assunto.
            texto: corpo do e-mail.
        """
        try:
            resultado = await asyncio.to_thread(
                google_workspace.send_gmail_message, para, assunto, texto
            )
        except GoogleWorkspaceError as erro:
            return f"Não consegui enviar: {erro}"
        return "E-mail enviado: " + _json_curto(resultado, 800)

    # --------------------------------------------------------------- Memória
    @function_tool
    async def lembrar(self, assunto: str = "") -> str:
        """Consulta a memória do JARVIS (a mesma do PC, guardada no Google Drive).

        Args:
            assunto: palavra ou tema para filtrar as lembranças (opcional).
        """
        try:
            _, conteudo = await asyncio.to_thread(google_workspace.read_jarvis_memories_archive)
        except GoogleWorkspaceError as erro:
            return f"Não consegui abrir a memória: {erro}"
        if not conteudo.strip():
            return "A memória ainda está vazia."
        termo = (assunto or "").strip().lower()
        if termo:
            blocos = [b for b in conteudo.split("\n\n") if termo in b.lower()]
            if not blocos:
                return f"Não encontrei nada sobre '{assunto}' na memória."
            conteudo = "\n\n".join(blocos)
        return conteudo[-LIMITE_TEXTO:]

    @function_tool
    async def guardar_na_memoria(self, lembranca: str) -> str:
        """Guarda uma lembrança na memória compartilhada com o JARVIS do PC.

        Args:
            lembranca: o que deve ser lembrado, em uma ou duas frases.
        """
        try:
            await asyncio.to_thread(google_workspace.archive_jarvis_memory, lembranca)
        except GoogleWorkspaceError as erro:
            return f"Não consegui guardar: {erro}"
        return "Guardado na memória."
