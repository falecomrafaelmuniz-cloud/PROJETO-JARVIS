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
import csv
import html as _html
import json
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


def enviar_whatsapp_automatico(
    destinatario: str,
    mensagem: str,
    enviar_agora: bool = True,
) -> str:
    """
    Envia uma mensagem no WhatsApp em 1 comando automático:
    - Se `destinatario` for número (ou encontrado na memória), abre direto via link e envia com Enter.
    - Se `destinatario` for apenas o nome do contato (ex: 'Paulo'), foca o WhatsApp,
      pesquisa o contato na barra de busca, abre a conversa, digita a mensagem e envia com Enter.
    """
    dest = (destinatario or "").strip()
    msg = (mensagem or "").strip()
    if not dest or not msg:
        return "Aviso: informe o destinatário e a mensagem para enviar no WhatsApp."

    wa_win_helpers = """
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WaWin {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr OpenDesktopW(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@
$hDesk = [WaWin]::OpenDesktopW("Default", 0, $false, 0x01FF)
if ($hDesk -ne [IntPtr]::Zero) { [void][WaWin]::SetThreadDesktop($hDesk) }

function Find-WhatsAppWindow {
    $script:desktopHwnd = [IntPtr]::Zero
    $script:browserHwnd = [IntPtr]::Zero
    $cb = [WaWin+EnumWindowsProc]{
        param($h, $l)
        if ([WaWin]::IsWindowVisible($h)) {
            $len = [WaWin]::GetWindowTextLength($h)
            if ($len -gt 0) {
                $sb = New-Object System.Text.StringBuilder($len + 1)
                [void][WaWin]::GetWindowText($h, $sb, $sb.Capacity)
                $t = $sb.ToString().ToLowerInvariant()
                if ($t -like '*whatsapp*') {
                    $p = [uint32]0
                    [void][WaWin]::GetWindowThreadProcessId($h, [ref]$p)
                    $pn = (Get-Process -Id $p -ErrorAction SilentlyContinue).ProcessName
                    if ($pn -match 'chrome|msedge|brave|firefox') {
                        if ($script:browserHwnd -eq [IntPtr]::Zero) { $script:browserHwnd = $h }
                    } elseif ($pn -match 'WhatsApp|ApplicationFrameHost') {
                        if ($script:desktopHwnd -eq [IntPtr]::Zero) { $script:desktopHwnd = $h }
                    }
                }
            }
        }
        return $true
    }
    [void][WaWin]::EnumWindows($cb, [IntPtr]::Zero)
    if ($script:desktopHwnd -ne [IntPtr]::Zero) {
        $script:isBrowser = $false
        return $script:desktopHwnd
    }
    if ($script:browserHwnd -ne [IntPtr]::Zero) {
        $script:isBrowser = $true
        return $script:browserHwnd
    }
    return [IntPtr]::Zero
}

function Focus-WhatsAppWindow($hwnd) {
    for ($i = 0; $i -lt 4; $i++) {
        if ([WaWin]::IsIconic($hwnd)) {
            [void][WaWin]::ShowWindow($hwnd, 9)
        } else {
            [void][WaWin]::ShowWindow($hwnd, 5)
        }
        $fg = [WaWin]::GetForegroundWindow()
        $fgTid = [uint32]0
        if ($fg -ne [IntPtr]::Zero) {
            $tmpPid = [uint32]0
            $fgTid = [WaWin]::GetWindowThreadProcessId($fg, [ref]$tmpPid)
        }
        $curTid = [WaWin]::GetCurrentThreadId()
        if ($fgTid -ne 0 -and $fgTid -ne $curTid) {
            [void][WaWin]::AttachThreadInput($curTid, $fgTid, $true)
        }
        [WaWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
        [WaWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
        [void][WaWin]::BringWindowToTop($hwnd)
        [void][WaWin]::SetForegroundWindow($hwnd)
        if ($fgTid -ne 0 -and $fgTid -ne $curTid) {
            [void][WaWin]::AttachThreadInput($curTid, $fgTid, $false)
        }
        Start-Sleep -Milliseconds 250
        $fgNow = [WaWin]::GetForegroundWindow()
        if ($fgNow -eq $hwnd) { return $true }
        if (-not $script:isBrowser -and $fgNow -ne [IntPtr]::Zero) {
            $pNow = [uint32]0
            [void][WaWin]::GetWindowThreadProcessId($fgNow, [ref]$pNow)
            $pnNow = (Get-Process -Id $pNow -ErrorAction SilentlyContinue).ProcessName
            if ($pnNow -match 'WhatsApp|ApplicationFrameHost') { return $true }
        }
    }
    return $false
}

function Start-WhatsAppApp {
    $pkg = Get-AppxPackage '*WhatsApp*' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($pkg) {
        $appId = "$($pkg.PackageFamilyName)!App"
        Start-Process 'explorer.exe' -ArgumentList "shell:AppsFolder\\$appId"
        return $true
    }
    if (Get-Process -Name 'WhatsApp*' -ErrorAction SilentlyContinue) {
        Start-Process 'whatsapp:'
        return $true
    }
    Start-Process 'https://web.whatsapp.com'
    return $false
}
"""

    digitos = re.sub(r"\D+", "", dest)
    if len(digitos) < 8:
        digitos = _buscar_telefone_na_memoria_local(dest)

    if len(digitos) >= 8:
        if len(digitos) in (10, 11) and not digitos.startswith("55"):
            digitos = "55" + digitos
        wa_desktop_url = f"whatsapp://send?phone={digitos}&text={urllib.parse.quote(msg)}"
        wa_web_url = f"https://web.whatsapp.com/send?phone={digitos}&text={urllib.parse.quote(msg)}"
        ps_num = wa_win_helpers + f"""
$hasDesktop = (Get-Process -Name 'WhatsApp*' -ErrorAction SilentlyContinue) -or (Get-AppxPackage '*WhatsApp*' -ErrorAction SilentlyContinue)
if ($hasDesktop) {{
    Start-Process '{wa_desktop_url}'
}} else {{
    Start-Process '{wa_web_url}'
}}
$hwnd = [IntPtr]::Zero
for ($w = 0; $w -lt 30; $w++) {{
    Start-Sleep -Milliseconds 300
    $hwnd = Find-WhatsAppWindow
    if ($hwnd -ne [IntPtr]::Zero) {{ break }}
}}
if ($hwnd -eq [IntPtr]::Zero) {{
    Write-Output 'NO_WHATSAPP_WINDOW'
    exit 0
}}
Start-Sleep -Milliseconds 1400
if (-not (Focus-WhatsAppWindow $hwnd)) {{
    Write-Output 'FOCUS_FAILED'
    exit 0
}}
Start-Sleep -Milliseconds 300
if ({'1' if enviar_agora else '0'} -eq 1) {{
    [System.Windows.Forms.SendKeys]::SendWait('{{ENTER}}')
}}
Write-Output 'SENT_OK'
"""
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-STA", "-Command", ps_num],
                capture_output=True,
                text=True,
                timeout=22.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            out = (proc.stdout or "").strip()
            if "NO_WHATSAPP_WINDOW" in out:
                return "Abri o WhatsApp, mas a janela não apareceu a tempo; verifique se o login está ativo e tente novamente."
            if "FOCUS_FAILED" in out:
                return f"Abri a conversa de {dest} ({digitos}) no WhatsApp, mas não consegui focar a janela para apertar Enter."
            if "SENT_OK" in out:
                return f"WhatsApp enviado automaticamente para {dest} ({digitos}): '{msg}'."
            return f"Tentei enviar no WhatsApp para {dest} ({digitos}), mas não houve confirmação ({out})."
        except Exception as erro:
            return f"Erro ao enviar WhatsApp para número '{dest}': {erro}"

    # Fluxo por NOME do contato (ex: "Paulo") usando WhatsApp Desktop ou WhatsApp Web
    import base64
    dest_b64_s = base64.b64encode(dest.encode("utf-8")).decode("ascii")
    msg_b64_s = base64.b64encode(msg.encode("utf-8")).decode("ascii")
    enter_flag = "1" if enviar_agora else "0"

    ps_nome = wa_win_helpers + f"""
$logFile = Join-Path $env:TEMP 'jarvis_whatsapp_debug.log'
function WaLog($m) {{ Add-Content -Path $logFile -Value ("$(Get-Date -Format 'HH:mm:ss.fff') " + $m) -Encoding UTF8 }}
WaLog "START dest_len={len(dest)} msg_len={len(msg)}"
$hwnd = Find-WhatsAppWindow
$justLaunched = $false
if ($hwnd -eq [IntPtr]::Zero) {{
    $justLaunched = $true
    $launchedDesktop = Start-WhatsAppApp
    WaLog "LAUNCHED desktop=$launchedDesktop"
    for ($w = 0; $w -lt 34; $w++) {{
        Start-Sleep -Milliseconds 300
        $hwnd = Find-WhatsAppWindow
        if ($hwnd -ne [IntPtr]::Zero) {{ break }}
    }}
}}
WaLog "HWND=$hwnd isBrowser=$($script:isBrowser)"
if ($hwnd -eq [IntPtr]::Zero) {{
    Write-Output 'NO_WHATSAPP_WINDOW'
    exit 0
}}
if ($justLaunched) {{
    Start-Sleep -Milliseconds 2000
}}
$focused = Focus-WhatsAppWindow $hwnd
WaLog "FOCUSED=$focused fg=$([WaWin]::GetForegroundWindow())"
if (-not $focused) {{
    Write-Output 'FOCUS_FAILED'
    exit 0
}}
Start-Sleep -Milliseconds 300

$destText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{dest_b64_s}'))
$msgText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{msg_b64_s}'))

# WhatsApp Desktop usa Ctrl+F; WhatsApp Web no navegador usa Ctrl+Alt+/
if ($script:isBrowser) {{
    [System.Windows.Forms.SendKeys]::SendWait('^%/')
}} else {{
    [System.Windows.Forms.SendKeys]::SendWait('^f')
}}
Start-Sleep -Milliseconds 350
[System.Windows.Forms.SendKeys]::SendWait('^a{{BACKSPACE}}')
Start-Sleep -Milliseconds 150
[System.Windows.Forms.Clipboard]::SetText($destText)
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 1300
if (-not $script:isBrowser) {{
    [System.Windows.Forms.SendKeys]::SendWait('{{DOWN}}')
    Start-Sleep -Milliseconds 180
}}
[System.Windows.Forms.SendKeys]::SendWait('{{ENTER}}')
Start-Sleep -Milliseconds 700

[System.Windows.Forms.Clipboard]::SetText($msgText)
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 250
if ({enter_flag} -eq 1) {{
    [System.Windows.Forms.SendKeys]::SendWait('{{ENTER}}')
}}
Write-Output 'SENT_OK'
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_nome],
            capture_output=True,
            text=True,
            timeout=25.0,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        out = (proc.stdout or "").strip()
        if "NO_WHATSAPP_WINDOW" in out:
            return "Abri o WhatsApp, mas a janela não ficou visível a tempo; verifique se está logado e tente novamente."
        if "FOCUS_FAILED" in out:
            return f"Encontrei o WhatsApp, mas o Windows bloqueou o foco da janela para digitar a mensagem para '{dest}'."
        if "SENT_OK" in out:
            acao_txt = "enviada" if enviar_agora else "digitada na conversa"
            return f"Mensagem no WhatsApp {acao_txt} para '{dest}': '{msg}'."
        return f"Tentei enviar no WhatsApp para '{dest}', mas não houve confirmação da janela ({out})."
    except Exception as erro:
        return f"Erro ao enviar WhatsApp para '{dest}': {erro}"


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
