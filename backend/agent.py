import sys
import os
import socket

# Garante que conexões locais (LiveKit 127.0.0.1:7880 / WhatsApp bridge / localhost) nunca passem por proxy
_no_proxy_atual = os.environ.get("NO_PROXY") or os.environ.get("no_proxy") or ""
_no_proxy_itens = [x.strip() for x in _no_proxy_atual.split(",") if x.strip()]
for _host_local in ("127.0.0.1", "localhost", "::1"):
    if _host_local not in _no_proxy_itens:
        _no_proxy_itens.append(_host_local)
os.environ["NO_PROXY"] = ",".join(_no_proxy_itens)
os.environ["no_proxy"] = os.environ["NO_PROXY"]

# Prioriza IPv4 (AF_INET) sobre IPv6 (AF_INET6) mantendo IPv6 como fallback:
# evita TimeoutError ("timed out during opening handshake") no WebSocket do Gemini Live
# em redes Windows onde o DNS retorna registros AAAA antes de IPv4 mas o roteamento IPv6 falha.
if not getattr(socket, "_jarvis_ipv4_first_patched", False):
    _orig_socket_getaddrinfo = socket.getaddrinfo

    def _jarvis_ipv4_first_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
        res = _orig_socket_getaddrinfo(host, port, family, type, proto, flags)
        if family in (0, socket.AF_UNSPEC):
            res = sorted(res, key=lambda item: 0 if item[0] == socket.AF_INET else 1)
        return res

    socket.getaddrinfo = _jarvis_ipv4_first_getaddrinfo
    socket._jarvis_ipv4_first_patched = True

_backend_dir = os.path.dirname(os.path.abspath(__file__))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

# Carrega o .env ANTES dos imports locais, que podem ler variáveis de ambiente na importação
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(_backend_dir), ".env"), override=True)

import shutil
import asyncio
import atexit
from collections import OrderedDict
import threading
import weakref
import subprocess
import uuid
import json
import logging
import math
import mimetypes
import re
import html
import tempfile
import time
from datetime import datetime, timezone
import unicodedata
from logging.handlers import RotatingFileHandler
from zoneinfo import ZoneInfo
import ctypes
from ctypes import wintypes
import zipfile
from PIL import Image
try:
    import pypdf
except ImportError:
    pypdf = None

import chromadb
import httpx
import psutil
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
from urllib.parse import quote as url_quote

from livekit import agents, rtc
from livekit.agents import (
    AgentSession,
    Agent,
    ToolCallEnded,
    ToolCallStarted,
    ToolExecutionUpdatedEvent,
    function_tool,
)
from livekit.agents import utils as agent_utils
from livekit.agents.voice import room_io
from livekit.agents._exceptions import APIConnectionError
from livekit.plugins import (
    noise_cancellation,
    google,
)
import livekit.plugins.google.realtime.realtime_api as lk_google_realtime

# --- AUTO-RECUPERAÇÃO CONTRA EXPIRAÇÃO DE SESSÃO GEMINI LIVE (1008 Session Not Found) ---
_orig_realtime_main_task = lk_google_realtime.RealtimeSession._main_task

@agent_utils.log_exceptions(logger=lk_google_realtime.logger)
async def _robust_gemini_main_task(self) -> None:
    max_retries = self._opts.conn_options.max_retry

    while not self._msg_ch.closed:
        await self._close_active_session()
        self._session_should_close.clear()
        config = self._build_connect_config()
        session = None
        try:
            lk_google_realtime.logger.debug("connecting to Gemini Realtime API...")
            t0 = time.perf_counter()
            async with self._client.aio.live.connect(
                model=self._opts.model, config=config
            ) as session:
                self._report_connection_acquired(time.perf_counter() - t0)
                async with self._session_lock:
                    self._active_session = session

                    turns_dict, _ = self._chat_ctx.copy(
                        exclude_function_call=True,
                        exclude_handoff=True,
                        exclude_instructions=True,
                        exclude_empty_message=True,
                        exclude_config_update=True,
                    ).to_provider_format(format="google", inject_dummy_user_message=False)
                    turns = [lk_google_realtime.types.Content.model_validate(turn) for turn in turns_dict]
                    # Mantém apenas os últimos 8 turnos na reconexão para evitar estourar quota (1011 Resource Exhausted)
                    if len(turns) > 8:
                        turns = turns[-8:]
                    if turns:
                        await session.send_client_content(
                            turns=turns,
                            turn_complete=False,
                        )

                send_task = asyncio.create_task(
                    self._send_task(session), name="gemini-realtime-send"
                )
                recv_task = asyncio.create_task(
                    self._recv_task(session), name="gemini-realtime-recv"
                )
                restart_wait_task = asyncio.create_task(
                    self._session_should_close.wait(), name="gemini-restart-wait"
                )

                done, pending = await asyncio.wait(
                    [send_task, recv_task, restart_wait_task],
                    return_when=asyncio.FIRST_COMPLETED,
                )

                for task in done:
                    if task is not restart_wait_task and task.exception():
                        lk_google_realtime.logger.error(f"error in task {task.get_name()}: {task.exception()}")
                        raise task.exception() or Exception(f"{task.get_name()} failed")

                if restart_wait_task not in done and self._msg_ch.closed:
                    break

                for task in pending:
                    await agent_utils.aio.cancel_and_wait(task)

                if self._session_error is not None:
                    err = self._session_error
                    self._session_error = None
                    raise err

        except asyncio.CancelledError:
            break
        except Exception as e:
            hint = lk_google_realtime._get_1008_error_hint(str(e))
            lk_google_realtime.logger.warning(f"Gemini Realtime API event/error: {e}")

            # Se o handle de resumption expirou ou houve colisão de sessão (1008) ou esgotamento de recurso (1011):
            # limpa o handle antigo e reconecta instantaneamente criando uma sessão limpa!
            str_err = str(e).lower()
            if (
                "1008" in str_err
                or "1011" in str_err
                or "quota" in str_err
                or "resource has been exhausted" in str_err
                or "entity already exists" in str_err
                or "session not found" in str_err
                or "expired" in str_err
            ):
                lk_google_realtime.logger.info(
                    f"Conflito, expiração ou cota Gemini Live detectado ({e}). "
                    "Resetando handle de retomada para abrir sessão limpa imediatamente..."
                )
                self._session_resumption_handle = None
                self._num_retries = 0
                self._emit_error(e, recoverable=True)
                await asyncio.sleep(0.5)
                continue

            if not self._msg_ch.closed:
                if getattr(e, "code", None) == 1007 or "1007" in str(e):
                    lk_google_realtime.logger.error(
                        "Gemini Live closed the session: context exhausted (1007).",
                        exc_info=e,
                    )
                    self._emit_error(e, recoverable=False)
                    raise APIConnectionError(
                        message="Gemini Live session context exhausted (1007)"
                    ) from e

                if self._num_retries >= max_retries:
                    self._emit_error(e, recoverable=False)
                    error_msg = f"Failed to connect to Gemini Live after {max_retries} attempts"
                    if hint:
                        error_msg += hint
                    raise APIConnectionError(message=error_msg) from e

                self._emit_error(e, recoverable=True)
                retry_interval = self._opts.conn_options._interval_for_retry(self._num_retries)
                lk_google_realtime.logger.warning(
                    f"Gemini Realtime API connection failed, retrying in {retry_interval}s",
                    exc_info=e,
                    extra={"attempt": self._num_retries, "max_retries": max_retries},
                )
                await asyncio.sleep(retry_interval)
                self._num_retries += 1
        finally:
            await self._close_active_session()

lk_google_realtime.RealtimeSession._main_task = _robust_gemini_main_task
# --- FIM DO PATCH DE AUTO-RECUPERAÇÃO GEMINI ---

from google_workspace import GoogleWorkspaceError, google_workspace
from quick_notes_drive import (
    delete_quick_note as delete_quick_note_from_drive,
    get_quick_note as get_quick_note_from_drive,
    list_quick_notes as list_quick_notes_from_drive,
    update_quick_note as update_quick_note_in_drive,
)
from jarvis_automacoes import gerenciador_automacoes
from jarvis_browser import JarvisBrowserError, jarvis_chrome
import jarvis_web_agent
import jarvis_hub_router
import jarvis_agents_team
import jarvis_power_tools as power_tools
from modelos_config import (
    MODELO_EMBEDDING,
    MODELO_LIVE_CLASSICO,
    MODELO_LIVE_PADRAO,
    MODELO_PESQUISA,
    MODELO_PESQUISA_FALLBACK,
    MODELO_TELEFONE_TELEGRAM,
    MODELOS_MULTIMODAL,
    MODELOS_TEXTO_RAPIDO,
    MODELOS_VISAO,
)
import usuario_perfil
from tools_modulos import (
    ClinicaOdontoToolsMixin,
    DevAntigravityToolsMixin,
    FavoritosRotinasToolsMixin,
    GoogleWorkspaceToolsMixin,
    TikTokToolsMixin,
    TraderProfitToolsMixin,
    WebCofreToolsMixin,
    WhatsAppProToolsMixin,
    PesquisaAulaToolsMixin,
    CadernosWorkspaceToolsMixin,
    GmailToolsMixin,
    VisaoMouseTecladoToolsMixin,
    AppsArquivosToolsMixin,
    HudNavegacaoToolsMixin,
    JanelasToolsMixin,
)
from tools_modulos.apps_arquivos_tools import (
    _PADRAO_COMANDO_DESTRUTIVO,
    _comando_eh_destrutivo,
    _enviar_para_lixeira_windows,
)
from tools_modulos.whatsapp_pro_tools import (
    carregar_config_alertas_vip,
    transcrever_ou_analisar_bytes_midia_sync,
)
from prompts import (
    AGENT_INSTRUCTION,
    PERFIS_VOZ_JARVIS,
    SESSION_INSTRUCTION,
    normalizar_estilo_voz,
    obter_agent_instruction,
    obter_session_instruction,
)

_CAMINHO_CONFIG_VOZ = os.path.join(_backend_dir, "jarvis_voz_config.json")

_MAPA_VOZES_GEMINI: dict[str, str] = {
    v.lower(): v
    for v in (
        "Achird", "Algenib", "Algieba", "Alnilam", "Charon", "Enceladus",
        "Fenrir", "Iapetus", "Orus", "Puck", "Rasalgethi", "Sadachbia",
        "Sadaltager", "Schedar", "Umbriel", "Zubenelgenubi",
        "Achernar", "Aoede", "Autonoe", "Callirrhoe", "Despina", "Erinome",
        "Gacrux", "Kore", "Laomedeia", "Leda", "Pulcherrima", "Sulafat",
        "Vindemiatrix", "Zephyr",
    )
}


def _normalizar_nome_voz(voz: str | None, estilo: str = "descolado") -> str:
    candidato = (voz or "").strip().lower()
    if candidato in _MAPA_VOZES_GEMINI:
        return _MAPA_VOZES_GEMINI[candidato]
    return "Charon" if estilo == "executivo" else "Puck"


def _normalizar_modelo_voz(modelo: str | None, estilo_raw: str | None = None) -> str:
    m = (modelo or "").strip()
    if m == MODELO_LIVE_CLASSICO:
        return m
    if (estilo_raw or "").strip().lower() == "classico":
        return MODELO_LIVE_CLASSICO
    return MODELO_LIVE_PADRAO


def _carregar_config_voz() -> dict[str, str]:
    try:
        if os.path.exists(_CAMINHO_CONFIG_VOZ):
            with open(_CAMINHO_CONFIG_VOZ, "r", encoding="utf-8") as fp:
                dados = json.load(fp)
            estilo_raw = str(dados.get("style") or "descolado")
            estilo = "executivo" if normalizar_estilo_voz(estilo_raw) == "executivo" else "descolado"
            modelo = _normalizar_modelo_voz(dados.get("model"), estilo_raw)
            voz_padrao = "Charon" if (estilo == "executivo" or estilo_raw == "classico") else "Puck"
            voz = _normalizar_nome_voz(dados.get("voice") or voz_padrao, estilo)
            return {"voice": voz, "style": estilo, "model": modelo}
    except Exception:
        pass
    return {"voice": "Puck", "style": "descolado", "model": MODELO_LIVE_PADRAO}


def _salvar_config_voz(
    voice: str | None = None,
    style: str | None = None,
    model: str | None = None,
) -> dict[str, str]:
    atual = _carregar_config_voz()
    estilo_final = (
        ("executivo" if normalizar_estilo_voz(style) == "executivo" else "descolado")
        if style is not None
        else atual["style"]
    )
    modelo_final = _normalizar_modelo_voz(model, style) if model is not None else atual["model"]
    voz_final = _normalizar_nome_voz(voice, estilo_final) if voice is not None else atual["voice"]
    novo = {"voice": voz_final, "style": estilo_final, "model": modelo_final}
    try:
        with open(_CAMINHO_CONFIG_VOZ, "w", encoding="utf-8") as fp:
            json.dump(
                {
                    **novo,
                    "updated_at": datetime.now(ZoneInfo("America/Sao_Paulo")).isoformat(),
                },
                fp,
                ensure_ascii=False,
                indent=2,
            )
    except Exception as erro:
        logging.getLogger("jarvis.memoria").warning(
            "evento=salvar_config_voz status=erro motivo=%s", erro
        )
    return novo

# Silencia logs barulhentos de APIs do Google e clientes HTTP para manter o terminal limpo
for _noisy in [
    "googleapiclient.discovery",
    "googleapiclient",
    "google.auth.transport.requests",
    "urllib3",
]:
    logging.getLogger(_noisy).setLevel(logging.WARNING)

logger_memoria = logging.getLogger("jarvis.memoria")
logger_memoria.setLevel(logging.INFO)
logger_memoria.propagate = False
if not logger_memoria.handlers:
    handler_memoria = RotatingFileHandler(
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "memoria_jarvis.log"),
        maxBytes=1_000_000,
        backupCount=3,
        encoding="utf-8",
    )
    handler_memoria.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    logger_memoria.addHandler(handler_memoria)

# Diagnóstico persistente: grava avisos/erros do LiveKit e do Gemini Live em arquivo
# (o agente roda oculto e antes esses erros se perdiam, impossibilitando descobrir paradas).
_logger_livekit_diag = logging.getLogger("livekit")
if not any(getattr(h, "_jarvis_diag", False) for h in _logger_livekit_diag.handlers):
    try:
        _handler_diag = logging.FileHandler(
            os.path.join(os.path.dirname(os.path.abspath(__file__)), "jarvis_agente_diagnostico.log"),
            encoding="utf-8",
        )
        _handler_diag.setLevel(logging.WARNING)
        _handler_diag.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s [%(name)s] %(message)s")
        )
        _handler_diag._jarvis_diag = True  # type: ignore[attr-defined]
        _logger_livekit_diag.addHandler(_handler_diag)
    except OSError:
        pass

# --- INÍCIO CONFIGURAÇÃO DA MEMÓRIA DE LONGO PRAZO ---
CHAVE_API = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
_genai_client_compartilhado: genai.Client | None = None
_genai_client_lock = threading.Lock()


def _obter_cliente_genai() -> genai.Client:
    """Cliente Gemini único das ferramentas, criado no primeiro uso e reaproveitado entre threads."""
    global _genai_client_compartilhado
    with _genai_client_lock:
        if _genai_client_compartilhado is None:
            _genai_client_compartilhado = genai.Client(api_key=CHAVE_API)
        return _genai_client_compartilhado


_lock_memorias_txt = threading.Lock()


class MemoriaGemini:
    def __init__(self, chave):
        self.cliente = genai.Client(api_key=chave)
        
    def name(self):
        return "MemoriaGemini"
        
    def __call__(self, input):
        # Modelo de embeddings atualizado
        resposta = self.cliente.models.embed_content(
            model=MODELO_EMBEDDING,
            contents=input,
        )
        if not resposta.embeddings or any(embedding.values is None for embedding in resposta.embeddings):
            raise ValueError("A API do Gemini não retornou embeddings válidos.")
        resposta = {"embedding": [embedding.values for embedding in resposta.embeddings]}
        
        # Tratamento de segurança para garantir que o formato devolvido seja Lista de Listas
        if isinstance(resposta, dict) and 'embedding' in resposta:
            emb = resposta['embedding']
            if emb and isinstance(emb[0], (float, int)):
                return [emb]
            return emb
        elif isinstance(resposta, list):
            return [e.get('embedding', []) for e in resposta]
            
        return resposta.get('embedding', [])

    # Correção: O ChromaDB exige que o parâmetro se chame 'input' na hora de BUSCAR
    def embed_query(self, input):
        return self.__call__(input)
        
    def embed_documents(self, input):
        return self.__call__(input)

cliente_chroma = chromadb.PersistentClient(path="./memoria_jarvis")

colecao_memoria = cliente_chroma.get_or_create_collection(
    name="memorias_longo_prazo",
    embedding_function=MemoriaGemini(CHAVE_API)
)
DISTANCIA_MAXIMA_MEMORIA = 0.85
# --- FIM CONFIGURAÇÃO DA MEMÓRIA ---


def _update_session_location(
    data_packet: rtc.DataPacket, location_state: dict[str, float | str]
):
    if data_packet.topic != "jarvis.location":
        return

    try:
        payload = json.loads(data_packet.data)
        latitude = payload.get("latitude")
        longitude = payload.get("longitude")
    except (UnicodeDecodeError, json.JSONDecodeError, AttributeError):
        logger_memoria.warning("evento=localizacao status=erro motivo=payload_invalido")
        return

    if payload.get("type") != "jarvis_location":
        return
    if (
        isinstance(latitude, bool)
        or not isinstance(latitude, (int, float))
        or not -90 <= latitude <= 90
        or isinstance(longitude, bool)
        or not isinstance(longitude, (int, float))
        or not -180 <= longitude <= 180
    ):
        logger_memoria.warning("evento=localizacao status=erro motivo=coordenadas_invalidas")
        return

    location_state["latitude"] = latitude
    location_state["longitude"] = longitude

    for field in ("country", "state", "city"):
        value = payload.get(field)
        if isinstance(value, str):
            value = " ".join(value.split())
            if value and len(value) <= 120:
                location_state[field] = value
                continue
        location_state.pop(field, None)

    logger_memoria.info("evento=localizacao status=disponivel_na_sessao")


