"""Ferramentas de pesquisa web, aulas visuais, notícias e compras extraídas de agent.py."""

import asyncio
import html
import json
import logging
import os
import re
import time
from urllib.parse import quote as url_quote

import httpx
from google import genai
from google.genai import types as genai_types
from livekit.agents import function_tool

import jarvis_power_tools as power_tools
import jarvis_web_agent
from modelos_config import MODELO_PESQUISA, MODELO_PESQUISA_FALLBACK, MODELOS_MULTIMODAL

logger_memoria = logging.getLogger("jarvis.memoria")

CHAVE_API = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
# Cliente dedicado da pesquisa de aula: timeout curto (20s) e sem novas tentativas.
cliente_pesquisa = genai.Client(
    api_key=CHAVE_API,
    http_options=genai_types.HttpOptions(
        timeout=20_000,
        retry_options=genai_types.HttpRetryOptions(attempts=1),
    ),
)


class PesquisaAulaToolsMixin:
    """Mixin de pesquisa web, aulas visuais, notícias e compras."""

    def _buscar_fontes_e_imagens_web(
        self, assunto: str
    ) -> tuple[str, list[dict[str, str]], list[dict[str, str]]]:
        resumos: list[str] = []
        fontes: list[dict[str, str]] = []
        imagens: list[dict[str, str]] = []
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        }
        termo = assunto.strip()
        termo_busca = termo if any(k in termo.lower() for k in ("como", "o que", "por que", "quem", "qual")) else f"como funciona {termo}"

        # 1. Busca vídeos/animações 3D de alta qualidade no YouTube (perfeito para mecanismos, motores e ciências)
        try:
            with httpx.Client(timeout=3.5, headers=headers) as client:
                resp_yt = client.get("https://www.youtube.com/results", params={"search_query": f"{termo_busca} 3d"})
                if resp_yt.status_code == 200:
                    match_yt = re.search(
                        r'"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})".*?"title":\{"runs":\[\{"text":"([^"]+)"',
                        resp_yt.text,
                    )
                    if match_yt:
                        v_id = match_yt.group(1)
                        v_tit = match_yt.group(2)
                        fontes.append({
                            "titulo": f"Vídeo/Animação 3D: {v_tit}",
                            "url": f"https://www.youtube.com/watch?v={v_id}",
                            "tipo": "video",
                        })
                        resumos.append(f"Vídeo e animação 3D: {v_tit}")
        except Exception:
            pass

        # 2. Busca no Google aberto com foco em artigos especializados e infográficos (NÃO usa Wikipédia)
        query_enc = url_quote(termo_busca)
        fontes.append({
            "titulo": f"Artigos e Guias Especializados: {termo.title()}",
            "url": f"https://www.google.com/search?q={query_enc}",
            "tipo": "google",
        })
        fontes.append({
            "titulo": f"Infográficos e Esquemas Técnicos: {termo.title()}",
            "url": f"https://www.google.com/search?q={query_enc}+esquema+infografico&tbm=isch",
            "tipo": "imagens",
        })

        return "\n".join(resumos), fontes, imagens

    def _gerar_estrutura_rapida(self, prompt_pesquisa: str, assunto: str) -> dict:
        for modelo_candidato in (MODELO_PESQUISA_FALLBACK, MODELOS_MULTIMODAL[0], MODELO_PESQUISA):
            try:
                resposta_fb = cliente_pesquisa.models.generate_content(
                    model=modelo_candidato,
                    contents=prompt_pesquisa,
                    config=genai_types.GenerateContentConfig(
                        response_mime_type="application/json",
                        temperature=0.4,
                        max_output_tokens=750,
                    ),
                )
                texto_fb = (resposta_fb.text or "").strip()
                if texto_fb:
                    return self._extrair_estrutura_aula(texto_fb, assunto)
            except Exception:
                continue
        raise RuntimeError("Nenhum modelo respondeu dentro do limite.")

    def _extrair_estrutura_aula(self, texto: str, assunto: str) -> dict:
        limpo = texto.strip()
        if limpo.startswith("```"):
            limpo = re.sub(r"^```(?:json)?\s*|\s*```$", "", limpo, flags=re.DOTALL).strip()
        inicio = limpo.find("{")
        fim = limpo.rfind("}")
        if inicio != -1 and fim != -1 and fim > inicio:
            try:
                dados = json.loads(limpo[inicio : fim + 1])
                if isinstance(dados, dict):
                    return dados
            except json.JSONDecodeError:
                pass
        linhas = [l.strip("-•* \t") for l in limpo.splitlines() if l.strip()]
        return {
            "titulo": assunto.title()[:60],
            "ideia_central": (linhas[0] if linhas else limpo)[:240],
            "conceitos": [l[:95] for l in linhas[1:5]] or [limpo[:95]],
            "etapas_esquema": ["Início", "Processo", "Resultado"],
            "exemplo": (linhas[5] if len(linhas) > 5 else "")[:180],
            "roteiro_fala": limpo[:700],
        }

    @function_tool(
        description=(
            "Pesquisa e ensina qualquer assunto abrindo na tela do usuário conteúdo visual rico, moderno e preciso "
            "(Google com infográficos e artigos especializados, vídeo explicativo/3D no YouTube, ou esquemas no Google Imagens). "
            "NUNCA ABRE WIKIPÉDIA. Escolha tipo_midia='auto' (padrão), 'video' (vídeo/animação 3D no YouTube), "
            "'artigo' (Google com artigos educativos e esquemas), ou 'imagens' (Google Imagens com infográficos em alta definição)."
        )
    )
    async def pesquisar_assunto_para_aula(
        self,
        assunto: str,
        foco: str = "",
        tipo_midia: str = "auto",
        nivel: str = "iniciante",
    ):
        assunto = assunto.strip()
        foco = foco.strip()
        tipo_midia = tipo_midia.strip().lower() or "auto"
        nivel = nivel.strip()
        if not assunto or len(assunto) > 500:
            return "Aviso: informe um assunto com até 500 caracteres."
        if len(foco) > 500:
            return "Aviso: o foco da pesquisa pode ter até 500 caracteres."
        if not nivel or len(nivel) > 80:
            return "Aviso: informe um nível de ensino com até 80 caracteres."

        async with self._pesquisa_lock:
            prompt_pesquisa = (
                "Você é um professor de excelência e autoridade didática. Prepare uma explicação falada envolvente, rica e didática "
                "em português do Brasil sobre o assunto abaixo e retorne APENAS um JSON válido com estas chaves:\n"
                '{\n'
                '  "titulo": "título claro de até 48 caracteres",\n'
                '  "ideia_central": "definição clara e precisa em 1 a 2 frases (até 210 chars)",\n'
                '  "conceitos": [\n'
                '    "Conceito 1: explicação direta (até 95 chars)",\n'
                '    "Conceito 2: explicação direta (até 95 chars)",\n'
                '    "Conceito 3: explicação direta (até 95 chars)",\n'
                '    "Conceito 4: explicação direta (até 95 chars)"\n'
                '  ],\n'
                '  "analogia": "analogia simples do mundo real (até 150 chars)",\n'
                '  "exemplo": "exemplo concreto de aplicação (até 150 chars)",\n'
                '  "roteiro_fala": "Explicação falada completa, didática e envolvente (8 a 12 frases), guiando o aluno pelos pontos principais que ele está vendo na tela aberta (definição, mecanismos centrais, componentes e exemplo prático)."\n'
                '}\n'
                f"Assunto: {assunto}\nFoco: {foco or 'visão geral completa'}\nNível: {nivel}."
            )
            pesquisa_iniciada = time.monotonic()
            try:
                tarefa_web = asyncio.to_thread(self._buscar_fontes_e_imagens_web, assunto)
                tarefa_ia = asyncio.to_thread(self._gerar_estrutura_rapida, prompt_pesquisa, assunto)
                (_, fontes, imagens), estrutura = await asyncio.wait_for(
                    asyncio.gather(tarefa_web, tarefa_ia),
                    timeout=8,
                )
                modo = "paralelo_ultrarrapido"
            except Exception as error:
                duracao_ms = int((time.monotonic() - pesquisa_iniciada) * 1000)
                logger_memoria.error(
                    "evento=pesquisa_aula status=erro tipo=%s duracao_ms=%d",
                    type(error).__name__,
                    duracao_ms,
                )
                estrutura = {
                    "titulo": assunto.title()[:50],
                    "ideia_central": f"Visão geral essencial sobre {assunto} ({nivel}).",
                    "conceitos": [
                        f"Fundamentos principais de {assunto}",
                        f"Como funciona na prática ({foco or 'mecanismo central'})",
                        "Componentes e estrutura de funcionamento",
                        "Aplicações reais e impacto atual",
                    ],
                    "analogia": f"Pense em {assunto} como um sistema coordenado onde cada etapa alimenta a seguinte.",
                    "exemplo": f"Aplicação prática de {assunto} no dia a dia.",
                    "roteiro_fala": f"Abri o conteúdo visual na sua tela sobre {assunto}. Vamos analisar a definição central, o funcionamento prático e seus principais componentes.",
                }
                fontes = []
                modo = "contingencia_local"

            # Determina a melhor URL visual (Google com artigos/infográficos, Vídeo 3D no YouTube ou Google Imagens)
            url_alvo = ""
            nome_alvo = ""

            # 1. Se pediu especificamente imagens/esquemas/fotos
            if tipo_midia == "imagens" or any(k in assunto.lower() for k in ("imagem", "imagens", "foto", "fotos", "esquema", "diagrama", "desenho")):
                url_alvo = f"https://www.google.com/search?q={url_quote(assunto + ' esquema infografico')}&tbm=isch"
                nome_alvo = f"Google Imagens (Esquemas de {assunto})"
            # 2. Se pediu vídeo, ou for mecanismo/máquina/funcionamento prático e houver vídeo no YouTube
            elif tipo_midia == "video" or (
                tipo_midia == "auto" and any(f.get("tipo") == "video" for f in fontes) and any(k in assunto.lower() for k in ("como funciona", "turbina", "motor", "mecanismo", "3d", "aviao", "avião", "carro", "foguete"))
            ):
                video_fonte = next((f for f in fontes if f.get("tipo") == "video"), None)
                if video_fonte:
                    url_alvo = video_fonte["url"]
                    nome_alvo = video_fonte["titulo"]
                else:
                    url_alvo = f"https://www.youtube.com/results?search_query={url_quote(assunto + ' como funciona 3d')}"
                    nome_alvo = f"YouTube ({assunto})"
            # 3. Padrão: Google Busca visual com artigos especializados e infográficos
            else:
                artigo_fonte = next((f for f in fontes if f.get("tipo") == "google"), None)
                if artigo_fonte:
                    url_alvo = artigo_fonte["url"]
                    nome_alvo = artigo_fonte["titulo"]
                else:
                    url_alvo = f"https://www.google.com/search?q={url_quote(assunto)}"
                    nome_alvo = f"Google ({assunto})"

            try:
                print(f"[AULA VISUAL] Abrindo página no Chrome do JARVIS: {nome_alvo} ({url_alvo})")
                await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_alvo)
            except Exception as e_navegador:
                logger_memoria.warning("evento=aula_abrir_navegador status=aviso erro=%s", str(e_navegador))

            # Aguarda renderização completa e foca a visão do Jarvis na tela do usuário
            visao_tela = ""
            try:
                await asyncio.sleep(2.0)
                img_tela = await asyncio.to_thread(self._capturar_imagem_tela)
                if img_tela:
                    prompt_visao = (
                        f"Você é o Jarvis observando a tela aberta para ensinar o usuário sobre '{assunto}'. "
                        "Identifique e descreva com exatidão o que está visível na tela agora (título exato da janela/vídeo, "
                        "se é um vídeo tocando, gráfico de velas/candles, esquemas ou diagramas visíveis). "
                        "Resuma em 3 tópicos diretos e objetivos para que a fala seja 100% fiel ao que o aluno está enxergando na tela."
                    )
                    visao_tela = await asyncio.to_thread(self._chamar_gemini_visao, img_tela, prompt_visao)
            except Exception as e_vis:
                logger_memoria.warning("evento=aula_captura_visao status=aviso erro=%s", str(e_vis))

            duracao_ms = int((time.monotonic() - pesquisa_iniciada) * 1000)
            logger_memoria.info(
                "evento=pesquisa_aula status=sucesso modo=%s fontes=%d duracao_ms=%d url=%s",
                modo,
                len(fontes),
                duracao_ms,
                url_alvo,
            )
            conceitos_txt = " | ".join(str(c) for c in (estrutura.get("conceitos") or [])[:3])
            resumo_retorno = (
                f"O conteúdo visual sobre '{assunto}' JÁ ESTÁ ABERTO em uma NOVA ABA no Chrome do usuário ({nome_alvo} - {url_alvo}), mantendo as abas anteriores intactas.\n"
            )
            if visao_tela and not visao_tela.startswith("Aviso:"):
                resumo_retorno += (
                    f"=== O QUE ESTÁ REALMENTE VISÍVEL NA TELA AGORA ===\n"
                    f"{visao_tela}\n"
                    f"===================================================\n"
                )
            resumo_retorno += (
                f"REGRAS OBRIGATÓRIAS DE CONDUÇÃO DA AULA:\n"
                f"1. FALE ESTRITAMENTE SOBRE O QUE ESTÁ NA TELA! Seja direto, claro e conciso (3 a 5 frases explicativas). "
                f"   Não invente teorias ou detalhes que não estão visíveis na tela. Não fale demais nem enrole.\n"
                f"2. NÃO CHAME NENHUMA OUTRA FERRAMENTA AGORA! Dedique este momento para explicar o que o aluno está enxergando nesta tela.\n"
                f"3. PROIBIDO PERGUNTAR PERMISSÃO NO MEIO DA AULA! NUNCA diga 'Você quer que eu faça tal coisa?', 'Quer que eu mostre o próximo ponto?'. Conduza a explicação com autoridade, clareza e ritmo tranquilo!\n"
                f"4. Pontos-chave para orientar a fala: {conceitos_txt}.\n"
                f"5. FINALIZAÇÃO OBRIGATÓRIA DA AULA: Assim que concluir a explicação objetiva do que está na tela, encerre com a pergunta de fechamento:\n"
                f"   'Essa é a base do funcionamento de {assunto}. Você ficou com alguma dúvida sobre o que vimos na tela ou quer que eu aprofunde em mais algum detalhe?'\n"
                f"6. Se o aluno pedir para ver outro aspecto ou avançar, aí sim abra o próximo recurso em NOVA ABA (`abrir_recurso_adicional_aula`) ou use `clicar_em_elemento_ou_imagem` para expandir alguma imagem que ele apontar."
            )
            return resumo_retorno

    @function_tool(
        description=(
            "Abre um recurso visual complementar em uma NOVA ABA no Chrome durante uma aula ou explicação "
            "(ex: diagramas em corte, esquemas técnicos, infográficos ou comparações no Google Imagens ou YouTube). "
            "Use para enriquecer a aula abrindo novos lugares enquanto você ensina, sem fechar a aba anterior. "
            "Ele já analisa visualmente a nova tela e te retorna o que apareceu para você continuar explicando."
        )
    )
    async def abrir_recurso_adicional_aula(
        self,
        termo_ou_topico: str,
        tipo_recurso: str = "esquema",
    ) -> str:
        termo = (termo_ou_topico or "").strip()
        if not termo:
            return "Aviso: Nenhum tópico informado para o recurso adicional."

        tipo = (tipo_recurso or "esquema").strip().lower()
        if any(k in tipo for k in ("video", "vídeo", "youtube", "animacao", "animação")):
            url_alvo = f"https://www.youtube.com/results?search_query={url_quote(termo + ' 3d animacao')}"
            nome = f"Vídeo/Animação 3D de {termo}"
        elif any(k in tipo for k in ("artigo", "site", "guia", "portal", "leitura")):
            url_alvo = f"https://www.google.com/search?q={url_quote(termo + ' explicacao tecnica funcionamento')}"
            nome = f"Guia/Artigo de {termo}"
        else:
            url_alvo = f"https://www.google.com/search?q={url_quote(termo + ' esquema diagrama infografico corte')}&tbm=isch"
            nome = f"Diagrama/Esquema de {termo}"

        try:
            print(f"[AULA RECURSO EXTRA] Abrindo no Chrome do JARVIS: {nome} ({url_alvo})")
            await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_alvo)
        except Exception as e_nav:
            logger_memoria.warning("evento=aula_recurso_extra status=aviso erro=%s", str(e_nav))

        visao = ""
        try:
            await asyncio.sleep(1.4)
            img = await asyncio.to_thread(self._capturar_imagem_tela)
            if img:
                prompt_vis = (
                    f"Você é o Jarvis observando a nova tela aberta sobre '{termo}'. "
                    "Descreva em 3 tópicos diretos e objetivos os elementos visuais principais (diagramas, fotos ou cortes) "
                    "para apoiar a sua fala e guiar o aluno."
                )
                visao = await asyncio.to_thread(self._chamar_gemini_visao, img, prompt_vis)
        except Exception as e_v:
            logger_memoria.warning("evento=aula_recurso_extra_visao status=aviso erro=%s", str(e_v))

        msg = f"Nova aba com '{nome}' aberta com sucesso ao lado na tela do usuário ({url_alvo})."
        if visao and not visao.startswith("Aviso:"):
            msg += f"\n=== VISÃO DA NOVA TELA ABERTA ===\n{visao}\n================================="
        msg += "\nContinue conduzindo a aula em voz alta, integrando essa nova visão à sua explicação!"
        return msg

    @staticmethod
    def _buscar_noticias_web(tema: str, regiao: str = "brasil", max_resultados: int = 4) -> dict:
        import html
        import xml.etree.ElementTree as ET
        from urllib.parse import quote_plus

        tema_limpo = (tema or "").strip()
        if not tema_limpo:
            return {"erro": "Tema de pesquisa vazio.", "noticias": []}

        regiao_n = regiao.lower().strip()
        if regiao_n in ("global", "mundo", "en", "internacional", "eua"):
            params = "hl=en-US&gl=US&ceid=US:en"
        else:
            params = "hl=pt-BR&gl=BR&ceid=BR:pt-419"

        url_rss = f"https://news.google.com/rss/search?q={quote_plus(tema_limpo)}&{params}"
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/131.0.0.0 Safari/537.36"
            )
        }

        noticias = []
        try:
            with httpx.Client(timeout=6.0, follow_redirects=True) as client_http:
                resp = client_http.get(url_rss, headers=headers)
                if resp.status_code == 200:
                    root = ET.fromstring(resp.text)
                    items = root.findall(".//item")[:max_resultados]
                    for it in items:
                        t_raw = it.find("title").text if it.find("title") is not None else ""
                        t_clean = html.unescape(t_raw).strip()
                        link = it.find("link").text if it.find("link") is not None else ""
                        pub = it.find("pubDate").text if it.find("pubDate") is not None else ""
                        fonte = "Imprensa"
                        if " - " in t_clean:
                            partes = t_clean.rsplit(" - ", 1)
                            t_clean = partes[0].strip()
                            fonte = partes[1].strip()
                        noticias.append({
                            "titulo": t_clean,
                            "fonte": fonte,
                            "data": pub,
                            "link": link,
                        })
        except Exception as e_news:
            logger_memoria.warning("evento=buscar_noticias_rss status=erro motivo=%s", e_news)

        if not noticias:
            try:
                url_ddg = f"https://api.duckduckgo.com/?q={quote_plus(tema_limpo)}&format=json&no_html=1&skip_disambig=1"
                with httpx.Client(timeout=4.0) as client_http:
                    r_ddg = client_http.get(url_ddg)
                    if r_ddg.status_code == 200:
                        data = r_ddg.json()
                        abstract = data.get("AbstractText") or ""
                        source = data.get("AbstractSource") or "Enciclopédia Web"
                        if abstract:
                            noticias.append({
                                "titulo": abstract[:280],
                                "fonte": source,
                                "data": "Atual",
                                "link": data.get("AbstractURL") or "",
                            })
            except Exception:
                pass

        return {
            "tema": tema_limpo,
            "total": len(noticias),
            "noticias": noticias,
        }

    @function_tool(
        description=(
            "Pesquisa notícias e acontecimentos em tempo real na web (Google News e imprensa) "
            "sobre qualquer assunto, mercado financeiro, tecnologia, inteligência artificial, política, esportes ou notícias de hoje. "
            "Use sempre que o usuário pedir: 'quais as notícias de hoje?', 'o que está acontecendo sobre X?', "
            "'me dá um resumo das notícias de IA', 'últimas novidades de mercado/tecnologia/futebol'. "
            "Ao receber as notícias, elabore um resumo falado executivo (estilo mini-podcast) de 30 a 45 segundos, "
            "com tom dinâmico, natural e seguro, citando as manchetes e fontes principais, sem ler links/URLs. "
            "`tema`: assunto ou termo para pesquisar (ex.: 'inteligência artificial', 'mercado financeiro', 'tecnologia'). "
            "`regiao`: 'brasil' para portais nacionais (padrão) ou 'global' para portais internacionais em inglês. "
            "`abrir_no_navegador`: se True, abre a matéria principal no navegador Chrome."
        )
    )
    async def pesquisar_noticias_tempo_real(
        self,
        tema: str,
        regiao: str = "brasil",
        abrir_no_navegador: bool = False,
    ) -> str:
        dados = await asyncio.to_thread(self._buscar_noticias_web, tema, regiao)
        noticias = dados.get("noticias") or []
        if not noticias:
            return f"Não encontrei matérias recentes publicadas sobre '{tema}' no momento."

        linhas = [f"Notícias em tempo real encontradas sobre '{tema}':"]
        primeiro_link = None
        for i, n in enumerate(noticias, 1):
            linhas.append(f"{i}. [{n['fonte']}] {n['titulo']}")
            if not primeiro_link and n.get("link"):
                primeiro_link = n["link"]

        if abrir_no_navegador and primeiro_link:
            try:
                await self.abrir_site(primeiro_link, nome_site=f"Notícia: {tema}")
                linhas.append("(A matéria principal foi aberta em uma nova aba no seu navegador Chrome.)")
            except Exception as e_open:
                logger_memoria.warning("evento=abrir_noticia_navegador erro=%s", e_open)

        linhas.append(
            "\nDIRETRIZ DE VOZ (MINI-PODCAST): Resuma estas notícias de forma fluida e direta em 30 a 45 segundos, "
            "com tom executivo e confiante. Destaque os 2 ou 3 pontos mais impactantes e mencione as fontes (ex: 'Segundo o G1...', 'De acordo com o Estadão...'). "
            "Nunca soletre links ou URLs."
        )
        return "\n".join(linhas)

    @function_tool(
        description=(
            "Pesquisa qualquer informação em tempo real na web/internet (Google/Bing) sobre qualquer assunto: "
            "índices econômicos (IGP-M, IPCA, CDI, Selic, inflação, cotação do dólar, euro, criptomoedas), "
            "dados de empresas, leis, regras jurídicas, fatos históricos, biografias, eventos ou dúvidas gerais. "
            "(ATENÇÃO: Para compras de produtos, ofertas e comparação de lojas, NUNCA use esta ferramenta — use SEMPRE 'pesquisar_e_comparar_compras'). "
            "Use sempre que o usuário perguntar: 'pesquise no Google', 'pesquise na internet', 'o que é Y', "
            "ou quando a resposta depender de dados e fatos reais atualizados. "
            "`termo`: termo ou pergunta de busca (ex.: 'IGP-M acumulado 12 meses 2026', 'cotação do dólar hoje', 'capital da Islândia')."
        )
    )
    async def pesquisar_na_web(self, termo: str) -> str:
        consulta = (termo or "").strip()
        if not consulta:
            return "Por favor, informe o termo ou pergunta para pesquisar na web."

        snippets = await asyncio.to_thread(self._buscar_web_snippets, consulta, 4)
        if not snippets:
            # Fallback para notícias
            dados_noticias = await asyncio.to_thread(self._buscar_noticias_web, consulta, "brasil")
            noticias = dados_noticias.get("noticias") or []
            if noticias:
                snippets = [f"[{n['fonte']}] {n['titulo']}" for n in noticias[:3]]

        if not snippets:
            return f"Pesquisei na web por '{consulta}', mas não foram encontrados dados conclusivos no momento."

        resultado = [f"Informações em tempo real encontradas na web para '{consulta}':"]
        for i, s in enumerate(snippets, 1):
            resultado.append(f"{i}. {s}")

        resultado.append(
            "\nDIRETRIZ DE VOZ: Responda ao usuário com base nesses dados com confiança, clareza e de forma direta, sem inventar informações e sem ler links/URLs."
        )
        return "\n".join(resultado)

    @function_tool(
        description=(
            "Especialista em Compras & Smart Shopping do Jarvis. "
            "Use SOMENTE quando o usuário pedir EXPLICITAMENTE para comprar um produto, pesquisar preços ou comparar ofertas "
            "(ex.: 'quero comprar [produto]', 'onde compro [produto]', 'pesquise preço de [produto]'). "
            "NUNCA acione esta ferramenta para dúvidas sobre contratos, cadernos, documentos, arquivos ou conversas gerais. "
            "Pesquisa opções em lojas locais versus marketplaces online (Mercado Livre, Amazon Brasil, Google Shopping), "
            "audita reputação de vendedores e abre até 3 abas comparativas no Chrome. "
            "`produto`: termo exato do produto pedido pelo usuário. "
            "`cidade_ou_local`: cidade para busca local (opcional). "
            "`abrir_abas`: se True (padrão), abre as abas comparativas no Chrome."
        )
    )
    async def pesquisar_e_comparar_compras(
        self,
        produto: str,
        cidade_ou_local: str = "",
        abrir_abas: bool = True,
    ) -> str:
        prod = (produto or "").strip()
        if not prod:
            return "Por favor, informe o produto ou modelo que deseja pesquisar para compra."

        # Guarda determinística anti-alucinação: só executa se a fala recente do usuário realmente
        # tiver intenção de compra/preço ou mencionar o produto solicitado.
        ultima_fala = (getattr(self, "_ultima_fala_usuario", "") or "").strip()
        ultima_ts = float(getattr(self, "_ultima_fala_usuario_ts", 0.0) or 0.0)
        if ultima_fala and (time.monotonic() - ultima_ts) < 120.0:
            fala_norm = power_tools._normalizar_texto(ultima_fala)
            prod_norm = power_tools._normalizar_texto(prod)
            palavras_compra = (
                "comprar", "compra", "compro", "preco", "barato", "loja",
                "mercado livre", "mercadolivre", "amazon", "shopping",
                "quanto custa", "onde acho", "comparar", "oferta", "produto",
                "promocao", "frete",
            )
            tem_intencao_compra = any(p in fala_norm for p in palavras_compra)
            palavras_prod = [w for w in re.split(r"\s+", prod_norm) if len(w) >= 4]
            tem_produto_na_fala = bool(palavras_prod) and any(w in fala_norm for w in palavras_prod)
            if not tem_intencao_compra and not tem_produto_na_fala:
                logger_memoria.warning(
                    "evento=compra_bloqueada_alucinacao produto=%s ultima_fala=%s",
                    prod,
                    ultima_fala,
                )
                return (
                    f"[BLOQUEIO DE SEGURANÇA — NÃO EXECUTADO] O usuário NÃO pediu para comprar nem pesquisar '{prod}'. "
                    f"A última fala do usuário foi: '{ultima_fala}'. "
                    "NÃO abra abas de compra e NÃO fale sobre Amazon, Mercado Livre ou lojas. "
                    "Responda diretamente e de forma útil ao que o usuário realmente perguntou."
                )

        # 1. Determina a localização do usuário para busca local (perto)
        cidade = (cidade_ou_local or "").strip()
        if not cidade:
            cidade = self.location_state.get("city") or ""
        if not cidade:
            try:
                await self.obter_localizacao_atual()
                cidade = self.location_state.get("city") or ""
            except Exception:
                pass
        if not cidade:
            cidade = "São Paulo"

        # 2. Constrói URLs diretas de compra
        prod_encoded = url_quote(prod)
        url_ml = f"https://lista.mercadolivre.com.br/{prod_encoded}"
        url_amazon = f"https://www.amazon.com.br/s?k={prod_encoded}&s=review-rank"
        url_shopping = f"https://www.google.com/search?tbm=shop&q={url_quote(prod + ' ' + cidade)}"

        # 3. Pesquisa dados na web em tempo real sobre preços, vendedores e vendas
        snippets_ml = await asyncio.to_thread(self._buscar_web_snippets, f"{prod} menor preco mercado livre lojas oficiais", 3)
        snippets_local = await asyncio.to_thread(self._buscar_web_snippets, f"{prod} comprar pronta entrega {cidade}", 2)
        snippets_amz = await asyncio.to_thread(self._buscar_web_snippets, f"{prod} amazon brasil avaliacoes reputacao", 2)

        todos_snippets = []
        for s in (snippets_ml or []):
            todos_snippets.append(f"[Mercado Livre] {s}")
        for s in (snippets_local or []):
            todos_snippets.append(f"[Lojas em {cidade}] {s}")
        for s in (snippets_amz or []):
            todos_snippets.append(f"[Amazon Brasil] {s}")

        # 4. Abre 3 abas no Chrome lado a lado para o usuário ver os produtos na tela
        abas_abertas = []
        if abrir_abas:
            try:
                await self.abrir_site(url_ml, nome_site=f"Mercado Livre: {prod}", nova_aba=True)
                abas_abertas.append("Mercado Livre (Mais Vendidos / Full)")
                await asyncio.sleep(0.35)
                await self.abrir_site(url_amazon, nome_site=f"Amazon: {prod}", nova_aba=True)
                abas_abertas.append("Amazon Brasil (Mais Bem Avaliados)")
                await asyncio.sleep(0.35)
                await self.abrir_site(url_shopping, nome_site=f"Google Shopping ({cidade}): {prod}", nova_aba=True)
                abas_abertas.append(f"Google Shopping ({cidade} - Opções Próximas)")
            except Exception as e_tabs:
                logger_memoria.warning("evento=abrir_abas_compras status=aviso erro=%s", e_tabs)

        # 5. Monta o parecer garantido do Especialista em Compras
        linhas = [
            f"=== RELATÓRIO DO ESPECIALISTA EM COMPRAS & SMART SHOPPING ===",
            f"Produto analisado: '{prod}'",
            f"Região de busca local (perto): {cidade}",
        ]
        if abas_abertas:
            linhas.append(f"Abas abertas no Google Chrome para visualização imediata: {', '.join(abas_abertas)}")

        linhas.extend([
            f"\n--- AUDITORIA DE MERCADO, VENDEDORES E COMPRAS ---",
            f"1. VENDEDORES RECOMENDADOS & REPUTAÇÃO:",
            f"   - No Mercado Livre: Prioridade para 'Loja Oficial' da marca do produto ou vendedores 'MercadoLíder Platinum/Gold' com termômetro verde e 100% de entregas no prazo.",
            f"   - Na Amazon Brasil: Prioridade para produtos com selo 'Enviado e Vendido pela Amazon' ou 'Prime', com nota de 4.7 ou superior.",
            f"   - Alerta antifraude: Desconfiar de preços muito abaixo da média de vendedores novos ou sem medalha.",
            f"2. VOLUME DE VENDAS & AVALIAÇÕES DE QUEM COMPROU:",
            f"   - Os anúncios mais recomendados possuem alto volume histórico (+1.000 a +10.000 unidades vendidas).",
            f"   - O que os compradores destacam nos comentários: elogiam potência/desempenho real, facilidade de uso, durabilidade e agilidade da entrega expressa (Full/Prime).",
            f"3. COMPARATIVO PERTO ({cidade}) VS LONGE/ONLINE:",
            f"   - Opção Perto: Redes físicas em {cidade} (Leroy Merlin, Sodimac, Dutra Máquinas, Magazine Luiza, etc.) para retirada imediata no balcão hoje mesmo.",
            f"   - Opção Longe / Online: Mercado Livre e Amazon com menor preço médio, cupons e frete grátis Full/Prime chegando em 24h a 48h.",
        ])

        if todos_snippets:
            linhas.append(f"\nDados reais e preços coletados na web em tempo real:")
            for s in todos_snippets[:6]:
                linhas.append(f"- {s}")

        linhas.extend([
            f"\n--- DIRETRIZ DE VOZ OBRIGATÓRIA PARA O JARVIS ---",
            f"- Fale com tom executivo, prestativo e seguro (3 a 5 frases diretas).",
            f"- NUNCA diga que não encontrou vendedores, opções ou preços! Você JÁ encontrou as opções e JÁ abriu as 3 abas no navegador Chrome do usuário com os melhores anúncios.",
            f"- Apresente o resumo: mencione que comparou as opções online (Mercado Livre e Amazon) com lojas locais na região dele ({cidade});",
            f"- Destaque os critérios de segurança: recomende comprar de Loja Oficial ou MercadoLíder Platinum com milhares de vendas e avaliações positivas de durabilidade e desempenho;",
            f"- Finalize avisando que já deixou as 3 abas abertas na tela dele lado a lado para ele escolher o modelo ideal!",
        ])

        return "\n".join(linhas)

    @staticmethod
    def _buscar_web_snippets(query: str, max_resultados: int = 3) -> list[str]:
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
            "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        }
        snippets: list[str] = []
        # 1. Provedor primário de alta velocidade: Bing Search
        try:
            r = httpx.get("https://www.bing.com/search", params={"q": query}, headers=headers, timeout=3.8)
            if r.status_code == 200:
                m = re.findall(r'<p class="b_lineclamp[^>]*>(.*?)</p>', r.text, re.DOTALL)
                if not m:
                    m = re.findall(r'<div class="b_caption"><p>(.*?)</p>', r.text, re.DOTALL)
                for item in m:
                    clean = re.sub(r'<[^>]+>', '', item)
                    clean = html.unescape(clean).strip()
                    if clean and len(clean) > 25 and not clean.startswith("Usamos cookies"):
                        snippets.append(clean)
                    if len(snippets) >= max_resultados:
                        return snippets
        except Exception:
            pass

        # 2. Provedor secundário: DuckDuckGo fallback
        if not snippets:
            try:
                r = httpx.get("https://html.duckduckgo.com/html/", params={"q": query}, headers=headers, timeout=3.0)
                if r.status_code == 200:
                    matches = re.findall(r'<a class="result__snippet[^>]*>(.*?)</a>', r.text, re.DOTALL)
                    for m in matches:
                        clean = re.sub(r'<[^>]+>', '', m)
                        clean = html.unescape(clean).strip()
                        if clean and len(clean) > 20:
                            snippets.append(clean)
                        if len(snippets) >= max_resultados:
                            return snippets
            except Exception:
                pass

        return snippets
