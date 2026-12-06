"""
Módulo Profissional: Clínica Odontológica (Jarvis)
Fase 1:
- Cadastro de Pacientes (ID principal = CPF) com validação matemática e conector de consulta externa
- Busca por Nome, CPF, Código # ou Telefone
- Anamnese básica
- Prontuário em Folha Contínua (data/hora, autor Dentista ou Secretária, tipo e marcador)
"""

from __future__ import annotations

import json
import os
import re
import secrets
import socket
import sys
import unicodedata
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_DB_PATH = os.path.join(_BACKEND_DIR, "clinica_odonto_db.json")
_TUNNEL_URL_FILE = os.path.join(_BACKEND_DIR, "clinica_tunnel_url.txt")
_ARQUIVOS_DIR = os.path.join(_BACKEND_DIR, "clinica_arquivos")
_TZ_SP = ZoneInfo("America/Sao_Paulo")

_PASTAS_ARQUIVOS = [
    "Avaliação Clínica",
    "Radiografias (RX)",
    "Tomografia",
    "Documentação Orto",
    "Exames",
    "Contratos",
    "Documentos",
]


def _agora_iso() -> str:
    return datetime.now(_TZ_SP).isoformat()


def _agora_br() -> str:
    return datetime.now(_TZ_SP).strftime("%d/%m/%Y %H:%M")


def _norm(texto: str) -> str:
    s = unicodedata.normalize("NFD", str(texto or ""))
    return "".join(ch for ch in s if unicodedata.category(ch) != "Mn").lower().strip()


def limpar_cpf(cpf: str) -> str:
    return re.sub(r"\D+", "", str(cpf or ""))


def formatar_cpf(cpf: str) -> str:
    d = limpar_cpf(cpf)
    if len(d) != 11:
        return str(cpf or "").strip()
    return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}"


def validar_cpf(cpf: str) -> bool:
    d = limpar_cpf(cpf)
    if len(d) != 11 or len(set(d)) == 1:
        return False
    soma1 = sum(int(d[i]) * (10 - i) for i in range(9))
    dig1 = (soma1 * 10) % 11
    dig1 = 0 if dig1 == 10 else dig1
    if dig1 != int(d[9]):
        return False
    soma2 = sum(int(d[i]) * (11 - i) for i in range(10))
    dig2 = (soma2 * 10) % 11
    dig2 = 0 if dig2 == 10 else dig2
    return dig2 == int(d[10])


_PROCEDIMENTOS_PADRAO: list[dict[str, Any]] = [
    {"id": "prev_avaliacao", "area": "Prevenção", "nome": "Consulta / Avaliação Clínica", "valor_padrao": 150.0, "comissao_pct": 40.0},
    {"id": "prev_profilaxia", "area": "Prevenção", "nome": "Profilaxia + Raspagem Supragengival", "valor_padrao": 250.0, "comissao_pct": 40.0},
    {"id": "dent_rest_1f", "area": "Dentística", "nome": "Restauração Resina Composta (1 face)", "valor_padrao": 280.0, "comissao_pct": 40.0},
    {"id": "dent_rest_2f", "area": "Dentística", "nome": "Restauração Resina Composta (2+ faces)", "valor_padrao": 360.0, "comissao_pct": 40.0},
    {"id": "dent_clareamento", "area": "Estética / HOF", "nome": "Clareamento Dental Combinado", "valor_padrao": 1200.0, "comissao_pct": 40.0},
    {"id": "endo_unirradicular", "area": "Endodontia", "nome": "Tratamento de Canal Unirradicular", "valor_padrao": 750.0, "comissao_pct": 50.0},
    {"id": "endo_molar", "area": "Endodontia", "nome": "Tratamento de Canal Molar", "valor_padrao": 1150.0, "comissao_pct": 50.0},
    {"id": "perio_raspagem", "area": "Periodontia", "nome": "Raspagem Subgengival por Quadrante", "valor_padrao": 350.0, "comissao_pct": 45.0},
    {"id": "cir_exodontia", "area": "Cirurgia", "nome": "Exodontia Simples", "valor_padrao": 350.0, "comissao_pct": 45.0},
    {"id": "cir_siso", "area": "Cirurgia", "nome": "Exodontia de Siso Incluso / Semi-incluso", "valor_padrao": 850.0, "comissao_pct": 50.0},
    {"id": "imp_implante", "area": "Implantodontia", "nome": "Implante Dentário (Cirúrgico)", "valor_padrao": 2800.0, "comissao_pct": 50.0},
    {"id": "imp_coroa", "area": "Implantodontia", "nome": "Coroa sobre Implante", "valor_padrao": 2200.0, "comissao_pct": 45.0},
    {"id": "prot_coroa", "area": "Prótese", "nome": "Coroa em Porcelana / Zircônia", "valor_padrao": 1950.0, "comissao_pct": 45.0},
    {"id": "prot_total", "area": "Prótese", "nome": "Prótese Total (por arcada)", "valor_padrao": 2600.0, "comissao_pct": 45.0},
    {"id": "orto_instalacao", "area": "Ortodontia", "nome": "Instalação Aparelho Ortodôntico", "valor_padrao": 900.0, "comissao_pct": 45.0},
    {"id": "orto_manutencao", "area": "Ortodontia", "nome": "Manutenção Ortodôntica Mensal", "valor_padrao": 220.0, "comissao_pct": 45.0},
    {"id": "hof_toxina", "area": "Estética / HOF", "nome": "Toxina Botulínica Terapêutica / Estética", "valor_padrao": 1400.0, "comissao_pct": 45.0},
    {"id": "ped_consulta", "area": "Odontopediatria", "nome": "Atendimento Odontopediátrico", "valor_padrao": 240.0, "comissao_pct": 45.0},
]


def _carregar_db() -> dict[str, Any]:
    if not os.path.isfile(_DB_PATH):
        return {
            "next_codigo": 1,
            "next_orcamento": 1,
            "next_agendamento": 1,
            "next_recebimento": 1,
            "pacientes": {},
            "prontuario": {},
            "orcamentos": {},
            "odontograma": {},
            "arquivos": {},
            "agendamentos": [],
            "recebimentos": [],
            "despesas_dentistas": [],
            "precadastros": {},
            "public_url": "",
            "procedimentos": list(_PROCEDIMENTOS_PADRAO),
            "profissionais": [
                {"id": "dr_rafael", "nome": "Dr. Rafael Muniz", "perfil": "Dentista", "cro": "", "calendar_id": "primary"},
                {"id": "secretaria", "nome": "Secretária", "perfil": "Secretária", "cro": "", "calendar_id": ""},
            ],
        }
    try:
        with open(_DB_PATH, "r", encoding="utf-8") as fp:
            data = json.load(fp)
            if isinstance(data, dict):
                data.setdefault("next_codigo", 1)
                data.setdefault("next_orcamento", 1)
                data.setdefault("next_agendamento", 1)
                data.setdefault("next_recebimento", 1)
                data.setdefault("pacientes", {})
                data.setdefault("prontuario", {})
                data.setdefault("orcamentos", {})
                data.setdefault("odontograma", {})
                data.setdefault("arquivos", {})
                data.setdefault("agendamentos", [])
                data.setdefault("recebimentos", [])
                data.setdefault("despesas_dentistas", [])
                data.setdefault("precadastros", {})
                data.setdefault("public_url", "")
                if not data.get("procedimentos"):
                    data["procedimentos"] = list(_PROCEDIMENTOS_PADRAO)
                data.setdefault("profissionais", [])
                return data
    except Exception:
        pass
    return {
        "next_codigo": 1,
        "next_orcamento": 1,
        "next_agendamento": 1,
        "next_recebimento": 1,
        "pacientes": {},
        "prontuario": {},
        "orcamentos": {},
        "odontograma": {},
        "arquivos": {},
        "agendamentos": [],
        "recebimentos": [],
        "despesas_dentistas": [],
        "precadastros": {},
        "public_url": "",
        "procedimentos": list(_PROCEDIMENTOS_PADRAO),
        "profissionais": [],
    }


def _salvar_db(data: dict[str, Any]) -> None:
    tmp = _DB_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fp:
        json.dump(data, fp, ensure_ascii=False, indent=2)
    os.replace(tmp, _DB_PATH)