class MemoriaCurtoPrazo:
    """Buffer persistente de contexto e curto prazo (falas, ações, chat e análises de anexos)."""

    _ATRASO_GRAVACAO_S = 1.5
    # Compartilhado entre instâncias: todas podem escrever no mesmo arquivo .tmp
    _lock_escrita = threading.Lock()
    _instancias: "weakref.WeakSet[MemoriaCurtoPrazo]" = weakref.WeakSet()

    def __init__(
        self,
        capacidade: int = 60,
        arquivo_estado: str | None = None,
        arquivo_chat: str | None = None,
    ):
        from collections import deque

        base_dir = os.path.dirname(os.path.abspath(__file__))
        self._capacidade = max(10, int(capacidade or 60))
        self._arquivo_estado = arquivo_estado or os.path.join(base_dir, "memoria_curto_prazo.json")
        self._arquivo_chat = arquivo_chat or os.path.join(base_dir, "historico_chat_jarvis.json")
        self._eventos: deque[dict] = deque(maxlen=self._capacidade)
        self._anexos: deque[dict] = deque(maxlen=5)
        self._chamadas: dict[str, str] = {}
        self._lock = threading.Lock()
        self._timer: threading.Timer | None = None
        self._pendente = False
        self._carregar_estado()
        self._instancias.add(self)

    @staticmethod
    def _eh_ruido_boot(texto: str) -> bool:
        low = " ".join(str(texto or "").split()).lower()
        if not low:
            return True
        if low.startswith("inicialização concluída.") or low.startswith("inicializacao concluida."):
            return True
        if low.startswith("[sistema interno") or low.startswith("[anexos enviados no chat do jarvis:"):
            return True
        if low in {
            "sistemas online, chefe.",
            "e aí, chefe! sistemas online, tudo pronto por aqui.",
            "de volta no comando, chefe! jarvis maestro na escuta.",
        }:
            return True
        return False

    @staticmethod
    def _limite_por_tipo(tipo: str) -> int:
        if tipo == "ANEXO":
            return 4000
        if tipo in ("USUARIO", "JARVIS"):
            return 900
        return 350

    def _carregar_estado(self) -> None:
        try:
            if not os.path.isfile(self._arquivo_estado):
                return
            with open(self._arquivo_estado, "r", encoding="utf-8") as f:
                dados = json.load(f)
            if not isinstance(dados, dict):
                return
            for ev in dados.get("eventos", [])[-self._capacidade:]:
                if isinstance(ev, dict) and ev.get("texto"):
                    self._eventos.append(
                        {
                            "ts": float(ev.get("ts") or 0.0),
                            "tipo": str(ev.get("tipo") or "JARVIS"),
                            "texto": str(ev.get("texto") or ""),
                        }
                    )
            for ax in dados.get("anexos", [])[-5:]:
                if isinstance(ax, dict) and (ax.get("analise") or ax.get("nomes")):
                    self._anexos.append(
                        {
                            "ts": float(ax.get("ts") or 0.0),
                            "nomes": list(ax.get("nomes") or []),
                            "mensagem": str(ax.get("mensagem") or ""),
                            "analise": str(ax.get("analise") or ""),
                            "meta": list(ax.get("meta") or []),
                        }
                    )
        except Exception as erro:
            logger_memoria.warning("evento=carregar_memoria_curta status=erro motivo=%s", erro)

    def _agendar_gravacao(self) -> None:
        """Agrupa as alterações dos próximos segundos numa única escrita, fora do event loop."""
        with self._lock:
            self._pendente = True
            if self._timer is None:
                self._timer = threading.Timer(self._ATRASO_GRAVACAO_S, self.flush)
                self._timer.daemon = True
                self._timer.start()

    def flush(self) -> None:
        """Grava imediatamente o que estiver pendente."""
        with self._lock_escrita:
            with self._lock:
                if self._timer is not None:
                    self._timer.cancel()
                    self._timer = None
                if not self._pendente:
                    return
                self._pendente = False
                payload = {
                    "eventos": list(self._eventos),
                    "anexos": list(self._anexos),
                }
            self._salvar_estado(payload)

    @classmethod
    def flush_todas(cls) -> None:
        for memoria in list(cls._instancias):
            memoria.flush()

    def _salvar_estado(self, payload: dict) -> None:
        try:
            pasta = os.path.dirname(os.path.abspath(self._arquivo_estado))
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            tmp_path = f"{self._arquivo_estado}.tmp"
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
            os.replace(tmp_path, self._arquivo_estado)
        except Exception as erro:
            logger_memoria.warning("evento=salvar_memoria_curta status=erro motivo=%s", erro)

    def registrar(self, tipo: str, texto: str) -> None:
        texto = " ".join(str(texto or "").split())
        if self._eh_ruido_boot(texto):
            return
        limite = self._limite_por_tipo(tipo)
        if len(texto) > limite:
            texto = texto[:limite] + "…"
        agora = time.time()
        if self._eventos:
            ultimo = self._eventos[-1]
            if (
                ultimo.get("tipo") == tipo
                and ultimo.get("texto") == texto
                and abs(agora - float(ultimo.get("ts") or 0.0)) < 15.0
            ):
                return
        with self._lock:
            self._eventos.append({"ts": agora, "tipo": tipo, "texto": texto})
        self._agendar_gravacao()

    def registrar_anexo(
        self,
        nomes: list[str],
        mensagem: str,
        analise: str,
        anexos_meta: list[dict] | None = None,
    ) -> None:
        nomes_limpos = [str(n).strip() for n in (nomes or []) if str(n).strip()] or ["anexo"]
        msg_limpa = " ".join(str(mensagem or "").split())[:500]
        analise_limpa = str(analise or "").strip()[:4000]
        if not analise_limpa and not nomes_limpos:
            return
        meta_leve = []
        for a in (anexos_meta or [])[:5]:
            if isinstance(a, dict):
                meta_leve.append(
                    {
                        "nome": str(a.get("nome") or ""),
                        "caminho": str(a.get("caminho") or ""),
                        "tipo": str(a.get("tipo") or ""),
                        "mime": str(a.get("mime") or ""),
                    }
                )
        agora = time.time()
        novo_anexo = (
            {
                "ts": agora,
                "nomes": nomes_limpos,
                "mensagem": msg_limpa,
                "analise": analise_limpa,
                "meta": meta_leve,
            }
        )
        resumo_ev = (
            f"Arquivos: {', '.join(nomes_limpos)} | "
            f"Pergunta: {msg_limpa or '(sem texto)'} | "
            f"Conteúdo: {analise_limpa}"
        )[:4000]
        with self._lock:
            self._anexos.append(novo_anexo)
            self._eventos.append({"ts": agora, "tipo": "ANEXO", "texto": resumo_ev})
            self._pendente = True
        self.flush()

    def obter_ultimos_anexos_meta(self) -> list[dict]:
        for ax in reversed(self._anexos):
            validos = [
                m for m in (ax.get("meta") or [])
                if isinstance(m, dict) and os.path.isfile(str(m.get("caminho") or ""))
            ]
            if validos:
                return validos
        return []

    def _carregar_turnos_historico_chat(self, limite: int = 20) -> list[dict]:
        try:
            if not os.path.isfile(self._arquivo_chat):
                return []
            with open(self._arquivo_chat, "r", encoding="utf-8") as f:
                dados = json.load(f)
            if not isinstance(dados, list):
                return []
            turnos: list[dict] = []
            for item in dados[-max(10, limite * 2):]:
                if not isinstance(item, dict):
                    continue
                role = str(item.get("role") or "").lower().strip()
                if role == "user":
                    tipo = "USUARIO"
                elif role in ("assistant", "specialist"):
                    tipo = "JARVIS"
                else:
                    continue
                txt = " ".join(str(item.get("text") or "").split())
                if self._eh_ruido_boot(txt):
                    continue
                if role == "specialist" and item.get("agentName"):
                    txt = f"[Especialista {item.get('agentName')}] {txt}"
                if len(txt) > 900:
                    txt = txt[:900] + "…"
                raw_ts = float(item.get("timestamp") or 0.0)
                ts_sec = raw_ts / 1000.0 if raw_ts > 1e12 else raw_ts
                turnos.append({"ts": ts_sec, "tipo": tipo, "texto": txt})
            return turnos[-limite:]
        except Exception as erro:
            logger_memoria.warning("evento=ler_historico_chat_memoria status=erro motivo=%s", erro)
            return []

    def _mesclar_eventos_com_chat(self, ultimos: int = 20) -> list[dict]:
        limite = max(1, min(int(ultimos or 20), 60))
        combinado = list(self._eventos) + self._carregar_turnos_historico_chat(limite=max(20, limite))
        combinado.sort(key=lambda e: float(e.get("ts") or 0.0))

        dedup: list[dict] = []
        for ev in combinado:
            tipo = str(ev.get("tipo") or "")
            txt = str(ev.get("texto") or "").strip()
            ts = float(ev.get("ts") or 0.0)
            if not txt:
                continue
            txt_norm = txt.lower()
            duplicado = False
            for prev in reversed(dedup[-6:]):
                if prev.get("tipo") != tipo:
                    continue
                prev_norm = str(prev.get("texto") or "").strip().lower()
                if prev_norm == txt_norm and abs(ts - float(prev.get("ts") or 0.0)) <= 90.0:
                    duplicado = True
                    break
            if not duplicado:
                dedup.append({"ts": ts, "tipo": tipo, "texto": txt})
        return dedup[-limite:]

    def registrar_inicio_ferramenta(self, call_id: str, nome: str, argumentos: str) -> None:
        if nome == "consultar_memoria_curto_prazo":
            return
        self._chamadas[call_id] = nome
        self.registrar("ACAO", f"{nome}({argumentos})")

    def registrar_fim_ferramenta(self, call_id: str, status: str) -> None:
        nome = self._chamadas.pop(call_id, "")
        if nome:
            self.registrar("RESULTADO", f"{nome} -> {status}")

    def resumo_anexos(self, max_anexos: int = 2, max_chars_por_anexo: int = 2200) -> str:
        itens = list(self._anexos)[-max(1, max_anexos):]
        if not itens:
            return ""
        blocos: list[str] = []
        for ax in itens:
            ts = float(ax.get("ts") or 0.0)
            hora = datetime.fromtimestamp(ts).strftime("%H:%M:%S") if ts > 0 else "--:--:--"
            nomes = ", ".join(ax.get("nomes") or ["anexo"])
            msg = str(ax.get("mensagem") or "").strip()
            analise = str(ax.get("analise") or "").strip()
            if len(analise) > max_chars_por_anexo:
                analise = analise[:max_chars_por_anexo] + "…"
            cabecalho = f"[{hora}] ANEXO ({nomes})"
            if msg:
                cabecalho += f" | Pergunta: {msg}"
            blocos.append(f"{cabecalho}\n{analise}")
        return "\n\n---\n\n".join(blocos)

    def resumo(self, ultimos: int = 20, incluir_anexos: bool = True) -> str:
        eventos = self._mesclar_eventos_com_chat(ultimos=ultimos)
        anexos_txt = self.resumo_anexos() if incluir_anexos else ""
        if not eventos and not anexos_txt:
            return "Memória de curto prazo vazia: nenhuma conversa ou anexo recente encontrado."
        rotulos = {
            "USUARIO": "USUÁRIO",
            "JARVIS": "JARVIS",
            "ACAO": "AÇÃO",
            "RESULTADO": "RESULTADO",
            "ANEXO": "ANEXO",
        }
        partes: list[str] = []
        if eventos:
            linhas = [
                f"[{datetime.fromtimestamp(float(ev['ts'])).strftime('%H:%M:%S') if float(ev['ts']) > 0 else '--:--:--'}] "
                f"{rotulos.get(ev['tipo'], ev['tipo'])}: {ev['texto']}"
                for ev in eventos
            ]
            partes.append("### HISTÓRICO RECENTE (VOZ, CHAT E AÇÕES)\n" + "\n".join(linhas))
        if anexos_txt:
            partes.append("### ÚLTIMAS FOTOS / ARQUIVOS ANALISADOS NO CHAT\n" + anexos_txt)
        return "\n\n".join(partes)

    def gerar_bloco_contexto_boot(
        self,
        max_turnos: int = 16,
        max_anexos: int = 2,
        max_chars: int = 5500,
    ) -> str:
        eventos = [
            ev
            for ev in self._mesclar_eventos_com_chat(ultimos=max_turnos * 2)
            if ev.get("tipo") in ("USUARIO", "JARVIS", "ANEXO")
        ][-max_turnos:]
        anexos_txt = self.resumo_anexos(max_anexos=max_anexos, max_chars_por_anexo=1800)
        if not eventos and not anexos_txt:
            return ""

        cabecalho = (
            "# MEMÓRIA DE CONTEXTO E CURTO PRAZO (CONVERSA E ANEXOS RECENTES)\n"
            "Use estes fatos reais caso o usuário peça para continuar um assunto, pergunte sobre o chat ou sobre uma imagem/arquivo recente:\n"
        )
        bloco_anexos = f"\n[ANEXOS RECENTES DO CHAT]\n{anexos_txt}\n" if anexos_txt else ""
        espaco_turnos = max(600, max_chars - len(cabecalho) - len(bloco_anexos) - 80)

        linhas_turnos: list[str] = []
        acumulado = 0
        for ev in reversed(eventos):
            ts = float(ev.get("ts") or 0.0)
            hora = datetime.fromtimestamp(ts).strftime("%H:%M") if ts > 0 else "--:--"
            rotulo = "USUÁRIO" if ev["tipo"] == "USUARIO" else ("ANEXO" if ev["tipo"] == "ANEXO" else "JARVIS")
            linha = f"- [{hora}] {rotulo}: {str(ev['texto'])[:450]}"
            if acumulado + len(linha) + 1 > espaco_turnos and linhas_turnos:
                break
            linhas_turnos.append(linha)
            acumulado += len(linha) + 1
        linhas_turnos.reverse()

        corpo_turnos = "[ÚLTIMOS TURNOS DA CONVERSA]\n" + "\n".join(linhas_turnos) if linhas_turnos else ""
        resultado = f"{cabecalho}{corpo_turnos}{bloco_anexos}".strip()
        return resultado[:max_chars]


atexit.register(MemoriaCurtoPrazo.flush_todas)


class CacheLimitado:
    """Conjunto de IDs já vistos com capacidade máxima: ao passar do limite, descarta os mais antigos."""

    def __init__(self, capacidade: int = 1500) -> None:
        self.capacidade = capacidade
        self._itens: OrderedDict[str, None] = OrderedDict()

    def add(self, item: str) -> None:
        self._itens[item] = None
        self._itens.move_to_end(item)
        while len(self._itens) > self.capacidade:
            self._itens.popitem(last=False)

    def __contains__(self, item: object) -> bool:
        return item in self._itens

    def __len__(self) -> int:
        return len(self._itens)


