"""Ferramentas de painéis do HUD, layout, zoom e navegação de abas extraídas de agent.py."""

import asyncio
import json
import logging

from livekit.agents import function_tool

from jarvis_browser import jarvis_chrome

logger_memoria = logging.getLogger("jarvis.memoria")


_MAPA_PAINEIS = {
    # Curso de Idiomas vem antes de "aula" para "aula de inglês" não cair no painel Aprender
    "aula de ingles": ("cursos", "Curso de Idiomas"),
    "aula de inglês": ("cursos", "Curso de Idiomas"),
    "curso de": ("cursos", "Curso de Idiomas"),
    "cursos": ("cursos", "Curso de Idiomas"),
    "curso": ("cursos", "Curso de Idiomas"),
    "ingles": ("cursos", "Curso de Idiomas"),
    "inglês": ("cursos", "Curso de Idiomas"),
    "idiomas": ("cursos", "Curso de Idiomas"),
    "aprender": ("learning", "Painel Aprender"),
    "aprendizado": ("learning", "Painel Aprender"),
    "aprendizagem": ("learning", "Painel Aprender"),
    "aula": ("learning", "Painel Aprender"),
    "learning": ("learning", "Painel Aprender"),
    "anotacoes": ("notes", "Painel de Anotações"),
    "anotações": ("notes", "Painel de Anotações"),
    "anotação": ("notes", "Painel de Anotações"),
    "anotacoes rapidas": ("notes", "Painel de Anotações"),
    "anotação rápida": ("notes", "Painel de Anotações"),
    "whatsapp": ("whatsapp", "WhatsApp Command Center"),
    "whats": ("whatsapp", "WhatsApp Command Center"),
    "zap": ("whatsapp", "WhatsApp Command Center"),
    "clinica": ("clinica", "Clínica Odonto"),
    "clínica": ("clinica", "Clínica Odonto"),
    "clinic": ("clinica", "Clínica Odonto"),
    "odonto": ("clinica", "Clínica Odonto"),
    "cofre de logins": ("cofre", "Cofre de Logins"),
    "cofre": ("cofre", "Cofre de Logins"),
    "logins": ("cofre", "Cofre de Logins"),
    "login": ("cofre", "Cofre de Logins"),
    "senhas": ("cofre", "Cofre de Logins"),
    "especialistas": ("specialists", "Painel de Especialistas"),
    "especialista": ("specialists", "Painel de Especialistas"),
    "agentes": ("specialists", "Painel de Especialistas"),
    "equipe": ("specialists", "Painel de Especialistas"),
    "specialists": ("specialists", "Painel de Especialistas"),
    "powerhub": ("powerhub", "Power Hub"),
    "power hub": ("powerhub", "Power Hub"),
    "rotinas": ("powerhub", "Power Hub"),
    "videos": ("videos", "Estúdio de Vídeos"),
    "vídeos": ("videos", "Estúdio de Vídeos"),
    "estudio": ("videos", "Estúdio de Vídeos"),
    "estúdio": ("videos", "Estúdio de Vídeos"),
    "antigravity": ("antigravity", "Antigravity Code"),
    "central de arquivos": ("files", "Central de Arquivos"),
    "arquivos": ("files", "Central de Arquivos"),
    "arquivo": ("files", "Central de Arquivos"),
    "central": ("files", "Central de Arquivos"),
    "files": ("files", "Central de Arquivos"),
    "notebooks": ("files", "Central de Arquivos"),
    "notebook": ("files", "Central de Arquivos"),
    "cadernos": ("files", "Central de Arquivos"),
    "caderno": ("files", "Central de Arquivos"),
    "lembretes": ("reminders", "Painel de Lembretes"),
    "lembrete": ("reminders", "Painel de Lembretes"),
    "reminders": ("reminders", "Painel de Lembretes"),
    "automacoes": ("automations", "Painel de Automações"),
    "automações": ("automations", "Painel de Automações"),
    "automacao": ("automations", "Painel de Automações"),
    "automação": ("automations", "Painel de Automações"),
    "automations": ("automations", "Painel de Automações"),
    "emails": ("email", "Compositor de E-mails"),
    "email": ("email", "Compositor de E-mails"),
    "e-mails": ("email", "Compositor de E-mails"),
    "e-mail": ("email", "Compositor de E-mails"),
    "sistema": ("system", "Painel do Sistema"),
    "system": ("system", "Painel do Sistema"),
    "dashboard": ("system", "Painel do Sistema"),
    "atividades": ("activity", "Painel de Atividades"),
    "atividade": ("activity", "Painel de Atividades"),
    "activity": ("activity", "Painel de Atividades"),
    "tarefas": ("activity", "Painel de Atividades"),
    "trader": ("trader", "Painel Trader B3"),
    "quant": ("trader", "Painel Trader B3"),
    "b3": ("trader", "Painel Trader B3"),
    "dolar": ("trader", "Painel Trader B3 · Mini Dólar"),
    "dólar": ("trader", "Painel Trader B3 · Mini Dólar"),
    "wdo": ("trader", "Painel Trader B3 · Mini Dólar"),
    "cme": ("trader", "Painel Trader B3 · Mini Dólar"),
    "acoes": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "ações": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "painel de acoes": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "painel de ações": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "painel das acoes": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "painel das ações": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "acoes ibov": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "ações ibov": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "acoes b3": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "ações b3": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "ibov": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "ibovespa": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "setores": ("acoes", "Painel das Ações IBOV (Setores 15m)"),
    "briefing": ("briefing", "Briefing do Dia • Abertura B3"),
    "briefing do dia": ("briefing", "Briefing do Dia • Abertura B3"),
    "breathing": ("briefing", "Briefing do Dia • Abertura B3"),
    "breathing do dia": ("briefing", "Briefing do Dia • Abertura B3"),
    "brifing": ("briefing", "Briefing do Dia • Abertura B3"),
    "breefing": ("briefing", "Briefing do Dia • Abertura B3"),
    "brife": ("briefing", "Briefing do Dia • Abertura B3"),
    "resumo do dia": ("briefing", "Briefing do Dia • Abertura B3"),
    "resumo do mercado": ("briefing", "Briefing do Dia • Abertura B3"),
    "pre abertura": ("briefing", "Briefing do Dia • Abertura B3"),
    "pré-abertura": ("briefing", "Briefing do Dia • Abertura B3"),
    "abertura 9h": ("briefing", "Briefing do Dia • Abertura B3"),
    "abertura": ("briefing", "Briefing do Dia • Abertura B3"),
    "direcao do mercado": ("briefing", "Briefing do Dia • Abertura B3"),
    "direção do mercado": ("briefing", "Briefing do Dia • Abertura B3"),
    "relogio": ("clock", "Relógio HUD"),
    "relógio": ("clock", "Relógio HUD"),
    "clock": ("clock", "Relógio HUD"),
    "neural": ("neural", "Rede Neural"),
    "barra de atalhos": ("favorites", "Painel Atalhos"),
    "meus atalhos": ("favorites", "Painel Atalhos"),
    "atalhos": ("favorites", "Painel Atalhos"),
    "atalho": ("favorites", "Painel Atalhos"),
    "barra de favoritos": ("favorites", "Painel Atalhos"),
    "sites favoritos": ("favorites", "Painel Atalhos"),
    "favoritos": ("favorites", "Painel Atalhos"),
    "favorito": ("favorites", "Painel Atalhos"),
    "bookmarks": ("favorites", "Painel Atalhos"),
    "favorites": ("favorites", "Painel Atalhos"),
    "chat": ("chat", "Painel de Chat"),
    "conversa": ("chat", "Painel de Chat"),
    "mensagens": ("chat", "Painel de Chat"),
    "historico": ("chat", "Painel de Chat"),
    "histórico": ("chat", "Painel de Chat"),
    "menu lateral": ("sidebar", "Menu Lateral"),
    "sidebar": ("sidebar", "Menu Lateral"),
    "menu": ("sidebar", "Menu Lateral"),
    "navegacao": ("sidebar", "Menu Lateral"),
    "navegação": ("sidebar", "Menu Lateral"),
    "memorias": ("memories", "Painel de Memórias"),
    "memórias": ("memories", "Painel de Memórias"),
    "memoria": ("memories", "Painel de Memórias"),
    "memória": ("memories", "Painel de Memórias"),
    "memories": ("memories", "Painel de Memórias"),
    "data_sources": ("data_sources", "Fontes e Integrações"),
    "integracoes": ("data_sources", "Fontes e Integrações"),
    "integrações": ("data_sources", "Fontes e Integrações"),
    "conexoes": ("data_sources", "Fontes e Integrações"),
    "conexões": ("data_sources", "Fontes e Integrações"),
    "fontes": ("data_sources", "Fontes e Integrações"),
    "configuracoes de voz": ("voice_settings", "Configurações de Voz"),
    "configurações de voz": ("voice_settings", "Configurações de Voz"),
    "config_voz": ("voice_settings", "Configurações de Voz"),
    "voice_settings": ("voice_settings", "Configurações de Voz"),
    "configuracoes": ("voice_settings", "Configurações de Voz"),
    "configurações": ("voice_settings", "Configurações de Voz"),
    "ajustes": ("voice_settings", "Configurações de Voz"),
    "voz": ("voice_settings", "Configurações de Voz"),
    "organizar": ("organize", "Organização do HUD"),
    "layout": ("organize", "Organização do HUD"),
    "arrumar": ("organize", "Organização do HUD"),
    "resetar": ("reset", "Reset do Layout"),
    "reset": ("reset", "Reset do Layout"),
    "padrao": ("reset", "Reset do Layout"),
    "padrão": ("reset", "Reset do Layout"),
    "todos": ("all", "Todos os painéis"),
    "tudo": ("all", "Todos os painéis"),
}


