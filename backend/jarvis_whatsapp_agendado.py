"""Automação 'Mensagem agendada no WhatsApp': texto, imagem, vídeo, áudio e documentos.

Motor de agendamento + envio via ponte Baileys local (http://127.0.0.1:3011).
Chamado por jarvis_automacoes.py (tipo de tarefa = 'whatsapp_msg').

Frequências suportadas:
  - unica         -> uma única vez em `data_unica` (YYYY-MM-DD) no `horario`
  - diario        -> todo dia no `horario`
  - semanal       -> nos `dias_semana` (0=segunda ... 6=domingo) no `horario`
  - mensal        -> no `dia_mes` (1-31; meses curtos usam o último dia) no `horario`
  - hora_em_hora  -> a cada `intervalo_horas` horas, começando no `horario` do dia

Segurança contra envio atrasado/duplicado:
  - Se o JARVIS estava fechado e já passou da JANELA_ATRASO_MIN, a mensagem do dia NÃO é enviada
    (evita um "bom dia" chegar às 22h).
  - Só o PC que criou a automação (`pc_dono`) a executa — as automações sincronizam entre PCs pelo
    Drive e, sem isso, os dois PCs enviariam a mesma mensagem.
  - Falha total (ponte desconectada) é retentada até MAX_TENTATIVAS vezes; sucesso parcial não repete.
"""

from __future__ import annotations

import base64
import calendar
import json
import mimetypes
import os
import re
import socket
import time
import urllib.error
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

FUSO_BRASILIA = ZoneInfo("America/Sao_Paulo")
URL_PONTE_WHATSAPP = "http://127.0.0.1:3011"
PASTA_ANEXOS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "whatsapp_anexos")

TIPO_TAREFA = "whatsapp_msg"
JANELA_ATRASO_MIN = 120
MAX_TENTATIVAS = 3
INTERVALO_RETENTATIVA_S = 300.0
LIMITE_ANEXO_BYTES = 64 * 1024 * 1024

DIAS_SEMANA_PT = [
    "segunda-feira",
    "terça-feira",
    "quarta-feira",
    "quinta-feira",
    "sexta-feira",
    "sábado",
    "domingo",
]


def nome_pc_atual() -> str:
    return (socket.gethostname() or "").strip().lower()


def _normalizar_horario(horario: str, padrao: str = "09:00") -> str:
    h = (horario or padrao).strip()
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", h)
    if not m:
        return padrao
    hh, mm = int(m.group(1)), int(m.group(2))
    if hh > 23 or mm > 59:
        return padrao
    return f"{hh:02d}:{mm:02d}"


def separar_destinatarios(texto: str) -> list[str]:
    """'Rosa; 11999998888, Grupo Família' -> ['Rosa', '11999998888', 'Grupo Família']."""
    vistos: list[str] = []
    for parte in re.split(r"[;\n,]+", texto or ""):
        p = parte.strip()
        if p and p.lower() not in [v.lower() for v in vistos]:
            vistos.append(p)
    return vistos


def normalizar_dias_semana(valor) -> list[int]:
    dias: list[int] = []
    for v in valor or []:
        try:
            n = int(v)
        except (TypeError, ValueError):
            continue
        if 0 <= n <= 6 and n not in dias:
            dias.append(n)
    return sorted(dias)


def descrever_frequencia(t: dict) -> str:
    freq = t.get("frequencia", "diario")
    horario = t.get("horario", "09:00")
    if freq == "unica":
        data = t.get("data_unica", "")
        try:
            data = datetime.strptime(data, "%Y-%m-%d").strftime("%d/%m/%Y")
        except ValueError:
            pass
        return f"Uma vez em {data} às {horario}"
    if freq == "semanal":
        nomes = [DIAS_SEMANA_PT[d].split("-")[0] for d in normalizar_dias_semana(t.get("dias_semana"))]
        return f"Toda {', '.join(nomes) or '(sem dias)'} às {horario}"
    if freq == "mensal":
        return f"Todo dia {t.get('dia_mes', 1)} do mês às {horario}"
    if freq == "hora_em_hora":
        n = int(t.get("intervalo_horas") or 1)
        return f"A cada {n}h a partir das {horario}" if n > 1 else f"De hora em hora a partir das {horario}"
    return f"Diariamente às {horario}"