class Assistant(
    WhatsAppProToolsMixin,
    ClinicaOdontoToolsMixin,
    WebCofreToolsMixin,
    TikTokToolsMixin,
    TraderProfitToolsMixin,
    DevAntigravityToolsMixin,
    GoogleWorkspaceToolsMixin,
    FavoritosRotinasToolsMixin,
    PesquisaAulaToolsMixin,
    CadernosWorkspaceToolsMixin,
    GmailToolsMixin,
    VisaoMouseTecladoToolsMixin,
    JanelasToolsMixin,
    AppsArquivosToolsMixin,
    HudNavegacaoToolsMixin,
    Agent,
):
    def __init__(self, location_state: dict[str, float | str], room: rtc.Room) -> None:
        self.location_state = location_state
        self._memoria_curta = MemoriaCurtoPrazo()
        self.board_room = room
        self._pesquisa_lock = asyncio.Lock()
        self._rascunho_email: dict = {
            "aberto": False,
            "para": "",
            "cc": "",
            "assunto": "",
            "mensagem": "",
            "anexos": [],
            "status": "rascunho",
            "erro": "",
        }
        self._rascunho_whatsapp: dict = {
            "ativo": False,
            "etapa": "",
            "tipo": "texto",
            "destinatario": "",
            "mensagem": "",
            "arquivo": "",
            "legenda": "",
            "texto_origem": "",
            "atualizado_em": 0.0,
            "enviando": False,
        }
        self._wa_envio_lock = asyncio.Lock()
        self._ultimo_envio_wa: tuple[str, str, float] = ("", "", 0.0)
        self._wa_debounce_task: asyncio.Task | None = None
        self._organizador_email: dict = {
            "sugestoes": [],
            "marcadores_disponiveis": [],
        }
        self._caminho_alertas_email = os.path.join(
            os.path.dirname(os.path.abspath(__file__)),
            "alertas_email_jarvis.json",
        )
        self._alertas_email: list[dict] = self._carregar_alertas_email()
        self._ids_emails_ja_vistos = CacheLimitado(1500)
        self._bg_tasks: set[asyncio.Task] = set()
        self._gmail_lock = asyncio.Lock()
        self._ultimo_destino_gmail: str = ""
        self._ultimo_tempo_gmail: float = 0.0
        self._gmail_ja_aberto_na_sessao: bool = False
        self._calendar_lock = asyncio.Lock()
        self._ultimo_destino_calendar: str = ""
        self._ultimo_tempo_calendar: float = 0.0
        self._active_notebook_id: str = "geral"
        self._workspace_panel_open: bool = False
        self._ultimo_texto_notebook_transcrito: str = ""
        self._quick_notes_active: bool = False
        self._quick_notes_prompt_pending: bool = False
        self._quick_notes_start_command_pending: bool = False
        self._quick_notes_panel_open: bool = False
        self._quick_note_draft: str = ""
        self._quick_notes_interrupt_pending: bool = False
        self._quick_notes_private_response_pending: bool = False
        self._quick_notes_private_user_item_pending: bool = False
        self._quick_notes_private_tool_calls: dict[str, bool] = {}
        self._ultima_fala_usuario: str = ""
        self._ultima_fala_usuario_ts: float = 0.0
        cfg_voz_inicial = _carregar_config_voz()
        self._estilo_voz: str = cfg_voz_inicial["style"]
        self._nome_voz: str = cfg_voz_inicial["voice"]
        self._modelo_voz: str = cfg_voz_inicial["model"]
        self._active_agent_session: AgentSession | None = None
        self._ultimos_anexos_chat: list[dict] = self._memoria_curta.obter_ultimos_anexos_meta()
        self._agente_ativo: str = "geral"
        self._troca_voz_lock = asyncio.Lock()
        self._trocando_agente_voz: bool = False
        self._power_config: dict = power_tools.carregar_power_config()
        self._ultima_ativacao_wake: float = 0.0
        live_model = os.environ.get("GEMINI_LIVE_MODEL") or self._modelo_voz
        temp_inicial = (
            0.30
            if self._estilo_voz == "executivo"
            else (0.60 if "2.5" in live_model else 0.65)
        )
        realtime_kwargs: dict = dict(
            model=live_model,
            voice=self._nome_voz,
            temperature=temp_inicial,
            tool_response_scheduling=genai_types.FunctionResponseScheduling.INTERRUPT,
            realtime_input_config=genai_types.RealtimeInputConfig(
                automatic_activity_detection=genai_types.AutomaticActivityDetection(
                    start_of_speech_sensitivity=genai_types.StartSensitivity.START_SENSITIVITY_LOW,
                    end_of_speech_sensitivity=genai_types.EndSensitivity.END_SENSITIVITY_LOW,
                    prefix_padding_ms=150,
                    silence_duration_ms=1150,
                )
            ),
            context_window_compression=genai_types.ContextWindowCompressionConfig(
                trigger_tokens=64000,
                sliding_window=genai_types.SlidingWindow(target_tokens=32000),
            ),
        )
        if "2.5" in live_model:
            realtime_kwargs["thinking_config"] = genai_types.ThinkingConfig(thinking_budget=0)

        super().__init__(
            instructions=self._montar_instrucoes_com_contexto(obter_agent_instruction(self._estilo_voz)),
            llm=google.beta.realtime.RealtimeModel(**realtime_kwargs),
        )
        if os.environ.get("JARVIS_DISABLE_HUB_ROUTER", "").strip() != "1":
            self._hub_stats = jarvis_hub_router.instalar_hub_spoke(self)
        else:
            self._hub_stats = {"total_originais": len(self._tools), "expostas_voz": len(self._tools)}

    def _obter_genai_client(self) -> genai.Client:
        """Cliente Gemini compartilhado, exposto aos Mixins sem importar agent.py."""
        return _obter_cliente_genai()

    def _montar_instrucoes_com_contexto(self, instrucao_base: str) -> str:
        """Anexa o resumo persistente de curto prazo e anexos recentes às instruções do modelo."""
        try:
            bloco = self._memoria_curta.gerar_bloco_contexto_boot()
        except Exception:
            bloco = ""
        if bloco:
            return f"{instrucao_base}\n\n{bloco}"
        return instrucao_base

    async def _publicar_estilo_voz_hud(self) -> None:
        if not self.board_room or not self.board_room.local_participant:
            return
        try:
            payload = json.dumps(
                {
                    "type": "jarvis_voice_config_sync",
                    "voice": self._nome_voz,
                    "style": self._estilo_voz,
                    "model": self._modelo_voz,
                }
            ).encode("utf-8")
            await self.board_room.local_participant.publish_data(
                payload, reliable=True, topic="jarvis.hud"
            )
        except Exception as erro:
            logger_memoria.warning("evento=sync_estilo_voz_hud status=erro motivo=%s", erro)

    async def _publicar_agente_ativo_hud(self, voz_atual: str = "") -> None:
        if not self.board_room or not self.board_room.local_participant:
            return
        aid = getattr(self, "_agente_ativo", "geral") or "geral"
        todos = jarvis_agents_team.obter_todos_especialistas()
        spec = todos.get(aid)
        nome_exib = spec["nome"] if spec else "JARVIS Maestro (Geral)"
        voz = voz_atual or (
            jarvis_agents_team.obter_voz_especialista(aid, self._nome_voz) if spec else self._nome_voz
        )
        payload = {
            "type": "jarvis_active_agent",
            "agente_id": aid,
            "agente_nome": nome_exib,
            "voz": voz,
        }
        try:
            await self.board_room.local_participant.publish_data(
                json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                reliable=True,
                topic="jarvis.active_agent",
            )
        except Exception as erro:
            logger_memoria.warning("evento=sync_agente_ativo_hud status=erro motivo=%s", erro)

    async def ativar_agente_voz(
        self,
        agente_id: str,
        falar_confirmacao: bool = True,
        forcar_recarga: bool = False,
    ) -> str:
        """Alterna ao vivo a voz + persona do microfone entre JARVIS Maestro e um dos Especialistas (sem alterar a voz padrão salva)."""
        bruto = (agente_id or "").strip().lower()
        todos = jarvis_agents_team.obter_todos_especialistas()
        if not bruto or bruto in {"geral", "jarvis", "maestro", "auto", "voltar", "padrao", "padrão", "normal"}:
            alvo = "geral"
        else:
            alvo = jarvis_agents_team.normalizar_id_agente(agente_id)
            if not alvo or alvo not in todos:
                nomes_ok = ", ".join(v["nome"] for v in todos.values())
                return f"Especialista '{agente_id}' não reconhecido. Opções: Geral (JARVIS), {nomes_ok}."

        novo_modelo = os.environ.get("GEMINI_LIVE_MODEL") or self._modelo_voz
        instrucao_base = obter_agent_instruction(self._estilo_voz)

        if alvo == "geral":
            nova_voz = self._nome_voz
            nova_instrucao = self._montar_instrucoes_com_contexto(instrucao_base)
            nova_temp = (
                0.30
                if self._estilo_voz == "executivo"
                else (0.60 if "2.5" in novo_modelo else 0.65)
            )
            nome_exib = "JARVIS Maestro (Geral)"
            saudacao = "De volta no comando, chefe! JARVIS Maestro na escuta."
        else:
            spec = todos[alvo]
            nova_voz = jarvis_agents_team.obter_voz_especialista(alvo, self._nome_voz)
            nova_instrucao = self._montar_instrucoes_com_contexto(
                jarvis_agents_team.construir_instrucao_voz_especialista(alvo, instrucao_base)
            )
            nova_temp = 0.45
            nome_exib = spec["nome"]
            saudacao = str(spec.get("saudacao_voz") or f"{nome_exib} na escuta, chefe.")

        if alvo == self._agente_ativo and not forcar_recarga:
            await self._publicar_agente_ativo_hud(voz_atual=nova_voz)
            return f"{nome_exib} já está ativo na escuta (voz {nova_voz})."

        self._agente_ativo = alvo
        self._instructions = nova_instrucao
        await self._publicar_agente_ativo_hud(voz_atual=nova_voz)
        logger_memoria.info("evento=agente_voz_trocado agente=%s voz=%s recarga=%s", alvo, nova_voz, forcar_recarga)

        async def _executar_hotswap_voz():
            self._trocando_agente_voz = True
            try:
                await asyncio.sleep(0.15)
                async with self._troca_voz_lock:
                    if self._active_agent_session is not None:
                        try:
                            self._active_agent_session.interrupt()
                        except Exception:
                            pass

                    sessoes_ativas = []
                    try:
                        sessoes_ativas = list(getattr(self.llm, "_sessions", []))
                        for rt_sess in sessoes_ativas:
                            rt_sess._session_resumption_handle = None
                            rt_sess._opts.model = novo_modelo
                            rt_sess._opts.instructions = nova_instrucao
                            rt_sess._opts.voice = nova_voz
                            rt_sess._opts.temperature = nova_temp
                            if "2.5" in novo_modelo:
                                rt_sess._opts.thinking_config = genai_types.ThinkingConfig(thinking_budget=0)
                            else:
                                rt_sess._opts.thinking_config = lk_google_realtime.NOT_GIVEN
                            rt_sess._mark_restart_needed()
                    except Exception as erro:
                        logger_memoria.warning("evento=hotswap_agente_voz status=erro motivo=%s", erro)

                    if falar_confirmacao and self._active_agent_session is not None:
                        try:
                            await asyncio.sleep(0.6)
                            for _ in range(20):
                                if not sessoes_ativas or any(
                                    getattr(s, "_active_session", None) is not None for s in sessoes_ativas
                                ):
                                    break
                                await asyncio.sleep(0.15)
                            await asyncio.sleep(0.25)
                            msg_conf = (
                                f"Você acabou de assumir a voz ({nova_voz}) como {nome_exib}. "
                                f"Fale imediatamente em Português do Brasil em 1 frase curta e natural exatamente: {saudacao}"
                            )
                            await self._active_agent_session.generate_reply(
                                instructions=msg_conf,
                                tool_choice="none",
                            )
                        except Exception as erro_fala:
                            logger_memoria.warning("evento=saudacao_agente status=erro motivo=%s", erro_fala)
            except Exception as erro_task:
                logger_memoria.warning("evento=task_hotswap_agente status=erro motivo=%s", erro_task)
            finally:
                self._trocando_agente_voz = False

        self._rodar_em_segundo_plano(_executar_hotswap_voz())
        return f"Conectado ao agente {nome_exib} com a voz {nova_voz}."

    async def aplicar_config_voz(
        self,
        voice: str | None = None,
        style: str | None = None,
        model: str | None = None,
        falar_confirmacao: bool = True,
    ) -> str:
        async with self._troca_voz_lock:
            self._agente_ativo = "geral"
            salvo = _salvar_config_voz(voice=voice, style=style, model=model)
            self._nome_voz = salvo["voice"]
            self._estilo_voz = salvo["style"]
            self._modelo_voz = salvo["model"]

            nova_instrucao = self._montar_instrucoes_com_contexto(obter_agent_instruction(self._estilo_voz))
            novo_modelo = os.environ.get("GEMINI_LIVE_MODEL") or self._modelo_voz
            nova_voz = self._nome_voz
            nova_temp = (
                0.30
                if self._estilo_voz == "executivo"
                else (0.60 if "2.5" in novo_modelo else 0.65)
            )

            if self._active_agent_session is not None:
                try:
                    self._active_agent_session.interrupt()
                except Exception:
                    pass

            sessoes_ativas = []
            try:
                sessoes_ativas = list(getattr(self.llm, "_sessions", []))
                for rt_sess in sessoes_ativas:
                    rt_sess._session_resumption_handle = None
                    rt_sess._opts.model = novo_modelo
                    rt_sess._opts.instructions = nova_instrucao
                    rt_sess._opts.voice = nova_voz
                    rt_sess._opts.temperature = nova_temp
                    if "2.5" in novo_modelo:
                        rt_sess._opts.thinking_config = genai_types.ThinkingConfig(thinking_budget=0)
                    else:
                        rt_sess._opts.thinking_config = lk_google_realtime.NOT_GIVEN
                    rt_sess._mark_restart_needed()
                self._instructions = nova_instrucao
            except Exception as erro:
                logger_memoria.warning("evento=hotswap_voz_gemini status=erro motivo=%s", erro)

            await self._publicar_estilo_voz_hud()
            await self._publicar_agente_ativo_hud(voz_atual=nova_voz)
            logger_memoria.info(
                "evento=config_voz_alterada voz=%s estilo=%s modelo=%s temp=%s",
                nova_voz,
                self._estilo_voz,
                novo_modelo,
                nova_temp,
            )

            if falar_confirmacao and self._active_agent_session is not None:
                async def _confirmar_troca():
                    try:
                        await asyncio.sleep(0.6)
                        for _ in range(20):
                            if not sessoes_ativas or any(
                                getattr(s, "_active_session", None) is not None for s in sessoes_ativas
                            ):
                                break
                            await asyncio.sleep(0.15)
                        await asyncio.sleep(0.25)
                        if self._estilo_voz == "executivo":
                            msg_conf = (
                                f"Voz {nova_voz} em modo executivo ativada pelo painel. "
                                f"Fale imediatamente em Português do Brasil em 1 frase curtíssima e calma: "
                                f"Voz {nova_voz} ativada, chefe. Às ordens."
                            )
                        else:
                            msg_conf = (
                                f"Voz {nova_voz} ativada pelo painel. "
                                f"Fale imediatamente em Português do Brasil em 1 frase curtíssima, leve e parceira: "
                                f"Voz {nova_voz} na escuta, chefe!"
                            )
                        await self._active_agent_session.generate_reply(
                            instructions=msg_conf,
                            tool_choice="none",
                        )
                    except Exception as erro_fala:
                        logger_memoria.warning("evento=confirmacao_voz status=erro motivo=%s", erro_fala)

                self._rodar_em_segundo_plano(_confirmar_troca())

            return f"Voz do sistema alterada para {nova_voz} ({self._estilo_voz})."

    def _armar_rascunho_whatsapp(
        self,
        etapa: str,
        destinatario: str = "",
        tipo: str = "texto",
        mensagem: str = "",
        arquivo: str = "",
        legenda: str = "",
        texto_origem: str = "",
    ) -> None:
        self._rascunho_whatsapp.update(
            {
                "ativo": True,
                "etapa": etapa,
                "tipo": tipo or "texto",
                "destinatario": destinatario.strip(),
                "mensagem": mensagem.strip(),
                "arquivo": arquivo.strip(),
                "legenda": legenda.strip(),
                "texto_origem": power_tools._normalizar_texto(texto_origem) if texto_origem else self._rascunho_whatsapp.get("texto_origem", ""),
                "atualizado_em": time.monotonic(),
                "enviando": False,
            }
        )
        logger_memoria.info(
            "evento=whatsapp_rascunho_armado etapa=%s tipo=%s dest=%s msg=%s",
            etapa,
            tipo,
            destinatario.strip(),
            mensagem.strip()[:80],
        )

    def _limpar_rascunho_whatsapp(self) -> None:
        self._rascunho_whatsapp.update(
            {
                "ativo": False,
                "etapa": "",
                "tipo": "texto",
                "destinatario": "",
                "mensagem": "",
                "arquivo": "",
                "legenda": "",
                "texto_origem": "",
                "atualizado_em": 0.0,
                "enviando": False,
            }
        )

    async def _enviar_whatsapp_com_dedup(self, destinatario: str, mensagem: str) -> str:
        dest = (destinatario or "").strip()
        msg = (mensagem or "").strip()
        async with self._wa_envio_lock:
            dest_n = power_tools._normalizar_texto(dest)
            msg_n = power_tools._normalizar_texto(msg)
            prev_dest, prev_msg, prev_ts = self._ultimo_envio_wa
            agora = time.monotonic()
            if prev_dest == dest_n and prev_msg == msg_n and (agora - prev_ts) < 10.0:
                self._limpar_rascunho_whatsapp()
                return f"WhatsApp já enviado há instantes para '{dest}': '{msg}'."
            resultado = await asyncio.to_thread(
                power_tools.enviar_whatsapp_automatico,
                dest,
                msg,
                True,
            )
            if "enviado" in resultado.lower():
                self._ultimo_envio_wa = (dest_n, msg_n, time.monotonic())
            self._limpar_rascunho_whatsapp()
            return resultado

    @function_tool(
        description=(
            "Prepara e envia uma mensagem de TEXTO no WhatsApp em segundo plano para qualquer contato por NOME ou NÚMERO com DDD. "
            "SEGURANÇA OBRIGATÓRIA: NUNCA envia texto sem confirmação explícita do usuário. "
            "Na primeira chamada (confirmado=False), o sistema trava o rascunho e pede para você perguntar 'Para <destinatario>: \"<mensagem>\". Confirma o envio?'. "
            "Somente após o usuário dizer 'sim/confirma/pode mandar' chame novamente com confirmado=True (ou o sistema envia automaticamente)."
        )
    )
    async def enviar_whatsapp(
        self,
        destinatario: str = "",
        mensagem: str = "",
        confirmado: bool = False,
    ) -> str:
        dest = (destinatario or "").strip() or (self._rascunho_whatsapp.get("destinatario") or "").strip()
        msg = (mensagem or "").strip() or (self._rascunho_whatsapp.get("mensagem") or "").strip()
        rasc = self._rascunho_whatsapp
        ja_aguardando_confirmacao = (
            bool(rasc.get("ativo"))
            and rasc.get("etapa") == "aguardando_confirmacao"
            and (time.monotonic() - float(rasc.get("atualizado_em") or 0.0)) >= 0.8
        )
        if dest and msg:
            if confirmado and ja_aguardando_confirmacao:
                return await self._enviar_whatsapp_com_dedup(dest, msg)
            info_dest = await asyncio.to_thread(power_tools.resolver_contato_whatsapp, dest)
            dest_real = info_dest.get("nome") or dest
            rotulo = info_dest.get("rotulo") or dest_real
            self._armar_rascunho_whatsapp(
                "aguardando_confirmacao",
                destinatario=dest_real,
                mensagem=msg,
                tipo="texto",
            )
            return (
                f"RASCUNHO PRONTO — AINDA NÃO ENVIADO! "
                f"Pergunte ao usuário em 1 frase curta e objetiva citando o contato exato: "
                f"'Para {rotulo}: \"{msg}\". Confirma o envio?' "
                f"Aguarde o usuário dizer 'sim/confirma' antes de enviar."
            )
        if dest and not msg:
            self._armar_rascunho_whatsapp("aguardando_mensagem", destinatario=dest, tipo="texto")
            return (
                f"Rascunho de WhatsApp travado para '{dest}'. Pergunte em 1 frase curta qual é a mensagem. "
                f"REGRA CRÍTICA: a próxima fala do usuário é o texto da mensagem para '{dest}' (NUNCA responda como conversa para você)."
            )
        self._armar_rascunho_whatsapp("aguardando_destinatario", tipo="texto")
        return "Rascunho de WhatsApp aberto. Pergunte em 1 frase curta para quem enviar a mensagem."

    @function_tool(
        description=(
            "Envia uma FOTO, PRINT, IMAGEM, PDF ou qualquer ARQUIVO no WhatsApp em segundo plano para um contato por NOME ou NÚMERO. "
            "Se o usuário citar 'último print', 'última foto', 'último download' ou o nome do arquivo, passe em `arquivo`. "
            "Se o usuário não disser qual arquivo/foto enviar (ex.: 'manda uma foto pro Rafael'), passe arquivo='' que o sistema abre "
            "o seletor nativo do Windows na tela para escolher em 1 clique e enviar imediatamente."
        )
    )
    async def enviar_arquivo_whatsapp(
        self,
        destinatario: str = "",
        arquivo: str = "",
        legenda: str = "",
        tipo: str = "arquivo",
    ) -> str:
        dest = (destinatario or "").strip()
        arq = (arquivo or "").strip()
        leg = (legenda or "").strip()
        tipo_norm = "foto" if any(k in (tipo or "").lower() for k in ("foto", "imagem", "print", "img")) else "arquivo"
        if not dest:
            self._armar_rascunho_whatsapp(
                "aguardando_destinatario",
                tipo=tipo_norm,
                arquivo=arq,
                legenda=leg,
            )
            return f"Rascunho de envio de {tipo_norm} no WhatsApp aberto. Pergunte em 1 frase curta para qual contato enviar."
        self._limpar_rascunho_whatsapp()
        return await asyncio.to_thread(
            power_tools.enviar_arquivo_whatsapp_automatico,
            dest,
            arq,
            leg,
            tipo_norm,
        )

    @function_tool(
        description=(
            "Lê as últimas mensagens recebidas/enviadas no WhatsApp em segundo plano "
            "(opcionalmente filtrando por nome ou número de contato)."
        )
    )
    async def ler_mensagens_whatsapp(
        self,
        contato: str = "",
        limite: int = 10,
    ) -> str:
        if contato.strip() and getattr(self, "board_room", None):
            try:
                self._rodar_em_segundo_plano(self.abrir_conversa_whatsapp(contato))
            except Exception:
                pass
        return await asyncio.to_thread(
            power_tools.ler_mensagens_whatsapp,
            contato,
            limite,
        )

    @function_tool(
        description=(
            "Lista as conversas recentes do WhatsApp em segundo plano, com contagem de mensagens não lidas."
        )
    )
    async def listar_conversas_whatsapp(
        self,
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.listar_conversas_whatsapp,
            limite,
        )

    @function_tool(
        description=(
            "Verifica o status da conexão do WhatsApp em segundo plano ou abre o QR Code para parear o celular."
        )
    )
    async def conectar_whatsapp(self) -> str:
        return await asyncio.to_thread(power_tools.conectar_whatsapp_bridge)

    @function_tool(
        description=(
            "Pesquisa na AGENDA COMPLETA de contatos do WhatsApp (mais de 1.700 contatos salvos no celular, com busca fonética) "
            "para descobrir telefone, confirmar como um nome está salvo ou listar contatos. "
            "Use SEMPRE que o usuário perguntar 'qual o número de X?', 'você tem o contato do Y?', 'procura fulano na agenda/WhatsApp'."
        )
    )
    async def buscar_contato_whatsapp(
        self,
        consulta: str = "",
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.buscar_contato_whatsapp,
            consulta,
            limite,
        )

    @function_tool(
        description=(
            "Pesquisa DENTRO do histórico de mensagens do WhatsApp por qualquer palavra-chave ou assunto "
            "(ex.: 'pix', 'contrato', 'endereço', 'boleto', 'orçamento'), opcionalmente filtrando por um contato ou grupo."
        )
    )
    async def buscar_mensagens_whatsapp(
        self,
        termo: str,
        contato: str = "",
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.buscar_mensagens_whatsapp,
            termo,
            contato,
            limite,
        )

    @function_tool(
        description=(
            "Lista e resume APENAS as conversas com mensagens NÃO LIDAS no WhatsApp. "
            "Use quando o usuário perguntar 'tenho mensagem nova no WhatsApp?', 'quem me mandou mensagem?', 'quais não lidas eu tenho?'."
        )
    )
    async def resumir_nao_lidas_whatsapp(
        self,
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.resumir_nao_lidas_whatsapp,
            limite,
        )

    @function_tool(
        description=(
            "Marca uma conversa específica do WhatsApp (por nome ou número) ou TODAS as conversas ('todas') como lidas."
        )
    )
    async def marcar_conversa_whatsapp_lida(
        self,
        contato: str = "todas",
    ) -> str:
        return await asyncio.to_thread(
            power_tools.marcar_conversa_whatsapp_lida,
            contato,
        )

    @function_tool(
        description=(
            "Lista ou pesquisa GRUPOS do WhatsApp pelo nome (ex.: 'condomínio', 'Porto Panorama', 'Vitality', 'família')."
        )
    )
    async def listar_grupos_whatsapp(
        self,
        filtro: str = "",
        limite: int = 20,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.listar_grupos_whatsapp,
            filtro,
            limite,
        )

    @function_tool(
        description=(
            "Força a ressincronização da agenda completa de contatos do celular e mapeamentos LID no WhatsApp "
            "(útil se o usuário acabou de salvar um contato novo no celular)."
        )
    )
    async def sincronizar_agenda_whatsapp(self) -> str:
        return await asyncio.to_thread(power_tools.sincronizar_agenda_whatsapp)

    @function_tool(
        description=(
            "Consulta a MEMÓRIA DE CONTEXTO E CURTO PRAZO (leitura instantânea e real em disco): "
            "recupera os últimos turnos do chat (historico_chat_jarvis.json), falas recentes da voz, ações "
            "executadas e a análise completa das últimas fotos, prints e arquivos enviados no chat. "
            "Use SEMPRE que o usuário disser: 'continua a explicação', 'vê no nosso chat', 'qual era a palavra da foto?', "
            "'o que você acabou de falar/abrir/fazer?', 'repete', 'do que estávamos falando?', mesmo após reconexão ou reinício. "
            "Parâmetros: `ultimos` (padrão 20) e `incluir_anexos` (padrão True)."
        )
    )
    async def consultar_memoria_curto_prazo(self, ultimos: int = 20, incluir_anexos: bool = True) -> str:
        return self._memoria_curta.resumo(ultimos=ultimos, incluir_anexos=incluir_anexos)

    def buscar_arquivo_local(self, nome_ou_caminho: str) -> str | None:
        termo = nome_ou_caminho.strip().strip('"').strip("'")
        if not termo:
            return None
        if os.path.isfile(termo):
            return os.path.abspath(termo)

        pasta_usuario = os.path.expanduser("~")
        locais_rapidos = [
            os.path.join(pasta_usuario, "Downloads"),
            os.path.join(pasta_usuario, "Desktop"),
            os.path.join(pasta_usuario, "Área de Trabalho"),
            os.path.join(pasta_usuario, "Documents"),
            os.path.join(pasta_usuario, "Documentos"),
            os.path.join(pasta_usuario, "Pictures"),
            os.path.join(pasta_usuario, "Imagens"),
            os.path.join(pasta_usuario, "Videos"),
            os.path.join(pasta_usuario, "Vídeos"),
            os.path.join(pasta_usuario, "Music"),
            os.path.join(pasta_usuario, "Músicas"),
            pasta_usuario,
        ]
        termo_lower = termo.lower()
        candidatos_parciais: list[tuple[float, str]] = []

        for local in locais_rapidos:
            if not os.path.exists(local):
                continue
            try:
                for item in os.listdir(local):
                    caminho_item = os.path.join(local, item)
                    if not os.path.isfile(caminho_item):
                        continue
                    item_lower = item.lower()
                    if item_lower == termo_lower:
                        return caminho_item
                    if termo_lower in item_lower:
                        try:
                            mtime = os.path.getmtime(caminho_item)
                        except OSError:
                            mtime = 0.0
                        candidatos_parciais.append((mtime, caminho_item))
            except OSError:
                continue

        if candidatos_parciais:
            candidatos_parciais.sort(key=lambda par: par[0], reverse=True)
            return candidatos_parciais[0][1]
        return None

    def _obter_selecao_explorador_arquivos(self) -> list[str]:
        """Lê os arquivos/pastas que o usuário deixou clicados/selecionados no Explorador de Arquivos do Windows ou copiados no Clipboard."""
        try:
            import ctypes
            fg_hwnd = ctypes.windll.user32.GetForegroundWindow()
        except Exception:
            fg_hwnd = 0

        ps_script = f"""
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        $fg = {int(fg_hwnd)}
        $prioritarios = @()
        $outros = @()
        try {{
            $shell = New-Object -ComObject Shell.Application
            foreach ($w in $shell.Windows()) {{
                try {{
                    $sel = @($w.Document.SelectedItems() | ForEach-Object {{ $_.Path }} | Where-Object {{ $_ }})
                    if ($sel.Count -gt 0) {{
                        if ([int64]$w.HWND -eq $fg) {{
                            $prioritarios += $sel
                        }} else {{
                            $outros += $sel
                        }}
                    }}
                }} catch {{}}
            }}
        }} catch {{}}
        $resultado = @()
        if ($prioritarios.Count -gt 0) {{
            $resultado = $prioritarios
        }} elseif ($outros.Count -gt 0) {{
            $resultado = $outros
        }} else {{
            try {{
                Add-Type -AssemblyName System.Windows.Forms
                if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {{
                    $resultado = @([System.Windows.Forms.Clipboard]::GetFileDropList())
                }}
            }} catch {{}}
        }}
        $resultado | ConvertTo-Json -Compress
        """
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=4,
            )
            saida = (proc.stdout or "").strip()
            if not saida:
                return []
            dados = json.loads(saida)
            if isinstance(dados, str):
                caminhos_brutos = [dados]
            elif isinstance(dados, list):
                caminhos_brutos = [str(x) for x in dados if x]
            else:
                caminhos_brutos = []
        except Exception:
            caminhos_brutos = []

        preparados: list[str] = []
        vistos: set[str] = set()
        for c in caminhos_brutos:
            prep = self._preparar_caminho_anexo_local(c)
            if prep and prep.lower() not in vistos:
                vistos.add(prep.lower())
                preparados.append(prep)
        return preparados

    def _obter_aba_ativa_navegador(self) -> dict[str, str]:
        """Obtém a URL e o título da aba ativa do navegador (via extensão do Chrome ou UIAutomation do Windows)."""
        aba = jarvis_chrome.get_active_tab()
        if aba.get("url"):
            return aba

        ps_script = r"""
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        try {
            Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
            $procs = Get-Process | Where-Object { $_.ProcessName -in 'chrome','msedge','brave' -and $_.MainWindowHandle -ne 0 }
            foreach ($p in $procs) {
                try {
                    $el = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
                    $cond = New-Object System.Windows.Automation.PropertyCondition(
                        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                        [System.Windows.Automation.ControlType]::Edit
                    )
                    $edits = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
                    foreach ($edit in $edits) {
                        try {
                            $vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
                            $val = $vp.Current.Value
                            if ($val -and $val -notmatch 'localhost:3000|127\.0\.0\.1:3000') {
                                if ($val -match '^https?://') {
                                    @{ url = $val; title = $p.MainWindowTitle } | ConvertTo-Json -Compress
                                    exit 0
                                } elseif ($val -match '^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(/|$)') {
                                    @{ url = "https://$val"; title = $p.MainWindowTitle } | ConvertTo-Json -Compress
                                    exit 0
                                }
                            }
                        } catch {}
                    }
                } catch {}
            }
        } catch {}
        """
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3.5,
            )
            saida = (proc.stdout or "").strip()
            if saida:
                dados = json.loads(saida)
                if isinstance(dados, dict) and dados.get("url"):
                    return {
                        "url": str(dados.get("url") or ""),
                        "title": str(dados.get("title") or ""),
                    }
        except Exception:
            pass
        return {"url": "", "title": ""}

    def buscar_pasta(self, nome_pasta: str):
        if not nome_pasta:
            return None
        pasta_usuario = os.path.expanduser("~")
        if os.path.isdir(nome_pasta):
            return os.path.abspath(nome_pasta)

        nome_limpo = (
            (nome_pasta or "")
            .strip()
            .lower()
            .replace("pasta ", "")
            .replace("a pasta ", "")
            .strip(" \"'/\\")
        )
        if not nome_limpo:
            return None

        def _corresponde(alvo_candidato: str) -> bool:
            c = alvo_candidato.strip().lower()
            if not c:
                return False
            if c == nome_limpo or c == nome_pasta.lower():
                return True
            # Singular / Plural (ex: projeto vs projetos, download vs downloads)
            if c.rstrip('s') == nome_limpo.rstrip('s'):
                return True
            if len(nome_limpo) >= 4 and (c.startswith(nome_limpo) or nome_limpo.startswith(c)):
                return True
            return False

        mapa_pastas_sistema = {
            "downloads": [os.path.join(pasta_usuario, "Downloads")],
            "download": [os.path.join(pasta_usuario, "Downloads")],
            "transferencias": [os.path.join(pasta_usuario, "Downloads")],
            "transferências": [os.path.join(pasta_usuario, "Downloads")],
            "desktop": [os.path.join(pasta_usuario, "Desktop"), os.path.join(pasta_usuario, "Área de Trabalho")],
            "area de trabalho": [os.path.join(pasta_usuario, "Desktop"), os.path.join(pasta_usuario, "Área de Trabalho")],
            "área de trabalho": [os.path.join(pasta_usuario, "Desktop"), os.path.join(pasta_usuario, "Área de Trabalho")],
            "documentos": [os.path.join(pasta_usuario, "Documents"), os.path.join(pasta_usuario, "Documentos")],
            "documento": [os.path.join(pasta_usuario, "Documents"), os.path.join(pasta_usuario, "Documentos")],
            "documents": [os.path.join(pasta_usuario, "Documents"), os.path.join(pasta_usuario, "Documentos")],
            "imagens": [os.path.join(pasta_usuario, "Pictures"), os.path.join(pasta_usuario, "Imagens")],
            "pictures": [os.path.join(pasta_usuario, "Pictures"), os.path.join(pasta_usuario, "Imagens")],
            "fotos": [os.path.join(pasta_usuario, "Pictures"), os.path.join(pasta_usuario, "Imagens")],
            "videos": [os.path.join(pasta_usuario, "Videos"), os.path.join(pasta_usuario, "Vídeos")],
            "vídeos": [os.path.join(pasta_usuario, "Videos"), os.path.join(pasta_usuario, "Vídeos")],
            "musicas": [os.path.join(pasta_usuario, "Music"), os.path.join(pasta_usuario, "Músicas")],
            "músicas": [os.path.join(pasta_usuario, "Music"), os.path.join(pasta_usuario, "Músicas")],
        }
        for chave, rotas in mapa_pastas_sistema.items():
            if _corresponde(chave):
                for cand in rotas:
                    if os.path.isdir(cand):
                        return cand

        # 1. Checa Acesso Rápido (Quick Access) do Windows (onde o usuário fixa pastas como PROJETOS!)
        try:
            cmd_qa = (
                'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command '
                '"(New-Object -ComObject Shell.Application).Namespace(\'shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}\').Items() '
                '| ForEach-Object { try { if ($_.Path -and (Test-Path -Path $_.Path -PathType Container)) { $_.Path } } catch {} }"'
            )
            res_qa = subprocess.run(cmd_qa, shell=True, capture_output=True, text=True, timeout=2)
            if res_qa.stdout:
                for line in res_qa.stdout.splitlines():
                    p = line.strip()
                    if p and os.path.isdir(p):
                        base_p = os.path.basename(os.path.normpath(p))
                        if _corresponde(base_p):
                            return p
        except Exception:
            pass

        # 2. Verifica janelas do Windows Explorer abertas no sistema
        try:
            cmd_ps = (
                'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command '
                '"(New-Object -ComObject Shell.Application).Windows() | ForEach-Object { try { $_.Document.Folder.Self.Path } catch {} }"'
            )
            res = subprocess.run(cmd_ps, shell=True, capture_output=True, text=True, timeout=2)
            if res.stdout:
                for line in res.stdout.splitlines():
                    p = line.strip()
                    if p and os.path.isdir(p):
                        base_p = os.path.basename(os.path.normpath(p))
                        if _corresponde(base_p):
                            return p
        except Exception:
            pass

        # 3. Varredura rápida em raízes prioritárias (Dropbox, OneDrive, Documentos, Desktop, C:\)
        raizes_busca = []
        dropbox_path = os.path.join(pasta_usuario, "Dropbox")
        if os.path.isdir(dropbox_path):
            raizes_busca.append(dropbox_path)
        for env_var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]:
            od = os.environ.get(env_var)
            if od and os.path.isdir(od) and od not in raizes_busca:
                raizes_busca.append(od)
        raizes_busca.extend([
            os.path.join(pasta_usuario, "Desktop"),
            os.path.join(pasta_usuario, "Área de Trabalho"),
            os.path.join(pasta_usuario, "Documents"),
            os.path.join(pasta_usuario, "Documentos"),
            os.path.join(pasta_usuario, "Downloads"),
            pasta_usuario,
            "C:\\",
            "D:\\",
        ])
        skip_dirs = {
            'appdata', 'node_modules', '.git', '__pycache__', 'windows',
            'program files', 'program files (x86)', 'programdata', 'local settings',
            '.vscode', '.gemini', '.cache', 'temp', 'recovery', '$recycle.bin', 'system volume information'
        }
        for raiz in raizes_busca:
            if not raiz or not os.path.isdir(raiz):
                continue
            try:
                for root, dirs, _ in os.walk(raiz):
                    dirs[:] = [d for d in dirs if d.lower() not in skip_dirs and not d.startswith('.')]
                    rel = os.path.relpath(root, raiz)
                    depth = 0 if rel == '.' else len(rel.split(os.sep))
                    if depth > 4:
                        dirs[:] = []
                        continue
                    for d in dirs:
                        if _corresponde(d):
                            return os.path.join(root, d)
            except Exception:
                continue
        return None

    # --- INÍCIO DAS FERRAMENTAS DO JARVIS ---

    @function_tool(
        description="Obrigatória sempre que o usuário perguntar as horas, a hora atual, a data ou o horário local. Retorna a data e hora atuais no fuso de Brasília (America/Sao_Paulo); use exatamente esse resultado e nunca responda com UTC ou com o relógio do servidor."
    )
    async def obter_horario_brasilia(self) -> str:
        agora = datetime.now(ZoneInfo("America/Sao_Paulo"))
        dias_semana = (
            "segunda-feira",
            "terça-feira",
            "quarta-feira",
            "quinta-feira",
            "sexta-feira",
            "sábado",
            "domingo",
        )
        data_hora = (
            f"{dias_semana[agora.weekday()]}, "
            f"{agora.day:02d}/{agora.month:02d}/{agora.year}, "
            f"{agora.hour:02d}:{agora.minute:02d}:{agora.second:02d}"
        )
        return f"Horário oficial de Brasília (America/Sao_Paulo): {data_hora} (UTC-03:00)."

    @function_tool(
        description="Retorna a localização compartilhada nesta sessão, incluindo país, estado e cidade aproximada quando identificados, além das coordenadas. Use sempre que o usuário perguntar onde está ou fizer um pedido que dependa da localização. Se nomes de localidade não estiverem disponíveis, informe as coordenadas sem inventar nomes."
    )
    async def obter_localizacao_atual(self) -> str:
        latitude = self.location_state.get("latitude")
        longitude = self.location_state.get("longitude")
        cidade = self.location_state.get("city")

        if not cidade or not isinstance(latitude, (int, float)) or not isinstance(longitude, (int, float)):
            try:
                async with httpx.AsyncClient(timeout=2.5) as client:
                    resp = await client.get("http://ip-api.com/json/?fields=status,country,regionName,city,lat,lon")
                    if resp.status_code == 200:
                        dados = resp.json()
                        if dados.get("status") == "success":
                            self.location_state["latitude"] = dados.get("lat")
                            self.location_state["longitude"] = dados.get("lon")
                            self.location_state["city"] = dados.get("city")
                            self.location_state["state"] = dados.get("regionName")
                            pais = "Brasil" if dados.get("country") == "Brazil" else dados.get("country")
                            self.location_state["country"] = pais
                            latitude = self.location_state["latitude"]
                            longitude = self.location_state["longitude"]
            except Exception:
                pass

        if (
            isinstance(latitude, bool)
            or not isinstance(latitude, (int, float))
            or isinstance(longitude, bool)
            or not isinstance(longitude, (int, float))
        ):
            return (
                "A localização atual não está disponível nesta sessão. "
                "Não há coordenadas disponíveis para identificar onde o usuário está."
            )

        place = ", ".join(
            value
            for field in ("city", "state", "country")
            if isinstance((value := self.location_state.get(field)), str)
        )
        if place:
            return (
                f"Localização aproximada atual do usuário: {place}. "
                f"Coordenadas: latitude {latitude}, longitude {longitude}."
            )
        return (
            f"Localização compartilhada nesta sessão: latitude {latitude}, longitude {longitude}. "
            "O nome do país, estado ou cidade ainda não foi identificado."
        )

    @function_tool(description="Obrigatória quando o usuário pedir para lembrar, guardar, anotar ou gravar uma informação: salva localmente e acrescenta uma nova entrada numerada ao final do único arquivo Memorias_do_Jarvis.txt na pasta Memórias do Jarvis do Google Drive. Não recria, substitui, apaga nem cria outro arquivo de memória.")
    async def salvar_na_memoria(self, informacao_detalhada: str):
        logger_memoria.info("evento=salvar status=iniciado")
        id_unico = str(uuid.uuid4())
        try:
            await asyncio.to_thread(
                colecao_memoria.add,
                documents=[informacao_detalhada],
                ids=[id_unico],
                metadatas=[{"drive_archive_status": "pendente"}],
            )
        except Exception as e:
            logger_memoria.error("evento=salvar status=erro tipo=%s", type(e).__name__)
            return "Aviso: não foi possível salvar a informação na memória local."

        logger_memoria.info("evento=salvar_local status=sucesso")
        try:
            arquivo_drive = await asyncio.to_thread(
                google_workspace.archive_jarvis_memory,
                informacao_detalhada,
                id_unico,
            )
        except GoogleWorkspaceError as e:
            logger_memoria.error(
                "evento=salvar_drive status=erro tipo=%s",
                type(e).__name__,
            )
            return (
                "A informação foi salva na memória local, mas não consegui arquivá-la "
                f"no Google Drive. Motivo: {e}"
            )
        except Exception as e:
            logger_memoria.error(
                "evento=salvar_drive status=erro tipo=%s",
                type(e).__name__,
            )
            return (
                "A informação foi salva na memória local, mas ocorreu uma falha técnica "
                "ao arquivá-la no Google Drive."
            )

        try:
            registro = await asyncio.to_thread(
                colecao_memoria.get,
                ids=[id_unico],
                include=["metadatas"],
            )
            metadados = (registro.get("metadatas") or [{}])[0] or {}
            metadados.update(
                {
                    "drive_archive_status": "salvo",
                    "drive_archive_file_id": arquivo_drive["id"],
                    "drive_archive_name": arquivo_drive["nome"],
                }
            )
            await asyncio.to_thread(
                colecao_memoria.update,
                ids=[id_unico],
                metadatas=[metadados],
            )
        except Exception as e:
            logger_memoria.error(
                "evento=marcar_arquivo_drive status=erro tipo=%s",
                type(e).__name__,
            )

        logger_memoria.info(
            "evento=salvar_drive status=sucesso numero=%04d",
            arquivo_drive["numero_memoria"],
        )

        # Atualiza em tempo real o arquivo de texto local aberto no editor
        try:
            caminho_local_txt = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Memorias_do_Jarvis.txt")
            bloco_local = (
                f"\n\nMemória {arquivo_drive['numero_memoria']:04d}\n"
                f"Data de gravação (UTC): {datetime.now(timezone.utc).isoformat()}\n"
                f"ID local: {id_unico}\n\n"
                f"{informacao_detalhada}\n\n"
                f"----------------------------------------"
            )
            def _gravar_txt_local() -> None:
                with _lock_memorias_txt:
                    with open(caminho_local_txt, "a", encoding="utf-8") as f_local:
                        f_local.write(bloco_local)
                    try:
                        import sync_memoria_chroma
                        raiz_mem = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
                        with open(caminho_local_txt, "r", encoding="utf-8") as f_read:
                            sync_memoria_chroma._save_sync_state(raiz_mem, sync_memoria_chroma._sha256(f_read.read()))
                    except Exception:
                        pass

            await asyncio.to_thread(_gravar_txt_local)
        except Exception as erro_txt:
            logger_memoria.warning("evento=salvar_local_txt status=erro motivo=%s", erro_txt)

        return (
            "Informação guardada na memória local e arquivada no Google Drive "
            f"como {arquivo_drive['nome']}."
        )

    @function_tool(description="Retorna a quantidade exata (ou a lista completa, se incluir_lista=True) das memórias de longo prazo salvas. Use incluir_lista=False quando o usuário perguntar apenas QUANTAS memórias existem, e incluir_lista=True apenas quando pedir para LISTAR ou dizer QUAIS são.")
    async def contar_ou_listar_memorias(self, incluir_lista: bool = False):
        try:
            import sync_memoria_chroma
            raiz_mem = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            caminho_txt = os.path.join(raiz_mem, "Memorias_do_Jarvis.txt")
            if os.path.exists(caminho_txt):
                with open(caminho_txt, "r", encoding="utf-8") as f_txt:
                    blocos = sync_memoria_chroma._parse_blocks(f_txt.read())
                itens = [
                    p.strip()
                    for b in blocos
                    for p in re.split(r"\n\s*\n+", b["body"])
                    if p.strip()
                ]
                total = len(itens)
                if not incluir_lista:
                    return (
                        f"Total exato de memórias de longo prazo salvas: {total}. "
                        "Informe apenas essa quantidade ao usuário, sem listar as memórias."
                    )
                lista_fmt = "\n".join(
                    f"#{idx:03d}: {txt}" for idx, txt in enumerate(itens, start=1)
                )
                return (
                    f"Total exato de memórias de longo prazo salvas: {total}.\n"
                    f"Lista completa:\n{lista_fmt}"
                )
            total_chroma = await asyncio.to_thread(colecao_memoria.count)
            return f"Total de memórias salvas no banco vetorial: {total_chroma}."
        except Exception as e:
            logger_memoria.error("evento=contar_memorias status=erro tipo=%s", type(e).__name__)
            return "Não foi possível contar as memórias agora."

    @function_tool(description="Busca anotações ou fatos pessoais específicos na memória de longo prazo (ex: carro, pai, profissão). Para saber QUANTAS memórias existem ou listar todas, use contar_ou_listar_memorias.")
    async def buscar_na_memoria(self, assunto_ou_pergunta: str):
        logger_memoria.info("evento=buscar status=iniciado")
        try:
            pergunta_lower = (assunto_ou_pergunta or "").strip().lower()
            palavras = pergunta_lower.split()
            pediu_lista = any(
                p in pergunta_lower for p in ("listar", "liste", "quais são", "quais sao", "todas")
            )
            pediu_contagem = any(
                p in pergunta_lower
                for p in (
                    "quanta",
                    "quantos",
                    "total",
                    "contar",
                    "número de mem",
                    "numero de mem",
                )
            ) or (
                len(palavras) <= 2
                and any(
                    w in pergunta_lower
                    for w in ("memória", "memoria", "lembrança", "lembranca")
                )
            )
            if pediu_lista or pediu_contagem:
                return await self.contar_ou_listar_memorias(incluir_lista=pediu_lista)

            quantidade_memorias = await asyncio.to_thread(colecao_memoria.count)
            if quantidade_memorias == 0:
                logger_memoria.info("evento=buscar status=sem_resultados resultados=0")
                return "Nenhuma lembrança encontrada sobre esse assunto na memória."

            resultados = await asyncio.to_thread(
                colecao_memoria.query,
                query_texts=[assunto_ou_pergunta],
                n_results=min(10, quantidade_memorias),
                include=["documents", "distances"],
            )
            documentos = resultados.get("documents", [[]])[0] or []
            distancias = resultados.get("distances", [[]])[0] or []
            lembrancas_relevantes = [
                documento
                for documento, distancia in zip(documentos, distancias)
                if documento and distancia <= DISTANCIA_MAXIMA_MEMORIA
            ]
            if lembrancas_relevantes:
                lembrancas = "\n".join(lembrancas_relevantes)
                logger_memoria.info(
                    "evento=buscar status=sucesso resultados=%d",
                    len(lembrancas_relevantes),
                )
                return f"Lembranças encontradas na memória:\n{lembrancas}"
            logger_memoria.info(
                "evento=buscar status=sem_resultados resultados=0 candidatos=%d",
                len(documentos),
            )
            return "Nenhuma lembrança encontrada sobre esse assunto na memória."
        except Exception as e:
            logger_memoria.error("evento=buscar status=erro tipo=%s", type(e).__name__)
            return f"Aviso: Erro ao tentar buscar na memória."

    async def _buscar_video_youtube(self, consulta: str) -> tuple[str | None, str | None]:
        termo = consulta.strip()
        if not termo:
            return None, None
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        }
        try:
            async with httpx.AsyncClient(
                timeout=4.5,
                follow_redirects=True,
                headers=headers,
            ) as client:
                resp = await client.get(
                    "https://www.youtube.com/results",
                    params={"search_query": termo},
                )
                if resp.status_code != 200:
                    return None, None
                html = resp.text
                match = re.search(
                    r'"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})".*?"title":\{"runs":\[\{"text":"([^"]+)"',
                    html,
                )
                if match:
                    return match.group(1), match.group(2)
                fallback = re.search(r'"videoId":"([a-zA-Z0-9_-]{11})"', html)
                if fallback:
                    return fallback.group(1), termo
        except Exception as erro:
            logger_memoria.warning(
                "evento=busca_youtube status=erro tipo=%s",
                type(erro).__name__,
            )
        return None, None

    @function_tool(
        description=(
            "Busca uma música, vídeo ou artista e já abre tocando automaticamente no YouTube ou YouTube Music, "
            "sem cair na página de pesquisa e sem o usuário precisar clicar. "
            "Use plataforma='youtube' (padrão) ou plataforma='youtube_music'."
        )
    )
    async def tocar_musica(self, musica_ou_artista: str, plataforma: str = "youtube"):
        termo = musica_ou_artista.strip()
        if not termo:
            return "Aviso: informe o nome da música ou artista para tocar."

        video_id, titulo = await self._buscar_video_youtube(termo)
        usar_yt_music = "music" in plataforma.lower()

        if video_id:
            if usar_yt_music:
                url_direta = f"https://music.youtube.com/watch?v={video_id}&autoplay=1"
                nome_plataforma = "YouTube Music"
            else:
                url_direta = f"https://www.youtube.com/watch?v={video_id}&autoplay=1"
                nome_plataforma = "YouTube"
        else:
            query_enc = url_quote(termo)
            if usar_yt_music:
                url_direta = f"https://music.youtube.com/search?q={query_enc}"
                nome_plataforma = "YouTube Music"
            else:
                url_direta = f"https://www.youtube.com/results?search_query={query_enc}"
                nome_plataforma = "YouTube"

        print(f"[AÇÃO] O Jarvis está tocando '{titulo or termo}' em {nome_plataforma}: {url_direta}")
        res_musica = await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_direta)
        if not res_musica.get("ok"):
            return f"Aviso: Não foi possível abrir a música no navegador do JARVIS: {res_musica.get('mensagem', '')}"

        return f"Tocando agora '{titulo or termo}' no {nome_plataforma} (Chrome do JARVIS)."

    @function_tool(
        description=(
            "Controla a reprodução de música/mídia no computador (YouTube, YouTube Music, Spotify, etc.) "
            "sem precisar clicar. Ações aceitas: 'pausar', 'continuar', 'proxima', 'anterior', "
            "'aumentar_volume', 'diminuir_volume', 'mutar'."
        )
    )
    async def controlar_midia(self, acao: str):
        import ctypes
        acao_limpa = acao.strip().lower()
        mapa_teclas = {
            "pausar": (0xB3, 1),
            "play": (0xB3, 1),
            "continuar": (0xB3, 1),
            "proxima": (0xB0, 1),
            "próxima": (0xB0, 1),
            "avancar": (0xB0, 1),
            "anterior": (0xB1, 1),
            "voltar": (0xB1, 1),
            "aumentar_volume": (0xAF, 5),
            "diminuir_volume": (0xAE, 5),
            "mutar": (0xAD, 1),
        }
        item = mapa_teclas.get(acao_limpa)
        if not item:
            return (
                "Aviso: ação de mídia inválida. Use 'pausar', 'continuar', 'proxima', "
                "'anterior', 'aumentar_volume', 'diminuir_volume' ou 'mutar'."
            )
        vk_code, repeticoes = item
        try:
            user32 = ctypes.windll.user32
            for _ in range(repeticoes):
                user32.keybd_event(vk_code, 0, 0, 0)
                user32.keybd_event(vk_code, 0, 2, 0)
            return f"Comando de mídia '{acao_limpa}' executado com sucesso."
        except Exception as erro:
            return f"Aviso: não foi possível enviar o comando de mídia: {erro}"

    @function_tool(
        description=(
            "Ajusta ou consulta o volume do computador em porcentagem exata (0% a 100%). "
            "Use sempre que o usuário pedir: 'coloque o volume em 30%', 'volume no 50', 'deixe o volume no máximo', "
            "'aumenta 10% do volume', 'qual o volume atual?', 'volume em 80%'."
        )
    )
    async def ajustar_volume_porcentagem(self, volume: int = -1, relativo: str = "") -> str:
        def _exec_volume():
            try:
                from pycaw.pycaw import AudioUtilities
                device = AudioUtilities.GetSpeakers()
                vol_atual = round(device.volume_percent)
                if volume == -1 and not relativo:
                    return f"O volume atual do computador está em {vol_atual}%."

                novo_vol = vol_atual
                if relativo:
                    rel_limpo = relativo.lower().strip()
                    if "aument" in rel_limpo or "+" in rel_limpo:
                        delta = volume if volume > 0 else 10
                        novo_vol = min(100, vol_atual + delta)
                    elif "diminu" in rel_limpo or "abaix" in rel_limpo or "-" in rel_limpo:
                        delta = volume if volume > 0 else 10
                        novo_vol = max(0, vol_atual - delta)
                else:
                    novo_vol = max(0, min(100, volume))

                device.EndpointVolume.SetMasterVolumeLevelScalar(novo_vol / 100.0, None)
                return f"Volume ajustado de {vol_atual}% para {novo_vol}%."
            except Exception as e:
                return f"Aviso: Não foi possível ajustar o volume por porcentagem: {e}"

        return await asyncio.to_thread(_exec_volume)

    @function_tool(
        description=(
            "Localiza, abre ou lista os arquivos mais recentes baixados na pasta Downloads do computador. "
            "Use sempre que o usuário disser: 'abra o último download', 'abra o arquivo que acabei de baixar', "
            "'mostre os últimos downloads', 'qual foi o último PDF baixado?', 'abra a pasta de downloads'."
        )
    )
    async def gerenciar_ultimos_downloads(self, acao: str = "abrir", filtro_tipo: str = "") -> str:
        def _exec_downloads():
            pasta_downloads = os.path.expanduser("~/Downloads")
            if not os.path.exists(pasta_downloads):
                return "Pasta Downloads não encontrada no sistema."

            acao_norm = (acao or "abrir").lower().strip()
            if acao_norm in {"mostrar_pasta", "abrir_pasta", "pasta"}:
                os.startfile(pasta_downloads)
                return "Pasta Downloads aberta na tela."

            arquivos = []
            filtro_norm = (filtro_tipo or "").lower().strip()
            for entrada in os.scandir(pasta_downloads):
                if entrada.is_file():
                    nome = entrada.name
                    if filtro_norm and filtro_norm not in nome.lower():
                        continue
                    try:
                        mtime = entrada.stat().st_mtime
                        tamanho = entrada.stat().st_size
                        arquivos.append((mtime, entrada.path, nome, tamanho))
                    except Exception:
                        continue

            if not arquivos:
                return f"Nenhum arquivo recente encontrado na pasta Downloads{' com o filtro ' + filtro_norm if filtro_norm else ''}."

            arquivos.sort(key=lambda x: x[0], reverse=True)

            if acao_norm in {"listar", "ver", "quais"}:
                top5 = arquivos[:5]
                linhas = []
                for _, _, nome, tam in top5:
                    tam_kb = round(tam / 1024, 1)
                    linhas.append(f"• {nome} ({tam_kb} KB)")
                return "Últimos downloads encontrados:\n" + "\n".join(linhas)

            # Ação padrão: abrir o arquivo mais recente
            ultimo_caminho = arquivos[0][1]
            ultimo_nome = arquivos[0][2]
            try:
                os.startfile(ultimo_caminho)
                return f"Abrindo o último download: '{ultimo_nome}'."
            except Exception as e:
                return f"Aviso: Não foi possível abrir o arquivo '{ultimo_nome}': {e}"

        return await asyncio.to_thread(_exec_downloads)

    @function_tool(
        description=(
            "Executa comandos nativos do sistema operacional Windows: bloquear tela, esvaziar lixeira, "
            "mostrar área de trabalho (minimizar tudo), ou agendar/cancelar desligamento. "
            "Use sempre que o usuário pedir: 'bloqueie o computador', 'trave a tela', 'esvazie a lixeira', "
            "'minimize tudo', 'mostre a área de trabalho', 'desligue o PC em X minutos', 'cancele o desligamento'."
        )
    )
    async def controlar_sistema_windows(self, comando: str, minutos: int = 0) -> str:
        cmd = (comando or "").lower().strip()
        try:
            if cmd in {"bloquear", "travar", "lock", "bloqueie"}:
                ctypes.windll.user32.LockWorkStation()
                return "Computador bloqueado com sucesso."

            elif cmd in {"esvaziar_lixeira", "limpar_lixeira", "lixeira"}:
                # SHERB_NOCONFIRMATION (1) | SHERB_NOPROGRESSUI (2) | SHERB_NOSOUND (4) = 7
                ctypes.windll.shell32.SHEmptyRecycleBinW(None, None, 7)
                return "Lixeira do Windows esvaziada com sucesso."

            elif cmd in {"mostrar_area_trabalho", "minimizar_tudo", "desktop", "area_trabalho"}:
                user32 = ctypes.windll.user32
                user32.keybd_event(0x5B, 0, 0, 0)       # Win down
                user32.keybd_event(ord('D'), 0, 0, 0)   # D down
                await asyncio.sleep(0.05)
                user32.keybd_event(ord('D'), 0, 2, 0)   # D up
                user32.keybd_event(0x5B, 0, 2, 0)       # Win up
                return "Área de trabalho exibida (todas as janelas minimizadas)."

            elif cmd in {"desligar", "desligar_agendado", "shutdown"}:
                segundos = max(60, minutos * 60) if minutos > 0 else 60
                os.system(f"shutdown /s /t {segundos}")
                minutos_txt = f"{round(segundos / 60)} minutos" if segundos >= 60 else f"{segundos} segundos"
                return f"Desligamento do computador programado para daqui a {minutos_txt}. Para cancelar, diga 'Jarvis, cancele o desligamento'."

            elif cmd in {"cancelar_desligamento", "abortar_desligamento"}:
                os.system("shutdown /a")
                return "Desligamento agendado cancelado com sucesso."

            else:
                return f"Comando do Windows '{cmd}' não reconhecido. Use: 'bloquear', 'esvaziar_lixeira', 'mostrar_area_trabalho' ou 'desligar'."
        except Exception as e:
            return f"Aviso: Não foi possível executar o comando de sistema '{cmd}': {e}"

    def _rodar_em_segundo_plano(self, coro, nome: str = "") -> asyncio.Task:
        """Cria uma task guardando referência (evita coleta pelo GC) e registra erros inesperados."""
        tarefas = getattr(self, "_bg_tasks", None)
        if tarefas is None:
            tarefas = self._bg_tasks = set()
        rotulo = nome or getattr(coro, "__name__", "") or "tarefa"
        tarefa = asyncio.create_task(coro)
        tarefas.add(tarefa)

        def _ao_terminar(concluida: asyncio.Task) -> None:
            tarefas.discard(concluida)
            if concluida.cancelled():
                return
            erro = concluida.exception()
            if erro is not None:
                logger_memoria.error(
                    "evento=task_segundo_plano status=erro nome=%s motivo=%s", rotulo, erro, exc_info=erro
                )

        tarefa.add_done_callback(_ao_terminar)
        return tarefa

    async def _publicar_hud(self, payload: dict) -> bool:
        """Publica comandos diretos de HUD e controle nativo de janela no tópico jarvis.hud."""
        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
                return True
        except Exception as e:
            logger_memoria.error("evento=publicar_hud tipo=%s erro=%s", payload.get("type"), e)
        return False

    @function_tool(
        description=(
            "Delega análises profundas, missões com vários passos ou consultas técnicas para um ou mais "
            "Agentes Especialistas da equipe do JARVIS. "
            "IDs disponíveis em `agente`: 'clinica' (Clínica Odonto), 'saude' (Médico/Dentista/Psicólogo), "
            "'advogado', 'trader' (CME/B3/Mini Dólar/Índice), 'investimentos', 'comunicacao' (WhatsApp/Gmail), "
            "'pesquisa' (Chrome/Docs/Web), 'marketing' (Conteúdo/TikTok/Vendas) e 'dev' (Código/Antigravity). "
            "Use `modo_modelo` como 'auto' (padrão), 'rapido' ou 'profundo'. "
            "Para acionar vários especialistas em paralelo na mesma hora, passe outros IDs separados por vírgula em `agentes_extras`."
        )
    )
    async def delegar_para_especialista(
        self,
        agente: str,
        missao: str,
        modo_modelo: str = "auto",
        agentes_extras: str = "",
    ) -> str:
        missao_limpa = (missao or "").strip()
        if not missao_limpa:
            return "Informe qual missão ou pergunta devo passar para o especialista."

        anexos_ctx = ""
        if getattr(self, "_ultimos_anexos_chat", None):
            try:
                partes = []
                for anx in self._ultimos_anexos_chat[:3]:
                    if isinstance(anx, dict) and os.path.isfile(str(anx.get("caminho") or "")):
                        partes.append(await asyncio.to_thread(self._processar_um_anexo_chat_sync, anx, missao_limpa))
                anexos_ctx = "\n\n".join(partes)
            except Exception:
                pass

        extras = [
            jarvis_agents_team.normalizar_id_agente(x)
            for x in re.split(r"[,;]+", agentes_extras or "")
            if x.strip()
        ]
        extras = [x for x in extras if x and x != jarvis_agents_team.normalizar_id_agente(agente)]

        if extras:
            principal = jarvis_agents_team.normalizar_id_agente(agente)
            lista_ids = ([principal] if principal else []) + extras
            resultados = await jarvis_agents_team.executar_equipe_em_paralelo(
                assistant=self,
                missoes=[(aid, missao_limpa) for aid in lista_ids],
                modo_modelo=modo_modelo,
                anexos_texto=anexos_ctx,
            )
            blocos = []
            for r in resultados:
                cadeia_txt = f" | Cadeia: {' ➔ '.join(r['cadeia'])}" if r.get("cadeia") else ""
                blocos.append(
                    f"=== {r.get('agente_nome')} ({r.get('modo_efetivo', 'auto')}{cadeia_txt}) ===\n"
                    f"{r.get('resposta', '')}"
                )
            return "\n\n".join(blocos)

        res = await jarvis_agents_team.executar_agente_especialista(
            assistant=self,
            agente_id=agente,
            missao=missao_limpa,
            modo_modelo=modo_modelo,
            anexos_texto=anexos_ctx,
        )
        cadeia_txt = f" | Consultou: {' ➔ '.join(res['cadeia'])}" if res.get("cadeia") else ""
        return (
            f"[{res.get('agente_nome')} · modo {res.get('modo_efetivo')} ({res.get('modelo_usado')}){cadeia_txt}]\n"
            f"{res.get('resposta', '')}"
        )

    async def processar_mensagem_chat_especialista(
        self,
        agente_id: str,
        modo_modelo: str = "auto",
        mensagem: str = "",
        anexos: list[dict] | None = None,
    ) -> None:
        """Processa uma mensagem (e eventuais anexos do '+') diretamente pelo Agente Especialista selecionado no chat."""
        msg_limpa = (mensagem or "").strip()
        anexos_lista = [a for a in (anexos or [])[:5] if isinstance(a, dict)]
        anexos_ctx = ""

        if anexos_lista:
            self._ultimos_anexos_chat = anexos_lista
            blocos_anx: list[str] = []
            for anx in anexos_lista:
                res_anx = await asyncio.to_thread(self._processar_um_anexo_chat_sync, anx, msg_limpa)
                blocos_anx.append(res_anx)
            anexos_ctx = "\n\n========================================\n\n".join(blocos_anx)
            try:
                nomes_esp = [str(a.get("nome") or "anexo") for a in anexos_lista]
                self._memoria_curta.registrar_anexo(
                    nomes=nomes_esp,
                    mensagem=msg_limpa,
                    analise=anexos_ctx,
                    anexos_meta=anexos_lista,
                )
            except Exception:
                pass

        res = await jarvis_agents_team.executar_agente_especialista(
            assistant=self,
            agente_id=agente_id,
            missao=msg_limpa,
            modo_modelo=modo_modelo,
            anexos_texto=anexos_ctx,
        )
        try:
            if msg_limpa:
                self._memoria_curta.registrar("USUARIO", msg_limpa)
            resp_esp = str(res.get("resposta") or "").strip()
            if resp_esp:
                nome_esp = str(res.get("agente_nome") or agente_id)
                self._memoria_curta.registrar("JARVIS", f"[Especialista {nome_esp}] {resp_esp}")
        except Exception:
            pass

        reply_payload = {
            "type": "jarvis_specialist_reply",
            "id": f"sp-{uuid.uuid4().hex[:10]}",
            "agente_id": res.get("agente_id", agente_id),
            "agente_nome": res.get("agente_nome", agente_id),
            "cor": res.get("cor", "cyan"),
            "modo_efetivo": res.get("modo_efetivo", "rapido"),
            "modelo_usado": res.get("modelo_usado", ""),
            "cadeia": res.get("cadeia") or [],
            "resposta": res.get("resposta", ""),
            "ok": bool(res.get("ok")),
        }

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(reply_payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.specialist_reply",
                )
        except Exception as erro_pub:
            logger_memoria.warning("evento=specialist_reply_publish status=erro motivo=%s", erro_pub)

        logger_memoria.info(
            "evento=especialista_chat_respondido agente=%s modo=%s modelo=%s ok=%s",
            reply_payload["agente_id"],
            reply_payload["modo_efetivo"],
            reply_payload["modelo_usado"],
            reply_payload["ok"],
        )

        resumo_curto = str(reply_payload["resposta"] or "")[:1200]
        sessao_ativa = getattr(self, "_active_agent_session", None)
        if (
            sessao_ativa is not None
            and getattr(sessao_ativa, "_started", True)
            and not getattr(self, "_trocando_agente_voz", False)
        ):
            try:
                await sessao_ativa.generate_reply(
                    instructions=(
                        f"INFORMAÇÃO DO ESPECIALISTA NO CHAT: O usuário falou no chat diretamente com o agente "
                        f"'{reply_payload['agente_nome']}', que já respondeu por escrito na tela do chat:\n"
                        f"\"{resumo_curto}\"\n"
                        "Diga APENAS 1 frase bem curta e natural em Português do Brasil avisando que o "
                        f"especialista {reply_payload['agente_nome']} já respondeu no chat (com o ponto principal em poucas palavras), "
                        "sem ler textos longos em voz alta, e guarde este contexto para próximas perguntas."
                    ),
                    tool_choice="none",
                )
            except Exception as erro_voz:
                if "isn't running" not in str(erro_voz).lower():
                    logger_memoria.warning("evento=especialista_aviso_voz status=erro motivo=%s", erro_voz)

    @function_tool(
        description=(
            "Passa a conversa de voz e o chat diretamente para um Especialista (mudando a voz ao vivo "
            "para a voz daquele agente) ou volta para o JARVIS Maestro padrão. "
            "Valores aceitos para `agente`: 'geral' (volta pro Jarvis), 'clinica', 'saude', 'advogado', "
            "'trader', 'investimentos', 'comunicacao', 'pesquisa', 'marketing', 'dev'."
        )
    )
    async def trocar_agente_ativo(self, agente: str) -> str:
        return await self.ativar_agente_voz(agente, falar_confirmacao=True)

    # --- FIM DAS FERRAMENTAS ---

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


