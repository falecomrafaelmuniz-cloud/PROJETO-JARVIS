"""
Agente de Navegação Web Autônomo do JARVIS (Fase 1 - MVP).

Conecta diretamente ao Google Chrome já aberto do usuário via Chrome DevTools
Protocol (CDP), aproveitando as sessões já logadas (cookies/autenticação) sem
armazenar senhas em texto puro, e executa um loop autônomo guiado pelo Gemini
para navegar, clicar, consultar informações e retornar um resumo fiel.

Travas de segurança incluídas:
- Modo leitura por padrão: bloqueia cliques em ações sensíveis (pagar,
  transferir, assinar, excluir, cancelar, sacar, comprar) sem confirmação
  explícita do usuário.
- Pausa humana automática em telas de login/senha, 2FA ou CAPTCHA (nunca tenta
  burlar anti-bot nem adivinhar credenciais).
"""

from __future__ import annotations

import asyncio
from datetime import datetime
import json
import logging
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

logger = logging.getLogger("jarvis_web_agent")

_COFRE_SERVICE_PREFIX = "JARVIS_WEB_COFRE::"
_COFRE_INDEX_PATH = Path(__file__).parent / "cofre_sites_index.json"
_JARVIS_CHROME_PORT = int(os.environ.get("JARVIS_CHROME_PORT", "9223"))
_JARVIS_CHROME_PROFILE_DIR = Path(
    os.environ.get("JARVIS_CHROME_PROFILE_DIR")
    or str(Path(os.environ.get("LOCALAPPDATA") or str(Path.home())) / "JARVIS_Chrome_Profile")
)

# Contexto persistente do Chrome dedicado do JARVIS (ZERO popup 'Permitir', logins salvos para sempre)
_PERSISTENT_PW: Any = None
_PERSISTENT_CONTEXT: Any = None
_PERSISTENT_BROWSER: Any = None
_PERSISTENT_MODE: str = ""
_CDP_LOCK: asyncio.Lock | None = None


def _get_cdp_lock() -> asyncio.Lock:
    global _CDP_LOCK
    if _CDP_LOCK is None:
        _CDP_LOCK = asyncio.Lock()
    return _CDP_LOCK


async def _obter_contexto_chrome_jarvis(timeout_ms: int = 35000) -> tuple[Any, str]:
    """
    Retorna o BrowserContext persistente do JARVIS:
    - Padrão (recomendado): abre/reutiliza o Google Chrome real com perfil dedicado
      `%LOCALAPPDATA%\\JARVIS_Chrome_Profile` via `launch_persistent_context(channel="chrome")`.
      Zero popup 'Permitir', zero configuração manual e todos os logins persistem entre reinícios.
    - Opcional (`JARVIS_CHROME_USE_DEFAULT_PROFILE=1` ou `JARVIS_CHROME_CDP_URL`): conecta via CDP.
    """
    global _PERSISTENT_PW, _PERSISTENT_CONTEXT, _PERSISTENT_BROWSER, _PERSISTENT_MODE

    usar_cdp = (
        (os.environ.get("JARVIS_CHROME_USE_DEFAULT_PROFILE") or "").strip() == "1"
        or bool((os.environ.get("JARVIS_CHROME_CDP_URL") or "").strip())
    )

    lock = _get_cdp_lock()
    async with lock:
        # Reutiliza contexto já aberto e saudável
        if _PERSISTENT_CONTEXT is not None:
            try:
                # Verifica se o contexto ainda responde
                _ = _PERSISTENT_CONTEXT.pages
                return _PERSISTENT_CONTEXT, _PERSISTENT_MODE
            except Exception:
                _PERSISTENT_CONTEXT = None

        if _PERSISTENT_PW is None:
            from playwright.async_api import async_playwright
            _PERSISTENT_PW = await async_playwright().start()

        if usar_cdp:
            cdp_url, origem = descobrir_url_cdp_chrome()
            if not cdp_url:
                raise RuntimeError(origem)
            _PERSISTENT_BROWSER = await _PERSISTENT_PW.chromium.connect_over_cdp(
                cdp_url, timeout=timeout_ms
            )
            if not _PERSISTENT_BROWSER.contexts:
                raise RuntimeError("Nenhuma janela aberta no Chrome conectado via CDP.")
            _PERSISTENT_CONTEXT = _PERSISTENT_BROWSER.contexts[0]
            _PERSISTENT_MODE = f"cdp:{origem}"
            return _PERSISTENT_CONTEXT, _PERSISTENT_MODE

        # Modo padrão: Chrome dedicado persistente (ZERO popup 'Permitir' nunca!)
        _JARVIS_CHROME_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        _PERSISTENT_CONTEXT = await _PERSISTENT_PW.chromium.launch_persistent_context(
            user_data_dir=str(_JARVIS_CHROME_PROFILE_DIR),
            channel="chrome",
            headless=False,
            no_viewport=True,
            args=[
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-blink-features=AutomationControlled",
            ],
        )
        _PERSISTENT_MODE = f"jarvis_chrome_persistente:{_JARVIS_CHROME_PROFILE_DIR}"
        return _PERSISTENT_CONTEXT, _PERSISTENT_MODE

_MODELOS_WEB_AGENT_PADRAO = (
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-flash-latest",
)

