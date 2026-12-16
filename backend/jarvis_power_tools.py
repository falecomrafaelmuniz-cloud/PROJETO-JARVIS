"""
Motor de Poderes Rápidos do Jarvis (Lazy-Loaded):
- UI Automation nativa do Windows (~20-50ms) antes de recorrer a print/visão
- Busca instantânea de arquivos e conteúdo dentro de PDF/Word/Excel/TXT
- Leitura e criação local de documentos Office (.docx / .csv)
- Captura rápida de texto selecionado na tela
- Leitura web stealth sem bloqueios simples
- Rotinas compostas em paralelo (Modo Trabalho, Foco, Encerrar Dia, personalizadas)
- Ponte remota opcional via Telegram para controle pelo celular
"""

from __future__ import annotations

import asyncio
import base64
import csv
import html as _html
import json
import mimetypes
import os
import re
import subprocess
import unicodedata
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from typing import Any, Callable, Coroutine
from zoneinfo import ZoneInfo

import httpx

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_CONFIG_PATH = os.path.join(_BACKEND_DIR, "jarvis_power_config.json")
_ROTINAS_PATH = os.path.join(_BACKEND_DIR, "jarvis_rotinas.json")

DEFAULT_POWER_CONFIG: dict[str, Any] = {
    "global_hotkey_enabled": True,
    "global_hotkey": "Alt+Space",
    "wake_word_only": False,
    "wake_words": ["jarvis", "ei jarvis", "ok jarvis", "fala jarvis"],
    "uia_fast_click": True,
    "telegram_enabled": False,
    "telegram_bot_token": "",
    "telegram_allowed_chat_id": "",
}

DEFAULT_ROTINAS: list[dict[str, Any]] = [
    {
        "id": "modo-trabalho",
        "nome": "Modo Trabalho",
        "descricao": "Abre Gmail, Google Calendar, organiza os painéis e verifica lembretes.",
        "acoes": [
            {"tipo": "abrir_site", "valor": "https://mail.google.com"},
            {"tipo": "abrir_site", "valor": "https://calendar.google.com"},
            {"tipo": "hud_organizar", "valor": "lado_a_lado"},
            {"tipo": "volume", "valor": "45"},
        ],
    },
    {
        "id": "modo-foco",
        "nome": "Modo Foco",
        "descricao": "Ativa o Modo Orb compacto, reduz o volume e silencia distrações.",
        "acoes": [
            {"tipo": "hud_orb", "valor": "true"},
            {"tipo": "volume", "valor": "20"},
        ],
    },
    {
        "id": "encerrar-dia",
        "nome": "Encerrar o Dia",
        "descricao": "Minimiza janelas abertas e restaura o layout padrão do Jarvis.",
        "acoes": [
            {"tipo": "hud_reset", "valor": "padrao"},
            {"tipo": "minimizar_tudo", "valor": "desktop"},
        ],
    },
]


def _normalizar_texto(texto: str) -> str:
    sem_acento = "".join(
        c for c in unicodedata.normalize("NFD", str(texto or "")) if unicodedata.category(c) != "Mn"
    )
    return " ".join(sem_acento.lower().split())


def carregar_power_config() -> dict[str, Any]:
    cfg = dict(DEFAULT_POWER_CONFIG)
    try:
        if os.path.exists(_CONFIG_PATH):
            with open(_CONFIG_PATH, "r", encoding="utf-8") as fp:
                dados = json.load(fp)
            if isinstance(dados, dict):
                cfg.update(dados)
    except Exception:
        pass
    return cfg


