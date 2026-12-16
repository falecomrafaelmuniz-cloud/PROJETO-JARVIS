"""
Arquitetura Hub & Spoke do JARVIS (Roteador de Domínios).

Reduz as ~192 ferramentas expostas ao modelo de voz (Gemini Live) para apenas
~19 ferramentas cristalinas (6 diretas de latência zero + 13 Hubs de domínio),
preservando 100% dos métodos originais na classe Assistant (HUD, botões,
rotinas e chamadas internas continuam idênticos).

Quando o modelo de voz aciona um Hub (ex.: `hub_whatsapp`, `hub_gmail`,
`hub_codigo_e_antigravity`), este roteador usa um modelo de texto rápido
(`gemini-3.5-flash-lite` com fallback) vendo APENAS as sub-ferramentas daquele
domínio para escolher a função exata, tipar os parâmetros e executá-la.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import logging
import os
import re
from typing import Any

from livekit.agents import function_tool

logger = logging.getLogger("jarvis_hub_router")

_PRIVATE_NOTE_TOOLS = {
    "listar_anotacoes_rapidas",
    "ler_anotacao_rapida",
    "editar_anotacao_rapida",
    "excluir_anotacao_rapida",
}

_MODELOS_ROTEADOR = (
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-flash-latest",
)

# Ferramentas ultra-frequentes mantidas DIRETAS no modelo de voz (latência zero)
FERRAMENTAS_DIRETAS_VOZ: tuple[str, ...] = (
    "trocar_agente_ativo",
    "delegar_para_especialista",
    "navegar_e_consultar_site",
    "pesquisar_na_web",
    "abrir_site",
    "abrir_navegador_jarvis",
    "controlar_janela_jarvis",
    "controlar_painel_hud",
    "consultar_memoria_curto_prazo",
    "abrir_ou_atualizar_rascunho_email",
    "abrir_conversa_whatsapp",
    "obter_horario_brasilia",
    "executar_rotina_jarvis",
)

# 13 Hubs de domínio cobrindo todas as demais ~186 ferramentas sem sobreposição
DOMINIOS_HUB: dict[str, dict[str, Any]] = {
    "hub_navegador_e_cofre": {
        "descricao": (
            "Gerencia recursos extras do navegador Chrome, pesquisas especializadas e Cofre de Senhas do Windows: "
            "verificar conexão CDP do Chrome, salvar/listar/remover logins no Cofre do Windows (inclusive sites com 'Entrar com Google'), agendar "
            "monitoramento periódico de sites, fechar aba/site, pesquisar notícias em tempo real, "
            "comparar preços/compras, aulas visuais no navegador e gerenciar atalhos/favoritos (listar, abrir, "
            "adicionar, renomear ou remover favoritos)."
        ),
        "tools": [
            "verificar_chrome_agente_web",
            "salvar_credencial_site_cofre",
            "salvar_login_google_site_cofre",
            "listar_sites_cofre",
            "abrir_site_do_cofre",
            "remover_credencial_site_cofre",
            "agendar_monitoramento_site",
            "fechar_aba_ou_site",
            "fechar_navegador_jarvis",
            "pesquisar_noticias_tempo_real",
            "pesquisar_e_comparar_compras",
            "pesquisar_assunto_para_aula",
            "abrir_recurso_adicional_aula",
            "abrir_favorito",
            "listar_favoritos",
            "adicionar_favorito",
            "adicionar_site_favorito",
            "adicionar_pasta_favorita",
            "adicionar_arquivo_favorito",
            "adicionar_aplicativo_favorito",
            "renomear_favorito",
            "remover_favorito",
        ],
    },
    "hub_whatsapp": {
        "descricao": (
            "Controle total do WhatsApp (motor Baileys nativo com SQLite + 2 instâncias Pessoal/Clínica): "
            "enviar mensagem, enviar arquivo ou Nota de Voz real (`ptt`), transcrever áudio ou ler foto/PDF recebido "
            "(`analisar_midia_whatsapp`), responder citando, reagir com emoji, editar, apagar para todos, encaminhar, "
            "enviar enquetes/localização/contato vCard, gerenciar grupos (criar, adicionar/remover/promover, link), "
            "arquivar/fixar/silenciar conversas, verificar número, configurar alertas VIP por voz, listar/ler/buscar "
            "conversas e conectar 1º ou 2º número. Para enviar arquivo sem o usuário citar o nome, NÃO pergunte qual arquivo: "
            "chame direto com o contato (o Explorador do Windows abre sozinho para ele escolher)."
        ),
        "tools": [
            "enviar_whatsapp",
            "enviar_arquivo_whatsapp",
            "enviar_nota_voz_whatsapp",
            "analisar_midia_whatsapp",
            "acao_mensagem_whatsapp",
            "enviar_conteudo_especial_whatsapp",
            "gerenciar_grupo_whatsapp",
            "gerenciar_conversa_whatsapp",
            "configurar_alerta_vip_whatsapp",
            "gerenciar_instancia_whatsapp",
            "ler_mensagens_whatsapp",
            "listar_conversas_whatsapp",
            "conectar_whatsapp",
            "buscar_contato_whatsapp",
            "buscar_mensagens_whatsapp",
            "resumir_nao_lidas_whatsapp",
            "marcar_conversa_whatsapp_lida",
            "listar_grupos_whatsapp",
            "sincronizar_agenda_whatsapp",
        ],
    },
    "hub_gmail": {
        "descricao": (
            "Executa ações no Gmail/E-mails: listar, ler ou pesquisar e-mails, anexar/remover arquivos no rascunho, "
            "confirmar/enviar (`confirmar_e_enviar_email` SOMENTE após confirmação explícita do usuário), "
            "responder e-mail, marcar como lido, enviar para lixeira, gerenciar marcadores/organização e configurar "
            "alertas de chegada. Para abrir ou preencher ao vivo na tela destinatário, assunto ou corpo, use "
            "diretamente `abrir_ou_atualizar_rascunho_email`."
        ),
        "tools": [
            "listar_emails_gmail",
            "ler_email_gmail",
            "abrir_rascunho_email",
            "abrir_explorador_para_anexar",
            "anexar_selecao_ou_contexto_atual",
            "anexar_arquivo_no_email",
            "remover_anexo_do_email",
            "confirmar_e_enviar_email",
            "fechar_rascunho_email",
            "enviar_email_gmail",
            "responder_email_gmail",
            "marcar_email_como_lido_gmail",
            "enviar_email_para_lixeira_gmail",
            "navegar_ou_pesquisar_no_gmail",
            "analisar_e_sugerir_organizacao_emails",
            "aprovar_ou_rejeitar_sugestoes_email",
            "listar_marcadores_gmail",
            "abrir_ou_listar_marcador_gmail",
            "organizar_remetente_no_marcador_gmail",
            "apagar_marcador_ou_emails_gmail",
            "configurar_aviso_chegada_email",
            "listar_avisos_chegada_email",
            "remover_aviso_chegada_email",
        ],
    },
    "hub_google_calendar": {
        "descricao": (
            "Gerencia a agenda no Google Calendar: listar, criar, editar, mover, responder convite ou excluir "
            "eventos; criar/editar/limpar/excluir agendas; alterar cores; consultar ou configurar primeiro dia "
            "da semana; abrir o Google Calendar no navegador."
        ),
        "tools": [
            "listar_eventos_google_calendar",
            "obter_detalhes_evento_google_calendar",
            "criar_evento_google_calendar",
            "criar_evento_rapido_google_calendar",
            "editar_evento_google_calendar",
            "alterar_cor_evento_google_calendar",
            "alterar_cor_agenda_google_calendar",
            "mover_evento_google_calendar",
            "responder_convite_google_calendar",
            "excluir_evento_google_calendar",
            "listar_agendas_google_calendar",
            "criar_agenda_google_calendar",
            "editar_agenda_google_calendar",
            "excluir_agenda_google_calendar",
            "limpar_agenda_google_calendar",
            "obter_paleta_cores_google_calendar",
            "obter_configuracoes_google_calendar",
            "configurar_primeiro_dia_semana_google_calendar",
            "abrir_google_calendar_navegador",
        ],
    },
    "hub_google_drive_docs_sheets_slides": {
        "descricao": (
            "Gerencia Google Drive, Google Docs, Google Sheets (planilhas), Google Slides (apresentações) e "
            "Google Photos: buscar/listar/ler/criar/mover/renomear/duplicar/excluir arquivos no Drive, editar "
            "Docs/Sheets/Slides e selecionar/usar fotos do Google Photos."
        ),
        "tools": [
            "buscar_no_google_drive",
            "listar_pasta_google_drive",
            "ler_arquivo_google_drive",
            "criar_pasta_google_drive",
            "criar_arquivo_texto_google_drive",
            "atualizar_arquivo_texto_google_drive",
            "criar_documento_google_docs",
            "substituir_trecho_google_docs",
            "criar_planilha_google_sheets",
            "ler_planilha_google_sheets",
            "atualizar_planilha_google_sheets",
            "acrescentar_linhas_google_sheets",
            "limpar_intervalo_google_sheets",
            "executar_operacoes_google_sheets",
            "consultar_e_adicionar_em_planilha",
            "criar_apresentacao_google_slides",
            "ler_apresentacao_google_slides",
            "adicionar_slide_google_slides",
            "substituir_texto_google_slides",
            "excluir_slide_google_slides",
            "executar_operacoes_google_slides",
            "iniciar_selecao_google_photos",
            "listar_fotos_selecionadas_google_photos",
            "usar_fotos_selecionadas_google_photos",
            "renomear_item_google_drive",
            "mover_item_google_drive",
            "duplicar_item_google_drive",
            "enviar_item_google_drive_para_lixeira",
        ],
    },
    "hub_arquivos_e_cadernos": {
        "descricao": (
            "Gerencia Cadernos, a Central de Arquivos (Workspace) e as Anotações privadas no Google Drive: "
            "abrir/selecionar/criar/renomear/excluir/listar cadernos, definir especialista do caderno, consultar "
            "ou limpar histórico, mover arquivos, analisar documentos, listar/ler/editar anotações rápidas e "
            "excluí-las diretamente quando solicitado."
        ),
        "tools": [
            "abrir_ou_selecionar_caderno",
            "criar_novo_caderno",
            "excluir_caderno",
            "renomear_caderno",
            "definir_especialista_caderno",
            "listar_cadernos",
            "consultar_historico_conversa_caderno",
            "limpar_historico_caderno",
            "mover_arquivo_entre_cadernos",
            "listar_arquivos_workspace",
            "analisar_ou_processar_arquivo_workspace",
            "ler_ou_resumir_documento_ou_pdf",
            "listar_anotacoes_rapidas",
            "ler_anotacao_rapida",
            "editar_anotacao_rapida",
            "excluir_anotacao_rapida",
        ],
    },
    "hub_clinica_odonto": {
        "descricao": (
            "Gerencia a Clínica Odontológica (OdontoPro): cadastrar/buscar pacientes, registrar ou ler prontuário, "
            "listar procedimentos, criar/aprovar orçamentos, agendar ou atualizar consulta, confirmar consultas de "
            "amanhã no WhatsApp, registrar recebimentos, fechamento financeiro e relatório de IR."
        ),
        "tools": [
            "clinica_cadastrar_paciente",
            "clinica_buscar_paciente",
            "clinica_registrar_prontuario",
            "clinica_ler_prontuario",
            "clinica_listar_procedimentos",
            "clinica_criar_orcamento",
            "clinica_aprovar_orcamento",
            "clinica_agendar_consulta",
            "clinica_status_consulta",
            "clinica_confirmar_amanha_whatsapp",
            "clinica_registrar_recebimento",
            "clinica_fechamento_financeiro",
            "clinica_relatorio_ir",
            "clinica_enviar_link_precadastro",
        ],
    },
    "hub_controle_pc_e_janelas": {
        "descricao": (
            "Controla o computador Windows, programas, janelas, monitores, mídia e pastas locais: abrir/fechar "
            "programas, volume, música/mídia, minimizar/maximizar/mover janelas entre telas, listar monitores, "
            "zoom, print de tela, organizar layout dos painéis do HUD, abrir/criar/mover/apagar pastas locais, "
            "área de transferência, downloads recentes, comandos de terminal, localização atual e Power Tools "
            "(buscar arquivos/conteúdo Office no PC, criar Word .docx, Telegram)."
        ),
        "tools": [
            "abrir_programa",
            "fechar_programa",
            "controlar_sistema_windows",
            "ajustar_volume_porcentagem",
            "tocar_musica",
            "controlar_midia",
            "minimizar_item_ou_janela",
            "maximizar_ou_restaurar_item_ou_janela",
            "mover_aba_ou_janela_para_tela",
            "listar_telas_ou_monitores",
            "controlar_zoom_tela",
            "controlar_navegacao_tela",
            "tirar_print_e_salvar",
            "organizar_layout_paineis",
            "posicionar_painel",
            "resetar_layout_paineis",
            "abrir_pasta",
            "criar_pasta",
            "organizar_mover_item",
            "apagar_pasta",
            "fechar_pasta",
            "gerenciar_area_transferencia",
            "gerenciar_ultimos_downloads",
            "executar_comando_terminal",
            "executar_acao_power_pc",
            "obter_localizacao_atual",
        ],
    },
    "hub_visao_mouse_teclado": {
        "descricao": (
            "Controle motor e visão direta da tela do PC: analisar o que está visível na tela/janela ativa, "
            "clicar em um elemento/botão/imagem na tela, clicar na posição atual do mouse, procurar campo e "
            "escrever na tela, pressionar teclas/atalhos, rolar tela ou digitar texto no cursor atual."
        ),
        "tools": [
            "analisar_tela_ou_janela_ativa",
            "clicar_em_elemento_ou_imagem",
            "clicar_na_posicao_atual_do_mouse",
            "procurar_e_escrever_na_tela",
            "pressionar_teclas_teclado",
            "rolar_pagina_ou_tela",
            "digitar_ou_redigir_no_cursor",
        ],
    },
    "hub_memoria": {
        "descricao": (
            "Gerencia a memória de longo prazo do JARVIS: salvar uma informação/preferência/fato permanente, "
            "buscar algo lembrado anteriormente ou contar/listar memórias salvas."
        ),
        "tools": [
            "salvar_na_memoria",
            "buscar_na_memoria",
            "contar_ou_listar_memorias",
        ],
    },
    "hub_lembretes_e_automacoes": {
        "descricao": (
            "Gerencia lembretes do painel (adicionar, atualizar status, listar, excluir) e automações agendadas "
            "(criar/configurar automação de e-mail para Drive, executar automação agora, listar ou excluir "
            "automações agendadas)."
        ),
        "tools": [
            "adicionar_lembrete_painel",
            "atualizar_status_lembrete",
            "listar_lembretes_painel",
            "excluir_lembrete_painel",
            "criar_ou_configurar_automacao",
            "executar_automacao_agendada_agora",
            "listar_automacoes_agendadas",
            "excluir_automacao_agendada",
        ],
    },
    "hub_tiktok_live": {
        "descricao": (
            "Controla a integração com TikTok LIVE: conectar na live (@falecomrafaelmuniz ou outro canal), "
            "desconectar, ler perguntas/chat da live e obter métricas/status de engajamento."
        ),
        "tools": [
            "conectar_tiktok_live",
            "desconectar_tiktok_live",
            "obter_chat_tiktok_live",
            "obter_status_tiktok_live",
        ],
    },
    "hub_codigo_e_antigravity": {
        "descricao": (
            "SOMENTE para programar, inspecionar ou alterar o código-fonte do próprio JARVIS, usar o Motor "
            "Antigravity, instalar biblioteca Python ou fazer git push das alterações do projeto JARVIS para o "
            "GitHub. NÃO use para navegar ou pesquisar sites no navegador (para isso use navegar_e_consultar_site)."
        ),
        "tools": [
            "listar_arquivos_projeto_jarvis",
            "pesquisar_termo_no_codigo",
            "inspecionar_codigo_fonte",
            "solicitar_desenvolvimento_ao_antigravity",
            "consultar_solicitacoes_antigravity",
            "executar_tarefa_antigravity",
            "executar_proxima_solicitacao_antigravity",
            "alternar_painel_antigravity",
            "reverter_ultima_alteracao_codigo",
            "salvar_e_enviar_para_github",
            "instalar_biblioteca_python",
        ],
    },
}


def _extrair_nome_tool(tool_obj: Any) -> str:
    info = getattr(tool_obj, "info", None)
    if info is not None and getattr(info, "name", None):
        return str(info.name)
    return str(getattr(tool_obj, "__name__", ""))


def _extrair_descricao_tool(tool_obj: Any) -> str:
    info = getattr(tool_obj, "info", None)
    if info is not None and getattr(info, "description", None):
        return str(info.description).strip()
    return (inspect.getdoc(tool_obj) or "").strip()


def _descrever_parametros(fn: Any) -> str:
    try:
        sig = inspect.signature(fn)
    except Exception:
        return "()"
    partes = []
    for nome, param in sig.parameters.items():
        if nome == "self":
            continue
        anot = ""
        if param.annotation is not inspect.Parameter.empty:
            anot_str = str(param.annotation).replace("typing.", "").replace("<class '", "").replace("'>", "")
            anot = f": {anot_str}"
        if param.default is not inspect.Parameter.empty:
            partes.append(f"{nome}{anot} = {param.default!r}")
        else:
            partes.append(f"{nome}{anot} (OBRIGATÓRIO)")
    return "(" + ", ".join(partes) + ")"


def _extrair_json(texto: str) -> dict[str, Any]:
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


def _coercao_segura_args(fn: Any, raw_args: dict[str, Any]) -> dict[str, Any]:
    """Filtra apenas argumentos aceitos pela assinatura real da função e faz coerção básica."""
    try:
        sig = inspect.signature(fn)
    except Exception:
        return dict(raw_args or {})

    aceita_kwargs = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
    filtrados: dict[str, Any] = {}
    for k, v in (raw_args or {}).items():
        if k == "self":
            continue
        if k not in sig.parameters and not aceita_kwargs:
            continue
        param = sig.parameters.get(k)
        if param is not None and v is not None:
            anot = str(param.annotation or "").lower()
            try:
                if "bool" in anot and not isinstance(v, bool):
                    if isinstance(v, str):
                        v = v.strip().lower() in {"true", "1", "sim", "yes", "s"}
                    else:
                        v = bool(v)
                elif anot in {"<class 'int'>", "int"} and not isinstance(v, int):
                    v = int(float(v))
                elif anot in {"<class 'float'>", "float"} and not isinstance(v, float):
                    v = float(v)
                elif anot in {"<class 'str'>", "str"} and not isinstance(v, str):
                    v = str(v)
            except Exception:
                pass
        filtrados[k] = v
    return filtrados


def _rotear_dominio_sync(
    nome_hub: str,
    pedido: str,
    detalhes: str,
    catalogo_subtools: list[dict[str, str]],
) -> dict[str, Any]:
    """Escolhe exatamente qual sub-ferramenta do domínio executar e com quais argumentos."""
    api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GOOGLE_API_KEY / GEMINI_API_KEY não configurada no roteador.")

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)

    linhas_tools = []
    for item in catalogo_subtools:
        desc_curta = item["description"].replace("\n", " ")[:240]
        linhas_tools.append(f"- {item['name']}{item['signature']} :: {desc_curta}")

    prompt = f"""Você é o roteador interno do domínio `{nome_hub}` do assistente JARVIS.