# Palavras-chave que caracterizam ações sensíveis / irreversíveis
_PADRAO_ACAO_SENSIVEL = re.compile(
    r"\b("
    r"pagar|efetuar pagamento|finalizar pagamento|confirmar pagamento|"
    r"transferir|fazer pix|enviar pix|confirmar pix|"
    r"comprar|finalizar compra|concluir pedido|fechar pedido|"
    r"assinar|assinar contrato|assinar documento|"
    r"excluir|deletar|apagar conta|encerrar conta|remover permanentemente|"
    r"cancelar plano|cancelar assinatura|cancelar pedido|"
    r"sacar|solicitar saque|resgatar"
    r")\b",
    re.IGNORECASE,
)

# Script JS injetado na página para coletar texto visível + elementos interativos numerados
_JS_EXTRAIR_ESTADO_PAGINA = r"""
() => {
  const isVisible = (el) => {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };

  // Limpa índices anteriores
  document.querySelectorAll('[data-jarvis-idx]').forEach((el) => el.removeAttribute('data-jarvis-idx'));

  const selector = [
    'a[href]',
    'button',
    'input:not([type="hidden"])',
    'textarea',
    'select',
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[onclick]'
  ].join(',');

  const nodes = Array.from(document.querySelectorAll(selector));
  const elements = [];
  let idx = 0;

  for (const el of nodes) {
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    // Ignora elementos completamente fora da largura útil
    if (rect.right < 0 || rect.left > window.innerWidth + 200) continue;

    const tag = (el.tagName || '').toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const aria = (el.getAttribute('aria-label') || '').trim();
    const placeholder = (el.getAttribute('placeholder') || '').trim();
    const title = (el.getAttribute('title') || '').trim();
    const href = (el.getAttribute('href') || '').trim();
    const innerText = (el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
    const label = (innerText || aria || placeholder || title || href).slice(0, 120);

    if (!label && tag !== 'input' && tag !== 'textarea' && tag !== 'select') continue;

    el.setAttribute('data-jarvis-idx', String(idx));
    const item = {
      idx,
      tag,
      label,
    };
    if (type) item.type = type;
    if (role) item.role = role;
    if (href && tag === 'a') item.href = href.slice(0, 160);
    if (placeholder) item.placeholder = placeholder.slice(0, 80);
    if (el.disabled) item.disabled = true;

    elements.push(item);
    idx += 1;
    if (elements.length >= 110) break;
  }

  // Detecta campos de senha visíveis e indícios de CAPTCHA
  const hasPasswordInput = Array.from(document.querySelectorAll('input[type="password"]')).some(isVisible);
  const captchaFrames = Array.from(document.querySelectorAll('iframe')).some((f) => {
    const src = (f.getAttribute('src') || '').toLowerCase();
    const title = (f.getAttribute('title') || '').toLowerCase();
    return (
      src.includes('recaptcha') ||
      src.includes('hcaptcha') ||
      src.includes('turnstile') ||
      src.includes('challenges.cloudflare.com') ||
      title.includes('recaptcha') ||
      title.includes('captcha')
    );
  });

  const bodyText = (document.body ? document.body.innerText : '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const lowerText = bodyText.toLowerCase();
  const hasCaptchaText =
    captchaFrames ||
    lowerText.includes('não sou um robô') ||
    lowerText.includes('verify you are human') ||
    lowerText.includes('verifique que você é humano');

  return {
    url: window.location.href,
    title: document.title || '',
    scrollY: Math.round(window.scrollY || 0),
    scrollHeight: Math.round((document.documentElement && document.documentElement.scrollHeight) || 0),
    viewportHeight: Math.round(window.innerHeight || 0),
    hasPasswordInput,
    hasCaptcha: hasCaptchaText,
    text: bodyText.slice(0, 6500),
    elements,
  };
}
"""


def _candidatos_devtools_active_port() -> list[Path]:
    """Retorna caminhos possíveis do arquivo DevToolsActivePort no Windows."""
    caminhos: list[Path] = []
    custom_dir = (os.environ.get("JARVIS_CHROME_USER_DATA_DIR") or "").strip()
    if custom_dir:
        caminhos.append(Path(custom_dir) / "DevToolsActivePort")

    local_appdata = os.environ.get("LOCALAPPDATA") or ""
    if local_appdata:
        base = Path(local_appdata)
        caminhos.append(base / "Google" / "Chrome" / "User Data" / "DevToolsActivePort")
        caminhos.append(base / "Google" / "Chrome Beta" / "User Data" / "DevToolsActivePort")
        caminhos.append(base / "Microsoft" / "Edge" / "User Data" / "DevToolsActivePort")
    return caminhos


def _encontrar_executavel_chrome() -> str | None:
    """Localiza o executável do Google Chrome no Windows."""
    candidatos = [
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "Application" / "chrome.exe",
    ]
    for c in candidatos:
        if c.exists():
            return str(c)
    return shutil.which("chrome") or shutil.which("chrome.exe")


def _consultar_cdp_http(porta: int, timeout: float = 1.2) -> str | None:
    try:
        resp = httpx.get(f"http://127.0.0.1:{porta}/json/version", timeout=timeout)
        if resp.status_code == 200:
            dados = resp.json()
            ws_url = dados.get("webSocketDebuggerUrl")
            return ws_url or f"http://127.0.0.1:{porta}"
    except Exception:
        pass
    return None