def salvar_power_config(atualizacao: dict[str, Any]) -> dict[str, Any]:
    cfg = carregar_power_config()
    cfg.update(atualizacao or {})
    cfg["updated_at"] = datetime.now(ZoneInfo("America/Sao_Paulo")).isoformat()
    try:
        with open(_CONFIG_PATH, "w", encoding="utf-8") as fp:
            json.dump(cfg, fp, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return cfg


def carregar_rotinas() -> list[dict[str, Any]]:
    try:
        if os.path.exists(_ROTINAS_PATH):
            with open(_ROTINAS_PATH, "r", encoding="utf-8") as fp:
                dados = json.load(fp)
            if isinstance(dados, list) and dados:
                return dados
    except Exception:
        pass
    salvar_rotinas(DEFAULT_ROTINAS)
    return list(DEFAULT_ROTINAS)


def salvar_rotinas(rotinas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    try:
        with open(_ROTINAS_PATH, "w", encoding="utf-8") as fp:
            json.dump(rotinas, fp, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return rotinas


# ---------------------------------------------------------------------------
# 1. UI AUTOMATION NATIVA DO WINDOWS (~20-50ms sem tirar print)
# ---------------------------------------------------------------------------
def localizar_elemento_uia_windows(termo: str, apenas_editavel: bool = False) -> dict[str, Any] | None:
    """Tenta localizar um botão, campo de texto, link ou aba na janela ativa via Windows UIAutomation."""
    termo_limpo = _normalizar_texto(termo)
    if not termo_limpo:
        return None

    # Remove palavras genéricas de instrução para bater com o rótulo real do botão/campo
    stopwords = {"botao", "botão", "campo", "de", "da", "do", "barra", "pesquisa", "busca", "clica", "no", "na", "em", "o", "a"}
    palavras = [p for p in termo_limpo.split() if p not in stopwords] or termo_limpo.split()
    termo_ps = " ".join(palavras[:4]).replace("'", "''")

    filtro_edit = "1" if apenas_editavel else "0"
    ps_script = f"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$fg = [System.Windows.Automation.AutomationElement]::FocusedElement
$root = $null
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFg {{
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}}
"@
$hwnd = [WinFg]::GetForegroundWindow()
if ($hwnd -ne [IntPtr]::Zero) {{
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
}}
if (-not $root) {{ exit 0 }}
$onlyEdit = {filtro_edit}
$terms = '{termo_ps}'.Split(' ', [System.StringSplitOptions]::RemoveEmptyEntries)
$cond = [System.Windows.Automation.Condition]::TrueCondition
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
$best = $null
$bestScore = -1
foreach ($el in $all) {{
    $cur = $el.Current
    if ($cur.IsOffscreen) {{ continue }}
    $rect = $cur.BoundingRectangle
    if ($rect.Width -lt 6 -or $rect.Height -lt 6 -or $rect.Width -gt 1800) {{ continue }}
    $ct = $cur.ControlType.ProgrammaticName
    if ($onlyEdit -eq 1 -and $ct -notmatch 'Edit|ComboBox|Document') {{ continue }}
    $name = ($cur.Name + ' ' + $cur.AutomationId).ToLowerInvariant()
    if (-not $name.Trim()) {{ continue }}
    $norm = [System.Text.Encoding]::ASCII.GetString([System.Text.Encoding]::GetEncoding("Cyrillic").GetBytes($name))
    $hits = 0
    foreach ($t in $terms) {{
        if ($name -like "*$t*" -or $norm -like "*$t*") {{ $hits++ }}
    }}
    if ($hits -eq 0) {{ continue }}
    $score = $hits * 10
    if ($ct -match 'Button|Edit|MenuItem|TabItem|Hyperlink|CheckBox') {{ $score += 5 }}
    if ($score -gt $bestScore) {{
        $bestScore = $score
        $best = [PSCustomObject]@{{
            x = [int]($rect.Left + $rect.Width / 2)
            y = [int]($rect.Top + $rect.Height / 2)
            name = $cur.Name
            type = $ct
        }}
    }}
    if ($hits -eq $terms.Count -and $score -ge 15) {{ break }}
}}
if ($best) {{ $best | ConvertTo-Json -Compress }}
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=2.2,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        out = (proc.stdout or "").strip()
        if out.startswith("{"):
            data = json.loads(out)
            x = int(data.get("x", 0))
            y = int(data.get("y", 0))
            if x > 0 and y > 0:
                return {
                    "encontrado": True,
                    "target_x": x,
                    "target_y": y,
                    "descricao": str(data.get("name") or termo),
                    "desc_monitor": "UIA nativa (instantâneo)",
                    "via": "uia",
                }
    except Exception:
        pass
    return None


# ---------------------------------------------------------------------------
# 2. BUSCA INSTANTÂNEA DE ARQUIVOS E CONTEÚDO (PDF, DOCX, XLSX, TXT)
# ---------------------------------------------------------------------------
def _extrair_texto_arquivo(caminho: str, max_chars: int = 8000) -> str:
    ext = os.path.splitext(caminho)[1].lower()
    if ext in {".txt", ".md", ".py", ".json", ".csv", ".log", ".ts", ".tsx", ".js", ".bat", ".ps1"}:
        with open(caminho, "r", encoding="utf-8", errors="ignore") as fp:
            return fp.read(max_chars)
    if ext == ".docx":
        with zipfile.ZipFile(caminho) as z:
            xml_bytes = z.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        textos = [el.text for el in root.iter() if el.text]
        return " ".join(textos)[:max_chars]
    if ext == ".xlsx":
        with zipfile.ZipFile(caminho) as z:
            partes: list[str] = []
            if "xl/sharedStrings.xml" in z.namelist():
                root = ET.fromstring(z.read("xl/sharedStrings.xml"))
                partes.extend(el.text for el in root.iter() if el.text)
            return " | ".join(partes)[:max_chars]
    if ext == ".pdf":
        import pypdf
        reader = pypdf.PdfReader(caminho)
        pedacos = []
        for page in reader.pages[:8]:
            pedacos.append(page.extract_text() or "")
            if sum(len(p) for p in pedacos) >= max_chars:
                break
        return "\n".join(pedacos)[:max_chars]
    return ""


def buscar_arquivos_ou_conteudo_pc(
    termo: str,
    pasta: str = "",
    dentro_do_arquivo: bool = False,
    limite: int = 12,
) -> dict[str, Any]:
    termo_norm = _normalizar_texto(termo)
    if not termo_norm:
        return {"ok": False, "mensagem": "Informe um termo para buscar.", "resultados": []}

    user_home = os.path.expanduser("~")
    if pasta and os.path.isdir(pasta):
        raizes = [pasta]
    else:
        candidatos = [
            os.path.join(user_home, "Desktop"),
            os.path.join(user_home, "Documents"),
            os.path.join(user_home, "Downloads"),
            os.path.join(user_home, "OneDrive"),
            os.path.join(user_home, "Dropbox"),
        ]
        raizes = [p for p in candidatos if os.path.isdir(p)]

    ignorar_dirs = {"node_modules", ".git", ".venv", "__pycache__", ".next", "AppData"}
    exts_texto = {".txt", ".md", ".csv", ".json", ".pdf", ".docx", ".xlsx", ".py", ".ts"}
    encontrados: list[dict[str, Any]] = []

    for raiz in raizes:
        for atual, dirs, files in os.walk(raiz):
            dirs[:] = [d for d in dirs if d not in ignorar_dirs and not d.startswith(".")]
            # Profundidade máxima de 4 níveis para garantir velocidade instantânea
            if atual.replace(raiz, "").count(os.sep) >= 4:
                dirs[:] = []
            for nome in files:
                caminho = os.path.join(atual, nome)
                nome_norm = _normalizar_texto(nome)
                bateu_nome = termo_norm in nome_norm
                trecho = ""
                if not bateu_nome and dentro_do_arquivo:
                    ext = os.path.splitext(nome)[1].lower()
                    if ext in exts_texto and os.path.getsize(caminho) < 8_000_000:
                        try:
                            conteudo = _extrair_texto_arquivo(caminho, max_chars=12000)
                            cont_norm = _normalizar_texto(conteudo)
                            pos = cont_norm.find(termo_norm)
                            if pos != -1:
                                ini = max(0, pos - 60)
                                trecho = conteudo[ini : ini + 180].replace("\n", " ").strip()
                        except Exception:
                            pass
                if bateu_nome or trecho:
                    try:
                        stat = os.stat(caminho)
                        encontrados.append(
                            {
                                "nome": nome,
                                "caminho": caminho,
                                "tamanho_kb": round(stat.st_size / 1024, 1),
                                "modificado": datetime.fromtimestamp(stat.st_mtime).strftime("%d/%m/%Y %H:%M"),
                                "trecho": trecho,
                            }
                        )
                    except Exception:
                        pass
                if len(encontrados) >= limite:
                    return {
                        "ok": True,
                        "mensagem": f"Encontrei {len(encontrados)} arquivo(s) para '{termo}'.",
                        "resultados": encontrados,
                    }

    return {
        "ok": True,
        "mensagem": f"Encontrei {len(encontrados)} arquivo(s) para '{termo}'.",
        "resultados": encontrados,
    }


# ---------------------------------------------------------------------------
# 3. OFFICE LOCAL (LER / GERAR WORD .DOCX E CSV/EXCEL)
# ---------------------------------------------------------------------------
def _xml_escape(texto: str) -> str:
    return (
        str(texto or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def criar_documento_docx_local(nome_arquivo: str, titulo: str, conteudo: str) -> str:
    user_home = os.path.expanduser("~")
    docs_dir = os.path.join(user_home, "Documents")
    if not os.path.isdir(docs_dir):
        docs_dir = os.path.join(user_home, "Desktop")
    nome_limpo = re.sub(r'[\\/:*?"<>|]+', "_", (nome_arquivo or "documento_jarvis").strip())
    if not nome_limpo.lower().endswith(".docx"):
        nome_limpo += ".docx"
    destino = os.path.join(docs_dir, nome_limpo)

    paragrafos = [titulo.strip()] if titulo.strip() else []
    paragrafos.extend([p for p in str(conteudo or "").splitlines() if p.strip()])
    if not paragrafos:
        paragrafos = ["Documento gerado pelo JARVIS."]

    p_xml = "".join(
        f"<w:p><w:r><w:t xml:space=\"preserve\">{_xml_escape(p)}</w:t></w:r></w:p>"
        for p in paragrafos
    )
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{p_xml}<w:sectPr/></w:body></w:document>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        "</Relationships>"
    )

    with zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", content_types)
        z.writestr("_rels/.rels", rels_xml)
        z.writestr("word/document.xml", document_xml)

    try:
        os.startfile(destino)
    except Exception:
        pass
    return destino


def ler_documento_office_local(caminho_ou_nome: str) -> str:
    caminho = (caminho_ou_nome or "").strip().strip('"')
    if not os.path.isfile(caminho):
        busca = buscar_arquivos_ou_conteudo_pc(caminho, dentro_do_arquivo=False, limite=3)
        if busca["resultados"]:
            caminho = busca["resultados"][0]["caminho"]
        else:
            return f"Arquivo '{caminho_ou_nome}' não encontrado no computador."
    try:
        txt = _extrair_texto_arquivo(caminho, max_chars=8000)
        if not txt.strip():
            return f"Arquivo '{os.path.basename(caminho)}' não possui texto legível."
        return f"Conteúdo de '{os.path.basename(caminho)}':\n{txt[:3500]}"
    except Exception as erro:
        return f"Erro ao ler '{os.path.basename(caminho)}': {erro}"


# ---------------------------------------------------------------------------
# 4. LEITURA WEB STEALTH ANTI-BLOQUEIO
# ---------------------------------------------------------------------------
def ler_pagina_stealth(url_ou_termo: str) -> str:
    alvo = (url_ou_termo or "").strip()
    if not alvo:
        return "Informe uma URL ou termo."
    if not alvo.startswith(("http://", "https://")):
        alvo = "https://duckduckgo.com/html/?q=" + urllib.parse.quote_plus(alvo)

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        "Cache-Control": "no-cache",
    }
    try:
        with httpx.Client(headers=headers, follow_redirects=True, timeout=10.0) as client:
            resp = client.get(alvo)
            resp.raise_for_status()
            bruto = resp.text
        limpo = re.sub(r"<(script|style|noscript)[^>]*>.*?</\1>", " ", bruto, flags=re.S | re.I)
        limpo = re.sub(r"<[^>]+>", " ", limpo)
        limpo = _html.unescape(" ".join(limpo.split()))
        return limpo[:3500] or "Página sem conteúdo textual legível."
    except Exception as erro:
        return f"Não foi possível acessar '{alvo}': {erro}"


# ---------------------------------------------------------------------------
# 5. CAPTURA DE TEXTO SELECIONADO (Ctrl+C rápido preservando contexto)
# ---------------------------------------------------------------------------
def capturar_texto_selecionado_windows() -> str:
    ps_cmd = """
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('^c')
Start-Sleep -Milliseconds 140
Get-Clipboard -Raw
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=3.0,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        txt = (proc.stdout or "").strip()
        return txt[:4000]
    except Exception:
        return ""


# ---------------------------------------------------------------------------
# 7. WHATSAPP AUTOMÁTICO EM 1 COMANDO (POR NOME DO CONTATO OU NÚMERO)
# ---------------------------------------------------------------------------
def _buscar_telefone_na_memoria_local(nome_contato: str) -> str:
    nome_norm = _normalizar_texto(nome_contato)
    if not nome_norm:
        return ""
    caminho_mem = os.path.join(os.path.dirname(_BACKEND_DIR), "Memorias_do_Jarvis.txt")
    if not os.path.isfile(caminho_mem):
        return ""
    try:
        with open(caminho_mem, "r", encoding="utf-8", errors="ignore") as fp:
            for linha in fp:
                if nome_norm in _normalizar_texto(linha):
                    nums = re.findall(r"(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?\d{4,5}[-\s]?\d{4}", linha)
                    if nums:
                        digs = re.sub(r"\D+", "", nums[0])
                        if len(digs) >= 8:
                            return digs
    except Exception:
        pass
    return ""


_WA_BRIDGE_URL = "http://127.0.0.1:3011"


def obter_url_whatsapp_bridge(instancia: str = "pessoal") -> tuple[str, int, str]:
    """Retorna (url_base, porta, instancia_normalizada) para 'pessoal' (3011) ou 'clinica' (3012)."""
    inst_raw = (instancia or "pessoal").strip().lower()
    if any(k in inst_raw for k in ("clinic", "odonto", "consultorio", "2", "segund")):
        return "http://127.0.0.1:3012", 3012, "clinica"
    return "http://127.0.0.1:3011", 3011, "pessoal"


def _wa_bridge_status(instancia: str = "pessoal") -> dict[str, Any] | None:
    url_base, _, _ = obter_url_whatsapp_bridge(instancia)
    try:
        r = httpx.get(f"{url_base}/status", timeout=1.5)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return None


def _versao_tupla(texto: str) -> tuple[int, ...]:
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", texto or "")
    return tuple(int(x) for x in m.groups()) if m else ()


def _baileys_versoes(bridge_dir: str) -> tuple[tuple[int, ...], tuple[int, ...]]:
    """(requerida no package.json, instalada no node_modules). Vazio = desconhecida/ausente."""
    requerida: tuple[int, ...] = ()
    instalada: tuple[int, ...] = ()
    try:
        with open(os.path.join(bridge_dir, "package.json"), "r", encoding="utf-8") as f:
            requerida = _versao_tupla(json.load(f).get("dependencies", {}).get("@whiskeysockets/baileys", ""))
    except Exception:
        pass
    try:
        pkg = os.path.join(bridge_dir, "node_modules", "@whiskeysockets", "baileys", "package.json")
        with open(pkg, "r", encoding="utf-8") as f:
            instalada = _versao_tupla(json.load(f).get("version", ""))
    except Exception:
        pass
    return requerida, instalada


def _baileys_desatualizado(bridge_dir: str) -> bool:
    requerida, instalada = _baileys_versoes(bridge_dir)
    return bool(requerida) and (not instalada or instalada < requerida)


def _encerrar_ponte_whatsapp_na_porta(port: int) -> bool:
    """Encerra SÓ o processo node da ponte (server.mjs) que escuta nesta porta."""
    ps = (
        f"$c = Get-NetTCPConnection -LocalPort {int(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; "
        "if ($c) { $p = Get-CimInstance Win32_Process -Filter \"ProcessId=$($c.OwningProcess)\"; "
        "if ($p -and $p.CommandLine -match 'server\\.mjs') { Stop-Process -Id $c.OwningProcess -Force; 'ok' } }"
    )
    try:
        r = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
            capture_output=True, text=True, timeout=20.0,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return "ok" in (r.stdout or "")
    except Exception:
        return False


def _ensure_whatsapp_bridge(instancia: str = "pessoal") -> tuple[bool, dict[str, Any]]:
    url_base, port, inst_norm = obter_url_whatsapp_bridge(instancia)
    bridge_dir = os.path.join(_BACKEND_DIR, "whatsapp_bridge")
    server_js = os.path.join(bridge_dir, "server.mjs")

    st = _wa_bridge_status(inst_norm)
    if st is not None:
        # Ponte já rodando: se o Baileys dela é mais antigo que o exigido pelo package.json
        # (ex.: após git pull), reinstala e reinicia. A sessão salva é mantida (sem novo QR Code).
        requerida = _baileys_versoes(bridge_dir)[0]
        rodando = _versao_tupla(str(st.get("baileys") or ""))
        baileys_antigo = bool(requerida) and (not rodando or rodando < requerida)
        # Ponte antiga (sem conversão de nota de voz p/ ogg/opus) tem de ser reiniciada após git pull.
        sem_conversao_voz = not st.get("voiceConvert")
        if not (baileys_antigo or sem_conversao_voz):
            return True, st
        if not _encerrar_ponte_whatsapp_na_porta(port):
            return True, st  # não conseguiu reiniciar: segue com a ponte atual em vez de derrubar o fluxo
        import time as _t
        for _ in range(15):
            if _wa_bridge_status(inst_norm) is None:
                break
            _t.sleep(0.4)

    if not os.path.isfile(server_js):
        return False, {"error": "Ponte WhatsApp (backend/whatsapp_bridge/server.mjs) não encontrada."}

    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    # A ponte usa node:sqlite, que exige Node >= 22.5.
    try:
        vr = subprocess.run(["node", "-v"], capture_output=True, text=True, timeout=10.0, creationflags=flags)
        m = re.match(r"v(\d+)\.(\d+)", (vr.stdout or "").strip())
        if m and (int(m.group(1)), int(m.group(2))) < (22, 5):
            return False, {"error": f"Node.js {vr.stdout.strip()} é antigo demais para o WhatsApp (precisa v22.5 ou superior). Atualize o Node.js LTS em https://nodejs.org/"}
    except FileNotFoundError:
        return False, {"error": "Node.js não encontrado no PC. Instale o Node.js LTS em https://nodejs.org/"}
    except Exception:
        pass

    # Instala dependências se faltarem (node_modules ausente ou sem Baileys/qrcode).
    node_modules = os.path.join(bridge_dir, "node_modules")
    faltando = not all(
        os.path.isdir(os.path.join(node_modules, *p.split("/")))
        for p in ("@whiskeysockets/baileys", "qrcode", "pino", "ffmpeg-static", "audio-decode")
    ) or _baileys_desatualizado(bridge_dir)
    if faltando:
        try:
            r = subprocess.run(
                ["npm", "install", "--omit=dev", "--no-audit", "--no-fund"],
                cwd=bridge_dir,
                capture_output=True,
                text=True,
                timeout=300.0,
                creationflags=flags,
                shell=(os.name == "nt"),
            )
            if r.returncode != 0:
                detalhe = ((r.stderr or r.stdout or "").strip()[-300:]) or f"código {r.returncode}"
                return False, {"error": f"Falha ao instalar dependências do WhatsApp Bridge: {detalhe}"}
        except Exception as err:
            return False, {"error": f"Falha ao instalar dependências do WhatsApp Bridge: {err}"}

    log_path = os.path.join(bridge_dir, f"bridge_{inst_norm}.log")
    try:
        detached = getattr(subprocess, "DETACHED_PROCESS", 0)
        child_env = os.environ.copy()
        child_env["JARVIS_WA_PORT"] = str(port)
        child_env["JARVIS_WA_INSTANCE"] = inst_norm
        log_f = open(log_path, "wb")
        subprocess.Popen(
            ["node", server_js],
            cwd=bridge_dir,
            env=child_env,
            stdout=log_f,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            creationflags=flags | detached,
        )
    except Exception as err:
        return False, {"error": f"Não foi possível iniciar o servidor WhatsApp Bridge ({inst_norm}): {err}"}

    import time
    for _ in range(25):
        time.sleep(0.4)
        st = _wa_bridge_status(inst_norm)
        if st is not None:
            return True, st
    try:
        with open(log_path, "r", encoding="utf-8", errors="replace") as fh:
            cauda = fh.read().strip()[-300:]
    except Exception:
        cauda = ""
    msg = f"WhatsApp Bridge ({inst_norm}) não respondeu na porta {port}."
    if cauda:
        msg += f" Log: {cauda}"
    return False, {"error": msg}


def _abrir_qr_whatsapp(instancia: str = "pessoal") -> None:
    import webbrowser
    url_base, _, _ = obter_url_whatsapp_bridge(instancia)
    try:
        webbrowser.open(f"{url_base}/qr")
    except Exception:
        pass


def conectar_whatsapp_bridge(instancia: str = "pessoal") -> str:
    """Inicia a ponte direta do WhatsApp em segundo plano e abre o QR Code se ainda não estiver pareado."""
    url_base, _, inst_norm = obter_url_whatsapp_bridge(instancia)
    ok, st = _ensure_whatsapp_bridge(inst_norm)
    if not ok:
        return f"Erro ao iniciar ponte do WhatsApp ({inst_norm}): {st.get('error', 'desconhecido')}"
    if st.get("connected"):
        nome = st.get("name") or st.get("phone") or "sua conta"
        return f"WhatsApp ({inst_norm}) já está conectado em segundo plano ({nome}). Não precisa de nenhuma janela aberta."
    _abrir_qr_whatsapp(inst_norm)
    return (
        f"Abri a página do QR Code do WhatsApp [{inst_norm}] ({url_base}/qr). "
        "Escaneie uma única vez no celular em Aparelhos conectados; depois disso o Jarvis controla tudo em segundo plano."
    )


def enviar_whatsapp_automatico(
    destinatario: str,
    mensagem: str,
    enviar_agora: bool = True,
) -> str:
    """
    Envia uma mensagem no WhatsApp em segundo plano via ponte Baileys (sem depender de tela/foco/janela).
    """
    dest = (destinatario or "").strip()
    msg = (mensagem or "").strip()
    if not dest or not msg:
        return "Aviso: informe o destinatário e a mensagem para enviar no WhatsApp."

    digitos = re.sub(r"\D+", "", dest)
    if len(digitos) < 8:
        digitos = _buscar_telefone_na_memoria_local(dest)
    alvo = digitos if len(digitos) >= 8 else dest

    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"

    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return (
            "O WhatsApp do Jarvis ainda não foi pareado. Abri o QR Code na tela "
            "(http://127.0.0.1:3011/qr) para você escanear uma única vez pelo celular."
        )

    try:
        resp = httpx.post(
            f"{_WA_BRIDGE_URL}/send",
            json={"to": alvo, "message": msg},
            timeout=12.0,
        )
        data = resp.json()
        if resp.status_code == 200 and data.get("ok"):
            nome_final = data.get("name") or dest
            return f"WhatsApp enviado em segundo plano para '{nome_final}': '{msg}'."
        err = data.get("error") or resp.text
        if err == "CONTACT_NOT_FOUND":
            return (
                f"Não encontrei o contato '{dest}' nas conversas sincronizadas do WhatsApp. "
                "Informe o número com DDD uma vez ou peça para listar as conversas."
            )
        if err == "NOT_CONNECTED":
            _abrir_qr_whatsapp()
            return "WhatsApp desconectado; abri o QR Code na tela para reconectar."
        return f"Não foi possível enviar no WhatsApp para '{dest}': {err}"
    except Exception as erro:
        return f"Erro ao enviar WhatsApp para '{dest}': {erro}"


_EXTS_FOTO = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}


def _selecionar_arquivo_dialogo_windows(tipo: str = "arquivo") -> str:
    """Abre um seletor nativo TopMost do Windows para o usuário escolher uma foto ou arquivo."""
    titulo = (
        "Selecione a FOTO para enviar no WhatsApp"
        if tipo == "foto"
        else "Selecione o ARQUIVO para enviar no WhatsApp"
    )
    filtro = (
        "Imagens (*.png;*.jpg;*.jpeg;*.webp;*.gif)|*.png;*.jpg;*.jpeg;*.webp;*.gif|Todos os Arquivos (*.*)|*.*"
        if tipo == "foto"
        else "Todos os Arquivos (*.*)|*.*|Imagens (*.png;*.jpg;*.jpeg;*.webp)|*.png;*.jpg;*.jpeg;*.webp|Documentos (*.pdf;*.docx;*.xlsx;*.txt)|*.pdf;*.docx;*.xlsx;*.txt"
    )
    ps_script = (
        "[System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms') | Out-Null; "
        "[System.Reflection.Assembly]::LoadWithPartialName('System.Drawing') | Out-Null; "
        "[System.Windows.Forms.Application]::EnableVisualStyles(); "
        "$d = New-Object System.Windows.Forms.OpenFileDialog; "
        f"$d.Title = '{titulo}'; "
        f"$d.Filter = '{filtro}'; "
        "$dl = Join-Path $env:USERPROFILE 'Downloads'; "
        "if (Test-Path $dl) { $d.InitialDirectory = $dl }; "
        "$d.RestoreDirectory = $true; "
        "$f = New-Object System.Windows.Forms.Form; "
        "$f.TopMost = $true; $f.StartPosition = 'CenterScreen'; "
        "$f.Size = New-Object System.Drawing.Size(1,1); "
        "$f.FormBorderStyle = 'None'; $f.ShowInTaskbar = $false; $f.Opacity = 0; "
        "try { Add-Type -Namespace JW -Name U -MemberDefinition '"
        "[DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern System.IntPtr FindWindow(string c, string t); "
        "[DllImport(\"user32.dll\")] public static extern bool ShowWindow(System.IntPtr h, int n); "
        "[DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(System.IntPtr h);' } catch {}; "
        "$script:tentativas = 0; "
        "$tm = New-Object System.Windows.Forms.Timer; $tm.Interval = 150; "
        "$tm.Add_Tick({ $script:tentativas++; "
        "$h = [JW.U]::FindWindow('#32770', $d.Title); "
        "if ($h -ne [System.IntPtr]::Zero) { [JW.U]::ShowWindow($h, 3) | Out-Null; [JW.U]::SetForegroundWindow($h) | Out-Null; $tm.Stop() } "
        "elseif ($script:tentativas -gt 40) { $tm.Stop() } }); "
        "try { [System.Windows.Forms.SendKeys]::SendWait('%') } catch {}; "
        "$f.Show(); $f.Activate(); $f.BringToFront(); $tm.Start(); "
        "$res = $d.ShowDialog($f); $tm.Stop(); $f.Close(); $f.Dispose(); "
        "if ($res -eq [System.Windows.Forms.DialogResult]::OK) { "
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $d.FileName }"
    )
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            creationflags=0x08000000,
        )
        return (proc.stdout or "").strip()
    except Exception:
        return ""


_PS_ARQUIVO_EXPLORADOR = r"""
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, WindowsBase
$fg = __FG__
$shell = New-Object -ComObject Shell.Application
$hover = ''
try {
  $pt = [System.Windows.Forms.Cursor]::Position
  $el = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point([double]$pt.X, [double]$pt.Y)))
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $nome = $null; $top = 0; $cur = $el; $i = 0
  while ($cur -ne $null -and $i -lt 40) {
    $t = $cur.Current.ControlType.ProgrammaticName
    if (-not $nome -and ($t -eq 'ControlType.ListItem' -or $t -eq 'ControlType.DataItem')) { $nome = $cur.Current.Name }
    if ($cur.Current.ClassName -eq 'CabinetWClass') { $top = [int64]$cur.Current.NativeWindowHandle; break }
    $cur = $walker.GetParent($cur); $i++
  }
  if ($nome -and $top) {
    foreach ($w in $shell.Windows()) {
      try {
        if ([int64]$w.HWND -eq $top) {
          $it = $w.Document.Folder.Items() | Where-Object { $_.Name -eq $nome } | Select-Object -First 1
          if ($it -and -not $it.IsFolder) { $hover = $it.Path }
        }
      } catch {}
    }
  }
} catch {}
$prio = @(); $outros = @()
try {
  foreach ($w in $shell.Windows()) {
    try {
      $sel = @($w.Document.SelectedItems() | Where-Object { -not $_.IsFolder } | ForEach-Object { $_.Path } | Where-Object { $_ })
      if ($sel.Count -gt 0) { if ([int64]$w.HWND -eq $fg) { $prio += $sel } else { $outros += $sel } }
    } catch {}
  }
} catch {}
@{ hover = $hover; prio = @($prio); outros = @($outros) } | ConvertTo-Json -Compress
"""


def _obter_arquivo_do_explorador(aceitar_qualquer_janela: bool = False) -> str:
    """Arquivo sob o mouse no Explorer; senao o clicado (selecionado) na janela do Explorer em foco.

    Com aceitar_qualquer_janela=True aceita tambem a selecao de outra janela do Explorer aberta.
    """
    try:
        import ctypes

        fg = int(ctypes.windll.user32.GetForegroundWindow())
    except Exception:
        fg = 0
    script = _PS_ARQUIVO_EXPLORADOR.replace("__FG__", str(fg))
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            creationflags=0x08000000,
        )
        dados = json.loads((proc.stdout or "").strip() or "{}")
    except Exception:
        return ""
    candidatos: list[str] = []
    hover = dados.get("hover") or ""
    if hover:
        candidatos.append(hover)
    for chave in ("prio", "outros") if aceitar_qualquer_janela else ("prio",):
        valor = dados.get(chave) or []
        if isinstance(valor, str):
            valor = [valor]
        candidatos.extend(str(v) for v in valor if v)
    for c in candidatos:
        if os.path.isfile(c):
            return c
    return ""


def _localizar_arquivo_para_whatsapp(caminho_ou_nome: str, tipo: str = "arquivo") -> str:
    """Resolve caminho absoluto, busca por palavra-chave ou pega o arquivo/foto mais recente."""
    bruto = (caminho_ou_nome or "").strip().strip('"').strip("'")
    if bruto and os.path.isfile(bruto):
        return bruto

    home = os.path.expanduser("~")
    pastas_busca = [
        os.path.join(_BACKEND_DIR, "workspace_arquivos"),
        os.path.join(home, "Downloads"),
        os.path.join(home, "Desktop"),
        os.path.join(home, "Pictures", "Screenshots"),
        os.path.join(home, "Pictures", "Capturas de tela"),
        os.path.join(home, "Pictures"),
        os.path.join(home, "Documents"),
    ]
    pastas_existentes = [p for p in pastas_busca if os.path.isdir(p)]

    norm = _normalizar_texto(bruto)
    quer_ultimo = any(
        k in norm
        for k in (
            "ultimo",
            "ultima",
            "recente",
            "acabei de",
            "print",
            "captura",
            "screenshot",
            "download",
        )
    )
    apenas_fotos = tipo == "foto" or any(k in norm for k in ("foto", "imagem", "print", "captura", "screenshot"))
    apenas_pdf = "pdf" in norm

    if quer_ultimo:
        candidatos: list[tuple[float, str]] = []
        for pasta in pastas_existentes:
            try:
                for entrada in os.scandir(pasta):
                    if not entrada.is_file():
                        continue
                    ext = os.path.splitext(entrada.name)[1].lower()
                    if apenas_fotos and ext not in _EXTS_FOTO:
                        continue
                    if apenas_pdf and ext != ".pdf":
                        continue
                    candidatos.append((entrada.stat().st_mtime, entrada.path))
            except Exception:
                continue
        if candidatos:
            candidatos.sort(key=lambda x: x[0], reverse=True)
            return candidatos[0][1]

    if norm:
        tokens = [t for t in re.split(r"\s+", norm) if len(t) >= 2 and t not in ("arquivo", "foto", "imagem", "chamado", "chamada", "pasta", "meu", "minha", "para", "pro", "pra")]
        melhores: list[tuple[int, float, str]] = []
        for pasta in pastas_existentes:
            try:
                for root, _dirs, files in os.walk(pasta):
                    # Limita profundidade a 2 níveis para manter busca instantânea
                    rel_depth = root[len(pasta):].count(os.sep)
                    if rel_depth > 2:
                        continue
                    for fname in files:
                        ext = os.path.splitext(fname)[1].lower()
                        if apenas_fotos and ext not in _EXTS_FOTO:
                            continue
                        fn_norm = _normalizar_texto(fname)
                        score = sum(1 for t in tokens if t in fn_norm)
                        if score > 0:
                            full = os.path.join(root, fname)
                            try:
                                mtime = os.path.getmtime(full)
                            except Exception:
                                mtime = 0.0
                            melhores.append((score, mtime, full))
            except Exception:
                continue
        if melhores:
            melhores.sort(key=lambda x: (x[0], x[1]), reverse=True)
            return melhores[0][2]

    return ""


def enviar_arquivo_whatsapp_automatico(
    destinatario: str,
    caminho_ou_nome: str = "",
    legenda: str = "",
    tipo: str = "arquivo",
    ptt: bool = False,
    instancia: str = "pessoal",
) -> str:
    """
    Envia uma foto, print, áudio (nota de voz se ptt=True) ou arquivo/documento no WhatsApp via ponte Baileys (/send-media).
    Se caminho_ou_nome estiver vazio, abre o seletor nativo do Windows para o usuário escolher o arquivo.
    """
    dest = (destinatario or "").strip()
    if not dest:
        return "Aviso: informe para qual contato deseja enviar o arquivo ou foto no WhatsApp."

    digitos = re.sub(r"\D+", "", dest)
    if len(digitos) < 8:
        digitos = _buscar_telefone_na_memoria_local(dest)
    alvo = digitos if len(digitos) >= 8 else dest

    url_base, _, inst_norm = obter_url_whatsapp_bridge(instancia)
    ok, st = _ensure_whatsapp_bridge(inst_norm)
    if not ok:
        return f"Erro na ponte do WhatsApp ({inst_norm}): {st.get('error', 'indisponível')}"

    if not st.get("connected"):
        _abrir_qr_whatsapp(inst_norm)
        return (
            f"O WhatsApp [{inst_norm}] do Jarvis ainda não foi pareado. Abri o QR Code na tela "
            f"({url_base}/qr) para você escanear uma única vez pelo celular."
        )

    caminho = ""
    bruto = (caminho_ou_nome or "").strip().strip('"').strip("'")
    if bruto and os.path.isfile(bruto):
        caminho = bruto
    elif not ptt:
        norm = _normalizar_texto(bruto)
        genericos = {"arquivo", "arquivos", "foto", "fotos", "imagem", "documento", "um arquivo", "uma foto", "uma imagem", "um documento"}
        palavras_selecao = {"esse", "este", "aquele", "aquela", "isso", "mouse", "cursor"}
        prefixos_selecao = ("seleciona", "clicad", "apontad")
        tokens_norm = norm.split()
        pede_selecao = any(t in palavras_selecao or t.startswith(prefixos_selecao) for t in tokens_norm)
        vago = (not norm) or norm in genericos or pede_selecao
        if vago:
            # Sem nome de arquivo: a PRIMEIRA coisa e abrir o seletor (Explorer) na tela.
            # So le o arquivo apontado/clicado antes se o usuario disse "esse/selecionado/apontando".
            caminho = _obter_arquivo_do_explorador(aceitar_qualquer_janela=True) if pede_selecao else ""
        else:
            caminho = _localizar_arquivo_para_whatsapp(bruto, tipo=tipo)
    else:
        caminho = _localizar_arquivo_para_whatsapp(bruto, tipo=tipo)
    if not caminho:
        caminho = _selecionar_arquivo_dialogo_windows(tipo=tipo)
        if not caminho or not os.path.isfile(caminho):
            return "Envio cancelado: nenhum arquivo ou foto foi selecionado."

    try:
        tamanho = os.path.getsize(caminho)
        if tamanho > 25 * 1024 * 1024:
            return "O arquivo selecionado excede 25 MB; escolha um arquivo menor para enviar pelo WhatsApp."
        with open(caminho, "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        mime, _ = mimetypes.guess_type(caminho)
        if not mime:
            ext = os.path.splitext(caminho)[1].lower()
            mime = (
                "image/png"
                if ext == ".png"
                else "image/jpeg"
                if ext in (".jpg", ".jpeg")
                else "audio/ogg"
                if ext == ".ogg"
                else "audio/mpeg"
                if ext == ".mp3"
                else "audio/mp4"
                if ext in (".m4a", ".aac")
                else "application/octet-stream"
            )
        if ptt and not mime.startswith("audio/"):
            mime = "audio/ogg"
        nome_arq = os.path.basename(caminho)
        resp = httpx.post(
            f"{url_base}/send-media",
            json={
                "to": alvo,
                "base64": b64,
                "mimetype": mime,
                "fileName": nome_arq,
                "caption": (legenda or "").strip(),
                "ptt": bool(ptt),
            },
            timeout=30.0,
        )
        data = resp.json()
        if resp.status_code == 200 and data.get("ok"):
            nome_final = data.get("name") or dest
            rotulo = "Nota de voz (áudio gravado)" if ptt else f"Arquivo '{nome_arq}'"
            return f"{rotulo} enviado no WhatsApp [{inst_norm}] para '{nome_final}' com sucesso!"
        err = data.get("error") or resp.text
        if err == "CONTACT_NOT_FOUND":
            return (
                f"Não encontrei o contato '{dest}' no WhatsApp. "
                "Informe o nome exato como está salvo ou o número com DDD."
            )
        return f"Não foi possível enviar '{nome_arq}' no WhatsApp para '{dest}': {err}"
    except Exception as erro:
        return f"Erro ao enviar arquivo no WhatsApp para '{dest}': {erro}"


def ler_mensagens_whatsapp(contato: str = "", limite: int = 10) -> str:
    """Lê as últimas mensagens do WhatsApp (geral ou filtradas por contato) em segundo plano."""
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return "O WhatsApp do Jarvis ainda não foi pareado. Abri o QR Code na tela para você conectar uma única vez."

    try:
        params = {"limit": max(1, min(int(limite), 30))}
        if contato.strip():
            params["to"] = contato.strip()
        resp = httpx.get(f"{_WA_BRIDGE_URL}/messages", params=params, timeout=8.0)
        data = resp.json()
        msgs = data.get("messages") or []
        if not msgs:
            return f"Nenhuma mensagem recente encontrada{' para ' + contato if contato.strip() else ''}."
        linhas = []
        for m in msgs:
            hora = ""
            try:
                ts = int(m.get("timestamp") or 0)
                if ts > 0:
                    hora = datetime.fromtimestamp(ts, tz=ZoneInfo("America/Sao_Paulo")).strftime("%H:%M")
            except Exception:
                pass
            quem = "Você" if m.get("fromMe") else (m.get("senderName") or m.get("jid") or "Contato")
            linhas.append(f"[{hora}] {quem}: {m.get('text', '')}".strip())
        return "\n".join(linhas)
    except Exception as erro:
        return f"Erro ao ler mensagens do WhatsApp: {erro}"


def listar_conversas_whatsapp(limite: int = 15) -> str:
    """Lista as conversas recentes do WhatsApp em segundo plano."""
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return "O WhatsApp do Jarvis ainda não foi pareado. Abri o QR Code na tela para você conectar uma única vez."

    try:
        resp = httpx.get(
            f"{_WA_BRIDGE_URL}/chats",
            params={"limit": max(1, min(int(limite), 30))},
            timeout=8.0,
        )
        data = resp.json()
        chats = data.get("chats") or []
        if not chats:
            return "Nenhuma conversa sincronizada ainda no WhatsApp."
        linhas = []
        for ch in chats:
            nome = ch.get("name") or ch.get("id") or "Contato"
            unread = int(ch.get("unreadCount") or 0)
            badge = f" ({unread} não lidas)" if unread > 0 else ""
            ult = (ch.get("lastMessage") or "").replace("\n", " ")[:60]
            linhas.append(f"- {nome}{badge}: {ult}" if ult else f"- {nome}{badge}")
        return "\n".join(linhas)
    except Exception as erro:
        return f"Erro ao listar conversas do WhatsApp: {erro}"


def resolver_contato_whatsapp(destinatario: str) -> dict[str, str]:
    """Consulta no bridge qual contato real e telefone seriam usados para o destinatário informado."""
    dest = (destinatario or "").strip()
    if not dest:
        return {"encontrado": "0", "nome": "", "telefone": "", "rotulo": ""}
    try:
        ok, st = _ensure_whatsapp_bridge()
        if not ok or not st.get("connected"):
            return {"encontrado": "0", "nome": dest, "telefone": "", "rotulo": dest}
        resp = httpx.get(f"{_WA_BRIDGE_URL}/resolve", params={"to": dest}, timeout=4.0)
        data = resp.json()
        if resp.status_code == 200 and data.get("found"):
            nome = str(data.get("name") or dest).strip()
            tel = str(data.get("phone") or "").strip()
            dig = re.sub(r"\D+", "", tel)
            rotulo = f"{nome} (final {dig[-4:]})" if len(dig) >= 4 else nome
            return {"encontrado": "1", "nome": nome, "telefone": tel, "rotulo": rotulo}
    except Exception:
        pass
    return {"encontrado": "0", "nome": dest, "telefone": "", "rotulo": dest}


def buscar_contato_whatsapp(consulta: str = "", limite: int = 15) -> str:
    """Pesquisa contatos na agenda completa do WhatsApp (com busca fonética) retornando nome e telefone."""
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return "O WhatsApp do Jarvis ainda não foi pareado. Abri o QR Code na tela para conectar."

    try:
        params: dict[str, Any] = {"limit": max(1, min(int(limite or 15), 50))}
        if (consulta or "").strip():
            params["q"] = consulta.strip()
        resp = httpx.get(f"{_WA_BRIDGE_URL}/contacts", params=params, timeout=8.0)
        data = resp.json()
        contatos = data.get("contacts") or []
        total = int(data.get("total") or len(contatos))
        if not contatos:
            if (consulta or "").strip():
                return (
                    f"Nenhum contato encontrado na agenda do WhatsApp para '{consulta.strip()}' "
                    f"(total de {total} contatos sincronizados)."
                )
            return f"Agenda do WhatsApp vazia ou ainda sincronizando ({total} registros)."
        linhas = [f"Contatos encontrados no WhatsApp (total sincronizado: {total}):"]
        for c in contatos:
            nome = c.get("name") or "Sem nome"
            tel = c.get("phone") or ""
            tel_fmt = f"+{tel}" if tel and not str(tel).startswith("+") else tel
            linhas.append(f"- {nome}: {tel_fmt}" if tel_fmt else f"- {nome}")
        return "\n".join(linhas)
    except Exception as erro:
        return f"Erro ao buscar contatos no WhatsApp: {erro}"


def buscar_mensagens_whatsapp(termo: str, contato: str = "", limite: int = 15) -> str:
    """Pesquisa mensagens no histórico do WhatsApp por palavra-chave/assunto (opcionalmente filtrando por contato)."""
    q = (termo or "").strip()
    if not q:
        return "Informe uma palavra-chave ou assunto para pesquisar nas mensagens do WhatsApp."
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return "O WhatsApp do Jarvis ainda não foi pareado. Abri o QR Code na tela para conectar."

    try:
        params: dict[str, Any] = {"q": q, "limit": max(1, min(int(limite or 15), 40))}
        if (contato or "").strip():
            params["to"] = contato.strip()
        resp = httpx.get(f"{_WA_BRIDGE_URL}/search-messages", params=params, timeout=10.0)
        data = resp.json()
        msgs = data.get("messages") or []
        if not msgs:
            return f"Nenhuma mensagem encontrada no WhatsApp contendo '{q}'{' em ' + contato if contato.strip() else ''}."
        linhas = [f"Mensagens encontradas com '{q}':"]
        for m in msgs:
            hora = ""
            try:
                ts = int(m.get("timestamp") or 0)
                if ts > 0:
                    hora = datetime.fromtimestamp(ts, tz=ZoneInfo("America/Sao_Paulo")).strftime("%d/%m %H:%M")
            except Exception:
                pass
            chat = m.get("chatName") or m.get("jid") or ""
            quem = "Você" if m.get("fromMe") else (m.get("senderName") or chat)
            texto = (m.get("text") or "").replace("\n", " ")[:180]
            linhas.append(f"[{hora}] ({chat}) {quem}: {texto}")
        return "\n".join(linhas)
    except Exception as erro:
        return f"Erro ao pesquisar mensagens no WhatsApp: {erro}"


def resumir_nao_lidas_whatsapp(limite: int = 15) -> str:
    """Lista apenas as conversas do WhatsApp que possuem mensagens não lidas."""
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return "O WhatsApp do Jarvis ainda não foi pareado. Abri o QR Code na tela para conectar."

    try:
        resp = httpx.get(
            f"{_WA_BRIDGE_URL}/unread",
            params={"limit": max(1, min(int(limite or 15), 40))},
            timeout=8.0,
        )
        data = resp.json()
        chats = data.get("chats") or []
        total = int(data.get("totalUnread") or 0)
        if not chats:
            return "Nenhuma mensagem não lida no WhatsApp no momento."
        linhas = [f"Você tem {total} mensagem(ns) não lida(s) em {len(chats)} conversa(s):"]
        for ch in chats:
            nome = ch.get("name") or ch.get("id") or "Contato"
            qtd = int(ch.get("unreadCount") or 0)
            ult = (ch.get("lastMessage") or "").replace("\n", " ")[:90]
            linhas.append(f"- {nome} ({qtd} não lidas): {ult}" if ult else f"- {nome} ({qtd} não lidas)")
        return "\n".join(linhas)
    except Exception as erro:
        return f"Erro ao verificar mensagens não lidas no WhatsApp: {erro}"


def marcar_conversa_whatsapp_lida(contato: str = "todas") -> str:
    """Marca uma conversa específica (por nome/número) ou todas as conversas do WhatsApp como lidas."""
    alvo = (contato or "todas").strip()
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        return "WhatsApp desconectado."
    try:
        resp = httpx.post(f"{_WA_BRIDGE_URL}/read", json={"to": alvo}, timeout=8.0)
        data = resp.json()
        if resp.status_code == 200 and data.get("ok"):
            if _normalizar_texto(alvo) in ("all", "todas", "todos", "tudo"):
                return f"Todas as conversas do WhatsApp foram marcadas como lidas ({data.get('cleared', 0)} atualizadas)."
            nome = data.get("name") or alvo
            return f"Conversa com '{nome}' marcada como lida no WhatsApp."
        return f"Não foi possível marcar '{alvo}' como lida."
    except Exception as erro:
        return f"Erro ao marcar conversa como lida: {erro}"


def listar_grupos_whatsapp(filtro: str = "", limite: int = 20) -> str:
    """Lista ou pesquisa grupos do WhatsApp pelo nome."""
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return "O WhatsApp do Jarvis ainda não foi pareado. Abri o QR Code na tela para conectar."
    try:
        params: dict[str, Any] = {"limit": max(1, min(int(limite or 20), 60))}
        if (filtro or "").strip():
            params["q"] = filtro.strip()
        resp = httpx.get(f"{_WA_BRIDGE_URL}/groups", params=params, timeout=8.0)
        data = resp.json()
        grupos = data.get("groups") or []
        if not grupos:
            return f"Nenhum grupo do WhatsApp encontrado{' para ' + filtro if filtro.strip() else ''}."
        linhas = [f"Grupos do WhatsApp ({len(grupos)}):"]
        for g in grupos:
            nome = g.get("name") or g.get("id")
            unread = int(g.get("unreadCount") or 0)
            badge = f" ({unread} não lidas)" if unread > 0 else ""
            ult = (g.get("lastMessage") or "").replace("\n", " ")[:70]
            linhas.append(f"- {nome}{badge}: {ult}" if ult else f"- {nome}{badge}")
        return "\n".join(linhas)
    except Exception as erro:
        return f"Erro ao listar grupos do WhatsApp: {erro}"


def sincronizar_agenda_whatsapp() -> str:
    """Força a ressincronização da agenda completa de contatos e mapeamentos LID do celular no WhatsApp."""
    ok, st = _ensure_whatsapp_bridge()
    if not ok:
        return f"Erro na ponte do WhatsApp: {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        _abrir_qr_whatsapp()
        return "O WhatsApp não está conectado; abri o QR Code para parear."
    try:
        resp = httpx.post(f"{_WA_BRIDGE_URL}/sync-contacts", timeout=30.0)
        data = resp.json()
        if resp.status_code == 200 and data.get("ok"):
            return (
                f"Agenda do WhatsApp sincronizada! {data.get('after', 0)} contatos com nome real "
                f"(total de {data.get('totalContacts', 0)} registros e {data.get('lidMappings', 0)} mapeamentos LID)."
            )
        return f"Falha ao sincronizar agenda do WhatsApp: {data.get('error', resp.text)}"
    except Exception as erro:
        return f"Erro ao sincronizar agenda do WhatsApp: {erro}"


# ---------------------------------------------------------------------------
# 6. PONTE REMOTA TELEGRAM (CONTROLE PELO CELULAR)
# ---------------------------------------------------------------------------
async def enviar_mensagem_telegram(texto: str, chat_id: str = "") -> str:
    cfg = carregar_power_config()
    token = str(cfg.get("telegram_bot_token") or "").strip()
    destino = str(chat_id or cfg.get("telegram_allowed_chat_id") or "").strip()
    if not token or not destino:
        return "Telegram ainda não configurado. Informe o Token do Bot e o Chat ID no painel Power Hub."
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.post(url, json={"chat_id": destino, "text": texto[:4000]})
            r.raise_for_status()
        return "Mensagem enviada no Telegram com sucesso."
    except Exception as erro:
        return f"Erro ao enviar no Telegram: {erro}"


async def enviar_arquivo_telegram(caminho_arquivo: str, chat_id: str = "") -> str:
    cfg = carregar_power_config()
    token = str(cfg.get("telegram_bot_token") or "").strip()
    destino = str(chat_id or cfg.get("telegram_allowed_chat_id") or "").strip()
    if not token or not destino:
        return "Telegram ainda não configurado no Power Hub."
    if not os.path.isfile(caminho_arquivo):
        return f"Arquivo não encontrado: {caminho_arquivo}"
    url = f"https://api.telegram.org/bot{token}/sendDocument"
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            with open(caminho_arquivo, "rb") as fp:
                r = await client.post(
                    url,
                    data={"chat_id": destino},
                    files={"document": (os.path.basename(caminho_arquivo), fp)},
                )
                r.raise_for_status()
        return f"Arquivo '{os.path.basename(caminho_arquivo)}' enviado para o seu Telegram."
    except Exception as erro:
        return f"Erro ao enviar arquivo no Telegram: {erro}"


async def loop_ponte_telegram(
    on_command: Callable[[str, str], Coroutine[Any, Any, str]],
) -> None:
    """Loop assíncrono leve (long-polling) que escuta comandos do celular quando o usuário ativa no Power Hub."""
    offset = 0
    while True:
        try:
            cfg = carregar_power_config()
            if not cfg.get("telegram_enabled") or not str(cfg.get("telegram_bot_token") or "").strip():
                await asyncio.sleep(5)
                continue

            token = str(cfg["telegram_bot_token"]).strip()
            allowed_id = str(cfg.get("telegram_allowed_chat_id") or "").strip()
            url = f"https://api.telegram.org/bot{token}/getUpdates"

            async with httpx.AsyncClient(timeout=25.0) as client:
                resp = await client.get(url, params={"offset": offset, "timeout": 18})
                if resp.status_code != 200:
                    await asyncio.sleep(5)
                    continue
                dados = resp.json()
                for upd in dados.get("result", []):
                    offset = max(offset, int(upd.get("update_id", 0)) + 1)
                    msg = upd.get("message") or {}
                    chat_id = str((msg.get("chat") or {}).get("id") or "")
                    texto = str(msg.get("text") or "").strip()
                    if not texto or not chat_id:
                        continue
                    if allowed_id and chat_id != allowed_id:
                        continue
                    resposta = await on_command(texto, chat_id)
                    if resposta:
                        await enviar_mensagem_telegram(resposta, chat_id=chat_id)
        except asyncio.CancelledError:
            break
        except Exception:
            await asyncio.sleep(5)
