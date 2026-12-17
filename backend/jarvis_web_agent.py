"""
Agente de Navegação Web Autônomo do JARVIS (Fase 1 + Fase 2).

Conecta ao Chrome compartilhado do JARVIS por CDP em 127.0.0.1:9222, usando
`sync_playwright` em uma thread dedicada (100% compatível com o event loop do
LiveKit no Windows, sem conflito de ProactorEventLoop/SelectorEventLoop).

Recursos incluídos:
- Loop autônomo guiado pelo Gemini (DOM estruturado + visão por screenshot).
- Cofre Criptografado no Gerenciador de Credenciais do Windows (`keyring`) com
  auto-login blindado (a senha NUNCA é enviada ao LLM nem salva em JSON/Git).
- Modo leitura por padrão: bloqueia cliques em ações sensíveis (pagar,
  transferir, PIX, assinar, excluir, cancelar, sacar, comprar) sem confirmação.
- Pausa humana automática em telas de login sem credencial, 2FA ou CAPTCHA.
"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
import logging
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote_plus, urlparse
import urllib.request

logger = logging.getLogger("jarvis_web_agent")

_COFRE_SERVICE_PREFIX = "JARVIS_WEB_COFRE::"
_COFRE_INDEX_PATH = Path(__file__).parent / "cofre_sites_index.json"
_JARVIS_CHROME_PROFILE_DIR = Path(
    os.environ.get("JARVIS_CHROME_PROFILE_DIR")
    or str(Path(os.environ.get("LOCALAPPDATA") or str(Path.home())) / "JARVIS_Chrome_Profile")
)

_CDP_PORT = int(os.environ.get("JARVIS_CHROME_CDP_PORT", "9222"))
_CDP_URL = f"http://127.0.0.1:{_CDP_PORT}"

# Thread única dedicada para todo o ciclo de vida do Playwright (sync_playwright exige
# que todas as chamadas ao mesmo browser/context ocorram na mesma thread, e isso
# evita 100% o NotImplementedError do SelectorEventLoop do LiveKit no Windows!)
_PW_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="jarvis_pw")
_PW_STATE_LOCK = threading.Lock()
_PW_INSTANCE: Any = None
_PW_CONTEXT: Any = None
_PW_IS_CDP: bool = False
_PW_MODE: str = ""
_LAST_JARVIS_OPEN_KEY: str = ""
_LAST_JARVIS_OPEN_AT: float = 0.0

from modelos_config import MODELOS_WEB_AGENT as _MODELOS_WEB_AGENT_PADRAO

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
    const item = { idx, tag, label };
    if (type) item.type = type;
    if (role) item.role = role;
    if (href && tag === 'a') item.href = href.slice(0, 160);
    if (placeholder) item.placeholder = placeholder.slice(0, 80);
    if (el.disabled) item.disabled = true;

    elements.push(item);
    idx += 1;
    if (elements.length >= 110) break;
  }

  const visiblePwdInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
  const hasPasswordInput = visiblePwdInputs.length > 0;
  const hasAutofilledPassword = visiblePwdInputs.some((el) => {
    try {
      if ((el.value || '').length > 0) return true;
      if (el.matches(':-webkit-autofill') || el.matches(':autofill')) return true;
    } catch {}
    return false;
  });
  const captchaFrames = Array.from(document.querySelectorAll('iframe')).some((f) => {
    // reCAPTCHA invisível (selo .grecaptcha-badge, iframe escondido ou sem tamanho) não é desafio para o usuário
    if (f.closest('.grecaptcha-badge')) return false;
    const rect = f.getBoundingClientRect();
    const cs = window.getComputedStyle(f);
    if (cs.display === 'none' || cs.visibility === 'hidden' || rect.width < 40 || rect.height < 30) return false;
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
    hasAutofilledPassword,
    hasCaptcha: hasCaptchaText,
    text: bodyText.slice(0, 6500),
    elements,
  };
}
"""


# ---------------------------------------------------------------------------
# Cofre Criptografado do Windows (keyring)
# ---------------------------------------------------------------------------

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
    return host.split(":")[0].removeprefix("www.").strip(".")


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
    """Salva a senha criptografada no Gerenciador de Credenciais do Windows (keyring)."""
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
            "url": _normalizar_url(site_ou_dominio),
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
    return [dict(v) for v in _carregar_indice_cofre().values()]


def editar_item_cofre(
    dominio_antigo: str,
    site_ou_dominio: str,
    usuario: str,
    senha: str,
    apelido: str,
    metodo: str,
) -> dict[str, Any]:
    """Edita um site do cofre mantendo a posição (número) na lista. Senha vazia = mantém a senha atual."""
    indice = _carregar_indice_cofre()
    chave_antiga = _normalizar_dominio(dominio_antigo)
    if chave_antiga not in indice:
        return {"ok": False, "mensagem": "Site a editar não encontrado no Cofre."}
    novo_dom = _normalizar_dominio(site_ou_dominio)
    if not novo_dom:
        return {"ok": False, "mensagem": "Informe o endereço do site."}
    if novo_dom != chave_antiga and novo_dom in indice:
        return {"ok": False, "mensagem": f"Já existe um site '{novo_dom}' no Cofre."}

    chaves = list(indice.keys())
    pos = chaves.index(chave_antiga)
    antigo = indice[chave_antiga]
    metodo_antigo = antigo.get("metodo") or "senha"
    usuario_antigo = (antigo.get("usuario") or "").strip()

    senha_final = senha or ""
    if metodo == "senha" and not senha_final and metodo_antigo == "senha":
        try:
            import keyring
            senha_final = keyring.get_password(f"{_COFRE_SERVICE_PREFIX}{chave_antiga}", usuario_antigo) or ""
        except Exception:
            senha_final = ""
    if metodo == "senha" and not senha_final:
        return {"ok": False, "mensagem": "Informe a senha: este site ainda não tem senha guardada."}

    if metodo == "senha":
        res = salvar_credencial_cofre(site_ou_dominio, usuario, senha_final, apelido)
    elif metodo == "google":
        res = salvar_login_google_cofre(site_ou_dominio, usuario, apelido, True)
    else:
        res = salvar_login_google_cofre(site_ou_dominio, "", apelido, False)
    if not res.get("ok"):
        return res

    # Apaga a senha antiga do Windows quando ela deixou de valer (mudou domínio, usuário ou método)
    usuario_novo = (usuario or "").strip()
    if metodo_antigo == "senha" and (novo_dom != chave_antiga or metodo != "senha" or usuario_novo != usuario_antigo):
        try:
            import keyring
            keyring.delete_password(f"{_COFRE_SERVICE_PREFIX}{chave_antiga}", usuario_antigo)
        except Exception:
            pass

    # Mantém o número do site na lista
    indice = _carregar_indice_cofre()
    indice.pop(chave_antiga, None) if novo_dom != chave_antiga else None
    ordem = [k for k in chaves if k != chave_antiga]
    ordem.insert(pos, novo_dom)
    novo_indice = {k: indice[k] for k in ordem if k in indice}
    for k, v in indice.items():
        novo_indice.setdefault(k, v)
    _salvar_indice_cofre(novo_indice)
    res["mensagem"] = f"Site '{apelido or novo_dom}' atualizado no Cofre (continua no número {pos + 1})."
    return res


def buscar_item_cofre(numero_ou_nome: str) -> dict[str, str] | None:
    """Acha um site do cofre pelo número da lista (1, 2, 3...), apelido ou domínio. Nunca devolve senha."""
    itens = listar_credenciais_cofre()
    ref = (numero_ou_nome or "").strip().lower().replace("º", " ").replace("°", " ")
    if not ref or not itens:
        return None
    # "2", "número 2", "abre o número 2", "o 3 do cofre": tira as palavras de enchimento e fica só o número
    so_numero = re.sub(
        r"\b(abre|abrir|abra|entra|entre|o|a|n[uú]mero|numero|n|site|do|da|cofre|no|na|de|#|[º°.])\b|[º°#.]",
        " ",
        ref,
    ).strip()
    if re.fullmatch(r"\d+", so_numero):
        idx = int(so_numero) - 1
        return itens[idx] if 0 <= idx < len(itens) else None
    for it in itens:
        if ref == (it.get("apelido") or "").lower() or ref == (it.get("dominio") or "").lower():
            return it
    for it in itens:
        if ref in (it.get("apelido") or "").lower() or ref in (it.get("dominio") or "").lower():
            return it
    return None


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
        try:
            keyring.delete_password(f"{_COFRE_SERVICE_PREFIX}{chave_encontrada}", item.get("usuario", ""))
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
    """Busca (dominio, usuario, senha) internamente no Windows Credential Manager (NUNCA expõe ao LLM)."""
    host = _normalizar_dominio(url)
    if not host:
        return None
    indice = _carregar_indice_cofre()
    if not indice:
        return None

    candidato = indice.get(host)
    dom_match = host if candidato else ""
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