def consultar_cpf(cpf: str) -> dict[str, Any]:
    """
    Valida o CPF matematicamente, verifica se já existe na clínica
    e, se configurado (JARVIS_CPF_API_URL / JARVIS_CPF_API_TOKEN), consulta API externa para trazer o nome oficial.
    """
    digs = limpar_cpf(cpf)
    valido = validar_cpf(digs)
    fmt = formatar_cpf(digs)
    if not valido:
        return {
            "ok": False,
            "valido": False,
            "cpf": digs,
            "cpf_formatado": fmt,
            "ja_cadastrado": False,
            "nome": "",
            "fonte": "validacao_local",
            "mensagem": "CPF inválido. Verifique os 11 dígitos.",
        }

    db = _carregar_db()
    existente = db["pacientes"].get(digs)
    if existente:
        return {
            "ok": True,
            "valido": True,
            "cpf": digs,
            "cpf_formatado": fmt,
            "ja_cadastrado": True,
            "nome": existente.get("nome", ""),
            "paciente": existente,
            "fonte": "cadastro_clinica",
            "mensagem": f"Paciente já cadastrado (#{existente.get('codigo')}): {existente.get('nome')}.",
        }

    api_url = (os.getenv("JARVIS_CPF_API_URL") or "").strip()
    api_token = (os.getenv("JARVIS_CPF_API_TOKEN") or "").strip()
    if api_url:
        try:
            url = api_url.replace("{cpf}", digs).replace("{token}", api_token)
            headers = {"Authorization": f"Bearer {api_token}"} if api_token else {}
            resp = httpx.get(url, headers=headers, timeout=8.0)
            if resp.status_code == 200:
                payload = resp.json()
                result_obj = payload.get("result") if isinstance(payload.get("result"), dict) else payload
                nome_api = (
                    result_obj.get("nome_da_pf")
                    or result_obj.get("nome")
                    or result_obj.get("name")
                    or ""
                ).strip()
                nasc_api = (
                    result_obj.get("data_nascimento")
                    or result_obj.get("nascimento")
                    or ""
                ).strip()
                if nome_api:
                    return {
                        "ok": True,
                        "valido": True,
                        "cpf": digs,
                        "cpf_formatado": fmt,
                        "ja_cadastrado": False,
                        "nome": nome_api,
                        "data_nascimento": nasc_api,
                        "fonte": "api_externa",
                        "mensagem": f"CPF válido! Nome oficial encontrado: {nome_api}.",
                    }
        except Exception as erro:
            return {
                "ok": True,
                "valido": True,
                "cpf": digs,
                "cpf_formatado": fmt,
                "ja_cadastrado": False,
                "nome": "",
                "fonte": "validacao_local",
                "mensagem": f"CPF válido matematicamente (consulta externa falhou: {erro}). Preencha o nome completo.",
            }

    return {
        "ok": True,
        "valido": True,
        "cpf": digs,
        "cpf_formatado": fmt,
        "ja_cadastrado": False,
        "nome": "",
        "fonte": "validacao_local",
        "api_configurada": bool(api_url),
        "mensagem": "CPF válido! Nenhuma API externa de CPF configurada no .env (preencha o nome manualmente).",
    }


def _resolver_cpf_paciente(db: dict[str, Any], identificador: str) -> str:
    raw = str(identificador or "").strip()
    if not raw:
        return ""
    digs = limpar_cpf(raw)
    if len(digs) == 11 and digs in db["pacientes"]:
        return digs
    if raw.startswith("#") or raw.isdigit():
        cod = raw.lstrip("#")
        if cod.isdigit():
            cod_int = int(cod)
            for cpf_k, pac in db["pacientes"].items():
                if int(pac.get("codigo") or 0) == cod_int:
                    return cpf_k
    q = _norm(raw)
    for cpf_k, pac in db["pacientes"].items():
        if _norm(pac.get("nome", "")) == q:
            return cpf_k
    for cpf_k, pac in db["pacientes"].items():
        if q in _norm(pac.get("nome", "")):
            return cpf_k
    return ""


def cadastrar_paciente(
    cpf: str,
    nome: str,
    telefone: str = "",
    email: str = "",
    data_nascimento: str = "",
    endereco: str = "",
    convenio: str = "Particular",
    observacoes: str = "",
) -> dict[str, Any]:
    digs = limpar_cpf(cpf)
    if not validar_cpf(digs):
        return {"ok": False, "erro": "CPF inválido. Informe um CPF com 11 dígitos válidos."}
    nome_limpo = " ".join(str(nome or "").strip().split())
    if len(nome_limpo) < 3:
        return {"ok": False, "erro": "Informe o nome completo do paciente."}

    db = _carregar_db()
    existente = db["pacientes"].get(digs)
    agora = _agora_iso()
    if existente:
        existente.update({
            "nome": nome_limpo,
            "telefone": telefone.strip() or existente.get("telefone", ""),
            "email": email.strip() or existente.get("email", ""),
            "data_nascimento": data_nascimento.strip() or existente.get("data_nascimento", ""),
            "endereco": endereco.strip() or existente.get("endereco", ""),
            "convenio": convenio.strip() or existente.get("convenio", "Particular"),
            "observacoes": observacoes.strip() or existente.get("observacoes", ""),
            "atualizado_em": agora,
        })
        _salvar_db(db)
        return {"ok": True, "novo": False, "paciente": existente}

    codigo = int(db.get("next_codigo") or 1)
    db["next_codigo"] = codigo + 1
    paciente = {
        "cpf": digs,
        "cpf_formatado": formatar_cpf(digs),
        "codigo": codigo,
        "nome": nome_limpo,
        "telefone": telefone.strip(),
        "email": email.strip(),
        "data_nascimento": data_nascimento.strip(),
        "endereco": endereco.strip(),
        "convenio": convenio.strip() or "Particular",
        "observacoes": observacoes.strip(),
        "anamnese": {
            "queixa_principal": "",
            "alergias": "",
            "medicamentos": "",
            "condicoes": "",
            "observacoes": "",
        },
        "criado_em": agora,
        "atualizado_em": agora,
    }
    db["pacientes"][digs] = paciente
    db["prontuario"].setdefault(digs, [])
    _salvar_db(db)
    return {"ok": True, "novo": True, "paciente": paciente}


def atualizar_anamnese(cpf_ou_codigo: str, anamnese: dict[str, Any]) -> dict[str, Any]:
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado."}
    pac = db["pacientes"][cpf_k]
    atual = pac.get("anamnese") or {}
    for k in ("queixa_principal", "alergias", "medicamentos", "condicoes", "observacoes"):
        if k in anamnese:
            atual[k] = str(anamnese[k] or "").strip()
    pac["anamnese"] = atual
    pac["atualizado_em"] = _agora_iso()
    _salvar_db(db)
    return {"ok": True, "paciente": pac}


def buscar_pacientes(termo: str = "", criterio: str = "todos") -> dict[str, Any]:
    db = _carregar_db()
    q = _norm(termo)
    q_digs = limpar_cpf(termo)
    lista = []
    for pac in db["pacientes"].values():
        if not q:
            lista.append(pac)
            continue
        match = False
        if criterio == "cpf":
            match = bool(q_digs) and q_digs in pac.get("cpf", "")
        elif criterio == "codigo":
            match = str(pac.get("codigo", "")) == termo.lstrip("#").strip()
        elif criterio == "telefone":
            tel_d = re.sub(r"\D+", "", pac.get("telefone", ""))
            match = bool(q_digs) and q_digs in tel_d
        elif criterio == "nome":
            match = q in _norm(pac.get("nome", ""))
        else:
            tel_d = re.sub(r"\D+", "", pac.get("telefone", ""))
            match = (
                q in _norm(pac.get("nome", ""))
                or (bool(q_digs) and q_digs in pac.get("cpf", ""))
                or (bool(q_digs) and q_digs in tel_d)
                or str(pac.get("codigo", "")) == termo.lstrip("#").strip()
            )
        if match:
            lista.append(pac)

    lista.sort(key=lambda x: x.get("atualizado_em") or "", reverse=True)
    return {"ok": True, "pacientes": lista, "total": len(db["pacientes"])}


def obter_paciente(cpf_ou_codigo: str) -> dict[str, Any]:
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado."}
    pac = db["pacientes"][cpf_k]
    entradas = list(db["prontuario"].get(cpf_k) or [])
    entradas.sort(key=lambda e: e.get("criado_em") or "", reverse=True)
    orcs = list(db["orcamentos"].get(cpf_k) or [])
    orcs.sort(key=lambda o: o.get("criado_em") or "", reverse=True)
    odonto = db["odontograma"].get(cpf_k) or {}
    arqs = list((db.get("arquivos") or {}).get(cpf_k) or [])
    arqs.sort(key=lambda a: a.get("criado_em") or "", reverse=True)
    recs = [r for r in (db.get("recebimentos") or []) if r.get("cpf") == cpf_k]
    recs.sort(key=lambda r: r.get("criado_em") or "", reverse=True)
    return {
        "ok": True,
        "paciente": pac,
        "prontuario": entradas,
        "orcamentos": orcs,
        "odontograma": odonto,
        "arquivos": arqs,
        "pastas_arquivos": _PASTAS_ARQUIVOS,
        "recebimentos": recs,
    }