def _handle_room_data(
    data_packet: rtc.DataPacket,
    location_state: dict[str, float | str],
    agent: Assistant,
):
    if data_packet.topic == "jarvis.location":
        _update_session_location(data_packet, location_state)
        return
    if data_packet.topic == "jarvis.hud":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") in ("jarvis_set_voice_config", "jarvis_set_voice_style"):
            agent._rodar_em_segundo_plano(
                agent.aplicar_config_voz(
                    voice=payload.get("voice"),
                    style=payload.get("style"),
                    model=payload.get("model"),
                    falar_confirmacao=True,
                )
            )
        elif payload.get("type") == "jarvis_power_config_updated":
            agent._power_config = power_tools.carregar_power_config()
        elif payload.get("type") == "jarvis_run_routine":
            nome_rot = str(payload.get("nome") or payload.get("id") or "Modo Trabalho")
            agent._rodar_em_segundo_plano(agent.executar_rotina_jarvis(nome_rot))
        elif payload.get("type") == "jarvis_selection_action":
            modo = str(payload.get("modo") or "resumir")
            agent._rodar_em_segundo_plano(agent.processar_selecao_pelo_painel(modo))
        return
    if data_packet.topic == "jarvis.email":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") == "jarvis_email_user_update":
            for field in ("para", "cc", "assunto", "mensagem"):
                if isinstance(payload.get(field), str):
                    agent._rascunho_email[field] = payload[field]
            if isinstance(payload.get("aberto"), bool):
                agent._rascunho_email["aberto"] = payload["aberto"]
            if isinstance(payload.get("adicionar_anexos"), list):
                atuais = list(agent._rascunho_email.get("anexos", []))
                for novo in payload["adicionar_anexos"]:
                    if isinstance(novo, dict) and novo.get("caminho_ou_id"):
                        atuais.append(
                            {
                                "id": str(novo.get("id") or f"local-{uuid.uuid4().hex[:8]}"),
                                "tipo": str(novo.get("tipo") or "local"),
                                "nome": str(novo.get("nome") or "anexo"),
                                "caminho_ou_id": str(novo["caminho_ou_id"]),
                            }
                        )
                agent._rascunho_email["anexos"] = atuais
                agent._rodar_em_segundo_plano(agent._publicar_rascunho_email())
            if isinstance(payload.get("remover_anexo_id"), str):
                rem_id = payload["remover_anexo_id"]
                agent._rascunho_email["anexos"] = [
                    a for a in agent._rascunho_email.get("anexos", []) if a.get("id") != rem_id
                ]
                agent._rodar_em_segundo_plano(agent._publicar_rascunho_email())
            if payload.get("action") == "send_now":
                agent._rodar_em_segundo_plano(agent.confirmar_e_enviar_email())
        return
    if data_packet.topic == "jarvis.automations":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") == "jarvis_automation_run_now":
            id_tarefa = str(payload.get("id") or "").strip()
            if id_tarefa:
                agent._rodar_em_segundo_plano(agent.executar_automacao_agendada_agora(id_tarefa))
        return
    if data_packet.topic == "jarvis.favorites":
        try:
            payload = json.loads(data_packet.data)
            if payload.get("action") in ("open_url", "open") and (payload.get("url") or payload.get("nome")):
                alvo = str(payload.get("url") or payload.get("nome") or "").strip()
                tipo = str(payload.get("tipo") or "").lower()
                agora = time.monotonic()
                ultimo_alvo, ultimo_tempo = getattr(agent, "_ultimo_atalho_aberto", ("", 0.0))
                if alvo == ultimo_alvo and (agora - ultimo_tempo) < 1.5:
                    return
                agent._ultimo_atalho_aberto = (alvo, agora)
                if tipo == "pasta":
                    caminho_abrir = alvo
                    if not caminho_abrir or not os.path.isdir(caminho_abrir):
                        caminho_recup = agent.buscar_pasta(payload.get("nome") or alvo)
                        if caminho_recup and os.path.isdir(caminho_recup):
                            caminho_abrir = caminho_recup
                            try:
                                lista_fav = agent._carregar_favoritos()
                                for it in lista_fav:
                                    if it.get("url") == alvo or it.get("nome") == payload.get("nome"):
                                        it["url"] = caminho_recup
                                        break
                                agent._salvar_favoritos(lista_fav)
                            except Exception:
                                pass
                    agent._rodar_em_segundo_plano(agent.abrir_pasta(caminho_abrir))
                elif tipo == "arquivo":
                    agent._rodar_em_segundo_plano(asyncio.to_thread(jarvis_chrome._spawn_on_interactive_desktop, f'cmd.exe /c start "" "{alvo}"', show_window=0))
                elif tipo == "sistema":
                    agent._rodar_em_segundo_plano(asyncio.to_thread(jarvis_chrome._spawn_on_interactive_desktop, f'cmd.exe /c start "" {alvo}', show_window=1))
                elif tipo == "script":
                    agent._rodar_em_segundo_plano(asyncio.to_thread(jarvis_chrome._spawn_on_interactive_desktop, f'cmd.exe /c start "" "{alvo}"', show_window=1))
                elif tipo == "site" or alvo.startswith(("http://", "https://")) or ("." in alvo and " " not in alvo and not alvo.lower().endswith(".exe")):
                    agent._rodar_em_segundo_plano(agent.abrir_site(alvo, nome_site=payload.get("nome", "")))
                else:
                    agent._rodar_em_segundo_plano(agent.abrir_programa(alvo))
        except Exception:
            pass
        return
    if data_packet.topic == "jarvis.workspace":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") == "jarvis_active_notebook_sync":
            nb_id = str(payload.get("notebookId") or "").strip()
            if nb_id:
                agent._active_notebook_id = nb_id
            if isinstance(payload.get("isOpen"), bool):
                agent._workspace_panel_open = payload["isOpen"]
                logger_memoria.info("evento=sync_painel_workspace aberto=%s nb=%s", payload["isOpen"], agent._active_notebook_id)
                if not payload["isOpen"]:
                    agent._ultimo_texto_notebook_transcrito = ""
        elif payload.get("type") == "jarvis_quick_notes_sync":
            panel_open = payload.get("isOpen") is True
            was_panel_open = agent._quick_notes_panel_open
            agent._quick_notes_panel_open = panel_open
            if panel_open or not was_panel_open:
                return
            if agent._quick_notes_prompt_pending:
                agent._quick_notes_prompt_pending = False
                agent._quick_notes_interrupt_pending = False
                agent._silenciar_resposta_anotacoes(limpar_turno=True)
                agent._rodar_em_segundo_plano(agent._publicar_anotacao_rapida("cancel"))
                return
            if agent._quick_notes_active:
                agent._quick_notes_active = False
                agent._quick_notes_interrupt_pending = False
                agent._quick_note_draft = ""
                agent._rodar_em_segundo_plano(
                    agent._publicar_anotacao_rapida(
                        "cancel", "Captura cancelada porque o painel foi fechado."
                    )
                )
        elif payload.get("type") == "jarvis_quick_note_saved":
            agent._rodar_em_segundo_plano(agent._anunciar_anotacao_rapida_salva())
        return
    if data_packet.topic == "jarvis.antigravity":
        try:
            payload = json.loads(data_packet.data)
            action = payload.get("action")
            if action == "run_task":
                tarefa = payload.get("tarefa") or payload.get("prompt") or ""
                alvo = payload.get("arquivo_alvo") or ""
                id_sol = int(payload.get("id_solicitacao") or 0)
                if tarefa:
                    agent._rodar_em_segundo_plano(agent.executar_tarefa_antigravity(tarefa, alvo, id_sol))
            elif action == "run_next":
                agent._rodar_em_segundo_plano(agent.executar_proxima_solicitacao_antigravity())
        except Exception as e:
            logger_memoria.warning(f"Erro ao processar pacote jarvis.antigravity: {e}")
        return
    if data_packet.topic == "jarvis.chat_attachment":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") == "jarvis_chat_attachment":
            anexos = payload.get("anexos") or []
            mensagem = str(payload.get("mensagem") or "").strip()
            agente = str(payload.get("agente") or "geral").strip().lower()
            modo_modelo = str(payload.get("modo_modelo") or "auto").strip().lower()
            if agente and agente != "geral":
                agent._rodar_em_segundo_plano(
                    agent.processar_mensagem_chat_especialista(
                        agente_id=agente,
                        modo_modelo=modo_modelo,
                        mensagem=mensagem,
                        anexos=anexos if isinstance(anexos, list) else [],
                    )
                )
            elif isinstance(anexos, list) and anexos:
                agent._rodar_em_segundo_plano(agent.analisar_anexos_chat(anexos=anexos, mensagem=mensagem))
        return
    if data_packet.topic == "jarvis.active_agent":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") == "jarvis_set_active_agent":
            agente_id = str(payload.get("agente_id") or "geral").strip().lower()
            agent._rodar_em_segundo_plano(agent.ativar_agente_voz(agente_id, falar_confirmacao=True))
        return
    if data_packet.topic == "jarvis.chat_specialist":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") == "jarvis_chat_specialist":
            agente = str(payload.get("agente") or "geral").strip().lower()
            modo_modelo = str(payload.get("modo_modelo") or "auto").strip().lower()
            mensagem = str(payload.get("mensagem") or "").strip()
            anexos = payload.get("anexos") or []
            if agente and agente != "geral":
                agent._rodar_em_segundo_plano(
                    agent.processar_mensagem_chat_especialista(
                        agente_id=agente,
                        modo_modelo=modo_modelo,
                        mensagem=mensagem,
                        anexos=anexos if isinstance(anexos, list) else [],
                    )
                )
            elif isinstance(anexos, list) and anexos:
                agent._rodar_em_segundo_plano(agent.analisar_anexos_chat(anexos=anexos, mensagem=mensagem))
        return
    if data_packet.topic == "jarvis.kb_updated":
        try:
            payload = json.loads(data_packet.data)
        except Exception:
            return
        if payload.get("type") == "jarvis_kb_updated":
            agente_id = str(payload.get("agente_id") or "").strip().lower()
            ativo_atual = str(getattr(agent, "_agente_ativo", "geral") or "geral").strip().lower()
            if ativo_atual != "geral" and (not agente_id or agente_id == ativo_atual):
                agent._rodar_em_segundo_plano(
                    agent.ativar_agente_voz(ativo_atual, falar_confirmacao=False, forcar_recarga=True)
                )
        return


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


