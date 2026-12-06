"""Sincroniza automações e grupos de automações entre os PCs do MESMO usuário via Google Drive pessoal.

Privacidade:
- Os arquivos ficam SOMENTE na pasta "Memórias do Jarvis" do Google Drive da conta Google logada
  no JARVIS daquele PC (token.json). Nunca vão para o Git/GitHub.
- Outro usuário/comprador (outra conta Google) nunca recebe as automações do Rafael: cada conta
  tem o seu próprio Drive e as suas próprias automações.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import threading

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_STATE_PATH = os.path.join(_BACKEND_DIR, ".automacoes_sync_state.json")
_LOCK = threading.Lock()

# arquivo local -> nome do arquivo privado no Drive do usuário
ARQUIVOS_SYNC = {
    "tarefas_agendadas.json": "jarvis_sync_automacoes.json",
    "grupos_automacoes.json": "jarvis_sync_grupos_automacoes.json",
}


def _hash(data) -> str:
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()


def _ler_local(nome: str) -> list[dict]:
    caminho = os.path.join(_BACKEND_DIR, nome)
    if not os.path.exists(caminho):
        return []
    try:
        with open(caminho, "r", encoding="utf-8") as f:
            dados = json.load(f)
        return dados if isinstance(dados, list) else []
    except Exception:
        return []


def _gravar_local(nome: str, dados: list[dict]) -> None:
    caminho = os.path.join(_BACKEND_DIR, nome)
    tmp = caminho + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dados, f, indent=2, ensure_ascii=False)
    os.replace(tmp, caminho)


def _ler_estado() -> dict:
    if not os.path.exists(_STATE_PATH):
        return {}
    try:
        with open(_STATE_PATH, "r", encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _gravar_estado(estado: dict) -> None:
    with open(_STATE_PATH, "w", encoding="utf-8") as f:
        json.dump(estado, f, indent=2, ensure_ascii=False)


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


def _mesclar_item(local: dict, remoto: dict) -> dict:
    """Mescla o mesmo item (mesmo id) vindo de dois PCs sem perder progresso de nenhum lado."""
    ts_l = float(local.get("ultima_execucao_ts") or 0.0)
    ts_r = float(remoto.get("ultima_execucao_ts") or 0.0)
    base = dict(remoto if ts_r > ts_l else local)

    # Une e-mails já processados (evita reprocessar boletos que o outro PC já salvou)
    ids = list(dict.fromkeys(list(local.get("ids_processados") or []) + list(remoto.get("ids_processados") or [])))
    if ids:
        base["ids_processados"] = ids[-200:]

    # Mantém sempre o mês concluído / disparado mais recente
    for campo in ("concluido_mes", "ultimo_disparo_mes", "mes_contador"):
        v = max(str(local.get(campo) or ""), str(remoto.get(campo) or ""))
        if v:
            base[campo] = v

    if base.get("mes_contador"):
        arqs = []
        for lado in (local, remoto):
            if lado.get("mes_contador") == base["mes_contador"]:
                arqs.extend(lado.get("arquivos_mes_atual") or [])
        base["arquivos_mes_atual"] = list(dict.fromkeys(arqs))[-30:]
    return base


def _mesclar_listas(local: list[dict], remoto: list[dict], ids_ultimo_sync: set[str]) -> list[dict]:
    mapa_l = {str(i.get("id")): i for i in local if i.get("id")}
    mapa_r = {str(i.get("id")): i for i in remoto if i.get("id")}
    resultado: list[dict] = []
    ordem = list(mapa_l.keys()) + [k for k in mapa_r.keys() if k not in mapa_l]
    for item_id in ordem:
        em_l = item_id in mapa_l
        em_r = item_id in mapa_r
        if em_l and em_r:
            resultado.append(_mesclar_item(mapa_l[item_id], mapa_r[item_id]))
        elif em_l:
            # Existia no último sync e sumiu do Drive -> foi excluído no outro PC
            if item_id in ids_ultimo_sync:
                continue
            resultado.append(mapa_l[item_id])
        else:
            # Existia no último sync e sumiu daqui -> foi excluído neste PC
            if item_id in ids_ultimo_sync:
                continue
            resultado.append(mapa_r[item_id])
    return resultado


def sincronizar_automacoes() -> dict:
    """Mescla automações/grupos locais com o Drive pessoal do usuário (nos dois sentidos)."""
    with _LOCK:
        cliente = _cliente_drive()
        if cliente is None:
            return {"ok": True, "synced": False, "reason": "google_not_connected"}

        estado = _ler_estado()
        relatorio: dict = {"ok": True, "synced": True, "arquivos": {}}
        for nome_local, nome_drive in ARQUIVOS_SYNC.items():
            try:
                local = _ler_local(nome_local)
                _, remoto = cliente.read_jarvis_sync_json(nome_drive)
                remoto = remoto if isinstance(remoto, list) else []
                info = estado.get(nome_local) or {}
                ids_ultimo = set(info.get("ids") or [])

                mesclado = _mesclar_listas(local, remoto, ids_ultimo)
                h_mesclado = _hash(mesclado)

                if h_mesclado != _hash(local):
                    _gravar_local(nome_local, mesclado)
                if h_mesclado != _hash(remoto):
                    cliente.write_jarvis_sync_json(nome_drive, mesclado)

                estado[nome_local] = {
                    "hash": h_mesclado,
                    "ids": [str(i.get("id")) for i in mesclado if i.get("id")],
                    "mtime": os.path.getmtime(os.path.join(_BACKEND_DIR, nome_local))
                    if os.path.exists(os.path.join(_BACKEND_DIR, nome_local))
                    else 0.0,
                }
                relatorio["arquivos"][nome_local] = {
                    "local": len(local),
                    "drive": len(remoto),
                    "final": len(mesclado),
                }
            except Exception as exc:
                relatorio["ok"] = False
                relatorio["arquivos"][nome_local] = {"erro": str(exc)}
        _gravar_estado(estado)
        return relatorio


def houve_alteracao_local() -> bool:
    """True se algum arquivo local de automações mudou desde a última sincronização."""
    estado = _ler_estado()
    for nome_local in ARQUIVOS_SYNC:
        caminho = os.path.join(_BACKEND_DIR, nome_local)
        mtime = os.path.getmtime(caminho) if os.path.exists(caminho) else 0.0
        if abs(mtime - float((estado.get(nome_local) or {}).get("mtime") or 0.0)) > 0.5:
            return True
    return False


if __name__ == "__main__":
    print(json.dumps(sincronizar_automacoes(), ensure_ascii=False, indent=2))
