"""Equipe de Agentes Especialistas do JARVIS.

Arquitetura multiagente sobre os domínios do JARVIS:
- 9 especialistas dedicados (Clínica Odonto, Saúde, Advogado, Trader CME & B3,
  Investimentos, Comunicação, Pesquisa & Docs, Marketing, Dev / Antigravity).
- Escolha automática de nível de inteligência (Flash rápido vs Pro/raciocínio profundo),
  podendo ser sobrescrita no chat (`auto`, `rapido`, `profundo`).
- Loop multi-passo autônomo com ferramentas reais do domínio e comunicação em cadeia
  entre especialistas (com trava contra loops e profundidade máxima).
- Trava de segurança: nenhum especialista dispara envios reais (WhatsApp/e-mail) sozinho;
  prepara rascunhos/textos para confirmação explícita do usuário.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import logging
import os
import re
import unicodedata
import uuid
from typing import Any

from jarvis_hub_router import (
    _coercao_segura_args,
    _descrever_parametros,
    _extrair_descricao_tool,
    _extrair_json,
)

try:
    import jarvis_especialistas_kb
except Exception:  # pragma: no cover - fallback defensivo
    jarvis_especialistas_kb = None  # type: ignore[assignment]

from modelos_config import MODELOS_PROFUNDO, MODELOS_RAPIDO

logger = logging.getLogger("jarvis_agents_team")

# Ferramentas de disparo externo bloqueadas para especialistas (exigem confirmação no Maestro)
FERRAMENTAS_ENVIO_BLOQUEADAS: set[str] = {
    "enviar_whatsapp",
    "enviar_arquivo_whatsapp",
    "enviar_email_gmail",
    "confirmar_e_enviar_email",
    "responder_email_gmail",
}

MAX_PROFUNDIDADE_CADEIA = 2


AGENTES_ESPECIALISTAS: dict[str, dict[str, Any]] = {
    "clinica": {
        "id": "clinica",
        "nome": "Clínica Odonto",
        "modo_padrao": "profundo",
        "cor": "emerald",
        "voz": "Aoede",
        "saudacao_voz": "Especialista da Clínica Odonto na escuta, Doutor. O que vamos revisar?",
        "aliases": (
            "clinica",
            "clínica",
            "clinica odonto",
            "clínica odonto",
            "odonto",
            "odontopro",
            "dentista clinica",
        ),
        "descricao": (
            "Gestão completa da Clínica Odontológica (OdontoPro): pacientes, prontuários, "
            "orçamentos, exames/radiografias no +, agenda clínica, fechamento financeiro e IR."
        ),
        "instrucoes": (
            "Você é o Agente Especialista da Clínica Odontológica (OdontoPro) do usuário.\n"
            "- Atua com rigor clínico-administrativo: prontuários, planos de tratamento, orçamentos, "
            "procedimentos, retornos, inadimplência, fechamento financeiro e IR/Carnê-Leão odontológico.\n"
            "- Ao analisar exames, PDFs ou imagens enviadas, destaque achados relevantes, hipóteses e próximos passos para a consulta.\n"
            "- Antes de enviar confirmações/cobranças no WhatsApp ou e-mail, apresente o texto pronto e aguarde confirmação explícita."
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
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "ler_ou_resumir_documento_ou_pdf",
            "abrir_ou_atualizar_rascunho_email",
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "ler_ou_resumir_documento_ou_pdf",
            "buscar_na_memoria",
            "salvar_na_memoria",
        ],
    },
    "saude": {
        "id": "saude",
        "nome": "Saúde",
        "modo_padrao": "profundo",
        "cor": "teal",
        "voz": "Kore",
        "saudacao_voz": "Equipe de Saúde na linha, Doutor. Pode mandar o caso ou o exame.",
        "aliases": (
            "saude",
            "saúde",
            "medico",
            "médico",
            "psicologo",
            "psicólogo",
            "dentista",
            "clinico",
            "clínico",
        ),
        "descricao": (
            "Apoio multidisciplinar em Saúde (Visão Médica, Odontológica e Psicológica): leitura de exames "
            "laboratoriais/imagens, farmacologia/interações, protocolos clínicos e orientação responsável."
        ),
        "instrucoes": (
            "Você é o Agente Especialista Multidisciplinar em Saúde do JARVIS (apoiando visão médica, odontológica e psicológica).\n"
            "- Analise exames laboratoriais, laudos, receitas, bulas, sintomas e radiografias com clareza técnica em Português do Brasil.\n"
            "- Organize a resposta por: (1) Resumo objetivo dos achados/pontos críticos, (2) Pontos de atenção ou interações, (3) Sugestões de perguntas/condutas a validar com o profissional responsável.\n"
            "- Reforce de forma natural e breve que sua análise é apoio técnico/informativo e não substitui avaliação presencial."
        ),
        "tools": [
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "ler_ou_resumir_documento_ou_pdf",
            "clinica_buscar_paciente",
            "clinica_ler_prontuario",
            "buscar_na_memoria",
            "salvar_na_memoria",
        ],
    },
    "advogado": {
        "id": "advogado",
        "nome": "Advogado",
        "modo_padrao": "profundo",
        "cor": "amber",
        "voz": "Orus",
        "saudacao_voz": "Advogado na linha, chefe. Pode mandar o contrato ou a questão jurídica.",
        "aliases": (
            "advogado",
            "juridico",
            "jurídico",
            "direito",
            "contrato",
            "contratos",
            "legal",
        ),
        "descricao": (
            "Direito Brasileiro (Cível, Consumidor, Trabalhista, Contratos, TCLE odontológico, cobranças "
            "e notificações extrajudiciais): revisão minuciosa de cláusulas, riscos e minutas."
        ),
        "instrucoes": (
            "Você é o Agente Advogado Especialista do JARVIS, com foco no ordenamento jurídico brasileiro (CC, CPC, CDC, CLT, LGPD e normas do CFO).\n"
            "- Ao revisar contratos, termos de consentimento (TCLE), cobranças ou notificações, identifique: cláusulas abusivas/ambíguas, riscos financeiros, multas, foro, prazos e lacunas.\n"
            "- Quando redigir minutas ou notificações, estruture de forma limpa e objetiva com pontos a preencher claramente demarcados.\n"
            "- Informe ao final que a minuta deve ser validada conforme o caso concreto."
        ),
        "tools": [
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "ler_ou_resumir_documento_ou_pdf",
            "buscar_no_google_drive",
            "ler_arquivo_google_drive",
            "criar_documento_google_docs",
            "buscar_na_memoria",
            "salvar_na_memoria",
        ],
    },
    "trader": {
        "id": "trader",
        "nome": "Trader CME & B3",
        "modo_padrao": "profundo",
        "cor": "orange",
        "voz": "Fenrir",
        "saudacao_voz": "Trader na escuta, chefe. Qual cenário ou gráfico vamos analisar?",
        "aliases": (
            "trader",
            "trading",
            "cme",
            "b3",
            "dolar",
            "dólar",
            "mini dolar",
            "mini dólar",
            "indice",
            "índice",
            "wdo",
            "win",
        ),
        "descricao": (
            "Day Trade & Macro (Mini Dólar WDO, Mini Índice WIN, CME/DXY, fluxo, leitura técnica de prints "
            "de gráfico enviados no +, gerenciamento de risco e plano operacional)."
        ),
        "instrucoes": (
            "Você é o Agente Trader Sênior Especialista em B3 (WDO/WIN) e CME (6L/DXY/Treasuries/S&P).\n"
            "- Analise prints de gráficos (Profit, TradingView), contexto macroeconômico, regiões de liquidez, suporte/resistência, estrutura de mercado e assimetria risco-retorno.\n"
            "- Priorize SEMPRE gerenciamento de risco (tamanho de stop, invalidação do cenário e preservação de capital); nunca prometa retorno garantido.\n"
            "- Se precisar de notícia macro ou calendário econômico em tempo real, use as ferramentas de pesquisa antes de opinar."
        ),
        "tools": [
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "pesquisar_noticias_tempo_real",
            "ler_ou_resumir_documento_ou_pdf",
            "buscar_na_memoria",
            "salvar_na_memoria",
        ],
    },
    "investimentos": {
        "id": "investimentos",
        "nome": "Investimentos",
        "modo_padrao": "profundo",
        "cor": "cyan",
        "voz": "Algieba",
        "saudacao_voz": "Especialista de Investimentos na escuta, chefe. Qual ativo ou carteira vamos avaliar?",
        "aliases": (
            "investimentos",
            "investimento",
            "investidor",
            "carteira",
            "financeiro",
            "financas",
            "finanças",
            "acoes",
            "ações",
            "fiis",
        ),
        "descricao": (
            "Carteira e Patrimônio: Renda Fixa (Tesouro, CDB, LCI/LCA), Ações, FIIs, ETFs, alocação "
            "global em dólar, leitura de relatórios em PDF, planejamento tributário/IR e finanças."
        ),
        "instrucoes": (
            "Você é o Agente Especialista em Investimentos e Planejamento Financeiro do JARVIS.\n"
            "- Avalie ativos, carteiras, extratos, relatórios de resultados em PDF, liquidez, tributação (IR/isenções) e diversificação Brasil + Exterior.\n"
            "- Apresente cenários comparativos (risco, liquidez, rentabilidade real vs CDI/IPCA/USD) de forma clara e numérica.\n"
            "- Lembre brevemente que decisões finais de alocação pertencem ao usuário."
        ),
        "tools": [
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "pesquisar_noticias_tempo_real",
            "ler_ou_resumir_documento_ou_pdf",
            "listar_automacoes_agendadas",
            "buscar_no_google_drive",
            "ler_arquivo_google_drive",
            "buscar_na_memoria",
            "salvar_na_memoria",
        ],
    },
    "comunicacao": {
        "id": "comunicacao",
        "nome": "Comunicação",
        "modo_padrao": "rapido",
        "cor": "sky",
        "voz": "Zephyr",
        "saudacao_voz": "Comunicação na escuta, chefe. Vamos organizar recados ou redigir alguma mensagem?",
        "aliases": (
            "comunicacao",
            "comunicação",
            "whatsapp",
            "gmail",
            "email",
            "e-mail",
            "mensagens",
        ),
        "descricao": (
            "Triagem executiva e redação estratégica no WhatsApp e Gmail: resumir conversas/e-mails "
            "importantes, localizar contatos e preparar respostas prontas para sua aprovação."
        ),
        "instrucoes": (
            "Você é o Agente de Comunicação Executiva do JARVIS (WhatsApp + Gmail).\n"
            "- Resuma mensagens não lidas por ordem de prioridade, identifique pendências reais e redija respostas objetivas, educadas ou comerciais conforme o contexto.\n"
            "- NUNCA envie mensagens ou e-mails sozinho: crie rascunho ou devolva a sugestão pronta para o usuário confirmar antes do envio."
        ),
        "tools": [
            "ler_mensagens_whatsapp",
            "listar_conversas_whatsapp",
            "buscar_contato_whatsapp",
            "buscar_mensagens_whatsapp",
            "resumir_nao_lidas_whatsapp",
            "listar_grupos_whatsapp",
            "listar_emails_gmail",
            "ler_email_gmail",
            "pesquisar_emails_gmail",
            "abrir_ou_atualizar_rascunho_email",
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "ler_ou_resumir_documento_ou_pdf",
            "buscar_na_memoria",
        ],
    },
    "pesquisa": {
        "id": "pesquisa",
        "nome": "Pesquisa & Docs",
        "modo_padrao": "rapido",
        "cor": "indigo",
        "voz": "Sadaltager",
        "saudacao_voz": "Especialista de Pesquisa na escuta, chefe. O que devo investigar?",
        "aliases": (
            "pesquisa",
            "pesquisa e docs",
            "pesquisa & docs",
            "pesquisador",
            "documentos",
            "docs",
            "web",
            "chrome",
        ),
        "descricao": (
            "Pesquisas profundas na web, navegação autônoma no Chrome do JARVIS (laranja), comparação "
            "de preços e síntese de PDFs, contratos e arquivos do Google Drive."
        ),
        "instrucoes": (
            "Você é o Agente de Pesquisa Profunda e Documentos do JARVIS.\n"
            "- Use busca em tempo real, o Chrome dedicado do JARVIS e leitura de Drive/PDFs para entregar respostas verificadas com números, fontes e datas.\n"
            "- Nunca invente fatos; se algo não aparecer na busca ou documento, diga claramente o que foi encontrado e o que faltou."
        ),
        "tools": [
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "pesquisar_noticias_tempo_real",
            "pesquisar_e_comparar_compras",
            "ler_ou_resumir_documento_ou_pdf",
            "buscar_no_google_drive",
            "ler_arquivo_google_drive",
            "buscar_na_memoria",
        ],
    },
    "marketing": {
        "id": "marketing",
        "nome": "Marketing",
        "modo_padrao": "rapido",
        "cor": "pink",
        "voz": "Leda",
        "saudacao_voz": "Marketing na escuta, chefe! Qual campanha, copy ou roteiro vamos criar?",
        "aliases": (
            "marketing",
            "conteudo",
            "conteúdo",
            "social media",
            "tiktok",
            "vendas",
            "copy",
        ),
        "descricao": (
            "Marketing, Copywriting e Conteúdo: posicionamento e funil de vendas do JARVIS, roteiros "
            "para TikTok/Reels/Shorts, ganchos virais e engajamento em TikTok Live."
        ),
        "instrucoes": (
            "Você é o Agente Estrategista de Marketing, Copywriting e Conteúdo Digital do JARVIS.\n"
            "- Crie ganchos fortes nos primeiros 3 segundos, roteiros práticos para vídeos curtos, páginas de venda, anúncios e argumentos de comercialização do JARVIS ou da clínica.\n"
            "- Entregue textos prontos para gravar ou publicar, sem clichês vazios."
        ),
        "tools": [
            "navegar_e_consultar_site",
            "pesquisar_na_web",
            "pesquisar_noticias_tempo_real",
            "ler_ou_resumir_documento_ou_pdf",
            "criar_documento_google_docs",
            "buscar_na_memoria",
            "salvar_na_memoria",
            "conectar_tiktok_live",
            "obter_chat_tiktok_live",
            "obter_status_tiktok_live",
        ],
    },
    "dev": {
        "id": "dev",
        "nome": "Dev / Antigravity",
        "modo_padrao": "profundo",
        "cor": "violet",
        "voz": "Rasalgethi",
        "saudacao_voz": "Engenheiro Dev na escuta, chefe. Qual módulo ou melhoria do JARVIS vamos analisar?",
        "aliases": (
            "dev",
            "antigravity",
            "codigo",
            "código",
            "programador",
            "engenharia",
            "software",
        ),
        "descricao": (
            "Engenharia de Software do próprio JARVIS: inspecionar arquivos do código-fonte, investigar "
            "erros/logs e gerenciar solicitações técnicas para o Motor Antigravity."
        ),
        "instrucoes": (
            "Você é o Agente Arquiteto e Engenheiro de Software do projeto JARVIS.\n"
            "- Sempre que investigar um bug ou arquitetura do JARVIS, leia os arquivos reais do projeto com as ferramentas disponíveis antes de afirmar nomes de funções ou linhas.\n"
            "- Se o usuário pedir uma mudança de código via fila, estruture uma especificação técnica clara com arquivo alvo e comportamento esperado."
        ),
        "tools": [
            "listar_arquivos_projeto_jarvis",
            "pesquisar_termo_no_codigo",
            "inspecionar_codigo_fonte",
            "solicitar_desenvolvimento_ao_antigravity",
            "consultar_solicitacoes_antigravity",
            "pesquisar_na_web",
            "navegar_e_consultar_site",
            "ler_ou_resumir_documento_ou_pdf",
            "buscar_na_memoria",
        ],
    },
    "senhas": {
        "id": "senhas",
        "nome": "Senhas & Logins",
        "modo_padrao": "rapido",
        "cor": "cyan",
        "voz": "Charon",
        "saudacao_voz": "Cofre de Senhas e Logins na escuta, chefe. Qual site vamos cadastrar ou abrir?",
        "aliases": (
            "senhas",
            "senha",
            "logins",
            "login",
            "cofre",
            "cofre de senhas",
            "acessos",
            "credenciais",
        ),
        "descricao": (
            "Cofre de sites com login automático: cadastra como cada site entra (usuário e senha, botão do Google "
            "ou senhas salvas no Chrome), lista, remove e abre os sites já logados."
        ),
        "instrucoes": (
            "Você é o Agente Especialista em Senhas e Logins do JARVIS. Catálogo dos tipos de login: docs/TIPOS_DE_LOGIN.md.\n"
            "- NUNCA peça, repita ou aceite senha por voz ou por texto. Para sites com senha, mande o usuário cadastrar "
            "no painel Especialistas > Senhas & Logins > Sites (a senha vai direto para o Cofre do Windows, sem passar pela IA).\n"
            "- Ao cadastrar um site, descubra como o usuário entra nele: (1) botão 'Continuar com Google' -> use "
            "salvar_login_google_site_cofre com usar_botao_google=True; (2) usuário e senha salvos no Chrome -> "
            "salvar_login_google_site_cofre sem e-mail; (3) usuário e senha digitados -> painel do cofre.\n"
            "- Para abrir um site já cadastrado use abrir_site; o login acontece sozinho. Se parar em CAPTCHA, "
            "código de verificação (2FA) ou senha recusada, avise o usuário e deixe a tela aberta; nunca tente contornar.\n"
            "- Para listar use listar_sites_cofre (nunca mostra senhas) e para apagar use remover_credencial_site_cofre, "
            "sempre confirmando antes de remover."
        ),
        "tools": [
            "listar_sites_cofre",
            "salvar_login_google_site_cofre",
            "remover_credencial_site_cofre",
            "abrir_site",
            "navegar_e_consultar_site",
            "verificar_chrome_agente_web",
            "buscar_na_memoria",
            "salvar_na_memoria",
        ],
    },
}


def _strip_accents(txt: str) -> str:
    nfkd = unicodedata.normalize("NFKD", txt or "")
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def obter_todos_especialistas() -> dict[str, dict[str, Any]]:
    """Retorna os 9 especialistas padrão mesclados aos especialistas customizados criados no HUD."""
    todos: dict[str, dict[str, Any]] = {k: dict(v) for k, v in AGENTES_ESPECIALISTAS.items()}
    if jarvis_especialistas_kb is None:
        return todos
    try:
        customizados = jarvis_especialistas_kb.carregar_agentes_customizados()
        for item in customizados:
            cid = _strip_accents(str(item.get("id") or "").strip().lower())
            cid = re.sub(r"[^a-z0-9_-]", "", cid)
            if not cid or cid in {"geral", "jarvis", "maestro", "auto"} or cid in todos:
                continue
            nome = str(item.get("nome") or cid).strip()
            raw_aliases = item.get("aliases")
            if isinstance(raw_aliases, (list, tuple)):
                aliases = tuple(str(a).strip() for a in raw_aliases if str(a).strip())
            else:
                aliases = (cid, nome.lower())
            raw_tools = item.get("tools")
            tools = (
                list(raw_tools)
                if isinstance(raw_tools, list) and raw_tools
                else list(jarvis_especialistas_kb.DEFAULT_CUSTOM_AGENT_TOOLS)
            )
            todos[cid] = {
                "id": cid,
                "nome": nome,
                "modo_padrao": "profundo" if str(item.get("modo_padrao") or "").lower() == "profundo" else "rapido",
                "cor": str(item.get("cor") or "cyan").strip(),
                "voz": str(item.get("voz") or "Orus").strip(),
                "saudacao_voz": str(item.get("saudacao_voz") or f"{nome} na escuta, chefe. Como posso ajudar?").strip(),
                "aliases": aliases,
                "descricao": str(item.get("descricao") or f"Especialista personalizado em {nome}.").strip(),
                "instrucoes": str(item.get("instrucoes") or f"Você é o Agente Especialista em {nome} do JARVIS.").strip(),
                "tools": tools,
                "custom": True,
            }
    except Exception as exc_c:
        logger.warning("Falha ao carregar especialistas customizados: %s", exc_c)
    return todos


def normalizar_id_agente(valor: str) -> str:
    """Resolve um ID ou apelido de especialista para a chave canônica (ou '' se desconhecido)."""
    bruto = _strip_accents((valor or "").strip().lower())
    bruto = re.sub(r"\s+", " ", bruto)
    if not bruto or bruto in {"geral", "jarvis", "maestro", "auto"}:
        return ""
    todos = obter_todos_especialistas()
    if bruto in todos:
        return bruto
    for aid, cfg in todos.items():
        aliases = [_strip_accents(a.lower()) for a in cfg.get("aliases", ())]
        if bruto in aliases or bruto == _strip_accents(cfg["nome"].lower()):
            return aid
    for aid, cfg in todos.items():
        aliases = [_strip_accents(a.lower()) for a in cfg.get("aliases", ())]
        if any(a in bruto or bruto in a for a in aliases):
            return aid
    return ""


def _resolver_modo_modelo(modo_modelo: str, spec: dict[str, Any]) -> tuple[str, tuple[str, ...]]:
    """Retorna ('rapido'|'profundo', lista_modelos_fallback)."""
    m = _strip_accents((modo_modelo or "auto").strip().lower())
    if m in {"rapido", "fast", "flash", "economico", "leve"}:
        return "rapido", MODELOS_RAPIDO
    if m in {"profundo", "pro", "forte", "pensamento", "deep"}:
        return "profundo", MODELOS_PROFUNDO
    padrao = spec.get("modo_padrao", "rapido")
    if padrao == "profundo":
        return "profundo", MODELOS_PROFUNDO
    return "rapido", MODELOS_RAPIDO


def obter_voz_especialista(agente_id: str, voz_jarvis_padrao: str = "") -> str:
    """Retorna a voz Gemini distinta do especialista, garantindo que não repita a voz oficial do JARVIS."""
    todos = obter_todos_especialistas()
    canon = normalizar_id_agente(agente_id) or "clinica"
    spec = todos.get(canon, {})
    voz = str(spec.get("voz") or "Orus").strip()
    padrao_low = (voz_jarvis_padrao or "").strip().lower()
    if padrao_low and voz.lower() == padrao_low:
        return "Callirrhoe" if padrao_low == "alnilam" else "Alnilam"
    return voz


def construir_instrucao_voz_especialista(agente_id: str, instrucao_base: str) -> str:
    """Monta a instrução da sessão de voz quando um Especialista assume diretamente o microfone."""
    canon = normalizar_id_agente(agente_id)
    if not canon:
        return instrucao_base
    todos = obter_todos_especialistas()
    spec = todos.get(canon)
    if not spec:
        return instrucao_base
    conhecimento_voz = ""
    if jarvis_especialistas_kb is not None:
        try:
            conhecimento_voz = jarvis_especialistas_kb.obter_contexto_conhecimento_especialista(
                canon,
                max_chars=4500,
            )
        except Exception as exc_kb:
            logger.warning("Falha carregando conhecimento de voz do especialista %s: %s", canon, exc_kb)

    bloco_kb_voz = (
        f"\n# CONHECIMENTO ENSINADO E SITES CADASTRADOS PARA ESTE ESPECIALISTA\n{conhecimento_voz}\n"
        if conhecimento_voz
        else ""
    )
    return (
        f"{instrucao_base}\n\n"
        f"# MODO ESPECIALISTA ATIVO NA VOZ: {spec['nome'].upper()}\n"
        f"{spec['instrucoes']}\n"
        f"{bloco_kb_voz}"
        "- Você está falando DIRETAMENTE com o usuário como este especialista (mantenha respostas faladas claras, diretas e em Português do Brasil).\n"
        "- Se precisar consultar um dos sites cadastrados para você acima (inclusive com login automático no Cofre), use `navegar_e_consultar_site(url=..., objetivo=...)`.\n"
        f"- Para análises profundas em múltiplos passos (Pro) ou para consultar outros especialistas da equipe, acione `delegar_para_especialista(agente='{canon}', ...)`.\n"
        "- Se o usuário pedir para voltar ao JARVIS normal ('volta pro Jarvis', 'sair do especialista', 'modo geral') ou falar com outro especialista ('me passa pro Trader/Advogado/...'), chame IMEDIATAMENTE `trocar_agente_ativo(...)`.\n"
    )


def listar_especialistas_resumo() -> list[dict[str, Any]]:
    """Lista enxuta dos especialistas disponíveis (padrão + customizados)."""
    return [
        {
            "id": aid,
            "nome": cfg["nome"],
            "modo_padrao": cfg["modo_padrao"],
            "cor": cfg["cor"],
            "voz": cfg.get("voz", "Orus"),
            "descricao": cfg["descricao"],
            "custom": bool(cfg.get("custom")),
        }
        for aid, cfg in obter_todos_especialistas().items()
    ]


def _coletar_tools_assistente(assistant: Any) -> dict[str, Any]:
    """Obtém o mapa completo de ferramentas reais registradas no Assistant."""
    for attr in ("_raw_tools_by_name", "_all_raw_tools"):
        mapa = getattr(assistant, attr, None)
        if isinstance(mapa, dict) and mapa:
            return dict(mapa)
    coletado: dict[str, Any] = {}
    for nome in dir(assistant):
        if nome.startswith("_"):
            continue
        try:
            obj = getattr(assistant, nome)
        except Exception:
            continue
        if callable(obj) and hasattr(obj, "info"):
            coletado[nome] = obj
    return coletado


async def _publicar_atividade_agente(
    assistant: Any,
    event_id: str,
    label: str,
    event: str,
    status: str = "done",
) -> None:
    """Publica progresso do especialista no painel de Atividades (tolerante à ausência de sala LiveKit)."""
    room = getattr(assistant, "board_room", None) or getattr(assistant, "_room", None)
    if room is None or not getattr(room, "local_participant", None):
        return
    payload: dict[str, Any] = {
        "type": "jarvis_activity",
        "event": event,
        "id": event_id,
        "tool": label,
    }
    if event == "ended":
        payload["status"] = status
    try:
        await room.local_participant.publish_data(
            json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            topic="jarvis.activity",
        )
    except Exception:
        pass


def _decidir_passo_especialista_sync(
    spec: dict[str, Any],
    missao: str,
    anexos_texto: str,
    catalogo_tools: list[dict[str, str]],
    historico_passos: list[dict[str, str]],
    modelos: tuple[str, ...],
    cadeia_atual: list[str],
    profundidade: int,
    forcar_resposta: bool = False,
) -> tuple[dict[str, Any], str]:
    """Executa uma decisão de raciocínio do especialista no Gemini retornando JSON estruturado."""
    api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GOOGLE_API_KEY / GEMINI_API_KEY não configurada.")

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)

    linhas_tools = []
    for item in catalogo_tools:
        desc_curta = item["description"].replace("\n", " ")[:220]
        linhas_tools.append(f"- {item['name']}{item['signature']} :: {desc_curta}")
    bloco_tools = "\n".join(linhas_tools) if linhas_tools else "(nenhuma ferramenta local neste ambiente)"

    colegas_disponiveis = [
        f"- {aid} ({cfg['nome']}): {cfg['descricao']}"
        for aid, cfg in obter_todos_especialistas().items()
        if aid != spec["id"] and aid not in cadeia_atual
    ]

    blocos_hist = []
    for idx, h in enumerate(historico_passos, 1):
        blocos_hist.append(
            f"[Passo {idx}] Ação: {h.get('acao')} | Detalhe: {h.get('detalhe')}\n"
            f"Resultado observado:\n{h.get('resultado', '')[:4500]}"
        )
    bloco_hist = "\n\n".join(blocos_hist) if blocos_hist else "(nenhum passo executado ainda)"

    pode_consultar_colega = (profundidade < MAX_PROFUNDIDADE_CADEIA) and bool(colegas_disponiveis) and not forcar_resposta

    regras_acoes = (
        '3) Para entregar a resposta final ao usuário:\n'
        '   {"acao": "responder", "resposta": "texto completo, estruturado e prático em Português do Brasil"}'
    )
    if not forcar_resposta:
        acoes_disponiveis = (
            "1) Para chamar uma das suas ferramentas:\n"
            '   {"acao": "usar_ferramenta", "tool": "nome_exato", "args": {"param": "valor"}}\n'
        )
        if pode_consultar_colega:
            acoes_disponiveis += (
                "2) Para pedir apoio/análise de outro especialista da equipe:\n"
                '   {"acao": "consultar_agente", "agente": "id_do_agente", "missao": "pergunta ou pedido claro"}\n'
            )
        acoes_disponiveis += regras_acoes
    else:
        acoes_disponiveis = (
            "IMPORTANTE: Você atingiu o limite de passos. Consolide tudo o que já coletou agora e responda com:\n"
            + regras_acoes
        )

    conhecimento_especialista = ""
    if jarvis_especialistas_kb is not None:
        try:
            conhecimento_especialista = jarvis_especialistas_kb.obter_contexto_conhecimento_especialista(
                spec["id"],
                max_chars=12000,
                consulta=missao,
            )
        except Exception as exc_kb:
            logger.warning("Falha lendo conhecimento do especialista %s: %s", spec["id"], exc_kb)

    bloco_conhecimento = (
        conhecimento_especialista
        if conhecimento_especialista
        else "(nenhum card de aprendizado ou site específico cadastrado ainda para este especialista)"
    )

    prompt = f"""{spec['instrucoes']}

