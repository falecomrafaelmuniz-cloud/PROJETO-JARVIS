# -*- coding: utf-8 -*-
"""
Módulo nativo do JARVIS para cálculo dos 12 Preços Macro do Mini Dólar (WDO)
a partir de Quotes e Settlements do contrato Brazilian Real Futures (6L - ID 40) no CME Group,
incluindo geração de código NTSL para plotagem direta no Profit (Nelogica).
"""

from __future__ import annotations

import datetime as dt
import json
import re
import subprocess
import urllib.request
from typing import Any

CME_PRODUCT_ID = 40
URL_QUOTES = f"https://www.cmegroup.com/CmeWS/mvc/quotes/v2/{CME_PRODUCT_ID}"
URL_SETTLE_DATES = f"https://www.cmegroup.com/CmeWS/mvc/Settlements/Futures/TradeDate/{CME_PRODUCT_ID}"
URL_SETTLEMENTS = (
    f"https://www.cmegroup.com/CmeWS/mvc/Settlements/Futures/Settlements/{CME_PRODUCT_ID}/FUT"
    "?strategy=DEFAULT&tradeDate={trade_date}"
)

HTTP_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.cmegroup.com/markets/fx/emerging-market/brazilian-real/quotes",
}

MONTH_MAP_PT = {
    "JAN": "JAN",
    "FEB": "FEV",
    "MAR": "MAR",
    "APR": "ABR",
    "MAY": "MAI",
    "JUN": "JUN",
    "JUL": "JUL",
    "AUG": "AGO",
    "SEP": "SET",
    "OCT": "OUT",
    "NOV": "NOV",
    "DEC": "DEZ",
}