def _garantir_chrome_dedicado_jarvis() -> tuple[str | None, str]:
    """
    Garante que o Chrome dedicado do JARVIS esteja rodando na porta `_JARVIS_CHROME_PORT`
    com perfil persistente próprio (`JARVIS_Chrome_Profile`).
    Vantagens: ZERO popup de 'Permitir depuração remota', logins persistem entre reinícios
    e não interfere nas abas pessoais do usuário.
    """
    ws_existente = _consultar_cdp_http(_JARVIS_CHROME_PORT)
    if ws_existente:
        return ws_existente, f"jarvis_chrome_dedicado:{_JARVIS_CHROME_PORT}"

    chrome_exe = _encontrar_executavel_chrome()
    if not chrome_exe:
        return None, "Executável do Google Chrome não encontrado neste computador."

    try:
        _JARVIS_CHROME_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        cmd = [
            chrome_exe,
            f"--remote-debugging-port={_JARVIS_CHROME_PORT}",
            f"--user-data-dir={_JARVIS_CHROME_PROFILE_DIR}",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-session-crashed-bubble",
        ]
        creationflags = 0
        if os.name == "nt":
            creationflags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
        subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creationflags,
        )
        # Aguarda o Chrome dedicado subir e expor o endpoint CDP
        for _ in range(30):
            time.sleep(0.35)
            ws_novo = _consultar_cdp_http(_JARVIS_CHROME_PORT, timeout=0.8)
            if ws_novo:
                return ws_novo, f"jarvis_chrome_dedicado:{_JARVIS_CHROME_PORT}"
        return None, f"Chrome dedicado do JARVIS demorou para responder na porta {_JARVIS_CHROME_PORT}."
    except Exception as e:
        return None, f"Falha ao iniciar o Chrome dedicado do JARVIS: {e}"


def descobrir_url_cdp_chrome() -> tuple[str | None, str]:
    """
    Descobre (ou inicia automaticamente) a URL CDP do Chrome dedicado do JARVIS.
    Se `JARVIS_CHROME_USE_DEFAULT_PROFILE=1` estiver definido, tenta primeiro o perfil padrão.
    """
    env_url = (os.environ.get("JARVIS_CHROME_CDP_URL") or "").strip()
    if env_url:
        return env_url, "env:JARVIS_CHROME_CDP_URL"

    usar_perfil_padrao = (os.environ.get("JARVIS_CHROME_USE_DEFAULT_PROFILE") or "").strip() == "1"

    # Modo padrão (recomendado): Chrome dedicado do JARVIS na porta 9223 (ZERO popup 'Permitir')
    if not usar_perfil_padrao:
        ws_ded, origem_ded = _garantir_chrome_dedicado_jarvis()
        if ws_ded:
            return ws_ded, origem_ded

    # Fallback: DevToolsActivePort do perfil padrão (Chrome 136+)
    for arquivo in _candidatos_devtools_active_port():
        try:
            if arquivo.exists():
                linhas = [l.strip() for l in arquivo.read_text(encoding="utf-8", errors="ignore").splitlines() if l.strip()]
                if len(linhas) >= 2 and linhas[0].isdigit() and linhas[1].startswith("/"):
                    ws_url = f"ws://127.0.0.1:{linhas[0]}{linhas[1]}"
                    return ws_url, f"DevToolsActivePort:{arquivo}"
        except Exception as e:
            logger.debug("Falha lendo %s: %s", arquivo, e)

    # Fallback HTTP 9222/9223
    for porta in (_JARVIS_CHROME_PORT, 9222):
        ws_http = _consultar_cdp_http(porta)
        if ws_http:
            return ws_http, f"http://127.0.0.1:{porta}/json/version"

    return (
        None,
        "Não foi possível conectar ou iniciar o Google Chrome dedicado do JARVIS.",
    )


async def verificar_conexao_chrome_cdp() -> dict[str, Any]:
    """Verifica/inicia o Chrome dedicado do JARVIS e lista as abas abertas (zero popup)."""
    try:
        context, origem = await _obter_contexto_chrome_jarvis(timeout_ms=35000)
        paginas = []
        for p in context.pages:
            try:
                paginas.append({"url": p.url, "titulo": await p.title()})
            except Exception:
                paginas.append({"url": p.url, "titulo": ""})
        return {
            "conectado": True,
            "origem": origem,
            "total_abas": len(paginas),
            "abas": paginas[:15],
        }
    except Exception as e:
        return {
            "conectado": False,
            "erro": f"Não foi possível iniciar/conectar ao Chrome do JARVIS ({e}).",
        }


def _normalizar_url(url: str) -> str:
    u = (url or "").strip()
    if not u:
        return ""
    if not re.match(r"^https?://", u, re.IGNORECASE):
        u = "https://" + u
    return u


def _normalizar_dominio(site_ou_url: str) -> str:
    bruto = (site_ou_url or "").strip().lower()
    if not bruto:
        return ""
    if "://" in bruto:
        host = (urlparse(bruto).netloc or "").lower()
    else:
        host = bruto.split("/")[0].strip()
    host = host.split(":")[0].removeprefix("www.").strip(".")
    return host


def _carregar_indice_cofre() -> dict[str, dict[str, str]]:
    if not _COFRE_INDEX_PATH.exists():
        return {}
    try:
        dados = json.loads(_COFRE_INDEX_PATH.read_text(encoding="utf-8"))
        if isinstance(dados, dict):
            return dados
    except Exception as e:
        logger.warning("Falha lendo índice do cofre local: %s", e)
    return {}