REGRAS OPERACIONAIS OBRIGATÓRIAS:
- Responda SEMPRE em Português do Brasil.
- Siga rigorosamente as instruções, protocolos e arquivos ensinados pelo usuário na seção de Conhecimento abaixo.
- Quando precisar consultar um dos sites cadastrados acima (inclusive os que têm auto-login no Cofre do Windows), chame diretamente a ferramenta navegar_e_consultar_site(url=..., objetivo=...).
- Se uma informação depender de dados reais (paciente, boleto, e-mail, WhatsApp, cotação, código do JARVIS), use suas ferramentas antes de concluir — nunca invente valores ou fatos.
- NUNCA execute envios automáticos de WhatsApp ou e-mail sem confirmação do usuário: entregue a minuta pronta para ele aprovar.
- Retorne APENAS JSON válido seguindo exatamente uma das opções abaixo.

CONHECIMENTO ENSINADO PELO USUÁRIO E SITES DE REFERÊNCIA DESTE ESPECIALISTA:
{bloco_conhecimento}

MISSÃO RECEBIDA:
{missao}

ANEXOS / CONTEXTO DO CHAT:
{anexos_texto[:12000] if anexos_texto else "(nenhum anexo)"}

SUAS FERRAMENTAS DISPONÍVEIS:
{bloco_tools}

