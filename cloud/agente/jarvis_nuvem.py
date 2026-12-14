"""JARVIS na nuvem: assistente de voz que funciona sem o PC.

Roda como um agente LiveKit (hospedado no LiveKit Cloud, Fly.io ou Railway) e
reaproveita do backend do PC a personalidade (prompts.py), os modelos
(modelos_config.py) e a integração com o Google (google_workspace.py).

O que depende do Windows (janelas, mouse, WhatsApp do PC, Profit, arquivos locais,
fichas da clínica) fica de fora desta versão.

Variáveis de ambiente (nunca coloque os valores no repositório):
  LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET  -> projeto no LiveKit Cloud
  GOOGLE_API_KEY                                    -> chave do Gemini
  JARVIS_GOOGLE_TOKEN_JSON                          -> conteúdo do backend/token.json do PC
                                                       (texto JSON ou em base64)
  JARVIS_ESTILO_VOZ (opcional)                      -> "descolado" (padrão) ou "executivo"
"""

from __future__ import annotations

import base64
import json
import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from google.genai import types as genai_types
from livekit import agents
from livekit.agents import Agent, AgentSession, room_io
from livekit.plugins import google

AQUI = Path(__file__).resolve().parent
# No pacote de deploy os arquivos do backend ficam em ./compartilhado;
# rodando direto do repositório, vêm de ../../backend.
for caminho in (AQUI / "compartilhado", AQUI.parent.parent / "backend"):
    if (caminho / "google_workspace.py").is_file():
        sys.path.insert(0, str(caminho))
        break

load_dotenv(AQUI / ".env")

import google_workspace as gw_mod  # noqa: E402
from ferramentas_nuvem import NuvemToolsMixin  # noqa: E402
from modelos_config import MODELO_LIVE_PADRAO  # noqa: E402
from prompts import obter_agent_instruction, obter_session_instruction  # noqa: E402

log = logging.getLogger("jarvis-nuvem")

REGRAS_NUVEM = """
# MODO CELULAR (JARVIS NA NUVEM)
- Você está rodando na nuvem, falando com o usuário pelo iPhone. O PC NÃO está disponível:
  não há controle de janelas, mouse, programas, arquivos locais, WhatsApp do PC nem Profit.
  Se pedirem algo assim, diga em uma frase que isso só funciona no JARVIS do computador.
- Ferramentas disponíveis: agenda (ver, buscar, criar), Gmail (ver, ler, responder, enviar)
  e memória compartilhada com o PC (lembrar, guardar_na_memoria).
- Antes de criar compromisso ou enviar/responder e-mail, repita em voz alta o que vai fazer
  (destinatário, assunto, dia e hora) e só execute depois do "sim" do usuário.
- As consultas da clínica aparecem no Google Agenda. Fichas, anamneses e dados de pacientes
  ficam só no PC; não peça nem repita CPF ou dados de saúde de pacientes.
"""


def _preparar_token_google() -> None:
    """Grava o token do Google vindo de variável de ambiente no caminho que o
    google_workspace espera. O arquivo fica só dentro do contêiner."""
    bruto = (os.environ.get("JARVIS_GOOGLE_TOKEN_JSON") or "").strip()
    if not bruto:
        log.warning("JARVIS_GOOGLE_TOKEN_JSON não definido: agenda, Gmail e memória ficam desligados.")
        return
    if not bruto.startswith("{"):
        bruto = base64.b64decode(bruto).decode("utf-8")
    json.loads(bruto)  # valida antes de gravar
    destino = gw_mod.TOKEN_PATH
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_text(bruto, encoding="utf-8")
    try:
        destino.chmod(0o600)
    except OSError:
        pass


class JarvisNuvem(NuvemToolsMixin, Agent):
    def __init__(self) -> None:
        estilo = os.environ.get("JARVIS_ESTILO_VOZ", "descolado")
        modelo = os.environ.get("GEMINI_LIVE_MODEL") or MODELO_LIVE_PADRAO
        realtime_kwargs: dict = dict(
            model=modelo,
            voice=os.environ.get("JARVIS_VOZ", "Puck"),
            temperature=0.30 if estilo == "executivo" else 0.65,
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
        if "2.5" in modelo:
            # Mesma regra do PC: voz sem raciocínio para responder rápido.
            realtime_kwargs["thinking_config"] = genai_types.ThinkingConfig(thinking_budget=0)
        instrucoes = (
            obter_agent_instruction(estilo)
            + "\n\n"
            + obter_session_instruction(estilo)
            + "\n"
            + REGRAS_NUVEM
        )
        super().__init__(
            instructions=instrucoes,
            llm=google.beta.realtime.RealtimeModel(**realtime_kwargs),
        )


async def entrypoint(ctx: agents.JobContext) -> None:
    await ctx.connect()
    session = AgentSession()
    await session.start(
        room=ctx.room,
        agent=JarvisNuvem(),
        room_options=room_io.RoomOptions(close_on_disconnect=True),
    )
    await session.generate_reply(
        instructions="Cumprimente em Português do Brasil, em uma frase curta: 'E aí, chefe! Tô aqui no celular.'"
    )


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    _preparar_token_google()
    agents.cli.run_app(agents.WorkerOptions(entrypoint_fnc=entrypoint))
