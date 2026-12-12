"""Ferramentas de cadernos, central de arquivos e anotações rápidas extraídas de agent.py."""

import asyncio
import json
import logging
import os
import re
import shutil
import time
import unicodedata
import uuid
import zipfile
from datetime import datetime

from google.genai import types as genai_types
from livekit.agents import function_tool
from PIL import Image

import jarvis_power_tools as power_tools
import usuario_perfil
from google_workspace import GoogleWorkspaceError, google_workspace
from jarvis_automacoes import gerenciador_automacoes
from modelos_config import MODELO_PESQUISA, MODELOS_TEXTO_RAPIDO, MODELOS_VISAO
from quick_notes_drive import (
    delete_quick_note as delete_quick_note_from_drive,
    get_quick_note as get_quick_note_from_drive,
    list_quick_notes as list_quick_notes_from_drive,
    update_quick_note as update_quick_note_in_drive,
)

try:
    import pypdf
except ImportError:
    pypdf = None

logger_memoria = logging.getLogger("jarvis.memoria")

CHAVE_API = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")

# Este módulo fica em backend/tools_modulos/; workspace_arquivos continua em backend/.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class CadernosWorkspaceToolsMixin:
    """Mixin de cadernos, central de arquivos/documentos/PDFs e anotações rápidas."""

    async def _publicar_anotacao_rapida(
        self, action: str, content: str | None = None
    ) -> bool:
        if not self.board_room or not self.board_room.local_participant:
            logger_memoria.error(
                "evento=anotacao_rapida status=erro motivo=sala_indisponivel"
            )
            return False
        payload = {
            "type": "jarvis_quick_note",
            "action": action,
            "content": self._quick_note_draft if content is None else content,
        }
        try:
            await self.board_room.local_participant.publish_data(
                json.dumps(payload, ensure_ascii=False),
                reliable=True,
                topic="jarvis.workspace",
            )
            return True
        except Exception as erro:
            logger_memoria.error(
                "evento=anotacao_rapida status=erro tipo=%s",
                type(erro).__name__,
            )
            return False

    async def _anunciar_anotacao_rapida_salva(self) -> None:
        session = self._active_agent_session
        if session is None:
            logger_memoria.error(
                "evento=anotacao_rapida_salva status=erro motivo=sessao_indisponivel"
            )
            return

        try:
            fala = session.generate_reply(
                user_input=(
                    "[SISTEMA INTERNO] Diga exatamente: "
                    "\"Anotação salva com sucesso.\" Não acrescente nenhuma outra frase."
                )
            )
            await fala.wait_for_playout()
        except Exception as erro:
            logger_memoria.error(
                "evento=anotacao_rapida_salva status=erro tipo=%s",
                type(erro).__name__,
            )

    def _silenciar_resposta_anotacoes(
        self, *, limpar_turno: bool = False, interromper: bool = True
    ) -> None:
        # A alteração de instruções neste fluxo causou erro 1007; use interrupções para silenciar.
        session = self._active_agent_session
        if session is None:
            return

        if interromper:
            try:
                interrupcao = session.interrupt(force=True)

                def _verificar_interrupcao_concluida(future):
                    try:
                        future.result()
                    except asyncio.CancelledError:
                        return
                    except Exception as erro:
                        logger_memoria.warning(
                            "evento=anotacoes_interrupcao status=erro tipo=%s",
                            type(erro).__name__,
                        )

                interrupcao.add_done_callback(_verificar_interrupcao_concluida)
            except Exception as erro:
                logger_memoria.warning(
                    "evento=anotacoes_interrupcao status=erro tipo=%s",
                    type(erro).__name__,
                )

        if limpar_turno:
            try:
                session.clear_user_turn()
            except Exception as erro:
                logger_memoria.warning(
                    "evento=anotacoes_limpar_turno status=erro tipo=%s",
                    type(erro).__name__,
                )

    async def _adicionar_mensagem_chat_notebook(
        self,
        role: str,
        content: str,
        sources: list[str] | None = None,
        buscou_web: bool = False,
        notebook_id: str | None = None,
        expert: str | None = None,
        expert_name: str | None = None,
    ):
        nb_id = (notebook_id or self._active_notebook_id or "geral").strip()
        texto_limpo = (content or "").strip()
        if not texto_limpo:
            return

        pasta_nb = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id)
        if not os.path.isdir(pasta_nb):
            try:
                os.makedirs(pasta_nb, exist_ok=True)
                meta_path = os.path.join(pasta_nb, "notebook.json")
                if not os.path.isfile(meta_path):
                    with open(meta_path, "w", encoding="utf-8") as fm:
                        json.dump({
                            "id": nb_id,
                            "name": nb_id.capitalize(),
                            "createdAt": datetime.now().isoformat(),
                            "updatedAt": datetime.now().isoformat(),
                        }, fm, indent=2)
            except Exception:
                pass

        # Determina o especialista se for resposta do assistente
        id_exp = expert
        nome_exp = expert_name
        if role == "assistant" and not id_exp:
            try:
                meta_p = os.path.join(pasta_nb, "notebook.json")
                if os.path.isfile(meta_p):
                    with open(meta_p, "r", encoding="utf-8") as f_meta:
                        meta_json = json.load(f_meta)
                        id_exp = meta_json.get("expert")
            except Exception:
                pass

        chat_path = os.path.join(pasta_nb, "chat_history.json")
        msgs = []
        if os.path.isfile(chat_path):
            try:
                with open(chat_path, "r", encoding="utf-8") as f:
                    dados = json.load(f)
                    if isinstance(dados, list):
                        msgs = dados
            except Exception:
                msgs = []

        # Evita duplicar se for a mesma mensagem recente
        if msgs and msgs[-1].get("role") == role and msgs[-1].get("content") == texto_limpo:
            return

        nova_msg = {
            "id": f"msg-v-{int(time.time() * 1000)}-{role[0]}",
            "role": role,
            "content": texto_limpo,
            "timestamp": datetime.now().isoformat(),
        }
        if sources:
            nova_msg["sources"] = sources
        if buscou_web:
            nova_msg["buscouWeb"] = True
        if id_exp:
            nova_msg["expert"] = id_exp
        if nome_exp:
            nova_msg["expertName"] = nome_exp

        msgs.append(nova_msg)
        try:
            with open(chat_path, "w", encoding="utf-8") as f:
                json.dump(msgs, f, ensure_ascii=False, indent=2)
        except Exception as e:
            logger_memoria.warning("evento=salvar_chat_notebook erro=%s", e)

        # Atualiza a interface do frontend via LiveKit data topic
        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebook_chat_update",
                        "notebookId": nb_id,
                        "messages": msgs,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception as e_pub:
            logger_memoria.warning("evento=publicar_chat_notebook erro=%s", e_pub)

    def _analisar_pdf_multimodal_gemini(self, caminho: str, prompt: str) -> str:
        if not CHAVE_API:
            return "Aviso: Chave de API do Gemini não configurada no ambiente."
        try:
            tamanho = os.path.getsize(caminho)
            if tamanho > 15 * 1024 * 1024:
                return f"Aviso: PDF digitalizado muito grande ({tamanho // (1024 * 1024)} MB; limite multimodal 15 MB)."
            with open(caminho, "rb") as f:
                pdf_bytes = f.read()
        except Exception as erro:
            return f"Aviso: Não foi possível ler o PDF '{os.path.basename(caminho)}': {erro}"

        client = self._obter_genai_client()
        part_pdf = genai_types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf")
        modelos = list(MODELOS_VISAO)
        ultimo_erro = None
        for m in modelos:
            try:
                resp = client.models.generate_content(
                    model=m,
                    contents=[prompt, part_pdf],
                )
                if resp and resp.text:
                    return resp.text.strip()
            except Exception as e:
                ultimo_erro = e
                continue
        return f"Aviso: Não foi possível analisar o PDF digitalizado ({ultimo_erro})."

    def _processar_um_anexo_chat_sync(self, anexo: dict, mensagem: str = "") -> str:
        caminho = str(anexo.get("caminho") or "").strip()
        nome = str(anexo.get("nome") or (os.path.basename(caminho) if caminho else "anexo")).strip()
        mime_type = str(anexo.get("mimeType") or "").strip().lower()
        eh_imagem = bool(anexo.get("ehImagem"))
        ext = os.path.splitext(caminho or nome)[1].lower()

        if not caminho or not os.path.isfile(caminho):
            return f"[Arquivo: {nome}]\nErro: arquivo temporário não encontrado no disco ({caminho})."

        img_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
        if eh_imagem or mime_type.startswith("image/") or ext in img_exts:
            prompt_img = (
                f"Você é os olhos do JARVIS analisando a imagem '{nome}' enviada pelo usuário no chat.\n"
                + (
                    f"Pedido/pergunta do usuário: {mensagem}\n\n"
                    if mensagem
                    else "O usuário não escreveu texto adicional — faça uma análise completa, clara e objetiva do que aparece.\n\n"
                )
                + "Descreva detalhadamente em Português do Brasil: o que é a imagem, todos os textos, números, "
                + "código/erros, valores ou gráficos relevantes visíveis, para que o JARVIS consiga responder com exatidão."
            )
            try:
                with Image.open(caminho) as im:
                    analise = self._chamar_gemini_visao(im, prompt_img)
                return f"[Imagem: {nome}]\n{analise[:10000]}"
            except Exception as erro:
                return f"[Imagem: {nome}]\nErro ao abrir/analisar imagem: {erro}"

        if ext in {".xlsx", ".xlsm"}:
            try:
                import openpyxl

                wb = openpyxl.load_workbook(caminho, read_only=True, data_only=True)
                try:
                    blocos = []
                    for sheet_name in wb.sheetnames[:3]:
                        ws = wb[sheet_name]
                        linhas = []
                        for row_idx, row in enumerate(ws.iter_rows(values_only=True), start=1):
                            if row_idx > 60:
                                linhas.append("... (linhas adicionais omitidas)")
                                break
                            vals = [str(c) if c is not None else "" for c in row[:15]]
                            if any(v.strip() for v in vals):
                                linhas.append(" | ".join(vals))
                        blocos.append(f"--- Aba: {sheet_name} ---\n" + "\n".join(linhas))
                finally:
                    wb.close()
                conteudo_xlsx = "\n\n".join(blocos).strip() or "(planilha vazia)"
                return f"[Planilha Excel: {nome}]\n{conteudo_xlsx[:10000]}"
            except Exception as erro:
                return f"[Planilha Excel: {nome}]\nNão foi possível ler a planilha: {erro}"

        doc_info = self._extrair_texto_documento_ou_pdf(caminho)
        if doc_info.get("erro"):
            return f"[Arquivo: {nome}]\n{doc_info['erro']}"

        if doc_info.get("tipo") == "pdf_digitalizado":
            prompt_pdf = (
                f"Você é o módulo de leitura do JARVIS analisando o PDF digitalizado '{nome}'.\n"
                + (
                    f"Pedido do usuário: {mensagem}\n\n"
                    if mensagem
                    else "Extraia os pontos principais, datas, valores, nomes e resumo objetivo do documento em Português do Brasil."
                )
            )
            analise_pdf = self._analisar_pdf_multimodal_gemini(caminho, prompt_pdf)
            return f"[PDF digitalizado: {nome} | {doc_info.get('paginas', '?')} pág(s)]\n{analise_pdf[:10000]}"

        texto = str(doc_info.get("texto") or "").strip()
        if not texto:
            texto = "(arquivo sem texto legível)"
        info_pag = f" | {doc_info['paginas']} pág(s)" if doc_info.get("paginas") else ""
        return f"[Documento ({doc_info.get('tipo', 'arquivo')}): {nome}{info_pag}]\n{texto[:10000]}"

    def _extrair_texto_documento_ou_pdf(self, caminho_ou_id: str) -> dict:
        alvo = (caminho_ou_id or "").strip()
        if not alvo:
            return {"erro": "Nenhum arquivo ou documento informado."}

        # Verifica se é um arquivo local
        if os.path.exists(alvo):
            caminho = os.path.abspath(alvo)
            nome = os.path.basename(caminho)
            ext = os.path.splitext(caminho)[1].lower()

            if ext == ".pdf":
                if pypdf is None:
                    return {"erro": "Biblioteca pypdf não instalada no ambiente. Execute: pip install pypdf"}
                try:
                    reader = pypdf.PdfReader(caminho)
                    if reader.is_encrypted:
                        senhas_tentativa = list(usuario_perfil.obter_senhas_pdf_padrao())
                        for t_auto in gerenciador_automacoes.listar_agendados():
                            s_auto = str(t_auto.get("senha_anexo") or "").strip()
                            if s_auto and s_auto not in senhas_tentativa:
                                senhas_tentativa.insert(0, s_auto)
                        for s_try in senhas_tentativa:
                            try:
                                if reader.decrypt(s_try):
                                    break
                            except Exception:
                                continue
                    total_pags = len(reader.pages)
                    textos = []
                    for idx, pag in enumerate(reader.pages[:35], start=1):
                        txt = (pag.extract_text() or "").strip()
                        if txt:
                            textos.append(f"--- Página {idx} ---\n{txt}")
                    conteudo = "\n\n".join(textos).strip()
                    if len(conteudo) < 50:
                        return {
                            "tipo": "pdf_digitalizado",
                            "nome": nome,
                            "caminho": caminho,
                            "paginas": total_pags,
                            "texto": "(PDF digitalizado/sem camada de texto selecionável)",
                        }
                    return {
                        "tipo": "pdf",
                        "nome": nome,
                        "caminho": caminho,
                        "paginas": total_pags,
                        "texto": conteudo[:45000],
                    }
                except Exception as erro:
                    return {"erro": f"Erro ao ler PDF '{nome}': {erro}"}

            if ext in {".docx", ".doc"}:
                try:
                    with zipfile.ZipFile(caminho) as z:
                        xml_content = z.read("word/document.xml").decode("utf-8", errors="ignore")
                        paragrafos = re.findall(r"<w:p[^>]*>(.*?)</w:p>", xml_content)
                        linhas = []
                        for p in paragrafos:
                            textos = re.findall(r"<w:t[^>]*>(.*?)</w:t>", p)
                            if textos:
                                linhas.append("".join(textos))
                        texto_final = "\n".join(linhas).strip()
                        return {
                            "tipo": "docx",
                            "nome": nome,
                            "caminho": caminho,
                            "texto": texto_final[:45000],
                        }
                except Exception as erro:
                    return {"erro": f"Erro ao ler arquivo Word '{nome}': {erro}"}

            # Arquivos de texto em geral (.txt, .csv, .md, .json, .py, .log)
            try:
                for enc in ("utf-8", "latin-1", "cp1252"):
                    try:
                        with open(caminho, "r", encoding=enc) as f:
                            conteudo = f.read(45000)
                            return {
                                "tipo": "texto",
                                "nome": nome,
                                "caminho": caminho,
                                "texto": conteudo,
                            }
                    except UnicodeDecodeError:
                        continue
            except Exception as erro:
                return {"erro": f"Erro ao ler arquivo de texto '{nome}': {erro}"}

        # Se não é arquivo local, tenta ler como arquivo do Google Drive
        try:
            res_drive = google_workspace.read_drive_file(alvo)
            return {
                "tipo": "google_drive",
                "id": alvo,
                "nome": res_drive.get("nome", "Documento do Google Drive"),
                "texto": str(res_drive.get("conteudo") or "")[:45000],
            }
        except Exception:
            pass

        return {"erro": f"Não foi possível localizar o arquivo ou documento '{alvo}'."}

    @staticmethod
    def _chave_fonetica_caderno(texto: str) -> str:
        t = unicodedata.normalize("NFKD", (texto or "").lower())
        t = "".join(c for c in t if not unicodedata.combining(c))
        t = re.sub(r"[^a-z0-9\s]+", " ", t)
        t = re.sub(r"\s+", " ", t).strip()
        # Equivalências fonéticas comuns de transcrição STT em pt-BR (ex.: "midi" <-> "mide")
        t = t.replace("ph", "f").replace("y", "i").replace("k", "c").replace("w", "v")
        t = t.replace("z", "s").replace("e", "i").replace("o", "u")
        t = re.sub(r"(.)\1+", r"\1", t)
        return t

    def _extrair_contexto_arquivos_caderno(
        self, nb_id: str, max_chars_total: int = 12000, max_chars_por_arquivo: int = 6000
    ) -> tuple[list[str], str]:
        """Lista os arquivos de um caderno e extrai o texto dos documentos (PDF/DOCX/TXT) para contexto imediato."""
        pasta_nb = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id)
        if not os.path.isdir(pasta_nb):
            return [], ""

        nomes_arquivos: list[str] = []
        trechos: list[str] = []
        total_usado = 0

        for fname in sorted(os.listdir(pasta_nb)):
            if fname in ("notebook.json", "chat_history.json"):
                continue
            caminho = os.path.join(pasta_nb, fname)
            if not os.path.isfile(caminho):
                continue
            nome_limpo = re.sub(r"^[a-zA-Z0-9]{8}-", "", fname)
            tamanho_kb = round(os.path.getsize(caminho) / 1024, 1)
            nomes_arquivos.append(f"{nome_limpo} ({tamanho_kb} KB)")

            if total_usado >= max_chars_total:
                continue

            ext = os.path.splitext(fname)[1].lower()
            texto_extraido = ""
            try:
                if ext == ".pdf" and pypdf is not None:
                    reader = pypdf.PdfReader(caminho)
                    partes_pdf = []
                    for idx, pg in enumerate(reader.pages[:20]):
                        t_pg = (pg.extract_text() or "").strip()
                        if t_pg:
                            partes_pdf.append(f"[Pág. {idx + 1}] {t_pg}")
                        if sum(len(x) for x in partes_pdf) >= max_chars_por_arquivo:
                            break
                    texto_extraido = "\n".join(partes_pdf)
                elif ext in (".txt", ".md", ".csv", ".json", ".log"):
                    with open(caminho, "r", encoding="utf-8", errors="ignore") as ftxt:
                        texto_extraido = ftxt.read(max_chars_por_arquivo)
                elif ext in (".docx", ".xlsx", ".xls"):
                    texto_extraido = power_tools.ler_documento_office_local(caminho) or ""
            except Exception as err_ext:
                logger_memoria.warning("evento=extrair_arquivo_caderno arquivo=%s erro=%s", nome_limpo, err_ext)

            texto_extraido = re.sub(r"\s{3,}", "\n", texto_extraido).strip()
            if texto_extraido:
                restante = min(max_chars_por_arquivo, max_chars_total - total_usado)
                recorte = texto_extraido[:restante]
                if len(texto_extraido) > restante:
                    recorte += "\n... [documento continua — use analisar_ou_processar_arquivo_workspace para detalhes de seções específicas]"
                trechos.append(f"=== ARQUIVO: {nome_limpo} ===\n{recorte}")
                total_usado += len(recorte)

        return nomes_arquivos, "\n\n".join(trechos)

    def _resolver_caderno_por_nome(self, termo: str) -> tuple[str, str] | None:
        """Resolve o ID e o Nome amigável de um caderno com busca exata, parcial, fonética e aproximada (ex.: 'midi' -> 'MIDE')."""
        import difflib

        pasta_nb = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks")
        if not os.path.isdir(pasta_nb):
            return None

        termo_limpo = (termo or "").lower().strip()
        termo_busca = re.sub(
            r"\b(caderno|notebook|do|da|de|dos|das|o|a|os|as|painel|abra|abre|mostrar|mostre|entra|seleciona|focar|foca|no|na|arquivo|arquivos)\b",
            " ",
            termo_limpo,
        )
        termo_busca = re.sub(r"\s+", " ", termo_busca).strip()
        if not termo_busca:
            termo_busca = termo_limpo

        termo_norm = power_tools._normalizar_texto(termo_busca)
        termo_fon = self._chave_fonetica_caderno(termo_busca)

        candidatos = []
        for nb_id in os.listdir(pasta_nb):
            nb_dir = os.path.join(pasta_nb, nb_id)
            if os.path.isdir(nb_dir):
                nome = nb_id
                meta_path = os.path.join(nb_dir, "notebook.json")
                if os.path.isfile(meta_path):
                    try:
                        with open(meta_path, "r", encoding="utf-8") as fm:
                            meta = json.load(fm)
                            nome = meta.get("name", nome)
                    except Exception:
                        pass
                candidatos.append((nb_id, nome))

        # 1. Match exato (normalizado)
        for nb_id, nome in candidatos:
            nome_norm = power_tools._normalizar_texto(nome)
            id_norm = power_tools._normalizar_texto(nb_id)
            if termo_norm and (termo_norm == nome_norm or termo_norm == id_norm):
                return nb_id, nome

        # 2. Match por substring normalizada
        for nb_id, nome in candidatos:
            nome_norm = power_tools._normalizar_texto(nome)
            id_norm = power_tools._normalizar_texto(nb_id)
            if termo_norm and (termo_norm in nome_norm or termo_norm in id_norm or (len(nome_norm) >= 3 and nome_norm in termo_norm)):
                return nb_id, nome

        # 3. Match fonético exato (ex.: "MIDI" -> "MIDE")
        if termo_fon:
            for nb_id, nome in candidatos:
                if termo_fon == self._chave_fonetica_caderno(nome):
                    return nb_id, nome

        # 4. Match por similaridade aproximada (difflib)
        melhor_score = 0.0
        melhor_cand = None
        for nb_id, nome in candidatos:
            nome_norm = power_tools._normalizar_texto(nome)
            s1 = difflib.SequenceMatcher(None, termo_norm, nome_norm).ratio()
            s2 = difflib.SequenceMatcher(None, termo_fon, self._chave_fonetica_caderno(nome)).ratio()
            score = max(s1, s2)
            if score > melhor_score:
                melhor_score = score
                melhor_cand = (nb_id, nome)

        if melhor_cand and melhor_score >= 0.72:
            return melhor_cand

        return None

    async def _publicar_atualizacao_anotacoes_rapidas(self) -> None:
        if not self.board_room or not self.board_room.local_participant:
            return
        try:
            await self.board_room.local_participant.publish_data(
                json.dumps(
                    {"type": "jarvis_quick_notes_refresh"},
                    ensure_ascii=False,
                ).encode("utf-8"),
                reliable=True,
                topic="jarvis.workspace",
            )
        except Exception as error:
            logger_memoria.warning(
                "evento=anotacoes_refresh status=erro tipo=%s",
                type(error).__name__,
            )

    @function_tool(
        description=(
            "Lista as anotações rápidas privadas do usuário salvas no Google Drive e retorna "
            "número, título e ID. Use para localizar a anotação antes de ler, editar ou excluir. "
            "Essas anotações são diferentes da memória de longo prazo e dos Cadernos."
        )
    )
    async def listar_anotacoes_rapidas(self) -> str:
        try:
            notes = await asyncio.to_thread(list_quick_notes_from_drive)
        except GoogleWorkspaceError as error:
            return f"Não foi possível acessar as anotações do Google Drive: {error}"
        if not notes:
            return "Não há anotações rápidas salvas no Google Drive."
        return "Anotações rápidas (mais recentes primeiro):\n" + "\n".join(
            f"Nº {note['number']}: {note['title']} | ID: {note['id']}"
            for note in notes
        )

    @function_tool(
        description=(
            "Lê uma anotação rápida específica do Google Drive. Use o ID recebido ao listar "
            "as anotações; não invente IDs."
        )
    )
    async def ler_anotacao_rapida(self, id_anotacao: str) -> str:
        try:
            note = await asyncio.to_thread(get_quick_note_from_drive, id_anotacao)
        except GoogleWorkspaceError as error:
            return f"Não foi possível ler a anotação no Google Drive: {error}"
        if not note:
            return "Não encontrei essa anotação. Liste as anotações para confirmar o ID."
        return (
            f"Título: {note['title']}\n"
            f"ID: {note['id']}\n"
            f"Conteúdo:\n{note['content']}"
        )

    @function_tool(
        description=(
            "Edita o título e/ou conteúdo de uma anotação rápida privada. Use o ID obtido "
            "na listagem; informe somente os campos que o usuário pediu para alterar."
        )
    )
    async def editar_anotacao_rapida(
        self,
        id_anotacao: str,
        novo_titulo: str = "",
        novo_conteudo: str = "",
    ) -> str:
        updates: dict[str, str] = {}
        if novo_titulo.strip():
            updates["title"] = novo_titulo
        if novo_conteudo.strip():
            updates["content"] = novo_conteudo
        if not updates:
            return "Informe o novo título ou o novo conteúdo para editar a anotação."
        try:
            note = await asyncio.to_thread(
                update_quick_note_in_drive,
                id_anotacao,
                updates,
            )
        except GoogleWorkspaceError as error:
            return f"Não foi possível editar a anotação no Google Drive: {error}"
        if not note:
            return "Não encontrei essa anotação. Liste as anotações para confirmar o ID."
        await self._publicar_atualizacao_anotacoes_rapidas()
        return f"Anotação “{note['title']}” atualizada com sucesso no Google Drive."

    @function_tool(
        description=(
            "Exclui imediatamente uma anotação rápida e a move para a lixeira do Google Drive, sem pedir "
            "confirmação adicional. Se o usuário citar o número da anotação, liste as anotações e localize "
            "o número salvo correspondente; use o ID dessa anotação, nunca a posição atual da lista."
        )
    )
    async def excluir_anotacao_rapida(self, id_anotacao: str) -> str:
        try:
            excluida = await asyncio.to_thread(
                delete_quick_note_from_drive,
                id_anotacao,
            )
        except GoogleWorkspaceError as error:
            return f"Não foi possível excluir a anotação no Google Drive: {error}"
        if not excluida:
            return "A anotação não foi encontrada no Google Drive; nada foi excluído."
        await self._publicar_atualizacao_anotacoes_rapidas()
        return "Anotação movida para a lixeira do Google Drive."

    @function_tool(
        description=(
            "Abre e FOCA na Central de Arquivos em um caderno/notebook específico pelo nome (aceita variações fonéticas, ex.: 'MIDI' encontra 'MIDE') "
            "E CARREGA AUTOMATICAMENTE os arquivos (PDFs, contratos, documentos) e o conteúdo real de dentro desse caderno para você conversar focado no assunto. "
            "Use OBRIGATORIAMENTE sempre que o usuário pedir: 'abra o caderno X', 'vamos focar no caderno X', 'vê os arquivos do caderno X', "
            "'você consegue ver os termos/arquivos que coloquei no caderno X?', 'mostra o notebook Y', 'entra no caderno Z'. "
            "`nome_caderno`: nome ou termo aproximado do caderno (ex.: 'Contratos', 'Projeto X', 'Geral'). Se vazio, foca no caderno ativo atual."
        )
    )
    async def abrir_ou_selecionar_caderno(self, nome_caderno: str = "") -> str:
        termo = (nome_caderno or "").strip()
        if not termo or termo.lower() in ("atual", "este", "aberto", "painel"):
            nb_id = self._active_notebook_id or "geral"
            nb_nome = nb_id.capitalize()
            meta_p = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "notebook.json")
            if os.path.isfile(meta_p):
                try:
                    with open(meta_p, "r", encoding="utf-8") as fm:
                        nb_nome = json.load(fm).get("name", nb_nome)
                except Exception:
                    pass
        else:
            resolvido = self._resolver_caderno_por_nome(termo)
            if not resolvido:
                pasta_nb = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks")
                existentes = []
                if os.path.isdir(pasta_nb):
                    for f in os.listdir(pasta_nb):
                        meta_p = os.path.join(pasta_nb, f, "notebook.json")
                        if os.path.isfile(meta_p):
                            try:
                                with open(meta_p, "r", encoding="utf-8") as fm:
                                    existentes.append(json.load(fm).get("name", f))
                            except Exception:
                                pass
                return f"Não encontrei um caderno com o nome '{nome_caderno}'. Cadernos existentes: {', '.join(existentes) if existentes else 'Geral'}."
            nb_id, nb_nome = resolvido

            # Guarda anti-troca alucinada: se já há um caderno ativo (ex.: MIDE) e o modelo tentar trocar
            # para OUTRO caderno sem o usuário ter mencionado o nome desse outro caderno na última fala,
            # mantém o foco no caderno atual!
            atual_id = self._active_notebook_id or ""
            ultima_fala = (getattr(self, "_ultima_fala_usuario", "") or "").strip()
            ultima_ts = float(getattr(self, "_ultima_fala_usuario_ts", 0.0) or 0.0)
            if (
                atual_id
                and atual_id != "geral"
                and nb_id != atual_id
                and ultima_fala
                and (time.monotonic() - ultima_ts) < 120.0
            ):
                fala_norm = power_tools._normalizar_texto(ultima_fala)
                fala_fon = self._chave_fonetica_caderno(ultima_fala)
                alvo_norm = power_tools._normalizar_texto(nb_nome)
                alvo_fon = self._chave_fonetica_caderno(nb_nome)
                tokens_alvo = [t for t in re.split(r"\s+", alvo_norm) if len(t) >= 3]
                tokens_fon = [t for t in re.split(r"\s+", alvo_fon) if len(t) >= 3]
                mencionou_novo = (
                    (alvo_norm and alvo_norm in fala_norm)
                    or (alvo_fon and alvo_fon in fala_fon)
                    or any(t in fala_norm for t in tokens_alvo)
                    or any(t in fala_fon for t in tokens_fon)
                )
                if not mencionou_novo:
                    logger_memoria.warning(
                        "evento=troca_caderno_bloqueada atual=%s tentado=%s ultima_fala=%s",
                        atual_id,
                        nb_id,
                        ultima_fala,
                    )
                    nb_id = atual_id
                    nb_nome = atual_id.capitalize()
                    meta_atual = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "notebook.json")
                    if os.path.isfile(meta_atual):
                        try:
                            with open(meta_atual, "r", encoding="utf-8") as fm:
                                nb_nome = json.load(fm).get("name", nb_nome)
                        except Exception:
                            pass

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
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload_hud, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload_ws, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception as e:
            logger_memoria.error("evento=abrir_caderno erro=%s", e)

        nomes_arqs, conteudo_arqs = await asyncio.to_thread(
            self._extrair_contexto_arquivos_caderno, nb_id
        )
        if not nomes_arqs:
            return (
                f"Caderno '{nb_nome}' aberto e focado na tela. "
                "No momento ele ainda não possui arquivos enviados. O usuário pode arrastar PDFs, contratos ou imagens para dentro dele."
            )

        lista_fmt = "\n".join(f"- {n}" for n in nomes_arqs)
        bloco = (
            f"Caderno '{nb_nome}' aberto e focado na tela!\n"
            f"Arquivos dentro do caderno '{nb_nome}' ({len(nomes_arqs)}):\n{lista_fmt}\n\n"
            "INSTRUÇÃO DE FOCO: A partir de agora, foque EXCLUSIVAMENTE neste caderno e nos arquivos abaixo "
            "(não misture assuntos de outros cadernos). Confirme ao usuário os arquivos que você está vendo e converse usando o conteúdo real deles:\n\n"
            f"{conteudo_arqs}"
        )
        return bloco

    @function_tool(
        description=(
            "Cria um novo Caderno / Notebook na Central de Arquivos com o nome desejado "
            "e abre-o imediatamente na tela. "
            "Use sempre que o usuário pedir: 'crie um caderno chamado X', 'crie um notebook com o nome Y', "
            "'cria um caderno novo para tal projeto', 'adiciona um novo caderno'."
            "`nome_caderno`: o título do novo caderno (ex.: 'Contratos', 'Imposto de Renda 2026', 'Projeto X')."
        )
    )
    async def criar_novo_caderno(self, nome_caderno: str) -> str:
        nome_limpo = (nome_caderno or "").strip()
        if not nome_limpo:
            return "Por favor, informe o nome para o novo caderno."

        pasta_root = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks")
        os.makedirs(pasta_root, exist_ok=True)

        slug = re.sub(r"[^a-z0-9]+", "-", unicodedata.normalize('NFKD', nome_limpo.lower())).strip("-") or "caderno"
        nb_id = f"{slug}-{uuid.uuid4().hex[:8]}"
        nb_dir = os.path.join(pasta_root, nb_id)
        os.makedirs(nb_dir, exist_ok=True)

        meta = {
            "id": nb_id,
            "name": nome_limpo,
            "createdAt": datetime.now().isoformat(),
            "updatedAt": datetime.now().isoformat(),
        }
        with open(os.path.join(nb_dir, "notebook.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2, ensure_ascii=False)
        with open(os.path.join(nb_dir, "chat_history.json"), "w", encoding="utf-8") as f:
            json.dump([], f)

        self._active_notebook_id = nb_id
        self._workspace_panel_open = True

        # Notifica o HUD para abrir o painel de arquivos e focar no novo caderno
        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_hud_control",
                        "panel": "files",
                        "action": "open",
                        "notebookId": nb_id,
                        "notebookName": nome_limpo,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebooks_updated",
                        "activeNotebookId": nb_id,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception as e:
            logger_memoria.error("evento=criar_caderno erro_broadcast=%s", e)

        return f"Caderno '{nome_limpo}' criado e aberto na tela com sucesso."

    @function_tool(
        description=(
            "Exclui permanentemente um Caderno / Notebook e todos os seus arquivos da Central de Arquivos. "
            "ATENÇÃO: O caderno padrão 'Geral' nunca pode ser excluído. "
            "Use sempre que o usuário pedir: 'apague o caderno X', 'exclua o notebook Y', 'deleta o caderno tal'."
            "`nome_caderno`: o nome do caderno que deve ser apagado (ex.: 'Porto Panorama', 'Imóvel')."
        )
    )
    async def excluir_caderno(self, nome_caderno: str) -> str:
        resolvido = self._resolver_caderno_por_nome(nome_caderno)
        if not resolvido:
            return f"Não encontrei nenhum caderno com o nome '{nome_caderno}' para excluir."

        nb_id, nb_nome = resolvido
        if nb_id == "geral":
            return "O caderno padrão 'Geral' não pode ser excluído."

        pasta_dir = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id)
        if os.path.isdir(pasta_dir):
            try:
                await asyncio.to_thread(shutil.rmtree, pasta_dir, ignore_errors=True)
            except Exception as e:
                return f"Não foi possível excluir o caderno '{nb_nome}' ({e})."

        if self._active_notebook_id == nb_id:
            self._active_notebook_id = "geral"

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebooks_updated",
                        "activeNotebookId": self._active_notebook_id,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception:
            pass

        return f"Caderno '{nb_nome}' foi excluído com sucesso."

    @function_tool(
        description=(
            "Renomeia um Caderno / Notebook existente na Central de Arquivos. "
            "Use sempre que o usuário pedir: 'renomeie o caderno X para Y', 'muda o nome do notebook tal para Z'."
            "`nome_atual`: o nome atual do caderno que será renomeado. "
            "`novo_nome`: o novo nome desejado para o caderno."
        )
    )
    async def renomear_caderno(self, nome_atual: str, novo_nome: str) -> str:
        novo_limpo = (novo_nome or "").strip()
        if not novo_limpo:
            return "Por favor, informe o novo nome para o caderno."

        resolvido = self._resolver_caderno_por_nome(nome_atual)
        if not resolvido:
            return f"Não encontrei o caderno '{nome_atual}' para renomear."

        nb_id, nb_antigo = resolvido
        meta_path = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "notebook.json")
        meta = {"id": nb_id, "name": novo_limpo, "updatedAt": datetime.now().isoformat()}
        if os.path.isfile(meta_path):
            try:
                with open(meta_path, "r", encoding="utf-8") as fm:
                    meta = json.load(fm)
            except Exception:
                pass
        meta["name"] = novo_limpo
        meta["updatedAt"] = datetime.now().isoformat()
        with open(meta_path, "w", encoding="utf-8") as fm:
            json.dump(meta, fm, indent=2, ensure_ascii=False)

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebooks_updated",
                        "activeNotebookId": self._active_notebook_id,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception:
            pass

        return f"Caderno renomeado de '{nb_antigo}' para '{novo_limpo}' com sucesso."

    @function_tool(
        description=(
            "Define ou altera o Especialista Consultor de um Caderno / Notebook na Central de Arquivos. "
            "Especialistas disponíveis: "
            "1) 'parecer_duplo' (Parecer Duplo: Advogado + Síndico - Ideal para condomínios como Porto Panorama); "
            "2) 'advogado_condominial' (Advogado Especialista em Direito Imobiliário e Notarial); "
            "3) 'sindico_profissional' (Síndico Profissional e Gestor Predial); "
            "4) 'cfo_financeiro' (CFO & Auditor Contábil / Financeiro); "
            "5) 'medico' (Médico Perito e Medicina Baseada em Evidências); "
            "6) 'dev_senior' (Engenheiro de Software Sênior e Arquiteto); "
            "7) 'especialista_compras' (Especialista em Compras, Smart Shopping & Personal Shopper); "
            "8) 'jarvis' (JARVIS Executivo Padrão). "
            "Use sempre que o usuário pedir: 'coloque o advogado e síndico no caderno X', "
            "'defina o especialista do caderno como advogado', 'mude o especialista para médico', etc. "
            "`especialista`: nome ou termo do especialista desejado. "
            "`nome_caderno`: nome do caderno (se vazio, usa o caderno atualmente ativo)."
        )
    )
    async def definir_especialista_caderno(self, especialista: str, nome_caderno: str = "") -> str:
        esp_termo = (especialista or "").lower().strip()
        termo_nb = (nome_caderno or "").strip()

        id_especialista = "jarvis"
        nome_exib = "JARVIS Executivo"

        if any(w in esp_termo for w in ["duplo", "ambos", "dois", "advogado e sindico", "advogado e síndico", "sindico e advogado", "síndico e advogado"]):
            id_especialista = "parecer_duplo"
            nome_exib = "Parecer Duplo (Advogado + Síndico)"
        elif any(w in esp_termo for w in ["advogado", "juridico", "jurídico", "direito", "lei", "imobiliario", "imobiliário", "notarial"]):
            id_especialista = "advogado_condominial"
            nome_exib = "Advogado Condominial"
        elif any(w in esp_termo for w in ["sindico", "síndico", "predial", "gestor"]):
            id_especialista = "sindico_profissional"
            nome_exib = "Síndico Profissional"
        elif any(w in esp_termo for w in ["cfo", "financeiro", "contabil", "contábil", "auditor", "financas", "finanças"]):
            id_especialista = "cfo_financeiro"
            nome_exib = "CFO & Auditor Contábil"
        elif any(w in esp_termo for w in ["medico", "médico", "saude", "saúde", "clinico", "clínico", "doutor"]):
            id_especialista = "medico"
            nome_exib = "Médico Perito"
        elif any(w in esp_termo for w in ["dev", "programador", "desenvolvedor", "software", "engenheiro", "arquiteto", "codigo", "código"]):
            id_especialista = "dev_senior"
            nome_exib = "Engenheiro de Software Sênior"
        elif any(w in esp_termo for w in ["compra", "compras", "shopper", "shopping", "produto", "preco", "preço", "ofertas", "mercado livre", "amazon"]):
            id_especialista = "especialista_compras"
            nome_exib = "Especialista em Compras & Smart Shopping"
        elif any(w in esp_termo for w in ["jarvis", "padrao", "padrão", "executivo"]):
            id_especialista = "jarvis"
            nome_exib = "JARVIS Executivo"

        if not termo_nb or termo_nb.lower() in ("atual", "este", "aberto", "painel"):
            nb_id = self._active_notebook_id or "geral"
            nb_nome = nb_id.capitalize()
            meta_p = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "notebook.json")
            if os.path.isfile(meta_p):
                try:
                    with open(meta_p, "r", encoding="utf-8") as fm:
                        nb_nome = json.load(fm).get("name", nb_nome)
                except Exception:
                    pass
        else:
            resolvido = self._resolver_caderno_por_nome(termo_nb)
            if not resolvido:
                return f"Não encontrei o caderno '{termo_nb}' para definir o especialista."
            nb_id, nb_nome = resolvido

        pasta_nb = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id)
        os.makedirs(pasta_nb, exist_ok=True)
        meta_path = os.path.join(pasta_nb, "notebook.json")

        meta = {"id": nb_id, "name": nb_nome, "expert": id_especialista, "updatedAt": datetime.now().isoformat()}
        if os.path.isfile(meta_path):
            try:
                with open(meta_path, "r", encoding="utf-8") as fm:
                    meta = json.load(fm)
            except Exception:
                pass

        meta["expert"] = id_especialista
        meta["updatedAt"] = datetime.now().isoformat()
        with open(meta_path, "w", encoding="utf-8") as fm:
            json.dump(meta, fm, indent=2, ensure_ascii=False)

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebook_expert_updated",
                        "notebookId": nb_id,
                        "expert": id_especialista,
                        "expertName": nome_exib,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebooks_updated",
                        "activeNotebookId": self._active_notebook_id,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception:
            pass

        return f"Especialista do caderno '{nb_nome}' configurado para: **{nome_exib}**."

    @function_tool(
        description=(
            "Lista todos os Cadernos / Notebooks existentes na Central de Arquivos, informando nome, "
            "quantidade de arquivos e qual está aberto atualmente. "
            "Use sempre que o usuário perguntar: 'quais cadernos eu tenho?', 'quais notebooks existem?', "
            "'lista meus cadernos'."
        )
    )
    async def listar_cadernos(self) -> str:
        pasta_root = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks")
        if not os.path.isdir(pasta_root):
            return "Nenhum caderno encontrado. O caderno padrão é o 'Geral'."

        linhas = []
        for nb_id in os.listdir(pasta_root):
            nb_dir = os.path.join(pasta_root, nb_id)
            if not os.path.isdir(nb_dir):
                continue
            nome = nb_id.capitalize()
            meta_path = os.path.join(nb_dir, "notebook.json")
            if os.path.isfile(meta_path):
                try:
                    with open(meta_path, "r", encoding="utf-8") as fm:
                        nome = json.load(fm).get("name", nome)
                except Exception:
                    pass
            arquivos = [f for f in os.listdir(nb_dir) if f not in ("notebook.json", "chat_history.json") and os.path.isfile(os.path.join(nb_dir, f))]
            ativo_txt = " (Ativo na tela)" if nb_id == self._active_notebook_id else ""
            linhas.append(f"- 📁 **{nome}** ({len(arquivos)} arquivo(s)){ativo_txt}")

        if not linhas:
            return "Você tem apenas o caderno padrão 'Geral' no momento."

        return f"Cadernos existentes ({len(linhas)}):\n" + "\n".join(linhas)

    @function_tool(
        description=(
            "Consulta e lê o histórico completo de conversas, perguntas, análises e pareceres de um Caderno / Notebook específico na Central de Arquivos. "
            "Use OBRIGATORIAMENTE sempre que o usuário perguntar: 'o que a gente conversou da última vez?', "
            "'o que nós conversamos neste caderno?', 'o que discutimos neste caderno?', "
            "'qual foi a última coisa que falamos sobre as regras/cláusulas deste documento?', 'o que tem registrado no chat desse caderno?'. "
            "`nome_caderno`: nome do caderno que deseja consultar (se vazio ou 'atual', consulta o caderno ativo no momento, como 'Projeto X')."
        )
    )
    async def consultar_historico_conversa_caderno(self, nome_caderno: str = "") -> str:
        termo = (nome_caderno or "").strip()
        if not termo or termo in ("atual", "este", "aberto", "painel"):
            nb_id = self._active_notebook_id or "geral"
            nb_nome = nb_id.capitalize()
            meta_p = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "notebook.json")
            if os.path.isfile(meta_p):
                try:
                    with open(meta_p, "r", encoding="utf-8") as fm:
                        nb_nome = json.load(fm).get("name", nb_nome)
                except Exception:
                    pass
        else:
            resolvido = self._resolver_caderno_por_nome(termo)
            if not resolvido:
                return f"Não encontrei o caderno '{termo}' para consultar o histórico."
            nb_id, nb_nome = resolvido

            # Guarda anti-troca alucinada: se já há um caderno ativo (ex.: MIDE) e o modelo tentar trocar
            # para OUTRO caderno sem o usuário ter mencionado o nome desse outro caderno na última fala,
            # mantém o foco no caderno atual!
            atual_id = self._active_notebook_id or ""
            ultima_fala = (getattr(self, "_ultima_fala_usuario", "") or "").strip()
            ultima_ts = float(getattr(self, "_ultima_fala_usuario_ts", 0.0) or 0.0)
            if (
                atual_id
                and atual_id != "geral"
                and nb_id != atual_id
                and ultima_fala
                and (time.monotonic() - ultima_ts) < 120.0
            ):
                fala_norm = power_tools._normalizar_texto(ultima_fala)
                fala_fon = self._chave_fonetica_caderno(ultima_fala)
                alvo_norm = power_tools._normalizar_texto(nb_nome)
                alvo_fon = self._chave_fonetica_caderno(nb_nome)
                tokens_alvo = [t for t in re.split(r"\s+", alvo_norm) if len(t) >= 3]
                tokens_fon = [t for t in re.split(r"\s+", alvo_fon) if len(t) >= 3]
                mencionou_novo = (
                    (alvo_norm and alvo_norm in fala_norm)
                    or (alvo_fon and alvo_fon in fala_fon)
                    or any(t in fala_norm for t in tokens_alvo)
                    or any(t in fala_fon for t in tokens_fon)
                )
                if not mencionou_novo:
                    logger_memoria.warning(
                        "evento=troca_caderno_bloqueada atual=%s tentado=%s ultima_fala=%s",
                        atual_id,
                        nb_id,
                        ultima_fala,
                    )
                    nb_id = atual_id
                    nb_nome = atual_id.capitalize()
                    meta_atual = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "notebook.json")
                    if os.path.isfile(meta_atual):
                        try:
                            with open(meta_atual, "r", encoding="utf-8") as fm:
                                nb_nome = json.load(fm).get("name", nb_nome)
                        except Exception:
                            pass

        pasta_nb = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id)
        chat_path = os.path.join(pasta_nb, "chat_history.json")
        nomes_arqs, conteudo_arqs = await asyncio.to_thread(
            self._extrair_contexto_arquivos_caderno, nb_id, 8000, 4000
        )
        bloco_arquivos = ""
        if nomes_arqs:
            lista_fmt = "\n".join(f"- {n}" for n in nomes_arqs)
            bloco_arquivos = (
                f"\n\nArquivos presentes no caderno '{nb_nome}' ({len(nomes_arqs)}):\n{lista_fmt}\n\n"
                f"Conteúdo extraído dos arquivos do caderno '{nb_nome}':\n{conteudo_arqs}"
            )

        if not os.path.isfile(chat_path):
            if bloco_arquivos:
                return f"O caderno '{nb_nome}' ainda não tem histórico de chat, MAS possui arquivos carregados:{bloco_arquivos}"
            return f"O caderno '{nb_nome}' ainda não possui histórico de conversas nem arquivos."

        try:
            with open(chat_path, "r", encoding="utf-8") as fch:
                msgs = json.load(fch)
        except Exception as e:
            return f"Não foi possível ler as conversas do caderno '{nb_nome}' ({e}).{bloco_arquivos}"

        if not isinstance(msgs, list) or not msgs:
            if bloco_arquivos:
                return f"O caderno '{nb_nome}' ainda não tem conversas no chat, MAS possui arquivos carregados:{bloco_arquivos}"
            return f"O caderno '{nb_nome}' está vazio no momento (nenhuma conversa nem arquivo registrado)."

        # Filtra mensagens válidas e relevantes (removendo ruídos pontuais)
        mensagens_relevantes = []
        for m in msgs:
            c = (m.get("content") or "").strip()
            if len(c) < 3 or c.lower() in ("mhm.", "mhm", "¿qué?", "fine", "central de arquivos", "caderno", "что"):
                continue
            r = m.get("role", "user")
            exp_nome = m.get("expertName") or m.get("expert") or "JARVIS"
            mensagens_relevantes.append({
                "papel": "Usuário" if r == "user" else f"JARVIS ({exp_nome})",
                "texto": c,
                "data": m.get("timestamp", ""),
            })

        if not mensagens_relevantes:
            if bloco_arquivos:
                return f"O caderno '{nb_nome}' ainda não tem conversas registradas, MAS possui arquivos carregados:{bloco_arquivos}"
            return f"O caderno '{nb_nome}' não tem conversas substantivas registradas ainda."

        # Pega as últimas 10 mensagens mais relevantes
        ultimas = mensagens_relevantes[-10:]
        bloco_formatado = []
        for item in ultimas:
            txt = item["texto"]
            if len(txt) > 800:
                txt = txt[:800] + "... [continua com detalhes técnicos no caderno]"
            bloco_formatado.append(f"• **{item['papel']}**: {txt}")

        resultado = (
            f"Histórico de conversas do caderno '{nb_nome}' (total de {len(mensagens_relevantes)} interações):\n\n"
            + "\n\n".join(bloco_formatado)
            + bloco_arquivos
        )
        return resultado

    @function_tool(
        description=(
            "Limpa apenas o histórico de conversas e mensagens de um Caderno / Notebook, "
            "MANTENDO TODOS OS ARQUIVOS E DOCUMENTOS INTACTOS. "
            "Use sempre que o usuário pedir: 'limpe o histórico do caderno X', 'apague as mensagens do caderno tal', "
            "'limpar a conversa do caderno X', 'zere o chat do caderno'. "
            "`nome_caderno`: nome do caderno (se vazio ou 'atual', limpa o caderno ativo no momento)."
        )
    )
    async def limpar_historico_caderno(self, nome_caderno: str = "") -> str:
        termo = (nome_caderno or "").strip()
        if not termo or termo in ("atual", "este", "aberto", "painel"):
            nb_id = self._active_notebook_id or "geral"
            nb_nome = nb_id.capitalize()
            meta_p = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "notebook.json")
            if os.path.isfile(meta_p):
                try:
                    with open(meta_p, "r", encoding="utf-8") as fm:
                        nb_nome = json.load(fm).get("name", nb_nome)
                except Exception:
                    pass
        else:
            resolvido = self._resolver_caderno_por_nome(termo)
            if not resolvido:
                return f"Não encontrei o caderno '{termo}' para limpar o histórico."
            nb_id, nb_nome = resolvido

        chat_path = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_id, "chat_history.json")
        try:
            with open(chat_path, "w", encoding="utf-8") as fch:
                json.dump([], fch)
        except Exception as e:
            return f"Erro ao limpar histórico ({e})."

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebook_chat_cleared",
                        "notebookId": nb_id,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception:
            pass

        return f"Histórico de mensagens do caderno '{nb_nome}' limpo com sucesso. Todos os arquivos e documentos continuam salvos."

    @function_tool(
        description=(
            "Move ou transfere um arquivo/documento de um Caderno para outro Caderno na Central de Arquivos. "
            "Use sempre que o usuário pedir: 'mova o boleto para o caderno Y', "
            "'transfira o contrato para o caderno tal', 'passa o arquivo X para o caderno Y'. "
            "`nome_arquivo`: nome ou parte do nome do arquivo a ser movido (ex.: 'Boleto_39060.pdf'). "
            "`caderno_destino`: nome do caderno que receberá o arquivo (ex.: 'Projeto X'). "
            "`caderno_origem`: nome do caderno onde o arquivo está atualmente (se vazio, busca no caderno ativo ou em qualquer caderno)."
        )
    )
    async def mover_arquivo_entre_cadernos(
        self,
        nome_arquivo: str,
        caderno_destino: str,
        caderno_origem: str = "",
    ) -> str:
        res_dest = self._resolver_caderno_por_nome(caderno_destino)
        if not res_dest:
            return f"Caderno de destino '{caderno_destino}' não foi encontrado."
        id_dest, nome_dest = res_dest

        pasta_root = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks")
        termo_arq = (nome_arquivo or "").lower().strip()

        caminho_origem = None
        nome_salvo_origem = None
        id_orig = None

        if caderno_origem:
            res_orig = self._resolver_caderno_por_nome(caderno_origem)
            if res_orig:
                id_orig = res_orig[0]

        cadernos_para_buscar = [id_orig] if id_orig else [self._active_notebook_id, "geral"] + os.listdir(pasta_root)

        for cid in cadernos_para_buscar:
            cdir = os.path.join(pasta_root, cid)
            if not os.path.isdir(cdir):
                continue
            for f in os.listdir(cdir):
                if f in ("notebook.json", "chat_history.json"):
                    continue
                if termo_arq in f.lower():
                    caminho_origem = os.path.join(cdir, f)
                    nome_salvo_origem = f
                    id_orig = cid
                    break
            if caminho_origem:
                break

        if not caminho_origem or not nome_salvo_origem:
            return f"Não encontrei o arquivo '{nome_arquivo}' para mover."

        if id_orig == id_dest:
            return f"O arquivo '{nome_arquivo}' já está dentro do caderno '{nome_dest}'."

        caminho_destino_final = os.path.join(pasta_root, id_dest, nome_salvo_origem)
        try:
            await asyncio.to_thread(shutil.move, caminho_origem, caminho_destino_final)
        except Exception as e:
            return f"Erro ao mover arquivo ({e})."

        nome_limpo = re.sub(r"^[a-zA-Z0-9]{8}-", "", nome_salvo_origem)

        try:
            if self.board_room and self.board_room.local_participant:
                await self.board_room.local_participant.publish_data(
                    json.dumps({
                        "type": "jarvis_notebook_files_updated",
                        "notebookId": id_dest,
                    }, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.workspace",
                )
        except Exception:
            pass

        return f"Arquivo '{nome_limpo}' movido com sucesso para o caderno '{nome_dest}'."

    @function_tool(
        description=(
            "Lista os arquivos presentes no Caderno / Notebook ativo na tela (ou de todos os cadernos se nenhum caderno específico estiver focado). "
            "Use SOMENTE quando o usuário perguntar quais arquivos existem ('quais arquivos estão aqui?', 'quais documentos eu enviei?'). "
            "Para RESPONDER DÚVIDAS ou ANALISAR o conteúdo dos arquivos/contratos/termos do caderno ativo, use `analisar_ou_processar_arquivo_workspace(comando=...)`."
        )
    )
    async def listar_arquivos_workspace(self) -> str:
        pasta_ws = os.path.join(_BACKEND_DIR, "workspace_arquivos")
        if not os.path.isdir(pasta_ws):
            return "A Central de Arquivos está vazia no momento."

        pasta_nb = os.path.join(pasta_ws, "notebooks")
        nb_ativo = self._active_notebook_id or "geral"

        # Se há um caderno específico ativo, prioriza e isola os arquivos DELE para não misturar assuntos
        if nb_ativo and nb_ativo != "geral" and os.path.isdir(os.path.join(pasta_nb, nb_ativo)):
            nb_dir = os.path.join(pasta_nb, nb_ativo)
            nome_nb = nb_ativo.capitalize()
            meta_path = os.path.join(nb_dir, "notebook.json")
            if os.path.isfile(meta_path):
                try:
                    with open(meta_path, "r", encoding="utf-8") as fm:
                        nome_nb = json.load(fm).get("name") or nome_nb
                except Exception:
                    pass
            itens_ativos = []
            for f in sorted(os.listdir(nb_dir)):
                if f in ("notebook.json", "chat_history.json"):
                    continue
                caminho = os.path.join(nb_dir, f)
                if os.path.isfile(caminho):
                    nome_limpo = re.sub(r"^[a-zA-Z0-9]{8}-", "", f)
                    tamanho_kb = round(os.path.getsize(caminho) / 1024, 1)
                    itens_ativos.append(f"- {nome_limpo} ({tamanho_kb} KB)")
            if itens_ativos:
                return (
                    f"Arquivos do caderno ativo '{nome_nb}' ({len(itens_ativos)}):\n"
                    + "\n".join(itens_ativos)
                    + "\n(Para responder dúvidas sobre o conteúdo destes arquivos, use `analisar_ou_processar_arquivo_workspace`.)"
                )
            return f"O caderno ativo '{nome_nb}' ainda não possui arquivos enviados."

        itens = []
        if os.path.isdir(pasta_nb):
            for nb in os.listdir(pasta_nb):
                nb_dir = os.path.join(pasta_nb, nb)
                if os.path.isdir(nb_dir):
                    nome_nb = nb.capitalize()
                    meta_path = os.path.join(nb_dir, "notebook.json")
                    if os.path.isfile(meta_path):
                        try:
                            with open(meta_path, "r", encoding="utf-8") as fm:
                                meta = json.load(fm)
                                nome_nb = meta.get("name") or nome_nb
                        except Exception:
                            pass
                    for f in os.listdir(nb_dir):
                        if f in ("notebook.json", "chat_history.json"):
                            continue
                        caminho = os.path.join(nb_dir, f)
                        if os.path.isfile(caminho):
                            nome_limpo = re.sub(r"^[a-zA-Z0-9]{8}-", "", f)
                            tamanho_kb = round(os.path.getsize(caminho) / 1024, 1)
                            itens.append(f"- {nome_limpo} ({tamanho_kb} KB) [Caderno: {nome_nb}]")

        for f in os.listdir(pasta_ws):
            caminho = os.path.join(pasta_ws, f)
            if os.path.isfile(caminho):
                nome_limpo = re.sub(r"^[a-zA-Z0-9]{8}-", "", f)
                tamanho_kb = round(os.path.getsize(caminho) / 1024, 1)
                itens.append(f"- {nome_limpo} ({tamanho_kb} KB)")

        if not itens:
            return "Nenhum arquivo na Central de Arquivos. Você pode arrastar ou colar (Ctrl+V) qualquer documento no painel."

        return f"Arquivos na Central ({len(itens)}):\n" + "\n".join(itens)

    @function_tool(
        description=(
            "Lê, analisa, resume, transcreve ou responde perguntas sobre arquivos "
            "(PDFs, imagens, contratos, boletos, planilhas Excel/CSV, fotos, códigos, áudios ou textos) "
            "que o usuário colocou no Painel / Central de Arquivos do Jarvis. "
            "IMPORTANTE: Se o usuário pedir para analisar 'os arquivos', 'o conjunto', 'com base neles' ou se não especificar um arquivo único, "
            "esta ferramenta analisa TODOS os arquivos do painel juntos, cruzando as informações entre eles. "
            "Se a pergunta do usuário depender de dados externos (índices econômicos como IGP-M/IPCA, cotações, leis, etc.), "
            "ela pesquisa automaticamente na web em tempo real e calcula os valores com precisão. "
            "Se o usuário pedir para 'copiar' ou 'extrair texto', o conteúdo também é copiado para a área de transferência do Windows. "
            "`nome_arquivo`: nome específico do arquivo (se vazio, ou se for 'todos'/'conjunto'/'arquivos', analisa todos os arquivos do painel juntos). "
            "`comando`: a instrução ou pergunta do usuário (ex.: 'qual o valor e índice do reajuste?', 'resumir conjunto', 'extrair dados')."
        )
    )
    async def analisar_ou_processar_arquivo_workspace(
        self,
        nome_arquivo: str = "",
        comando: str = "analisar",
    ) -> str:
        pasta_ws = os.path.join(_BACKEND_DIR, "workspace_arquivos")
        if not os.path.isdir(pasta_ws):
            return "A Central de Arquivos está vazia. Arraste ou cole (Ctrl+V) arquivos no painel primeiro."

        arquivos_candidatos = []
        pasta_nb = os.path.join(pasta_ws, "notebooks")
        nb_ativo = self._active_notebook_id or ""
        nb_ativo_dir = os.path.join(pasta_nb, nb_ativo) if (nb_ativo and os.path.isdir(pasta_nb)) else ""

        # ISOLAMENTO DE CADERNO: se há um caderno ativo com arquivos, analisa EXCLUSIVAMENTE os arquivos dele!
        # Isso evita misturar PDFs de outros cadernos (ex.: condomínio vs mesa proprietária).
        if nb_ativo_dir and os.path.isdir(nb_ativo_dir):
            for f in os.listdir(nb_ativo_dir):
                if f in ("notebook.json", "chat_history.json"):
                    continue
                caminho = os.path.join(nb_ativo_dir, f)
                if os.path.isfile(caminho):
                    arquivos_candidatos.append((os.path.getmtime(caminho), f, caminho))

        # Só busca nos demais cadernos se o caderno ativo não tiver arquivos
        if not arquivos_candidatos:
            if os.path.isdir(pasta_nb):
                for nb in os.listdir(pasta_nb):
                    nb_dir = os.path.join(pasta_nb, nb)
                    if os.path.isdir(nb_dir):
                        for f in os.listdir(nb_dir):
                            if f in ("notebook.json", "chat_history.json"):
                                continue
                            caminho = os.path.join(nb_dir, f)
                            if os.path.isfile(caminho):
                                arquivos_candidatos.append((os.path.getmtime(caminho), f, caminho))

            for f in os.listdir(pasta_ws):
                caminho = os.path.join(pasta_ws, f)
                if os.path.isfile(caminho):
                    arquivos_candidatos.append((os.path.getmtime(caminho), f, caminho))

        if not arquivos_candidatos:
            return "Nenhum arquivo encontrado na Central de Arquivos. Arraste ou cole arquivos no painel."

        # Ordena pelo mais recente
        arquivos_candidatos.sort(key=lambda x: x[0], reverse=True)

        termo = (nome_arquivo or "").strip().lower()
        analisar_todos = termo in ("", "todos", "tudo", "conjunto", "arquivos", "documentos", "painel", "todos os arquivos")

        alvos = []
        if not analisar_todos:
            # Tenta encontrar o arquivo específico mencionado
            for _, nome_salvo, cam in arquivos_candidatos:
                if termo in nome_salvo.lower():
                    alvos.append((nome_salvo, cam))
                    break

        if not alvos:
            # Analisa todos os arquivos do painel em conjunto!
            alvos = [(nome_salvo, cam) for _, nome_salvo, cam in arquivos_candidatos]

        client = self._obter_genai_client()

        cmd_lower = (comando or "analisar").lower()
        quer_copiar = any(w in cmd_lower for w in ["copiar", "copia", "clipboard", "área de transferência", "transcrever", "ocr"])

        contents_gemini = []
        nomes_processados = []

        for i, (nome_salvo, caminho_arquivo) in enumerate(alvos):
            match = re.match(r"^[a-zA-Z0-9]{8}-(.+)$", nome_salvo)
            nome_exib = match.group(1) if match else nome_salvo
            nomes_processados.append(nome_exib)

            ext = os.path.splitext(caminho_arquivo)[1].lower().replace(".", "")
            contents_gemini.append(f"\n=== DOCUMENTO {i + 1} de {len(alvos)}: '{nome_exib}' ===\n")

            is_text = ext in ["txt", "md", "csv", "json", "py", "js", "ts", "tsx", "jsx", "html", "css", "sql", "sh", "bat", "log", "xml", "yaml", "yml"]
            is_img = ext in ["png", "jpg", "jpeg", "webp", "bmp", "gif"]
            is_pdf = ext == "pdf"

            if is_text:
                try:
                    with open(caminho_arquivo, "r", encoding="utf-8", errors="replace") as f_in:
                        txt_conteudo = f_in.read(50000)
                    contents_gemini.append(f"```{ext}\n{txt_conteudo}\n```")
                except Exception:
                    pass
            elif is_img:
                try:
                    with open(caminho_arquivo, "rb") as f_img:
                        img_bytes = f_img.read()
                    mime_img = "image/png" if ext == "png" else ("image/webp" if ext == "webp" else "image/jpeg")
                    contents_gemini.append(genai_types.Part.from_bytes(data=img_bytes, mime_type=mime_img))
                except Exception:
                    pass
            elif is_pdf:
                # Tenta pypdf primeiro para texto rápido
                extraiu_texto = False
                try:
                    if pypdf:
                        def _extrair_paginas(caminho: str) -> str:
                            reader = pypdf.PdfReader(caminho)
                            return "\n".join(p.extract_text() or "" for p in reader.pages[:10]).strip()

                        txt_pdf = await asyncio.to_thread(_extrair_paginas, caminho_arquivo)
                        if txt_pdf:
                            contents_gemini.append(f"Conteúdo do PDF:\n{txt_pdf[:40000]}")
                            extraiu_texto = True
                except Exception:
                    pass
                if not extraiu_texto:
                    try:
                        with open(caminho_arquivo, "rb") as f_pdf:
                            pdf_bytes = f_pdf.read()
                        contents_gemini.append(genai_types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf"))
                    except Exception:
                        pass

        # Busca Web inteligente sob demanda se a instrução exigir dados externos
        precisa_web = any(w in cmd_lower for w in [
            "reajuste", "aluguel", "indice", "índice", "igp", "ipca", "inpc", "selic", "cdi",
            "dolar", "dólar", "cotacao", "cotação", "lei", "artigo", "codigo civil", "código civil",
            "cnpj", "empresa", "google", "internet", "pesquis", "procur", "busc", "porcentagem", "taxa", "atual"
        ])
        snippets_web = []
        if precisa_web:
            termo_web = (
                "IGP-M IPCA acumulado 12 meses FGV hoje reajuste aluguel"
                if any(w in cmd_lower for w in ["reajuste", "aluguel", "igp", "ipca"])
                else comando[:70]
            )
            snippets_web = await asyncio.to_thread(self._buscar_web_snippets, termo_web, 3)

        if snippets_web:
            bloco_web = (
                "\n=== DADOS REAIS PESQUISADOS NA WEB EM TEMPO REAL (GOOGLE/DUCKDUCKGO) ===\n"
                + "\n".join(f"{idx+1}. {s}" for idx, s in enumerate(snippets_web))
                + "\n========================================================================\n"
            )
            contents_gemini.append(bloco_web)

        # Identifica especialista do caderno ativo
        nb_ativo_id = self._active_notebook_id or "geral"
        pasta_nb_ativo = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", nb_ativo_id)
        nb_meta_expert = "jarvis"
        nb_meta_nome = nb_ativo_id

        if os.path.isdir(pasta_nb_ativo):
            meta_json_path = os.path.join(pasta_nb_ativo, "notebook.json")
            if os.path.isfile(meta_json_path):
                try:
                    with open(meta_json_path, "r", encoding="utf-8") as f_meta:
                        meta_dict = json.load(f_meta)
                        nb_meta_expert = meta_dict.get("expert") or "jarvis"
                        nb_meta_nome = meta_dict.get("name") or nb_ativo_id
                except Exception:
                    pass

        # Se não tiver especialista explícito mas o nome for de condomínio / imobiliário, ativa Parecer Duplo por padrão
        if nb_meta_expert == "jarvis":
            nome_low = (nb_meta_nome + " " + nb_ativo_id).lower()
            if any(w in nome_low for w in ["porto", "panorama", "condominio", "condomínio", "edificio", "edifício", "predio", "prédio"]):
                nb_meta_expert = "parecer_duplo"
            elif any(w in nome_low for w in ["compra", "compras", "shopping", "shopper", "produtos", "ofertas", "precos", "preços"]):
                nb_meta_expert = "especialista_compras"

        diretrizes_especialistas = {
            "parecer_duplo": (
                "ATUAÇÃO OBRIGATÓRIA COMO COMITÊ CONDOMINIAL DUPLO:\n"
                "1) ADVOGADO ESPECIALISTA EM DIREITO CONDOMINIAL E IMOBILIÁRIO (Doutor em Direito, 20+ anos de experiência).\n"
                "2) SÍNDICO PROFISSIONAL SÊNIOR & GESTOR PREDIAL CERTIFICADO.\n\n"
                "ESTRUTURE SUA RESPOSTA EM DOIS BLOCOS CLAROS:\n"
                "### 🏛️ 1. PARECER JURÍDICO (Dr. Advogado Condominial)\n"
                "- Fundamentação legal: Código Civil (Arts. 1.331 a 1.358-U), Lei 4.591/64, Lei 8.245/91 e jurisprudência do STJ.\n"
                "- Validade de convocações, assembleias, quóruns exigidos e convenção condominial.\n"
                "- Responsabilidade civil/criminal do síndico e administradora e classificação de riscos.\n\n"
                "### 🛠️ 2. DIRETRIZ OPERACIONAL & PLANO DE AÇÃO (Síndico Profissional)\n"
                "- Normas técnicas ABNT NBR 5674 (Manutenção) e NBR 16280 (Reformas / ART), AVCB e seguro predial.\n"
                "- Finanças, fluxo de caixa, fundo de reserva, rateios e combate à inadimplência.\n"
                "- Mediação de conflitos e checklist executivo de medidas imediatas."
            ),
            "advogado_condominial": (
                "ATUAÇÃO OBRIGATÓRIA COMO ADVOGADO ESPECIALISTA EM DIREITO CONDOMINIAL E IMOBILIÁRIO:\n"
                "- Analise cada cláusula, ata, boleto ou notificação com rigor jurídico absoluto.\n"
                "- Fundamente no Código Civil (Arts. 1.331-1.358), Lei 4.591/64, jurisprudência do STJ e regimento interno.\n"
                "- Identifique nulidades, quóruns e formule minutas de notificações e salvaguardas."
            ),
            "sindico_profissional": (
                "ATUAÇÃO OBRIGATÓRIA COMO SÍNDICO PROFISSIONAL E GESTOR PREDIAL:\n"
                "- Foco em engenharia de manutenção (ABNT NBR 5674), controle de reformas (NBR 16280), AVCB e instalações.\n"
                "- Gestão de prestadores de serviços, redução de custos e saúde do fundo de reserva.\n"
                "- Aplicação imparcial do regimento interno e plano de ação imediato."
            ),
            "cfo_financeiro": (
                "ATUAÇÃO OBRIGATÓRIA COMO CFO E AUDITOR CONTÁBIL FORENSE:\n"
                "- Auditoria de receitas, despesas ordinárias vs extraordinárias e desvios de finalidade.\n"
                "- Verificação de retenções tributárias (INSS, ISS, PIS/COFINS/CSLL) e conciliação bancária.\n"
                "- Projeção de fluxo de caixa e diagnóstico de saúde financeira."
            ),
            "medico": (
                "ATUAÇÃO OBRIGATÓRIA COMO MÉDICO PERITO E ESPECIALISTA EM MEDICINA BASEADA EM EVIDÊNCIAS:\n"
                "- Análise aprofundada de laudos, exames laboratoriais e literatura médica de referência.\n"
                "- Mecanismos fisiopatológicos, diagnósticos diferenciais e alertas clínicos."
            ),
            "dev_senior": (
                "ATUAÇÃO OBRIGATÓRIA COMO ENGENHEIRO DE SOFTWARE SÊNIOR E ARQUITETO DE SISTEMAS:\n"
                "- Code review minucioso, princípios SOLID, Clean Code e complexidade O(n).\n"
                "- Diagnóstico cirúrgico de bugs e soluções prontas para produção."
            ),
            "especialista_compras": (
                "ATUAÇÃO OBRIGATÓRIA COMO ESPECIALISTA CONSULTOR DE COMPRAS & SMART SHOPPING (PERSONAL SHOPPER):\n"
                "- Comparação inteligente de preços, prazos e fretes entre opções próximas/locais (retirada rápida) vs marketplaces online (Mercado Livre, Amazon, Shopee, Magalu).\n"
                "- Auditoria criteriosa de vendedores: reputação (MercadoLíder, Platinum, Loja Oficial, nota 4.8+), quantidade total de produtos vendidos, garantia e histórico de avaliações.\n"
                "- Detecção de fraudes, anúncios suspeitos ou réplicas, sugerindo sempre a melhor relação custo-benefício e segurança para a compra."
            ),
            "jarvis": (
                "ATUAÇÃO COMO JARVIS EXECUTIVO:\n"
                "- Síntese de alto nível, raciocínio lógico, foco em resultados e clareza absoluta."
            ),
        }
        diretriz_esp = diretrizes_especialistas.get(nb_meta_expert, diretrizes_especialistas["jarvis"])

        # Monta a diretriz final da IA
        is_multi = len(nomes_processados) > 1
        aviso_web = (
            "- ATENÇÃO: Utilize os dados da pesquisa web em tempo real fornecidos acima (ex.: porcentagem acumulada do IGP-M ou IPCA) para aplicar sobre o valor do boleto e calcular o valor final exato reajustado em reais!\n"
            if snippets_web
            else ""
        )

        if is_multi:
            diretriz = (
                f"Você está operando no caderno '{nb_meta_nome}'.\n"
                f"{diretriz_esp}\n\n"
                f"O usuário forneceu {len(nomes_processados)} documentos para análise CONJUNTA E CRUZADA ({', '.join(nomes_processados)}).\n"
                f"Instrução do usuário: '{comando}'.\n\n"
                "DIRETRIZ DE ANÁLISE CRUZADA:\n"
                "- Analise TODOS os documentos em conjunto, relacionando e cruzando as informações entre eles.\n"
                "- Se um documento depender de dados presentes no outro (ex.: boleto de aluguel indicando data de reajuste e contrato/foto com o índice, percentual ou cláusula de cálculo), conecte os dados e forneça a resposta final e conclusiva com os cálculos prontos.\n"
                f"{aviso_web}"
                "- Responda com clareza e autoridade técnica no papel do especialista ativo, citando de qual documento veio cada dado."
            )
        else:
            doc_single = nomes_processados[0]
            diretriz = (
                f"Você está operando no caderno '{nb_meta_nome}'.\n"
                f"{diretriz_esp}\n\n"
                f"O usuário forneceu o documento '{doc_single}'.\n"
                f"Instrução do usuário: '{comando}'.\n"
                f"{aviso_web}"
                "Responda com profundidade técnica e autoridade no papel do especialista ativo, em português do Brasil."
            )

        # Memória Conversacional do Caderno (estilo NotebookLM)
        chat_nb_path = os.path.join(_BACKEND_DIR, "workspace_arquivos", "notebooks", self._active_notebook_id or "geral", "chat_history.json")
        if os.path.isfile(chat_nb_path):
            try:
                with open(chat_nb_path, "r", encoding="utf-8") as fch:
                    historico_nb = json.load(fch)
                    if isinstance(historico_nb, list) and historico_nb:
                        ultimas = historico_nb[-4:]
                        bloco_hist = "\n=== HISTÓRICO RECENTE DA CONVERSA NESTE CADERNO (MEMÓRIA CONTÍNUA) ===\n" + "\n\n".join(
                            f"{'Usuário' if m.get('role') == 'user' else 'JARVIS'}: {m.get('content')}"
                            for m in ultimas
                        ) + "\n=======================================================================\n"
                        contents_gemini.append(bloco_hist)
            except Exception:
                pass

        contents_gemini.append(diretriz)

        try:
            resp = await asyncio.to_thread(
                client.models.generate_content,
                model=MODELO_PESQUISA,
                contents=contents_gemini,
            )
            resultado_texto = resp.text.strip() if resp and resp.text else ""
        except Exception as e_gen:
            logger_memoria.warning("evento=analise_workspace_gemini status=erro motivo=%s", e_gen)
            resultado_texto = f"Não consegui processar a análise no momento ({e_gen})."

        if not resultado_texto:
            return f"Não foi possível extrair dados dos arquivos do painel."

        # Salva o turno na memória persistente do caderno e atualiza o painel
        self._rodar_em_segundo_plano(
            self._adicionar_mensagem_chat_notebook(
                role="user",
                content=comando or "Análise das fontes",
                sources=nomes_processados,
            )
        )
        self._rodar_em_segundo_plano(
            self._adicionar_mensagem_chat_notebook(
                role="assistant",
                content=resultado_texto,
                sources=nomes_processados,
                buscou_web=bool(snippets_web),
                expert=nb_meta_expert,
            )
        )

        if quer_copiar:
            await asyncio.to_thread(self._copiar_para_clipboard, resultado_texto)
            return (
                f"Analisei os arquivos ({', '.join(nomes_processados)}) e copiei a resposta completa para a sua área de transferência (Ctrl+V pronto).\n"
                f"Resumo: {resultado_texto[:300]}..."
            )

        return f"Análise de {len(nomes_processados)} documento(s) ({', '.join(nomes_processados)}):\n{resultado_texto}"

    @function_tool(
        description=(
            "Lê, analisa ou resume um documento ou arquivo PDF (local no computador ou no Google Drive). "
            "Se passar 'atual', detecta automaticamente o arquivo selecionado no Explorador de Arquivos, a aba do navegador aberta ou o PDF mais recente dos Downloads. "
            "Suporta PDF (.pdf), Word (.docx), texto (.txt), planilhas (.csv), markdown (.md) e documentos do Google Drive."
        )
    )
    async def ler_ou_resumir_documento_ou_pdf(
        self,
        nome_ou_caminho: str = "atual",
        pergunta_ou_foco: str = "",
    ):
        alvo = (nome_ou_caminho or "atual").strip()
        caminho_final = ""

        # 1. Se for 'atual', tenta achar o arquivo que o usuário está vendo ou selecionou
        if alvo.lower() in {"atual", "esse", "este", "aberto", "selecionado", ""}:
            # Verifica Explorador de Arquivos
            sel = await asyncio.to_thread(self._obter_selecao_explorador_arquivos)
            if sel:
                caminho_final = sel[0]
            else:
                # Verifica aba do navegador (se abriu um arquivo local ou Drive)
                aba = await asyncio.to_thread(self._obter_aba_ativa_navegador)
                url = aba.get("url", "")
                if url.startswith("file:///"):
                    from urllib.parse import unquote
                    caminho_final = unquote(url[8:]).replace("/", os.sep)
                elif "docs.google.com/" in url or "drive.google.com/" in url:
                    match_id = re.search(r"/d/([a-zA-Z0-9_-]{18,})", url) or re.search(r"[?&]id=([a-zA-Z0-9_-]{18,})", url)
                    if match_id:
                        caminho_final = match_id.group(1)

            # Se ainda não encontrou, busca o PDF ou DOCX mais recente nos Downloads ou Desktop
            if not caminho_final or not os.path.exists(caminho_final):
                def _listar_recentes() -> list[tuple[float, str]]:
                    pasta_usuario = os.path.expanduser("~")
                    pastas_busca = [
                        os.path.join(pasta_usuario, "Downloads"),
                        os.path.join(pasta_usuario, "Desktop"),
                        os.path.join(pasta_usuario, "Documents"),
                    ]
                    recentes: list[tuple[float, str]] = []
                    for p in pastas_busca:
                        if os.path.isdir(p):
                            try:
                                for it in os.listdir(p):
                                    cp = os.path.join(p, it)
                                    if os.path.isfile(cp) and cp.lower().endswith((".pdf", ".docx", ".txt", ".csv")):
                                        recentes.append((os.path.getmtime(cp), cp))
                            except Exception:
                                pass
                    return recentes

                recentes = await asyncio.to_thread(_listar_recentes)
                if recentes:
                    recentes.sort(key=lambda x: x[0], reverse=True)
                    caminho_final = recentes[0][1]
        else:
            if os.path.exists(alvo):
                caminho_final = os.path.abspath(alvo)
            else:
                caminho_final = await asyncio.to_thread(self.buscar_arquivo_local, alvo) or alvo

        if not caminho_final:
            return f"Aviso: Não consegui localizar o documento '{alvo}'. Deixe-o selecionado no Explorador de Arquivos ou informe o nome exato."

        dados = await asyncio.to_thread(self._extrair_texto_documento_ou_pdf, caminho_final)
        if dados.get("erro"):
            if dados.get("caminho") and dados.get("tipo") == "pdf_digitalizado":
                return f"O documento '{dados.get('nome')}' é um PDF digitalizado em imagem (com {dados.get('paginas')} páginas). Quer que eu analise a tela com ele aberto?"
            return f"Aviso: {dados['erro']}"

        texto_doc = dados.get("texto", "").strip()
        nome_doc = dados.get("nome", "Documento")
        total_pags = dados.get("paginas")
        info_pag = f" ({total_pags} páginas)" if total_pags else ""

        if not texto_doc:
            return f"O documento '{nome_doc}'{info_pag} está vazio ou não contém texto legível."

        foco = (pergunta_ou_foco or "").strip()
        api_key = os.environ.get("GOOGLE_API_KEY")
        if api_key:
            client = self._obter_genai_client()
            if foco:
                prompt = (
                    f"Você é o assistente inteligente Jarvis. Com base no documento '{nome_doc}'{info_pag}, responda à solicitação com clareza, precisão e objetividade.\n"
                    f"Pergunta do usuário: '{foco}'\n\n"
                    f"Conteúdo do documento:\n{texto_doc[:35000]}"
                )
            else:
                prompt = (
                    f"Você é o assistente inteligente Jarvis. Faça um resumo inteligente, conciso e estruturado do documento '{nome_doc}'{info_pag}.\n"
                    f"Destaque o assunto principal, principais tópicos, datas, valores ou conclusões mais importantes.\n\n"
                    f"Conteúdo:\n{texto_doc[:35000]}"
                )
            for m in MODELOS_TEXTO_RAPIDO:
                try:
                    resp = await asyncio.to_thread(client.models.generate_content, model=m, contents=prompt)
                    if resp and resp.text:
                        return f"Documento: '{nome_doc}'{info_pag}\n\n{resp.text.strip()}"
                except Exception:
                    continue

        return f"Documento: '{nome_doc}'{info_pag}\n\nTrecho inicial:\n{texto_doc[:3000]}"

    async def analisar_anexos_chat(self, anexos: list[dict], mensagem: str = "") -> None:
        """Processa imagens, PDFs e arquivos enviados pelo botão '+' do chat e faz o JARVIS responder."""
        if not isinstance(anexos, list) or not anexos:
            return
        anexos_validos = [a for a in anexos[:5] if isinstance(a, dict)]
        if not anexos_validos:
            return

        self._ultimos_anexos_chat = anexos_validos
        msg_limpa = (mensagem or "").strip()

        blocos_analise: list[str] = []
        nomes_arquivos: list[str] = []
        for anx in anexos_validos:
            nome = str(anx.get("nome") or os.path.basename(str(anx.get("caminho") or "anexo"))).strip()
            nomes_arquivos.append(nome)
            resultado = await asyncio.to_thread(self._processar_um_anexo_chat_sync, anx, msg_limpa)
            blocos_analise.append(resultado)

        logger_memoria.info("evento=anexo_chat_analisado qtd=%d arquivos=%s", len(anexos_validos), ", ".join(nomes_arquivos))

        pedido_txt = (
            f"Mensagem do usuário sobre o(s) anexo(s): {msg_limpa}"
            if msg_limpa
            else "O usuário enviou este(s) anexo(s) no chat sem texto adicional; analise e explique de forma clara e objetiva o conteúdo."
        )
        conteudo_combinado = "\n\n========================================\n\n".join(blocos_analise)
        try:
            self._memoria_curta.registrar_anexo(
                nomes=nomes_arquivos,
                mensagem=msg_limpa,
                analise=conteudo_combinado,
                anexos_meta=anexos_validos,
            )
        except Exception as erro_mem_anx:
            logger_memoria.warning("evento=salvar_anexo_memoria_curta status=erro motivo=%s", erro_mem_anx)

        if len(conteudo_combinado) > 24000:
            conteudo_combinado = conteudo_combinado[:24000] + "\n... (conteúdo truncado)"

        prompt_sessao = (
            f"[ANEXOS ENVIADOS NO CHAT DO JARVIS: {', '.join(nomes_arquivos)}]\n"
            f"{pedido_txt}\n\n"
            f"CONTEÚDO / ANÁLISE EXTRAÍDA:\n{conteudo_combinado}\n\n"
            "INSTRUÇÕES: Responda diretamente em Português do Brasil com base estrita no conteúdo analisado acima "
            "e guarde este contexto na conversa para responder às próximas perguntas do usuário sobre este(s) arquivo(s)."
        )
        if self._active_agent_session:
            await self._active_agent_session.generate_reply(user_input=prompt_sessao)