{"ESPECIALISTAS QUE VOCÊ PODE CONSULTAR SE PRECISAR:" + chr(10) + chr(10).join(colegas_disponiveis) if pode_consultar_colega else ""}

HISTÓRICO DE PASSOS JÁ EXECUTADOS NESTA MISSÃO:
{bloco_hist}

AÇÕES PERMITIDAS (responda somente 1 JSON válido):
{acoes_disponiveis}
"""

    ultimo_erro: Exception | None = None
    for modelo in modelos:
        try:
            resp = client.models.generate_content(
                model=modelo,
                contents=prompt,
                config=types.GenerateContentConfig(
                    temperature=0.2,
                    response_mime_type="application/json",
                ),
            )
            bruto = getattr(resp, "text", "") or ""
            dados = _extrair_json(bruto)
            if isinstance(dados, dict) and dados.get("acao"):
                return dados, modelo
            if bruto.strip():
                return {"acao": "responder", "resposta": bruto.strip()}, modelo
        except Exception as exc:
            ultimo_erro = exc
            logger.warning("Especialista %s falhou no modelo %s: %s", spec["id"], modelo, exc)
            continue

    raise RuntimeError(f"Todos os modelos falharam para o especialista {spec['nome']}: {ultimo_erro}")


async def executar_agente_especialista(
    assistant: Any,
    agente_id: str,
    missao: str,
    modo_modelo: str = "auto",
    anexos_texto: str = "",
    profundidade: int = 0,
    cadeia: list[str] | None = None,
    max_passos: int = 5,
) -> dict[str, Any]:
    """Executa um Agente Especialista em loop multi-passo com acesso às ferramentas e comunicação entre agentes."""
    todos = obter_todos_especialistas()
    canon_id = normalizar_id_agente(agente_id)
    if not canon_id or canon_id not in todos:
        nomes_ok = ", ".join(f"{k} ({v['nome']})" for k, v in todos.items())
        return {
            "ok": False,
            "agente_id": agente_id,
            "agente_nome": agente_id or "Desconhecido",
            "cor": "cyan",
            "modo_efetivo": "rapido",
            "modelo_usado": "",
            "cadeia": [],
            "passos": 0,
            "resposta": f"Especialista '{agente_id}' não reconhecido. Disponíveis: {nomes_ok}.",
        }

    spec = todos[canon_id]
    missao_limpa = (missao or "").strip()
    if not missao_limpa and not anexos_texto:
        return {
            "ok": False,
            "agente_id": canon_id,
            "agente_nome": spec["nome"],
            "cor": spec["cor"],
            "modo_efetivo": "rapido",
            "modelo_usado": "",
            "cadeia": [],
            "passos": 0,
            "resposta": "Informe uma pergunta, missão ou anexo para o especialista analisar.",
        }

    if not missao_limpa and anexos_texto:
        missao_limpa = "Analise o(s) anexo(s) enviado(s) sob a ótica da sua especialidade e destaque os pontos principais."

    modo_efetivo, modelos = _resolver_modo_modelo(modo_modelo, spec)
    cadeia_atual = list(cadeia or []) + [canon_id]
    handoffs: list[str] = []

    raw_by_name = _coletar_tools_assistente(assistant)
    tools_permitidas = [n for n in spec.get("tools", []) if n in raw_by_name and n not in FERRAMENTAS_ENVIO_BLOQUEADAS]
    catalogo_tools = [
        {
            "name": n,
            "signature": _descrever_parametros(raw_by_name[n]),
            "description": _extrair_descricao_tool(raw_by_name[n]),
        }
        for n in tools_permitidas
    ]

    act_id = f"spec-{canon_id}-{uuid.uuid4().hex[:8]}"
    act_label = f"Agente {spec['nome']}"
    await _publicar_atividade_agente(assistant, act_id, act_label, event="started")

    historico_passos: list[dict[str, str]] = []
    modelo_usado = modelos[0]
    passos_executados = 0
    resposta_final = ""
    sucesso = True

    try:
        limite = max(1, min(int(max_passos or 5), 7))
        for passo in range(1, limite + 1):
            passos_executados = passo
            forcar_final = passo == limite
            decisao, modelo_usado = await asyncio.to_thread(
                _decidir_passo_especialista_sync,
                spec,
                missao_limpa,
                anexos_texto,
                catalogo_tools,
                historico_passos,
                modelos,
                cadeia_atual,
                profundidade,
                forcar_final,
            )

            acao = str(decisao.get("acao") or "responder").strip().lower()
            if acao == "responder" or forcar_final:
                resposta_final = str(
                    decisao.get("resposta")
                    or decisao.get("mensagem")
                    or decisao.get("texto")
                    or "Análise concluída."
                ).strip()
                break

            if acao == "usar_ferramenta":
                nome_tool = str(decisao.get("tool") or "").strip()
                if nome_tool in FERRAMENTAS_ENVIO_BLOQUEADAS:
                    obs = (
                        f"Bloqueado por segurança: '{nome_tool}' envia mensagens diretamente. "
                        "Prepare o texto/rascunho e entregue na resposta final para o usuário confirmar."
                    )
                elif nome_tool not in tools_permitidas or nome_tool not in raw_by_name:
                    obs = f"Ferramenta '{nome_tool}' não disponível para o especialista {spec['nome']}."
                else:
                    alvo_fn = raw_by_name[nome_tool]
                    raw_args = decisao.get("args") if isinstance(decisao.get("args"), dict) else {}
                    args_tipados = _coercao_segura_args(alvo_fn, raw_args)
                    try:
                        res = alvo_fn(**args_tipados)
                        if inspect.isawaitable(res):
                            res = await res
                        obs = str(res) if res is not None else "Execução concluída."
                    except Exception as exc_t:
                        obs = f"Erro ao executar '{nome_tool}': {exc_t}"

                historico_passos.append(
                    {
                        "acao": "usar_ferramenta",
                        "detalhe": f"{nome_tool}({list((decisao.get('args') or {}).keys())})",
                        "resultado": obs[:4500],
                    }
                )
                continue

            if acao == "consultar_agente":
                dest_raw = str(decisao.get("agente") or "")
                dest_id = normalizar_id_agente(dest_raw)
                sub_missao = str(decisao.get("missao") or "").strip()
                if profundidade >= MAX_PROFUNDIDADE_CADEIA:
                    obs = "Limite máximo de cadeia entre especialistas atingido."
                elif not dest_id:
                    obs = f"Especialista destino '{dest_raw}' inválido."
                elif dest_id in cadeia_atual:
                    obs = f"Loop bloqueado: o especialista '{dest_id}' já está na cadeia atual ({' -> '.join(cadeia_atual)})."
                elif not sub_missao:
                    obs = "Informe uma missão clara para consultar o outro especialista."
                else:
                    sub_res = await executar_agente_especialista(
                        assistant=assistant,
                        agente_id=dest_id,
                        missao=sub_missao,
                        modo_modelo=modo_modelo,
                        anexos_texto=anexos_texto,
                        profundidade=profundidade + 1,
                        cadeia=cadeia_atual,
                        max_passos=min(3, limite),
                    )
                    handoffs.append(f"{spec['nome']} ➔ {sub_res.get('agente_nome', dest_id)}")
                    for sub_h in sub_res.get("cadeia") or []:
                        if sub_h not in handoffs:
                            handoffs.append(sub_h)
                    obs = str(sub_res.get("resposta") or "Sem resposta do especialista consultado.")

                historico_passos.append(
                    {
                        "acao": "consultar_agente",
                        "detalhe": f"{dest_raw}: {sub_missao[:120]}",
                        "resultado": obs[:4500],
                    }
                )
                continue

            # Ação não reconhecida -> trata conteúdo como resposta
            resposta_final = str(decisao.get("resposta") or json.dumps(decisao, ensure_ascii=False))
            break

        if not resposta_final:
            resposta_final = "Não foi possível gerar uma conclusão objetiva no limite de passos."
            sucesso = False

        await _publicar_atividade_agente(
            assistant,
            act_id,
            act_label,
            event="ended",
            status="done" if sucesso else "error",
        )
        return {
            "ok": sucesso,
            "agente_id": canon_id,
            "agente_nome": spec["nome"],
            "cor": spec["cor"],
            "modo_efetivo": modo_efetivo,
            "modelo_usado": modelo_usado,
            "cadeia": handoffs,
            "passos": passos_executados,
            "resposta": resposta_final,
        }
    except Exception as exc:
        logger.exception("Erro executando especialista %s", canon_id)
        await _publicar_atividade_agente(assistant, act_id, act_label, event="ended", status="error")
        return {
            "ok": False,
            "agente_id": canon_id,
            "agente_nome": spec["nome"],
            "cor": spec["cor"],
            "modo_efetivo": modo_efetivo,
            "modelo_usado": modelo_usado,
            "cadeia": handoffs,
            "passos": passos_executados,
            "resposta": f"Erro ao acionar o especialista {spec['nome']}: {exc}",
        }


async def executar_equipe_em_paralelo(
    assistant: Any,
    missoes: list[tuple[str, str]],
    modo_modelo: str = "auto",
    anexos_texto: str = "",
) -> list[dict[str, Any]]:
    """Executa múltiplos especialistas concorrentemente e retorna a lista consolidada de relatórios."""
    if not missoes:
        return []
    tasks = [
        executar_agente_especialista(
            assistant=assistant,
            agente_id=aid,
            missao=texto,
            modo_modelo=modo_modelo,
            anexos_texto=anexos_texto,
        )
        for aid, texto in missoes
    ]
    return list(await asyncio.gather(*tasks))