def adicionar_registro_prontuario(
    cpf_ou_codigo: str,
    texto: str,
    autor_nome: str = "Dr. Rafael Muniz",
    autor_perfil: str = "Dentista",
    tipo: str = "evolucao",
    marcador: str = "",
    procedimento: str = "",
) -> dict[str, Any]:
    txt = str(texto or "").strip()
    if not txt:
        return {"ok": False, "erro": "O texto da evolução/registro não pode ficar vazio."}
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado para registrar no prontuário."}

    agora_iso = _agora_iso()
    agora_br = _agora_br()
    entrada = {
        "id": f"pr_{int(datetime.now(_TZ_SP).timestamp() * 1000)}",
        "cpf": cpf_k,
        "criado_em": agora_iso,
        "data_hora_br": agora_br,
        "autor_nome": (autor_nome or "Dr. Rafael Muniz").strip(),
        "autor_perfil": (autor_perfil or "Dentista").strip(),
        "tipo": (tipo or "evolucao").strip().lower(),
        "marcador": marcador.strip(),
        "procedimento": procedimento.strip(),
        "texto": txt,
    }
    lista = db["prontuario"].setdefault(cpf_k, [])
    lista.append(entrada)
    db["pacientes"][cpf_k]["atualizado_em"] = agora_iso
    _salvar_db(db)
    return {"ok": True, "entrada": entrada, "paciente": db["pacientes"][cpf_k]}


def obter_resumo_clinica() -> dict[str, Any]:
    db = _carregar_db()
    hoje_br = datetime.now(_TZ_SP).strftime("%d/%m/%Y")
    total_evolucoes_hoje = 0
    ultimas_entradas = []
    for cpf_k, entradas in db["prontuario"].items():
        pac_nome = db["pacientes"].get(cpf_k, {}).get("nome", cpf_k)
        for e in entradas:
            if str(e.get("data_hora_br", "")).startswith(hoje_br):
                total_evolucoes_hoje += 1
            ultimas_entradas.append({**e, "paciente_nome": pac_nome})
    ultimas_entradas.sort(key=lambda x: x.get("criado_em") or "", reverse=True)
    return {
        "ok": True,
        "total_pacientes": len(db["pacientes"]),
        "evolucoes_hoje": total_evolucoes_hoje,
        "profissionais": db.get("profissionais") or [],
        "ultimas_entradas": ultimas_entradas[:12],
    }


def listar_procedimentos(area: str = "") -> dict[str, Any]:
    db = _carregar_db()
    procs = list(db.get("procedimentos") or [])
    areas = sorted({str(p.get("area") or "Outros") for p in procs})
    if area.strip():
        a_norm = _norm(area)
        procs = [p for p in procs if a_norm in _norm(p.get("area", ""))]
    procs.sort(key=lambda p: (str(p.get("area", "")), str(p.get("nome", ""))))
    return {"ok": True, "procedimentos": procs, "areas": areas}


def salvar_procedimento(
    area: str,
    nome: str,
    valor_padrao: float,
    comissao_pct: float = 40.0,
    proc_id: str = "",
) -> dict[str, Any]:
    area_s = " ".join(str(area or "Outros").strip().split())
    nome_s = " ".join(str(nome or "").strip().split())
    if not nome_s:
        return {"ok": False, "erro": "Informe o nome do procedimento."}
    db = _carregar_db()
    procs = list(db.get("procedimentos") or [])
    pid = proc_id.strip() or f"proc_{int(datetime.now(_TZ_SP).timestamp() * 1000)}"
    item = {
        "id": pid,
        "area": area_s,
        "nome": nome_s,
        "valor_padrao": round(float(valor_padrao or 0.0), 2),
        "comissao_pct": round(float(comissao_pct or 40.0), 1),
    }
    idx = next((i for i, p in enumerate(procs) if p.get("id") == pid), -1)
    if idx >= 0:
        procs[idx] = item
    else:
        procs.append(item)
    db["procedimentos"] = procs
    _salvar_db(db)
    return {"ok": True, "procedimento": item}


def atualizar_dente_odontograma(
    cpf_ou_codigo: str,
    dente_regiao: str,
    status: str,
    nota: str = "",
) -> dict[str, Any]:
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado."}
    dente = str(dente_regiao or "").strip()
    if not dente:
        return {"ok": False, "erro": "Informe o dente ou região (ex.: 11, 46, Arcada Superior)."}
    odonto = db["odontograma"].setdefault(cpf_k, {})
    if _norm(status) in ("limpar", "remover", "sadio"):
        odonto.pop(dente, None)
    else:
        odonto[dente] = {
            "dente": dente,
            "status": str(status).strip(),
            "nota": str(nota or "").strip(),
            "atualizado_em": _agora_br(),
        }
    db["pacientes"][cpf_k]["atualizado_em"] = _agora_iso()
    _salvar_db(db)
    return {"ok": True, "odontograma": odonto}


def criar_orcamento(
    cpf_ou_codigo: str,
    itens: list[dict[str, Any]],
    profissional: str = "Dr. Rafael Muniz",
    desconto: float = 0.0,
    observacao: str = "",
) -> dict[str, Any]:
    if not itens:
        return {"ok": False, "erro": "Adicione pelo menos um procedimento ao orçamento."}
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado para gerar orçamento."}

    itens_norm = []
    subtotal = 0.0
    for it in itens:
        nome_p = str(it.get("nome") or it.get("procedimento") or "").strip()
        if not nome_p:
            continue
        area_p = str(it.get("area") or "Outros").strip()
        regiao = str(it.get("dente_regiao") or "Boca toda").strip()
        valor = round(float(it.get("valor") or it.get("valor_padrao") or 0.0), 2)
        subtotal += valor
        itens_norm.append({
            "procedimento": nome_p,
            "area": area_p,
            "dente_regiao": regiao,
            "valor": valor,
            "status_execucao": "PENDENTE",
        })
    if not itens_norm:
        return {"ok": False, "erro": "Nenhum item válido informado."}

    desc = max(0.0, round(float(desconto or 0.0), 2))
    total = max(0.0, round(subtotal - desc, 2))
    num = int(db.get("next_orcamento") or 1)
    db["next_orcamento"] = num + 1
    orc = {
        "id": f"orc_{num}",
        "numero": num,
        "cpf": cpf_k,
        "profissional": (profissional or "Dr. Rafael Muniz").strip(),
        "itens": itens_norm,
        "subtotal": round(subtotal, 2),
        "desconto": desc,
        "total": total,
        "status": "PENDENTE",
        "observacao": str(observacao or "").strip(),
        "criado_em": _agora_iso(),
        "data_hora_br": _agora_br(),
        "aprovado_em": "",
    }
    db["orcamentos"].setdefault(cpf_k, []).append(orc)
    db["pacientes"][cpf_k]["atualizado_em"] = _agora_iso()
    _salvar_db(db)
    return {"ok": True, "orcamento": orc, "paciente": db["pacientes"][cpf_k]}


def alterar_status_orcamento(
    cpf_ou_codigo: str,
    orcamento_id: str,
    novo_status: str,
) -> dict[str, Any]:
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado."}
    orcs = db["orcamentos"].get(cpf_k) or []
    alvo = next((o for o in orcs if o.get("id") == orcamento_id), None)
    if not alvo:
        return {"ok": False, "erro": "Orçamento não encontrado."}

    st = str(novo_status or "").strip().upper()
    if st not in ("PENDENTE", "APROVADO", "CANCELADO"):
        return {"ok": False, "erro": "Status inválido (use PENDENTE, APROVADO ou CANCELADO)."}
    alvo["status"] = st
    if st == "APROVADO":
        alvo["aprovado_em"] = _agora_br()
        odonto = db["odontograma"].setdefault(cpf_k, {})
        for it in alvo.get("itens") or []:
            reg = str(it.get("dente_regiao") or "").strip()
            if reg and reg not in ("Boca toda", "Boca toda (arcadas)"):
                odonto[reg] = {
                    "dente": reg,
                    "status": "A fazer",
                    "nota": it.get("procedimento", ""),
                    "atualizado_em": _agora_br(),
                }
        db["prontuario"].setdefault(cpf_k, []).append({
            "id": f"pr_{int(datetime.now(_TZ_SP).timestamp() * 1000)}",
            "cpf": cpf_k,
            "criado_em": _agora_iso(),
            "data_hora_br": _agora_br(),
            "autor_nome": alvo.get("profissional") or "Sistema",
            "autor_perfil": "Sistema",
            "tipo": "nota",
            "marcador": "Orçamento Aprovado",
            "procedimento": f"Orçamento #{alvo.get('numero')} (R$ {alvo.get('total', 0):.2f})",
            "texto": f"Orçamento #{alvo.get('numero')} aprovado no valor de R$ {alvo.get('total', 0):.2f} ({len(alvo.get('itens') or [])} procedimento(s)).",
        })
    db["pacientes"][cpf_k]["atualizado_em"] = _agora_iso()
    _salvar_db(db)
    return {"ok": True, "orcamento": alvo}


