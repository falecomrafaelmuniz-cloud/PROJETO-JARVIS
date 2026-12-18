"""Feed de cotações do Panorama Laatus (tempo real para globais: S&P, Nasdaq, DXY, dólar, T10Y, Brent).

Roda como processo próprio, iniciado pela rota /api/quant-data do frontend:
  - faz login com a credencial do Cofre de Sites (Windows Credential Manager; a senha nunca é impressa/logada);
  - mantém a página aberta (headless) e a cada ~2 s lê a tabela de cotações;
  - grava memoria_jarvis/laatus_quotes.json (fora do Git).
Encerra sozinho se ninguém pedir cotações por 10 min (arquivo laatus_quotes.want não tocado).
Para e avisa (campo "error") se aparecer CAPTCHA/2FA ou a senha for recusada; nunca tenta contornar.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "memoria_jarvis"
OUT_FILE = OUT_DIR / "laatus_quotes.json"
WANT_FILE = OUT_DIR / "laatus_quotes.want"

LOGIN_URL = "https://www.panoramalaatus.com.br/users/accounts/login/"
HOME_URL = "https://www.panoramalaatus.com.br/"
POLL_S = 2.0
IDLE_EXIT_S = 600
RELOAD_S = 1800

_JS_ROWS = """() => Array.from(document.querySelectorAll('tr'))
  .map(tr => Array.from(tr.querySelectorAll('td,th')).map(c => c.innerText.trim().replace(/\\s+/g, ' ')))
  .filter(r => r.length >= 3)"""

_RE_TIME = re.compile(r"^(\d{1,2}):(\d{2})(?::(\d{2}))?$")
_RE_PCT = re.compile(r"^[+-]?\d+(?:[.,]\d+)?%$")


def _num(txt: str) -> float | None:
    """Converte '7,173.20' (US) ou '5.896,50' (BR) em float."""
    t = txt.replace("%", "").replace("+", "").strip()
    if not t:
        return None
    if "," in t and "." in t:
        if t.rfind(",") > t.rfind("."):
            t = t.replace(".", "").replace(",", ".")
        else:
            t = t.replace(",", "")
    elif "," in t:
        t = t.replace(",", ".")
    try:
        return float(t)
    except ValueError:
        return None


def parse_rows(rows: list[list[str]], now: datetime) -> dict[str, dict]:
    """Extrai {nome: {last, pct, ageSec}} guardando, por nome, a linha mais fresca."""
    now_s = now.hour * 3600 + now.minute * 60 + now.second
    out: dict[str, dict] = {}
    for r in rows:
        if len(r) < 4:
            continue
        name = r[0]
        if not name or name == "Ativo" or len(name) > 24:
            continue
        pct_txt = next((c for c in r[1:] if _RE_PCT.match(c)), None)
        time_txt = next((c for c in r[1:] if _RE_TIME.match(c)), None)
        if pct_txt is None or time_txt is None:
            continue  # sem horário (ex.: "17/12") = dado de outro dia, ignorado
        m = _RE_TIME.match(time_txt)
        t_s = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3) or 0)
        if t_s == 0:
            continue  # 00:00:00 = sem cotação
        age = now_s - t_s
        if age < -300:  # horário "do futuro" = dia anterior
            age = 999999
        age = max(0, age)
        pct = _num(pct_txt)
        last = _num(r[1])
        if pct is None:
            continue
        prev = out.get(name)
        if prev is None or age < prev["ageSec"]:
            out[name] = {"last": last, "pct": round(pct, 2), "ageSec": age}
    return out


def _write(payload: dict) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    tmp = OUT_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, OUT_FILE)


def _alive_elsewhere() -> bool:
    try:
        d = json.loads(OUT_FILE.read_text(encoding="utf-8"))
        return d.get("pid") != os.getpid() and time.time() - float(d.get("updated", 0)) < 15 and not d.get("error")
    except Exception:
        return False


def _wanted() -> bool:
    try:
        return time.time() - WANT_FILE.stat().st_mtime < IDLE_EXIT_S
    except OSError:
        return False


def _login(page, usr: str, pwd: str) -> str:
    """Retorna '' se logou; senão o motivo (captcha | segundo_fator | falhou)."""
    page.goto(LOGIN_URL, wait_until="domcontentloaded")
    page.fill('input[name="username"]', usr)
    page.fill('input[name="password"]', pwd)
    page.keyboard.press("Enter")
    page.wait_for_timeout(6000)
    if "login" not in page.url.lower():
        return ""
    body = (page.inner_text("body") or "").lower()
    if "captcha" in body or "robô" in body or "robot" in body:
        return "captcha"
    if "código" in body or "token" in body or "verifica" in body:
        return "segundo_fator"
    return "falhou"


def main() -> int:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    if _alive_elsewhere():
        return 0
    from jarvis_web_agent import _buscar_credencial_para_url
    from playwright.sync_api import sync_playwright

    cred = _buscar_credencial_para_url(HOME_URL)
    if not cred:
        _write({"updated": time.time(), "pid": os.getpid(), "error": "sem_credencial", "quotes": {}})
        return 1
    _, usr, pwd = cred

    with sync_playwright() as p:
        # O site só transmite ao vivo para navegador com janela (headless recebe só o retrato inicial).
        # Janela real do Chrome, sem disfarce, posicionada fora da área visível.
        browser = p.chromium.launch(
            channel="chrome",
            headless=False,
            args=["--window-size=600,400", "--window-position=-32000,-32000"],
        )
        page = browser.new_context(no_viewport=True).new_page()
        motivo = _login(page, usr, pwd)
        pwd = ""  # não mantém a senha em memória além do login
        if motivo:
            _write({"updated": time.time(), "pid": os.getpid(), "error": motivo, "quotes": {}})
            browser.close()
            return 1
        started = time.time()
        while _wanted():
            try:
                if time.time() - started > RELOAD_S:
                    page.goto(HOME_URL, wait_until="domcontentloaded")
                    started = time.time()
                    page.wait_for_timeout(4000)
                if "login" in page.url.lower():
                    _write({"updated": time.time(), "pid": os.getpid(), "error": "sessao_expirada", "quotes": {}})
                    break
                quotes = parse_rows(page.evaluate(_JS_ROWS), datetime.now())
                _write({"updated": time.time(), "pid": os.getpid(), "error": "", "quotes": quotes})
            except Exception as exc:  # noqa: BLE001
                _write({"updated": time.time(), "pid": os.getpid(), "error": f"leitura:{type(exc).__name__}", "quotes": {}})
            time.sleep(POLL_S)
        browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