Escolha EXATAMENTE 1 sub-ferramenta da lista abaixo para atender ao pedido do usuário e preencha os argumentos corretos.
Responda APENAS JSON válido, sem texto fora do JSON.

PEDIDO DO USUÁRIO:
{pedido}

DETALHES EXTRAS:
{detalhes or "(nenhum)"}

SUB-FERRAMENTAS DISPONÍVEIS NESTE DOMÍNIO:
{chr(10).join(linhas_tools)}

REGRAS FIXAS:
- Enviar arquivo/foto/documento no WhatsApp SEM nome de arquivo citado: escolha a sub-ferramenta com `arquivo` vazio ("") e NUNCA devolva clarification perguntando qual arquivo. O sistema abre o Explorador do Windows para o usuário escolher. Só peça esclarecimento se faltar o DESTINATÁRIO.
- Se o usuário disser "esse", "o selecionado" ou "o que estou apontando", use arquivo="selecionado".

FORMATO JSON OBRIGATÓRIO:
- Se houver uma sub-ferramenta adequada:
  {{"tool": "nome_exato_da_funcao", "args": {{"param1": "valor1"}}}}
- Se faltar alguma informação indispensável que o usuário precisa informar antes:
  {{"tool": "", "clarification": "pergunta curta e direta em português"}}