# ---------------------------------------------------------------------------
# Login "Entrar com Google" automático (sites cadastrados no Cofre com método google)
# ---------------------------------------------------------------------------

_GOOGLE_LOGIN_COOLDOWN_S = 20.0
_GOOGLE_LOGIN_ULTIMA_TENTATIVA: dict[str, float] = {}
_GOOGLE_LOGIN_MOTIVO_PARADA: dict[str, str] = {}  # dominio -> captcha | segundo_fator (precisa do usuário)
_ULTIMO_MOTIVO_LOGIN = ""  # motivo da última parada do login automático (vazio = sem problema)
_AVISO_PARADA_LOGIN = {
    "segundo_fator": " O login automático foi até a etapa do código de verificação (token). Digite o código no Chrome para concluir.",
    "captcha": " Apareceu uma verificação anti-robô (CAPTCHA). Resolva no Chrome para concluir o login.",
    "falhou": " Não consegui concluir o login automático (senha recusada ou tela diferente). Termine o login no Chrome.",
}
_RE_BOTAO_GOOGLE = re.compile(
    r"(entrar|continuar|acessar|login|fazer login|sign in|log in|continue|sign up|cadastrar).{0,30}google|^\s*google\s*$",
    re.IGNORECASE,
)


_RE_BOTAO_ENTRAR = re.compile(
    r"^\s*(sign in|log in|login|entrar|acessar|fazer login|sign in to your account)\s*$",
    re.IGNORECASE,
)


def salvar_login_google_cofre(
    site_ou_dominio: str,
    conta_google: str,
    apelido: str = "",
    botao_google: bool = False,
) -> dict[str, Any]:
    """Cadastra um site com login automático sem guardar senha.

    - Com e-mail de conta Google: método "google" (clica em Entrar com Google e escolhe a conta).
    - Sem e-mail: método "chrome" (usa o Gerenciador de Senhas do Google já salvo no Chrome do JARVIS).
    """
    dominio = _normalizar_dominio(site_ou_dominio)
    conta = (conta_google or "").strip().lower()
    if not dominio:
        return {"ok": False, "mensagem": "Informe o site que deve entrar automaticamente."}
    if conta and "@" not in conta:
        return {"ok": False, "mensagem": "O e-mail da conta Google parece inválido."}
    indice = _carregar_indice_cofre()
    if not conta and not botao_google:
        indice[dominio] = {
            "dominio": dominio,
            "usuario": "(senha salva no Chrome)",
            "url": _normalizar_url(site_ou_dominio),
            "apelido": (apelido or dominio).strip(),
            "metodo": "chrome",
            "atualizado_em": datetime.now().strftime("%Y-%m-%d %H:%M"),
        }
        _salvar_indice_cofre(indice)
        return {
            "ok": True,
            "dominio": dominio,
            "mensagem": (
                f"Site '{indice[dominio]['apelido']}' ({dominio}) cadastrado para usar o Gerenciador de Senhas do Google. "
                "Quando o JARVIS abrir esse site, ele clica em Entrar, deixa o Chrome preencher login e senha e confirma."
            ),
        }
    indice[dominio] = {
        "dominio": dominio,
        "usuario": conta or "(conta Google do Chrome)",
        "url": _normalizar_url(site_ou_dominio),
        "apelido": (apelido or dominio).strip(),
        "metodo": "google",
        "conta_google": conta or "*",
        "atualizado_em": datetime.now().strftime("%Y-%m-%d %H:%M"),
    }
    _salvar_indice_cofre(indice)
    return {
        "ok": True,
        "dominio": dominio,
        "mensagem": (
            f"Site '{indice[dominio]['apelido']}' ({dominio}) cadastrado com login pelo Google ({conta or 'conta do Chrome'}). "
            "Quando o JARVIS abrir esse site, ele clica em Entrar com Google e escolhe essa conta sozinho."
        ),
    }


def _buscar_login_google_para_url(url: str) -> tuple[str, str, str] | None:
    """Retorna (dominio, conta_google, metodo) para sites cadastrados com método google ou chrome."""
    host = _normalizar_dominio(url)
    if not host:
        return None
    for dom_salvo, meta in _carregar_indice_cofre().items():
        metodo = meta.get("metodo") or "senha"  # cadastros antigos (usuário + senha no cofre do Windows)
        if metodo not in ("google", "chrome", "senha"):
            continue
        if host == dom_salvo or host.endswith("." + dom_salvo):
            if metodo == "senha":
                return dom_salvo, (meta.get("usuario") or "").strip(), "senha"
            conta = (meta.get("conta_google") or "").strip() if metodo == "google" else ""
            if metodo == "chrome" or conta:
                return dom_salvo, conta, metodo
    return None


_RE_BOTAO_COOKIES = re.compile(
    r"^\s*(accept all( cookies)?|allow all( cookies)?|accept|i agree|agree|got it|aceitar( todos)?( os)?( cookies)?|"
    r"permitir todos|concordo|entendi|ok)\s*$",
    re.IGNORECASE,
)


def _fechar_banner_cookies_sync(page: Any) -> bool:
    """Aceita banners de cookies (OneTrust etc.) que cobrem a página e bloqueiam cliques."""
    try:
        for sel in ("#onetrust-accept-btn-handler", "#accept-recommended-btn-handler",
                    "button#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll"):
            btn = page.locator(f"{sel}:visible").first
            if btn.count() > 0:
                btn.click(timeout=3000)
                time.sleep(0.8)
                return True
        btn = page.locator('button:visible, [role="button"]:visible').filter(has_text=_RE_BOTAO_COOKIES).first
        if btn.count() > 0:
            btn.click(timeout=3000)
            time.sleep(0.8)
            return True
    except Exception as e:
        logger.debug("Banner de cookies: %s", e)
    return False


def _clicar_robusto_sync(page: Any, alvo: Any) -> None:
    """Clica; se algo cobrir o botão (banner/overlay), tenta fechar cookies e por fim força o clique."""
    try:
        alvo.click(timeout=4000)
        return
    except Exception:
        pass
    _fechar_banner_cookies_sync(page)
    try:
        alvo.click(timeout=3000)
        return
    except Exception:
        pass
    alvo.click(timeout=3000, force=True)


def _clicar_entrar_sync(context: Any, page: Any, seletor: str) -> Any:
    """Clica em 'Sign in/Entrar' (se existir) e devolve a aba onde a tela de login apareceu."""
    _fechar_banner_cookies_sync(page)
    candidatos = page.locator(seletor).filter(has_text=_RE_BOTAO_ENTRAR)
    if candidatos.count() == 0:
        return None
    # Sites como a Enel têm vários "Login" (menu mobile escondido): usa o primeiro que está visível
    entrar = candidatos.first
    for i in range(min(candidatos.count(), 12)):
        try:
            if candidatos.nth(i).is_visible():
                entrar = candidatos.nth(i)
                break
        except Exception:
            continue
    antes = set(id(p) for p in context.pages)
    _clicar_robusto_sync(page, entrar)
    time.sleep(2.0)
    try:
        page.wait_for_load_state("domcontentloaded", timeout=8000)
    except Exception:
        pass
    for pg in list(context.pages):
        if id(pg) not in antes and (pg.url or "").startswith("http"):
            return pg
    return page


def _login_senhas_chrome_sync(context: Any, page: Any, seletor: str) -> bool:
    """Usa o Gerenciador de Senhas do Google (autofill do Chrome): abre o login, deixa preencher e confirma."""
    campo_senha = page.locator('input[type="password"]:visible').first
    if campo_senha.count() == 0:
        nova = _clicar_entrar_sync(context, page, seletor)
        if nova is None:
            return False  # sem tela de login: provavelmente já está logado
        page = nova
        for _ in range(6):
            campo_senha = page.locator('input[type="password"]:visible').first
            if campo_senha.count() > 0:
                break
            time.sleep(1.0)
        if campo_senha.count() == 0:
            return False

    def _preenchido() -> bool:
        try:
            return bool(page.evaluate(_JS_EXTRAIR_ESTADO_PAGINA).get("hasAutofilledPassword"))
        except Exception:
            return False

    ok = False
    for _ in range(4):  # o Chrome costuma preencher sozinho ao carregar
        if _preenchido():
            ok = True
            break
        time.sleep(0.8)
    if not ok:
        # Alguns sites só preenchem após interação: foca o campo de usuário/senha e escolhe a 1ª sugestão do Chrome
        for sel in ('input[type="email"]:visible', 'input[autocomplete="username"]:visible',
                    'input[name*="user" i]:visible', 'input[type="text"]:visible', 'input[type="password"]:visible'):
            try:
                alvo = page.locator(sel).first
                if alvo.count() == 0:
                    continue
                alvo.click(timeout=3000)
                page.keyboard.press("ArrowDown")
                page.keyboard.press("Enter")
                time.sleep(1.0)
                if _preenchido():
                    ok = True
                    break
            except Exception:
                continue
    if not ok:
        return False
    return _tentar_submit_autofill_google_sync(page)