# ---------------------------------------------------------------------------
# Quando executar
# ---------------------------------------------------------------------------


def _minutos(hhmm: str) -> int:
    hh, mm = hhmm.split(":")
    return int(hh) * 60 + int(mm)


def _dia_corresponde(t: dict, agora: datetime) -> bool:
    freq = t.get("frequencia", "diario")
    if freq == "unica":
        return t.get("data_unica") == agora.strftime("%Y-%m-%d")
    if freq == "semanal":
        return agora.weekday() in normalizar_dias_semana(t.get("dias_semana"))
    if freq == "mensal":
        ultimo = calendar.monthrange(agora.year, agora.month)[1]
        try:
            alvo = int(t.get("dia_mes") or 1)
        except (TypeError, ValueError):
            alvo = 1
        return agora.day == min(max(alvo, 1), ultimo)
    return True  # diario e hora_em_hora


def avaliar_agendamento(t: dict, agora: datetime | None = None, ts_atual: float | None = None) -> str:
    """Retorna: 'rodar' | 'aguardar' | 'perdida' (só 'unica': já passou da janela, nunca vai rodar)."""
    agora = agora or datetime.now(FUSO_BRASILIA)
    ts_atual = ts_atual if ts_atual is not None else time.time()
    freq = t.get("frequencia", "diario")
    horario = _normalizar_horario(t.get("horario", "09:00"))
    hoje = agora.strftime("%Y-%m-%d")
    minutos_agora = agora.hour * 60 + agora.minute
    minutos_alvo = _minutos(horario)

    if t.get("pc_dono") and t["pc_dono"].strip().lower() != nome_pc_atual():
        return "aguardar"

    if freq == "unica":
        data = t.get("data_unica", "")
        if not data:
            return "aguardar"
        if data < hoje:
            return "perdida"
        if data > hoje:
            return "aguardar"
        if minutos_agora < minutos_alvo:
            return "aguardar"
        if minutos_agora - minutos_alvo > JANELA_ATRASO_MIN:
            return "perdida"
    else:
        if not _dia_corresponde(t, agora):
            return "aguardar"
        if freq == "hora_em_hora":
            if minutos_agora < minutos_alvo:
                return "aguardar"
            ultimo_ts = float(t.get("ultima_execucao_ts") or 0.0)
            intervalo = max(1, int(t.get("intervalo_horas") or 1)) * 3600.0
            if ultimo_ts and (ts_atual - ultimo_ts) < intervalo:
                return "aguardar"
        else:
            if t.get("ultima_execucao_data") == hoje:
                return "aguardar"
            if minutos_agora < minutos_alvo:
                return "aguardar"
            if minutos_agora - minutos_alvo > JANELA_ATRASO_MIN:
                return "aguardar"  # perdeu a janela de hoje; tenta no próximo dia válido

    # Retentativa: respeita limite diário e espaçamento
    if t.get("tentativa_data") == hoje:
        if int(t.get("tentativas") or 0) >= MAX_TENTATIVAS:
            return "aguardar"
        if (ts_atual - float(t.get("ultima_tentativa_ts") or 0.0)) < INTERVALO_RETENTATIVA_S:
            return "aguardar"
    return "rodar"


# ---------------------------------------------------------------------------
# Envio
# ---------------------------------------------------------------------------