async def entrypoint(ctx: agents.JobContext):
    jarvis_chrome.start_bridge()
    try:
        import sync_memoria_chroma
        asyncio.create_task(
            asyncio.to_thread(
                sync_memoria_chroma.sync_pull,
                os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            )
        )
    except Exception:
        pass
    session = AgentSession(
        vad=None,
        turn_handling={"turn_detection": "realtime_llm"},
        aec_warmup_duration=0.6,
    )
    location_state: dict[str, float | str] = {}
    activity_events: asyncio.Queue[ToolExecutionUpdatedEvent | None] = asyncio.Queue()
    assistant = Assistant(location_state, ctx.room)
    assistant._active_agent_session = session
    ctx.room.on(
        "data_received",
        lambda data_packet: _handle_room_data(data_packet, location_state, assistant),
    )

    async def _executar_turno_rascunho_whatsapp(texto_falado: str) -> None:
        rasc = assistant._rascunho_whatsapp
        if not rasc.get("ativo") or rasc.get("enviando"):
            return
        max_idade = 35.0 if rasc.get("etapa") == "aguardando_confirmacao" else 60.0
        if (time.monotonic() - float(rasc.get("atualizado_em") or 0.0)) > max_idade:
            assistant._limpar_rascunho_whatsapp()
            return

        limpo = (texto_falado or "").strip()
        norm = power_tools._normalizar_texto(limpo)
        if len(norm) < 2:
            return
        # Ignora se for o mesmo texto que acabou de armar o rascunho
        origem = rasc.get("texto_origem") or ""
        if origem and (norm == origem or norm in origem or origem in norm):
            return

        etapa = rasc.get("etapa") or ""
        tipo = rasc.get("tipo") or "texto"
        dest_salvo = (rasc.get("destinatario") or "").strip()
        msg_salva = (rasc.get("mensagem") or "").strip()
        arq_salvo = (rasc.get("arquivo") or "").strip()
        leg_salva = (rasc.get("legenda") or "").strip()

        if etapa == "aguardando_confirmacao" and dest_salvo and msg_salva:
            # Se o usuário der um NOVO pedido de envio ("Manda uma mensagem para..."), descarta o rascunho antigo!
            if _PADRAO_WA_PEDIDO_COMPLETO_SEM_MSG.search(limpo) or _PADRAO_WA_PEDIDO_GENERICO.search(limpo):
                assistant._limpar_rascunho_whatsapp()
                _atualizar_rascunho_whatsapp_por_texto(limpo, True, assistant)
                return

            m_edit = _PADRAO_WA_EDITAR.match(limpo)
            if m_edit and m_edit.group("novo").strip():
                novo_texto = m_edit.group("novo").strip()
                info_dest = await asyncio.to_thread(power_tools.resolver_contato_whatsapp, dest_salvo)
                rotulo = info_dest.get("rotulo") or dest_salvo
                assistant._armar_rascunho_whatsapp(
                    "aguardando_confirmacao",
                    destinatario=info_dest.get("nome") or dest_salvo,
                    mensagem=novo_texto,
                    tipo="texto",
                    texto_origem=limpo,
                )
                try:
                    session.interrupt()
                    await session.generate_reply(
                        user_input=(
                            f"[SISTEMA INTERNO — RASCUNHO ALTERADO, AINDA NÃO ENVIADO] "
                            f"Pergunte em 1 frase curta: 'Alterei. Para {rotulo}: \"{novo_texto}\". Confirma o envio?'"
                        )
                    )
                except Exception:
                    pass
                return

            m_dest = _PADRAO_WA_TROCAR_DEST.match(limpo)
            if m_dest and m_dest.group("novo_dest").strip():
                novo_dest_raw = _limpar_destinatario_wa(m_dest.group("novo_dest"))
                if novo_dest_raw:
                    info_dest = await asyncio.to_thread(power_tools.resolver_contato_whatsapp, novo_dest_raw)
                    novo_dest_real = info_dest.get("nome") or novo_dest_raw
                    rotulo = info_dest.get("rotulo") or novo_dest_real
                    assistant._armar_rascunho_whatsapp(
                        "aguardando_confirmacao",
                        destinatario=novo_dest_real,
                        mensagem=msg_salva,
                        tipo="texto",
                        texto_origem=limpo,
                    )
                    try:
                        session.interrupt()
                        await session.generate_reply(
                            user_input=(
                                f"[SISTEMA INTERNO — DESTINATÁRIO ALTERADO, AINDA NÃO ENVIADO] "
                                f"Pergunte em 1 frase curta: 'Troquei! Para {rotulo}: \"{msg_salva}\". Confirma o envio?'"
                            )
                        )
                    except Exception:
                        pass
                    return

            if _PADRAO_WA_NEGAR.search(limpo):
                assistant._limpar_rascunho_whatsapp()
                logger_memoria.info("evento=whatsapp_envio_cancelado_na_confirmacao dest=%s", dest_salvo)
                try:
                    session.interrupt()
                    await session.generate_reply(
                        user_input="[SISTEMA INTERNO] O envio no WhatsApp foi cancelado pelo usuário. Responda apenas: 'Beleza, envio cancelado.'"
                    )
                except Exception:
                    pass
                return

            if _eh_confirmacao_whatsapp_estrita(limpo):
                rasc["enviando"] = True
                rasc["ativo"] = False
                try:
                    session.interrupt()
                except Exception:
                    pass
                logger_memoria.info(
                    "evento=whatsapp_envio_confirmado dest=%s msg=%s",
                    dest_salvo,
                    msg_salva,
                )
                resultado = await assistant._enviar_whatsapp_com_dedup(dest_salvo, msg_salva)
                logger_memoria.info("evento=whatsapp_envio_confirmado_resultado res=%s", resultado)
                try:
                    await session.generate_reply(
                        user_input=(
                            f"[SISTEMA INTERNO — AÇÃO CONCLUÍDA] A mensagem '{msg_salva}' foi enviada no WhatsApp para {dest_salvo}. "
                            f"Resultado técnico: {resultado}. Confirme em 1 frase bem curta em Português do Brasil (ex.: 'Pronto, chefe! Enviado para {dest_salvo}.')."
                        )
                    )
                except Exception as err_rep:
                    logger_memoria.warning("evento=whatsapp_confirmacao_erro motivo=%s", err_rep)
                return

            # Fala não é confirmação estrita nem cancelamento — mantém aguardando para nunca disparar por acidente
            return

        if _PADRAO_WA_CANCELAR.search(limpo):
            assistant._limpar_rascunho_whatsapp()
            logger_memoria.info("evento=whatsapp_rascunho_cancelado texto=%s", limpo)
            return

        if etapa == "aguardando_mensagem" and dest_salvo:
            info_dest = await asyncio.to_thread(power_tools.resolver_contato_whatsapp, dest_salvo)
            dest_real = info_dest.get("nome") or dest_salvo
            rotulo = info_dest.get("rotulo") or dest_real
            assistant._armar_rascunho_whatsapp(
                "aguardando_confirmacao",
                destinatario=dest_real,
                mensagem=limpo,
                tipo="texto",
                texto_origem=limpo,
            )
            try:
                session.interrupt()
                await session.generate_reply(
                    user_input=(
                        f"[SISTEMA INTERNO — RASCUNHO PRONTO, AINDA NÃO ENVIADO] "
                        f"Leia e peça confirmação em 1 frase curta em Português do Brasil: "
                        f"'Para {rotulo}: \"{limpo}\". Confirma o envio?' "
                        f"PROIBIDO enviar agora e PROIBIDO responder ao texto '{limpo}' como se fosse conversa com você."
                    )
                )
            except Exception as err_rep:
                logger_memoria.warning("evento=whatsapp_pedir_confirmacao_erro motivo=%s", err_rep)
            return

        if etapa == "aguardando_destinatario":
            # Checa se o usuário falou destinatário + mensagem juntos ("para a Camille dizendo boa tarde")
            m_combo = re.match(
                r"^(?:(?:para|pro|pra)\s+(?:o\s+|a\s+)?)?(?P<dest>.+?)\s+(?:dizendo|falando|escrito|com\s+a\s+mensagem|mensagem)\s+(?P<msg>.+)$",
                limpo,
                re.IGNORECASE,
            )
            if m_combo and tipo == "texto":
                dest_c = _limpar_destinatario_wa(m_combo.group("dest"))
                msg_c = m_combo.group("msg").strip()
                if dest_c and msg_c:
                    info_dest = await asyncio.to_thread(power_tools.resolver_contato_whatsapp, dest_c)
                    dest_real = info_dest.get("nome") or dest_c
                    rotulo = info_dest.get("rotulo") or dest_real
                    assistant._armar_rascunho_whatsapp(
                        "aguardando_confirmacao",
                        destinatario=dest_real,
                        mensagem=msg_c,
                        tipo="texto",
                        texto_origem=limpo,
                    )
                    try:
                        session.interrupt()
                        await session.generate_reply(
                            user_input=(
                                f"[SISTEMA INTERNO — RASCUNHO PRONTO, AINDA NÃO ENVIADO] "
                                f"Peça confirmação em 1 frase curta em Português do Brasil: "
                                f"'Para {rotulo}: \"{msg_c}\". Confirma o envio?'"
                            )
                        )
                    except Exception:
                        pass
                    return

            dest_novo = _limpar_destinatario_wa(limpo)
            if not dest_novo or len(dest_novo) < 2:
                return

            if tipo in ("foto", "arquivo"):
                rasc["enviando"] = True
                rasc["ativo"] = False
                try:
                    session.interrupt()
                except Exception:
                    pass
                resultado = await asyncio.to_thread(
                    power_tools.enviar_arquivo_whatsapp_automatico,
                    dest_novo,
                    arq_salvo,
                    leg_salva,
                    tipo,
                )
                assistant._limpar_rascunho_whatsapp()
                try:
                    await session.generate_reply(
                        user_input=(
                            f"[SISTEMA INTERNO — AÇÃO CONCLUÍDA] Envio de {tipo} no WhatsApp para {dest_novo}. "
                            f"Resultado: {resultado}. Avise o resultado ao usuário em 1 frase curta em Português do Brasil."
                        )
                    )
                except Exception:
                    pass
                return

            assistant._armar_rascunho_whatsapp(
                "aguardando_mensagem",
                destinatario=dest_novo,
                tipo="texto",
                texto_origem=limpo,
            )
            try:
                session.interrupt()
                await session.generate_reply(
                    user_input=(
                        f"[SISTEMA INTERNO] Destinatário do WhatsApp definido como '{dest_novo}'. "
                        f"Pergunte em 1 frase bem curta em Português do Brasil: 'Qual é a mensagem para {dest_novo}?'"
                    )
                )
            except Exception:
                pass

    def _agendar_processamento_wa(texto: str, imediato: bool = False) -> None:
        rasc = assistant._rascunho_whatsapp
        if not rasc.get("ativo") or rasc.get("enviando"):
            return
        if (time.monotonic() - float(rasc.get("atualizado_em") or 0.0)) > 95.0:
            assistant._limpar_rascunho_whatsapp()
            return
        limpo = (texto or "").strip()
        norm = power_tools._normalizar_texto(limpo)
        origem = rasc.get("texto_origem") or ""
        if len(norm) < 2 or (origem and (norm == origem or norm in origem or origem in norm)):
            return

        if assistant._wa_debounce_task and not assistant._wa_debounce_task.done():
            assistant._wa_debounce_task.cancel()

        async def _disparar():
            try:
                if not imediato:
                    espera = 0.45 if rasc.get("etapa") == "aguardando_confirmacao" else 1.1
                    await asyncio.sleep(espera)
                await _executar_turno_rascunho_whatsapp(limpo)
            except asyncio.CancelledError:
                pass
            except Exception as err_wa:
                logger_memoria.warning("evento=whatsapp_interceptor_erro motivo=%s", err_wa)

        assistant._wa_debounce_task = asyncio.create_task(_disparar())

    async def _iniciar_anotacao_rapida_por_voz() -> None:
        try:
            if not await assistant._publicar_anotacao_rapida("prepare", ""):
                raise RuntimeError("Não foi possível preparar o painel de anotações.")
            if not await assistant._publicar_hud(
                {
                    "type": "jarvis_hud_control",
                    "panel": "notes",
                    "action": "open",
                }
            ):
                raise RuntimeError("Não foi possível abrir o painel de anotações.")
            if not assistant._quick_notes_prompt_pending:
                return

            fala = session.generate_reply(
                user_input=(
                    "[SISTEMA INTERNO] Diga exatamente: "
                    "\"Pode falar, diga pronto quando acabar.\" "
                    "Não acrescente nenhuma outra frase."
                )
            )
            await fala.wait_for_playout()
            if not assistant._quick_notes_prompt_pending:
                return

            assistant._quick_notes_prompt_pending = False
            assistant._quick_notes_active = True
            assistant._quick_notes_interrupt_pending = False
            if not await assistant._publicar_anotacao_rapida("capture", ""):
                raise RuntimeError("Não foi possível iniciar a captura da anotação.")
        except Exception as erro:
            foi_cancelada = (
                not assistant._quick_notes_prompt_pending
                and not assistant._quick_notes_active
            )
            assistant._quick_notes_prompt_pending = False
            assistant._quick_notes_active = False
            if not foi_cancelada:
                await assistant._publicar_anotacao_rapida(
                    "cancel", "Não foi possível iniciar a anotação por voz."
                )
                logger_memoria.error(
                    "evento=iniciar_anotacao_rapida status=erro tipo=%s",
                    type(erro).__name__,
                )

    def _eh_comando_iniciar_anotacao(texto: str) -> bool:
        comando = power_tools._normalizar_texto(texto).strip(" .,!?:;")
        if comando.startswith("jarvis "):
            comando = comando[len("jarvis ") :].strip()
        return any(
            comando == inicio or comando.startswith(f"{inicio} ")
            for inicio in (
                "faca uma anotacao",
                "faco uma anotacao",
                "faz uma anotacao",
                "quero fazer uma anotacao",
                "criar uma anotacao",
                "criar anotacao",
                "crie uma anotacao",
                "quero criar uma anotacao",
                "nova anotacao",
                "adicionar anotacao",
                "adicione uma anotacao",
                "quero anotar",
            )
        )

    def _eh_pedido_gerenciar_anotacoes(texto: str) -> bool:
        if _eh_comando_iniciar_anotacao(texto):
            return False
        comando = power_tools._normalizar_texto(texto)
        menciona_anotacao = any(
            termo in comando for termo in ("anotacao", "anotacoes", "nota", "notas")
        )
        pede_operacao = any(
            termo in comando
            for termo in (
                "editar",
                "edite",
                "alterar",
                "altere",
                "mudar",
                "mude",
                "trocar",
                "troque",
                "apagar",
                "apague",
                "excluir",
                "exclua",
                "deletar",
                "delete",
                "ler",
                "leia",
                "listar",
                "liste",
                "mostrar",
                "mostre",
                "consultar",
                "consulte",
            )
        )
        return menciona_anotacao and pede_operacao

    def _on_user_transcribed(ev):
        texto = getattr(ev, "transcript", "") or ""
        is_final = bool(getattr(ev, "is_final", False))
        captura_anotacao_ativa = (
            assistant._quick_notes_active
            or assistant._quick_notes_prompt_pending
            or assistant._quick_notes_start_command_pending
        )
        pedido_privado_de_anotacoes = (
            not captura_anotacao_ativa
            and _eh_pedido_gerenciar_anotacoes(str(texto))
        )
        if pedido_privado_de_anotacoes:
            assistant._quick_notes_private_response_pending = True
            assistant._quick_notes_private_user_item_pending = True
        private_followup = assistant._quick_notes_private_response_pending and not (
            assistant._quick_notes_active or assistant._quick_notes_prompt_pending
        )
        if pedido_privado_de_anotacoes or private_followup:
            asyncio.create_task(
                assistant._publicar_anotacao_rapida("history_private_start")
            )
        if private_followup and not pedido_privado_de_anotacoes:
            assistant._quick_notes_private_response_pending = False
            assistant._quick_notes_private_user_item_pending = True
        if (
            captura_anotacao_ativa
            or assistant._quick_notes_private_response_pending
            or private_followup
        ):
            logger_memoria.info(
                "evento=user_input_transcribed modo=anotacoes final=%s",
                is_final,
            )
        else:
            logger_memoria.info("evento=user_input_transcribed texto=%s", texto)
        if str(texto).strip():
            assistant._ultima_fala_usuario = str(texto).strip()
            assistant._ultima_fala_usuario_ts = time.monotonic()
        eh_comando_anotacao = _eh_comando_iniciar_anotacao(str(texto))
        if assistant._quick_notes_start_command_pending and is_final:
            assistant._quick_notes_start_command_pending = False
            if eh_comando_anotacao:
                assistant._silenciar_resposta_anotacoes(
                    limpar_turno=True,
                    interromper=not assistant._quick_notes_prompt_pending,
                )
                return
        if (
            eh_comando_anotacao
            and not assistant._quick_notes_active
            and not assistant._quick_notes_prompt_pending
        ):
            assistant._quick_notes_start_command_pending = not is_final
            assistant._quick_notes_prompt_pending = True
            assistant._quick_note_draft = ""
            assistant._quick_notes_interrupt_pending = False
            assistant._silenciar_resposta_anotacoes()
            asyncio.create_task(_iniciar_anotacao_rapida_por_voz())
            return
        if assistant._quick_notes_prompt_pending:
            if is_final:
                assistant._silenciar_resposta_anotacoes(
                    limpar_turno=True,
                    interromper=False,
                )
            return
        if assistant._quick_notes_active:
            texto_limpo = str(texto).strip()
            if texto_limpo and not assistant._quick_notes_interrupt_pending:
                assistant._silenciar_resposta_anotacoes()
                assistant._quick_notes_interrupt_pending = True
            if not is_final or not texto_limpo:
                if is_final:
                    assistant._quick_notes_interrupt_pending = False
                    assistant._silenciar_resposta_anotacoes(
                        limpar_turno=True, interromper=False
                    )
                return

            assistant._silenciar_resposta_anotacoes(
                limpar_turno=True,
                interromper=not assistant._quick_notes_interrupt_pending,
            )
            assistant._quick_notes_interrupt_pending = False
            texto_normalizado = power_tools._normalizar_texto(texto_limpo).strip(" .,!?:;")
            comandos_salvar = {
                "pronto",
                "pode salvar",
                "pode salvar anotacoes",
                "salvar anotacoes",
                "salva anotacoes",
                "finalizar anotacoes",
                "encerrar anotacoes",
            }
            if texto_normalizado in comandos_salvar:
                assistant._quick_notes_active = False
                conteudo_salvo = assistant._quick_note_draft
                assistant._quick_note_draft = ""
                asyncio.create_task(
                    assistant._publicar_anotacao_rapida("save", conteudo_salvo)
                )
            else:
                assistant._quick_note_draft = (
                    f"{assistant._quick_note_draft}\n{texto_limpo}".strip()
                )
                asyncio.create_task(assistant._publicar_anotacao_rapida("capture"))
            return
        _verificar_texto_abrir_rascunho(str(texto), True, assistant)
        if assistant._rascunho_whatsapp.get("ativo") and not assistant._rascunho_whatsapp.get("enviando"):
            _agendar_processamento_wa(str(texto), imediato=is_final)
        elif is_final:
            _atualizar_rascunho_whatsapp_por_texto(str(texto), True, assistant)
        if assistant._power_config.get("wake_word_only"):
            txt_norm = power_tools._normalizar_texto(texto)
            wake_words = assistant._power_config.get("wake_words") or ["jarvis"]
            chamou = any(w in txt_norm for w in wake_words)
            agora = time.monotonic()
            if chamou:
                assistant._ultima_ativacao_wake = agora
            elif (agora - assistant._ultima_ativacao_wake) > 15.0 and len(txt_norm) > 2:
                try:
                    session.interrupt()
                except Exception:
                    pass

    def _on_item_added(ev):
        item = getattr(ev, "item", None)
        if item is None:
            return
        role = str(getattr(item, "role", "") or "").lower()
        texto = getattr(item, "text_content", "") or ""
        if callable(texto):
            try:
                texto = texto()
            except Exception:
                texto = ""
        if not texto and hasattr(item, "content"):
            partes = getattr(item, "content", []) or []
            texto = " ".join(str(p) for p in partes if isinstance(p, str))
        is_private_notes_request = (
            role == "user" and _eh_pedido_gerenciar_anotacoes(str(texto))
        )
        if role == "user" and (
            assistant._quick_notes_private_user_item_pending
            or is_private_notes_request
        ):
            if is_private_notes_request:
                assistant._quick_notes_private_response_pending = True
                asyncio.create_task(
                    assistant._publicar_anotacao_rapida("history_private_start")
                )
            elif not assistant._quick_notes_private_tool_calls:
                assistant._quick_notes_private_response_pending = False
            assistant._quick_notes_private_user_item_pending = False
            logger_memoria.info("evento=conversation_item_added role=user modo=anotacoes")
            return
        if role == "user" and (
            assistant._quick_notes_active or assistant._quick_notes_prompt_pending
        ):
            logger_memoria.info("evento=conversation_item_added role=user modo=anotacoes")
            return
        if role == "assistant" and assistant._quick_notes_private_response_pending:
            logger_memoria.info("evento=conversation_item_added role=assistant modo=anotacoes")
            if str(texto).strip():
                assistant._quick_notes_private_response_pending = False
                asyncio.create_task(
                    assistant._publicar_anotacao_rapida("history_private_end")
                )
            return
        logger_memoria.info("evento=conversation_item_added role=%s texto=%s", role, texto)
        if role in ("user", "assistant"):
            txt_item = str(texto)
            if not (role == "user" and txt_item.strip().startswith("[ANEXOS ENVIADOS NO CHAT DO JARVIS:")):
                assistant._memoria_curta.registrar("USUARIO" if role == "user" else "JARVIS", txt_item)
        _verificar_texto_abrir_rascunho(str(texto), role == "user", assistant)
        if role == "user":
            txt_u = str(texto).strip()
            if txt_u and not txt_u.startswith("[SISTEMA INTERNO") and not txt_u.startswith("Inicialização concluída"):
                assistant._ultima_fala_usuario = txt_u
                assistant._ultima_fala_usuario_ts = time.monotonic()
            if assistant._rascunho_whatsapp.get("ativo") and not assistant._rascunho_whatsapp.get("enviando"):
                _agendar_processamento_wa(str(texto), imediato=True)
            else:
                _atualizar_rascunho_whatsapp_por_texto(str(texto), True, assistant)
        elif role == "assistant":
            _atualizar_rascunho_whatsapp_por_texto(str(texto), False, assistant)

    def _on_tool_event(ev):
        try:
            update = ev.update
            if isinstance(update, ToolCallStarted):
                fc = update.function_call
                private_tools = {
                    "listar_anotacoes_rapidas",
                    "ler_anotacao_rapida",
                    "editar_anotacao_rapida",
                    "excluir_anotacao_rapida",
                }
                if fc.name == "hub_arquivos_e_cadernos":
                    is_private_notes_call = assistant._quick_notes_private_response_pending
                    assistant._quick_notes_private_tool_calls[fc.call_id] = is_private_notes_call
                    if is_private_notes_call:
                        asyncio.create_task(
                            assistant._publicar_anotacao_rapida("history_private_start")
                        )
                    return
                if fc.name in private_tools:
                    assistant._quick_notes_private_tool_calls[fc.call_id] = True
                    assistant._quick_notes_private_response_pending = True
                    asyncio.create_task(
                        assistant._publicar_anotacao_rapida("history_private_start")
                    )
                    return
                assistant._memoria_curta.registrar_inicio_ferramenta(
                    fc.call_id, fc.name, str(getattr(fc, "arguments", "") or "")
                )
            elif isinstance(update, ToolCallEnded):
                private_call = assistant._quick_notes_private_tool_calls.pop(
                    update.call_id, None
                )
                if private_call is not None:
                    if private_call:
                        assistant._quick_notes_private_response_pending = True
                    return
                assistant._memoria_curta.registrar_fim_ferramenta(update.call_id, str(update.status))
        except Exception as erro_mem:
            logger_memoria.warning("evento=memoria_curta status=erro motivo=%s", erro_mem)

    def _on_session_close(ev):
        activity_events.put_nowait(None)
        for tarefa_pendente in list(getattr(assistant, "_bg_tasks", ())):
            if not tarefa_pendente.done():
                tarefa_pendente.cancel()
        # Se a sessão foi fechada por erro, mas o usuário ainda está conectado na sala,
        # desconecta a sala para acionar a reconexão automática instantânea do frontend.
        reason = getattr(ev, "reason", None)
        err = getattr(ev, "error", None)
        logger_memoria.info("evento=session_close reason=%s err=%s", reason, err)
        if str(reason).lower() in ("error", "closereason.error") or err is not None:
            if ctx.room and ctx.room.remote_participants:
                logger_memoria.warning("evento=recuperar_sessao motivo=erro_fechamento_com_participante_ativo")
                try:
                    asyncio.create_task(ctx.room.disconnect())
                except Exception:
                    pass

    @ctx.room.on("track_subscribed")
    def _on_track_sub(track: rtc.Track, publication: rtc.TrackPublication, participant: rtc.RemoteParticipant):
        logger_memoria.info("evento=track_subscribed tipo=%s source=%s part=%s", track.kind, publication.source, participant.identity)

    @ctx.room.on("track_published")
    def _on_track_pub(publication: rtc.TrackPublication, participant: rtc.RemoteParticipant):
        logger_memoria.info("evento=track_published source=%s muted=%s part=%s", publication.source, publication.muted, participant.identity)

    @ctx.room.on("track_muted")
    def _on_track_muted(participant: rtc.Participant, publication: rtc.TrackPublication):
        logger_memoria.warning("evento=track_muted source=%s part=%s", getattr(publication, "source", ""), getattr(participant, "identity", ""))

    @ctx.room.on("track_unmuted")
    def _on_track_unmuted(participant: rtc.Participant, publication: rtc.TrackPublication):
        logger_memoria.info("evento=track_unmuted source=%s part=%s", getattr(publication, "source", ""), getattr(participant, "identity", ""))

    session.on("user_input_transcribed", _on_user_transcribed)
    session.on("conversation_item_added", _on_item_added)
    session.on("tool_execution_updated", activity_events.put_nowait)
    session.on("tool_execution_updated", _on_tool_event)
    session.on("close", _on_session_close)

    # --- Diagnóstico e anti-travamento do estado do agente ---
    thinking_guard: dict[str, asyncio.Task | None] = {"task": None}

    async def _guarda_thinking_longo():
        try:
            await asyncio.sleep(20)
            if session.agent_state == "thinking":
                logger_memoria.warning("evento=watchdog_thinking_longo status=destravando_apos_20s")
                session._update_agent_state("listening")
        except asyncio.CancelledError:
            pass
        except Exception as erro:
            logger_memoria.warning("evento=watchdog_thinking_longo status=erro motivo=%s", erro)

    def _on_agent_state(ev):
        novo = str(getattr(ev, "new_state", ""))
        logger_memoria.info(
            "evento=agent_state de=%s para=%s", getattr(ev, "old_state", ""), novo
        )
        tarefa = thinking_guard["task"]
        if tarefa and not tarefa.done():
            tarefa.cancel()
        thinking_guard["task"] = (
            asyncio.create_task(_guarda_thinking_longo()) if novo == "thinking" else None
        )

    def _on_user_state(ev):
        logger_memoria.info(
            "evento=user_state de=%s para=%s",
            getattr(ev, "old_state", ""),
            getattr(ev, "new_state", ""),
        )

    def _on_session_error(ev):
        erro = getattr(ev, "error", ev)
        logger_memoria.error(
            "evento=session_error tipo=%s recuperavel=%s detalhe=%s",
            type(erro).__name__,
            getattr(erro, "recoverable", "?"),
            str(erro)[:300],
        )

    session.on("agent_state_changed", _on_agent_state)
    session.on("user_state_changed", _on_user_state)
    session.on("error", _on_session_error)
    asyncio.create_task(_publish_tool_activity(ctx.room, activity_events, session))

    usar_bvc = (
        os.environ.get("JARVIS_USE_BVC", "0") == "1"
        and ".livekit.cloud" in os.environ.get("LIVEKIT_URL", "")
    )
    await session.start(
        room=ctx.room,
        agent=assistant,
        room_options=room_io.RoomOptions(
            audio_input=room_io.AudioInputOptions(
                noise_cancellation=noise_cancellation.BVC() if usar_bvc else None,
            ),
            video_input=False,
            close_on_disconnect=True,
        ),
    )

    async def _processar_comando_telegram(texto_cmd: str, _chat_id: str) -> str:
        low = texto_cmd.lower().strip()
        if low.startswith("/rotina "):
            return await assistant.executar_rotina_jarvis(texto_cmd[8:].strip())
        if low.startswith("/arquivo "):
            return await assistant.executar_acao_power_pc("buscar_arquivo", texto_cmd[9:].strip())
        try:
            resp = await asyncio.to_thread(
                lambda: _obter_cliente_genai().models.generate_content(
                    model=MODELO_TELEFONE_TELEGRAM,
                    contents=f"Responda de forma direta em Português do Brasil ao comando remoto enviado pelo usuário ao Jarvis: {texto_cmd}",
                ).text
            )
            return (resp or "Comando recebido no PC.").strip()
        except Exception as erro:
            return f"Erro ao processar comando remoto: {erro}"

    metrics_task = asyncio.create_task(_publish_system_metrics(ctx.room))
    email_watch_task = asyncio.create_task(_monitorar_chegada_emails(session, assistant))
    wa_vip_watch_task = asyncio.create_task(_monitorar_whatsapp_vip(session, assistant))
    automacoes_watch_task = asyncio.create_task(_monitorar_automacoes_agendadas(session, assistant))
    telegram_watch_task = asyncio.create_task(power_tools.loop_ponte_telegram(_processar_comando_telegram))
    session.on(
        "close",
        lambda _: (
            assistant._memoria_curta.flush(),
            metrics_task.cancel(),
            email_watch_task.cancel(),
            wa_vip_watch_task.cancel(),
            automacoes_watch_task.cancel(),
            telegram_watch_task.cancel(),
        ),
    )

    # Aguarda o participante estar conectado com áudio pronto para garantir que a saudação seja ouvida
    try:
        if not ctx.room.remote_participants:
            for _ in range(15):
                await asyncio.sleep(0.2)
                if ctx.room.remote_participants:
                    break
        await asyncio.sleep(0.4)
        await assistant._publicar_estilo_voz_hud()
        saudacao_prompt = (
            "Inicialização concluída. Fale imediatamente em voz alta em Português do Brasil com tom descontraído, vivo e parceiro (1 frase curta): E aí, chefe! Sistemas online, tudo pronto por aqui."
            if assistant._estilo_voz == "descolado"
            else "Inicialização concluída. Fale imediatamente em voz alta em Português do Brasil: Sistemas online, chefe."
        )
        await session.generate_reply(user_input=saudacao_prompt)
    except Exception as erro_saudacao:
        logger_memoria.warning("evento=saudacao_inicial status=erro motivo=%s", erro_saudacao)

if __name__ == "__main__":
    agents.cli.run_app(
        agents.WorkerOptions(
            entrypoint_fnc=entrypoint,
            job_executor_type=agents.JobExecutorType.THREAD,
            load_fnc=lambda _: 0.0,
            load_threshold=1.0,
            initialize_process_timeout=60.0,
            num_idle_processes=1,
        )
    )