def obter_kpis_orcamentos() -> dict[str, Any]:
    db = _carregar_db()
    total_qtd = 0
    valor_orcado = 0.0
    valor_aprovado = 0.0
    valor_cancelado = 0.0
    qtd_aprovado = 0
    for orcs in (db.get("orcamentos") or {}).values():
        for o in orcs:
            total_qtd += 1
            v = float(o.get("total") or 0.0)
            valor_orcado += v
            st = o.get("status")
            if st == "APROVADO":
                qtd_aprovado += 1
                valor_aprovado += v
            elif st == "CANCELADO":
                valor_cancelado += v
    conv = round((qtd_aprovado / total_qtd) * 100.0, 1) if total_qtd else 0.0
    ticket = round((valor_aprovado / qtd_aprovado), 2) if qtd_aprovado else 0.0
    return {
        "ok": True,
        "total_orcamentos": total_qtd,
        "aprovados": qtd_aprovado,
        "valor_orcado": round(valor_orcado, 2),
        "valor_aprovado": round(valor_aprovado, 2),
        "valor_cancelado": round(valor_cancelado, 2),
        "conversao_pct": conv,
        "ticket_medio": ticket,
    }


_STATUS_AGENDA_CORES: dict[str, dict[str, str]] = {
    "AGENDADA": {"label": "Agendada", "google_cor": "ciano", "hex": "#00a4a6"},
    "CONFIRMADA": {"label": "Confirmada", "google_cor": "verde", "hex": "#14c200"},
    "AGUARDANDO": {"label": "Aguardando", "google_cor": "ciano", "hex": "#18fff6"},
    "EM_ATENDIMENTO": {"label": "Em Atendimento", "google_cor": "azul", "hex": "#00e6dd"},
    "ATENDIDA": {"label": "Atendida", "google_cor": "verde", "hex": "#00aaa4"},
    "CANCELADA": {"label": "Cancelada", "google_cor": "vermelho", "hex": "#ff6b6b"},
    "FALTOU": {"label": "Faltou", "google_cor": "vermelho", "hex": "#ff0000"},
    "REAGENDAR": {"label": "Reagendar", "google_cor": "cinza", "hex": "#9e9e9e"},
}


def _get_google_workspace():
    try:
        from google_workspace import google_workspace
        return google_workspace
    except Exception:
        return None


def _get_power_tools():
    try:
        import jarvis_power_tools as pt
        return pt
    except Exception:
        return None


def configurar_profissional_agenda(
    nome: str,
    profissional_id: str = "",
    cro: str = "",
    criar_no_google: bool = True,
    calendar_id: str = "",
) -> dict[str, Any]:
    nome_s = " ".join(str(nome or "").strip().split())
    if not nome_s:
        return {"ok": False, "erro": "Informe o nome do profissional/dentista."}
    db = _carregar_db()
    profs = list(db.get("profissionais") or [])
    pid = profissional_id.strip() or re.sub(r"[^a-z0-9]+", "_", _norm(nome_s)).strip("_")

    cal_id = calendar_id.strip()
    google_msg = ""
    if criar_no_google and not cal_id:
        gw = _get_google_workspace()
        if gw is not None:
            try:
                criado = gw.create_calendar(
                    summary=f"Agenda Odonto - {nome_s}",
                    description=f"Agenda odontológica de {nome_s} (Jarvis Clínica)",
                    color="ciano",
                )
                cal_id = str(criado.get("id") or "")
                google_msg = f"Agenda Google criada ({cal_id})."
            except Exception as err:
                google_msg = f"Aviso Google Calendar: {err}"

    item = {
        "id": pid,
        "nome": nome_s,
        "perfil": "Dentista",
        "cro": cro.strip(),
        "calendar_id": cal_id or "primary",
    }
    idx = next((i for i, p in enumerate(profs) if p.get("id") == pid), -1)
    if idx >= 0:
        if not cal_id and profs[idx].get("calendar_id"):
            item["calendar_id"] = profs[idx]["calendar_id"]
        profs[idx] = item
    else:
        profs.append(item)
    db["profissionais"] = profs
    _salvar_db(db)
    return {"ok": True, "profissional": item, "mensagem": google_msg or "Profissional salvo."}


def _parse_data_hora(valor: str) -> datetime:
    raw = str(valor or "").strip()
    for fmt in ("%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M", "%d/%m/%Y %H:%M", "%Y-%m-%dT%H:%M:%S"):
        try:
            dt = datetime.strptime(raw[:19], fmt)
            return dt.replace(tzinfo=_TZ_SP)
        except ValueError:
            continue
    dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    return dt.astimezone(_TZ_SP) if dt.tzinfo else dt.replace(tzinfo=_TZ_SP)


def listar_agendamentos(data_filtro: str = "", profissional_id: str = "") -> dict[str, Any]:
    db = _carregar_db()
    ags = list(db.get("agendamentos") or [])
    if data_filtro.strip():
        df = data_filtro.strip()
        ags = [a for a in ags if str(a.get("data_iso", "")).startswith(df)]
    if profissional_id.strip():
        ags = [a for a in ags if a.get("profissional_id") == profissional_id.strip()]
    ags.sort(key=lambda a: a.get("inicio_iso") or "")
    return {
        "ok": True,
        "agendamentos": ags,
        "profissionais": [p for p in (db.get("profissionais") or []) if p.get("perfil") == "Dentista"],
        "cores_status": _STATUS_AGENDA_CORES,
    }


def agendar_consulta(
    cpf_ou_nome: str,
    data_hora_inicio: str,
    profissional_id: str = "dr_rafael",
    duracao_min: int = 60,
    procedimento: str = "Consulta / Avaliação",
    observacao: str = "",
    enviar_whatsapp: bool = True,
) -> dict[str, Any]:
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_nome)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado. Cadastre o CPF primeiro."}
    pac = db["pacientes"][cpf_k]

    profs = db.get("profissionais") or []
    prof = next((p for p in profs if p.get("id") == profissional_id or _norm(profissional_id) in _norm(p.get("nome", ""))), None)
    if not prof:
        prof = {"id": "dr_rafael", "nome": "Dr. Rafael Muniz", "perfil": "Dentista", "calendar_id": "primary"}

    try:
        dt_ini = _parse_data_hora(data_hora_inicio)
    except Exception:
        return {"ok": False, "erro": f"Data/hora inválida: '{data_hora_inicio}'. Use YYYY-MM-DD HH:MM."}

    dur = max(15, int(duracao_min or 60))
    dt_fim = dt_ini + timedelta(minutes=dur)
    cal_id = str(prof.get("calendar_id") or "primary").strip() or "primary"

    google_event_id = ""
    google_status = ""
    gw = _get_google_workspace()
    if gw is not None:
        try:
            ev = gw.create_calendar_event(
                summary=f"{pac['nome']} (#{pac['codigo']}) — {procedimento}",
                start_iso=dt_ini.isoformat(),
                end_iso=dt_fim.isoformat(),
                description=f"Paciente: {pac['nome']} | CPF: {pac['cpf_formatado']} | Tel: {pac.get('telefone', '')}\nProcedimento: {procedimento}\nObs: {observacao}",
                color=_STATUS_AGENDA_CORES["AGENDADA"]["google_cor"],
                calendar_id=cal_id,
            )
            google_event_id = str(ev.get("id") or "")
            google_status = "Google Calendar sincronizado"
        except Exception as err:
            google_status = f"Agenda local salva (Google Calendar indisponível: {err})"

    num = int(db.get("next_agendamento") or 1)
    db["next_agendamento"] = num + 1
    ag = {
        "id": f"ag_{num}",
        "numero": num,
        "cpf": cpf_k,
        "paciente_nome": pac["nome"],
        "paciente_codigo": pac["codigo"],
        "paciente_telefone": pac.get("telefone", ""),
        "profissional_id": prof["id"],
        "profissional_nome": prof["nome"],
        "data_iso": dt_ini.strftime("%Y-%m-%d"),
        "data_br": dt_ini.strftime("%d/%m/%Y"),
        "hora_inicio": dt_ini.strftime("%H:%M"),
        "hora_fim": dt_fim.strftime("%H:%M"),
        "inicio_iso": dt_ini.isoformat(),
        "fim_iso": dt_fim.isoformat(),
        "duracao_min": dur,
        "procedimento": procedimento.strip() or "Consulta",
        "observacao": observacao.strip(),
        "status": "AGENDADA",
        "google_calendar_id": cal_id,
        "google_event_id": google_event_id,
        "confirmacao_1dia_enviada": False,
        "criado_em": _agora_iso(),
    }
    db["agendamentos"].append(ag)

    wa_status = ""
    if enviar_whatsapp and (pac.get("telefone") or pac.get("nome")):
        pt = _get_power_tools()
        if pt is not None:
            destino = pac.get("telefone") or pac["nome"]
            msg_wa = (
                f"Olá {pac['nome'].split()[0]}! Sua consulta odontológica foi agendada para "
                f"{ag['data_br']} às {ag['hora_inicio']} com {prof['nome']} ({ag['procedimento']})."
            )
            try:
                wa_status = pt.enviar_whatsapp_automatico(destino, msg_wa, True)
            except Exception as err:
                wa_status = f"WhatsApp não enviado: {err}"

    db["prontuario"].setdefault(cpf_k, []).append({
        "id": f"pr_{int(datetime.now(_TZ_SP).timestamp() * 1000)}",
        "cpf": cpf_k,
        "criado_em": _agora_iso(),
        "data_hora_br": _agora_br(),
        "autor_nome": prof["nome"],
        "autor_perfil": "Secretária",
        "tipo": "whatsapp" if "enviado" in wa_status.lower() else "nota",
        "marcador": "Agendamento",
        "procedimento": ag["procedimento"],
        "texto": f"Consulta agendada para {ag['data_br']} às {ag['hora_inicio']} com {prof['nome']}. {wa_status}".strip(),
    })
    _salvar_db(db)
    return {"ok": True, "agendamento": ag, "google_status": google_status, "whatsapp_status": wa_status}