def _post_ponte(caminho: str, payload: dict, timeout: float) -> tuple[bool, str]:
    req = urllib.request.Request(
        f"{URL_PONTE_WHATSAPP}{caminho}",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("ok"):
                return True, str(data.get("name") or "")
            return False, str(data.get("error") or "erro desconhecido")
    except urllib.error.HTTPError as exc:
        try:
            corpo = json.loads(exc.read().decode("utf-8", errors="replace"))
            erro = str(corpo.get("error") or exc.code)
        except Exception:
            erro = str(exc.code)
        if erro == "NOT_CONNECTED":
            erro = "WhatsApp desconectado (abra o painel do WhatsApp e leia o QR Code)"
        elif erro == "CONTACT_NOT_FOUND":
            erro = "contato não encontrado"
        return False, erro
    except Exception as exc:
        return False, f"ponte do WhatsApp indisponível ({exc})"


def garantir_ponte_conectada(espera_conexao_s: float = 30.0) -> tuple[bool, str]:
    """Sobe a ponte do WhatsApp se estiver parada (ela só inicia quando o painel é aberto)
    e espera ela reconectar com a sessão salva. Retorna (pronta, motivo_se_falhou)."""
    try:
        import jarvis_power_tools as power_tools

        ok, info = power_tools._ensure_whatsapp_bridge("pessoal")
    except Exception as exc:
        return False, f"não foi possível iniciar a ponte do WhatsApp ({exc})"
    if not ok:
        return False, str(info.get("error") or "ponte do WhatsApp não iniciou")

    limite = time.monotonic() + espera_conexao_s
    while True:
        st = power_tools._wa_bridge_status("pessoal") or {}
        if st.get("connected"):
            return True, ""
        if st.get("hasQr") and not st.get("connected"):
            return False, "WhatsApp desconectado: abra o painel do WhatsApp e leia o QR Code"
        if time.monotonic() >= limite:
            return False, "WhatsApp ainda não conectou (tente de novo em instantes)"
        time.sleep(1.0)


def _aplicar_variaveis(texto: str, agora: datetime) -> str:
    out = texto or ""
    mapa = {
        "data": agora.strftime("%d/%m/%Y"),
        "hora": agora.strftime("%H:%M"),
        "dia_semana": DIAS_SEMANA_PT[agora.weekday()],
    }
    for k, v in mapa.items():
        out = out.replace("{" + k + "}", v)
    return out


def _caminho_anexo_seguro(caminho: str) -> str | None:
    """Aceita só arquivos dentro de whatsapp_anexos/ (enviados pelo painel)."""
    if not caminho:
        return None
    base = os.path.realpath(PASTA_ANEXOS)
    real = os.path.realpath(caminho if os.path.isabs(caminho) else os.path.join(PASTA_ANEXOS, caminho))
    if os.path.commonpath([base, real]) != base or not os.path.isfile(real):
        return None
    return real


def _mimetype(nome: str) -> str:
    mime, _ = mimetypes.guess_type(nome)
    return mime or "application/octet-stream"


def _carregar_anexos(tarefa: dict) -> tuple[list[dict], list[str]]:
    """Lê os anexos do disco. Retorna (anexos_prontos, avisos_de_falha)."""
    prontos: list[dict] = []
    falhas: list[str] = []
    for a in tarefa.get("anexos") or []:
        nome = str(a.get("nome") or "arquivo")
        real = _caminho_anexo_seguro(str(a.get("path") or ""))
        if not real:
            falhas.append(f"anexo '{nome}' não encontrado neste PC")
            continue
        if os.path.getsize(real) > LIMITE_ANEXO_BYTES:
            falhas.append(f"anexo '{nome}' maior que 64 MB")
            continue
        with open(real, "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        prontos.append({"nome": nome, "mimetype": a.get("mimetype") or _mimetype(nome), "base64": b64})
    return prontos, falhas


def executar_rotina_whatsapp(tarefa: dict) -> dict:
    """Envia a mensagem (e anexos) para todos os destinatários. Função bloqueante: rode em thread."""
    agora = datetime.now(FUSO_BRASILIA)
    nome_rotina = tarefa.get("nome") or "Mensagem WhatsApp"
    destinos = separar_destinatarios(tarefa.get("destinatarios") or tarefa.get("remetente_ou_busca") or "")
    texto = _aplicar_variaveis(str(tarefa.get("mensagem") or "").strip(), agora)

    if not destinos:
        return {"ok": False, "enviados": 0, "arquivos_salvos": [], "mensagem": "Nenhum destinatário informado."}

    anexos, falhas_anexo = _carregar_anexos(tarefa)
    if not texto and not anexos:
        motivo = "; ".join(falhas_anexo) or "mensagem vazia e sem anexos"
        return {"ok": False, "enviados": 0, "arquivos_salvos": [], "mensagem": f"Nada para enviar: {motivo}."}

    pronta, motivo = garantir_ponte_conectada()
    if not pronta:
        msg = f"Falhou: {motivo}"
        print(f"[JARVIS WHATSAPP AGENDADO] {nome_rotina}: {msg}")
        return {"ok": False, "enviados": 0, "arquivos_salvos": [], "mensagem": msg}

    enviados: list[str] = []
    erros: list[str] = []
    for destino in destinos:
        try:
            if not anexos:
                ok, info = _post_ponte("/send", {"to": destino, "message": texto}, timeout=20)
            else:
                ok, info = True, ""
                for i, anexo in enumerate(anexos):
                    legenda = texto if i == 0 else ""
                    ok, info = _post_ponte(
                        "/send-media",
                        {
                            "to": destino,
                            "base64": anexo["base64"],
                            "mimetype": anexo["mimetype"],
                            "fileName": anexo["nome"],
                            "caption": legenda,
                        },
                        timeout=120,
                    )
                    if not ok:
                        break
                    time.sleep(1.0)
            if ok:
                enviados.append(info or destino)
            else:
                erros.append(f"{destino}: {info}")
        except Exception as exc:  # nunca derruba o laço de automações
            erros.append(f"{destino}: {exc}")
        time.sleep(1.5)  # espaçamento entre contatos (evita rajada)

    partes: list[str] = []
    if enviados:
        extra = f" + {len(anexos)} anexo(s)" if anexos else ""
        partes.append(f"Enviado{extra} para {', '.join(enviados)}")
    if erros:
        partes.append("Falhou: " + "; ".join(erros))
    if falhas_anexo:
        partes.append("Avisos: " + "; ".join(falhas_anexo))
    msg = ". ".join(partes) or "Sem resultado."
    print(f"[JARVIS WHATSAPP AGENDADO] {nome_rotina}: {msg}")
    return {
        "ok": bool(enviados) and not erros,
        "enviados": len(enviados),
        "arquivos_salvos": [],
        "mensagem": msg,
    }


def registrar_resultado(item: dict, res: dict, agora: datetime, ts_atual: float) -> None:
    """Atualiza a tarefa (in-place) após uma execução automática."""
    hoje = agora.strftime("%Y-%m-%d")
    enviados = int(res.get("enviados") or 0)

    if enviados == 0:
        # Falha total: conta tentativa e deixa o agendador tentar de novo mais tarde
        tentativas = int(item.get("tentativas") or 0) if item.get("tentativa_data") == hoje else 0
        item["tentativa_data"] = hoje
        item["tentativas"] = tentativas + 1
        item["ultima_tentativa_ts"] = ts_atual
        esgotou = item["tentativas"] >= MAX_TENTATIVAS
        sufixo = " (tentativas esgotadas hoje)" if esgotou else f" (nova tentativa em {int(INTERVALO_RETENTATIVA_S // 60)} min)"
        item["ultimo_resultado"] = f"[{agora.strftime('%d/%m %H:%M')}] {res.get('mensagem', '')}{sufixo}"
        if esgotou and item.get("frequencia") == "unica":
            item["ativo"] = False
        return

    item["ultima_execucao_data"] = hoje
    item["ultima_execucao_ts"] = ts_atual
    item["tentativa_data"] = ""
    item["tentativas"] = 0
    item["total_envios"] = int(item.get("total_envios") or 0) + 1
    item["ultimo_resultado"] = f"[{agora.strftime('%d/%m %H:%M')}] {res.get('mensagem', '')}"
    if item.get("frequencia") == "unica":
        item["ativo"] = False


def montar_tarefa(
    *,
    id_existente: str,
    antiga: dict | None,
    nome: str,
    destinatarios: str,
    mensagem: str,
    anexos: list[dict] | None,
    frequencia: str,
    horario: str,
    data_unica: str,
    dias_semana,
    dia_mes,
    intervalo_horas,
    ativo: bool,
) -> dict:
    """Valida e monta o dict da tarefa. Levanta ValueError com mensagem amigável."""
    destinos = separar_destinatarios(destinatarios)
    if not destinos:
        raise ValueError("Informe ao menos um destinatário (nome do contato/grupo ou telefone com DDD).")
    lista_anexos = [
        {"path": str(a.get("path") or ""), "nome": str(a.get("nome") or "arquivo"), "mimetype": str(a.get("mimetype") or "")}
        for a in (anexos or [])
        if isinstance(a, dict) and a.get("path")
    ]
    if not (mensagem or "").strip() and not lista_anexos:
        raise ValueError("Escreva uma mensagem ou anexe ao menos um arquivo.")

    freq = (frequencia or "diario").strip().lower()
    if freq not in {"unica", "diario", "semanal", "mensal", "hora_em_hora"}:
        freq = "diario"
    horario_ok = _normalizar_horario(horario)

    data_ok = ""
    if freq == "unica":
        try:
            data_ok = datetime.strptime((data_unica or "").strip(), "%Y-%m-%d").strftime("%Y-%m-%d")
        except ValueError as exc:
            raise ValueError("Informe a data do envio único.") from exc
    dias = normalizar_dias_semana(dias_semana)
    if freq == "semanal" and not dias:
        raise ValueError("Escolha ao menos um dia da semana.")
    try:
        dia_mes_ok = min(max(int(dia_mes or 1), 1), 31)
    except (TypeError, ValueError):
        dia_mes_ok = 1
    try:
        intervalo_ok = min(max(int(intervalo_horas or 1), 1), 24)
    except (TypeError, ValueError):
        intervalo_ok = 1

    base = dict(antiga or {})
    horario_mudou = bool(antiga) and (
        antiga.get("horario") != horario_ok
        or antiga.get("frequencia") != freq
        or antiga.get("data_unica") != data_ok
    )
    base.update(
        {
            "id": id_existente,
            "tipo": TIPO_TAREFA,
            "nome": (nome or f"WhatsApp para {destinos[0]}").strip(),
            "destinatarios": "; ".join(destinos),
            "remetente_ou_busca": "; ".join(destinos),
            "mensagem": (mensagem or "").strip(),
            "anexos": lista_anexos,
            "pasta_drive": "",
            "frequencia": freq,
            "horario": horario_ok,
            "data_unica": data_ok,
            "dias_semana": dias,
            "dia_mes": dia_mes_ok,
            "intervalo_horas": intervalo_ok,
            "ativo": bool(ativo),
        }
    )
    if not antiga:
        base.setdefault("pc_dono", nome_pc_atual())
        base.setdefault("criado_em_ts", time.time())
        base.setdefault("ids_processados", [])
        base.setdefault("ultima_execucao_data", "")
        base.setdefault("ultima_execucao_ts", 0.0)
        base.setdefault("ultimo_resultado", "Aguardando execução")
    if horario_mudou:
        base["ultima_execucao_data"] = ""
        base["tentativa_data"] = ""
        base["tentativas"] = 0
    return base