# Verbos de estado de painel (ordem importa: "desmaximizar" antes de "maximizar")
_VERBOS_ESTADO_PAINEL = (
    ("desmaximiz", "unmaximize"),
    ("restaur", "restore"),
    ("maximiz", "maximize"),
    ("tela cheia", "maximize"),
    ("fullscreen", "maximize"),
    ("minimiz", "minimize"),
)
_PALAVRAS_ESTADO = ("estado", "status", "situacao", "situação", "listar", "quais")
_SEM_CONTROLE_ESTADO = {"sidebar", "chat", "organize", "reset"}
_NOMES_PAINEIS = {}
for _pid, _nome in _MAPA_PAINEIS.values():
    _NOMES_PAINEIS.setdefault(_pid, _nome)


def _detectar_verbo_estado(*textos: str) -> str | None:
    for texto in textos:
        for radical, verbo in _VERBOS_ESTADO_PAINEL:
            if radical in texto:
                return verbo
    return None


def _resolver_painel(texto: str):
    """Resolve o texto para (id_painel, nome) pelo mapa: igualdade exata primeiro, depois substring."""
    if not texto:
        return None
    for chave, valor in _MAPA_PAINEIS.items():
        if chave == texto:
            return valor
    for chave, valor in _MAPA_PAINEIS.items():
        if chave in texto:
            return valor
    return None


