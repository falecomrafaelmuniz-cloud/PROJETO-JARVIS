"""Ferramentas de Trading (CME Mini Dólar WDO e ProfitPRO) extraídas de agent.py."""

from __future__ import annotations

import asyncio
import json

from livekit.agents import function_tool


class TraderProfitToolsMixin:
    """Mixin com os preços macro do Mini Dólar (CME) e o controle do ProfitPRO."""

    @function_tool(
        description=(
            "Coleta automaticamente na CME Group (Brazilian Real Futures - 6L, Quotes e Settlements) os 12 valores do Mini Dólar (WDO), "
            "calcula os 12 preços Macro (1/2 AM, 1/2 AML, 1/2 MM Mín, 1/2 MML Mín, 1/2 MM Máx, 1/2 MML Máx), "
            "abre o Painel Trader B3 na aba do Mini Dólar (WDO) e já copia o código do indicador NTSL pronto para colar no Profit (Ctrl+V). "
            "Use sempre que o usuário pedir: 'calcule os 12 preços do dólar', 'pegue os dados da CME pro mini dólar', "
            "'atualize os níveis macro do dólar', 'gere o indicador do dólar pro Profit'."
        )
    )
    async def calcular_precos_macro_dolar_cme(self, copiar_para_profit: bool = True) -> str:
        from jarvis_cme_dolar import copy_text_to_windows_clipboard, fetch_and_compute_cme_wdo

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(
                        {"type": "jarvis_hud_control", "panel": "trader", "action": "open", "tab": "wdo"},
                        ensure_ascii=False,
                    ).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
        except Exception:
            pass

        try:
            from jarvis_profit_control import send_ntsl_to_profit_editor

            res = await asyncio.to_thread(fetch_and_compute_cme_wdo, True)
            enviado_editor = False
            msg_editor = ""
            copiado = False
            if copiar_para_profit:
                enviado_editor, msg_editor = await asyncio.to_thread(send_ntsl_to_profit_editor, res["ntsl"])
                if not enviado_editor:
                    copiado = await asyncio.to_thread(copy_text_to_windows_clipboard, res["ntsl"])
            resumo = ", ".join(
                f"{lv['label']}: {lv['price']:.2f}" if lv["price"] else f"{lv['label']}: N/D"
                for lv in res["levels"]
            )
            if enviado_editor:
                msg_clip = f" {msg_editor}."
            elif copiado:
                msg_clip = " O código NTSL já foi copiado para a sua área de transferência (basta dar Ctrl+V no Editor de Estratégias do Profit)."
            else:
                msg_clip = f" ({msg_editor})" if msg_editor else ""
            return (
                f"12 Preços Macro do Mini Dólar calculados da CME ({res['c1']} e {res['c2']}, Settle {res['settle_date']}): "
                f"{resumo}.{msg_clip} Painel Trader B3 aberto na aba Mini Dólar."
            )
        except Exception as e:
            return f"Abri a aba Mini Dólar no Painel Trader B3, mas houve falha na coleta direta: {e}"

    @function_tool(
        description=(
            "Lista todas as janelas principais e subjanelas internas (MDI) abertas no ProfitPRO "
            "(gráficos, Editor de Estratégias TLanguageEditorForm, Relatório de Performance, etc.). "
            "Use quando o usuário perguntar o que está aberto no Profit ou antes de focar/alterar um gráfico específico."
        )
    )
    async def profit_listar_janelas(self) -> str:
        from jarvis_profit_control import list_profit_windows

        res = await asyncio.to_thread(list_profit_windows)
        if not res.get("ok"):
            return f"Não consegui listar as janelas do Profit: {res.get('error')}"
        wins = res.get("windows") or []
        if not wins:
            return "Nenhuma janela do ProfitPRO encontrada aberta no momento."
        if isinstance(wins, dict):
            wins = [wins]
        linhas = [f"- {w.get('title')} ({w.get('class')}, {w.get('size')})" for w in wins]
        return "Janelas abertas no ProfitPRO:\n" + "\n".join(linhas)

    @function_tool(
        description=(
            "Traz para frente e foca uma janela ou gráfico específico dentro do ProfitPRO "
            "(ex.: 'editor', 'WDOF27', 'WINZ26', 'Ibovespa', 'Relatorio')."
        )
    )
    async def profit_focar_janela(self, janela: str = "") -> str:
        from jarvis_profit_control import focus_profit_window

        ok, msg = await asyncio.to_thread(focus_profit_window, janela)
        return msg

    @function_tool(
        description=(
            "Troca o ativo ou tempo gráfico de um gráfico no ProfitPRO digitando direto na subjanela do gráfico "
            "(ex.: valor='WDOF27', 'WINZ26', '5', '15', '60', '1D'; grafico='WDO' ou 'Ibovespa' opcional)."
        )
    )
    async def profit_trocar_ativo_ou_tempo(self, valor: str, grafico: str = "") -> str:
        from jarvis_profit_control import change_profit_chart_symbol_or_timeframe

        ok, msg = await asyncio.to_thread(change_profit_chart_symbol_or_timeframe, valor, grafico)
        return msg

    @function_tool(
        description=(
            "Executa uma ação/atalho seguro em uma janela do ProfitPRO: "
            "'salvar' (Ctrl+S), 'compilar'/'executar' (F7), 'zoom_mais' (+), 'zoom_menos' (-), "
            "'ultimo_candle' (End), 'maximizar' ou 'restaurar'."
        )
    )
    async def profit_executar_atalho(self, acao: str, janela: str = "") -> str:
        from jarvis_profit_control import send_profit_shortcut

        ok, msg = await asyncio.to_thread(send_profit_shortcut, acao, janela)
        return msg
