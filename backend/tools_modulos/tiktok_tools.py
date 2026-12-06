"""Ferramentas de TikTok Live Co-Host extraídas de agent.py para modularização."""

from __future__ import annotations

import asyncio
import logging

from livekit.agents import function_tool

import usuario_perfil

logger_memoria = logging.getLogger("jarvis.memoria")


class _LazyTikTokManager:
    """Importa jarvis_tiktok_live sob demanda (evita atraso de ~10s no boot do JARVIS)."""

    _real = None

    def _load(self):
        if self._real is None:
            from jarvis_tiktok_live import tiktok_manager as _tm

            self._real = _tm
        return self._real

    def __getattr__(self, name):
        return getattr(self._load(), name)


_tiktok_manager = _LazyTikTokManager()


class TikTokToolsMixin:
    """Mixin com ferramentas de monitoramento e co-host do TikTok Live."""

    @function_tool(
        description=(
            "Conecta o Jarvis a uma transmissão ao vivo no TikTok pelo @usuario do streamer. "
            "Se o usuário pedir 'conecta na minha live', utiliza o usuário padrão definido no perfil local do usuário. "
            "Permite ao Jarvis acompanhar o chat em tempo real, filtrar dúvidas, acompanhar "
            "likes e presentes para atuar como co-host da transmissão."
        )
    )
    async def conectar_tiktok_live(self, usuario: str = "") -> str:
        """Conecta o Jarvis a uma transmissão ao vivo no TikTok."""
        bruto = (usuario or "").strip().lstrip("@")
        if not bruto or bruto.lower() in ("meu", "minha", "minha live", "padrao", "padrão", "live"):
            bruto = usuario_perfil.obter_tiktok_handle_padrao()
        if not bruto:
            return (
                "Informe o @usuario do TikTok ou configure 'tiktok_handle_padrao' no seu arquivo "
                "backend/usuario_perfil.json."
            )
        logger_memoria.info("evento=tiktok_live_conectar usuario=%s", bruto)
        res = await asyncio.to_thread(_tiktok_manager.conectar, bruto)
        if res.get("sucesso"):
            return f"Conectado com sucesso à Live do TikTok de @{res.get('usuario')}. Jarvis já está escutando o chat e pronto para interagir."
        return f"Não foi possível conectar à Live do TikTok: {res.get('erro', 'motivo desconhecido')}."

    @function_tool(
        description="Desconecta o Jarvis da transmissão ao vivo atual do TikTok."
    )
    async def desconectar_tiktok_live(self) -> str:
        """Desconecta da live do TikTok."""
        logger_memoria.info("evento=tiktok_live_desconectar")
        res = await asyncio.to_thread(_tiktok_manager.desconectar)
        return res.get("mensagem", "Desconectado do TikTok Live.")

    @function_tool(
        description=(
            "Lê as perguntas ou comentários mais recentes dos espectadores na Live do TikTok conectada. "
            "Use sempre que o usuário perguntar o que o chat está falando, pedir para ler perguntas da live "
            "ou pedir ajuda para responder o público."
        )
    )
    async def obter_chat_tiktok_live(self, apenas_perguntas: bool = True, limite: int = 5) -> str:
        """Obtém as perguntas ou comentários mais recentes dos espectadores."""
        logger_memoria.info("evento=tiktok_obter_chat apenas_perguntas=%s limite=%s", apenas_perguntas, limite)
        res = await asyncio.to_thread(_tiktok_manager.obter_perguntas_e_comentarios, limite, apenas_perguntas, True)
        if not res.get("conectado"):
            return res.get("aviso", "Jarvis não está conectado a nenhuma live do TikTok no momento.")

        mensagens = res.get("mensagens", [])
        if not mensagens:
            return "Nenhuma nova pergunta ou mensagem foi enviada no chat da live recentemente."

        tipo = "perguntas" if apenas_perguntas else "comentários"
        linhas = [f"Últimas {tipo} dos espectadores no TikTok (@{res.get('usuario_live')}):"]
        for m in mensagens:
            tempo = f"({m.get('tempo_atras_segundos', 0)}s atrás)"
            linhas.append(f"- @{m.get('usuario')}: '{m.get('texto')}' {tempo}")

        linhas.append("\nResponda diretamente com simpatia citando o nome do espectador e trazendo a resposta para a live.")
        return "\n".join(linhas)

    @function_tool(
        description=(
            "Consulta as métricas em tempo real da Live do TikTok atual: tempo ativo, total de comentários, "
            "curtidas acumuladas, presentes recebidos e perguntas pendentes."
        )
    )
    async def obter_status_tiktok_live(self) -> str:
        """Consulta as estatísticas atuais da live no TikTok."""
        logger_memoria.info("evento=tiktok_status_live")
        res = await asyncio.to_thread(_tiktok_manager.obter_status_live)
        if not res.get("conectado"):
            return "Jarvis não está conectado a nenhuma live do TikTok no momento."

        tempo_min = res.get("tempo_ativo_segundos", 0) // 60
        presentes = res.get("ultimos_presentes", [])
        presentes_str = "; ".join(presentes) if presentes else "Nenhum presente recente"

        return (
            f"Métricas da Live de @{res.get('usuario_live')}:\n"
            f"- Tempo de monitoramento: {tempo_min} minuto(s)\n"
            f"- Total de comentários: {res.get('total_comentarios')}\n"
            f"- Total de curtidas: {res.get('total_likes')}\n"
            f"- Presentes recebidos: {res.get('total_presentes')} ({presentes_str})\n"
            f"- Perguntas pendentes: {res.get('perguntas_pendentes')}"
        )
