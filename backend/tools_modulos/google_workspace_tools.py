"""Ferramentas do Google Workspace (Drive, Docs, Sheets, Slides, Calendar e Photos) extraídas de agent.py."""

import asyncio
import json
import logging
import os
import re
import time
import uuid

from livekit.agents import function_tool
from PIL import Image

import jarvis_web_agent
from google_workspace import GoogleWorkspaceError, google_workspace
from modelos_config import MODELO_PESQUISA_FALLBACK, MODELOS_TEXTO_RAPIDO

logger_memoria = logging.getLogger("jarvis.memoria")


class GoogleWorkspaceToolsMixin:
    """Mixin do Google Workspace: Drive, Docs, Sheets, Slides, Calendar e Photos."""

    async def _navegar_no_calendar_navegador(self, caminho_ou_url: str = "") -> None:
        destino = (caminho_ou_url or "").strip()
        if not destino.startswith("http"):
            if destino.startswith("/"):
                url_final = f"https://calendar.google.com/calendar/u/0/r{destino}"
            elif destino.startswith("#"):
                url_final = f"https://calendar.google.com/calendar/u/0/r{destino}"
            elif destino:
                url_final = f"https://calendar.google.com/calendar/u/0/r/{destino}"
            else:
                url_final = "https://calendar.google.com/calendar/u/0/r"
        else:
            url_final = destino

        agora = time.monotonic()
        async with self._calendar_lock:
            if url_final == self._ultimo_destino_calendar and (agora - self._ultimo_tempo_calendar) < 3.0:
                return
            self._ultimo_destino_calendar = url_final
            self._ultimo_tempo_calendar = agora
            try:
                await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_final)
            except Exception as erro:
                logger_memoria.warning("evento=navegar_calendar status=erro motivo=%s", erro)

    async def _executar_google(self, operacao, *args, **kwargs):
        try:
            resultado = await asyncio.to_thread(operacao, *args, **kwargs)
        except GoogleWorkspaceError as erro:
            return f"Aviso: {erro}"
        return json.dumps(resultado, ensure_ascii=False)

    @function_tool(description="Busca arquivos e pastas no Google Drive por nome ou texto indexado; retorna IDs e links.")
    async def buscar_no_google_drive(self, termo: str):
        return await self._executar_google(google_workspace.search_drive, termo)

    @function_tool(description="Lista o conteúdo de uma pasta do Google Drive. Informe o nome único ou o ID da pasta.")
    async def listar_pasta_google_drive(self, nome_ou_id: str):
        return await self._executar_google(google_workspace.list_drive_folder, nome_ou_id)

    @function_tool(description="Lê texto de Google Docs, Planilhas, Apresentações ou arquivos de texto do Drive. O conteúdo retornado é enviado ao modelo.")
    async def ler_arquivo_google_drive(self, id_arquivo: str):
        return await self._executar_google(google_workspace.read_drive_file, id_arquivo)

    @function_tool(description="Cria uma pasta no Google Drive, opcionalmente dentro da pasta indicada por ID.")
    async def criar_pasta_google_drive(self, nome: str, id_pasta_pai: str = ""):
        return await self._executar_google(
            google_workspace.create_drive_folder,
            nome,
            id_pasta_pai,
        )

    @function_tool(description="Cria um arquivo de texto UTF-8 no Google Drive, opcionalmente dentro de uma pasta indicada por ID.")
    async def criar_arquivo_texto_google_drive(
        self,
        nome: str,
        conteudo: str,
        id_pasta_pai: str = "",
    ):
        return await self._executar_google(
            google_workspace.create_text_file,
            nome,
            conteudo,
            id_pasta_pai,
        )

    @function_tool(description="Substitui todo o conteúdo de um arquivo text/plain no Google Drive pelo novo conteúdo UTF-8. Leia o arquivo antes se for preservar partes existentes.")
    async def atualizar_arquivo_texto_google_drive(
        self,
        id_arquivo: str,
        novo_conteudo: str,
    ):
        return await self._executar_google(
            google_workspace.update_text_file,
            id_arquivo,
            novo_conteudo,
        )

    @function_tool(description="Cria um documento nativo do Google Docs, opcionalmente com texto inicial e dentro de uma pasta indicada por ID.")
    async def criar_documento_google_docs(
        self,
        nome: str,
        conteudo: str = "",
        id_pasta_pai: str = "",
    ):
        return await self._executar_google(
            google_workspace.create_google_doc,
            nome,
            conteudo,
            id_pasta_pai,
        )

    @function_tool(description="Cria uma Planilha Google com título e dados iniciais opcionais. Informe os dados como JSON de matriz, por exemplo [[\"Nome\",\"Valor\"],[\"Ana\",12]]. Pode escolher uma pasta de destino.")
    async def criar_planilha_google_sheets(
        self,
        nome: str,
        dados_json: str = "[]",
        id_pasta_pai: str = "",
    ):
        return await self._executar_google(
            google_workspace.create_google_sheet,
            nome,
            dados_json,
            id_pasta_pai,
        )

    @function_tool(description="Lê valores de uma Planilha Google por NOME (ex.: 'Gastos', 'Controle') ou por ID, e intervalo A1; por padrão, lê A:Z.")
    async def ler_planilha_google_sheets(
        self,
        nome_ou_id_planilha: str,
        intervalo_a1: str = "A:Z",
    ):
        return await self._executar_google(
            google_workspace.read_google_sheet,
            nome_ou_id_planilha,
            intervalo_a1,
        )

    @function_tool(description="Atualiza células de uma Planilha Google por NOME ou ID e intervalo A1. Os novos dados devem ser JSON de matriz, como [[\"Ana\",12]]. Células fora do intervalo não são alteradas.")
    async def atualizar_planilha_google_sheets(
        self,
        nome_ou_id_planilha: str,
        intervalo_a1: str,
        dados_json: str,
    ):
        return await self._executar_google(
            google_workspace.update_google_sheet,
            nome_ou_id_planilha,
            intervalo_a1,
            dados_json,
        )

    @function_tool(description="Acrescenta linhas ao fim da tabela indicada em uma Planilha Google por NOME ou ID.")
    async def acrescentar_linhas_google_sheets(
        self,
        nome_ou_id_planilha: str,
        intervalo_a1: str,
        dados_json: str,
    ):
        return await self._executar_google(
            google_workspace.append_google_sheet,
            nome_ou_id_planilha,
            intervalo_a1,
            dados_json,
        )

    @function_tool(description="Limpa os valores de um intervalo A1 de uma Planilha Google por NOME ou ID sem remover a estrutura das células.")
    async def limpar_intervalo_google_sheets(
        self,
        nome_ou_id_planilha: str,
        intervalo_a1: str,
    ):
        return await self._executar_google(
            google_workspace.clear_google_sheet,
            nome_ou_id_planilha,
            intervalo_a1,
        )

    @function_tool(description="Executa operações batchUpdate da API Google Sheets para alterar estrutura, formatação, abas, células e outros elementos avançados por NOME ou ID.")
    async def executar_operacoes_google_sheets(
        self,
        nome_ou_id_planilha: str,
        operacoes_json: str,
    ):
        return await self._executar_google(
            google_workspace.batch_update_google_sheet,
            nome_ou_id_planilha,
            operacoes_json,
        )

    @function_tool(
        description=(
            "Consulta, lê ou adiciona linhas em qualquer Planilha Google usando linguagem natural por voz! "
            "Você pode informar o NOME da planilha (ex.: 'Gastos', 'Controle', 'Clientes') ou o ID. "
            "Para ler: `acao='ler'`, opcionalmente passando em `dados_ou_pergunta` o que deseja saber (ex.: 'quanto foi gasto com mercado?'). "
            "Para adicionar linha: `acao='adicionar_linha'`, informando em `dados_ou_pergunta` os valores separados por vírgula (ex.: '19/10/2026, Almoço, 45.00')."
        )
    )
    async def consultar_e_adicionar_em_planilha(
        self,
        nome_ou_id_planilha: str,
        acao: str = "ler",
        dados_ou_pergunta: str = "",
        intervalo_a1: str = "A:Z",
    ):
        nome_limpo = (nome_ou_id_planilha or "").strip()
        if not nome_limpo:
            return "Aviso: informe o nome ou o ID da planilha."

        acao_l = (acao or "ler").strip().lower()
        if acao_l in {"adicionar", "adicionar_linha", "acrescentar", "inserir", "anotar", "gravar", "append"}:
            linha_str = (dados_ou_pergunta or "").strip()
            if not linha_str:
                return "Aviso: informe os valores que deseja adicionar na planilha, separados por vírgula."
            partes = [p.strip() for p in re.split(r"[,;]\s*", linha_str)]
            valores_json = json.dumps([partes], ensure_ascii=False)
            res = await self._executar_google(google_workspace.append_google_sheet, nome_limpo, intervalo_a1, valores_json)
            return f"Linha adicionada com sucesso na planilha '{nome_limpo}': {partes}. Detalhes: {res}"

        # Ação de leitura
        res_leitura = await asyncio.to_thread(google_workspace.read_google_sheet, nome_limpo, intervalo_a1)
        linhas = res_leitura.get("valores") or []
        if not linhas:
            return f"A planilha '{nome_limpo}' está vazia no intervalo {intervalo_a1}."

        tabela_texto = "\n".join(["\t".join(str(c) for c in linha) for linha in linhas[:100]])
        pergunta = (dados_ou_pergunta or "").strip()

        if pergunta and os.environ.get("GOOGLE_API_KEY"):
            prompt = (
                f"Você é o assistente inteligente Jarvis. Com base na tabela da Planilha Google '{nome_limpo}', responda à dúvida do usuário de forma direta e precisa.\n"
                f"Dúvida: '{pergunta}'\n\n"
                f"Dados da Planilha ({len(linhas)} linhas):\n{tabela_texto[:30000]}"
            )
            client = self._obter_genai_client()
            for m in (MODELO_PESQUISA_FALLBACK, *MODELOS_TEXTO_RAPIDO[:2]):
                try:
                    resp = await asyncio.to_thread(client.models.generate_content, model=m, contents=prompt)
                    if resp and resp.text:
                        return f"Planilha '{nome_limpo}':\n{resp.text.strip()}"
                except Exception:
                    continue

        return json.dumps({
            "planilha": nome_limpo,
            "total_linhas": len(linhas),
            "cabecalho": linhas[0] if linhas else [],
            "primeiras_linhas": linhas[:12],
        }, ensure_ascii=False)

    @function_tool(description="Cria uma Apresentação Google com o nome indicado, opcionalmente em uma pasta do Drive.")
    async def criar_apresentacao_google_slides(
        self,
        nome: str,
        id_pasta_pai: str = "",
    ):
        return await self._executar_google(
            google_workspace.create_google_slides,
            nome,
            id_pasta_pai,
        )

    @function_tool(description="Lê a estrutura e os textos de uma Apresentação Google pelo ID.")
    async def ler_apresentacao_google_slides(self, id_apresentacao: str):
        return await self._executar_google(
            google_workspace.read_google_slides,
            id_apresentacao,
        )

    @function_tool(description="Adiciona um novo slide em branco e, opcionalmente, insere texto nele.")
    async def adicionar_slide_google_slides(
        self,
        id_apresentacao: str,
        texto: str = "",
    ):
        return await self._executar_google(
            google_workspace.add_google_slide,
            id_apresentacao,
            texto,
        )

    @function_tool(description="Substitui todas as ocorrências exatas de um texto em uma Apresentação Google.")
    async def substituir_texto_google_slides(
        self,
        id_apresentacao: str,
        texto_atual: str,
        texto_novo: str,
    ):
        return await self._executar_google(
            google_workspace.replace_google_slides_text,
            id_apresentacao,
            texto_atual,
            texto_novo,
        )

    @function_tool(description="Remove permanentemente um slide de uma Apresentação Google usando o ID do slide. Leia a apresentação antes para identificar o ID correto.")
    async def excluir_slide_google_slides(
        self,
        id_apresentacao: str,
        id_slide: str,
    ):
        return await self._executar_google(
            google_workspace.delete_google_slide,
            id_apresentacao,
            id_slide,
        )

    @function_tool(description="Executa operações batchUpdate da API Google Slides para alterar layout, formatação, elementos, slides e outros componentes. Envie uma lista JSON de objetos de operação da API.")
    async def executar_operacoes_google_slides(
        self,
        id_apresentacao: str,
        operacoes_json: str,
    ):
        return await self._executar_google(
            google_workspace.batch_update_google_slides,
            id_apresentacao,
            operacoes_json,
        )

    @function_tool(
        description=(
            "Inicia uma sessão oficial do Google Photos Picker e ABRE AUTOMATICAMENTE a janela/aba do seletor do Google Fotos na tela do usuário "
            "para que ele escolha as fotos ou vídeos que deseja compartilhar com o Jarvis."
        )
    )
    async def iniciar_selecao_google_photos(self):
        try:
            resultado = await asyncio.to_thread(google_workspace.create_photos_picker_session)
        except GoogleWorkspaceError as erro:
            return f"Aviso: {erro}"

        id_sessao = str(resultado.get("id_sessao") or "").strip()
        url_selecao = str(resultado.get("url_selecao") or "").strip()
        if id_sessao:
            self._ultima_sessao_photos_id = id_sessao

        if url_selecao:
            print(f"[AÇÃO] O Jarvis está abrindo o seletor do Google Fotos no Chrome do JARVIS: {url_selecao}")
            try:
                res_pf = await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_selecao)
                resultado["aberto_no_navegador"] = bool(res_pf.get("ok"))
            except Exception as erro_nav:
                resultado["aberto_no_navegador"] = False
                resultado["aviso_navegador"] = str(erro_nav)

        resultado["instrucao"] = (
            "A janela do Google Photos Picker já foi aberta na tela do usuário. "
            "Peça para ele selecionar as fotos desejadas e clicar em Concluir. "
            "Não precisa ler o ID longo da sessão em voz alta."
        )
        return json.dumps(resultado, ensure_ascii=False)

    @function_tool(
        description=(
            "Consulta e baixa os itens escolhidos pelo usuário na sessão do Google Photos Picker. "
            "Se `id_sessao` não for informado ou for 'atual', usa automaticamente a última sessão aberta. "
            "Se `pasta_destino` for informada, já salva as fotos selecionadas diretamente nessa pasta do computador."
        )
    )
    async def listar_fotos_selecionadas_google_photos(
        self,
        id_sessao: str = "",
        pasta_destino: str = "Downloads",
    ):
        sessao_alvo = (id_sessao or "").strip()
        if not sessao_alvo or sessao_alvo.lower() in {"atual", "ultima", "última", "recente"}:
            sessao_alvo = getattr(self, "_ultima_sessao_photos_id", "")
        pasta_final = await asyncio.to_thread(self._resolver_pasta_destino_print, pasta_destino or "Downloads")
        return await self._executar_google(
            google_workspace.list_photos_picker_items,
            sessao_alvo,
            pasta_final,
        )

    @function_tool(
        description=(
            "Executa ações com as fotos/vídeos que o usuário acabou de selecionar no Google Photos Picker: "
            "- `acao='salvar'`: baixa e salva as fotos selecionadas na pasta escolhida (`pasta_destino`, ex.: 'Downloads', 'Área de Trabalho', 'pasta Viagem'). "
            "- `acao='email'`: anexa automaticamente as fotos selecionadas no rascunho de e-mail do Gmail na tela. "
            "- `acao='analisar'`: analisa visualmente a foto selecionada com IA (descreve a imagem, lê textos/comprovantes ou responde à `pergunta_ou_legenda`). "
            "- `acao='lousa'`: coloca a foto selecionada diretamente na Lousa interativa na tela."
        )
    )
    async def usar_fotos_selecionadas_google_photos(
        self,
        acao: str = "salvar",
        pasta_destino: str = "Downloads",
        pergunta_ou_legenda: str = "",
        id_sessao: str = "",
    ) -> str:
        import base64
        import io

        sessao_alvo = (id_sessao or "").strip()
        if not sessao_alvo or sessao_alvo.lower() in {"atual", "ultima", "última", "recente"}:
            sessao_alvo = getattr(self, "_ultima_sessao_photos_id", "")
        if not sessao_alvo:
            return "Aviso: Nenhuma sessão ativa do Google Photos encontrada. Peça para iniciar a seleção do Google Fotos primeiro."

        pasta_final = await asyncio.to_thread(self._resolver_pasta_destino_print, pasta_destino or "Downloads")
        try:
            dados = await asyncio.to_thread(
                google_workspace.list_photos_picker_items,
                sessao_alvo,
                pasta_final,
            )
        except GoogleWorkspaceError as erro:
            return f"Aviso: {erro}"

        if not dados.get("selecao_concluida"):
            return "Aviso: A seleção no Google Fotos ainda não foi concluída. Selecione as fotos na janela aberta e clique no botão 'Concluir'."

        itens = dados.get("itens") or []
        caminhos_locais = [str(it.get("caminho_local") or "") for it in itens if it.get("caminho_local") and os.path.isfile(str(it.get("caminho_local")))]
        if not caminhos_locais:
            return "Aviso: Não foi possível baixar os arquivos selecionados da sessão do Google Fotos."

        acao_norm = (acao or "salvar").strip().lower()

        # 1. Anexar no e-mail do Gmail
        if any(k in acao_norm for k in ("email", "e-mail", "anexar", "gmail")):
            self._rascunho_email["aberto"] = True
            nomes_anexados = []
            for cam in caminhos_locais:
                nome_arq = os.path.basename(cam)
                nomes_anexados.append(nome_arq)
                self._rascunho_email["anexos"].append(
                    {
                        "id": f"local-{uuid.uuid4().hex[:8]}",
                        "tipo": "local",
                        "nome": nome_arq,
                        "caminho_ou_id": cam,
                    }
                )
            await self._publicar_rascunho_email()
            return (
                f"{len(nomes_anexados)} foto(s) do Google Fotos baixada(s) e anexada(s) com SUCESSO ao rascunho de e-mail na tela: "
                + ", ".join(nomes_anexados)
            )

        # 2. Analisar visualmente com Gemini Vision
        if any(k in acao_norm for k in ("analis", "ler", "descrev", "ver", "olhar", "explicar")):
            prompt_visao = (
                pergunta_ou_legenda.strip()
                or "Descreva detalhadamente o que aparece nesta imagem e leia qualquer texto relevante visível."
            )

            def _analisar_primeira_foto() -> str:
                im = Image.open(caminhos_locais[0]).convert("RGB")
                return self._chamar_gemini_visao(im, prompt_visao)

            resposta_ia = await asyncio.to_thread(_analisar_primeira_foto)
            return f"Análise da foto '{os.path.basename(caminhos_locais[0])}' (salva em {pasta_final}):\n{resposta_ia}"

        # 3. Colocar na Lousa interativa
        if "lousa" in acao_norm or "quadro" in acao_norm:
            caminho_foto = os.path.abspath(caminhos_locais[0])
            url_foto = f"file:///{caminho_foto.replace(os.sep, '/')}"
            try:
                await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_foto)
            except Exception:
                pass
            return f"Foto '{os.path.basename(caminho_foto)}' aberta com SUCESSO na tela (e salva em {pasta_final})."

        # 4. Padrão: Salvar na pasta especificada
        nomes_salvos = ", ".join(os.path.basename(c) for c in caminhos_locais)
        return f"{len(caminhos_locais)} arquivo(s) do Google Fotos baixado(s) e salvo(s) com SUCESSO na pasta '{pasta_final}': {nomes_salvos}"

    @function_tool(description="Renomeia um arquivo ou pasta do Google Drive usando o ID.")
    async def renomear_item_google_drive(self, id_item: str, novo_nome: str):
        return await self._executar_google(
            google_workspace.rename_drive_item,
            id_item,
            novo_nome,
        )

    @function_tool(description="Move um arquivo ou pasta do Google Drive para outra pasta, informada pelo ID.")
    async def mover_item_google_drive(self, id_item: str, id_pasta_destino: str):
        return await self._executar_google(
            google_workspace.move_drive_item,
            id_item,
            id_pasta_destino,
        )

    @function_tool(
        description=(
            "Duplica ou cria uma cópia exata (deep copy) de qualquer arquivo no Google Drive (Google Docs com fotos, "
            "imagens e formatação completa, Planilhas, Slides, PDFs ou qualquer arquivo). "
            "Preserva 100% de todo o conteúdo original sem perda de imagens. "
            "Pode receber nome ou ID do arquivo, novo nome para a cópia e nome ou ID da pasta de destino."
        )
    )
    async def duplicar_item_google_drive(
        self,
        nome_ou_id_arquivo: str,
        novo_nome: str = "",
        pasta_destino: str = "",
    ):
        return await self._executar_google(
            google_workspace.copy_drive_item,
            nome_ou_id_arquivo,
            novo_nome,
            pasta_destino,
        )

    @function_tool(description="Substitui todas as ocorrências exatas de um trecho em um Google Docs, preservando o restante do documento.")
    async def substituir_trecho_google_docs(
        self,
        id_documento: str,
        texto_atual: str,
        texto_novo: str,
    ):
        return await self._executar_google(
            google_workspace.replace_google_doc_text,
            id_documento,
            texto_atual,
            texto_novo,
        )

    @function_tool(description="Envia um arquivo ou pasta do Google Drive para a lixeira; não apaga permanentemente.")
    async def enviar_item_google_drive_para_lixeira(self, id_item: str):
        return await self._executar_google(
            google_workspace.trash_drive_item,
            id_item,
        )

    @function_tool(
        description=(
            "Lista e busca eventos do Google Calendar. Suporta intervalo de datas "
            "(início e fim em formato ISO 8601 ou YYYY-MM-DD), busca por texto livre ('termo_busca'), "
            "e escolha da agenda ('id_agenda', padrão 'primary'). Sem início informado, lista os próximos eventos futuros."
        )
    )
    async def listar_eventos_google_calendar(
        self,
        inicio_iso: str = "",
        fim_iso: str = "",
        termo_busca: str = "",
        id_agenda: str = "primary",
        max_resultados: int = 50,
    ):
        return await self._executar_google(
            google_workspace.list_calendar_events,
            time_min=inicio_iso,
            time_max=fim_iso,
            calendar_id=id_agenda,
            query=termo_busca,
            max_results=max_resultados,
        )

    @function_tool(
        description="Obtém os detalhes completos de um evento específico do Google Calendar pelo ID (horários, descrição, localização, cor, participantes, link do Meet, recorrência)."
    )
    async def obter_detalhes_evento_google_calendar(
        self,
        id_evento: str,
        id_agenda: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.get_calendar_event,
            id_evento,
            id_agenda,
        )

    @function_tool(
        description=(
            "Cria um evento no Google Calendar com controle total: título, início (ISO 8601 ou YYYY-MM-DD), "
            "fim (opcional, assume 1 hora por padrão se omitido), descrição, localização, cor do evento "
            "(ex: 'Lavanda'/'azul claro', 'Sálvia'/'verde claro', 'Uva'/'roxo', 'Flamingo'/'rosa', 'Banana'/'amarelo', "
            "'Tangerina'/'laranja', 'Pavão'/'ciano', 'Grafite'/'cinza', 'Mirtilo'/'azul escuro', 'Manjericão'/'verde escuro', "
            "'Tomate'/'vermelho', ou IDs 1..11), participantes (e-mails separados por vírgula), "
            "link do Google Meet automático ('adicionar_google_meet=True'), evento de dia inteiro ('dia_inteiro=True'), "
            "recorrência ('diario', 'semanal', 'mensal') e lembretes em minutos."
        )
    )
    async def criar_evento_google_calendar(
        self,
        titulo: str,
        inicio_iso: str,
        fim_iso: str = "",
        descricao: str = "",
        localizacao: str = "",
        cor: str = "",
        participantes: str = "",
        adicionar_google_meet: bool = False,
        dia_inteiro: bool = False,
        recorrencia: str = "",
        lembrete_minutos: int = 0,
        id_agenda: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.create_calendar_event,
            summary=titulo,
            start_iso=inicio_iso,
            end_iso=fim_iso,
            description=descricao,
            location=localizacao,
            color=cor,
            attendees=participantes,
            create_meet_link=adicionar_google_meet,
            all_day=dia_inteiro,
            recurrence=recorrencia,
            reminder_minutes=lembrete_minutos,
            calendar_id=id_agenda,
        )

    @function_tool(
        description=(
            "Cria um evento no Google Calendar rapidamente a partir de linguagem natural livre. "
            "Exemplo: 'Almoço amanhã às 12h com a equipe no Centro' ou 'Consulta médica quinta às 14h'."
        )
    )
    async def criar_evento_rapido_google_calendar(
        self,
        texto: str,
        id_agenda: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.quick_add_calendar_event,
            text=texto,
            calendar_id=id_agenda,
        )

    @function_tool(
        description=(
            "Edita qualquer campo de um evento do Google Calendar identificado pelo ID: "
            "título, início, fim, descrição, localização, cor (nome da cor ou ID 1..11), "
            "e participantes. Campos não preenchidos permanecem inalterados."
        )
    )
    async def editar_evento_google_calendar(
        self,
        id_evento: str,
        titulo: str = "",
        descricao: str = "",
        inicio_iso: str = "",
        fim_iso: str = "",
        localizacao: str = "",
        cor: str = "",
        participantes: str = "",
        id_agenda: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.update_calendar_event,
            event_id=id_evento,
            summary=titulo,
            description=descricao,
            start_iso=inicio_iso,
            end_iso=fim_iso,
            location=localizacao,
            color=cor,
            attendees=participantes,
            calendar_id=id_agenda,
        )

    @function_tool(
        description=(
            "Altera especificamente a cor de um evento do Google Calendar. "
            "Cores disponíveis: Lavanda (1 - azul claro), Sálvia (2 - verde claro), "
            "Uva (3 - roxo), Flamingo (4 - rosa), Banana (5 - amarelo), Tangerina (6 - laranja), "
            "Pavão (7 - ciano), Grafite (8 - cinza), Mirtilo (9 - azul escuro), "
            "Manjericão (10 - verde escuro), Tomate (11 - vermelho)."
        )
    )
    async def alterar_cor_evento_google_calendar(
        self,
        id_evento: str,
        cor: str,
        id_agenda: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.change_event_color,
            event_id=id_evento,
            color=cor,
            calendar_id=id_agenda,
        )

    @function_tool(
        description=(
            "Altera a cor de uma agenda/calendário inteira no Google Calendar (na barra lateral de calendários). "
            "Aceita 'primary' (agenda principal) ou o ID da agenda secundária, e o nome da cor "
            "(ex: 'azul', 'verde', 'vermelho', 'laranja', 'roxo', 'amarelo', 'pavao', 'salvia', 'mirtilo', 'cacau', etc.), "
            "ID da paleta (1 a 24) ou código hexadecimal customizado ('#336699')."
        )
    )
    async def alterar_cor_agenda_google_calendar(
        self,
        id_agenda: str = "primary",
        cor: str = "",
        cor_fundo_hex: str = "",
        cor_texto_hex: str = "",
    ):
        return await self._executar_google(
            google_workspace.update_calendar_color,
            calendar_id=id_agenda,
            color=cor,
            background_color_hex=cor_fundo_hex,
            foreground_color_hex=cor_texto_hex,
        )

    @function_tool(
        description="Move um evento existente de uma agenda para outra no Google Calendar."
    )
    async def mover_evento_google_calendar(
        self,
        id_evento: str,
        id_agenda_destino: str,
        id_agenda_origem: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.move_calendar_event,
            event_id=id_evento,
            destination_calendar_id=id_agenda_destino,
            source_calendar_id=id_agenda_origem,
        )

    @function_tool(
        description="Responde a um convite de evento no Google Calendar. Opções de resposta: 'aceitar', 'recusar' ou 'talvez'."
    )
    async def responder_convite_google_calendar(
        self,
        id_evento: str,
        resposta: str,
        id_agenda: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.respond_calendar_event,
            event_id=id_evento,
            response_status=resposta,
            calendar_id=id_agenda,
        )

    @function_tool(
        description="Exclui permanentemente um evento do Google Calendar. Confirme o ID e a identidade do evento antes de chamar."
    )
    async def excluir_evento_google_calendar(
        self,
        id_evento: str,
        id_agenda: str = "primary",
    ):
        return await self._executar_google(
            google_workspace.delete_calendar_event,
            event_id=id_evento,
            calendar_id=id_agenda,
        )

    @function_tool(
        description="Lista todas as agendas (calendários) do usuário no Google Calendar, exibindo ID, nome, descrição, cor atual, fuso horário e permissões."
    )
    async def listar_agendas_google_calendar(self):
        return await self._executar_google(
            google_workspace.list_calendars,
        )

    @function_tool(
        description="Cria uma nova agenda secundária no Google Calendar (ex: 'Estudos', 'Trabalho', 'Saúde', 'Projetos') com descrição, fuso horário e cor opcional."
    )
    async def criar_agenda_google_calendar(
        self,
        nome: str,
        descricao: str = "",
        fuso_horario: str = "America/Sao_Paulo",
        cor: str = "",
    ):
        return await self._executar_google(
            google_workspace.create_calendar,
            summary=nome,
            description=descricao,
            timezone=fuso_horario,
            color=cor,
        )

    @function_tool(
        description="Edita os metadados de uma agenda no Google Calendar (nome/título, descrição ou fuso horário)."
    )
    async def editar_agenda_google_calendar(
        self,
        id_agenda: str,
        nome: str = "",
        descricao: str = "",
        fuso_horario: str = "",
    ):
        return await self._executar_google(
            google_workspace.update_calendar,
            calendar_id=id_agenda,
            summary=nome,
            description=descricao,
            timezone=fuso_horario,
        )

    @function_tool(
        description="Exclui permanentemente uma agenda secundária no Google Calendar. A agenda primária do usuário não pode ser excluída."
    )
    async def excluir_agenda_google_calendar(self, id_agenda: str):
        return await self._executar_google(
            google_workspace.delete_calendar,
            calendar_id=id_agenda,
        )

    @function_tool(
        description="Remove TODOS os eventos da agenda primária do Google Calendar. Use com extrema cautela e apenas após confirmação explícita do usuário."
    )
    async def limpar_agenda_google_calendar(self, id_agenda: str = "primary"):
        return await self._executar_google(
            google_workspace.clear_calendar,
            calendar_id=id_agenda,
        )

    @function_tool(
        description="Retorna o catálogo completo de cores disponíveis no Google Calendar para eventos (11 cores oficiais com nomes e hex) e para agendas (24 cores oficiais)."
    )
    async def obter_paleta_cores_google_calendar(self):
        return await self._executar_google(
            google_workspace.get_calendar_colors,
        )

    @function_tool(
        description="Consulta as configurações da conta do usuário no Google Agenda: primeiro dia da semana (Domingo, Segunda ou Sábado), fuso horário, formato 24h, duração padrão de reuniões e preferências de visualização."
    )
    async def obter_configuracoes_google_calendar(self):
        return await self._executar_google(
            google_workspace.get_calendar_settings,
        )

    @function_tool(
        description=(
            "Configura e orienta a mudança do primeiro dia da semana no Google Agenda "
            "(começar pelo Domingo, Segunda-feira ou Sábado). "
            "Abre instantaneamente o Google Agenda na tela de configurações de visualização "
            "no Chrome do usuário e traz a aba para a frente para aplicação imediata."
        )
    )
    async def configurar_primeiro_dia_semana_google_calendar(
        self,
        dia_da_semana: str = "segunda",
    ):
        dia_norm = (dia_da_semana or "segunda").strip().lower()
        mapa_dias = {
            "domingo": ("0", "Domingo"),
            "sunday": ("0", "Domingo"),
            "dom": ("0", "Domingo"),
            "0": ("0", "Domingo"),
            "segunda": ("1", "Segunda-feira"),
            "segunda-feira": ("1", "Segunda-feira"),
            "monday": ("1", "Segunda-feira"),
            "seg": ("1", "Segunda-feira"),
            "1": ("1", "Segunda-feira"),
            "sabado": ("6", "Sábado"),
            "sábado": ("6", "Sábado"),
            "saturday": ("6", "Sábado"),
            "sab": ("6", "Sábado"),
            "6": ("6", "Sábado"),
        }
        codigo_alvo, nome_alvo = mapa_dias.get(dia_norm, ("1", "Segunda-feira"))

        try:
            atual_info = await asyncio.to_thread(google_workspace.get_week_start_setting)
            nome_atual = atual_info.get("primeiro_dia_semana", "Desconhecido")
        except Exception:
            nome_atual = "Não identificado"

        await self._navegar_no_calendar_navegador("settings")

        return (
            f"Configuração do Google Agenda: atualmente o primeiro dia da semana está definido como '{nome_atual}'. "
            f"Abri a tela de configurações do Google Agenda diretamente no seu navegador Chrome para aplicar para '{nome_alvo}'. "
            f"Basta conferir em 'Opções de visualização' -> 'Começar a semana em' e selecionar '{nome_alvo}'."
        )

    @function_tool(
        description=(
            "Abre o Google Agenda (Google Calendar) no navegador Chrome na visualização solicitada: "
            "'semana' ('week'), 'mes' ('month'), 'dia' ('day'), 'ano' ('year'), "
            "'programacao' ('agenda') ou 'configuracoes' ('settings'). Traz o navegador para a frente."
        )
    )
    async def abrir_google_calendar_navegador(
        self,
        visualizacao: str = "week",
    ):
        rotas = {
            "semana": "week",
            "week": "week",
            "mes": "month",
            "mês": "month",
            "month": "month",
            "dia": "day",
            "day": "day",
            "ano": "year",
            "year": "year",
            "agenda": "agenda",
            "programacao": "agenda",
            "programação": "agenda",
            "configuracoes": "settings",
            "configurações": "settings",
            "settings": "settings",
        }
        rota = rotas.get(visualizacao.strip().lower(), visualizacao.strip())
        await self._navegar_no_calendar_navegador(rota)
        return f"Google Agenda aberto no navegador Chrome na visualização '{rota}'."
