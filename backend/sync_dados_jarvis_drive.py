"""Sincroniza dados locais do JARVIS via Google Drive privado da conta logada.

Privacidade:
- Os arquivos ficam SOMENTE na pasta "Memórias do Jarvis" do Google Drive da conta Google
  conectada (token.json) — NUNCA são versionados no GitHub.
- Senhas de sites ficam exclusivamente criptografadas no Gerenciador de Credenciais do
  Windows (`keyring`) e NUNCA são enviadas ao Drive.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import threading
from typing import Any

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_STATE_PATH = os.path.join(_BACKEND_DIR, ".dados_drive_sync_state.json")
_LOCK = threading.Lock()


def _hash(data: Any) -> str:
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()


def _ler_json(rel_path: str, default: Any) -> Any:
    caminho = os.path.join(_BACKEND_DIR, rel_path)
    if not os.path.exists(caminho):
        return default
    try:
        with open(caminho, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _gravar_json(rel_path: str, dados: Any) -> None:
    caminho = os.path.join(_BACKEND_DIR, rel_path)
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    tmp = caminho + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dados, f, indent=2, ensure_ascii=False)
    os.replace(tmp, caminho)


def _ler_estado() -> dict[str, Any]:
    return _ler_json(".dados_drive_sync_state.json", {})


def _gravar_estado(estado: dict[str, Any]) -> None:
    _gravar_json(".dados_drive_sync_state.json", estado)


def _cliente_drive():
    if not any(
        os.path.exists(p)
        for p in (
            os.path.join(_BACKEND_DIR, "token.json"),
            os.path.join(os.path.dirname(_BACKEND_DIR), "token.json"),
        )
    ):
        return None
    if _BACKEND_DIR not in sys.path:
        sys.path.insert(0, _BACKEND_DIR)
    from google_workspace import google_workspace

    return google_workspace


def _timestamp_item(item: dict[str, Any]) -> str:
    return str(item.get("atualizado_em") or item.get("criado_em") or "")


def _mesclar_lista_por_id(
    local: list[dict[str, Any]],
    remoto: list[dict[str, Any]],
    ids_ultimo_sync: set[str],
    sanitizar_fn=None,
) -> list[dict[str, Any]]:
    mapa_l = {str(i.get("id")): dict(i) for i in local if isinstance(i, dict) and i.get("id")}
    mapa_r = {str(i.get("id")): dict(i) for i in remoto if isinstance(i, dict) and i.get("id")}
    ordem = list(mapa_l.keys()) + [k for k in mapa_r.keys() if k not in mapa_l]
    resultado: list[dict[str, Any]] = []
    for item_id in ordem:
        em_l = item_id in mapa_l
        em_r = item_id in mapa_r
        if em_l and em_r:
            it_l, it_r = mapa_l[item_id], mapa_r[item_id]
            escolhido = dict(it_r if _timestamp_item(it_r) > _timestamp_item(it_l) else it_l)
        elif em_l:
            if item_id in ids_ultimo_sync:
                continue
            escolhido = dict(mapa_l[item_id])
        else:
            if item_id in ids_ultimo_sync:
                continue
            escolhido = dict(mapa_r[item_id])
        if sanitizar_fn is not None:
            escolhido = sanitizar_fn(escolhido)
        resultado.append(escolhido)
    return resultado


def _sanitizar_site(site: dict[str, Any]) -> dict[str, Any]:
    s = dict(site)
    s.pop("senha", None)
    s.pop("password", None)
    return s


def _mesclar_kb_especialistas(
    local_kb: dict[str, Any],
    remoto_kb: dict[str, Any],
    estado_kb: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any]]:
    agents_l = local_kb.get("agents") if isinstance(local_kb.get("agents"), dict) else {}
    agents_r = remoto_kb.get("agents") if isinstance(remoto_kb.get("agents"), dict) else {}
    todos_ids = sorted(set(agents_l.keys()) | set(agents_r.keys()))
    novo_agents: dict[str, dict[str, Any]] = {}
    novo_estado: dict[str, Any] = {}

    for aid in todos_ids:
        bl = agents_l.get(aid) if isinstance(agents_l.get(aid), dict) else {}
        br = agents_r.get(aid) if isinstance(agents_r.get(aid), dict) else {}
        est = estado_kb.get(aid) if isinstance(estado_kb.get(aid), dict) else {}

        cards = _mesclar_lista_por_id(
            list(bl.get("cards") or []),
            list(br.get("cards") or []),
            set(est.get("cards") or []),
        )
        sites = _mesclar_lista_por_id(
            list(bl.get("sites") or []),
            list(br.get("sites") or []),
            set(est.get("sites") or []),
            sanitizar_fn=_sanitizar_site,
        )
        novo_agents[aid] = {"cards": cards, "sites": sites}
        novo_estado[aid] = {
            "cards": [str(c.get("id")) for c in cards if c.get("id")],
            "sites": [str(s.get("id")) for s in sites if s.get("id")],
        }

    return {"agents": novo_agents}, novo_estado


def sincronizar_dados_jarvis() -> dict[str, Any]:
    """Sincroniza KB de especialistas, custom agents, lembretes, favoritos e Clínica Odonto com o Drive privado."""
    with _LOCK:
        cliente = _cliente_drive()
        if cliente is None:
            return {"ok": True, "synced": False, "reason": "google_not_connected"}

        estado = _ler_estado()
        relatorio: dict[str, Any] = {"ok": True, "synced": True, "arquivos": {}}

        # 1. KB de Especialistas (cards e sites — sem senhas)
        try:
            local_kb = _ler_json("especialistas_conhecimento/kb.json", {"agents": {}})
            if not isinstance(local_kb, dict):
                local_kb = {"agents": {}}
            _, remoto_kb = cliente.read_jarvis_sync_json("jarvis_sync_especialistas_kb.json")
            remoto_kb = remoto_kb if isinstance(remoto_kb, dict) else {"agents": {}}
            mesclado_kb, est_kb = _mesclar_kb_especialistas(
                local_kb,
                remoto_kb,
                estado.get("kb_agents") if isinstance(estado.get("kb_agents"), dict) else {},
            )
            if _hash(mesclado_kb) != _hash(local_kb):
                _gravar_json("especialistas_conhecimento/kb.json", mesclado_kb)
            if _hash(mesclado_kb) != _hash(remoto_kb):
                cliente.write_jarvis_sync_json("jarvis_sync_especialistas_kb.json", mesclado_kb)
            estado["kb_agents"] = est_kb
            relatorio["arquivos"]["especialistas_kb"] = len(mesclado_kb.get("agents") or {})
        except Exception as exc:
            relatorio["arquivos"]["especialistas_kb_erro"] = str(exc)

        # 2. Listas por ID (especialistas customizados, lembretes, favoritos)
        listas_sync = [
            ("especialistas_conhecimento/custom_agents.json", "jarvis_sync_especialistas_custom.json", "custom_agents"),
            ("lembretes_jarvis.json", "jarvis_sync_lembretes.json", "lembretes"),
            ("favoritos_jarvis.json", "jarvis_sync_favoritos.json", "favoritos"),
        ]
        for rel_local, nome_drive, key_est in listas_sync:
            try:
                local_l = _ler_json(rel_local, [])
                if not isinstance(local_l, list):
                    local_l = []
                _, remoto_l = cliente.read_jarvis_sync_json(nome_drive)
                remoto_l = remoto_l if isinstance(remoto_l, list) else []
                mesclado_l = _mesclar_lista_por_id(local_l, remoto_l, set(estado.get(key_est) or []))
                if _hash(mesclado_l) != _hash(local_l):
                    _gravar_json(rel_local, mesclado_l)
                if _hash(mesclado_l) != _hash(remoto_l):
                    cliente.write_jarvis_sync_json(nome_drive, mesclado_l)
                estado[key_est] = [str(i.get("id")) for i in mesclado_l if isinstance(i, dict) and i.get("id")]
                relatorio["arquivos"][key_est] = len(mesclado_l)
            except Exception as exc:
                relatorio["arquivos"][f"{key_est}_erro"] = str(exc)

        # 3. Clínica Odonto DB (backup/sync seguro mantendo o snapshot mais completo/recente)
        try:
            local_cli = _ler_json("clinica_odonto_db.json", {})
            _, remoto_cli = cliente.read_jarvis_sync_json("jarvis_sync_clinica_odonto.json")
            if isinstance(remoto_cli, dict) and remoto_cli:
                if not isinstance(local_cli, dict) or not local_cli:
                    _gravar_json("clinica_odonto_db.json", remoto_cli)
                elif _hash(local_cli) != _hash(remoto_cli):
                    ts_l = str(local_cli.get("atualizado_em") or "")
                    ts_r = str(remoto_cli.get("atualizado_em") or "")
                    if ts_r > ts_l and not os.path.exists(os.path.join(_BACKEND_DIR, "clinica_odonto_db.json")):
                        _gravar_json("clinica_odonto_db.json", remoto_cli)
                    else:
                        cliente.write_jarvis_sync_json("jarvis_sync_clinica_odonto.json", local_cli)
            elif isinstance(local_cli, dict) and local_cli:
                cliente.write_jarvis_sync_json("jarvis_sync_clinica_odonto.json", local_cli)
            relatorio["arquivos"]["clinica_odonto"] = "ok"
        except Exception as exc:
            relatorio["arquivos"]["clinica_odonto_erro"] = str(exc)

        _gravar_estado(estado)
        return relatorio