"""

    override = (os.environ.get("GEMINI_HUB_ROUTER_MODEL") or "").strip()
    modelos = ([override] if override else []) + [m for m in _MODELOS_ROTEADOR if m != override]

    ultimo_erro: Exception | None = None
    for modelo in modelos:
        try:
            resp = client.models.generate_content(
                model=modelo,
                contents=prompt,
                config=types.GenerateContentConfig(
                    temperature=0.0,
                    response_mime_type="application/json",
                ),
            )
            dados = _extrair_json(getattr(resp, "text", "") or "")
            if isinstance(dados, dict) and ("tool" in dados or "clarification" in dados):
                dados["_model"] = modelo
                return dados
        except Exception as e:
            ultimo_erro = e
            logger.warning("Hub router (%s) falhou no modelo %s: %s", nome_hub, modelo, e)
            continue

    raise RuntimeError(f"Falha no roteador de domínio {nome_hub}: {ultimo_erro}")


def instalar_hub_spoke(assistant: Any) -> dict[str, int]:
    """
    Reorganiza `assistant._tools` da arquitetura plana (~192 tools) para a
    arquitetura Hub & Spoke (~19 tools: 6 diretas + 13 hubs de domínio).

    Preserva todas as 192 ferramentas originais em `assistant._all_raw_tools`.
    """
    raw_list = list(getattr(assistant, "_tools", []) or [])
    raw_by_name: dict[str, Any] = {}
    for t in raw_list:
        nome = _extrair_nome_tool(t)
        if nome:
            raw_by_name[nome] = t

    assistant._all_raw_tools = raw_by_name
    assistant._raw_tools_by_name = dict(raw_by_name)

    # Mapeia quais tools foram atribuídas a algum domínio
    atribuidas: set[str] = set(FERRAMENTAS_DIRETAS_VOZ)
    dominios_ativos: dict[str, list[str]] = {}
    for hub_nome, cfg in DOMINIOS_HUB.items():
        lista_presentes = [n for n in cfg["tools"] if n in raw_by_name]
        dominios_ativos[hub_nome] = lista_presentes
        atribuidas.update(lista_presentes)

    # Rede de segurança: qualquer tool nova não mapeada cai em hub_controle_pc_e_janelas
    orfas = [n for n in raw_by_name if n not in atribuidas]
    if orfas:
        dominios_ativos.setdefault("hub_controle_pc_e_janelas", []).extend(orfas)
        logger.info("Hub router anexou %d tools não mapeadas em hub_controle_pc_e_janelas: %s", len(orfas), orfas)

    novas_tools: list[Any] = []

    # 1) Mantém as 6 ferramentas ultra-frequentes diretas no modelo de voz
    for nome_direta in FERRAMENTAS_DIRETAS_VOZ:
        if nome_direta in raw_by_name:
            novas_tools.append(raw_by_name[nome_direta])

    # 2) Cria 1 FunctionTool enxuta por domínio
    for hub_nome, sub_nomes in dominios_ativos.items():
        if not sub_nomes:
            continue

        catalogo: list[dict[str, str]] = []
        for sn in sub_nomes:
            t_obj = raw_by_name[sn]
            catalogo.append(
                {
                    "name": sn,
                    "signature": _descrever_parametros(t_obj),
                    "description": _extrair_descricao_tool(t_obj),
                }
            )

        def _fabricar_hub(
            _hub_nome: str = hub_nome,
            _sub_nomes: list[str] = list(sub_nomes),
            _catalogo: list[dict[str, str]] = list(catalogo),
        ):
            async def _executar_hub(pedido: str, detalhes: str = "") -> str:
                pedido_limpo = (pedido or "").strip()
                if not pedido_limpo:
                    return f"Informe o que você deseja fazer em {_hub_nome}."

                # Atalho determinístico se o domínio tiver apenas 1 sub-tool
                if len(_sub_nomes) == 1:
                    nome_escolhido = _sub_nomes[0]
                    args_brutos: dict[str, Any] = {}
                else:
                    try:
                        decisao = await asyncio.to_thread(
                            _rotear_dominio_sync,
                            _hub_nome,
                            pedido_limpo,
                            detalhes,
                            _catalogo,
                        )
                    except Exception as e:
                        return f"Erro ao rotear pedido em {_hub_nome}: {e}"

                    nome_escolhido = str(decisao.get("tool") or "").strip()
                    if not nome_escolhido:
                        return str(
                            decisao.get("clarification")
                            or "Preciso de mais um detalhe para concluir esse pedido."
                        )
                    args_brutos = decisao.get("args") if isinstance(decisao.get("args"), dict) else {}

                alvo_fn = raw_by_name.get(nome_escolhido)
                if alvo_fn is None:
                    return f"Sub-ferramenta '{nome_escolhido}' não encontrada no domínio {_hub_nome}."

                args_tipados = _coercao_segura_args(alvo_fn, args_brutos)
                logger.info(
                    "evento=hub_dispatch hub=%s subtool=%s args_keys=%s",
                    _hub_nome,
                    nome_escolhido,
                    list(args_tipados.keys()),
                )

                if nome_escolhido in _PRIVATE_NOTE_TOOLS:
                    assistant._quick_notes_private_response_pending = True
                    await assistant._publicar_anotacao_rapida("history_private_start")

                try:
                    res = alvo_fn(**args_tipados)
                    if inspect.isawaitable(res):
                        res = await res
                    return str(res) if res is not None else "Ação concluída."
                except TypeError as te:
                    return (
                        f"Não foi possível executar '{nome_escolhido}' por falta ou formato de parâmetro ({te}). "
                        "Peça o dado faltante ao usuário de forma objetiva."
                    )
                except Exception as e:
                    logger.exception("Erro executando subtool %s via %s", nome_escolhido, _hub_nome)
                    return f"Erro ao executar '{nome_escolhido}': {e}"

            return function_tool(
                _executar_hub,
                name=_hub_nome,
                description=DOMINIOS_HUB[_hub_nome]["descricao"],
            )

        novas_tools.append(_fabricar_hub())

    assistant._tools = novas_tools
    if hasattr(assistant, "_chat_ctx") and assistant._chat_ctx is not None:
        try:
            assistant._chat_ctx = assistant._chat_ctx.copy(tools=novas_tools)
        except Exception:
            pass

    resumo = {
        "total_originais": len(raw_by_name),
        "expostas_voz": len(novas_tools),
        "diretas": sum(1 for n in FERRAMENTAS_DIRETAS_VOZ if n in raw_by_name),
        "hubs": len(novas_tools) - sum(1 for n in FERRAMENTAS_DIRETAS_VOZ if n in raw_by_name),
    }
    logger.info(
        "evento=hub_spoke_instalado originais=%d expostas_voz=%d diretas=%d hubs=%d",
        resumo["total_originais"],
        resumo["expostas_voz"],
        resumo["diretas"],
        resumo["hubs"],
    )
    return resumo