class HudNavegacaoToolsMixin:
    """Mixin: painéis do HUD, layout, zoom e navegação de abas da classe Assistant."""

    def _resumo_estado_paineis(self) -> str:
        estado = getattr(self, "_hud_panel_state", None) or {}
        if not estado:
            return "Ainda não recebi o estado dos painéis do HUD (a tela pode não estar conectada)."

        def nomes(chave: str) -> str:
            ids = estado.get(chave) or []
            return ", ".join(_NOMES_PAINEIS.get(i, i) for i in ids) or "nenhum"

        return (
            f"Abertos: {nomes('open')}. Minimizados: {nomes('minimized')}. "
            f"Maximizados: {nomes('maximized')}."
        )

    async def _comando_estado_painel(self, pid: str, nome: str, verbo: str) -> str:
        """Minimiza/maximiza/restaura um painel (ou todos) no HUD e confirma pelo estado reportado de volta."""
        if pid in _SEM_CONTROLE_ESTADO:
            return f"{nome} não tem minimizar/maximizar. Use abrir ou fechar."
        todos = pid == "all"
        if todos and verbo in ("maximize", "unmaximize"):
            return "Maximizar vários painéis ao mesmo tempo não funciona. Diga qual painel maximizar."

        estado = getattr(self, "_hud_panel_state", None) or {}
        conhecidos = set(estado.get("known") or [])
        abertos = set(estado.get("open") or [])
        if estado and not todos and verbo != "maximize" and pid in conhecidos and pid not in abertos:
            return f"{nome} não está aberto na tela. Nada foi alterado."

        payload = {"type": "jarvis_hud_control", "panel": pid, "action": verbo}
        try:
            if not (self.board_room and self.board_room.local_participant):
                return "Não consegui falar com a tela do JARVIS (sem conexão)."
            await self.board_room.local_participant.publish_data(
                json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                reliable=True,
                topic="jarvis.hud",
            )
        except Exception as e:
            logger_memoria.error("evento=estado_painel_hud status=erro motivo=%s", e)
            return f"Não consegui enviar o comando ao painel ({e})."

        verbo_pt = {
            "minimize": "minimizado",
            "maximize": "maximizado",
            "restore": "restaurado",
            "unmaximize": "restaurado ao tamanho normal",
        }[verbo]
        alvo = "Todos os painéis abertos" if todos else nome

        # Aguarda o HUD reportar o novo estado para confirmar de verdade
        await asyncio.sleep(0.7)
        novo = getattr(self, "_hud_panel_state", None) or {}
        if not novo:
            return f"Comando enviado ({alvo}: {verbo_pt}), mas o HUD não reportou estado para confirmar."
        dom_id = {"voice_settings": "voice", "data_sources": "data-sources"}.get(pid, pid)
        minimizados = set(novo.get("minimized") or [])
        maximizados = set(novo.get("maximized") or [])
        abertos_novo = set(novo.get("open") or [])
        if todos:
            if verbo == "minimize":
                ok = bool(abertos_novo) and abertos_novo.issubset(minimizados | {"clock"})
            else:
                ok = not minimizados and not maximizados
        elif verbo == "minimize":
            ok = dom_id in minimizados
        elif verbo == "maximize":
            ok = dom_id in maximizados
        elif verbo == "unmaximize":
            ok = dom_id not in maximizados
        else:
            ok = dom_id not in minimizados and dom_id not in maximizados
        if ok:
            return f"{alvo} {verbo_pt} com sucesso."
        return f"Enviei o comando ({alvo}: {verbo_pt}), mas o HUD não confirmou a mudança. Estado atual: {self._resumo_estado_paineis()}"

    @function_tool(
        description=(
            "Abre, fecha ou alterna QUALQUER painel visual, superfície interna ou controle do HUD do JARVIS na tela. "
            "Use OBRIGATORIAMENTE sempre que o usuário pedir para abrir/fechar/alternar qualquer parte do sistema do JARVIS: "
            "'aprender' (painel de aulas contínuas narradas com imagens e mapa visual), "
            "'whatsapp', 'clinica', 'especialistas' (Painel de Especialistas, Aprendizado e Sites), 'cofre' (Cofre de Logins: sites, logins e senhas),'powerhub', 'videos', "
            "'cursos' (Curso de Idiomas: aulas de inglês com historinha e desenhos), "
            "'antigravity', 'arquivos' (Central de Arquivos / Notebooks), 'lembretes', 'automacoes', 'email', 'sistema', "
            "'anotações' (captura rápida de ideias por voz), "
            "'atividades', 'trader' (ou 'wdo'/'dolar'), 'acoes' (Painel das Ações IBOV 15m por setor), 'briefing' (Briefing do Dia / Abertura B3 WIN-WDO), 'atalhos' (favoritos), 'relogio', 'neural', 'chat' (conversa/histórico), "
            "'menu' (sidebar lateral), 'memorias', 'fontes' (integrações), 'voz' (configurações de voz), 'organizar', 'resetar', "
            "'orb' (Modo Orb flutuante), 'expandir' (Modo Completo) ou 'todos'. "
            "Também MINIMIZA, MAXIMIZA ou RESTAURA um painel específico (ou 'todos') dentro do HUD, e informa o estado atual. "
            "Para a janela inteira do JARVIS (Electron), use `controlar_janela_jarvis`. "
            "`acao`: 'abrir' (padrão), 'fechar', 'alternar', 'minimizar', 'maximizar', 'restaurar' (tamanho normal e desminimiza) "
            "ou 'estado' (lista painéis abertos/minimizados/maximizados; `painel` pode ficar 'todos')."
        )
    )
    async def controlar_painel_hud(self, painel: str, acao: str = "abrir") -> str:
        p_raw = (painel or "").lower().strip()
        a_raw = (acao or "abrir").lower().strip()

        # Consulta do estado atual dos painéis
        if any(w in a_raw for w in _PALAVRAS_ESTADO) or any(w in p_raw for w in ("estado dos pain", "status dos pain")):
            return self._resumo_estado_paineis()

        # Minimizar / maximizar / restaurar um PAINEL (não a janela do Electron)
        verbo_estado = _detectar_verbo_estado(a_raw, p_raw)
        if verbo_estado:
            resolvido = _resolver_painel(p_raw) or _resolver_painel(a_raw)
            if resolvido:
                return await self._comando_estado_painel(resolvido[0], resolvido[1], verbo_estado)
            # Sem painel citado: é a janela do JARVIS
            return await self.controlar_janela_jarvis(acao=a_raw if _detectar_verbo_estado(a_raw) else p_raw)

        # Redireciona comandos de janela para o controle nativo Electron de latência zero
        if any(
            w in p_raw
            for w in ("maximizar", "tela cheia", "fullscreen", "minimizar", "restaurar", "desmaximizar", "focar", "janela", "monitor")
        ):
            return await self.controlar_janela_jarvis(acao=p_raw)

        # Suporte a Modo Orb (apenas o Orb flutuante 5x5cm translúcido)
        if any(w in p_raw for w in ["orb", "modo orb", "compacto", "dock", "mini", "flutuante", "recolher"]):
            acao_compact = True if not any(w in a_raw for w in ["fechar", "desativar", "expandir", "normal", "completo"]) else False
            if "alternar" in a_raw or "toggle" in a_raw:
                acao_compact = None
            await self._publicar_hud(
                {
                    "type": "jarvis_hud_orb_mode",
                    "orbMode": acao_compact,
                    "compact": acao_compact,
                }
            )
            status_txt = "ativado" if acao_compact else "desativado" if acao_compact is False else "alternado"
            return f"Modo Orb {status_txt}, chefe."

        if any(w in p_raw for w in ["expandir", "completo", "normal"]) and not any(w in p_raw for w in ["arquivo", "trader", "lembrete"]):
            await self._publicar_hud(
                {
                    "type": "jarvis_hud_orb_mode",
                    "orbMode": False,
                    "compact": False,
                }
            )
            return "Modo completo restaurado na tela, chefe."

        # Verifica primeiro se o comando é para abrir um caderno específico pelo nome (ex.: 'caderno do porto panorama', 'porto panorama')
        resolvido_nb = self._resolver_caderno_por_nome(p_raw)
        if resolvido_nb:
            nb_id, nb_nome = resolvido_nb
            self._active_notebook_id = nb_id
            self._workspace_panel_open = True
            payload_hud = {
                "type": "jarvis_hud_control",
                "panel": "files",
                "action": "open",
                "notebookId": nb_id,
                "notebookName": nb_nome,
            }
            payload_ws = {
                "type": "jarvis_switch_notebook",
                "notebookId": nb_id,
                "notebookName": nb_nome,
            }
            try:
                await self._publicar_hud(payload_hud)
                if self.board_room and self.board_room.local_participant:
                    await self.board_room.local_participant.publish_data(
                        json.dumps(payload_ws, ensure_ascii=False).encode("utf-8"),
                        reliable=True,
                        topic="jarvis.workspace",
                    )
            except Exception as e:
                logger_memoria.error("evento=abrir_caderno_hud erro=%s", e)
            return f"Caderno '{nb_nome}' aberto na tela com sucesso."

        mapa = _MAPA_PAINEIS

        target_id = "files"
        nome_amigavel = "Central de Arquivos"
        encontrou = False
        for chave, (pid, nome) in mapa.items():
            if chave == p_raw:
                target_id = pid
                nome_amigavel = nome
                encontrou = True
                break

        if not encontrou:
            for chave, (pid, nome) in mapa.items():
                if chave in p_raw:
                    target_id = pid
                    nome_amigavel = nome
                    encontrou = True
                    break

        if not encontrou:
            # Nunca abre um painel qualquer em silêncio nem diz que abriu: avisa que não reconheceu
            return f"Não reconheci o painel '{painel}'. Nada foi aberto na tela."

        acao_cmd = "close" if any(w in a_raw for w in ["fechar", "ocultar", "esconder", "close"]) else "open"
        if "alternar" in a_raw or "toggle" in a_raw:
            acao_cmd = "toggle"

        # Se for abrir ou fechar o painel de arquivos, atualiza o estado interno
        if target_id == "files" and acao_cmd == "open":
            self._workspace_panel_open = True
        elif (target_id in ("files", "all") and acao_cmd == "close"):
            self._workspace_panel_open = False
            self._ultimo_texto_notebook_transcrito = ""
        elif target_id == "files" and acao_cmd == "toggle":
            self._workspace_panel_open = not self._workspace_panel_open
            if not self._workspace_panel_open:
                self._ultimo_texto_notebook_transcrito = ""
        payload = {
            "type": "jarvis_hud_control",
            "panel": target_id,
            "action": acao_cmd,
        }
        if target_id == "trader" and any(w in p_raw for w in ["dolar", "dólar", "wdo", "cme"]):
            payload["tab"] = "wdo"

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
        except Exception as e:
            logger_memoria.error("evento=controlar_painel_hud status=erro motivo=%s", e)
            return f"Não consegui exibir o painel na tela ({e})."

        status_str = "aberto na tela" if acao_cmd == "open" else "fechado" if acao_cmd == "close" else "alternado"
        return f"{nome_amigavel} {status_str} com sucesso."

    @function_tool(
        description=(
            "Organiza e reorganiza automaticamente o layout de todos os painéis visuais abertos no HUD para que NUNCA fiquem sobrepostos (um em cima do outro). "
            "Use sempre que o usuário pedir: 'organize os painéis', 'não deixa um em cima do outro', 'coloque os painéis lado a lado', "
            "'arrume a tela', 'distribua os painéis', 'organize em grade', 'desobstrua os painéis', 'afaste os painéis abertos'. "
            "`modo`: 'lado_a_lado' (distribui os painéis em colunas paralelas sem colisão), 'grade' (mosaico em 4 quadrantes), "
            "'desobstruir' (afasta painéis que colidem) ou 'padrao' (restaura posições limpas)."
        )
    )
    async def organizar_layout_paineis(self, modo: str = "lado_a_lado") -> str:
        m_raw = (modo or "lado_a_lado").lower().strip()
        modo_final = "side_by_side"
        if any(w in m_raw for w in ["grade", "grid", "mosaico", "quadrante", "quadro"]):
            modo_final = "grid"
        elif any(w in m_raw for w in ["desobstru", "afast", "separ", "unstack"]):
            modo_final = "unstack"
        elif any(w in m_raw for w in ["padrao", "padrão", "reset", "limp"]):
            modo_final = "reset"

        payload = {
            "type": "jarvis_hud_organize",
            "mode": modo_final,
        }

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
        except Exception as e:
            logger_memoria.error("evento=organizar_layout_paineis status=erro motivo=%s", e)
            return f"Não foi possível organizar o layout dos painéis no momento ({e})."

        desc_modo = {
            "side_by_side": "lado a lado em colunas paralelas sem sobreposição",
            "grid": "em grade e mosaico pelos quadrantes da tela",
            "unstack": "desobstruídos e afastados para evitar qualquer sobreposição",
            "reset": "restaurados para o layout padrão",
        }.get(modo_final, "organizados")
        return f"Pronto! Os painéis foram organizados {desc_modo}."

    @function_tool(
        description=(
            "Move, redimensiona e posiciona um painel visual específico em qualquer área da tela do HUD. "
            "Use sempre que o usuário pedir: 'coloque a central de arquivos na direita', 'joga o sistema pra esquerda', "
            "'centraliza a central', 'bota os lembretes no canto', 'deixa o painel menor/compacto', 'aumenta o painel do trader'. "
            "`painel`: nome do painel ('arquivos', 'lembretes', 'sistema', 'trader', 'automacoes', 'email', 'relogio'). "
            "`posicao`: onde posicionar ('esquerda', 'direita', 'centro', 'topo_esquerda', 'topo_direita', 'baixo_esquerda', 'baixo_direita'). "
            "`tamanho`: escala visual ('normal', 'compacto'/'pequeno', 'grande'/'ampliado')."
        )
    )
    async def posicionar_painel(self, painel: str, posicao: str = "esquerda", tamanho: str = "normal") -> str:
        p_raw = (painel or "").lower().strip()
        pos_raw = (posicao or "esquerda").lower().strip()
        tam_raw = (tamanho or "normal").lower().strip()

        mapa_paineis = {
            "arquivos": "files", "central": "files", "central de arquivos": "files", "files": "files",
            "lembretes": "reminders", "lembrete": "reminders", "reminders": "reminders",
            "sistema": "system", "system": "system", "dashboard": "system",
            "trader": "trader", "quant": "trader", "mercado": "trader",
            "automacoes": "automations", "automações": "automations", "automations": "automations",
            "email": "email", "emails": "email",
            "relogio": "clock", "relógio": "clock", "clock": "clock",
        }

        target_id = "files"
        nome_amigavel = "Central de Arquivos"
        for k, v in mapa_paineis.items():
            if k in p_raw:
                target_id = v
                nome_amigavel = k.capitalize()
                break

        payload = {
            "type": "jarvis_hud_organize",
            "panel": target_id,
            "position": pos_raw,
            "size": tam_raw,
        }

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
        except Exception as e:
            logger_memoria.error("evento=posicionar_painel status=erro motivo=%s", e)
            return f"Não foi possível mover o painel no momento ({e})."

        return f"{nome_amigavel} posicionado na {pos_raw} com tamanho {tam_raw}."

    @function_tool(
        description=(
            "Restaura e abre imediatamente as 3 janelas iniciais clássicas do Jarvis (Painel do Sistema, Relógio e Atividades), "
            "fechando todos os outros painéis extras e resetando as posições e escalas para o padrão de fábrica sem sobreposição. "
            "Use sempre que o usuário pedir: 'abra as 3 janelas iniciais', 'volte para as 3 janelas iniciais', "
            "'resete o layout', 'restaure as posições dos painéis', 'volte os painéis para o padrão', 'limpe a tela e deixe só o padrão'."
        )
    )
    async def resetar_layout_paineis(self) -> str:
        self._workspace_panel_open = False
        payload = {
            "type": "jarvis_hud_reset_layout",
            "action": "reset",
        }
        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
        except Exception as e:
            logger_memoria.error("evento=resetar_layout_paineis status=erro motivo=%s", e)
            return f"Não foi possível resetar o layout no momento ({e})."

        return "As 3 janelas iniciais (Painel do Sistema, Relógio e Atividades) foram restauradas na tela e o layout foi redefinido para o padrão."

    @function_tool(
        description=(
            "Controla o ZOOM da tela: aumenta (zoom in), diminui (zoom out), restaura ao normal ou define um valor exato. "
            "Use quando o usuário pedir 'aumenta o zoom', 'dá zoom in', 'zoom out', 'diminui a tela', 'aumenta as letras', "
            "'volta o zoom ao normal', 'zoom 150%', 'não consigo ler, amplia'. "
            "`acao`: 'in' (aumentar), 'out' (diminuir), 'reset' (normal 100%) ou 'set' (valor exato em `percentual`, ex.: 150). "
            "`passos`: quantos níveis aumentar/diminuir (padrão 1; use 3 para 'bastante'). "
            "`alvo`: 'atual' (aba/site do navegador em uso, nunca a tela do próprio Jarvis), nome de um site/aba "
            "(ex.: 'youtube', 'gmail'), 'programa' (janela em primeiro plano, qualquer aplicativo) "
            "ou 'windows'/'lupa' (ampliação do Windows sobre a tela inteira)."
        )
    )
    async def controlar_zoom_tela(
        self,
        acao: str = "in",
        passos: int = 1,
        percentual: int = 100,
        alvo: str = "atual",
    ) -> str:
        acao_n = (acao or "in").strip().lower()
        mapa = {
            "in": "in", "aumentar": "in", "aumenta": "in", "mais": "in", "ampliar": "in", "+": "in",
            "out": "out", "diminuir": "out", "diminui": "out", "menos": "out", "reduzir": "out", "-": "out",
            "reset": "reset", "normal": "reset", "restaurar": "reset", "resetar": "reset", "100": "reset",
            "set": "set", "definir": "set", "exato": "set",
        }
        acao_n = mapa.get(acao_n, "")
        if not acao_n:
            return "Aviso: ação de zoom inválida. Use 'in', 'out', 'reset' ou 'set'."
        passos = max(1, min(10, int(passos or 1)))
        alvo_n = (alvo or "atual").strip().lower()
        print(f"[AÇÃO] Zoom '{acao_n}' x{passos} alvo='{alvo_n}' percentual={percentual}")

        VK_CONTROL, VK_LWIN, VK_ESCAPE = 0x11, 0x5B, 0x1B
        VK_PLUS, VK_MINUS, VK_0 = 0xBB, 0xBD, 0x30

        # 1. Lupa do Windows (tela inteira)
        if alvo_n in ("windows", "lupa", "tela inteira", "tela toda", "monitor"):
            if acao_n == "in":
                await asyncio.to_thread(self._enviar_atalho_teclado, VK_LWIN, VK_PLUS, repeticoes=passos)
                return "Ampliei a tela com a Lupa do Windows."
            if acao_n == "out":
                await asyncio.to_thread(self._enviar_atalho_teclado, VK_LWIN, VK_MINUS, repeticoes=passos)
                return "Reduzi a ampliação da Lupa do Windows."
            await asyncio.to_thread(self._enviar_atalho_teclado, VK_LWIN, VK_ESCAPE)
            return "Fechei a Lupa do Windows e voltei a tela ao normal."

        # 2. Aba/site do navegador via extensão (preciso, não afeta a tela do Jarvis)
        if alvo_n not in ("programa", "aplicativo", "janela ativa", "app"):
            try:
                res = await asyncio.to_thread(
                    jarvis_chrome.zoom_tab, acao_n, alvo_n, (percentual or 100) / 100.0, passos
                )
                if res.get("ok"):
                    return f"Zoom ajustado para {round(float(res.get('zoom', 1)) * 100)}% na aba."
                erro_ext = str(res.get("error") or "")
                if erro_ext == "sem_aba":
                    return (
                        "Aviso: não achei nenhuma aba de site aberta para dar zoom (a tela do Jarvis é protegida). "
                        "Abra o site e peça de novo."
                    )
                if acao_n == "set":
                    return (
                        "Aviso: a extensão do Chrome não respondeu a este comando, então não consigo definir o zoom exato. "
                        "Provável causa: a extensão não foi recarregada em chrome://extensions. "
                        "NÃO tente chegar ao valor aos poucos; peça ao usuário para recarregar a extensão."
                    )
            except Exception:
                pass

        # 3. Fallback: atalho Ctrl +/-/0 na janela em primeiro plano (aplicativos, Word, Explorer, Chrome sem extensão)
        if acao_n == "in":
            await asyncio.to_thread(self._enviar_atalho_teclado, VK_CONTROL, VK_PLUS, repeticoes=passos)
            return "Zoom aumentado na janela em primeiro plano."
        if acao_n == "out":
            await asyncio.to_thread(self._enviar_atalho_teclado, VK_CONTROL, VK_MINUS, repeticoes=passos)
            return "Zoom diminuído na janela em primeiro plano."
        if acao_n == "reset":
            await asyncio.to_thread(self._enviar_atalho_teclado, VK_CONTROL, VK_0)
            return "Zoom restaurado ao normal na janela em primeiro plano."
        return "Aviso: não consegui definir um zoom exato sem a extensão do Chrome ativa. Posso aumentar ou diminuir por passos."

    @function_tool(
        description=(
            "Controla a navegação e a visualização da tela/aba do navegador. "
            "`acao`: 'voltar' (página anterior), 'avancar', 'recarregar' (atualizar), 'proxima_aba', 'aba_anterior', "
            "'tela_cheia' (liga/desliga tela cheia), 'topo' (vai ao início da página), 'fim' (vai ao final da página). "
            "Use para 'volta a página', 'atualiza', 'próxima aba', 'tela cheia', 'vai pro topo', 'vai até o final'. "
            "`alvo`: 'atual' (padrão) ou nome do site/aba."
        )
    )
    async def controlar_navegacao_tela(self, acao: str, alvo: str = "atual") -> str:
        a = (acao or "").strip().lower().replace(" ", "_").replace("á", "a").replace("ç", "c").replace("ó", "o")
        sinonimos = {
            "voltar": "voltar", "back": "voltar",
            "avancar": "avancar", "forward": "avancar",
            "recarregar": "recarregar", "atualizar": "recarregar", "refresh": "recarregar",
            "proxima_aba": "proxima_aba", "proxima": "proxima_aba",
            "aba_anterior": "aba_anterior", "anterior": "aba_anterior",
            "tela_cheia": "tela_cheia", "fullscreen": "tela_cheia",
            "topo": "topo", "inicio": "topo", "fim": "fim", "final": "fim", "rodape": "fim",
        }
        a = sinonimos.get(a, "")
        if not a:
            return "Aviso: ação inválida. Use voltar, avancar, recarregar, proxima_aba, aba_anterior, tela_cheia, topo ou fim."
        print(f"[AÇÃO] Navegação de tela '{a}' alvo='{alvo}'")
        try:
            res = await asyncio.to_thread(jarvis_chrome.tab_control, a, (alvo or "atual").strip().lower())
            if res.get("ok"):
                return f"Pronto: '{a.replace('_', ' ')}' executado."
        except Exception:
            pass

        # Fallback por teclado na janela em primeiro plano
        VK_MENU, VK_LEFT, VK_RIGHT, VK_F5, VK_F11 = 0x12, 0x25, 0x27, 0x74, 0x7A
        VK_CONTROL, VK_TAB, VK_SHIFT, VK_HOME, VK_END = 0x11, 0x09, 0x10, 0x24, 0x23
        atalhos = {
            "voltar": (VK_MENU, VK_LEFT),
            "avancar": (VK_MENU, VK_RIGHT),
            "recarregar": (VK_F5,),
            "proxima_aba": (VK_CONTROL, VK_TAB),
            "aba_anterior": (VK_CONTROL, VK_SHIFT, VK_TAB),
            "tela_cheia": (VK_F11,),
            "topo": (VK_CONTROL, VK_HOME),
            "fim": (VK_CONTROL, VK_END),
        }
        await asyncio.to_thread(self._enviar_atalho_teclado, *atalhos[a])
        return f"Pronto: '{a.replace('_', ' ')}' executado."