# ---------------------------------------------------------------------------
# Motor de login por etapas (senha do cofre do Windows): CPF/e-mail numa tela, senha em outra
# Padrões já vistos: ver docs/TIPOS_DE_LOGIN.md
# ---------------------------------------------------------------------------

_RE_BOTAO_AVANCAR = re.compile(
    r"^\s*(acessar|continuar|continue|pr[oó]ximo|avan[cç]ar|next|entrar|login|sign in|prosseguir|confirmar|enviar)\s*$",
    re.IGNORECASE,
)
_RE_PAGINA_LOGIN = re.compile(r"login|entrar|acesso|acessar|sign.?in|auth|sso|signin", re.IGNORECASE)
_RE_SEGUNDO_FATOR = re.compile(
    r"c[oó]digo de verifica|verification code|duas etapas|two-factor|autentica[cç][aã]o em dois|"
    r"c[oó]digo enviado|enter the code|digite o c[oó]digo|token de seguran|"
    r"informe seu token|token de \d+ d[ií]gitos|c[oó]digo de \d+ d[ií]gitos|c[oó]digo do aplicativo",
    re.IGNORECASE,
)
_SELETORES_CAMPO_USUARIO_FORTES = (
    'input[autocomplete="username"]:visible',
    'input[type="email"]:visible',
    'input[type="tel"]:visible',
    'input[name*="cpf" i]:visible',
    'input[placeholder*="cpf" i]:visible',
    'input[name*="user" i]:visible',
    'input[name*="login" i]:visible',
    'input[name*="email" i]:visible',
    'input[placeholder*="e-mail" i]:visible',
    'input[placeholder*="email" i]:visible',
    'input[placeholder*="usuário" i]:visible',
    'input[inputmode="numeric"]:visible',
)


def _clicar_avancar_sync(page: Any, campo: Any = None) -> None:
    """Clica no botão de avançar/entrar da etapa atual; sem botão, aperta Enter no campo."""
    for seletor in ('button[type="submit"]:visible', 'input[type="submit"]:visible'):
        try:
            btn = page.locator(seletor).first
            if btn.count() > 0 and btn.is_enabled():
                _clicar_robusto_sync(page, btn)
                return
        except Exception:
            continue
    try:
        btn = page.locator('button:visible, [role="button"]:visible').filter(has_text=_RE_BOTAO_AVANCAR).first
        if btn.count() > 0:
            _clicar_robusto_sync(page, btn)
            return
    except Exception:
        pass
    if campo is not None:
        campo.press("Enter")


def _achar_campo_usuario_sync(page: Any) -> Any:
    for sel in _SELETORES_CAMPO_USUARIO_FORTES:
        try:
            loc = page.locator(sel).first
            if loc.count() > 0:
                return loc
        except Exception:
            continue
    # Campo de texto genérico só em página que parece de login (evita digitar o CPF em busca de site já logado)
    try:
        if _RE_PAGINA_LOGIN.search(f"{page.url} {page.title()}"):
            loc = page.locator('input[type="text"]:visible').first
            if loc.count() > 0:
                return loc
    except Exception:
        pass
    return None


def _campo_editavel_sync(campo: Any) -> bool:
    """False se o campo está desabilitado/somente leitura (ex.: Vivo trava o CPF após enviar a 1ª etapa)."""
    try:
        return bool(campo.is_enabled() and campo.is_editable())
    except Exception:
        return True


def _login_por_etapas_sync(context: Any, page: Any, usuario: str, senha: str) -> str:
    """Faz login em 1 ou 2 telas. Retorna: ok | sem_login | captcha | segundo_fator | falhou."""
    usuario_enviado = False
    senha_enviada = False
    for _ in range(7):
        _fechar_banner_cookies_sync(page)
        try:
            estado = page.evaluate(_JS_EXTRAIR_ESTADO_PAGINA)
        except Exception:
            time.sleep(1.0)
            continue
        if estado.get("hasCaptcha"):
            return "captcha"

        campo_senha = page.locator('input[type="password"]:visible').first
        if campo_senha.count() > 0:
            if senha_enviada:
                return "falhou"  # a tela de senha voltou: senha recusada, não insiste
            if not usuario_enviado:  # senha e usuário na mesma tela
                campo_user = _achar_campo_usuario_sync(page)
                if campo_user is not None:
                    if not _campo_editavel_sync(campo_user):
                        usuario_enviado = True  # campo travado/já preenchido: etapa do usuário já foi enviada
                        time.sleep(2.0)
                        continue
                    campo_user.click(timeout=4000)
                    campo_user.fill(usuario, timeout=5000)
                    usuario_enviado = True
            campo_senha.click(timeout=4000)
            campo_senha.fill(senha, timeout=5000)
            _clicar_avancar_sync(page, campo_senha)
            senha_enviada = True
            time.sleep(3.0)
            continue

        if senha_enviada:
            texto = (estado.get("text") or "")[:1500]
            return "segundo_fator" if _RE_SEGUNDO_FATOR.search(texto) else "ok"

        if not usuario_enviado:
            campo_user = _achar_campo_usuario_sync(page)
            if campo_user is not None:
                if not _campo_editavel_sync(campo_user):
                    usuario_enviado = True  # campo travado/já preenchido: a etapa do usuário já foi enviada
                    time.sleep(2.0)
                    continue
                campo_user.click(timeout=4000)
                campo_user.fill(usuario, timeout=5000)
                time.sleep(0.4)
                _clicar_avancar_sync(page, campo_user)
                usuario_enviado = True
                time.sleep(2.5)
                continue
            return "sem_login"  # nenhum campo de login: provavelmente já está logado
        time.sleep(1.5)  # aguardando a tela da senha carregar
    return "falhou"


def _senha_google_do_cofre(conta: str) -> str:
    """Senha da conta Google, só se o usuário a cadastrou no cofre para accounts.google.com (opcional)."""
    try:
        import keyring
        return keyring.get_password(f"{_COFRE_SERVICE_PREFIX}accounts.google.com", conta) or ""
    except Exception:
        return ""


def _resolver_tela_google_sync(pg: Any, conta: str) -> bool:
    """Em accounts.google.com: escolhe a conta já logada ou digita e-mail (e senha, se houver no cofre)."""
    try:
        pg.wait_for_load_state("domcontentloaded", timeout=8000)
    except Exception:
        pass
    for _ in range(4):
        if pg.is_closed() or "accounts.google.com" not in (pg.url or ""):
            return True  # fluxo terminou (popup fechou ou voltou ao site)
        try:
            if conta == "*":
                tile = pg.locator("[data-identifier], [data-email]").first
            else:
                tile = pg.locator(f'[data-identifier="{conta}" i], [data-email="{conta}" i]').first
            if tile.count() > 0:
                tile.click(timeout=4000)
                time.sleep(2.0)
                continue
            campo_email = pg.locator('input[type="email"]:visible').first
            if campo_email.count() > 0:
                campo_email.fill(conta, timeout=4000)
                campo_email.press("Enter")
                time.sleep(2.5)
                continue
            campo_senha = pg.locator('input[type="password"]:visible').first
            if campo_senha.count() > 0:
                senha = _senha_google_do_cofre(conta)
                if not senha:
                    return False  # precisa do usuário (senha/2FA); não insistimos
                campo_senha.fill(senha, timeout=4000)
                campo_senha.press("Enter")
                time.sleep(3.0)
                continue
            for rotulo in ("Continuar", "Continue", "Permitir", "Allow"):
                btn = pg.get_by_role("button", name=rotulo).first
                if btn.count() > 0:
                    btn.click(timeout=4000)
                    time.sleep(2.0)
                    break
            else:
                time.sleep(1.0)
        except Exception as e:
            logger.debug("Tela Google: %s", e)
            time.sleep(1.0)
    return pg.is_closed() or "accounts.google.com" not in (pg.url or "")