def alterar_status_consulta(agendamento_id: str, novo_status: str) -> dict[str, Any]:
    st = str(novo_status or "").strip().upper()
    if st not in _STATUS_AGENDA_CORES:
        return {"ok": False, "erro": f"Status inválido. Use: {', '.join(_STATUS_AGENDA_CORES.keys())}"}
    db = _carregar_db()
    ag = next((a for a in (db.get("agendamentos") or []) if a.get("id") == agendamento_id), None)
    if not ag:
        return {"ok": False, "erro": "Agendamento não encontrado."}

    ag["status"] = st
    google_msg = ""
    if ag.get("google_event_id"):
        gw = _get_google_workspace()
        if gw is not None:
            try:
                gw.change_event_color(
                    ag["google_event_id"],
                    _STATUS_AGENDA_CORES[st]["google_cor"],
                    calendar_id=ag.get("google_calendar_id") or "primary",
                )
                google_msg = f"Cor atualizada no Google Calendar ({_STATUS_AGENDA_CORES[st]['google_cor']})."
            except Exception as err:
                google_msg = f"Aviso Google: {err}"

    _salvar_db(db)
    return {"ok": True, "agendamento": ag, "google_status": google_msg}


def disparar_confirmacoes_amanha() -> dict[str, Any]:
    db = _carregar_db()
    amanha = (datetime.now(_TZ_SP) + timedelta(days=1)).strftime("%Y-%m-%d")
    pt = _get_power_tools()
    enviados = []
    erros = []
    for ag in db.get("agendamentos") or []:
        if ag.get("data_iso") == amanha and ag.get("status") == "AGENDADA" and not ag.get("confirmacao_1dia_enviada"):
            destino = ag.get("paciente_telefone") or ag.get("paciente_nome")
            if not destino or pt is None:
                erros.append(f"{ag.get('paciente_nome')}: sem telefone/WhatsApp")
                continue
            msg = (
                f"Olá {str(ag.get('paciente_nome', '')).split()[0]}! Lembrando da sua consulta odontológica "
                f"amanhã ({ag['data_br']}) às {ag['hora_inicio']} com {ag['profissional_nome']}. "
                "Podemos confirmar sua presença? Responda SIM para confirmar ou REAGENDAR se precisar trocar."
            )
            res = pt.enviar_whatsapp_automatico(destino, msg, True)
            if "enviado" in res.lower():
                ag["confirmacao_1dia_enviada"] = True
                enviados.append(ag["paciente_nome"])
            else:
                erros.append(f"{ag['paciente_nome']}: {res}")
    _salvar_db(db)
    return {"ok": True, "data_alvo": amanha, "enviados": enviados, "erros": erros}


# ---------------------------------------------------------------------------
# FASE 4: ARQUIVOS CLÍNICOS (FOTOS, RAIO-X, TOMOGRAFIAS)
# ---------------------------------------------------------------------------
def salvar_arquivo_paciente(
    cpf_ou_codigo: str,
    pasta: str,
    nome_arquivo: str,
    base64_conteudo: str,
    mimetype: str = "",
    observacao: str = "",
) -> dict[str, Any]:
    import base64
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado."}
    pasta_limpa = pasta.strip() if pasta.strip() in _PASTAS_ARQUIVOS else "Avaliação Clínica"
    nome_seguro = re.sub(r"[^a-zA-Z0-9._-]+", "_", os.path.basename(nome_arquivo or "arquivo"))
    if not nome_seguro:
        nome_seguro = "arquivo.bin"
    ts_id = int(datetime.now(_TZ_SP).timestamp() * 1000)
    pasta_slug = re.sub(r"[^a-z0-9]+", "_", _norm(pasta_limpa)).strip("_")
    dir_destino = os.path.join(_ARQUIVOS_DIR, cpf_k, pasta_slug)
    os.makedirs(dir_destino, exist_ok=True)
    nome_disco = f"{ts_id}_{nome_seguro}"
    caminho_disco = os.path.join(dir_destino, nome_disco)
    try:
        raw_bytes = base64.b64decode(base64_conteudo)
        with open(caminho_disco, "wb") as fp:
            fp.write(raw_bytes)
    except Exception as err:
        return {"ok": False, "erro": f"Falha ao gravar arquivo: {err}"}

    item = {
        "id": f"arq_{ts_id}",
        "cpf": cpf_k,
        "pasta": pasta_limpa,
        "pasta_slug": pasta_slug,
        "nome": nome_arquivo.strip() or nome_seguro,
        "nome_disco": nome_disco,
        "mimetype": mimetype.strip() or "application/octet-stream",
        "tamanho_kb": round(len(raw_bytes) / 1024.0, 1),
        "observacao": observacao.strip(),
        "data_hora_br": _agora_br(),
        "criado_em": _agora_iso(),
    }
    db.setdefault("arquivos", {}).setdefault(cpf_k, []).append(item)
    db["pacientes"][cpf_k]["atualizado_em"] = _agora_iso()
    _salvar_db(db)
    return {"ok": True, "arquivo": item}


def excluir_arquivo_paciente(cpf_ou_codigo: str, arquivo_id: str) -> dict[str, Any]:
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado."}
    lista = list((db.get("arquivos") or {}).get(cpf_k) or [])
    alvo = next((a for a in lista if a.get("id") == arquivo_id), None)
    if not alvo:
        return {"ok": False, "erro": "Arquivo não encontrado."}
    caminho = os.path.join(_ARQUIVOS_DIR, cpf_k, alvo.get("pasta_slug", ""), alvo.get("nome_disco", ""))
    try:
        if os.path.isfile(caminho):
            os.remove(caminho)
    except Exception:
        pass
    db["arquivos"][cpf_k] = [a for a in lista if a.get("id") != arquivo_id]
    _salvar_db(db)
    return {"ok": True}


