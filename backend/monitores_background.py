"""Monitores e publicadores em segundo plano, extraídos de agent.py."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import TYPE_CHECKING

import httpx
import psutil
from livekit import rtc
from livekit.agents import (
    AgentSession,
    ToolCallEnded,
    ToolCallStarted,
    ToolExecutionUpdatedEvent,
)

import jarvis_power_tools as power_tools
from google_workspace import google_workspace
from jarvis_automacoes import gerenciador_automacoes
from memoria_sistema import CacheLimitado
from tools_modulos.whatsapp_pro_tools import (
    carregar_config_alertas_vip,
    transcrever_ou_analisar_bytes_midia_sync,
)

if TYPE_CHECKING:
    from agent import Assistant

logger_memoria = logging.getLogger("jarvis.memoria")


async def _destravar_thinking_watchdog(session: AgentSession, timeout: float = 6.0):
    """Garante que o agente nunca fique travado no estado 'thinking' após executar uma ferramenta."""
    try:
        await asyncio.sleep(timeout)
        if session.agent_state == "thinking":
            logger_memoria.warning("evento=watchdog_thinking status=destravando_agente_para_listening")
            session._update_agent_state("listening")
    except Exception as erro:
        logger_memoria.warning("evento=watchdog_thinking status=erro motivo=%s", erro)


async def _publish_tool_activity(
    room: rtc.Room,
    events: asyncio.Queue[ToolExecutionUpdatedEvent | None],
    session: AgentSession | None = None,
):
    watchdog_pendente: asyncio.Task | None = None
    while True:
        event = await events.get()
        if event is None:
            if watchdog_pendente and not watchdog_pendente.done():
                watchdog_pendente.cancel()
            return

        update = event.update
        if isinstance(update, ToolCallStarted):
            payload = {
                "type": "jarvis_activity",
                "event": "started",
                "id": update.function_call.call_id,
                "tool": update.function_call.name,
            }
        elif isinstance(update, ToolCallEnded):
            payload = {
                "type": "jarvis_activity",
                "event": "ended",
                "id": update.call_id,
                "status": update.status,
            }
            if session is not None:
                # Mantém apenas UM watchdog ativo (antes acumulavam vários por ferramenta).
                if watchdog_pendente and not watchdog_pendente.done():
                    watchdog_pendente.cancel()
                watchdog_pendente = asyncio.create_task(_destravar_thinking_watchdog(session))
        else:
            continue

        try:
            await room.local_participant.publish_data(
                json.dumps(payload, ensure_ascii=False),
                topic="jarvis.activity",
            )
        except Exception as error:
            logger_memoria.error(
                "evento=painel_atividade status=erro tipo=%s",
                type(error).__name__,
            )


async def _publish_system_metrics(room: rtc.Room):
    previous_sample: tuple[float, int, int] | None = None

    while True:
        await asyncio.sleep(2)
        try:
            sampled_at = time.monotonic()
            cpu_percent = psutil.cpu_percent(interval=None)
            memory = psutil.virtual_memory()
            network = psutil.net_io_counters()
            if network is None:
                logger_memoria.error("evento=metricas_sistema status=erro motivo=rede_indisponivel")
                return
        except psutil.Error as error:
            logger_memoria.error(
                "evento=metricas_sistema status=erro tipo=%s",
                type(error).__name__,
            )
            return

        sent_bytes_per_second = None
        received_bytes_per_second = None
        if previous_sample is not None:
            previous_time, previous_sent, previous_received = previous_sample
            elapsed = max(sampled_at - previous_time, 0.001)
            sent_bytes_per_second = max(0, network.bytes_sent - previous_sent) / elapsed
            received_bytes_per_second = max(0, network.bytes_recv - previous_received) / elapsed

        payload = {
            "type": "jarvis_system",
            "cpu_percent": cpu_percent,
            "memory_percent": memory.percent,
            "memory_used_bytes": memory.used,
            "memory_total_bytes": memory.total,
            "sent_bytes_per_second": sent_bytes_per_second,
            "received_bytes_per_second": received_bytes_per_second,
        }
        try:
            await room.local_participant.publish_data(
                json.dumps(payload),
                topic="jarvis.system",
            )
        except Exception as error:
            logger_memoria.error(
                "evento=metricas_sistema status=erro_publicacao tipo=%s",
                type(error).__name__,
            )
            # Só encerra se a sala caiu de vez; falha pontual não pode matar as métricas.
            try:
                if room.connection_state != rtc.ConnectionState.CONN_CONNECTED:
                    return
            except Exception:
                return
            previous_sample = None
            await asyncio.sleep(3)
            continue

        previous_sample = (sampled_at, network.bytes_sent, network.bytes_recv)


async def _monitorar_whatsapp_vip(session: AgentSession, assistant: Assistant):
    """Monitora mensagens/áudios VIP recebidos no WhatsApp e avisa por voz quando bater com alertas_whatsapp_vip.json."""
    vistos_ids = CacheLimitado(1500)
    ultimo_ts: int = int(time.time())
    while True:
        await asyncio.sleep(8)
        try:
            cfg = await asyncio.to_thread(carregar_config_alertas_vip)
            if not cfg.get("ativo", True) or not cfg.get("regras"):
                continue

            regras = [r for r in (cfg.get("regras") or []) if isinstance(r, dict)]
            for inst in ("pessoal", "clinica"):
                st = await asyncio.to_thread(power_tools._wa_bridge_status, inst)
                if not st or not st.get("connected"):
                    continue
                url_base, _, _ = power_tools.obter_url_whatsapp_bridge(inst)
                try:
                    resp = await asyncio.to_thread(
                        httpx.get,
                        f"{url_base}/incoming-events",
                        params={"since": max(0, ultimo_ts - 2)},
                        timeout=4.0,
                    )
                    eventos = (resp.json() or {}).get("events") or []
                except Exception:
                    continue

                for ev in eventos:
                    ev_id = str(ev.get("id") or "")
                    if not ev_id or ev_id in vistos_ids:
                        continue
                    vistos_ids.add(ev_id)
                    ev_ts = int(ev.get("timestamp") or 0)
                    if ev_ts > ultimo_ts:
                        ultimo_ts = ev_ts

                    remetente = str(ev.get("chatName") or ev.get("senderName") or "").strip()
                    texto_ev = str(ev.get("text") or "").strip()
                    media_type = str(ev.get("mediaType") or "").strip().lower()
                    haystack = f"{remetente} {ev.get('senderName', '')} {texto_ev}".lower()

                    regra_batida = None
                    for regra in regras:
                        c_vip = str(regra.get("contato") or "").strip().lower()
                        kws = [str(k).strip().lower() for k in (regra.get("palavras_chave") or []) if str(k).strip()]
                        ok_contato = (not c_vip) or c_vip in {"*", "todos", "todas"} or (c_vip in haystack)
                        ok_kw = (not kws) or any(k in haystack for k in kws)
                        if ok_contato and ok_kw:
                            regra_batida = regra
                            break

                    if not regra_batida:
                        continue

                    detalhe = texto_ev
                    if (
                        media_type in {"audio", "image", "document"}
                        and ev.get("hasMedia")
                        and regra_batida.get("auto_transcrever_audio", True)
                    ):
                        try:
                            m_resp = await asyncio.to_thread(
                                httpx.get,
                                f"{url_base}/media",
                                params={"id": ev_id},
                                timeout=15.0,
                            )
                            if m_resp.status_code == 200 and m_resp.content:
                                ctype = m_resp.headers.get("content-type") or ""
                                transcr = await asyncio.to_thread(
                                    transcrever_ou_analisar_bytes_midia_sync,
                                    m_resp.content,
                                    ctype,
                                    media_type,
                                    "",
                                )
                                if transcr:
                                    detalhe = f"[{media_type}] {transcr[:280]}"
                                    await asyncio.to_thread(
                                        httpx.post,
                                        f"{url_base}/message-transcript",
                                        json={"id": ev_id, "transcript": transcr},
                                        timeout=5.0,
                                    )
                        except Exception:
                            pass

                    assistant._memoria_curta.registrar("JARVIS", f"[WhatsApp VIP {inst}] {remetente}: {detalhe}")
                    try:
                        await session.generate_reply(
                            instructions=(
                                f"[ALERTA WHATSAPP VIP ({inst})]: Chegou nova mensagem de '{remetente}': \"{detalhe}\". "
                                "Avise o usuário imediatamente por voz em Português do Brasil em 1 frase curta e natural."
                            ),
                            tool_choice="none",
                        )
                    except Exception:
                        pass
        except asyncio.CancelledError:
            return
        except Exception as erro_vip:
            logger_memoria.debug("evento=monitor_whatsapp_vip status=erro motivo=%s", erro_vip)


async def _monitorar_chegada_emails(session: AgentSession, assistant: Assistant):
    """Monitora em segundo plano a chegada de novos e-mails no Gmail e avisa o usuário por voz quando bater com os alertas configurados."""
    inicializado = False
    while True:
        await asyncio.sleep(15)
        if not assistant._alertas_email:
            continue
        if not inicializado:
            inicializado = True
            try:
                iniciais = await asyncio.to_thread(
                    google_workspace.list_gmail_messages,
                    "in:inbox is:unread newer_than:2d",
                    25,
                )
                for m in iniciais:
                    mid = m.get("id")
                    if mid:
                        assistant._ids_emails_ja_vistos.add(mid)
            except Exception:
                pass
            continue
        try:
            atuais = await asyncio.to_thread(
                google_workspace.list_gmail_messages,
                "in:inbox is:unread newer_than:1d",
                10,
            )
        except Exception:
            continue

        novos_alertar: list[tuple[dict, dict]] = []
        for msg in atuais:
            mid = msg.get("id")
            if not mid or mid in assistant._ids_emails_ja_vistos:
                continue
            assistant._ids_emails_ja_vistos.add(mid)

            if not assistant._alertas_email:
                continue

            texto_msg = f"{msg.get('de', '')} {msg.get('assunto', '')} {msg.get('resumo', '')}".lower()
            for regra in assistant._alertas_email:
                filtro = str(regra.get("filtro") or "").strip().lower()
                if not filtro:
                    continue
                bateu = filtro in {"todos", "todas", "qualquer", "tudo", "*"} or filtro in texto_msg
                if bateu:
                    novos_alertar.append((msg, regra))
                    break

        for msg, regra in novos_alertar:
            de_str = msg.get("de") or "Remetente desconhecido"
            assunto_str = msg.get("assunto") or "(Sem assunto)"
            resumo_str = (msg.get("resumo") or "")[:140]
            marc_auto = str(regra.get("marcador_automatico") or "").strip()
            info_extra = ""

            if marc_auto:
                try:
                    await asyncio.to_thread(
                        google_workspace.batch_organize_into_label,
                        [msg["id"]],
                        "",
                        marc_auto,
                        False,
                        "mover_para_marcador",
                        1,
                    )
                    info_extra = f" Você também já aplicou automaticamente o marcador '{marc_auto}' nele."
                except Exception:
                    pass

            if regra.get("abrir_no_gmail"):
                await assistant._navegar_no_gmail_navegador(f"#inbox/{msg['id']}")

            try:
                await session.generate_reply(
                    instructions=(
                        f"AVISO DE CHEGADA DE E-MAIL EM TEMPO REAL: Acabou de chegar um novo e-mail que o usuário pediu para monitorar! "
                        f"Remetente: {de_str} | Assunto: '{assunto_str}' | Trecho: '{resumo_str}'.{info_extra} "
                        "Fale OBRIGATORIAMENTE em Português do Brasil de forma natural e pergunte se ele quer ler, responder ou mover para algum marcador no Gmail."
                    )
                )
            except Exception as erro:
                logger_memoria.warning("evento=alerta_email_voz status=erro motivo=%s", erro)


async def _monitorar_automacoes_agendadas(session: AgentSession, assistant: Assistant):
    """Executa em segundo plano as automações agendadas criadas pelo usuário e avisa por voz quando arquivar novos arquivos."""
    await asyncio.sleep(8)
    ultimo_sync_drive = 0.0
    while True:
        # Sincroniza automações + dados locais (especialistas, lembretes, atalhos, clínica) com o Google Drive PESSOAL
        try:
            import sync_automacoes_drive
            import sync_dados_jarvis_drive

            agora_mono = time.monotonic()
            if (agora_mono - ultimo_sync_drive) >= 300.0 or sync_automacoes_drive.houve_alteracao_local():
                ultimo_sync_drive = agora_mono
                res_sync = await asyncio.to_thread(sync_automacoes_drive.sincronizar_automacoes)
                if res_sync.get("synced"):
                    await assistant._publicar_automacoes_sync(abrir_painel=False)
                await asyncio.to_thread(sync_dados_jarvis_drive.sincronizar_dados_jarvis)
        except Exception as erro_sync:
            logger_memoria.warning("evento=sync_automacoes_drive status=erro motivo=%s", erro_sync)

        try:
            resultados = await asyncio.to_thread(
                gerenciador_automacoes.verificar_e_executar_pendentes
            )
            if resultados:
                await assistant._publicar_automacoes_sync(abrir_painel=False)
            resumos_salvos: list[str] = []
            for res in resultados:
                arquivos = res.get("arquivos_salvos") or []
                if arquivos:
                    pasta_dest = res.get("pasta_destino") or "Google Drive"
                    nomes_arq = ", ".join(arquivos)
                    resumos_salvos.append(
                        f"- Rotina '{res.get('tarefa')}': salvou {len(arquivos)} arquivo(s) novo(s) ({nomes_arq}) em '{pasta_dest}'"
                    )
            if resumos_salvos:
                bloco_fatos = "\n".join(resumos_salvos)
                try:
                    await session.generate_reply(
                        instructions=(
                            "AVISO FACTUAL DE AUTOMAÇÃO CONCLUÍDA (comunique em UMA única fala curta e clara em pt-BR):\n"
                            f"{bloco_fatos}\n"
                            "REGRA OBRIGATÓRIA: Informe exatamente quais rotinas salvaram arquivos novos e em qual pasta do Drive. "
                            "Nunca invente informações e, se o usuário questionar depois, mantenha-se 100% fiel a este registro real "
                            "(ou consulte `listar_automacoes_agendadas` antes de responder)."
                        ),
                        tool_choice="none",
                    )
                except Exception as erro_voz:
                    logger_memoria.warning("evento=alerta_automacao_voz status=erro motivo=%s", erro_voz)
        except Exception as erro:
            logger_memoria.warning("evento=monitorar_automacoes status=erro motivo=%s", erro)

        await asyncio.sleep(20)