def _salvar_indice_cofre(indice: dict[str, dict[str, str]]) -> None:
    _COFRE_INDEX_PATH.write_text(
        json.dumps(indice, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def salvar_credencial_cofre(
    site_ou_dominio: str,
    usuario: str,
    senha: str,
    apelido: str = "",
) -> dict[str, Any]:
    """
    Salva a senha criptografada no Gerenciador de Credenciais do Windows (keyring).
    Apenas metadados não sensíveis (domínio, usuário e apelido) ficam no índice local.
    """
    dominio = _normalizar_dominio(site_ou_dominio)
    usr = (usuario or "").strip()
    pwd = senha or ""
    if not dominio or not usr or not pwd:
        return {
            "ok": False,
            "mensagem": "Informe domínio/site, usuário e senha válidos para salvar no Cofre do Windows.",
        }

    try:
        import keyring
    except ImportError:
        return {
            "ok": False,
            "mensagem": "Biblioteca 'keyring' não instalada no ambiente Python do JARVIS.",
        }

    service_name = f"{_COFRE_SERVICE_PREFIX}{dominio}"
    try:
        keyring.set_password(service_name, usr, pwd)
        indice = _carregar_indice_cofre()
        indice[dominio] = {
            "dominio": dominio,
            "usuario": usr,
            "apelido": (apelido or dominio).strip(),
            "atualizado_em": datetime.now().strftime("%Y-%m-%d %H:%M"),
        }
        _salvar_indice_cofre(indice)
        return {
            "ok": True,
            "dominio": dominio,
            "usuario": usr,
            "apelido": indice[dominio]["apelido"],
            "mensagem": (
                f"Credencial de '{indice[dominio]['apelido']}' ({dominio}) salva com criptografia "
                "no Gerenciador de Credenciais do Windows."
            ),
        }
    except Exception as e:
        return {"ok": False, "mensagem": f"Falha ao salvar no Cofre do Windows: {e}"}


def listar_credenciais_cofre() -> list[dict[str, str]]:
    """Lista apenas domínios, apelidos e usuários cadastrados no Cofre (NUNCA retorna senhas)."""
    indice = _carregar_indice_cofre()
    return [dict(v) for v in indice.values()]


def remover_credencial_cofre(site_ou_dominio: str) -> dict[str, Any]:
    """Remove a credencial do Gerenciador de Credenciais do Windows e do índice local."""
    alvo = (site_ou_dominio or "").strip().lower()
    dominio = _normalizar_dominio(site_ou_dominio)
    indice = _carregar_indice_cofre()

    chave_encontrada = None
    if dominio in indice:
        chave_encontrada = dominio
    else:
        for k, v in indice.items():
            if alvo and (alvo in k.lower() or alvo in (v.get("apelido") or "").lower()):
                chave_encontrada = k
                break

    if not chave_encontrada:
        return {"ok": False, "mensagem": f"Nenhuma credencial encontrada no cofre para '{site_ou_dominio}'."}

    item = indice.pop(chave_encontrada)
    try:
        import keyring

        service_name = f"{_COFRE_SERVICE_PREFIX}{chave_encontrada}"
        try:
            keyring.delete_password(service_name, item.get("usuario", ""))
        except Exception:
            pass
    except ImportError:
        pass

    _salvar_indice_cofre(indice)
    return {
        "ok": True,
        "mensagem": f"Credencial de '{item.get('apelido', chave_encontrada)}' ({chave_encontrada}) removida do Cofre do Windows.",
    }


def _buscar_credencial_para_url(url: str) -> tuple[str, str, str] | None:
    """
    Uso exclusivamente interno do Python: busca (dominio, usuario, senha) no Windows Credential Manager
    para a URL atual. A senha NUNCA é enviada ao modelo Gemini nem gravada em logs.
    """
    host = _normalizar_dominio(url)
    if not host:
        return None

    indice = _carregar_indice_cofre()
    if not indice:
        return None

    # 1) Match exato de host (ex.: trader.grupomide.com.br)
    candidato = indice.get(host)
    dom_match = host if candidato else ""

    # 2) Fallback: domínio pai (ex.: grupomide.com.br cobre trader.grupomide.com.br)
    if not candidato:
        for dom_salvo, meta in indice.items():
            if host == dom_salvo or host.endswith("." + dom_salvo):
                candidato = meta
                dom_match = dom_salvo
                break

    if not candidato or not dom_match:
        return None

    try:
        import keyring

        usr = (candidato.get("usuario") or "").strip()
        pwd = keyring.get_password(f"{_COFRE_SERVICE_PREFIX}{dom_match}", usr)
        if usr and pwd:
            return dom_match, usr, pwd
    except Exception as e:
        logger.warning("Falha ao ler credencial do Windows Vault para %s: %s", dom_match, e)
    return None


async def _tentar_login_automatico_cofre(page: Any, usuario: str, senha: str) -> bool:
    """
    Preenche usuário e senha diretamente via Playwright (sem passar a senha ao LLM)
    e submete o formulário de login.
    """
    try:
        campo_senha = page.locator('input[type="password"]:visible').first
        if await campo_senha.count() == 0:
            return False

        # Tenta localizar o campo de usuário/e-mail/CPF visível na tela
        seletores_usuario = [
            'input[type="email"]:visible',
            'input[autocomplete="username"]:visible',
            'input[name*="email" i]:visible',
            'input[name*="user" i]:visible',
            'input[name*="login" i]:visible',
            'input[name*="cpf" i]:visible',
            'input[placeholder*="e-mail" i]:visible',
            'input[placeholder*="email" i]:visible',
            'input[placeholder*="usuário" i]:visible',
            'input[placeholder*="cpf" i]:visible',
            'input[type="text"]:visible',
        ]
        campo_usuario = None
        for sel in seletores_usuario:
            loc = page.locator(sel).first
            try:
                if await loc.count() > 0:
                    campo_usuario = loc
                    break
            except Exception:
                continue

        if campo_usuario is not None:
            await campo_usuario.click(timeout=4000)
            await campo_usuario.fill(usuario, timeout=5000)

        await campo_senha.click(timeout=4000)
        await campo_senha.fill(senha, timeout=5000)

        # Tenta clicar em botão de entrar/submit; se não achar, aperta Enter no campo de senha
        clicou = False
        seletores_submit = [
            'button[type="submit"]:visible',
            'input[type="submit"]:visible',
            'button:has-text("Entrar"):visible',
            'button:has-text("Acessar"):visible',
            'button:has-text("Login"):visible',
            'button:has-text("Sign in"):visible',
            'button:has-text("Continuar"):visible',
        ]
        for sel_btn in seletores_submit:
            btn = page.locator(sel_btn).first
            try:
                if await btn.count() > 0:
                    await btn.click(timeout=5000)
                    clicou = True
                    break
            except Exception:
                continue

        if not clicou:
            await campo_senha.press("Enter")

        await asyncio.sleep(2.5)
        return True
    except Exception as e:
        logger.warning("Erro ao tentar login automático via cofre: %s", e)
        return False


def _modelos_disponiveis() -> list[str]:
    override = (os.environ.get("GEMINI_WEB_AGENT_MODEL") or "").strip()
    lista: list[str] = []
    if override:
        lista.append(override)
    for m in _MODELOS_WEB_AGENT_PADRAO:
        if m not in lista:
            lista.append(m)
    return lista


def _extrair_json_resposta(texto: str) -> dict[str, Any]:
    bruto = (texto or "").strip()
    if not bruto:
        return {}
    # Remove cercas markdown ```json ... ```
    bruto = re.sub(r"^```(?:json)?\s*", "", bruto, flags=re.IGNORECASE)
    bruto = re.sub(r"\s*```$", "", bruto)
    try:
        obj = json.loads(bruto)
        if isinstance(obj, dict):
            return obj
    except Exception:
        pass
    m = re.search(r"\{[\s\S]*\}", bruto)
    if m:
        try:
            obj = json.loads(m.group(0))
            if isinstance(obj, dict):
                return obj
        except Exception:
            pass
    return {}


def _chamar_gemini_decisao_sync(
    objetivo: str,
    estado_pagina: dict[str, Any],
    historico: list[dict[str, Any]],
    passo_atual: int,
    max_passos: int,
    permitir_acoes_sensiveis: bool,
    screenshot_bytes: bytes | None = None,
) -> dict[str, Any]:
    """Chama o Gemini (google.genai) para escolher a próxima ação no navegador."""
    api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GOOGLE_API_KEY / GEMINI_API_KEY não configurada.")

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)

    elementos_compactos = []
    for el in (estado_pagina.get("elements") or [])[:95]:
        partes = [f"[{el['idx']}] <{el['tag']}>"]
        if el.get("type"):
            partes.append(f"type={el['type']}")
        if el.get("role"):
            partes.append(f"role={el['role']}")
        partes.append(f'"{el.get("label", "")}"')
        if el.get("href"):
            partes.append(f"href={el['href']}")
        if el.get("disabled"):
            partes.append("(disabled)")
        elementos_compactos.append(" ".join(partes))

    regras_seguranca = (
        "PERMITIDO executar ações sensíveis porque o usuário confirmou explicitamente."
        if permitir_acoes_sensiveis
        else "MODO LEITURA ESTRITO: NUNCA clique em botões de pagar, transferir, fazer PIX, comprar, "
        "assinar contrato, excluir, deletar, cancelar plano/assinatura ou sacar. Se o objetivo exigir "
        "uma dessas ações, use action='pause_for_user' explicando o que encontrou e pedindo confirmação."
    )

    prompt = f"""Você é o Agente de Navegação Web do JARVIS controlando o Google Chrome real do usuário (Rafael).
Responda SEMPRE em JSON válido (sem texto fora do JSON).

OBJETIVO DO USUÁRIO:
{objetivo}

PASSO ATUAL: {passo_atual} de {max_passos}
SEGURANÇA: {regras_seguranca}

REGRAS OBRIGATÓRIAS:
1. Se a página pedir LOGIN/SENHA (`hasPasswordInput: true` ou tela de entrar na conta), 2FA ou CAPTCHA (`hasCaptcha: true`), NÃO tente adivinhar senha nem burlar CAPTCHA. Use `action: "pause_for_user"` informando exatamente qual página está aberta para o usuário fazer login/verificação no Chrome.
2. Só relate dados que você REALMENTE viu na tela. Nunca invente números, status, datas ou contratos.
3. Assim que tiver coletado todas as informações necessárias para responder ao objetivo com precisão, use `action: "done"` com um resumo completo e organizado em português no campo `summary`.
4. Se estiver no último passo ({max_passos}), finalize com `action: "done"` resumindo tudo que conseguiu observar até agora.

HISTÓRICO DE AÇÕES ANTERIORES:
{json.dumps(historico[-8:], ensure_ascii=False)}

ESTADO ATUAL DA PÁGINA:
- URL: {estado_pagina.get("url", "")}
- Título: {estado_pagina.get("title", "")}
- Scroll: {estado_pagina.get("scrollY", 0)} / {estado_pagina.get("scrollHeight", 0)} (viewport {estado_pagina.get("viewportHeight", 0)})
- hasPasswordInput: {estado_pagina.get("hasPasswordInput", False)}
- hasCaptcha: {estado_pagina.get("hasCaptcha", False)}

TEXTO VISÍVEL DA PÁGINA:
{estado_pagina.get("text", "")}

ELEMENTOS INTERATIVOS (use o número [idx] para click ou fill):
{chr(10).join(elementos_compactos)}

ESQUEMA JSON DE RESPOSTA (escolha EXATAMENTE uma action):
- {{"action": "click", "index": 12, "thought": "motivo curto"}}
- {{"action": "fill", "index": 5, "text": "texto", "press_enter": true, "thought": "motivo curto"}}
- {{"action": "goto", "url": "https://...", "thought": "motivo curto"}}
- {{"action": "scroll", "direction": "down" | "up", "thought": "motivo curto"}}
- {{"action": "back", "thought": "motivo curto"}}
- {{"action": "wait", "seconds": 2, "thought": "motivo curto"}}
- {{"action": "pause_for_user", "reason": "login" | "captcha" | "2fa" | "confirmacao_sensivel", "message": "explicação clara em português"}}
- {{"action": "done", "summary": "resumo completo e fiel em português respondendo ao objetivo"}}
"""

    contents: Any = prompt
    if screenshot_bytes:
        contents = [
            types.Part.from_bytes(data=screenshot_bytes, mime_type="image/jpeg"),
            prompt,
        ]

    ultimo_erro: Exception | None = None
    for modelo in _modelos_disponiveis():
        try:
            resp = client.models.generate_content(
                model=modelo,
                contents=contents,
                config=types.GenerateContentConfig(
                    temperature=0.1,
                    response_mime_type="application/json",
                ),
            )
            dados = _extrair_json_resposta(getattr(resp, "text", "") or "")
            if dados.get("action"):
                dados["_model"] = modelo
                return dados
        except Exception as e:
            ultimo_erro = e
            logger.warning("Modelo %s falhou no web agent: %s", modelo, e)
            continue

    raise RuntimeError(f"Nenhum modelo Gemini respondeu no agente web: {ultimo_erro}")


def _elemento_e_acao_sensivel(el: dict[str, Any] | None) -> bool:
    if not el:
        return False
    texto = " ".join(
        str(el.get(k) or "")
        for k in ("label", "href", "placeholder", "role")
    )
    return bool(_PADRAO_ACAO_SENSIVEL.search(texto))


async def executar_agente_web(
    objetivo: str,
    url: str = "",
    max_passos: int = 10,
    permitir_acoes_sensiveis: bool = False,
    usar_visao: bool = False,
    timeout_total_segundos: float = 95.0,
) -> dict[str, Any]:
    """
    Executa uma tarefa autônoma de navegação no Google Chrome real do usuário via CDP.

    Parâmetros:
        objetivo: O que o JARVIS deve verificar, buscar ou consultar no site.
        url: URL inicial opcional (ex.: 'https://trader.grupomide.com.br').
             Se vazia, atua na aba ativa atual do Chrome.
        max_passos: Número máximo de iterações (padrão 10, máx 18).
        permitir_acoes_sensiveis: Se False (padrão), bloqueia cliques em pagar,
            transferir, assinar, excluir, cancelar, etc., pedindo confirmação.
        usar_visao: Se True, envia também screenshot JPEG em cada passo para o Gemini.
        timeout_total_segundos: Limite total de tempo da tarefa.

    Retorna um dicionário com:
        ok (bool), status ('concluido' | 'aguardando_usuario' | 'erro'),
        resumo (str), url_final (str), passos_executados (int), historico (list).
    """
    objetivo_limpo = (objetivo or "").strip()
    if not objetivo_limpo:
        return {
            "ok": False,
            "status": "erro",
            "resumo": "Informe um objetivo claro para eu consultar no navegador.",
        }

    max_passos = max(1, min(int(max_passos or 10), 18))

    inicio = time.monotonic()
    historico: list[dict[str, Any]] = []
    login_tentado_dominios: set[str] = set()

    try:
        context, origem = await _obter_contexto_chrome_jarvis(timeout_ms=35000)
        url_norm = _normalizar_url(url)
        page = None

        # Se foi passada uma URL, reutiliza uma aba já aberta no mesmo domínio ou abre nova aba
        if url_norm:
            alvo_host = (urlparse(url_norm).netloc or "").lower().removeprefix("www.")
            for p in context.pages:
                try:
                    p_host = (urlparse(p.url).netloc or "").lower().removeprefix("www.")
                    if alvo_host and p_host == alvo_host:
                        page = p
                        break
                except Exception:
                    continue

            if page is None:
                page = await context.new_page()
                await page.goto(url_norm, wait_until="domcontentloaded", timeout=25000)
                await asyncio.sleep(1.5)
            else:
                try:
                    await page.bring_to_front()
                except Exception:
                    pass
                # Se a URL pedida tem caminho específico diferente do atual, navega
                if urlparse(url_norm).path not in ("", "/") and urlparse(page.url).path != urlparse(url_norm).path:
                    await page.goto(url_norm, wait_until="domcontentloaded", timeout=25000)
                    await asyncio.sleep(1.2)
        else:
            # Sem URL: usa a última aba HTTP/HTTPS ativa do Chrome
            paginas_validas = [
                p for p in context.pages
                if (p.url or "").startswith(("http://", "https://"))
            ]
            if not paginas_validas:
                return {
                    "ok": False,
                    "status": "erro",
                    "resumo": "Não há nenhuma aba de site aberta no Chrome e nenhuma URL foi informada.",
                }
            page = paginas_validas[-1]
            try:
                await page.bring_to_front()
            except Exception:
                pass

        for passo in range(1, max_passos + 1):
            if (time.monotonic() - inicio) > timeout_total_segundos:
                return {
                    "ok": True,
                    "status": "concluido",
                    "resumo": (
                        "Atingi o tempo limite da navegação antes de concluir todos os passos. "
                        f"Última página aberta: {page.url}."
                    ),
                    "url_final": page.url,
                    "passos_executados": passo - 1,
                    "historico": historico,
                }

            try:
                await page.wait_for_load_state("domcontentloaded", timeout=8000)
            except Exception:
                pass

            try:
                estado = await page.evaluate(_JS_EXTRAIR_ESTADO_PAGINA)
            except Exception as e:
                await asyncio.sleep(1.0)
                try:
                    estado = await page.evaluate(_JS_EXTRAIR_ESTADO_PAGINA)
                except Exception as e2:
                    return {
                        "ok": False,
                        "status": "erro",
                        "resumo": f"Não consegui ler o conteúdo da página ({e2}).",
                        "url_final": page.url,
                        "passos_executados": passo - 1,
                        "historico": historico,
                    }

            # Proteção imediata contra CAPTCHA detectado na tela
            if estado.get("hasCaptcha"):
                return {
                    "ok": True,
                    "status": "aguardando_usuario",
                    "motivo": "captcha",
                    "resumo": (
                        f"Parei porque apareceu uma verificação anti-robô (CAPTCHA) na página {estado.get('url')}. "
                        "Complete a verificação diretamente no Chrome e me avise para eu continuar."
                    ),
                    "url_final": estado.get("url", page.url),
                    "passos_executados": passo - 1,
                    "historico": historico,
                }

            # Fase 2: Auto-login seguro via Gerenciador de Credenciais do Windows (sem expor a senha ao LLM)
            if estado.get("hasPasswordInput"):
                cred = _buscar_credencial_para_url(estado.get("url", page.url))
                if cred and cred[0] not in login_tentado_dominios:
                    dom_cofre, usr_cofre, pwd_cofre = cred
                    login_tentado_dominios.add(dom_cofre)
                    ok_login = await _tentar_login_automatico_cofre(page, usr_cofre, pwd_cofre)
                    historico.append({
                        "passo": passo,
                        "acao": "auto_login_cofre",
                        "dominio": dom_cofre,
                        "ok": ok_login,
                    })
                    if ok_login:
                        continue
                else:
                    return {
                        "ok": True,
                        "status": "aguardando_usuario",
                        "motivo": "login",
                        "resumo": (
                            f"A página {estado.get('url')} pediu login e senha, e não há credencial válida "
                            "salva para este site no Cofre do Windows (ou o site exigiu verificação extra). "
                            "Faça login diretamente no Chrome e me avise para continuar — ou peça para eu "
                            "salvar esse acesso no Cofre seguro do Windows."
                        ),
                        "url_final": estado.get("url", page.url),
                        "passos_executados": passo - 1,
                        "historico": historico,
                    }

            screenshot_bytes: bytes | None = None
            # Usa visão se solicitado ou se a página quase não tiver texto (canvas/SPA pesada)
            if usar_visao or len((estado.get("text") or "").strip()) < 80:
                try:
                    screenshot_bytes = await page.screenshot(type="jpeg", quality=65, full_page=False)
                except Exception:
                    screenshot_bytes = None

            decisao = await asyncio.to_thread(
                _chamar_gemini_decisao_sync,
                objetivo_limpo,
                estado,
                historico,
                passo,
                max_passos,
                permitir_acoes_sensiveis,
                screenshot_bytes,
            )

            acao = str(decisao.get("action") or "").strip().lower()
            pensamento = str(decisao.get("thought") or "").strip()

            if acao == "done":
                resumo = str(decisao.get("summary") or "").strip() or "Consulta concluída no navegador."
                historico.append({"passo": passo, "acao": "done", "url": estado.get("url")})
                return {
                    "ok": True,
                    "status": "concluido",
                    "resumo": resumo,
                    "url_final": estado.get("url", page.url),
                    "passos_executados": passo,
                    "historico": historico,
                }

            if acao == "pause_for_user":
                msg = str(decisao.get("message") or "").strip() or (
                    f"Preciso da sua ação na página {estado.get('url')} para continuar."
                )
                motivo = str(decisao.get("reason") or "usuario").strip()
                historico.append({"passo": passo, "acao": "pause_for_user", "motivo": motivo})
                return {
                    "ok": True,
                    "status": "aguardando_usuario",
                    "motivo": motivo,
                    "resumo": msg,
                    "url_final": estado.get("url", page.url),
                    "passos_executados": passo,
                    "historico": historico,
                }

            if acao == "click":
                idx = decisao.get("index")
                el_info = next((e for e in (estado.get("elements") or []) if e.get("idx") == idx), None)
                if not permitir_acoes_sensiveis and _elemento_e_acao_sensivel(el_info):
                    rotulo = (el_info or {}).get("label", f"elemento #{idx}")
                    return {
                        "ok": True,
                        "status": "aguardando_usuario",
                        "motivo": "confirmacao_sensivel",
                        "resumo": (
                            f"Bloqueei por segurança o clique em '{rotulo}' na página {estado.get('url')}, "
                            "pois parece uma ação sensível (pagamento, assinatura, cancelamento ou exclusão). "
                            "Se quiser mesmo que eu execute isso, confirme explicitamente."
                        ),
                        "url_final": estado.get("url", page.url),
                        "passos_executados": passo,
                        "historico": historico,
                    }

                locator = page.locator(f'[data-jarvis-idx="{idx}"]').first
                try:
                    await locator.click(timeout=8000)
                    await asyncio.sleep(1.4)
                    historico.append({
                        "passo": passo,
                        "acao": "click",
                        "index": idx,
                        "label": (el_info or {}).get("label", ""),
                        "thought": pensamento,
                    })
                except Exception as e:
                    historico.append({
                        "passo": passo,
                        "acao": "click_erro",
                        "index": idx,
                        "erro": str(e)[:140],
                    })

            elif acao == "fill":
                idx = decisao.get("index")
                texto_digitar = str(decisao.get("text") or "")
                press_enter = bool(decisao.get("press_enter", False))
                el_info = next((e for e in (estado.get("elements") or []) if e.get("idx") == idx), None)

                # Fase 1: nunca preencher campos de senha pelo LLM
                if el_info and str(el_info.get("type") or "").lower() == "password":
                    return {
                        "ok": True,
                        "status": "aguardando_usuario",
                        "motivo": "login",
                        "resumo": (
                            f"A página {estado.get('url')} pediu senha. "
                            "Faça o login diretamente no Chrome e me avise para eu continuar."
                        ),
                        "url_final": estado.get("url", page.url),
                        "passos_executados": passo,
                        "historico": historico,
                    }

                locator = page.locator(f'[data-jarvis-idx="{idx}"]').first
                try:
                    await locator.click(timeout=5000)
                    await locator.fill(texto_digitar, timeout=6000)
                    if press_enter:
                        await locator.press("Enter")
                    await asyncio.sleep(1.3)
                    historico.append({
                        "passo": passo,
                        "acao": "fill",
                        "index": idx,
                        "text": texto_digitar[:60],
                        "press_enter": press_enter,
                        "thought": pensamento,
                    })
                except Exception as e:
                    historico.append({
                        "passo": passo,
                        "acao": "fill_erro",
                        "index": idx,
                        "erro": str(e)[:140],
                    })

            elif acao == "goto":
                destino = _normalizar_url(str(decisao.get("url") or ""))
                if destino:
                    try:
                        await page.goto(destino, wait_until="domcontentloaded", timeout=20000)
                        await asyncio.sleep(1.3)
                        historico.append({"passo": passo, "acao": "goto", "url": destino, "thought": pensamento})
                    except Exception as e:
                        historico.append({"passo": passo, "acao": "goto_erro", "url": destino, "erro": str(e)[:140]})

            elif acao == "scroll":
                direcao = str(decisao.get("direction") or "down").lower()
                delta = 700 if direcao == "down" else -700
                await page.mouse.wheel(0, delta)
                await asyncio.sleep(0.8)
                historico.append({"passo": passo, "acao": "scroll", "direction": direcao, "thought": pensamento})

            elif acao == "back":
                try:
                    await page.go_back(wait_until="domcontentloaded", timeout=10000)
                    await asyncio.sleep(1.0)
                    historico.append({"passo": passo, "acao": "back", "thought": pensamento})
                except Exception as e:
                    historico.append({"passo": passo, "acao": "back_erro", "erro": str(e)[:140]})

            elif acao == "wait":
                segundos = max(0.5, min(float(decisao.get("seconds") or 2), 5.0))
                await asyncio.sleep(segundos)
                historico.append({"passo": passo, "acao": "wait", "seconds": segundos})

            else:
                historico.append({"passo": passo, "acao": "desconhecida", "raw": acao})

        return {
            "ok": True,
            "status": "concluido",
            "resumo": (
                f"Cheguei ao limite de {max_passos} passos na página {page.url}. "
                "Peça para eu continuar ou especifique a aba/seção exata que deseja verificar."
            ),
            "url_final": page.url,
            "passos_executados": max_passos,
            "historico": historico,
        }

    except Exception as e:
        logger.exception("Erro no agente web CDP")
        return {
            "ok": False,
            "status": "erro",
            "resumo": (
                f"Falha ao navegar no Chrome via CDP ({e}). "
                "Confirme que o Chrome está aberto com chrome://inspect/#remote-debugging ativado "
                "e clique em 'Permitir' se o Chrome mostrar a janela de confirmação na tela."
            ),
            "historico": historico,
        }