# ---------------------------------------------------------------------------
# FASE 5: RECEBIMENTOS, REPASSES DE DENTISTAS E IMPOSTO DE RENDA (IR)
# ---------------------------------------------------------------------------
def registrar_recebimento(
    cpf_ou_codigo: str,
    valor: float,
    forma_pagamento: str = "PIX",
    profissional_id: str = "dr_rafael",
    descricao: str = "Atendimento odontológico",
    comissao_pct: float = 40.0,
    emitir_recibo_ir: bool = True,
    status: str = "PAGO",
) -> dict[str, Any]:
    val = round(float(valor or 0.0), 2)
    if val <= 0:
        return {"ok": False, "erro": "Informe um valor maior que zero."}
    db = _carregar_db()
    cpf_k = _resolver_cpf_paciente(db, cpf_ou_codigo)
    if not cpf_k:
        return {"ok": False, "erro": "Paciente não encontrado."}
    pac = db["pacientes"][cpf_k]
    profs = db.get("profissionais") or []
    prof = next((p for p in profs if p.get("id") == profissional_id or _norm(profissional_id) in _norm(p.get("nome", ""))), None)
    if not prof:
        prof = {"id": "dr_rafael", "nome": "Dr. Rafael Muniz"}

    pct = max(0.0, min(100.0, float(comissao_pct or 40.0)))
    repasse_val = round(val * (pct / 100.0), 2)
    num = int(db.get("next_recebimento") or 1)
    db["next_recebimento"] = num + 1
    agora_dt = datetime.now(_TZ_SP)
    st = str(status or "PAGO").strip().upper()
    rec = {
        "id": f"rec_{num}",
        "numero": num,
        "cpf": cpf_k,
        "cpf_formatado": pac.get("cpf_formatado", formatar_cpf(cpf_k)),
        "paciente_nome": pac["nome"],
        "paciente_codigo": pac["codigo"],
        "profissional_id": prof["id"],
        "profissional_nome": prof["nome"],
        "descricao": str(descricao or "Atendimento odontológico").strip(),
        "forma_pagamento": str(forma_pagamento or "PIX").strip().upper(),
        "valor": val,
        "comissao_pct": pct,
        "valor_repasse": repasse_val,
        "repasse_pago": False,
        "status": st if st in ("PAGO", "PENDENTE") else "PAGO",
        "emitir_recibo_ir": bool(emitir_recibo_ir),
        "mes_ano": agora_dt.strftime("%Y-%m"),
        "ano": agora_dt.strftime("%Y"),
        "data_br": agora_dt.strftime("%d/%m/%Y"),
        "data_hora_br": _agora_br(),
        "criado_em": _agora_iso(),
    }
    db.setdefault("recebimentos", []).append(rec)
    db["pacientes"][cpf_k]["atualizado_em"] = _agora_iso()
    _salvar_db(db)
    return {"ok": True, "recebimento": rec}


def alterar_status_recebimento(recebimento_id: str, novo_status: str) -> dict[str, Any]:
    db = _carregar_db()
    rec = next((r for r in (db.get("recebimentos") or []) if r.get("id") == recebimento_id), None)
    if not rec:
        return {"ok": False, "erro": "Recebimento não encontrado."}
    st = str(novo_status or "").strip().upper()
    if st not in ("PAGO", "PENDENTE", "CANCELADO"):
        return {"ok": False, "erro": "Status inválido."}
    rec["status"] = st
    _salvar_db(db)
    return {"ok": True, "recebimento": rec}


def registrar_despesa_dentista(profissional_id: str, descricao: str, valor: float) -> dict[str, Any]:
    val = round(float(valor or 0.0), 2)
    if val <= 0 or not str(descricao or "").strip():
        return {"ok": False, "erro": "Informe descrição e valor positivo."}
    db = _carregar_db()
    agora_dt = datetime.now(_TZ_SP)
    item = {
        "id": f"desp_{int(agora_dt.timestamp() * 1000)}",
        "profissional_id": profissional_id.strip() or "dr_rafael",
        "descricao": str(descricao).strip(),
        "valor": val,
        "mes_ano": agora_dt.strftime("%Y-%m"),
        "data_br": agora_dt.strftime("%d/%m/%Y"),
    }
    db.setdefault("despesas_dentistas", []).append(item)
    _salvar_db(db)
    return {"ok": True, "despesa": item}


def obter_fechamento_financeiro(mes_ano: str = "", profissional_id: str = "") -> dict[str, Any]:
    db = _carregar_db()
    mes_alvo = mes_ano.strip() or datetime.now(_TZ_SP).strftime("%Y-%m")
    recs = [r for r in (db.get("recebimentos") or []) if r.get("status") != "CANCELADO"]
    if mes_alvo != "todos":
        recs = [r for r in recs if r.get("mes_ano") == mes_alvo]
    if profissional_id.strip():
        recs = [r for r in recs if r.get("profissional_id") == profissional_id.strip()]

    desps = [d for d in (db.get("despesas_dentistas") or [])]
    if mes_alvo != "todos":
        desps = [d for d in desps if d.get("mes_ano") == mes_alvo]
    if profissional_id.strip():
        desps = [d for d in desps if d.get("profissional_id") == profissional_id.strip()]

    total_recebido = round(sum(float(r.get("valor") or 0) for r in recs if r.get("status") == "PAGO"), 2)
    total_pendente = round(sum(float(r.get("valor") or 0) for r in recs if r.get("status") == "PENDENTE"), 2)
    repasse_a_pagar = round(sum(float(r.get("valor_repasse") or 0) for r in recs if r.get("status") == "PAGO" and not r.get("repasse_pago")), 2)
    repasse_pago = round(sum(float(r.get("valor_repasse") or 0) for r in recs if r.get("repasse_pago")), 2)
    total_despesas = round(sum(float(d.get("valor") or 0) for d in desps), 2)
    liquido_a_pagar = max(0.0, round(repasse_a_pagar - total_despesas, 2))

    por_forma: dict[str, float] = {}
    for r in recs:
        if r.get("status") == "PAGO":
            fp = str(r.get("forma_pagamento") or "OUTROS")
            por_forma[fp] = round(por_forma.get(fp, 0.0) + float(r.get("valor") or 0), 2)

    return {
        "ok": True,
        "mes_ano": mes_alvo,
        "total_recebido": total_recebido,
        "total_pendente": total_pendente,
        "repasse_bruto_a_pagar": repasse_a_pagar,
        "repasse_pago": repasse_pago,
        "despesas_dentistas": total_despesas,
        "repasse_liquido_a_pagar": liquido_a_pagar,
        "por_forma_pagamento": por_forma,
        "recebimentos": sorted(recs, key=lambda x: x.get("criado_em") or "", reverse=True),
        "despesas": desps,
    }


def quitar_repasses_dentista(profissional_id: str = "", mes_ano: str = "") -> dict[str, Any]:
    db = _carregar_db()
    mes_alvo = mes_ano.strip() or datetime.now(_TZ_SP).strftime("%Y-%m")
    qtd = 0
    total_quitado = 0.0
    for r in db.get("recebimentos") or []:
        if r.get("status") == "PAGO" and not r.get("repasse_pago"):
            if mes_alvo != "todos" and r.get("mes_ano") != mes_alvo:
                continue
            if profissional_id.strip() and r.get("profissional_id") != profissional_id.strip():
                continue
            r["repasse_pago"] = True
            qtd += 1
            total_quitado += float(r.get("valor_repasse") or 0)
    _salvar_db(db)
    return {"ok": True, "quitados": qtd, "total_quitado": round(total_quitado, 2)}


def obter_relatorio_ir(ano: str = "") -> dict[str, Any]:
    db = _carregar_db()
    ano_alvo = ano.strip() or datetime.now(_TZ_SP).strftime("%Y")
    recs = [
        r for r in (db.get("recebimentos") or [])
        if r.get("status") == "PAGO" and str(r.get("ano") or "") == ano_alvo
    ]
    meses: dict[str, dict[str, float]] = {}
    for m in range(1, 13):
        k = f"{ano_alvo}-{m:02d}"
        meses[k] = {"receita_bruta": 0.0, "repasse_dentistas": 0.0, "base_liquida": 0.0}
    for r in recs:
        k = str(r.get("mes_ano") or "")
        if k in meses:
            val = float(r.get("valor") or 0)
            rep = float(r.get("valor_repasse") or 0) if r.get("repasse_pago") else 0.0
            meses[k]["receita_bruta"] = round(meses[k]["receita_bruta"] + val, 2)
            meses[k]["repasse_dentistas"] = round(meses[k]["repasse_dentistas"] + rep, 2)
            meses[k]["base_liquida"] = round(meses[k]["receita_bruta"] - meses[k]["repasse_dentistas"], 2)

    recibos_ir = [
        {
            "numero_recibo": f"IR-{ano_alvo}-{r['numero']:04d}",
            "data_br": r.get("data_br"),
            "paciente_nome": r.get("paciente_nome"),
            "cpf_paciente": r.get("cpf_formatado"),
            "descricao": r.get("descricao"),
            "forma_pagamento": r.get("forma_pagamento"),
            "valor": r.get("valor"),
        }
        for r in recs if r.get("emitir_recibo_ir", True)
    ]
    total_anual = round(sum(float(r.get("valor") or 0) for r in recs), 2)
    total_repasses = round(sum(m["repasse_dentistas"] for m in meses.values()), 2)
    return {
        "ok": True,
        "ano": ano_alvo,
        "total_receita_anual": total_anual,
        "total_repasses_pagos": total_repasses,
        "base_liquida_anual": round(total_anual - total_repasses, 2),
        "meses": meses,
        "recibos_ir": recibos_ir,
    }


def _ler_tunnel_url_arquivo() -> str:
    try:
        if os.path.exists(_TUNNEL_URL_FILE):
            with open(_TUNNEL_URL_FILE, "r", encoding="utf-8") as f:
                url = f.read().strip().rstrip("/")
            if url.startswith("https://"):
                return url
    except Exception:
        pass
    return ""


