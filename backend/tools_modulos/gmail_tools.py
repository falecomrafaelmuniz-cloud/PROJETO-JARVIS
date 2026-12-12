"""Ferramentas de Gmail (rascunho, anexos, leitura, organização e alertas) extraídas de agent.py."""

import asyncio
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import time
import uuid
from datetime import datetime
from urllib.parse import quote as url_quote
from zoneinfo import ZoneInfo

import httpx
from livekit.agents import function_tool

import jarvis_web_agent
from google_workspace import GoogleWorkspaceError, google_workspace
from jarvis_browser import jarvis_chrome

logger_memoria = logging.getLogger("jarvis.memoria")


class GmailToolsMixin:
    """Mixin com as ferramentas de Gmail da classe Assistant."""

    def _carregar_alertas_email(self) -> list[dict]:
        try:
            if os.path.isfile(self._caminho_alertas_email):
                with open(self._caminho_alertas_email, "r", encoding="utf-8") as f:
                    dados = json.load(f)
                    if isinstance(dados, list):
                        return dados
        except Exception as erro:
            logger_memoria.warning("evento=carregar_alertas_email status=erro motivo=%s", erro)
        return []

    def _salvar_alertas_email(self) -> None:
        try:
            with open(self._caminho_alertas_email, "w", encoding="utf-8") as f:
                json.dump(self._alertas_email, f, ensure_ascii=False, indent=2)
        except Exception as erro:
            logger_memoria.warning("evento=salvar_alertas_email status=erro motivo=%s", erro)

    async def _navegar_no_gmail_navegador(self, hash_ou_url: str = "#inbox") -> None:
        destino = (hash_ou_url or "#inbox").strip()
        if not destino.startswith("http"):
            if not destino.startswith("#"):
                destino = f"#{destino}"
            url_final = f"https://mail.google.com/mail/u/0/{destino}"
        else:
            url_final = destino

        agora = time.monotonic()
        async with self._gmail_lock:
            # Se for a mesma URL chamada há menos de 3 segundos, não re-executa
            if url_final == self._ultimo_destino_gmail and (agora - self._ultimo_tempo_gmail) < 3.0:
                return

            # Se pediu apenas a caixa de entrada (#inbox) e o Gmail já está aberto no Chrome, não precisa recarregar
            if (
                destino in {"#inbox", "https://mail.google.com/mail/u/0/#inbox"}
                and (self._gmail_ja_aberto_na_sessao or bool(jarvis_chrome.get_gmail_tab().get("url")))
            ):
                self._ultimo_destino_gmail = url_final
                self._ultimo_tempo_gmail = agora
                return

            self._ultimo_destino_gmail = url_final
            self._ultimo_tempo_gmail = agora
            try:
                await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_final)
                self._gmail_ja_aberto_na_sessao = True
            except Exception as erro:
                logger_memoria.warning("evento=navegar_gmail status=erro motivo=%s", erro)

    async def _publicar_rascunho_email(self):
        payload = {
            "type": "jarvis_email_draft",
            **self._rascunho_email,
        }
        try:
            await self.board_room.local_participant.publish_data(
                json.dumps(payload, ensure_ascii=False),
                reliable=True,
                topic="jarvis.email",
            )
        except Exception as erro:
            logger_memoria.error(
                "evento=rascunho_email status=erro tipo=%s",
                type(erro).__name__,
            )

    def _preparar_caminho_anexo_local(self, caminho: str) -> str | None:
        caminho_limpo = (caminho or "").strip().strip('"').strip("'")
        if not caminho_limpo or not os.path.exists(caminho_limpo):
            return None
        if os.path.isfile(caminho_limpo):
            return os.path.abspath(caminho_limpo)
        if os.path.isdir(caminho_limpo):
            try:
                pasta_temp = os.path.join(tempfile.gettempdir(), "jarvis-email-attachments")
                os.makedirs(pasta_temp, exist_ok=True)
                nome_base = os.path.basename(os.path.normpath(caminho_limpo)) or "Pasta"
                base_zip = os.path.join(pasta_temp, f"{nome_base}_{uuid.uuid4().hex[:6]}")
                arquivo_zip = shutil.make_archive(base_zip, "zip", caminho_limpo)
                return os.path.abspath(arquivo_zip)
            except Exception as erro:
                logger_memoria.error("evento=zip_pasta_anexo status=erro motivo=%s", erro)
                return None
        return None

    def _baixar_arquivo_url_para_anexo(self, url: str, titulo: str = "") -> dict[str, str]:
        """Verifica se a URL é um documento do Google Drive/Docs/Sheets/Slides ou um arquivo/imagem direto para baixar."""
        url_limpa = (url or "").strip()
        if not url_limpa.startswith(("http://", "https://")):
            return {"tipo": "nenhum"}

        # 1. Google Docs / Sheets / Slides / Drive URL
        if "docs.google.com/" in url_limpa or "drive.google.com/" in url_limpa:
            match_id = re.search(r"/d/([a-zA-Z0-9_-]{18,})", url_limpa) or re.search(
                r"[?&]id=([a-zA-Z0-9_-]{18,})", url_limpa
            )
            if match_id:
                doc_id = match_id.group(1)
                nome_doc = (titulo or "Documento do Google Drive").replace(" - Google Docs", "").replace(
                    " - Planilhas Google", ""
                ).replace(" - Apresentações Google", "").replace(" - Google Drive", "").strip()
                return {
                    "tipo": "drive",
                    "id": doc_id,
                    "nome": nome_doc or f"Documento_{doc_id[:6]}.pdf",
                    "url": url_limpa,
                }

        # 2. Verifica se é um arquivo/imagem direto via HTTP
        try:
            headers = {
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                )
            }
            with httpx.Client(follow_redirects=True, timeout=8.0, headers=headers) as client:
                resp = client.get(url_limpa)
                content_type = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
                if resp.status_code == 200 and content_type and not content_type.startswith("text/html"):
                    ext_map = {
                        "application/pdf": ".pdf",
                        "image/png": ".png",
                        "image/jpeg": ".jpg",
                        "image/webp": ".webp",
                        "image/gif": ".gif",
                        "text/csv": ".csv",
                        "text/plain": ".txt",
                        "application/zip": ".zip",
                    }
                    caminho_url = url_limpa.split("?")[0].rstrip("/")
                    nome_url = os.path.basename(caminho_url) or "Arquivo_Web"
                    ext = os.path.splitext(nome_url)[1]
                    if not ext:
                        ext = ext_map.get(content_type, ".bin")
                        nome_url = f"{nome_url}{ext}"
                    pasta_temp = os.path.join(tempfile.gettempdir(), "jarvis-email-attachments")
                    os.makedirs(pasta_temp, exist_ok=True)
                    nome_seguro = re.sub(r'[<>:"/\\|?*]+', "_", nome_url)[:80]
                    destino = os.path.join(pasta_temp, f"{uuid.uuid4().hex[:6]}_{nome_seguro}")
                    with open(destino, "wb") as f:
                        f.write(resp.content)
                    return {
                        "tipo": "local",
                        "caminho": os.path.abspath(destino),
                        "nome": nome_seguro,
                        "url": url_limpa,
                    }
        except Exception:
            pass

        return {"tipo": "webpage", "url": url_limpa, "titulo": titulo}

    @function_tool(
        description=(
            "Lista e busca e-mails no Gmail do usuário. "
            "Exemplos de consulta: 'in:inbox' (caixa de entrada), 'is:unread' (não lidos), "
            "'from:nome', 'subject:assunto'. Retorna IDs, remetente, assunto, data e resumo."
        )
    )
    async def listar_emails_gmail(
        self,
        consulta: str = "in:inbox",
        max_resultados: int = 10,
    ):
        return await self._executar_google(
            google_workspace.list_gmail_messages,
            consulta,
            max_resultados,
        )

    @function_tool(description="Lê o conteúdo completo de um e-mail do Gmail usando o ID da mensagem.")
    async def ler_email_gmail(self, id_mensagem: str):
        return await self._executar_google(
            google_workspace.read_gmail_message,
            id_mensagem,
        )

    async def _abrir_rascunho_imediato(self, reiniciar: bool = False):
        if reiniciar or self._rascunho_email.get("status") == "enviado":
            self._rascunho_email = {
                "aberto": True,
                "para": "",
                "cc": "",
                "assunto": "",
                "mensagem": "",
                "anexos": [],
                "status": "rascunho",
                "erro": "",
            }
        else:
            self._rascunho_email["aberto"] = True
            self._rascunho_email["status"] = "rascunho"
            self._rascunho_email["erro"] = ""
        await self._publicar_rascunho_email()

    @function_tool(
        description=(
            "OBRIGATÓRIA no exato instante em que o usuário pedir para mandar, enviar, criar ou escrever um e-mail "
            "(ANTES mesmo de você perguntar para quem é o e-mail ou qual é o assunto!). "
            "Abre imediatamente a janela visual de Novo E-mail na tela do usuário."
        )
    )
    async def abrir_rascunho_email(self, reiniciar: bool = False):
        await self._abrir_rascunho_imediato(reiniciar=reiniciar)
        return (
            "Janela de Novo E-mail aberta na tela do usuário! "
            "Agora pergunte ao usuário para quem ele deseja enviar o e-mail (destinatário)."
        )

    @function_tool(
        description=(
            "Abre na tela a janela visual de composição de e-mail do Jarvis e preenche AO VIVO "
            "os campos (`para`, `assunto`, `mensagem`, `cc`) conforme o usuário vai falando. "
            "OBRIGATÓRIO chamar IMEDIATAMENTE na 1ª fala sobre enviar/escrever e-mail (mesmo com apenas o destinatário "
            "ou vazio) e OBRIGATÓRIO chamar DE NOVO a CADA nova fala do usuário (quando informar destinatário, depois assunto, "
            "depois texto/mensagem) para ele ver cada campo sendo escrito na tela antes do envio. "
            "NUNCA apenas diga que definiu o campo por voz sem chamar esta ferramenta antes."
        )
    )
    async def abrir_ou_atualizar_rascunho_email(
        self,
        para: str = "",
        assunto: str = "",
        mensagem: str = "",
        cc: str = "",
        reiniciar: bool = False,
    ):
        await self._abrir_rascunho_imediato(reiniciar=reiniciar)

        aviso_contato = ""
        if para.strip():
            para_limpo = para.strip()
            if "@" not in para_limpo:
                try:
                    contatos = await asyncio.to_thread(
                        google_workspace.search_gmail_contacts,
                        para_limpo,
                    )
                except Exception:
                    contatos = []
                if len(contatos) == 1:
                    self._rascunho_email["para"] = contatos[0]
                    aviso_contato = f"Contato encontrado no histórico do Gmail: {contatos[0]}."
                elif len(contatos) > 1:
                    self._rascunho_email["para"] = para_limpo
                    aviso_contato = (
                        f"Encontrei mais de um contato para '{para_limpo}': "
                        + "; ".join(contatos[:4])
                        + ". Pergunte ao usuário qual deles usar."
                    )
                else:
                    self._rascunho_email["para"] = para_limpo
                    aviso_contato = (
                        f"Não encontrei um endereço com '@' para '{para_limpo}' no histórico. "
                        "Peça o endereço de e-mail exato ao usuário."
                    )
            else:
                self._rascunho_email["para"] = para_limpo

        if cc.strip():
            self._rascunho_email["cc"] = cc.strip()
        if assunto.strip():
            self._rascunho_email["assunto"] = assunto.strip()
        if mensagem.strip():
            self._rascunho_email["mensagem"] = mensagem.strip()

        await self._publicar_rascunho_email()

        faltando = []
        if not self._rascunho_email["para"] or "@" not in self._rascunho_email["para"]:
            faltando.append("destinatário (para quem é o e-mail)")
        if not self._rascunho_email["assunto"]:
            faltando.append("assunto")
        if not self._rascunho_email["mensagem"]:
            faltando.append("texto da mensagem")

        resumo = {
            "janela_aberta_na_tela": True,
            "rascunho_atual": {
                "para": self._rascunho_email["para"],
                "cc": self._rascunho_email["cc"],
                "assunto": self._rascunho_email["assunto"],
                "mensagem": self._rascunho_email["mensagem"],
                "anexos": [a["nome"] for a in self._rascunho_email["anexos"]],
            },
            "campos_pendentes": faltando,
            "proximo_passo_sugerido": (
                f"Pergunte agora pelo próximo item: {faltando[0]}."
                if faltando
                else "Todos os campos principais estão preenchidos. Pergunte se o usuário deseja anexar algum arquivo/documento ou se já pode enviar."
            ),
        }
        if aviso_contato:
            resumo["observacao_contato"] = aviso_contato
        return json.dumps(resumo, ensure_ascii=False)

    @function_tool(
        description=(
            "Abre o Explorador de Arquivos do Windows para que o usuário possa clicar/selecionar "
            "o arquivo, imagem ou pasta que deseja anexar ao e-mail. "
            "Chame imediatamente quando o usuário disser que o arquivo 'está no explorador de arquivos', "
            "'abre o explorador de arquivos', 'está nos meus arquivos / downloads / imagens / documentos', etc."
        )
    )
    async def abrir_explorador_para_anexar(self, pasta: str = ""):
        self._rascunho_email["aberto"] = True
        self._rascunho_email["status"] = "rascunho"
        await self._publicar_rascunho_email()

        pasta_usuario = os.path.expanduser("~")
        termo = (pasta or "").strip().lower()
        mapa_pastas = {
            "downloads": os.path.join(pasta_usuario, "Downloads"),
            "download": os.path.join(pasta_usuario, "Downloads"),
            "desktop": os.path.join(pasta_usuario, "Desktop"),
            "area de trabalho": os.path.join(pasta_usuario, "Desktop"),
            "área de trabalho": os.path.join(pasta_usuario, "Desktop"),
            "documentos": os.path.join(pasta_usuario, "Documents"),
            "documents": os.path.join(pasta_usuario, "Documents"),
            "imagens": os.path.join(pasta_usuario, "Pictures"),
            "pictures": os.path.join(pasta_usuario, "Pictures"),
            "fotos": os.path.join(pasta_usuario, "Pictures"),
            "videos": os.path.join(pasta_usuario, "Videos"),
            "vídeos": os.path.join(pasta_usuario, "Videos"),
        }

        caminho_alvo = ""
        for chave, caminho_dir in mapa_pastas.items():
            if chave in termo and os.path.exists(caminho_dir):
                caminho_alvo = caminho_dir
                break

        if not caminho_alvo and termo and termo not in {"explorador", "explorador de arquivos", "arquivos", "pc", "computador"}:
            encontrada = await asyncio.to_thread(self.buscar_pasta, pasta.strip())
            if encontrada and os.path.exists(encontrada):
                caminho_alvo = encontrada

        try:
            if caminho_alvo and os.path.exists(caminho_alvo):
                subprocess.Popen(["explorer.exe", caminho_alvo])
            else:
                subprocess.Popen(["explorer.exe"])
            await asyncio.sleep(0.4)
            return (
                "Explorador de Arquivos aberto na tela do usuário! "
                "Diga ao usuário que ele já pode deixar clicado (selecionado) o arquivo, imagem ou pasta que deseja "
                "e te avisar ('pronto, anexa esse') para você chamar `anexar_selecao_ou_contexto_atual`."
            )
        except Exception as erro:
            return f"Aviso: não foi possível abrir o Explorador de Arquivos: {erro}"

    @function_tool(
        description=(
            "Anexa automaticamente ao e-mail o que o usuário deixou clicado/selecionado no Explorador de Arquivos, "
            "OU o que ele está vendo/navegando na internet (documento do Drive/Docs/Sheets/Slides aberto no navegador, "
            "PDF, imagem, arquivo da web ou captura da página/tela atual), OU imagem copiada na área de transferência. "
            "Use sempre que o usuário disser: 'anexa esse que deixei clicado', 'pronto, pode anexar', "
            "'manda isso por e-mail', 'anexa essa imagem / essa página / essa tela que estou vendo'."
        )
    )
    async def anexar_selecao_ou_contexto_atual(self, origem: str = "auto"):
        modo = (origem or "auto").strip().lower()
        self._rascunho_email["aberto"] = True
        self._rascunho_email["status"] = "rascunho"

        # 1. Tenta pegar arquivos/pastas selecionados no Explorador de Arquivos (ou copiados no Clipboard)
        if modo in {"auto", "explorador", "explorer", "arquivo", "selecionado", "clicado"}:
            selecionados = await asyncio.to_thread(self._obter_selecao_explorador_arquivos)
            if selecionados:
                nomes_adicionados = []
                for caminho_arq in selecionados:
                    nome_arq = os.path.basename(caminho_arq)
                    self._rascunho_email["anexos"].append(
                        {
                            "id": f"local-{uuid.uuid4().hex[:8]}",
                            "tipo": "local",
                            "nome": nome_arq,
                            "caminho_ou_id": caminho_arq,
                        }
                    )
                    nomes_adicionados.append(nome_arq)
                await self._publicar_rascunho_email()
                lista_str = ", ".join(nomes_adicionados)
                return (
                    f"Sucesso! Anexei ao rascunho de e-mail na tela o(s) item(ns) selecionado(s) no Explorador de Arquivos: {lista_str}. "
                    f"Total de anexos no e-mail: {len(self._rascunho_email['anexos'])}."
                )

        # 2. Verifica se há uma imagem copiada na Área de Transferência (Clipboard)
        if modo in {"auto", "imagem", "clipboard", "copiado"}:
            img_clip = await asyncio.to_thread(
                self._capturar_imagem_clipboard_ou_tela,
                True,
                "Imagem_Copiada",
            )
            if img_clip:
                nome_arq = os.path.basename(img_clip)
                self._rascunho_email["anexos"].append(
                    {
                        "id": f"local-{uuid.uuid4().hex[:8]}",
                        "tipo": "local",
                        "nome": nome_arq,
                        "caminho_ou_id": img_clip,
                    }
                )
                await self._publicar_rascunho_email()
                return f"Imagem da área de transferência ('{nome_arq}') anexada ao rascunho na tela."

        # 3. Verifica a aba ativa do navegador (Internet / Chrome / Edge)
        if modo in {"auto", "navegador", "internet", "web", "pagina", "página", "site", "tela", "imagem"}:
            aba = await asyncio.to_thread(self._obter_aba_ativa_navegador)
            url_ativa = aba.get("url") or ""
            titulo_ativo = aba.get("title") or ""

            if url_ativa:
                info_web = await asyncio.to_thread(
                    self._baixar_arquivo_url_para_anexo,
                    url_ativa,
                    titulo_ativo,
                )
                if info_web.get("tipo") == "drive":
                    anexo = {
                        "id": f"drive-{info_web['id']}",
                        "tipo": "drive",
                        "nome": info_web["nome"],
                        "caminho_ou_id": info_web["id"],
                    }
                    self._rascunho_email["anexos"].append(anexo)
                    await self._publicar_rascunho_email()
                    return (
                        f"Detectei que o usuário está com o documento '{info_web['nome']}' aberto no navegador "
                        "e já o anexei ao rascunho na tela (será enviado em PDF)."
                    )
                if info_web.get("tipo") == "local" and info_web.get("caminho"):
                    anexo = {
                        "id": f"local-{uuid.uuid4().hex[:8]}",
                        "tipo": "local",
                        "nome": info_web["nome"],
                        "caminho_ou_id": info_web["caminho"],
                    }
                    self._rascunho_email["anexos"].append(anexo)
                    await self._publicar_rascunho_email()
                    return (
                        f"Baixei e anexei automaticamente o arquivo/imagem da internet '{info_web['nome']}' "
                        f"({url_ativa}) ao rascunho de e-mail na tela."
                    )

            # 4. Captura print da página web ou da tela atual e anexa como imagem!
            prefixo_print = "Pagina_Web" if url_ativa else "Captura_Tela"
            caminho_print = await asyncio.to_thread(
                self._capturar_imagem_clipboard_ou_tela,
                False,
                prefixo_print,
            )
            if caminho_print:
                nome_print = os.path.basename(caminho_print)
                self._rascunho_email["anexos"].append(
                    {
                        "id": f"local-{uuid.uuid4().hex[:8]}",
                        "tipo": "local",
                        "nome": nome_print,
                        "caminho_ou_id": caminho_print,
                    }
                )
                if url_ativa and url_ativa not in (self._rascunho_email.get("mensagem") or ""):
                    msg_atual = (self._rascunho_email.get("mensagem") or "").strip()
                    complemento = f"Link: {titulo_ativo + ' - ' if titulo_ativo else ''}{url_ativa}"
                    self._rascunho_email["mensagem"] = (
                        f"{msg_atual}\n\n{complemento}".strip() if msg_atual else complemento
                    )
                await self._publicar_rascunho_email()
                if url_ativa:
                    return (
                        f"Capturei a imagem da página que o usuário está navegando ('{titulo_ativo or url_ativa}'), "
                        f"anexei como '{nome_print}' no rascunho e incluí o link no corpo da mensagem."
                    )
                return (
                    f"Capturei a tela atual do usuário e anexei como imagem ('{nome_print}') no rascunho de e-mail."
                )

        return (
            "Aviso: não encontrei nenhum arquivo clicado no Explorador de Arquivos. "
            "Se o usuário quiser escolher no Explorador, chame `abrir_explorador_para_anexar`."
        )

    @function_tool(
        description=(
            "Anexa um arquivo do computador (Downloads, Área de Trabalho, Documentos, Imagens ou caminho completo), "
            "um documento/arquivo do Google Drive (pelo nome ou ID), uma URL da internet, "
            "OU o item atualmente selecionado no Explorador de Arquivos / tela atual ao rascunho de e-mail. "
            "Se for um Google Docs, Planilha ou Apresentação do Drive, ele será anexado automaticamente em PDF."
        )
    )
    async def anexar_arquivo_no_email(self, nome_ou_caminho_ou_id: str = "selecionado"):
        termo = (nome_ou_caminho_ou_id or "").strip()
        termo_lower = termo.lower()

        palavras_contexto = {
            "",
            "selecionado",
            "selecionada",
            "clicado",
            "clicada",
            "esse",
            "essa",
            "este",
            "esta",
            "isso",
            "isto",
            "explorador",
            "explorador de arquivos",
            "explorer",
            "navegador",
            "internet",
            "tela",
            "pagina",
            "página",
            "site",
            "atual",
            "imagem",
            "foto",
            "print",
        }
        if termo_lower in palavras_contexto:
            return await self.anexar_selecao_ou_contexto_atual("auto")

        self._rascunho_email["aberto"] = True
        self._rascunho_email["status"] = "rascunho"

        # Se for uma URL direta (http/https)
        if termo.startswith(("http://", "https://")):
            info_web = await asyncio.to_thread(self._baixar_arquivo_url_para_anexo, termo, "")
            if info_web.get("tipo") == "drive":
                anexo = {
                    "id": f"drive-{info_web['id']}",
                    "tipo": "drive",
                    "nome": info_web["nome"],
                    "caminho_ou_id": info_web["id"],
                }
                self._rascunho_email["anexos"].append(anexo)
                await self._publicar_rascunho_email()
                return f"Documento do Drive '{anexo['nome']}' anexado ao rascunho na tela."
            if info_web.get("tipo") == "local" and info_web.get("caminho"):
                anexo = {
                    "id": f"local-{uuid.uuid4().hex[:8]}",
                    "tipo": "local",
                    "nome": info_web["nome"],
                    "caminho_ou_id": info_web["caminho"],
                }
                self._rascunho_email["anexos"].append(anexo)
                await self._publicar_rascunho_email()
                return f"Arquivo da web '{anexo['nome']}' baixado e anexado ao rascunho na tela."

        caminho_local = await asyncio.to_thread(self.buscar_arquivo_local, termo)
        if caminho_local:
            nome_arq = os.path.basename(caminho_local)
            anexo = {
                "id": f"local-{uuid.uuid4().hex[:8]}",
                "tipo": "local",
                "nome": nome_arq,
                "caminho_ou_id": caminho_local,
            }
            self._rascunho_email["anexos"].append(anexo)
            await self._publicar_rascunho_email()
            return (
                f"Arquivo local '{nome_arq}' anexado ao rascunho na tela. "
                f"Total de anexos: {len(self._rascunho_email['anexos'])}."
            )

        # Tenta localizar no Google Drive
        try:
            encontrados = await asyncio.to_thread(google_workspace.search_drive, termo)
        except Exception:
            encontrados = []

        if encontrados:
            primeiro = encontrados[0]
            anexo = {
                "id": f"drive-{primeiro['id']}",
                "tipo": "drive",
                "nome": primeiro.get("nome") or termo,
                "caminho_ou_id": primeiro["id"],
            }
            self._rascunho_email["anexos"].append(anexo)
            await self._publicar_rascunho_email()
            return (
                f"Documento do Google Drive '{anexo['nome']}' anexado ao rascunho na tela. "
                f"Total de anexos: {len(self._rascunho_email['anexos'])}."
            )

        # Fallback: verifica se o usuário deixou algo clicado no Explorador de Arquivos
        selecionados = await asyncio.to_thread(self._obter_selecao_explorador_arquivos)
        if selecionados:
            for caminho_arq in selecionados:
                nome_arq = os.path.basename(caminho_arq)
                self._rascunho_email["anexos"].append(
                    {
                        "id": f"local-{uuid.uuid4().hex[:8]}",
                        "tipo": "local",
                        "nome": nome_arq,
                        "caminho_ou_id": caminho_arq,
                    }
                )
            await self._publicar_rascunho_email()
            return (
                f"Não achei pelo nome '{termo}', mas anexei o arquivo que estava clicado no Explorador de Arquivos: "
                + ", ".join(os.path.basename(c) for c in selecionados)
            )

        return (
            f"Aviso: não encontrei nenhum arquivo local nem no Google Drive com o nome '{termo}'. "
            "Você pode chamar `abrir_explorador_para_anexar` para abrir o Explorador de Arquivos e pedir para o usuário clicar no arquivo desejado."
        )

    @function_tool(
        description="Remove um anexo do rascunho de e-mail atual pelo nome do arquivo ou 'ultimo' / 'todos'."
    )
    async def remover_anexo_do_email(self, nome_ou_alvo: str = "ultimo"):
        alvo = nome_ou_alvo.strip().lower()
        anexos = self._rascunho_email.get("anexos", [])
        if not anexos:
            return "O rascunho atual não possui anexos."
        if alvo in {"todos", "tudo", "all"}:
            self._rascunho_email["anexos"] = []
        elif alvo in {"ultimo", "último"}:
            self._rascunho_email["anexos"].pop()
        else:
            self._rascunho_email["anexos"] = [
                a for a in anexos if alvo not in a.get("nome", "").lower()
            ]
        await self._publicar_rascunho_email()
        return "Anexo removido e janela de rascunho atualizada."

    @function_tool(
        description=(
            "Envia definitivamente o e-mail que está montado na janela de rascunho na tela "
            "(incluindo todos os anexos adicionados). Chame quando o usuário confirmar que pode enviar."
        )
    )
    async def confirmar_e_enviar_email(self):
        para = (self._rascunho_email.get("para") or "").strip()
        assunto = (self._rascunho_email.get("assunto") or "").strip()
        mensagem = self._rascunho_email.get("mensagem") or ""
        cc = (self._rascunho_email.get("cc") or "").strip()
        anexos = list(self._rascunho_email.get("anexos") or [])

        if not para or "@" not in para:
            return "Aviso: o destinatário ('Para') ainda não possui um e-mail válido. Pergunte o e-mail do destinatário primeiro."
        if not assunto:
            return "Aviso: o assunto do e-mail ainda está vazio. Pergunte qual assunto colocar antes de enviar."

        self._rascunho_email["status"] = "enviando"
        self._rascunho_email["erro"] = ""
        await self._publicar_rascunho_email()

        try:
            resultado = await asyncio.to_thread(
                google_workspace.send_gmail_message,
                para,
                assunto,
                mensagem,
                cc,
                anexos,
            )
        except GoogleWorkspaceError as erro:
            self._rascunho_email["status"] = "erro"
            self._rascunho_email["erro"] = str(erro)
            await self._publicar_rascunho_email()
            return f"Aviso: {erro}"

        self._rascunho_email["status"] = "enviado"
        await self._publicar_rascunho_email()

        async def _fechar_apos_envio():
            await asyncio.sleep(2.5)
            if self._rascunho_email.get("status") == "enviado":
                self._rascunho_email["aberto"] = False
                await self._publicar_rascunho_email()

        self._rodar_em_segundo_plano(_fechar_apos_envio())
        return json.dumps(resultado, ensure_ascii=False)

    @function_tool(description="Fecha/cancela a janela de rascunho de e-mail na tela.")
    async def fechar_rascunho_email(self):
        self._rascunho_email["aberto"] = False
        await self._publicar_rascunho_email()
        return "Janela de rascunho de e-mail fechada."

    @function_tool(
        description=(
            "Preenche o rascunho do e-mail na tela e só envia pelo Gmail se `confirmado=True` (após o usuário confirmar). "
            "Se `confirmado=False`, apenas exibe e preenche na tela para o usuário conferir."
        )
    )
    async def enviar_email_gmail(
        self,
        para: str,
        assunto: str,
        mensagem: str,
        cc: str = "",
        confirmado: bool = False,
    ):
        rascunho_json = await self.abrir_ou_atualizar_rascunho_email(
            para=para,
            assunto=assunto,
            mensagem=mensagem,
            cc=cc,
        )
        if not confirmado:
            return (
                "Rascunho preenchido na tela para conferência do usuário (NÃO enviado ainda). "
                "Informe em 1 frase curta que preencheu os campos na tela e peça confirmação explícita antes de chamar `confirmar_e_enviar_email`. "
                f"Estado atual: {rascunho_json}"
            )
        return await self.confirmar_e_enviar_email()

    @function_tool(description="Responde a um e-mail existente no Gmail mantendo a mesma conversa (thread).")
    async def responder_email_gmail(
        self,
        id_mensagem: str,
        mensagem: str,
    ):
        return await self._executar_google(
            google_workspace.reply_gmail_message,
            id_mensagem,
            mensagem,
        )

    @function_tool(description="Marca um e-mail do Gmail como lido usando o ID da mensagem.")
    async def marcar_email_como_lido_gmail(self, id_mensagem: str):
        return await self._executar_google(
            google_workspace.mark_gmail_message_read,
            id_mensagem,
        )

    @function_tool(description="Envia um e-mail do Gmail para a lixeira usando o ID da mensagem.")
    async def enviar_email_para_lixeira_gmail(self, id_mensagem: str):
        return await self._executar_google(
            google_workspace.trash_gmail_message,
            id_mensagem,
        )

    def _detectar_marcador_ou_busca_gmail_ativo(self) -> dict[str, str]:
        """Se o usuário estiver com o Gmail aberto no navegador e tiver clicado em um marcador (#label/...) ou busca (#search/...), identifica qual é."""
        from urllib.parse import unquote_plus

        aba_gmail = jarvis_chrome.get_gmail_tab()
        url = (aba_gmail.get("url") or "").strip()
        titulo = (aba_gmail.get("title") or "").strip()

        if "mail.google.com" not in url:
            aba = self._obter_aba_ativa_navegador()
            url = (aba.get("url") or "").strip()
            titulo = (aba.get("title") or "").strip()

        if "mail.google.com" not in url:
            return {"marcador": "", "busca": "", "url": url}

        m_label = re.search(r"#label/([^/?&]+)", url)
        if m_label:
            nome_lbl = unquote_plus(m_label.group(1)).replace("/", "/")
            return {"marcador": nome_lbl, "busca": "", "url": url}

        m_search = re.search(r"#(?:search|apps)/([^/?&]+)", url)
        if m_search:
            termo_busca = unquote_plus(m_search.group(1))
            return {"marcador": "", "busca": termo_busca, "url": url}

        # Tenta extrair do título da janela do Gmail (ex.: '"GRAICHE AP" - email@gmail.com - Gmail')
        m_title = re.search(r'^"?([^"-]+)"?\s*-\s*[^-]+-\s*Gmail', titulo)
        if m_title:
            cand = m_title.group(1).strip()
            if cand.lower() not in {"caixa de entrada", "inbox", "com estrela", "enviados", "rascunhos"}:
                return {"marcador": cand, "busca": "", "url": url}

        return {"marcador": "", "busca": "", "url": url}

    def _classificar_emails_para_organizacao(
        self,
        mensagens: list[dict],
        marcadores_existentes: list[dict],
    ) -> list[dict]:
        nomes_marcadores = [m["nome"] for m in marcadores_existentes if m.get("nome")]
        mapa_marcadores_lower = {n.lower(): n for n in nomes_marcadores}

        # Palavras-chave dos marcadores já existentes do usuário (ex.: "GRAICHE AP" -> "graiche", "BTG INVEST" -> "btg")
        tokens_marcadores: list[tuple[str, str]] = []
        ignorados_token = {"ap", "pp", "de", "do", "da", "em", "andamento", "tarefa"}
        for nome_m in nomes_marcadores:
            nome_l = nome_m.lower().strip()
            tokens_marcadores.append((nome_l, nome_m))
            for parte in re.split(r"[\s/_-]+", nome_l):
                if len(parte) >= 3 and parte not in ignorados_token:
                    tokens_marcadores.append((parte, nome_m))

        grupos: dict[str, dict] = {}

        for msg in mensagens:
            msg_id = msg.get("id", "")
            de_raw = (msg.get("de") or "").strip()
            assunto = (msg.get("assunto") or "(Sem assunto)").strip()
            resumo = (msg.get("resumo") or "").strip()
            nao_lido = bool(msg.get("nao_lido"))

            # Extrai nome e e-mail do remetente
            m_email = re.search(r"<([^>]+)>", de_raw)
            email_addr = (m_email.group(1) if m_email else de_raw).strip().lower()
            nome_remetente = re.sub(r"<[^>]+>", "", de_raw).strip().strip('"').strip("'")
            if not nome_remetente:
                nome_remetente = email_addr.split("@")[0] if "@" in email_addr else "Remetente"

            dominio = email_addr.split("@")[1] if "@" in email_addr else ""
            texto_completo = f"{de_raw} {assunto} {resumo}".lower()

            # 1. Verifica se bate com algum Marcador que o usuário JÁ TEM no Gmail (ex.: GRAICHE AP, ENEL, BINANCE, BTG INVEST...)
            marcador_detectado = ""
            termo_busca_grupo = ""
            for token, nome_marcador_real in tokens_marcadores:
                if re.search(rf"\b{re.escape(token)}\b", texto_completo) or token in dominio:
                    marcador_detectado = nome_marcador_real
                    termo_busca_grupo = token
                    break

            if marcador_detectado:
                chave_grupo = f"MARCADOR::{marcador_detectado}"
                titulo_grupo = f"{marcador_detectado} ({nome_remetente})"
                query_grupo = f"in:inbox {termo_busca_grupo}"
            else:
                chave_remetente = email_addr or nome_remetente.lower()
                chave_grupo = f"REMETENTE::{chave_remetente}"
                titulo_grupo = nome_remetente
                query_grupo = f"in:inbox from:{email_addr}" if "@" in email_addr else f'in:inbox "{nome_remetente}"'

            if chave_grupo not in grupos:
                if marcador_detectado:
                    marcador_sug = marcador_detectado
                    ja_existe = True
                else:
                    limpo_sug = re.sub(
                        r"\b(ltda|s\.?a\.?|inc|brasil|pagamentos|construt\w+|imobili\w+)\b",
                        "",
                        nome_remetente,
                        flags=re.IGNORECASE,
                    ).strip(" -._")
                    marcador_sug = (limpo_sug[:22] or nome_remetente[:22]).upper().strip()
                    if marcador_sug.lower() in mapa_marcadores_lower:
                        marcador_sug = mapa_marcadores_lower[marcador_sug.lower()]
                        ja_existe = True
                    else:
                        ja_existe = False

                grupos[chave_grupo] = {
                    "remetente": nome_remetente,
                    "email_remetente": email_addr,
                    "titulo_grupo": titulo_grupo,
                    "ids": [],
                    "assuntos_exemplo": [],
                    "nao_lidos": 0,
                    "marcador_sugerido": marcador_sug,
                    "marcador_ja_existe": ja_existe,
                    "query_gmail": query_grupo,
                }

            g = grupos[chave_grupo]
            if msg_id:
                g["ids"].append(msg_id)
            if len(g["assuntos_exemplo"]) < 2 and assunto not in g["assuntos_exemplo"]:
                g["assuntos_exemplo"].append(assunto[:80])
            if nao_lido:
                g["nao_lidos"] += 1

        lista_grupos = sorted(
            grupos.values(),
            key=lambda item: (1 if item["marcador_ja_existe"] else 0, len(item["ids"])),
            reverse=True,
        )[:12]

        sugestoes_finais = []
        for idx, g in enumerate(lista_grupos, start=1):
            qtd_msg = len(g["ids"])
            marcador = g["marcador_sugerido"]
            ja_existe = g["marcador_ja_existe"]
            assunto_exibicao = (
                f"{g['remetente']} ({qtd_msg} {'e-mail' if qtd_msg == 1 else 'e-mails'})"
            )
            resumo_exibicao = " · ".join(g["assuntos_exemplo"])
            motivo = (
                f"Mover todos os e-mails de {g['remetente']} para o marcador existente '{marcador}'"
                if ja_existe
                else f"Criar marcador '{marcador}' no Gmail e organizar os e-mails de {g['remetente']}"
            )
            sugestoes_finais.append(
                {
                    "numero": idx,
                    "id": g["ids"][0] if g["ids"] else str(idx),
                    "ids": g["ids"],
                    "quantidade_emails": qtd_msg,
                    "de": g["email_remetente"] or g["remetente"],
                    "remetente": g["remetente"],
                    "assunto": assunto_exibicao,
                    "resumo": resumo_exibicao,
                    "nao_lido": g["nao_lidos"] > 0,
                    "acao_sugerida": "mover_para_marcador",
                    "marcador_sugerido": marcador,
                    "marcador_ja_existe": ja_existe,
                    "query_gmail": g["query_gmail"],
                    "arquivar": True,
                    "motivo": motivo,
                    "status": "pendente",
                }
            )
        return sugestoes_finais

    @function_tool(
        description=(
            "Navega, pesquisa ou abre uma visão específica diretamente dentro da aba do Google Mail (Gmail) "
            "do usuário no navegador (sem abrir janelas extras). "
            "Exemplos de `destino_ou_busca`: 'caixa de entrada', 'nao lidos', 'lixeira', 'enviados', "
            "'marcador:GRAICHE AP', ou qualquer termo/remetente de busca como 'graiche', 'from:enel', etc."
        )
    )
    async def navegar_ou_pesquisar_no_gmail(self, destino_ou_busca: str = "caixa de entrada"):
        termo = (destino_ou_busca or "caixa de entrada").strip()
        termo_l = termo.lower()

        mapa_fixo = {
            "caixa de entrada": "#inbox",
            "inbox": "#inbox",
            "entrada": "#inbox",
            "nao lidos": "#search/is%3Aunread",
            "não lidos": "#search/is%3Aunread",
            "estrela": "#starred",
            "com estrela": "#starred",
            "enviados": "#sent",
            "rascunhos": "#drafts",
            "lixeira": "#trash",
            "spam": "#spam",
            "todos": "#all",
        }
        if termo_l in mapa_fixo:
            await self._navegar_no_gmail_navegador(mapa_fixo[termo_l])
            return f"Gmail focado em '{termo}' no navegador."

        if termo_l.startswith("marcador:"):
            nome_m = termo.split(":", 1)[1].strip()
            lbl = await asyncio.to_thread(google_workspace.find_gmail_label, nome_m)
            nome_real = lbl["nome"] if lbl else nome_m
            await self._navegar_no_gmail_navegador(f"#label/{url_quote(nome_real)}")
            return f"Marcador '{nome_real}' aberto diretamente no Gmail."

        # Verifica se corresponde exatamente a um marcador do usuário
        try:
            lbl = await asyncio.to_thread(google_workspace.find_gmail_label, termo)
        except Exception:
            lbl = None
        if lbl and lbl.get("nome", "").lower() == termo_l:
            await self._navegar_no_gmail_navegador(f"#label/{url_quote(lbl['nome'])}")
            return f"Marcador '{lbl['nome']}' aberto diretamente no Gmail."

        await self._navegar_no_gmail_navegador(f"#search/{url_quote(termo)}")
        return f"Pesquisa por '{termo}' aberta diretamente na tela do Gmail."

    @function_tool(
        description=(
            "Analisa a Caixa de Entrada (ou a busca/marcador atual no Google Mail) agrupando por REMETENTE "
            "e cruzando com os MARCADORES reais que o usuário já tem no Gmail (como GRAICHE AP, ENEL, BINANCE, BTG INVEST, etc.). "
            "Trabalha diretamente dentro do ambiente do Google Mail (NÃO abre nenhum painel extra) e retorna as sugestões "
            "para você falar ao usuário e executar conforme as ordens dele."
        )
    )
    async def analisar_e_sugerir_organizacao_emails(
        self,
        filtro_ou_remetente: str = "in:inbox",
        quantidade_analise: int = 45,
    ):
        qtd = max(5, min(80, quantidade_analise))
        consulta = (filtro_ou_remetente or "in:inbox").strip()

        ctx_gmail = await asyncio.to_thread(self._detectar_marcador_ou_busca_gmail_ativo)
        if not ctx_gmail.get("url") or "mail.google.com" not in (ctx_gmail.get("url") or ""):
            await self._navegar_no_gmail_navegador("#inbox")
        elif consulta == "in:inbox" and ctx_gmail.get("busca"):
            consulta = f"in:inbox {ctx_gmail['busca']}"

        try:
            marcadores_atuais, mensagens = await asyncio.gather(
                asyncio.to_thread(google_workspace.list_gmail_labels),
                asyncio.to_thread(google_workspace.list_gmail_messages, consulta, qtd),
            )
        except GoogleWorkspaceError as erro:
            return f"Aviso: {erro}"

        nomes_marcadores = [m["nome"] for m in marcadores_atuais]
        self._organizador_email["marcadores_disponiveis"] = nomes_marcadores

        if not mensagens:
            return "Nenhum e-mail encontrado na Caixa de Entrada para esse filtro."

        sugestoes = await asyncio.to_thread(
            self._classificar_emails_para_organizacao,
            mensagens,
            marcadores_atuais,
        )
        self._organizador_email["sugestoes"] = sugestoes

        resumo_para_fala = [
            {
                "numero": s["numero"],
                "remetente": s["remetente"],
                "quantidade_emails": s["quantidade_emails"],
                "marcador_sugerido": s["marcador_sugerido"],
                "marcador_ja_existe_no_gmail": s["marcador_ja_existe"],
                "exemplos_assunto": s["resumo"],
                "motivo": s["motivo"],
            }
            for s in sugestoes
        ]
        return json.dumps(
            {
                "ambiente": "Google Mail (direto no navegador, sem painel extra)",
                "marcadores_do_usuario_no_gmail": nomes_marcadores,
                "grupos_por_remetente": resumo_para_fala,
                "instrucao": (
                    "Converse naturalmente com o usuário sobre os remetentes encontrados na Caixa de Entrada "
                    "e diga em qual Marcador do Gmail você sugere colocar cada um (ex.: e-mails da Graiche no marcador GRAICHE AP). "
                    "Pergunte se ele quer que você já mova todos ou algum específico!"
                ),
            },
            ensure_ascii=False,
        )

    @function_tool(
        description=(
            "Executa no Google Mail as sugestões de organização aprovadas pelo usuário (em lote por remetente) "
            "e atualiza a tela do Gmail no navegador. "
            "Informe `numeros_ou_todos` como 'todos' ou números separados por vírgula (ex.: '1,2,4'). "
            "Se o usuário pedir para mudar o marcador de algum item, informe `novo_marcador`."
        )
    )
    async def aprovar_ou_rejeitar_sugestoes_email(
        self,
        numeros_ou_todos: str = "todos",
        aprovar: bool = True,
        nova_acao: str = "",
        novo_marcador: str = "",
    ):
        sugestoes = self._organizador_email.get("sugestoes") or []
        if not sugestoes:
            return "Aviso: ainda não há sugestões carregadas. Chame `analisar_e_sugerir_organizacao_emails` ou `organizar_remetente_no_marcador_gmail`."

        alvo_str = (numeros_ou_todos or "todos").strip().lower()
        if alvo_str in {"todos", "todas", "tudo", "all"}:
            numeros_alvo = {
                int(s["numero"])
                for s in sugestoes
                if s.get("status") == "pendente"
            }
        else:
            numeros_alvo = {
                int(m)
                for m in re.findall(r"\d+", alvo_str)
            }

        if not numeros_alvo:
            return "Aviso: nenhum item pendente correspondeu aos números informados."

        aplicados = []
        ignorados = []
        erros = []
        ultimo_marcador_usado = ""

        for item in sugestoes:
            if int(item.get("numero", 0)) not in numeros_alvo:
                continue
            if not aprovar:
                item["status"] = "ignorado"
                ignorados.append(item["numero"])
                continue

            if nova_acao.strip():
                item["acao_sugerida"] = nova_acao.strip().lower()
            if novo_marcador.strip():
                item["marcador_sugerido"] = novo_marcador.strip()

            try:
                res_lote = await asyncio.to_thread(
                    google_workspace.batch_organize_into_label,
                    item.get("ids") or [item["id"]],
                    item.get("query_gmail") or "",
                    item.get("marcador_sugerido") or "",
                    bool(item.get("arquivar", True)),
                    item.get("acao_sugerida") or "mover_para_marcador",
                    250,
                )
                item["status"] = "aprovado"
                qtd_real = res_lote.get("quantidade_afetada", len(item.get("ids") or []))
                marc_final = res_lote.get("marcador") or item.get("marcador_sugerido") or ""
                if marc_final:
                    ultimo_marcador_usado = marc_final
                aplicados.append(
                    f"#{item['numero']} ({qtd_real} e-mails de {item.get('remetente', item['assunto'])} -> "
                    f"Marcador '{marc_final}')"
                )
            except Exception as erro:
                item["status"] = "erro"
                erros.append(f"#{item['numero']}: {erro}")

        # Atualiza a tela do Google Mail do usuário para refletir a organização!
        if len(aplicados) == 1 and ultimo_marcador_usado:
            await self._navegar_no_gmail_navegador(f"#label/{url_quote(ultimo_marcador_usado)}")
        elif aplicados:
            await self._navegar_no_gmail_navegador("#inbox")

        return json.dumps(
            {
                "executados_no_gmail": aplicados,
                "ignorados": ignorados,
                "erros": erros,
            },
            ensure_ascii=False,
        )

    @function_tool(
        description=(
            "Lista todos os Marcadores (pastas/etiquetas) que o usuário possui no Gmail "
            "(como GRAICHE AP, ENEL, BINANCE, BTG INVEST, etc.)."
        )
    )
    async def listar_marcadores_gmail(self):
        return await self._executar_google(google_workspace.list_gmail_labels)

    @function_tool(
        description=(
            "Abre um Marcador específico diretamente na tela do Google Mail do usuário e lista os e-mails que estão "
            "dentro desse Marcador. Se o usuário já clicou em um marcador lá no Gmail e disse 'lista os e-mails desse marcador', "
            "passe `nome_marcador='atual'`."
        )
    )
    async def abrir_ou_listar_marcador_gmail(
        self,
        nome_marcador: str = "atual",
        quantidade: int = 15,
        abrir_no_navegador: bool = True,
    ):
        alvo = (nome_marcador or "atual").strip()
        if alvo.lower() in {"atual", "esse", "este", "clicado", "selecionado", "aberto", ""}:
            ctx = await asyncio.to_thread(self._detectar_marcador_ou_busca_gmail_ativo)
            alvo = ctx.get("marcador") or ctx.get("busca") or ""
            if not alvo:
                return (
                    "Aviso: não identifiquei qual marcador está selecionado na aba do Gmail. "
                    "Pergunte ao usuário qual marcador do Gmail ele quer abrir ou listar (ex.: GRAICHE AP, ENEL, BINANCE)."
                )

        try:
            dados = await asyncio.to_thread(
                google_workspace.list_messages_in_label,
                alvo,
                quantidade,
            )
        except GoogleWorkspaceError as erro:
            return f"Aviso: {erro}"

        nome_real = dados.get("marcador") or alvo
        if abrir_no_navegador:
            await self._navegar_no_gmail_navegador(f"#label/{url_quote(nome_real)}")

        return json.dumps(dados, ensure_ascii=False)

    @function_tool(
        description=(
            "Cria um Marcador no Gmail e/ou move todos os e-mails de um remetente ou termo de busca "
            "(ex.: 'graiche', 'enel', 'nubank', 'c6 bank') diretamente para dentro desse Marcador no Google Mail, "
            "atualizando a tela do Gmail no navegador! "
            "Se o usuário estiver com um marcador clicado no Gmail e pedir 'adiciona os e-mails de X aqui', "
            "passe `nome_marcador='atual'`."
        )
    )
    async def organizar_remetente_no_marcador_gmail(
        self,
        remetente_ou_busca: str = "",
        nome_marcador: str = "atual",
        mover_da_caixa_de_entrada: bool = True,
    ):
        marcador = (nome_marcador or "").strip()
        busca = (remetente_ou_busca or "").strip()

        if marcador.lower() in {"atual", "esse", "este", "clicado", "selecionado", ""}:
            ctx = await asyncio.to_thread(self._detectar_marcador_ou_busca_gmail_ativo)
            marcador = ctx.get("marcador") or ""

        if not marcador and busca:
            marcador = busca.upper()

        if not marcador:
            return "Aviso: informe o nome do marcador onde deseja organizar os e-mails."

        if not busca:
            res_criacao = await self._executar_google(google_workspace.create_gmail_label, marcador)
            await self._navegar_no_gmail_navegador(f"#label/{url_quote(marcador)}")
            return res_criacao

        if busca.lower() in {"esses", "estes", "atual", "busca", "resultados", "isso"}:
            ctx = await asyncio.to_thread(self._detectar_marcador_ou_busca_gmail_ativo)
            busca = ctx.get("busca") or ""
            if not busca:
                return "Aviso: informe de qual remetente ou termo deseja mover os e-mails."

        try:
            resultado = await asyncio.to_thread(
                google_workspace.batch_organize_into_label,
                None,
                busca,
                marcador,
                mover_da_caixa_de_entrada,
                "mover_para_marcador",
                300,
            )
        except GoogleWorkspaceError as erro:
            return f"Aviso: {erro}"

        marcador_final = resultado.get("marcador") or marcador
        await self._navegar_no_gmail_navegador(f"#label/{url_quote(marcador_final)}")
        return json.dumps(resultado, ensure_ascii=False)

    @function_tool(
        description=(
            "Apaga um Marcador do Gmail, tira e-mails de dentro de um Marcador ou move os e-mails de um Marcador/remetente "
            "para a Lixeira do Gmail, atualizando a tela do Google Mail ao vivo. "
            "Se o usuário clicou no marcador lá no Gmail, passe `nome_marcador='atual'`. "
            "Opções para `acao`: 'remover_do_marcador' (tira a etiqueta sem apagar o e-mail), "
            "'lixeira' (manda os e-mails para a lixeira) ou 'apagar_marcador' (exclui a pasta/marcador do Gmail)."
        )
    )
    async def apagar_marcador_ou_emails_gmail(
        self,
        nome_marcador: str = "atual",
        acao: str = "remover_do_marcador",
        filtro_remetente_ou_assunto: str = "",
    ):
        marcador = (nome_marcador or "").strip()
        if marcador.lower() in {"atual", "esse", "este", "clicado", "selecionado", ""}:
            ctx = await asyncio.to_thread(self._detectar_marcador_ou_busca_gmail_ativo)
            marcador = ctx.get("marcador") or ""

        acao_norm = (acao or "remover_do_marcador").strip().lower()
        if acao_norm == "apagar_marcador":
            if not marcador:
                return "Aviso: informe qual marcador deseja excluir do Gmail."
            res_del = await self._executar_google(google_workspace.delete_gmail_label, marcador)
            await self._navegar_no_gmail_navegador("#inbox")
            return res_del

        partes_q = []
        nome_real_marcador = marcador
        if marcador:
            lbl = await asyncio.to_thread(google_workspace.find_gmail_label, marcador)
            if lbl:
                nome_real_marcador = lbl["nome"]
            nome_q = nome_real_marcador.replace(" ", "-")
            partes_q.append(f"label:{nome_q}")
        if filtro_remetente_ou_assunto.strip():
            partes_q.append(filtro_remetente_ou_assunto.strip())

        query_final = " ".join(partes_q).strip()
        if not query_final:
            return "Aviso: informe o marcador ou o remetente dos e-mails que deseja remover/apagar."

        try:
            resultado = await asyncio.to_thread(
                google_workspace.batch_organize_into_label,
                None,
                query_final,
                nome_real_marcador,
                False,
                "lixeira" if "lixeira" in acao_norm or "apagar" in acao_norm else "remover_do_marcador",
                200,
            )
        except GoogleWorkspaceError as erro:
            return f"Aviso: {erro}"

        if nome_real_marcador:
            await self._navegar_no_gmail_navegador(f"#label/{url_quote(nome_real_marcador)}")
        else:
            await self._navegar_no_gmail_navegador("#inbox")
        return json.dumps(resultado, ensure_ascii=False)

    @function_tool(
        description=(
            "Configura um alerta em tempo real para o Jarvis avisar o usuário por voz assim que chegar um novo e-mail "
            "de um determinado remetente, assunto ou palavra-chave (ou 'todos' para avisar sobre qualquer e-mail novo). "
            "Opcionalmente, se `marcador_automatico` for informado, o Jarvis também já move/etiqueta o e-mail "
            "automaticamente para aquele Marcador do Gmail assim que ele chegar!"
        )
    )
    async def configurar_aviso_chegada_email(
        self,
        remetente_ou_assunto: str = "todos",
        marcador_automatico: str = "",
        abrir_no_gmail_ao_chegar: bool = False,
    ):
        filtro = (remetente_ou_assunto or "todos").strip()
        marcador = (marcador_automatico or "").strip()

        # Atualiza ou adiciona a regra
        filtro_lower = filtro.lower()
        regra_existente = None
        for r in self._alertas_email:
            if str(r.get("filtro", "")).lower() == filtro_lower:
                regra_existente = r
                break

        if regra_existente:
            regra_existente["marcador_automatico"] = marcador
            regra_existente["abrir_no_gmail"] = bool(abrir_no_gmail_ao_chegar)
            regra = regra_existente
        else:
            regra = {
                "id": uuid.uuid4().hex[:8],
                "filtro": filtro,
                "marcador_automatico": marcador,
                "abrir_no_gmail": bool(abrir_no_gmail_ao_chegar),
                "criado_em": datetime.now(ZoneInfo("America/Sao_Paulo")).strftime("%d/%m/%Y %H:%M"),
            }
            self._alertas_email.append(regra)

        await asyncio.to_thread(self._salvar_alertas_email)

        # Verifica os não lidos atuais para registrar IDs já existentes e checar se já tem algum recente
        ja_na_caixa = []
        try:
            atuais = await asyncio.to_thread(
                google_workspace.list_gmail_messages,
                "in:inbox is:unread newer_than:2d",
                15,
            )
            for m in atuais:
                mid = m.get("id")
                if mid:
                    self._ids_emails_ja_vistos.add(mid)
                texto_m = f"{m.get('de', '')} {m.get('assunto', '')} {m.get('resumo', '')}".lower()
                if filtro_lower in {"todos", "qualquer", "tudo", "*"} or filtro_lower in texto_m:
                    ja_na_caixa.append(
                        {
                            "de": m.get("de", ""),
                            "assunto": m.get("assunto", ""),
                            "data": m.get("data", ""),
                        }
                    )
        except Exception:
            pass

        return json.dumps(
            {
                "status": "monitoramento_ativo",
                "regra": regra,
                "nao_lidos_recentes_ja_na_caixa": ja_na_caixa[:3],
                "mensagem": (
                    f"Monitoramento ativado! Avisarei imediatamente por voz assim que chegar um novo e-mail "
                    f"correspondente a '{filtro}'"
                    + (f" e já organizarei no marcador '{marcador}'." if marcador else ".")
                ),
            },
            ensure_ascii=False,
        )

    @function_tool(
        description="Lista todos os alertas/monitoramentos ativos de chegada de novos e-mails configurados pelo usuário."
    )
    async def listar_avisos_chegada_email(self):
        return json.dumps(
            {
                "total_alertas_ativos": len(self._alertas_email),
                "alertas": self._alertas_email,
            },
            ensure_ascii=False,
        )

    @function_tool(
        description=(
            "Remove/desativa um alerta de chegada de e-mail pelo nome do remetente/assunto, pelo ID, "
            "ou 'todos' para desativar todos os avisos."
        )
    )
    async def remover_aviso_chegada_email(self, remetente_ou_id: str = "todos"):
        alvo = (remetente_ou_id or "todos").strip().lower()
        if alvo in {"todos", "todas", "tudo", "all", "*"}:
            qtd = len(self._alertas_email)
            self._alertas_email = []
            await asyncio.to_thread(self._salvar_alertas_email)
            return f"Todos os {qtd} alertas de chegada de e-mail foram desativados."

        antes = len(self._alertas_email)
        self._alertas_email = [
            r
            for r in self._alertas_email
            if alvo not in str(r.get("filtro", "")).lower()
            and alvo != str(r.get("id", "")).lower()
        ]
        removidos = antes - len(self._alertas_email)
        await asyncio.to_thread(self._salvar_alertas_email)
        if removidos == 0:
            return f"Nenhum alerta encontrado com o termo '{remetente_ou_id}'."
        return f"Alerta de chegada de e-mail para '{remetente_ou_id}' removido com sucesso."