def _auto_login_google_se_cadastrado_sync(context: Any, page: Any) -> bool:
    """Se o site aberto está cadastrado com método google, clica em 'Entrar com Google' e escolhe a conta."""
    global _ULTIMO_MOTIVO_LOGIN
    _ULTIMO_MOTIVO_LOGIN = ""
    try:
        cad = _buscar_login_google_para_url(page.url or "")
        if not cad:
            return False
        dominio, conta, metodo = cad
        agora = time.monotonic()
        if agora - _GOOGLE_LOGIN_ULTIMA_TENTATIVA.get(dominio, -1e9) < _GOOGLE_LOGIN_COOLDOWN_S:
            return False
        _GOOGLE_LOGIN_ULTIMA_TENTATIVA[dominio] = agora
        try:
            page.wait_for_load_state("networkidle", timeout=6000)
        except Exception:
            pass

        seletor_clicavel = 'button, a, [role="button"], div[role="link"]'
        if metodo == "senha":
            cred = _buscar_credencial_para_url(page.url or "")
            if not cred:
                return False
            _, usr_cofre, pwd_cofre = cred
            resultado = _login_por_etapas_sync(context, page, usr_cofre, pwd_cofre)
            if resultado == "sem_login":
                # Página inicial (ex.: botão Sign in/Entrar): abre a tela de login e tenta de novo
                nova = _clicar_entrar_sync(context, page, seletor_clicavel)
                if nova is None:
                    return False
                resultado = _login_por_etapas_sync(context, nova, usr_cofre, pwd_cofre)
            logger.info("Login com senha do cofre em %s: %s", dominio, resultado)
            if resultado in ("captcha", "segundo_fator", "falhou"):
                _GOOGLE_LOGIN_MOTIVO_PARADA[dominio] = resultado
                _ULTIMO_MOTIVO_LOGIN = resultado
            return resultado == "ok"
        if metodo == "chrome":
            ok_chrome = _login_senhas_chrome_sync(context, page, seletor_clicavel)
            logger.info("Login pelo Gerenciador de Senhas do Google em %s: %s", dominio, ok_chrome)
            return ok_chrome
        botao = page.locator(seletor_clicavel).filter(has_text=_RE_BOTAO_GOOGLE).first
        if botao.count() == 0:
            # Página inicial do site (ex.: make.com): primeiro clica em "Sign in / Entrar" para chegar na tela de login
            nova = _clicar_entrar_sync(context, page, seletor_clicavel)
            if nova is None:
                return False  # sem Sign in nem Google: provavelmente já está logado
            page = nova
            botao = page.locator(seletor_clicavel).filter(has_text=_RE_BOTAO_GOOGLE).first
            for _ in range(5):  # a tela de login às vezes carrega o botão do Google com atraso
                if botao.count() > 0:
                    break
                time.sleep(1.0)
            if botao.count() == 0:
                return False
        paginas_antes = set(id(p) for p in context.pages)
        _clicar_robusto_sync(page, botao)
        time.sleep(2.5)

        # A tela do Google pode abrir em popup, nova aba ou na mesma aba
        for pg in list(context.pages):
            if "accounts.google.com" in (pg.url or "") and (id(pg) not in paginas_antes or pg is page):
                _resolver_tela_google_sync(pg, conta)
        try:
            page.bring_to_front()
        except Exception:
            pass
        logger.info("Login Google automático tentado em %s (%s)", dominio, conta)
        return True
    except Exception as e:
        logger.warning("Erro no login Google automático: %s", e)
        return False


# ---------------------------------------------------------------------------
# Gerenciamento do Chrome compartilhado (sync_playwright na thread única)
# ---------------------------------------------------------------------------

_JARVIS_CHROME_ORANGE_ARGB = -43776  # Usado apenas para limpar antigo tema laranja forçado


def _encontrar_chrome_exe() -> str | None:
    candidatos = [
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "Application" / "chrome.exe",
    ]
    for p in candidatos:
        if p.exists() and p.is_file():
            return str(p)
    return None