def _detectar_base_url_clinica(base_url_override: str = "", db: dict[str, Any] | None = None) -> str:
    """Resolve a URL base para o formulário online da clínica (https override > env > túnel > override > salva no DB > IP LAN)."""
    ovr = str(base_url_override or "").strip().rstrip("/")
    tunnel = _ler_tunnel_url_arquivo()
    cands = [
        ovr if ovr.startswith("https://") else "",
        os.environ.get("JARVIS_CLINICA_PUBLIC_URL", ""),
        tunnel,
        ovr,
        str((db or {}).get("public_url") or ""),
    ]
    for cand in cands:
        c = str(cand or "").strip().rstrip("/")
        if c.startswith("http://") or c.startswith("https://"):
            return c

    ip_lan = "127.0.0.1"
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(0.5)
        sock.connect(("8.8.8.8", 80))
        ip_cand = sock.getsockname()[0]
        sock.close()
        if ip_cand and not ip_cand.startswith("127."):
            ip_lan = ip_cand
    except Exception:
        pass
    return f"http://{ip_lan}:3000"


def criar_link_precadastro(
    nome: str = "",
    telefone: str = "",
    data_consulta: str = "",
    base_url: str = "",
    enviar_whatsapp: bool = False,
    instancia_whatsapp: str = "pessoal",
) -> dict[str, Any]:
    """Cria um link exclusivo por token para o paciente preencher pré-cadastro + anamnese no celular."""
    db = _carregar_db()
    override_limpo = str(base_url or "").strip().rstrip("/")
    if override_limpo.startswith("http://") or override_limpo.startswith("https://"):
        db["public_url"] = override_limpo

    base = _detectar_base_url_clinica(override_limpo, db)
    token = secrets.token_urlsafe(9)
    agora = datetime.now(_TZ_SP)
    expira = agora + timedelta(days=7)
    url = f"{base}/clinica/cadastro/{token}"

    nome_limpo = re.sub(
        r"\s*\(voc[êe]\)\s*$",
        "",
        " ".join(str(nome or "").strip().split()),
        flags=re.IGNORECASE,
    ).strip()

    registro = {
        "token": token,
        "status": "pendente",
        "nome_sugerido": nome_limpo,
        "telefone": str(telefone or "").strip(),
        "data_consulta": str(data_consulta or "").strip(),
        "url": url,
        "base_url": base,
        "criado_em": agora.isoformat(),
        "expira_em": expira.isoformat(),
        "concluido_em": "",
        "cpf_vinculado": "",
        "codigo_paciente": None,
    }
    db["precadastros"][token] = registro
    _salvar_db(db)

    wa_res = ""
    if enviar_whatsapp and (registro["telefone"] or registro["nome_sugerido"]):
        alvo_wa = registro["telefone"] or registro["nome_sugerido"]
        saud = f"Olá, *{registro['nome_sugerido']}*!" if registro["nome_sugerido"] else "Olá!"
        linha_data = (
            f"\n📅 Referente ao seu atendimento em *{registro['data_consulta']}*."
            if registro["data_consulta"]
            else ""
        )
        msg_wa = (
            f"{saud} 😊\n"
            "Para agilizar seu atendimento na *Clínica Odontológica* e evitar preenchimento na recepção, "
            "por favor preencha seu pré-cadastro e anamnese rapidinho por este link exclusivo (leva menos de 2 min):"
            f"{linha_data}\n\n"
            f"🔗 {url}\n\n"
            "Assim que clicar em *Enviar Cadastro*, sua ficha já fica pronta no nosso sistema. Qualquer dúvida, responda por aqui mesmo! 🦷"
        )
        try:
            pt = _get_power_tools()
            wa_res = pt.enviar_whatsapp_automatico(alvo_wa, msg_wa, enviar_agora=True)
        except Exception as err_wa:
            wa_res = f"Aviso ao enviar no WhatsApp ({instancia_whatsapp}): {err_wa}"

    return {
        "ok": True,
        "precadastro": registro,
        "url": url,
        "whatsapp_resultado": wa_res,
    }


def _token_expirado(registro: dict[str, Any]) -> bool:
    exp_str = str(registro.get("expira_em") or "").strip()
    if not exp_str:
        return False
    try:
        dt = datetime.fromisoformat(exp_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=_TZ_SP)
        return datetime.now(_TZ_SP) > dt
    except Exception:
        return False


def obter_precadastro(token: str) -> dict[str, Any]:
    """Consulta metadados públicos de um link de pré-cadastro sem expor dados sensíveis."""
    tok = str(token or "").strip()
    if not tok:
        return {"ok": False, "erro": "Token de pré-cadastro não informado."}
    db = _carregar_db()
    reg = (db.get("precadastros") or {}).get(tok)
    if not isinstance(reg, dict):
        return {"ok": False, "erro": "Link de pré-cadastro inválido ou não encontrado."}
    expirado = _token_expirado(reg)
    status = "expirado" if (expirado and reg.get("status") != "concluido") else reg.get("status", "pendente")
    return {
        "ok": True,
        "token": tok,
        "status": status,
        "nome_sugerido": reg.get("nome_sugerido", ""),
        "telefone": reg.get("telefone", ""),
        "data_consulta": reg.get("data_consulta", ""),
        "clinica_nome": "Clínica Odontológica • OdontoPro",
        "codigo_paciente": reg.get("codigo_paciente"),
    }


def submeter_precadastro(token: str, dados: dict[str, Any]) -> dict[str, Any]:
    """Recebe os dados preenchidos pelo paciente no link, valida CPF, cria ficha + anamnese e marca concluído."""
    tok = str(token or "").strip()
    if not tok:
        return {"ok": False, "erro": "Token inválido."}
    db = _carregar_db()
    reg = (db.get("precadastros") or {}).get(tok)
    if not isinstance(reg, dict):
        return {"ok": False, "erro": "Link de pré-cadastro inválido ou não encontrado."}
    if reg.get("status") == "concluido":
        return {"ok": False, "erro": "Este pré-cadastro já foi enviado e finalizado."}
    if _token_expirado(reg):
        return {"ok": False, "erro": "Este link de pré-cadastro expirou. Solicite um novo link à clínica."}

    if not isinstance(dados, dict):
        return {"ok": False, "erro": "Dados de formulário inválidos."}

    endereco_direto = " ".join(str(dados.get("endereco") or "").strip().split())
    if not endereco_direto:
        logradouro = str(dados.get("logradouro") or "").strip()
        numero = str(dados.get("numero") or "").strip()
        complemento = str(dados.get("complemento") or "").strip()
        bairro = str(dados.get("bairro") or "").strip()
        cidade = str(dados.get("cidade") or "").strip()
        uf = str(dados.get("uf") or "").strip().upper()
        cep = str(dados.get("cep") or "").strip()
        partes_rua = ", ".join(p for p in (logradouro, numero, complemento) if p)
        partes_loc = " - ".join(p for p in (bairro, f"{cidade}/{uf}" if cidade and uf else (cidade or uf)) if p)
        partes = [p for p in (partes_rua, partes_loc, f"CEP {cep}" if cep else "") if p]
        endereco_direto = " | ".join(partes)

    cad = cadastrar_paciente(
        cpf=str(dados.get("cpf") or ""),
        nome=str(dados.get("nome") or ""),
        telefone=str(dados.get("telefone") or reg.get("telefone") or ""),
        email=str(dados.get("email") or ""),
        data_nascimento=str(dados.get("data_nascimento") or ""),
        endereco=endereco_direto,
        convenio=str(dados.get("convenio") or "Particular"),
        observacoes="Pré-cadastro online via WhatsApp",
    )
    if not cad.get("ok"):
        return cad

    pac = cad["paciente"]
    cpf_digs = pac["cpf"]

    anamnese_payload = {
        "queixa_principal": str(dados.get("queixa_principal") or ""),
        "alergias": str(dados.get("alergias") or "Nenhuma informada"),
        "medicamentos": str(dados.get("medicamentos") or "Nenhum informado"),
        "condicoes": str(dados.get("condicoes") or "Nenhuma informada"),
        "observacoes": str(dados.get("observacoes_saude") or dados.get("observacoes") or ""),
    }
    atualizar_anamnese(cpf_digs, anamnese_payload)

    resumo_pront = (
        f"Pré-cadastro e anamnese online preenchidos pelo paciente via link ({_agora_br()}). "
        f"Queixa principal: {anamnese_payload['queixa_principal'] or 'Não informada'}. "
        f"Alergias: {anamnese_payload['alergias']}. "
        f"Medicamentos: {anamnese_payload['medicamentos']}. "
        f"Condições: {anamnese_payload['condicoes']}."
    )
    adicionar_registro_prontuario(
        cpf_ou_codigo=cpf_digs,
        texto=resumo_pront,
        autor_nome=pac["nome"],
        autor_perfil="Paciente (Pré-Cadastro)",
        tipo="anamnese",
        marcador="Pré-Cadastro Online",
        procedimento="Ficha Inicial + Anamnese",
    )

    db_atual = _carregar_db()
    if tok in (db_atual.get("precadastros") or {}):
        db_atual["precadastros"][tok]["status"] = "concluido"
        db_atual["precadastros"][tok]["concluido_em"] = _agora_iso()
        db_atual["precadastros"][tok]["cpf_vinculado"] = cpf_digs
        db_atual["precadastros"][tok]["codigo_paciente"] = pac["codigo"]
        _salvar_db(db_atual)

    tel_confirm = pac.get("telefone") or reg.get("telefone") or ""
    if tel_confirm:
        try:
            pt = _get_power_tools()
            pt.enviar_whatsapp_automatico(
                tel_confirm,
                (
                    f"Perfeito, *{pac['nome']}*! ✅\n"
                    f"Seu pré-cadastro na *Clínica Odontológica* foi recebido com sucesso (Ficha *#{pac['codigo']}*).\n"
                    "Já deixamos tudo pronto para o seu atendimento! 🦷"
                ),
                enviar_agora=True,
            )
        except Exception:
            pass

    return {
        "ok": True,
        "codigo_paciente": pac["codigo"],
        "nome": pac["nome"],
        "cpf_formatado": pac["cpf_formatado"],
    }


