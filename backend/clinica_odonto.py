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
import sys
import unicodedata
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_DB_PATH = os.path.join(_BACKEND_DIR, "clinica_odonto_db.json")
_TZ_SP = ZoneInfo("America/Sao_Paulo")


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


def _carregar_db() -> dict[str, Any]:
    if not os.path.isfile(_DB_PATH):
        return {
            "next_codigo": 1,
            "pacientes": {},
            "prontuario": {},
            "profissionais": [
                {"id": "dr_rafael", "nome": "Dr. Rafael Muniz", "perfil": "Dentista", "cro": ""},
                {"id": "secretaria", "nome": "Secretária", "perfil": "Secretária", "cro": ""},
            ],
        }
    try:
        with open(_DB_PATH, "r", encoding="utf-8") as fp:
            data = json.load(fp)
            if isinstance(data, dict):
                data.setdefault("next_codigo", 1)
                data.setdefault("pacientes", {})
                data.setdefault("prontuario", {})
                data.setdefault("profissionais", [])
                return data
    except Exception:
        pass
    return {"next_codigo": 1, "pacientes": {}, "prontuario": {}, "profissionais": []}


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
    return {"ok": True, "paciente": pac, "prontuario": entradas}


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
    else:
        out = {"ok": False, "erro": f"Ação '{action}' desconhecida."}
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    _cli()