def _cdp_disponivel(timeout: float = 0.7) -> bool:
    try:
        with urllib.request.urlopen(f"{_CDP_URL}/json/version", timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def _preparar_perfil_chrome_unificado() -> None:
    """Mantém o perfil unificado com configurações pessoais normais (sem tema laranja forçado e sem apagar abas)."""
    try:
        local_app = os.environ.get("LOCALAPPDATA") or ""
        src_dir = (Path(local_app) / "Google" / "Chrome" / "User Data" / "Default") if local_app else None
        dst_dir = _JARVIS_CHROME_PROFILE_DIR / "Default"
        dst_dir.mkdir(parents=True, exist_ok=True)

        src = (src_dir / "Preferences") if src_dir else None
        dst = dst_dir / "Preferences"
        d_src = json.loads(src.read_text(encoding="utf-8", errors="ignore")) if (src and src.exists()) else {}
        d_dst = json.loads(dst.read_text(encoding="utf-8", errors="ignore")) if dst.exists() else {}

        # Libera sincronização de temas da Conta Google e remove tema laranja antigo se existir
        sync_cfg = d_dst.setdefault("sync", {})
        if isinstance(sync_cfg, dict):
            sync_cfg["themes"] = True
            selected_per_acct = sync_cfg.get("selected_types_per_account")
            if isinstance(selected_per_acct, dict):
                for _acct_key, _acct_types in selected_per_acct.items():
                    if isinstance(_acct_types, dict):
                        _acct_types["sync.themes"] = True

        ag = d_dst.get("autogenerated")
        ag_theme = ag.get("theme") if isinstance(ag, dict) else None
        if isinstance(ag_theme, dict) and ag_theme.get("color") == _JARVIS_CHROME_ORANGE_ARGB:
            d_dst.pop("autogenerated", None)
            ext_cfg = d_dst.get("extensions")
            if isinstance(ext_cfg, dict) and isinstance(ext_cfg.get("theme"), dict):
                if ext_cfg["theme"].get("id") == "autogenerated_theme_id":
                    ext_cfg.pop("theme", None)

        if "bookmark_bar" in d_src and "bookmark_bar" not in d_dst:
            d_dst["bookmark_bar"] = d_src["bookmark_bar"]
        if "intl" in d_src and "intl" not in d_dst:
            d_dst["intl"] = d_src["intl"]
        d_dst["credentials_enable_service"] = True
        prof = d_dst.setdefault("profile", {})
        prof["password_manager_enabled"] = True
        if prof.get("name") == "JARVIS":
            prof["name"] = "Pessoal"
        prof["exit_type"] = "Normal"
        prof["exited_cleanly"] = True

        dst.write_text(json.dumps(d_dst, ensure_ascii=False), encoding="utf-8")

        local_state_path = _JARVIS_CHROME_PROFILE_DIR / "Local State"
        if local_state_path.exists():
            try:
                ls_data = json.loads(local_state_path.read_text(encoding="utf-8", errors="ignore"))
                info_def = ls_data.get("profile", {}).get("info_cache", {}).get("Default")
                if isinstance(info_def, dict):
                    if info_def.get("name") == "JARVIS":
                        info_def["name"] = "Pessoal"
                    if info_def.get("profile_color_seed") == _JARVIS_CHROME_ORANGE_ARGB:
                        info_def.pop("profile_color_seed", None)
                        info_def.pop("profile_highlight_color", None)
                        info_def.pop("default_avatar_fill_color", None)
                    local_state_path.write_text(json.dumps(ls_data, ensure_ascii=False), encoding="utf-8")
            except Exception:
                pass

        if src_dir:
            src_bm = src_dir / "Bookmarks"
            dst_bm = dst_dir / "Bookmarks"
            if src_bm.exists() and not dst_bm.exists():
                shutil.copy2(src_bm, dst_bm)
    except Exception as e:
        logger.debug("Aviso ao preparar perfil unificado do Chrome: %s", e)


def _contexto_esta_vivo(ctx: Any) -> bool:
    """Verifica se a conexão com o Chrome compartilhado ainda está ativa."""
    if ctx is None:
        return False
    try:
        paginas = list(ctx.pages)
        if not paginas:
            return False
        # Testa uma avaliação mínima na última página para detectar browser morto
        paginas[-1].evaluate("1")
        return True
    except Exception:
        return False


def _obter_contexto_sync() -> tuple[Any, str]:
    """Conecta ao Chrome único do usuário via CDP (ou abre desacoplado com CDP se estiver fechado)."""
    global _PW_INSTANCE, _PW_CONTEXT, _PW_IS_CDP, _PW_MODE

    with _PW_STATE_LOCK:
        if _PW_CONTEXT is not None:
            if _contexto_esta_vivo(_PW_CONTEXT):
                return _PW_CONTEXT, _PW_MODE
            try:
                if not _PW_IS_CDP:
                    _PW_CONTEXT.close()
            except Exception:
                pass
            if _PW_INSTANCE is not None:
                try:
                    _PW_INSTANCE.stop()
                except Exception:
                    pass
                _PW_INSTANCE = None
            _PW_CONTEXT = None
            _PW_IS_CDP = False

        if _PW_INSTANCE is None:
            from playwright.sync_api import sync_playwright
            _PW_INSTANCE = sync_playwright().start()

        _JARVIS_CHROME_PROFILE_DIR.mkdir(parents=True, exist_ok=True)

        # 1) Tenta conectar direto via CDP se o Chrome único já estiver aberto
        if not _cdp_disponivel():
            _preparar_perfil_chrome_unificado()
            chrome_exe = _encontrar_chrome_exe()
            if chrome_exe:
                try:
                    creationflags = getattr(subprocess, "DETACHED_PROCESS", 0x00000008) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
                    subprocess.Popen(
                        [
                            chrome_exe,
                            f"--user-data-dir={_JARVIS_CHROME_PROFILE_DIR}",
                            f"--remote-debugging-port={_CDP_PORT}",
                            "--no-first-run",
                            "--no-default-browser-check",
                            "--start-maximized",
                        ],
                        creationflags=creationflags,
                        close_fds=True,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    for _ in range(32):
                        if _cdp_disponivel(timeout=0.4):
                            break
                        time.sleep(0.25)
                except Exception as exc:
                    logger.warning("Falha ao abrir Chrome único desacoplado: %s", exc)

        if _cdp_disponivel():
            browser = _PW_INSTANCE.chromium.connect_over_cdp(_CDP_URL)
            contexts = list(browser.contexts)
            _PW_CONTEXT = contexts[0] if contexts else browser.new_context(no_viewport=True)
            _PW_IS_CDP = True
            _PW_MODE = f"chrome_unico_cdp:{_CDP_URL}"
            return _PW_CONTEXT, _PW_MODE

        # 2) Fallback seguro: launch_persistent_context no mesmo perfil unificado
        _PW_IS_CDP = False
        _PW_CONTEXT = _PW_INSTANCE.chromium.launch_persistent_context(
            user_data_dir=str(_JARVIS_CHROME_PROFILE_DIR),
            channel="chrome",
            headless=False,
            no_viewport=True,
            color_scheme="dark",
            locale="pt-BR",
            ignore_default_args=[
                "--enable-automation",
                "--no-sandbox",
                "--disable-sync",
                "--disable-background-networking",
                "--password-store=basic",
                "--use-mock-keychain",
            ],
            args=[
                "--start-maximized",
                "--no-first-run",
                "--no-default-browser-check",
                "--hide-crash-restore-bubble",
            ],
        )
        try:
            _PW_CONTEXT.add_init_script(
                "Object.defineProperty(navigator, 'webdriver', { get: () => undefined });"
            )
        except Exception:
            pass
        try:
            time.sleep(0.25)
            _limpar_abas_vazias_extras(_PW_CONTEXT, manter_ao_menos_uma=True)
        except Exception:
            pass
        _PW_MODE = f"chrome_unico_persistente:{_JARVIS_CHROME_PROFILE_DIR}"
        return _PW_CONTEXT, _PW_MODE


def _fechar_contexto_sync() -> None:
    """Desconecta do CDP sem fechar o Chrome ou fecha o contexto iniciado pelo agente."""
    global _PW_INSTANCE, _PW_CONTEXT, _PW_IS_CDP
    with _PW_STATE_LOCK:
        if not _PW_IS_CDP and _PW_CONTEXT is not None:
            try:
                _PW_CONTEXT.close()
            except Exception:
                pass
        _PW_CONTEXT = None
        _PW_IS_CDP = False
        if _PW_INSTANCE is not None:
            try:
                _PW_INSTANCE.stop()
            except Exception:
                pass
            _PW_INSTANCE = None


def _verificar_conexao_sync() -> dict[str, Any]:
    try:
        context, origem = _obter_contexto_sync()
        paginas = []
        for p in context.pages:
            try:
                paginas.append({"url": p.url, "titulo": p.title()})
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


async def verificar_conexao_chrome_cdp() -> dict[str, Any]:
    """Verifica/inicia o Chrome compartilhado na thread isolada (100% seguro no LiveKit)."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_PW_EXECUTOR, _verificar_conexao_sync)


def _fechar_aba_chrome_jarvis_sync(termo: str = "") -> dict[str, Any]:
    """Fecha uma aba específica (ou a aba atual / extras) no Chrome compartilhado."""
    with _PW_STATE_LOCK:
        if _PW_CONTEXT is None:
            return {"ok": False, "aberto": False, "mensagem": "O Chrome do JARVIS não está aberto."}
        try:
            paginas = list(_PW_CONTEXT.pages)
        except Exception:
            return {"ok": False, "aberto": False, "mensagem": "O Chrome do JARVIS já foi fechado."}

        if not paginas:
            return {"ok": False, "aberto": True, "mensagem": "Nenhuma aba aberta no Chrome do JARVIS."}

        alvo = (termo or "").strip().lower()
        fechadas = 0

        if alvo in {"extras", "outras", "duplicadas", "limpar"} and len(paginas) > 1:
            for p in paginas[:-1]:
                try:
                    p.close()
                    fechadas += 1
                except Exception:
                    pass
            return {"ok": fechadas > 0, "aberto": True, "mensagem": f"Fechei {fechadas} aba(s) extra(s) no Chrome do JARVIS."}

        if alvo in {"", "atual", "ativa", "esta", "essa"}:
            try:
                paginas[-1].close()
                return {"ok": True, "aberto": True, "mensagem": "Fechei a aba atual no Chrome do JARVIS."}
            except Exception as e:
                return {"ok": False, "aberto": True, "mensagem": f"Não consegui fechar a aba atual ({e})."}

        for p in list(paginas):
            try:
                u = (p.url or "").lower()
                t = (p.title() or "").lower()
                if alvo in u or alvo in t:
                    p.close()
                    fechadas += 1
            except Exception:
                continue

        if fechadas > 0:
            return {"ok": True, "aberto": True, "mensagem": f"Fechei {fechadas} aba(s) de '{termo}' no Chrome do JARVIS."}
        return {"ok": False, "aberto": True, "mensagem": f"Não encontrei aba '{termo}' aberta no Chrome do JARVIS."}


async def fechar_aba_chrome_jarvis(termo: str = "") -> dict[str, Any]:
    """Fecha aba(s) do Chrome compartilhado do JARVIS."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_PW_EXECUTOR, _fechar_aba_chrome_jarvis_sync, termo)


async def fechar_navegador_chrome_jarvis() -> dict[str, Any]:
    """Desconecta o agente web sem fechar o Chrome compartilhado do usuário."""
    loop = asyncio.get_running_loop()
    await loop.run_in_executor(_PW_EXECUTOR, _fechar_contexto_sync)
    return {"ok": True, "mensagem": "Desconectei o agente web; o Chrome continua aberto."}


_URLS_VAZIAS = ("", "about:blank", "chrome://newtab/", "chrome://newtab", "chrome://new-tab-page/", "chrome://new-tab-page")

_TERMOS_NAVEGADOR_GENERICO = {
    "",
    "google",
    "google.com",
    "www.google.com",
    "https://www.google.com",
    "https://www.google.com/",
    "https://google.com",
    "chrome",
    "google chrome",
    "navegador",
    "navegador da internet",
    "internet",
    "seu navegador",
    "navegador do jarvis",
    "chrome do jarvis",
    "seu chrome",
    "navegador dedicado",
    "navegador laranja",
    "chrome laranja",
    "pagina inicial",
    "página inicial",
}

_MAPA_SITES_RAPIDOS_JARVIS = {
    "youtube": "https://www.youtube.com",
    "yt": "https://www.youtube.com",
    "youtube music": "https://music.youtube.com",
    "gmail": "https://mail.google.com/mail/u/0/#inbox",
    "email": "https://mail.google.com/mail/u/0/#inbox",
    "e-mail": "https://mail.google.com/mail/u/0/#inbox",
    "google drive": "https://drive.google.com",
    "drive": "https://drive.google.com",
    "github": "https://github.com",
    "whatsapp web": "https://web.whatsapp.com",
    "fast": "https://fast.com",
    "fast.com": "https://fast.com",
    "speedtest": "https://www.speedtest.net",
}


def _eh_aba_vazia(page: Any) -> bool:
    try:
        u = (page.url or "").strip().lower()
        return u in _URLS_VAZIAS
    except Exception:
        return False


def _limpar_abas_vazias_extras(context: Any, manter_ao_menos_uma: bool = True) -> None:
    """Remove abas vazias/duplicadas (about:blank / newtab) mantendo 1 aba se todas forem vazias."""
    try:
        paginas = list(context.pages)
    except Exception:
        return
    if len(paginas) <= 1:
        return
    vazias = [p for p in paginas if _eh_aba_vazia(p)]
    reais = [p for p in paginas if not _eh_aba_vazia(p)]
    if reais:
        # Se já existem páginas reais, fecha todas as about:blank sobrando
        for p in vazias:
            try:
                p.close()
            except Exception:
                pass
    elif vazias and manter_ao_menos_uma:
        # Se todas são about:blank, mantém rigorosamente apenas a primeira
        for p in vazias[1:]:
            try:
                p.close()
            except Exception:
                pass


def _eh_aba_google_raiz(page: Any) -> bool:
    try:
        parsed = urlparse((page.url or "").strip())
        host = (parsed.netloc or "").lower().removeprefix("www.")
        path = parsed.path or "/"
        return host == "google.com" and path in ("", "/") and not parsed.query
    except Exception:
        return False


def _resolver_url_abertura_jarvis(url: str = "") -> tuple[str, bool]:
    """Retorna (url_final, eh_site_especifico). Sem site especificado -> https://www.google.com."""
    bruto = (url or "").strip()
    low = bruto.lower().rstrip("/")
    if low in _TERMOS_NAVEGADOR_GENERICO or low in ("meu navegador", "meu chrome", "chrome pessoal", "chrome azul", "navegador pessoal"):
        return "https://www.google.com", False
    if low in _MAPA_SITES_RAPIDOS_JARVIS:
        return _MAPA_SITES_RAPIDOS_JARVIS[low], True
    if bruto.startswith(("http://", "https://", "file://")):
        return bruto, True
    if "." in bruto and " " not in bruto:
        return f"https://{bruto}", True
    return f"https://www.google.com/search?q={quote_plus(bruto)}", True


def _focar_janela_chrome_jarvis() -> bool:
    """Restaura e traz para primeiro plano a janela do Chrome com depuração CDP."""
    try:
        import ctypes
        from ctypes import wintypes
        import psutil

        jarvis_pids: set[int] = set()
        for proc in psutil.process_iter(["pid", "name", "cmdline"]):
            try:
                if (proc.info.get("name") or "").lower() != "chrome.exe":
                    continue
                cmd = " ".join(proc.info.get("cmdline") or []).lower()
                if f"--remote-debugging-port={_CDP_PORT}" in cmd:
                    jarvis_pids.add(int(proc.info["pid"]))
            except Exception:
                continue

        if not jarvis_pids:
            return False

        user32 = ctypes.windll.user32
        try:
            hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
            if hdesk:
                user32.SetThreadDesktop(hdesk)
        except Exception:
            pass

        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
        encontrados: list[int] = []

        def _cb(hwnd, _lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            if user32.GetWindowTextLengthW(hwnd) <= 0:
                return True
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if int(pid.value) in jarvis_pids:
                encontrados.append(hwnd)
            return True

        user32.EnumWindows(WNDENUMPROC(_cb), 0)
        if not encontrados:
            return False

        hwnd = encontrados[0]
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            user32.ShowWindow(hwnd, 3)  # SW_SHOWMAXIMIZED
        else:
            user32.ShowWindow(hwnd, 5)  # SW_SHOW
        user32.SwitchToThisWindow(hwnd, True)
        user32.keybd_event(0x12, 0, 0, 0)  # ALT down
        user32.SetForegroundWindow(hwnd)
        user32.BringWindowToTop(hwnd)
        user32.keybd_event(0x12, 0, 2, 0)  # ALT up
        return True
    except Exception:
        return False


def _abrir_navegador_chrome_jarvis_sync(url: str = "") -> dict[str, Any]:
    """Abre (ou traz para frente) o Chrome compartilhado com 1 aba no Google ou no site pedido."""
    global _LAST_JARVIS_OPEN_KEY, _LAST_JARVIS_OPEN_AT
    alvo_url, eh_site_especifico = _resolver_url_abertura_jarvis(url)
    chave_dedup = alvo_url.rstrip("/").lower().replace("://www.", "://")

    for tentativa in range(2):
        try:
            ja_estava_vivo = _contexto_esta_vivo(_PW_CONTEXT)
            context, _origem = _obter_contexto_sync()
            _limpar_abas_vazias_extras(context, manter_ao_menos_uma=True)
            paginas = list(context.pages)

            # Evita abrir abas duplicadas se o modelo chamar a tool duas vezes em menos de 3.5s
            agora = time.monotonic()
            if ja_estava_vivo and chave_dedup == _LAST_JARVIS_OPEN_KEY and (agora - _LAST_JARVIS_OPEN_AT) < 3.5:
                if paginas:
                    try:
                        paginas[-1].bring_to_front()
                    except Exception:
                        pass
                _focar_janela_chrome_jarvis()
                return {
                    "ok": True,
                    "total_abas": len(context.pages),
                    "url": paginas[-1].url if paginas else alvo_url,
                    "mensagem": f"Chrome do JARVIS já está aberto em foco ({len(context.pages)} aba(s)).",
                }

            alvo_page = None
            precisa_navegar = False

            if not ja_estava_vivo:
                # Janela recém-iniciada do Chrome do JARVIS: garante RIGOROSAMENTE 1 única aba no alvo pedido (ou Google)
                alvo_page = paginas[0] if paginas else context.new_page()
                for extra in paginas[1:]:
                    try:
                        extra.close()
                    except Exception:
                        pass
                precisa_navegar = True
            elif eh_site_especifico:
                # Reutiliza aba já aberta no mesmo site (navegando se caminho/query/fragment mudarem, ex.: vídeo diferente no YouTube ou pasta no Gmail)
                existente = _encontrar_aba_parecida(context, alvo_url)
                if existente is not None:
                    alvo_page = existente
                    try:
                        p_alvo = urlparse(alvo_url)
                        p_atual = urlparse(existente.url or "")
                        alvo_tem_detalhe = (p_alvo.path not in ("", "/")) or bool(p_alvo.query) or bool(p_alvo.fragment)
                        if alvo_tem_detalhe and (
                            (p_atual.path, p_atual.query, p_atual.fragment) != (p_alvo.path, p_alvo.query, p_alvo.fragment)
                        ):
                            precisa_navegar = True
                    except Exception:
                        pass
                else:
                    # Reutiliza aba vazia (about:blank) ou a única aba Google raiz vazia; senão cria apenas 1 nova aba
                    vazia = next((p for p in paginas if _eh_aba_vazia(p)), None)
                    if vazia is None and len(paginas) == 1 and _eh_aba_google_raiz(paginas[0]):
                        vazia = paginas[0]
                    alvo_page = vazia if vazia is not None else context.new_page()
                    precisa_navegar = True
            else:
                # Pedido genérico com navegador já aberto: foca na aba Google existente ou traz a ativa sem duplicar
                reais = [p for p in paginas if not _eh_aba_vazia(p)]
                if not reais:
                    alvo_page = paginas[0] if paginas else context.new_page()
                    for extra in paginas[1:]:
                        try:
                            extra.close()
                        except Exception:
                            pass
                    precisa_navegar = True
                else:
                    aba_google = next(
                        (
                            p for p in reais
                            if (urlparse(p.url or "").netloc or "").lower().removeprefix("www.") == "google.com"
                            and (urlparse(p.url or "").path or "/") in ("", "/")
                        ),
                        None,
                    )
                    alvo_page = aba_google or reais[-1]
                    precisa_navegar = False

            if alvo_page is None:
                alvo_page = context.new_page()
                precisa_navegar = True

            try:
                alvo_page.bring_to_front()
            except Exception:
                pass
            _focar_janela_chrome_jarvis()

            if precisa_navegar:
                try:
                    alvo_page.goto(alvo_url, wait_until="domcontentloaded", timeout=20000)
                except Exception as nav_err:
                    logger.debug("Aviso ao navegar no Chrome do JARVIS para %s: %s", alvo_url, nav_err)
                _focar_janela_chrome_jarvis()

            if precisa_navegar or eh_site_especifico:
                _auto_login_google_se_cadastrado_sync(context, alvo_page)

            _limpar_abas_vazias_extras(context, manter_ao_menos_uma=True)
            _LAST_JARVIS_OPEN_KEY = chave_dedup
            _LAST_JARVIS_OPEN_AT = time.monotonic()

            total = len(context.pages)
            url_atual = ""
            try:
                url_atual = alvo_page.url or alvo_url
            except Exception:
                url_atual = alvo_url
            aviso_login = _AVISO_PARADA_LOGIN.get(_ULTIMO_MOTIVO_LOGIN, "")
            return {
                "ok": True,
                "total_abas": total,
                "url": url_atual,
                "login_pendente": _ULTIMO_MOTIVO_LOGIN,
                "mensagem": f"Chrome do JARVIS aberto em {url_atual} ({total} aba(s)).{aviso_login}",
            }
        except Exception as e:
            if tentativa == 0:
                _fechar_contexto_sync()
                continue
            return {"ok": False, "mensagem": f"Não foi possível abrir o Chrome do JARVIS ({e})."}
    return {"ok": False, "mensagem": "Não foi possível abrir o Chrome do JARVIS."}


async def abrir_navegador_chrome_jarvis(url: str = "") -> dict[str, Any]:
    """Abre ou traz para frente o Chrome compartilhado, opcionalmente em uma URL específica."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_PW_EXECUTOR, _abrir_navegador_chrome_jarvis_sync, url)


def _tokens_dominio(texto: str) -> list[str]:
    limpo = re.sub(r"^https?://", "", (texto or "").lower())
    limpo = limpo.split("/")[0]
    brutos = re.split(r"[^a-z0-9]+", limpo)
    stop = {"www", "com", "br", "net", "org", "gov", "io", "app", "http", "https"}
    return [t for t in brutos if len(t) >= 3 and t not in stop]


def _encontrar_aba_parecida(context: Any, url_norm: str, objetivo: str = "") -> Any | None:
    """Encontra uma aba já aberta com host exato ou parecido (tolera erros de transcrição como mid/midi/mide)."""
    alvo_host = (urlparse(url_norm).netloc or "").lower().removeprefix("www.") if url_norm else ""
    tokens_alvo = _tokens_dominio(url_norm)

    # 1) Match exato de host
    if alvo_host:
        for p in context.pages:
            try:
                p_host = (urlparse(p.url).netloc or "").lower().removeprefix("www.")
                if p_host == alvo_host:
                    return p
            except Exception:
                continue

    # 2) Match aproximado (ex.: 'trader.mide.com.br' ou 'trader.grupo.mid.com.br' -> 'trader.grupomide.com.br')
    melhor_p = None
    melhor_score = 0
    for p in context.pages:
        try:
            p_url = (p.url or "").lower()
            if not p_url.startswith(("http://", "https://")):
                continue
            p_host = (urlparse(p_url).netloc or "").removeprefix("www.")
            score = 0
            for tk in tokens_alvo:
                if tk in p_host:
                    score += 2
                elif len(tk) >= 4 and tk[:3] in p_host:
                    score += 1
            if score > melhor_score:
                melhor_score = score
                melhor_p = p
        except Exception:
            continue

    if melhor_p is not None and melhor_score >= 2:
        return melhor_p
    return None


def _navegar_com_fallback_dns(page: Any, url_norm: str, objetivo: str) -> None:
    """Navega para a URL; se der erro de DNS por erro de transcrição de voz, busca no Google automaticamente."""
    from urllib.parse import quote_plus

    try:
        page.goto(url_norm, wait_until="domcontentloaded", timeout=18000)
        time.sleep(0.8)
    except Exception as e:
        erro_txt = str(e)
        if any(k in erro_txt for k in ("ERR_NAME_NOT_RESOLVED", "ERR_INVALID_URL", "ERR_ADDRESS_UNREACHABLE")):
            termos = " ".join(_tokens_dominio(url_norm)) or objetivo[:60]
            google_url = f"https://www.google.com/search?q={quote_plus(termos)}"
            logger.info("DNS falhou para '%s'; usando fallback Google: %s", url_norm, google_url)
            page.goto(google_url, wait_until="domcontentloaded", timeout=18000)
            time.sleep(0.9)
        else:
            raise


# ---------------------------------------------------------------------------
# Decisão Gemini + Helpers
# ---------------------------------------------------------------------------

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

    prompt = f"""Você é o Agente de Navegação Web do JARVIS controlando o Chrome compartilhado do usuário (Rafael).
Responda SEMPRE em JSON válido (sem texto fora do JSON).

OBJETIVO DO USUÁRIO:
{objetivo}

PASSO ATUAL: {passo_atual} de {max_passos}
SEGURANÇA: {regras_seguranca}

REGRAS OBRIGATÓRIAS:
1. Se a página pedir LOGIN/SENHA (`hasPasswordInput: true`), 2FA ou CAPTCHA (`hasCaptcha: true`), NÃO tente adivinhar senha nem burlar CAPTCHA. Use `action: "pause_for_user"` informando exatamente qual página está aberta para o usuário fazer login/verificação no Chrome.
2. Só relate dados que você REALMENTE viu na tela. Nunca invente números, status, datas ou contratos.
3. Assim que tiver coletado todas as informações necessárias para responder ao objetivo com precisão, use `action: "done"` com um resumo completo e organizado em português no campo `summary`.
4. Se estiver no último passo ({max_passos}), finalize com `action: "done"` resumindo tudo que conseguiu observar até agora.
5. Em tabelas ou listas de chamados, solicitações, pedidos ou contratos, quando o objetivo for CONSULTAR/VER detalhes, clique APENAS no link/botão de visualizar, abrir, detalhes ou no número do item — NUNCA clique em botões de cancelar, excluir, apagar ou remover!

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
    texto = " ".join(str(el.get(k) or "") for k in ("label", "href", "placeholder", "role"))
    return bool(_PADRAO_ACAO_SENSIVEL.search(texto))


def _tentar_login_automatico_cofre_sync(page: Any, usuario: str, senha: str) -> bool:
    """Preenche usuário e senha diretamente via Playwright (sem expor a senha ao LLM)."""
    try:
        campo_senha = page.locator('input[type="password"]:visible').first
        if campo_senha.count() == 0:
            return False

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
                if loc.count() > 0:
                    campo_usuario = loc
                    break
            except Exception:
                continue

        if campo_usuario is not None:
            campo_usuario.click(timeout=4000)
            campo_usuario.fill(usuario, timeout=5000)

        campo_senha.click(timeout=4000)
        campo_senha.fill(senha, timeout=5000)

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
                if btn.count() > 0:
                    btn.click(timeout=5000)
                    clicou = True
                    break
            except Exception:
                continue

        if not clicou:
            campo_senha.press("Enter")

        time.sleep(2.5)
        return True
    except Exception as e:
        logger.warning("Erro ao tentar login automático via cofre: %s", e)
        return False


def _tentar_submit_autofill_google_sync(page: Any) -> bool:
    """Quando o Gerenciador de Senhas do Google já pré-preencheu login/senha na página, clica em Entrar."""
    try:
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
                if btn.count() > 0:
                    btn.click(timeout=5000)
                    time.sleep(2.5)
                    return True
            except Exception:
                continue
        campo_senha = page.locator('input[type="password"]:visible').first
        if campo_senha.count() > 0:
            campo_senha.press("Enter")
            time.sleep(2.5)
            return True
    except Exception as e:
        logger.debug("Erro ao submeter autofill do Google Password Manager: %s", e)
    return False


def _executar_agente_web_sync(
    objetivo: str,
    url: str = "",
    max_passos: int = 7,
    permitir_acoes_sensiveis: bool = False,
    usar_visao: bool = False,
    timeout_total_segundos: float = 55.0,
) -> dict[str, Any]:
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
        context, _origem = _obter_contexto_sync()
        _limpar_abas_vazias_extras(context, manter_ao_menos_uma=True)
        url_norm = _normalizar_url(url)
        page = None

        if url_norm:
            page = _encontrar_aba_parecida(context, url_norm, objetivo_limpo)

            if page is None:
                # Reutiliza aba about:blank inicial se existir
                for p in context.pages:
                    if _eh_aba_vazia(p):
                        page = p
                        break
                if page is None:
                    page = context.new_page()
                page.bring_to_front()
                _focar_janela_chrome_jarvis()
                _navegar_com_fallback_dns(page, url_norm, objetivo_limpo)
                _limpar_abas_vazias_extras(context, manter_ao_menos_uma=True)
            else:
                try:
                    page.bring_to_front()
                except Exception:
                    pass
                _focar_janela_chrome_jarvis()
                # Só navega se o host for exatamente o mesmo e o caminho pedido for diferente
                p_host = (urlparse(page.url).netloc or "").lower().removeprefix("www.")
                alvo_host = (urlparse(url_norm).netloc or "").lower().removeprefix("www.")
                if p_host == alvo_host and urlparse(url_norm).path not in ("", "/") and urlparse(page.url).path != urlparse(url_norm).path:
                    _navegar_com_fallback_dns(page, url_norm, objetivo_limpo)
        else:
            paginas_validas = [
                p for p in context.pages
                if (p.url or "").startswith(("http://", "https://"))
            ]
            if not paginas_validas:
                return {
                    "ok": False,
                    "status": "erro",
                    "resumo": "Não há nenhum site aberto no Chrome do JARVIS e nenhuma URL foi informada.",
                }
            page = paginas_validas[-1]
            try:
                page.bring_to_front()
            except Exception:
                pass
            _focar_janela_chrome_jarvis()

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
                page.wait_for_load_state("domcontentloaded", timeout=8000)
            except Exception:
                pass

            try:
                estado = page.evaluate(_JS_EXTRAIR_ESTADO_PAGINA)
            except Exception:
                time.sleep(1.0)
                try:
                    estado = page.evaluate(_JS_EXTRAIR_ESTADO_PAGINA)
                except Exception as e2:
                    return {
                        "ok": False,
                        "status": "erro",
                        "resumo": f"Não consegui ler o conteúdo da página ({e2}).",
                        "url_final": page.url,
                        "passos_executados": passo - 1,
                        "historico": historico,
                    }

            if estado.get("hasCaptcha"):
                return {
                    "ok": True,
                    "status": "aguardando_usuario",
                    "motivo": "captcha",
                    "resumo": (
                        f"Parei porque apareceu uma verificação anti-robô (CAPTCHA) na página {estado.get('url')}. "
                        "Complete a verificação diretamente na janela do Chrome do JARVIS e me avise para continuar."
                    ),
                    "url_final": estado.get("url", page.url),
                    "passos_executados": passo - 1,
                    "historico": historico,
                }

            if _auto_login_google_se_cadastrado_sync(context, page):
                continue

            if estado.get("hasPasswordInput"):
                dom_atual = (urlparse(estado.get("url", page.url)).netloc or "").lower().removeprefix("www.")
                # 1) Se o Gerenciador de Senhas do Google já pré-preencheu a senha, tenta clicar em Entrar
                if dom_atual and dom_atual not in login_tentado_dominios:
                    autofilled = bool(estado.get("hasAutofilledPassword"))
                    if not autofilled:
                        time.sleep(0.6)
                        try:
                            estado_check = page.evaluate(_JS_EXTRAIR_ESTADO_PAGINA)
                            autofilled = bool(estado_check.get("hasAutofilledPassword"))
                        except Exception:
                            autofilled = False
                    if autofilled:
                        login_tentado_dominios.add(dom_atual)
                        ok_google = _tentar_submit_autofill_google_sync(page)
                        historico.append({
                            "passo": passo,
                            "acao": "auto_login_google_password_manager",
                            "dominio": dom_atual,
                            "ok": ok_google,
                        })
                        if ok_google:
                            continue

                # 2) Fallback opcional: Cofre do Windows (caso o usuário tenha cadastrado)
                cred = _buscar_credencial_para_url(estado.get("url", page.url))
                if cred and cred[0] not in login_tentado_dominios:
                    dom_cofre, usr_cofre, pwd_cofre = cred
                    login_tentado_dominios.add(dom_cofre)
                    ok_login = _tentar_login_automatico_cofre_sync(page, usr_cofre, pwd_cofre)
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
                            f"Abri a tela de login em {estado.get('url')}. "
                            "Faça login ali na janela do Chrome do JARVIS (usando seu Gerenciador de Senhas do Google) "
                            "que a sessão fica salva, e me avise para eu continuar!"
                        ),
                        "url_final": estado.get("url", page.url),
                        "passos_executados": passo - 1,
                        "historico": historico,
                    }

            screenshot_bytes: bytes | None = None
            if usar_visao or len((estado.get("text") or "").strip()) < 80:
                try:
                    screenshot_bytes = page.screenshot(type="jpeg", quality=65, full_page=False)
                except Exception:
                    screenshot_bytes = None

            decisao = _chamar_gemini_decisao_sync(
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
                            "pois parece uma ação sensível. Se quiser mesmo executar, confirme explicitamente."
                        ),
                        "url_final": estado.get("url", page.url),
                        "passos_executados": passo,
                        "historico": historico,
                    }

                locator = page.locator(f'[data-jarvis-idx="{idx}"]').first
                try:
                    locator.click(timeout=6000)
                    time.sleep(0.6)
                    historico.append({
                        "passo": passo,
                        "acao": "click",
                        "index": idx,
                        "label": (el_info or {}).get("label", ""),
                        "thought": pensamento,
                    })
                except Exception as e:
                    historico.append({"passo": passo, "acao": "click_erro", "index": idx, "erro": str(e)[:140]})

            elif acao == "fill":
                idx = decisao.get("index")
                texto_digitar = str(decisao.get("text") or "")
                press_enter = bool(decisao.get("press_enter", False))
                el_info = next((e for e in (estado.get("elements") or []) if e.get("idx") == idx), None)

                if el_info and str(el_info.get("type") or "").lower() == "password":
                    return {
                        "ok": True,
                        "status": "aguardando_usuario",
                        "motivo": "login",
                        "resumo": (
                            f"A página {estado.get('url')} pediu senha. "
                            "Faça login na janela do Chrome do JARVIS e me avise para continuar."
                        ),
                        "url_final": estado.get("url", page.url),
                        "passos_executados": passo,
                        "historico": historico,
                    }

                locator = page.locator(f'[data-jarvis-idx="{idx}"]').first
                try:
                    locator.click(timeout=5000)
                    locator.fill(texto_digitar, timeout=6000)
                    if press_enter:
                        locator.press("Enter")
                    time.sleep(0.7)
                    historico.append({
                        "passo": passo,
                        "acao": "fill",
                        "index": idx,
                        "text": texto_digitar[:60],
                        "press_enter": press_enter,
                        "thought": pensamento,
                    })
                except Exception as e:
                    historico.append({"passo": passo, "acao": "fill_erro", "index": idx, "erro": str(e)[:140]})

            elif acao == "goto":
                destino = _normalizar_url(str(decisao.get("url") or ""))
                if destino:
                    try:
                        page.goto(destino, wait_until="domcontentloaded", timeout=18000)
                        time.sleep(0.7)
                        historico.append({"passo": passo, "acao": "goto", "url": destino, "thought": pensamento})
                    except Exception as e:
                        historico.append({"passo": passo, "acao": "goto_erro", "url": destino, "erro": str(e)[:140]})

            elif acao == "scroll":
                direcao = str(decisao.get("direction") or "down").lower()
                page.mouse.wheel(0, 700 if direcao == "down" else -700)
                time.sleep(0.8)
                historico.append({"passo": passo, "acao": "scroll", "direction": direcao, "thought": pensamento})

            elif acao == "back":
                try:
                    page.go_back(wait_until="domcontentloaded", timeout=10000)
                    time.sleep(1.0)
                    historico.append({"passo": passo, "acao": "back", "thought": pensamento})
                except Exception as e:
                    historico.append({"passo": passo, "acao": "back_erro", "erro": str(e)[:140]})

            elif acao == "wait":
                segundos = max(0.5, min(float(decisao.get("seconds") or 2), 5.0))
                time.sleep(segundos)
                historico.append({"passo": passo, "acao": "wait", "seconds": segundos})

            else:
                historico.append({"passo": passo, "acao": "desconhecida", "raw": acao})

        return {
            "ok": True,
            "status": "concluido",
            "resumo": (
                f"Cheguei ao limite de {max_passos} passos na página {page.url}. "
                "Peça para eu continuar ou especifique a seção exata que deseja verificar."
            ),
            "url_final": page.url,
            "passos_executados": max_passos,
            "historico": historico,
        }

    except Exception as e:
        logger.exception("Erro no agente web")
        return {
            "ok": False,
            "status": "erro",
            "resumo": f"Falha ao navegar no Chrome do JARVIS ({e}).",
            "historico": historico,
        }


async def executar_agente_web(
    objetivo: str,
    url: str = "",
    max_passos: int = 7,
    permitir_acoes_sensiveis: bool = False,
    usar_visao: bool = False,
    timeout_total_segundos: float = 55.0,
) -> dict[str, Any]:
    """Entry point assíncrono 100% compatível com LiveKit (roda na thread dedicada _PW_EXECUTOR)."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        _PW_EXECUTOR,
        _executar_agente_web_sync,
        objetivo,
        url,
        max_passos,
        permitir_acoes_sensiveis,
        usar_visao,
        timeout_total_segundos,
    )