def listar_precadastros() -> dict[str, Any]:
    db = _carregar_db()
    itens = sorted(
        list((db.get("precadastros") or {}).values()),
        key=lambda x: str(x.get("criado_em") or ""),
        reverse=True,
    )
    return {
        "ok": True,
        "public_url": _ler_tunnel_url_arquivo() or db.get("public_url") or "",
        "precadastros": itens[:30],
    }


def _cli() -> None:
    raw = sys.stdin.read().strip()
    req = json.loads(raw) if raw else {}
    action = str(req.get("action") or "").strip().lower()
    if action == "resumo":
        out = obter_resumo_clinica()
    elif action == "consultar_cpf":
        out = consultar_cpf(req.get("cpf", ""))
    elif action == "cadastrar_paciente":
        out = cadastrar_paciente(
            cpf=req.get("cpf", ""),
            nome=req.get("nome", ""),
            telefone=req.get("telefone", ""),
            email=req.get("email", ""),
            data_nascimento=req.get("data_nascimento", ""),
            endereco=req.get("endereco", ""),
            convenio=req.get("convenio", "Particular"),
            observacoes=req.get("observacoes", ""),
        )
    elif action == "buscar_pacientes":
        out = buscar_pacientes(req.get("termo", ""), req.get("criterio", "todos"))
    elif action == "obter_paciente":
        out = obter_paciente(req.get("cpf", ""))
    elif action == "atualizar_anamnese":
        out = atualizar_anamnese(req.get("cpf", ""), req.get("anamnese") or {})
    elif action == "adicionar_prontuario":
        out = adicionar_registro_prontuario(
            cpf_ou_codigo=req.get("cpf", ""),
            texto=req.get("texto", ""),
            autor_nome=req.get("autor_nome", "Dr. Rafael Muniz"),
            autor_perfil=req.get("autor_perfil", "Dentista"),
            tipo=req.get("tipo", "evolucao"),
            marcador=req.get("marcador", ""),
            procedimento=req.get("procedimento", ""),
        )
    elif action == "listar_procedimentos":
        out = listar_procedimentos(req.get("area", ""))
    elif action == "salvar_procedimento":
        out = salvar_procedimento(
            area=req.get("area", "Outros"),
            nome=req.get("nome", ""),
            valor_padrao=float(req.get("valor_padrao") or 0),
            comissao_pct=float(req.get("comissao_pct") or 40),
            proc_id=req.get("id", ""),
        )
    elif action == "atualizar_odontograma":
        out = atualizar_dente_odontograma(
            cpf_ou_codigo=req.get("cpf", ""),
            dente_regiao=req.get("dente_regiao", ""),
            status=req.get("status", ""),
            nota=req.get("nota", ""),
        )
    elif action == "criar_orcamento":
        out = criar_orcamento(
            cpf_ou_codigo=req.get("cpf", ""),
            itens=req.get("itens") or [],
            profissional=req.get("profissional", "Dr. Rafael Muniz"),
            desconto=float(req.get("desconto") or 0),
            observacao=req.get("observacao", ""),
        )
    elif action == "status_orcamento":
        out = alterar_status_orcamento(
            cpf_ou_codigo=req.get("cpf", ""),
            orcamento_id=req.get("orcamento_id", ""),
            novo_status=req.get("status", ""),
        )
    elif action == "kpis_orcamentos":
        out = obter_kpis_orcamentos()
    elif action == "listar_agendamentos":
        out = listar_agendamentos(req.get("data_filtro", ""), req.get("profissional_id", ""))
    elif action == "configurar_profissional":
        out = configurar_profissional_agenda(
            nome=req.get("nome", ""),
            profissional_id=req.get("id", ""),
            cro=req.get("cro", ""),
            criar_no_google=bool(req.get("criar_no_google", True)),
            calendar_id=req.get("calendar_id", ""),
        )
    elif action == "agendar_consulta":
        out = agendar_consulta(
            cpf_ou_nome=req.get("cpf", ""),
            data_hora_inicio=req.get("data_hora_inicio", ""),
            profissional_id=req.get("profissional_id", "dr_rafael"),
            duracao_min=int(req.get("duracao_min") or 60),
            procedimento=req.get("procedimento", "Consulta"),
            observacao=req.get("observacao", ""),
            enviar_whatsapp=bool(req.get("enviar_whatsapp", True)),
        )
    elif action == "status_consulta":
        out = alterar_status_consulta(req.get("agendamento_id", ""), req.get("status", ""))
    elif action == "confirmar_amanha":
        out = disparar_confirmacoes_amanha()
    elif action == "salvar_arquivo":
        out = salvar_arquivo_paciente(
            cpf_ou_codigo=req.get("cpf", ""),
            pasta=req.get("pasta", "Avaliação Clínica"),
            nome_arquivo=req.get("nome_arquivo", "arquivo"),
            base64_conteudo=req.get("base64", ""),
            mimetype=req.get("mimetype", ""),
            observacao=req.get("observacao", ""),
        )
    elif action == "excluir_arquivo":
        out = excluir_arquivo_paciente(req.get("cpf", ""), req.get("arquivo_id", ""))
    elif action == "registrar_recebimento":
        out = registrar_recebimento(
            cpf_ou_codigo=req.get("cpf", ""),
            valor=float(req.get("valor") or 0),
            forma_pagamento=req.get("forma_pagamento", "PIX"),
            profissional_id=req.get("profissional_id", "dr_rafael"),
            descricao=req.get("descricao", "Atendimento odontológico"),
            comissao_pct=float(req.get("comissao_pct") or 40),
            emitir_recibo_ir=bool(req.get("emitir_recibo_ir", True)),
            status=req.get("status", "PAGO"),
        )
    elif action == "status_recebimento":
        out = alterar_status_recebimento(req.get("recebimento_id", ""), req.get("status", ""))
    elif action == "registrar_despesa_dentista":
        out = registrar_despesa_dentista(
            profissional_id=req.get("profissional_id", "dr_rafael"),
            descricao=req.get("descricao", ""),
            valor=float(req.get("valor") or 0),
        )
    elif action == "fechamento_financeiro":
        out = obter_fechamento_financeiro(req.get("mes_ano", ""), req.get("profissional_id", ""))
    elif action == "quitar_repasses":
        out = quitar_repasses_dentista(req.get("profissional_id", ""), req.get("mes_ano", ""))
    elif action == "relatorio_ir":
        out = obter_relatorio_ir(req.get("ano", ""))
    elif action == "criar_precadastro":
        out = criar_link_precadastro(
            nome=req.get("nome", ""),
            telefone=req.get("telefone", ""),
            data_consulta=req.get("data_consulta", ""),
            base_url=req.get("base_url", ""),
            enviar_whatsapp=bool(req.get("enviar_whatsapp", False)),
            instancia_whatsapp=req.get("instancia_whatsapp", "pessoal"),
        )
    elif action == "obter_precadastro":
        out = obter_precadastro(req.get("token", ""))
    elif action == "submeter_precadastro":
        out = submeter_precadastro(req.get("token", ""), req)
    elif action == "listar_precadastros":
        out = listar_precadastros()
    else:
        out = {"ok": False, "erro": f"Ação '{action}' desconhecida."}
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    _cli()
