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
import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

logger = logging.getLogger("jarvis_web_agent")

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


def descobrir_url_cdp_chrome() -> tuple[str | None, str]:
    """
    Descobre a URL CDP (ws:// ou http://) do Google Chrome com depuração remota ativa.

    Retorna (cdp_url, origem). Se não encontrar, retorna (None, motivo).
    """
    env_url = (os.environ.get("JARVIS_CHROME_CDP_URL") or "").strip()
    if env_url:
        return env_url, "env:JARVIS_CHROME_CDP_URL"

    # 1) Chrome 136+ com chrome://inspect/#remote-debugging grava DevToolsActivePort
    for arquivo in _candidatos_devtools_active_port():
        try:
            if arquivo.exists():
                linhas = [l.strip() for l in arquivo.read_text(encoding="utf-8", errors="ignore").splitlines() if l.strip()]
                if len(linhas) >= 2 and linhas[0].isdigit() and linhas[1].startswith("/"):
                    ws_url = f"ws://127.0.0.1:{linhas[0]}{linhas[1]}"
                    return ws_url, f"DevToolsActivePort:{arquivo}"
        except Exception as e:
            logger.debug("Falha lendo %s: %s", arquivo, e)

    # 2) Fallback: Chrome iniciado com --remote-debugging-port=9222
    for porta in (9222, 9223):
        try:
            resp = httpx.get(f"http://127.0.0.1:{porta}/json/version", timeout=1.5)
            if resp.status_code == 200:
                dados = resp.json()
                ws_url = dados.get("webSocketDebuggerUrl")
                if ws_url:
                    return ws_url, f"http://127.0.0.1:{porta}/json/version"
                return f"http://127.0.0.1:{porta}", f"http://127.0.0.1:{porta}"
        except Exception:
            continue

    return (
        None,
        "Google Chrome não está com a depuração remota ativa. Abra o Chrome, acesse "
        "chrome://inspect/#remote-debugging e ative a depuração remota.",
    )


async def verificar_conexao_chrome_cdp() -> dict[str, Any]:
    """Testa rapidamente se o Playwright consegue conectar ao Chrome do usuário via CDP."""
    cdp_url, origem = descobrir_url_cdp_chrome()
    if not cdp_url:
        return {"conectado": False, "erro": origem}

    try:
        from playwright.async_api import async_playwright
    except ImportError:
        return {
            "conectado": False,
            "erro": "Biblioteca 'playwright' não instalada no ambiente Python do JARVIS.",
        }

    pw = None
    browser = None
    try:
        pw = await async_playwright().start()
        browser = await pw.chromium.connect_over_cdp(cdp_url, timeout=8000)
        contexts = browser.contexts
        paginas = []
        for ctx in contexts:
            for p in ctx.pages:
                try:
                    paginas.append({"url": p.url, "titulo": await p.title()})
                except Exception:
                    paginas.append({"url": p.url, "titulo": ""})
        return {
            "conectado": True,
            "origem": origem,
            "cdp_url": cdp_url,
            "total_abas": len(paginas),
            "abas": paginas[:15],
        }
    except Exception as e:
        return {
            "conectado": False,
            "origem": origem,
            "erro": (
                f"Não foi possível conectar ao Chrome via CDP ({e}). "
                "Confirme que o Chrome está aberto com chrome://inspect/#remote-debugging ativado."
            ),
        }
    finally:
        if browser is not None:
            try:
                await browser.close()
            except Exception:
                pass
        if pw is not None:
            try:
                await pw.stop()
            except Exception:
                pass


def _normalizar_url(url: str) -> str:
    u = (url or "").strip()
    if not u:
        return ""
    if not re.match(r"^https?://", u, re.IGNORECASE):
        u = "https://" + u
    return u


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
    cdp_url, origem = descobrir_url_cdp_chrome()
    if not cdp_url:
        return {
            "ok": False,
            "status": "erro",
            "resumo": origem,
        }

    try:
        from playwright.async_api import async_playwright
    except ImportError:
        return {
            "ok": False,
            "status": "erro",
            "resumo": "O Playwright não está instalado no ambiente Python do JARVIS.",
        }

    inicio = time.monotonic()
    historico: list[dict[str, Any]] = []
    pw = None
    browser = None

    try:
        pw = await async_playwright().start()
        browser = await pw.chromium.connect_over_cdp(cdp_url, timeout=10000)

        if not browser.contexts:
            return {
                "ok": False,
                "status": "erro",
                "resumo": "Não encontrei nenhuma janela aberta no Chrome conectado via CDP.",
            }

        context = browser.contexts[0]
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
                "Confirme que o Chrome está aberto com chrome://inspect/#remote-debugging ativado."
            ),
            "historico": historico,
        }
    finally:
        if browser is not None:
            try:
                await browser.close()
            except Exception:
                pass
        if pw is not None:
            try:
                await pw.stop()
            except Exception:
                pass