def _http_get_json(url: str, timeout: int = 14) -> Any:
    req = urllib.request.Request(url, headers=HTTP_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _normalize_key(label: str) -> str:
    parts = (label or "").strip().upper().split()
    if len(parts) >= 2:
        return f"{parts[0][:3]} {parts[1][-2:]}"
    return (label or "").strip().upper()


def _label_pt(key: str) -> str:
    parts = key.split()
    if len(parts) == 2:
        return f"{MONTH_MAP_PT.get(parts[0], parts[0])}/{parts[1]}"
    return key


def parse_cme_float(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip().upper()
    if not s or s in ("-", "N/A"):
        return None
    s = re.sub(r"[A-Z\s]", "", s).replace(",", ".")
    try:
        num = float(s)
        return num if num > 0 else None
    except ValueError:
        return None


def invert_cme_to_wdo(raw_val: Any, round_tick: bool = True) -> float | None:
    num = parse_cme_float(raw_val)
    if num is None or num <= 0:
        return None
    pts = (1.0 / num) * 1000.0
    return round(pts * 2.0) / 2.0 if round_tick else round(pts, 2)


def fetch_and_compute_cme_wdo(round_tick: bool = True) -> dict[str, Any]:
    quotes_data = _http_get_json(URL_QUOTES)
    quotes_list = quotes_data.get("quotes", [])
    dates_data = _http_get_json(URL_SETTLE_DATES)
    if not dates_data or not isinstance(dates_data, list):
        raise RuntimeError("Data de Settlements indisponível no CME Group.")

    settle_date = dates_data[0][0]
    settle_data = _http_get_json(URL_SETTLEMENTS.format(trade_date=settle_date))
    settle_by_key = {}
    for row in settle_data.get("settlements", []):
        m = str(row.get("month", ""))
        if m and "TOTAL" not in m.upper():
            settle_by_key[_normalize_key(m)] = row

    contracts = []
    for q in quotes_list:
        k = _normalize_key(str(q.get("expirationMonth", "")))
        if not k:
            continue
        st = settle_by_key.get(k, {})
        contracts.append(
            {
                "key": k,
                "label_pt": _label_pt(k),
                "code": q.get("quoteCode", ""),
                "quotes": {
                    "last": q.get("last", "-"),
                    "high": q.get("high", "-"),
                    "low": q.get("low", "-"),
                },
                "settlements": {
                    "last": st.get("last", "-"),
                    "high": st.get("high", "-"),
                    "low": st.get("low", "-"),
                },
            }
        )

    if len(contracts) < 2:
        raise RuntimeError("Menos de 2 vencimentos retornados para o 6L na CME.")

    c1, c2 = contracts[0], contracts[1]
    specs = [
        ("p1_AM", "1 AM", "AM", False, c1["quotes"]["last"]),
        ("p2_AM", "2 AM", "AM", False, c2["quotes"]["last"]),
        ("p1_AML", "1 AML", "AM", True, c1["settlements"]["last"]),
        ("p2_AML", "2 AML", "AM", True, c2["settlements"]["last"]),
        ("p1_MM_Min", "1 MinM", "MIN", False, c1["quotes"]["high"]),
        ("p2_MM_Min", "2 MinM", "MIN", False, c2["quotes"]["high"]),
        ("p1_MML_Min", "1 MinML", "MIN", True, c1["settlements"]["high"]),
        ("p2_MML_Min", "2 MinML", "MIN", True, c2["settlements"]["high"]),
        ("p1_MM_Max", "1 MaxM", "MAX", False, c1["quotes"]["low"]),
        ("p2_MM_Max", "2 MaxM", "MAX", False, c2["quotes"]["low"]),
        ("p1_MML_Max", "1 MaxML", "MAX", True, c1["settlements"]["low"]),
        ("p2_MML_Max", "2 MaxML", "MAX", True, c2["settlements"]["low"]),
    ]

    levels = []
    for var_name, label, grp, is_liq, raw_v in specs:
        levels.append(
            {
                "var": var_name,
                "label": label,
                "group": grp,
                "is_settlement": is_liq,
                "raw_cme": str(raw_v),
                "price": invert_cme_to_wdo(raw_v, round_tick=round_tick),
            }
        )

    now_str = dt.datetime.now().strftime("%d/%m/%Y %H:%M")
    lines = [
        "// ============================================================================",
        "// INDICADOR: PRECOS MACRO DOLAR CME (6L) - MINI DOLAR (WDO / DOL)",
        f"// Gerado pelo JARVIS em: {now_str} | Contratos: {c1['label_pt']} e {c2['label_pt']} | Settle: {settle_date}",
        "// ============================================================================",
        "input",
    ]
    for lv in levels:
        v_str = f"{lv['price']:.2f}" if lv["price"] else "0.00"
        lines.append(f"  {lv['var']}({v_str}); // {lv['label']}")
    lines.extend(
        [
            "  pCupomLimpo(0.00); // Cupom Limpo (Opcional)",
            "  ApenasDiaAtual(true);",
            "  TracejarLiquidacao(true);",
            "  MostrarNomes(true);",
            "  EspessuraLinha(2);",
            "  TamanhoFonte(9);",
            "",
            "var",
            "  corAM, corMin, corMax, corCupom : Integer;",
            "  estiloLiq : Integer;",
            "  devePlotar : Boolean;",
            "",
            "begin",
            "  corAM    := RGB(0, 255, 255);",
            "  corMin   := RGB(0, 255, 0);",
            "  corMax   := RGB(255, 0, 0);",
            "  corCupom := RGB(255, 153, 0);",
            "  if TracejarLiquidacao then estiloLiq := 1 else estiloLiq := 0;",
            "  if ApenasDiaAtual then devePlotar := (Date = CurrentDate) else devePlotar := true;",
            "  if devePlotar then",
            "  begin",
        ]
    )
    cmap = {"AM": "corAM", "MIN": "corMin", "MAX": "corMax"}
    for idx, lv in enumerate(levels, start=1):
        cvar = cmap[lv["group"]]
        st_expr = "estiloLiq" if lv["is_settlement"] else "0"
        v = lv["var"]
        lines.append(
            f"    if {v} > 0 then begin PlotN({idx}, {v}); SetPlotColor({idx}, {cvar}); "
            f"SetPlotWidth({idx}, EspessuraLinha); SetPlotStyle({idx}, {st_expr}); end;"
        )
    lines.append(
        "    if pCupomLimpo > 0 then begin PlotN(13, pCupomLimpo); SetPlotColor(13, corCupom); "
        "SetPlotWidth(13, EspessuraLinha); SetPlotStyle(13, 0); end;"
    )
    lines.extend(["  end;", "  if LastBarOnChart and MostrarNomes then", "  begin"])
    grouped_labels: dict[str, tuple[dict[str, Any], list[str]]] = {}
    for lv in levels:
        p = lv.get("price")
        if not p or p <= 0:
            continue
        k = f"{p:.2f}"
        if k in grouped_labels:
            grouped_labels[k][1].append(lv["label"])
        else:
            grouped_labels[k] = (lv, [lv["label"]])

    for first_lv, lbls in grouped_labels.values():
        cvar = cmap[first_lv["group"]]
        st_expr = "estiloLiq" if first_lv["is_settlement"] else "0"
        v = first_lv["var"]
        combined = " / ".join(lbls)
        lines.append(
            f'    if {v} > 0 then HorizontalLineCustom({v}, {cvar}, EspessuraLinha, {st_expr}, "{combined}", TamanhoFonte, tpTopRight, 0, 0);'
        )
    lines.extend(
        [
            '    if pCupomLimpo > 0 then HorizontalLineCustom(pCupomLimpo, corCupom, EspessuraLinha, 0, "Cupom Limpo", TamanhoFonte, tpTopRight, 0, 0);',
            "  end;",
            "end;",
        ]
    )

    ntsl_code = "\n".join(lines) + "\n"
    return {
        "c1": c1["label_pt"],
        "c2": c2["label_pt"],
        "settle_date": settle_date,
        "levels": levels,
        "ntsl": ntsl_code,
    }


def copy_text_to_windows_clipboard(text: str) -> bool:
    try:
        proc = subprocess.Popen(
            ["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd())"],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        proc.communicate(input=text.encode("utf-8"), timeout=5)
        return proc.returncode == 0
    except Exception:
        return False
