import asyncio
import base64
import io
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime
from email.mime.text import MIMEText
from zoneinfo import ZoneInfo

try:
    import pypdf
except ImportError:
    pypdf = None  # type: ignore

from googleapiclient.http import MediaIoBaseUpload

from google_workspace import (
    FOLDER_MIME_TYPE,
    GMAIL_SCOPE,
    GoogleWorkspaceError,
    google_workspace,
)
import jarvis_whatsapp_agendado
import usuario_perfil

FUSO_BRASILIA = ZoneInfo("America/Sao_Paulo")
ARQUIVO_BANCO_TAREFAS = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "tarefas_agendadas.json",
)
ARQUIVO_GRUPOS_AUTOMACOES = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "grupos_automacoes.json",
)

MESES_PT = {
    1: "01 JANEIRO",
    2: "02 FEVEREIRO",
    3: "03 MARÇO",
    4: "04 ABRIL",
    5: "05 MAIO",
    6: "06 JUNHO",
    7: "07 JULHO",
    8: "08 AGOSTO",
    9: "09 SETEMBRO",
    10: "10 OUTUBRO",
    11: "11 NOVEMBRO",
    12: "12 DEZEMBRO",
}


def _escapar_query_drive(valor: str) -> str:
    return valor.replace("\\", "\\\\").replace("'", "\\'")


def buscar_ou_criar_pasta_drive(
    drive_service, nome_pasta: str, parent_id: str | None = None
) -> str:
    """Encontra ou cria dinamicamente pastas no Google Drive (suporta caminhos compostos com '/')."""
    partes = [p.strip() for p in nome_pasta.split("/") if p.strip()]
    if not partes:
        partes = [nome_pasta.strip()]

    id_atual = parent_id
    for parte in partes:
        nome_esc = _escapar_query_drive(parte)
        query = (
            f"mimeType = '{FOLDER_MIME_TYPE}' "
            f"and name = '{nome_esc}' "
            f"and trashed = false"
        )
        if id_atual:
            query += f" and '{id_atual}' in parents"

        resposta = (
            drive_service.files()
            .list(q=query, fields="files(id, name)", pageSize=10)
            .execute()
        )
        pastas = resposta.get("files", [])
        if pastas:
            id_atual = pastas[0]["id"]
            continue

        # Busca tolerante a espaços extras (ex: '2026 ' ou ' PRONTUÁRIOS PESSOAIS')
        parent_ref = id_atual or "root"
        query_tol = (
            f"'{parent_ref}' in parents and mimeType = '{FOLDER_MIME_TYPE}' and trashed = false"
        )
        res_tol = (
            drive_service.files()
            .list(q=query_tol, fields="files(id, name)", pageSize=50)
            .execute()
        )
        achou_tol = None
        for f in res_tol.get("files", []):
            if f.get("name", "").strip().lower() == parte.strip().lower():
                achou_tol = f["id"]
                break
        if achou_tol:
            id_atual = achou_tol
            continue

        metadados: dict = {
            "name": parte,
            "mimeType": FOLDER_MIME_TYPE,
        }
        if id_atual:
            metadados["parents"] = [id_atual]

        pasta_criada = (
            drive_service.files().create(body=metadados, fields="id").execute()
        )
        id_atual = pasta_criada.get("id")

    return id_atual


def resolver_pasta_destino_ano_mes(
    drive_service, id_pasta_raiz: str, pasta_raiz_nome: str, agora: datetime
) -> tuple[str, str]:
    """
    Localiza ou cria inteligentemente a pasta de destino respeitando a hierarquia do Google Drive.
    1. Verifica se dentro da pasta raiz já existe pasta de Ano (ex: '2026', '2026 ', 'Ano 2026').
    2. Se existir pasta de Ano, procura a pasta do Mês dentro dela (reconhecendo formatos como
       '2026 / 11 NOVEMBRO', '2026/11 NOVEMBRO', '11 NOVEMBRO').
    3. Se não existir a subpasta do mês dentro da pasta do ano, cria no padrão '2026 / 11 NOVEMBRO' dentro do ano.
    4. Se a raiz não tiver pasta de ano, verifica se a raiz já tem subpastas de mês diretamente.
    5. Se for um diretório novo sem pastas, cria a pasta de ano e dentro dela a subpasta do mês.
    Retorna: (id_pasta_destino, caminho_exibicao)
    """
    ano_str = str(agora.year)
    mes_num_str = f"{agora.month:02d}"
    mes_ext_str = MESES_PT.get(agora.month, f"{agora.month:02d}")
    nome_padrao_mes = f"{ano_str} / {mes_ext_str}"

    query_sub = (
        f"'{id_pasta_raiz}' in parents and mimeType = '{FOLDER_MIME_TYPE}' and trashed = false"
    )
    res = (
        drive_service.files()
        .list(q=query_sub, fields="files(id, name)", pageSize=100)
        .execute()
    )
    subpastas_raiz = res.get("files", [])

    # Procura se existe uma subpasta de Ano na raiz (ex: '2026', '2026 ', 'Ano 2026')
    id_pasta_ano = None
    nome_pasta_ano = None
    for p in subpastas_raiz:
        p_name = p.get("name", "").strip()
        if p_name == ano_str or p_name == f"Ano {ano_str}":
            id_pasta_ano = p["id"]
            nome_pasta_ano = p["name"]
            break

    # Se existe pasta de Ano, busca a pasta do Mês DENTRO dela
    if id_pasta_ano:
        query_ano = (
            f"'{id_pasta_ano}' in parents and mimeType = '{FOLDER_MIME_TYPE}' and trashed = false"
        )
        res_ano = (
            drive_service.files()
            .list(q=query_ano, fields="files(id, name)", pageSize=100)
            .execute()
        )
        subpastas_ano = res_ano.get("files", [])

        palavra_mes = mes_ext_str.split()[-1].upper()
        for p in subpastas_ano:
            p_name = p.get("name", "")
            p_norm = re.sub(r"\s+", " ", p_name.strip()).upper()
            if (mes_num_str in p_norm and palavra_mes in p_norm) or p_norm == nome_padrao_mes.upper():
                return p["id"], f"{pasta_raiz_nome} / {nome_pasta_ano.strip()} / {p_name.strip()}"

        meta = {
            "name": nome_padrao_mes,
            "mimeType": FOLDER_MIME_TYPE,
            "parents": [id_pasta_ano],
        }
        nova_pasta = drive_service.files().create(body=meta, fields="id").execute()
        return nova_pasta["id"], f"{pasta_raiz_nome} / {nome_pasta_ano.strip()} / {nome_padrao_mes}"

    # Se NÃO existe pasta de Ano, verifica se a raiz já tem subpastas diretas com mês/ano
    palavra_mes = mes_ext_str.split()[-1].upper()
    for p in subpastas_raiz:
        p_name = p.get("name", "")
        p_norm = re.sub(r"\s+", " ", p_name.strip()).upper()
        if (ano_str in p_norm and mes_num_str in p_norm and palavra_mes in p_norm):
            return p["id"], f"{pasta_raiz_nome} / {p_name.strip()}"

    # Se for uma pasta sem organização prévia, cria pasta de ano e subpasta de mês dentro dela
    meta_ano = {
        "name": ano_str,
        "mimeType": FOLDER_MIME_TYPE,
        "parents": [id_pasta_raiz],
    }
    nova_ano = drive_service.files().create(body=meta_ano, fields="id").execute()
    meta_mes = {
        "name": nome_padrao_mes,
        "mimeType": FOLDER_MIME_TYPE,
        "parents": [nova_ano["id"]],
    }
    nova_mes = drive_service.files().create(body=meta_mes, fields="id").execute()
    return nova_mes["id"], f"{pasta_raiz_nome} / {ano_str} / {nome_padrao_mes}"


def _arquivo_ja_existe_na_pasta(
    drive_service, nome_arquivo: str, pasta_id: str
) -> bool:
    nome_esc = _escapar_query_drive(nome_arquivo)
    query = (
        f"name = '{nome_esc}' "
        f"and '{pasta_id}' in parents "
        f"and trashed = false"
    )
    resp = (
        drive_service.files()
        .list(q=query, fields="files(id)", pageSize=1)
        .execute()
    )
    return bool(resp.get("files"))


def _extrair_anexos_recursivo(
    payload: dict, tipo_arquivo: str = "pdf"
) -> list[tuple[str, str, str, str | None]]:
    """Percorre recursivamente todas as camadas MIME do e-mail procurando anexos compatíveis.
    Retorna lista de tuplas: (nome_arquivo, mime_type, attachment_id, inline_data_b64).
    """
    encontrados: list[tuple[str, str, str, str | None]] = []
    filtro_ext = (tipo_arquivo or "pdf").strip().lower()

    extensoes_aceitas: tuple[str, ...] = ()
    if filtro_ext in {"pdf", ".pdf"}:
        extensoes_aceitas = (".pdf",)
    elif filtro_ext in {"xml", ".xml"}:
        extensoes_aceitas = (".xml",)
    elif filtro_ext in {"planilha", "excel", "xlsx", "csv"}:
        extensoes_aceitas = (".xlsx", ".xls", ".csv")
    elif filtro_ext in {"imagem", "foto", "png", "jpg"}:
        extensoes_aceitas = (".png", ".jpg", ".jpeg", ".webp")

    def _varrer(parte: dict):
        if not isinstance(parte, dict):
            return
        nome_arq = (parte.get("filename") or "").strip()
        mime = (parte.get("mimeType") or "application/octet-stream").lower()
        body = parte.get("body") or {}
        att_id = body.get("attachmentId")
        data_b64 = body.get("data")

        if (att_id or data_b64) and nome_arq:
            # Ignora imagens inline de assinatura de e-mail (Content-ID + inline) quando o filtro for 'todos'
            headers_parte = {
                str(h.get("name") or "").lower(): str(h.get("value") or "").lower()
                for h in (parte.get("headers") or [])
                if isinstance(h, dict)
            }
            disp = headers_parte.get("content-disposition", "")
            tem_cid = "content-id" in headers_parte or "x-attachment-id" in headers_parte
            if (
                filtro_ext in {"todos", "qualquer", "*"}
                and mime.startswith("image/")
                and "inline" in disp
                and tem_cid
            ):
                pass
            else:
                aceito = False
                if not extensoes_aceitas or filtro_ext in {"todos", "qualquer", "*"}:
                    aceito = True
                elif nome_arq.lower().endswith(extensoes_aceitas):
                    aceito = True
                elif ".pdf" in extensoes_aceitas and mime == "application/pdf":
                    aceito = True

                if aceito:
                    encontrados.append((nome_arq, mime, str(att_id or ""), data_b64))

        for sub in parte.get("parts") or []:
            _varrer(sub)

    _varrer(payload)
    return encontrados


def _desbloquear_pdf_se_protegido(
    dados_bytes: bytes,
    senha_configurada: str = "",
) -> tuple[bytes, bool]:
    """Verifica se o PDF possui senha; se tiver, destrava com a senha da automação
    (ou senhas padrão definidas no perfil local do usuário) e retorna o PDF desbloqueado."""
    if pypdf is None or not dados_bytes.startswith(b"%PDF"):
        return dados_bytes, False

    try:
        reader = pypdf.PdfReader(io.BytesIO(dados_bytes))
        if not reader.is_encrypted:
            return dados_bytes, False

        candidatas: list[str] = []
        if senha_configurada:
            for parte in re.split(r"[,;\s]+", str(senha_configurada).strip()):
                p = parte.strip()
                if p and p not in candidatas:
                    candidatas.append(p)

        # Fallbacks definidos exclusivamente no perfil local (usuario_perfil.json / .env)
        for padrao in usuario_perfil.obter_senhas_pdf_padrao():
            if padrao not in candidatas:
                candidatas.append(padrao)

        desbloqueado = False
        for tentativa in candidatas:
            try:
                status = reader.decrypt(tentativa)
                if status and int(status) > 0:
                    desbloqueado = True
                    break
            except Exception:
                continue

        if not desbloqueado:
            return dados_bytes, False

        writer = pypdf.PdfWriter()
        for pagina in reader.pages:
            writer.add_page(pagina)

        saida = io.BytesIO()
        writer.write(saida)
        bytes_limpos = saida.getvalue()
        if bytes_limpos.startswith(b"%PDF"):
            return bytes_limpos, True
    except Exception as erro:
        print(f"[JARVIS AUTOMAÇÃO] Aviso ao tentar remover senha do PDF: {erro}")

    return dados_bytes, False


def executar_rotina_consulta_site(tarefa: dict) -> dict:
    """Executa uma automação agendada de consulta autônoma em site via Agente Web CDP."""
    agora = datetime.now(FUSO_BRASILIA)
    timestamp_str = agora.strftime("%d/%m/%Y %H:%M:%S")
    nome_rotina = tarefa.get("nome") or "Monitoramento de Site"
    url = (tarefa.get("url") or "").strip()
    objetivo = (tarefa.get("objetivo") or "").strip()
    notificar_telegram = bool(tarefa.get("notificar_telegram", False))

    print(f"\n[JARVIS AUTOMAÇÃO SITE] [{timestamp_str}] Executando '{nome_rotina}' ({url})...")

    if not objetivo:
        return {
            "ok": False,
            "arquivos_salvos": [],
            "mensagem": "Objetivo da consulta de site não informado na automação.",
        }

    try:
        import jarvis_web_agent

        async def _rodar():
            res = await jarvis_web_agent.executar_agente_web(
                objetivo=objetivo,
                url=url,
                max_passos=8,
                permitir_acoes_sensiveis=False,
            )
            if notificar_telegram and res.get("resumo"):
                try:
                    import jarvis_power_tools as power_tools

                    texto_tg = f"🤖 JARVIS — {nome_rotina}\n\n{res.get('resumo', '')}"
                    await power_tools.enviar_mensagem_telegram(texto_tg)
                except Exception as e_tg:
                    print(f"[JARVIS AUTOMAÇÃO SITE] Aviso ao notificar Telegram: {e_tg}")
            return res

        resultado = asyncio.run(_rodar())
        return {
            "ok": bool(resultado.get("ok")),
            "arquivos_salvos": [],
            "url_final": resultado.get("url_final", url),
            "mensagem": resultado.get("resumo") or "Consulta de site concluída.",
        }
    except Exception as erro:
        return {
            "ok": False,
            "arquivos_salvos": [],
            "mensagem": f"Falha na automação de site '{nome_rotina}': {erro}",
        }


def executar_rotina_automacao(tarefa: dict) -> dict:
    """Executa dinamicamente uma automação configurada pelo usuário."""
    if (tarefa.get("tipo") or "").strip().lower() == "consulta_site":
        return executar_rotina_consulta_site(tarefa)
    if (tarefa.get("tipo") or "").strip().lower() == jarvis_whatsapp_agendado.TIPO_TAREFA:
        return jarvis_whatsapp_agendado.executar_rotina_whatsapp(tarefa)

    agora = datetime.now(FUSO_BRASILIA)
    timestamp_str = agora.strftime("%d/%m/%Y %H:%M:%S")
    nome_rotina = tarefa.get("nome") or "Automação"
    remetente_ou_busca = (tarefa.get("remetente_ou_busca") or "").strip()
    pasta_drive_raiz = (tarefa.get("pasta_drive") or "Automações Jarvis").strip()
    tipo_arquivo = (tarefa.get("tipo_arquivo") or "pdf").strip().lower()
    organizar_por_ano_mes = bool(tarefa.get("organizar_por_ano_mes", True))
    marcar_como_lido = bool(tarefa.get("marcar_como_lido", True))
    apenas_nao_lidos = bool(tarefa.get("apenas_nao_lidos", False))
    senha_anexo = str(tarefa.get("senha_anexo") or "").strip()
    filtro_conteudo_pdf = str(tarefa.get("filtro_conteudo_pdf") or "").strip()

    print(f"\n[JARVIS AUTOMAÇÃO] [{timestamp_str}] Executando '{nome_rotina}'...")

    if not remetente_ou_busca:
        return {
            "ok": False,
            "arquivos_salvos": [],
            "mensagem": "Filtro de busca/remetente do Gmail não informado na automação.",
        }

    try:
        with google_workspace._api_call_lock:
            gmail_service = google_workspace._service(
                "gmail", "v1", required_scopes=[GMAIL_SCOPE]
            )
            drive_service = google_workspace._service("drive", "v3")

            # 1. Estrutura de pastas no Google Drive
            id_pasta_raiz = buscar_ou_criar_pasta_drive(drive_service, pasta_drive_raiz)
            if organizar_por_ano_mes:
                id_pasta_destino, caminho_exibicao = resolver_pasta_destino_ano_mes(
                    drive_service, id_pasta_raiz, pasta_drive_raiz, agora
                )
            else:
                id_pasta_destino = id_pasta_raiz
                caminho_exibicao = pasta_drive_raiz

            # 2. Monta a query do Gmail (suporta múltiplos remetentes separados por ';', ',' ou ' OR ', e e-mails enviados para si mesmo)
            partes_q = ["(in:inbox OR -in:sent) -in:drafts -in:trash -in:spam"]
            itens_busca = [
                item.strip()
                for bloco in re.split(r"[;,]+", remetente_ou_busca)
                for item in re.split(r"\s+\bOR\b\s+", bloco.strip())
                if item.strip()
            ]
            termos_or: list[str] = []
            for item in itens_busca:
                if ":" in item:
                    termos_or.append(item)
                elif " " in item and "@" not in item:
                    termos_or.append(f'from:"{item}"')
                else:
                    termos_or.append(f"from:{item}")

            if len(termos_or) == 1:
                partes_q.append(termos_or[0])
            elif len(termos_or) > 1:
                partes_q.append("{" + " ".join(termos_or) + "}")

            partes_q.append("has:attachment")
            if tipo_arquivo in {"pdf", "xml", "xlsx", "csv"}:
                partes_q.append(f"filename:{tipo_arquivo}")
            if apenas_nao_lidos:
                partes_q.append("is:unread")
            if "newer_than:" not in remetente_ou_busca.lower() and "after:" not in remetente_ou_busca.lower():
                partes_q.append("newer_than:30d")

            query = " ".join(partes_q)
            resultado = (
                gmail_service.users()
                .messages()
                .list(userId="me", q=query, maxResults=20)
                .execute()
            )
            mensagens = resultado.get("messages", [])

            if not mensagens:
                msg_retorno = (
                    f"Nenhum novo e-mail recente encontrado para '{remetente_ou_busca}' "
                    f"(destino: '{caminho_exibicao}')."
                )
                print(f"[JARVIS AUTOMAÇÃO] {msg_retorno}")
                return {
                    "ok": True,
                    "arquivos_salvos": [],
                    "pasta_destino": caminho_exibicao,
                    "emails_processados": 0,
                    "mensagem": msg_retorno,
                }

            arquivos_salvos: list[str] = []
            arquivos_duplicados_ignorados: list[str] = []
            emails_processados = 0
            ids_ja_processados = set(tarefa.get("ids_processados") or [])
            novos_ids_processados: list[str] = list(ids_ja_processados)

            # Limite de tempo: últimos 30 dias (ids_processados já evita duplicatas)
            ts_agora = time.time()
            limite_minimo_ts = ts_agora - 30 * 86400.0

            for resumo in mensagens:
                msg_id = resumo["id"]
                if msg_id in ids_ja_processados:
                    continue

                msg = (
                    gmail_service.users()
                    .messages()
                    .get(userId="me", id=msg_id, format="full")
                    .execute()
                )

                # Verifica a data real de chegada do e-mail (internalDate em ms) para nunca puxar e-mails antigos
                internal_date_ms = float(msg.get("internalDate") or 0.0)
                if internal_date_ms > 0:
                    email_ts = internal_date_ms / 1000.0
                    if email_ts < limite_minimo_ts:
                        print(
                            f"[JARVIS AUTOMAÇÃO] Ignorando e-mail antigo (id={msg_id}) anterior à criação da automação."
                        )
                        continue

                payload = msg.get("payload") or {}
                anexos = _extrair_anexos_recursivo(payload, tipo_arquivo=tipo_arquivo)

                salvou_neste_email = False
                ignorou_duplicata_neste_email = False
                for nome_arquivo, mime_type, anexo_id, inline_b64 in anexos:
                    if anexo_id:
                        anexo = (
                            gmail_service.users()
                            .messages()
                            .attachments()
                            .get(userId="me", messageId=msg_id, id=anexo_id)
                            .execute()
                        )
                        dados_b64 = anexo.get("data", "")
                    else:
                        dados_b64 = inline_b64 or ""

                    if not dados_b64:
                        continue

                    # Bloqueio real contra duplicatas no Google Drive (inclusive entre PCs diferentes):
                    # se o arquivo já existe na pasta de destino, NÃO cria cópia com sufixo — pula!
                    if _arquivo_ja_existe_na_pasta(
                        drive_service, nome_arquivo, id_pasta_destino
                    ):
                        print(
                            f"[JARVIS AUTOMAÇÃO] Pulando duplicata já existente no Drive: '{nome_arquivo}' em '{caminho_exibicao}'."
                        )
                        arquivos_duplicados_ignorados.append(nome_arquivo)
                        ignorou_duplicata_neste_email = True
                        continue

                    dados_bytes = base64.urlsafe_b64decode(dados_b64.encode("utf-8"))
                    foi_desbloqueado = False
                    if nome_arquivo.lower().endswith(".pdf") or mime_type == "application/pdf":
                        dados_bytes, foi_desbloqueado = _desbloquear_pdf_se_protegido(
                            dados_bytes, senha_configurada=senha_anexo
                        )
                        if filtro_conteudo_pdf and pypdf is not None:
                            try:
                                reader_f = pypdf.PdfReader(io.BytesIO(dados_bytes))
                                texto_pdf = " ".join(
                                    (pg.extract_text() or "") for pg in reader_f.pages[:4]
                                )
                                texto_pdf_norm = re.sub(r"\s+", " ", texto_pdf).lower()
                                termos_filtro = [
                                    t.strip().lower()
                                    for t in re.split(r"[;,]+", filtro_conteudo_pdf)
                                    if t.strip()
                                ]
                                if termos_filtro and not any(
                                    termo in texto_pdf_norm for termo in termos_filtro
                                ):
                                    print(
                                        f"[JARVIS AUTOMAÇÃO] Ignorando '{nome_arquivo}': não contém '{filtro_conteudo_pdf}'."
                                    )
                                    continue
                            except Exception as exc_f:
                                print(
                                    f"[JARVIS AUTOMAÇÃO] Aviso ao filtrar PDF '{nome_arquivo}': {exc_f}"
                                )

                    stream = io.BytesIO(dados_bytes)

                    metadados = {
                        "name": nome_arquivo,
                        "parents": [id_pasta_destino],
                    }
                    midia = MediaIoBaseUpload(
                        stream,
                        mimetype=mime_type or "application/pdf",
                        resumable=True,
                    )
                    drive_service.files().create(
                        body=metadados, media_body=midia, fields="id, name"
                    ).execute()

                    sufixo_senha = " (senha removida)" if foi_desbloqueado else ""
                    arquivos_salvos.append(f"{nome_arquivo}{sufixo_senha}")
                    salvou_neste_email = True
                    print(
                        f"[JARVIS AUTOMAÇÃO] Sucesso: '{nome_arquivo}'{sufixo_senha} salvo em '{caminho_exibicao}'."
                    )

                if salvou_neste_email:
                    emails_processados += 1
                    if msg_id not in novos_ids_processados:
                        novos_ids_processados.append(msg_id)
                    if marcar_como_lido:
                        gmail_service.users().messages().modify(
                            userId="me",
                            id=msg_id,
                            body={"removeLabelIds": ["UNREAD"]},
                        ).execute()
                elif ignorou_duplicata_neste_email:
                    # Registra o msg_id como já tratado para não baixar novamente o mesmo anexo em execuções futuras
                    if msg_id not in novos_ids_processados:
                        novos_ids_processados.append(msg_id)

        if arquivos_salvos:
            lista_str = ", ".join(arquivos_salvos)
            msg_final = (
                f"{len(arquivos_salvos)} arquivo(s) salvo(s) ({lista_str}) "
                f"em '{caminho_exibicao}'."
            )
            if arquivos_duplicados_ignorados:
                msg_final += f" ({len(arquivos_duplicados_ignorados)} já existente(s) no Drive ignorado(s).)"
        elif arquivos_duplicados_ignorados:
            msg_final = (
                f"Nenhum arquivo novo gravado: {len(arquivos_duplicados_ignorados)} anexo(s) "
                f"já existia(m) em '{caminho_exibicao}' e foi(ram) ignorado(s) para evitar duplicação."
            )
        else:
            msg_final = "Nenhum anexo novo recente para salvar."

        return {
            "ok": True,
            "arquivos_salvos": arquivos_salvos,
            "arquivos_ignorados": arquivos_duplicados_ignorados,
            "pasta_destino": caminho_exibicao,
            "emails_processados": emails_processados,
            "ids_processados": novos_ids_processados[-100:],
            "mensagem": msg_final,
        }

    except GoogleWorkspaceError as erro_gw:
        msg_erro = f"Erro de permissão Google: {erro_gw}"
        print(f"[JARVIS AUTOMAÇÃO Erro] {msg_erro}")
        return {"ok": False, "arquivos_salvos": [], "mensagem": msg_erro}
    except Exception as e:
        msg_erro = f"Falha na execução da automação '{nome_rotina}': {e}"
        print(f"[JARVIS AUTOMAÇÃO Erro] {msg_erro}")
        return {"ok": False, "arquivos_salvos": [], "mensagem": msg_erro}


class GerenciadorAgendamentosJARVIS:
    def __init__(self, caminho_arquivo: str = ARQUIVO_BANCO_TAREFAS):
        self.caminho_arquivo = caminho_arquivo
        self._lock = threading.RLock()
        self.tarefas = self.carregar_tarefas()

    def carregar_tarefas(self) -> list[dict]:
        """Lê as tarefas do arquivo JSON local (inicia vazio, sem nenhuma automação pré-fixada)."""
        with self._lock:
            if not os.path.exists(self.caminho_arquivo):
                self.salvar_tarefas([])
                return []
            try:
                with open(self.caminho_arquivo, "r", encoding="utf-8") as f:
                    dados = json.load(f)
                    if isinstance(dados, list):
                        self.tarefas = dados
                        return dados
            except Exception:
                pass
            return []

    def salvar_tarefas(self, dados: list[dict] | None = None) -> None:
        """Persiste as tarefas atualizadas no JSON."""
        with self._lock:
            if dados is not None:
                self.tarefas = dados
            with open(self.caminho_arquivo, "w", encoding="utf-8") as f:
                json.dump(self.tarefas, f, indent=2, ensure_ascii=False)

    def criar_ou_atualizar_agendamento(
        self,
        nome: str,
        remetente_ou_busca: str,
        pasta_drive: str,
        horario: str = "08:00",
        frequencia: str = "diario",
        tipo_arquivo: str = "pdf",
        organizar_por_ano_mes: bool = True,
        marcar_como_lido: bool = True,
        ativo: bool = True,
        id_tarefa: str = "",
        senha_anexo: str = "",
    ) -> dict:
        """Cria uma nova automação ou atualiza uma existente."""
        freq_norm = (frequencia or "diario").strip().lower()
        if "hora" in freq_norm:
            freq_norm = "hora_em_hora"
        else:
            freq_norm = "diario"

        horario_limpo = (horario or "08:00").strip()
        if len(horario_limpo) == 4 and ":" in horario_limpo:
            horario_limpo = "0" + horario_limpo

        senha_limpa = str(senha_anexo or "").strip()

        with self._lock:
            self.carregar_tarefas()
            if id_tarefa:
                for t in self.tarefas:
                    if t.get("id") == id_tarefa:
                        if t.get("horario") != horario_limpo:
                            t["ultima_execucao_data"] = ""
                        t.update(
                            {
                                "nome": nome or t.get("nome", "Automação"),
                                "remetente_ou_busca": remetente_ou_busca or t.get("remetente_ou_busca", ""),
                                "pasta_drive": pasta_drive or t.get("pasta_drive", ""),
                                "tipo_arquivo": tipo_arquivo or t.get("tipo_arquivo", "pdf"),
                                "organizar_por_ano_mes": bool(organizar_por_ano_mes),
                                "marcar_como_lido": bool(marcar_como_lido),
                                "frequencia": freq_norm,
                                "horario": horario_limpo,
                                "ativo": bool(ativo),
                                "senha_anexo": senha_limpa,
                            }
                        )
                        self.salvar_tarefas()
                        return dict(t)

            novo_id = id_tarefa or f"auto-{uuid.uuid4().hex[:8]}"
            nova = {
                "id": novo_id,
                "nome": (nome or f"Automação {remetente_ou_busca}").strip(),
                "remetente_ou_busca": remetente_ou_busca.strip(),
                "pasta_drive": pasta_drive.strip(),
                "tipo_arquivo": (tipo_arquivo or "pdf").strip().lower(),
                "organizar_por_ano_mes": bool(organizar_por_ano_mes),
                "marcar_como_lido": bool(marcar_como_lido),
                "frequencia": freq_norm,
                "horario": horario_limpo,
                "ativo": bool(ativo),
                "senha_anexo": senha_limpa,
                "criado_em_ts": time.time(),
                "ids_processados": [],
                "ultima_execucao_data": "",
                "ultima_execucao_ts": 0.0,
                "ultimo_resultado": "Aguardando execução",
            }
            self.tarefas.append(nova)
            self.salvar_tarefas()
            return dict(nova)

    def criar_ou_atualizar_agendamento_site(
        self,
        nome: str,
        url: str,
        objetivo: str,
        horario: str = "09:00",
        frequencia: str = "diario",
        notificar_telegram: bool = False,
        ativo: bool = True,
        id_tarefa: str = "",
    ) -> dict:
        """Cria ou atualiza uma rotina agendada de consulta autônoma em site via CDP."""
        freq_norm = (frequencia or "diario").strip().lower()
        if "hora" in freq_norm:
            freq_norm = "hora_em_hora"
        else:
            freq_norm = "diario"

        horario_limpo = (horario or "09:00").strip()
        if len(horario_limpo) == 4 and ":" in horario_limpo:
            horario_limpo = "0" + horario_limpo

        with self._lock:
            self.carregar_tarefas()
            if id_tarefa:
                for t in self.tarefas:
                    if t.get("id") == id_tarefa:
                        if t.get("horario") != horario_limpo:
                            t["ultima_execucao_data"] = ""
                        t.update(
                            {
                                "tipo": "consulta_site",
                                "nome": nome or t.get("nome", "Monitoramento de Site"),
                                "url": (url or t.get("url", "")).strip(),
                                "objetivo": (objetivo or t.get("objetivo", "")).strip(),
                                "frequencia": freq_norm,
                                "horario": horario_limpo,
                                "notificar_telegram": bool(notificar_telegram),
                                "ativo": bool(ativo),
                            }
                        )
                        self.salvar_tarefas()
                        return dict(t)

            novo_id = id_tarefa or f"web-{uuid.uuid4().hex[:8]}"
            nova = {
                "id": novo_id,
                "tipo": "consulta_site",
                "nome": (nome or f"Monitorar {url}").strip(),
                "url": (url or "").strip(),
                "objetivo": (objetivo or "").strip(),
                "remetente_ou_busca": (url or nome or "").strip(),
                "pasta_drive": "",
                "frequencia": freq_norm,
                "horario": horario_limpo,
                "notificar_telegram": bool(notificar_telegram),
                "ativo": bool(ativo),
                "criado_em_ts": time.time(),
                "ids_processados": [],
                "ultima_execucao_data": "",
                "ultima_execucao_ts": 0.0,
                "ultimo_resultado": "Aguardando execução",
            }
            self.tarefas.append(nova)
            self.salvar_tarefas()
            return dict(nova)

    def criar_ou_atualizar_whatsapp(
        self,
        nome: str,
        destinatarios: str,
        mensagem: str = "",
        anexos: list[dict] | None = None,
        frequencia: str = "diario",
        horario: str = "09:00",
        data_unica: str = "",
        dias_semana: list[int] | None = None,
        dia_mes: int = 1,
        intervalo_horas: int = 1,
        ativo: bool = True,
        id_tarefa: str = "",
    ) -> dict:
        """Cria/atualiza uma mensagem agendada de WhatsApp (texto + anexos). Levanta ValueError se inválida."""
        with self._lock:
            self.carregar_tarefas()
            antiga = None
            if id_tarefa:
                antiga = next((t for t in self.tarefas if t.get("id") == id_tarefa), None)
            novo_id = (antiga or {}).get("id") or id_tarefa or f"wpp-{uuid.uuid4().hex[:8]}"
            tarefa = jarvis_whatsapp_agendado.montar_tarefa(
                id_existente=novo_id,
                antiga=antiga,
                nome=nome,
                destinatarios=destinatarios,
                mensagem=mensagem,
                anexos=anexos,
                frequencia=frequencia,
                horario=horario,
                data_unica=data_unica,
                dias_semana=dias_semana,
                dia_mes=dia_mes,
                intervalo_horas=intervalo_horas,
                ativo=ativo,
            )
            if antiga is not None:
                antiga.clear()
                antiga.update(tarefa)
            else:
                self.tarefas.append(tarefa)
            self.salvar_tarefas()
            return dict(tarefa)

    def excluir_agendamento(self, id_ou_nome: str) -> bool:
        termo = (id_ou_nome or "").strip().lower()
        if not termo:
            return False
        with self._lock:
            self.carregar_tarefas()
            antes = len(self.tarefas)
            self.tarefas = [
                t
                for t in self.tarefas
                if t.get("id", "").lower() != termo
                and termo not in t.get("nome", "").lower()
            ]
            if len(self.tarefas) < antes:
                self.salvar_tarefas()
                return True
            return False

    def alternar_ativo(self, id_tarefa: str, ativo: bool | None = None) -> dict | None:
        with self._lock:
            self.carregar_tarefas()
            for t in self.tarefas:
                if t.get("id") == id_tarefa:
                    t["ativo"] = (not t.get("ativo", True)) if ativo is None else bool(ativo)
                    self.salvar_tarefas()
                    return dict(t)
        return None

    def listar_agendados(self) -> list[dict]:
        with self._lock:
            self.carregar_tarefas()
            return [dict(t) for t in self.tarefas]

    def executar_agora(self, id_ou_nome_tarefa: str = "") -> dict:
        """Executa imediatamente uma automação criada pelo usuário."""
        termo = (id_ou_nome_tarefa or "").strip().lower()
        tarefa_alvo = None

        with self._lock:
            self.carregar_tarefas()
            for t in self.tarefas:
                if (
                    t.get("id", "").lower() == termo
                    or (termo and termo in t.get("id", "").lower())
                    or (termo and termo in t.get("nome", "").lower())
                    or (termo and termo in t.get("remetente_ou_busca", "").lower())
                ):
                    tarefa_alvo = t
                    break
            if tarefa_alvo is None and len(self.tarefas) == 1:
                tarefa_alvo = self.tarefas[0]

        if not tarefa_alvo:
            return {
                "ok": False,
                "mensagem": (
                    f"Automação '{id_ou_nome_tarefa}' não encontrada. "
                    "Crie uma automação primeiro clicando em '+ Criar' no painel de Automações."
                ),
            }

        resultado = executar_rotina_automacao(tarefa_alvo)
        agora = datetime.now(FUSO_BRASILIA)
        mes_atual = agora.strftime("%Y-%m")
        with self._lock:
            self.carregar_tarefas()
            for t in self.tarefas:
                if t.get("id") == tarefa_alvo.get("id"):
                    # Envio manual de WhatsApp é um teste: não consome o horário agendado de hoje
                    if t.get("tipo") != jarvis_whatsapp_agendado.TIPO_TAREFA:
                        t["ultima_execucao_data"] = agora.strftime("%Y-%m-%d")
                        t["ultima_execucao_ts"] = time.time()
                    if isinstance(resultado.get("ids_processados"), list):
                        t["ids_processados"] = resultado["ids_processados"]
                    self._atualizar_status_mensal_item(t, resultado, mes_atual)
                    t["ultimo_resultado"] = (
                        f"[{agora.strftime('%d/%m %H:%M')}] {resultado.get('mensagem', '')}"
                    )
                    break
            self.salvar_tarefas()

        if resultado.get("ok") and (resultado.get("arquivos_salvos") or []):
            try:
                disparos = verificar_e_disparar_grupos()
                if disparos:
                    resultado["grupos_disparados"] = disparos
            except Exception as exc:
                print(f"[JARVIS GRUPO] Erro ao verificar grupos: {exc}")

        return resultado

    @staticmethod
    def _contar_alvos_mensais(tarefa: dict) -> int:
        """Conta quantas empresas/cláusulas 'OR' distintas a rotina mensal espera (ex.: 'ENEL OR Vivo OR Graiche' -> 3)."""
        busca = str(tarefa.get("remetente_ou_busca") or "").strip()
        if not busca:
            return 1
        partes_or = [p.strip() for p in re.split(r"\s+\bOR\b\s+", busca) if p.strip()]
        return max(1, len(partes_or))

    @classmethod
    def _atualizar_status_mensal_item(cls, item: dict, res: dict, mes_atual: str) -> None:
        """Atualiza os arquivos coletados no mês e marca 'concluido_mes' quando a meta mensal da rotina é atingida."""
        if not res.get("ok"):
            return
        novos = list(res.get("arquivos_salvos") or [])
        ignorados = list(res.get("arquivos_ignorados") or [])
        if not novos and not ignorados:
            return

        if item.get("mes_contador") != mes_atual:
            item["mes_contador"] = mes_atual
            item["arquivos_mes_atual"] = []

        atuais = list(item.get("arquivos_mes_atual") or [])
        for arq in novos + ignorados:
            nome_limpo = str(arq).replace(" (senha removida)", "").strip()
            if nome_limpo and nome_limpo not in atuais:
                atuais.append(nome_limpo)
        item["arquivos_mes_atual"] = atuais[-30:]

        meta_mensal = cls._contar_alvos_mensais(item)
        if len(atuais) >= meta_mensal:
            item["concluido_mes"] = mes_atual

    def verificar_e_executar_pendentes(self) -> list[dict]:
        """Verifica se alguma rotina ativa atingiu o horário programado e a executa (com bloqueio mensal real)."""
        agora = datetime.now(FUSO_BRASILIA)
        data_hoje = agora.strftime("%Y-%m-%d")
        mes_atual = agora.strftime("%Y-%m")
        hora_atual = agora.strftime("%H:%M")
        ts_atual = time.time()

        resultados_disparados: list[dict] = []

        with self._lock:
            self.carregar_tarefas()
            tarefas_ativas = [dict(t) for t in self.tarefas if t.get("ativo", True)]

        for t in tarefas_ativas:
            # Mensagens agendadas de WhatsApp têm motor próprio (janela de atraso, retentativa, dono do PC)
            if t.get("tipo") == jarvis_whatsapp_agendado.TIPO_TAREFA:
                veredito = jarvis_whatsapp_agendado.avaliar_agendamento(t, agora, ts_atual)
                if veredito == "aguardar":
                    continue
                if veredito == "perdida":
                    with self._lock:
                        self.carregar_tarefas()
                        for item in self.tarefas:
                            if item.get("id") == t.get("id"):
                                item["ativo"] = False
                                item["ultimo_resultado"] = (
                                    f"[{agora.strftime('%d/%m %H:%M')}] Não enviada: o JARVIS estava fechado "
                                    "no horário agendado."
                                )
                                break
                        self.salvar_tarefas()
                    continue
                res_w = executar_rotina_automacao(t)
                with self._lock:
                    self.carregar_tarefas()
                    for item in self.tarefas:
                        if item.get("id") == t.get("id"):
                            jarvis_whatsapp_agendado.registrar_resultado(item, res_w, agora, ts_atual)
                            break
                    self.salvar_tarefas()
                resultados_disparados.append({"tarefa": t.get("nome", t.get("id")), **res_w})
                continue

            # Bloqueio mensal REAL: rotinas organizadas por ANO/MÊS já concluídas no mês atual (FEITA NO MÊS)
            # não voltam a rodar automaticamente até o mês seguinte.
            if (
                t.get("tipo") != "consulta_site"
                and t.get("organizar_por_ano_mes", False)
                and t.get("concluido_mes") == mes_atual
            ):
                continue

            freq = t.get("frequencia", "diario")
            horario_alvo = t.get("horario", "08:00")
            ultima_data = t.get("ultima_execucao_data", "")
            ultimo_ts = float(t.get("ultima_execucao_ts") or 0.0)

            deve_rodar = False
            if freq == "diario":
                if hora_atual >= horario_alvo and ultima_data != data_hoje:
                    deve_rodar = True
            elif freq == "hora_em_hora":
                if (ts_atual - ultimo_ts) >= 3600.0:
                    deve_rodar = True

            if deve_rodar:
                res = executar_rotina_automacao(t)
                with self._lock:
                    self.carregar_tarefas()
                    for item in self.tarefas:
                        if item.get("id") == t.get("id"):
                            item["ultima_execucao_data"] = data_hoje
                            item["ultima_execucao_ts"] = ts_atual
                            if isinstance(res.get("ids_processados"), list):
                                item["ids_processados"] = res["ids_processados"]
                            self._atualizar_status_mensal_item(item, res, mes_atual)
                            item["ultimo_resultado"] = (
                                f"[{agora.strftime('%d/%m %H:%M')}] {res.get('mensagem', '')}"
                            )
                            break
                    self.salvar_tarefas()
                resultados_disparados.append(
                    {
                        "tarefa": t.get("nome", t.get("id")),
                        **res,
                    }
                )

        if resultados_disparados:
            try:
                verificar_e_disparar_grupos()
            except Exception as exc:
                print(f"[JARVIS GRUPO] Erro ao verificar grupos: {exc}")

        return resultados_disparados


def carregar_grupos() -> list[dict]:
    if not os.path.exists(ARQUIVO_GRUPOS_AUTOMACOES):
        return []
    try:
        with open(ARQUIVO_GRUPOS_AUTOMACOES, "r", encoding="utf-8") as f:
            dados = json.load(f)
            return dados if isinstance(dados, list) else []
    except Exception:
        return []


def salvar_grupos(grupos: list[dict]) -> None:
    with open(ARQUIVO_GRUPOS_AUTOMACOES, "w", encoding="utf-8") as f:
        json.dump(grupos, f, indent=2, ensure_ascii=False)


def _enviar_whatsapp_grupo(destino: str, mensagem: str) -> tuple[bool, str]:
    payload = json.dumps({"to": destino, "message": mensagem}, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        "http://127.0.0.1:3011/send",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("ok"):
                return True, f"WhatsApp enviado para {destino}"
            return False, f"WhatsApp erro: {data.get('error', 'desconhecido')}"
    except urllib.error.HTTPError as exc:
        try:
            err_body = exc.read().decode("utf-8", errors="replace")
        except Exception:
            err_body = str(exc)
        return False, f"WhatsApp erro ({exc.code}): {err_body}"
    except Exception as exc:
        return False, f"WhatsApp indisponível ({exc})"


def _enviar_email_grupo(destino: str, assunto: str, mensagem: str) -> tuple[bool, str]:
    try:
        with google_workspace._api_call_lock:
            gmail = google_workspace._service("gmail", "v1", required_scopes=[GMAIL_SCOPE])
            mime = MIMEText(mensagem, "plain", "utf-8")
            mime["To"] = destino
            mime["Subject"] = assunto
            raw = base64.urlsafe_b64encode(mime.as_bytes()).decode("ascii")
            gmail.users().messages().send(userId="me", body={"raw": raw}).execute()
        return True, f"E-mail enviado para {destino}"
    except Exception as exc:
        return False, f"E-mail erro: {exc}"


def verificar_e_disparar_grupos(force_group_id: str | None = None) -> list[dict]:
    """
    Verifica grupos de automações: quando todas as tarefas ativas do grupo
    tiverem concluído no mês atual (concluido_mes == YYYY-MM), dispara
    WhatsApp e/ou E-mail uma única vez no mês (ou imediatamente se force_group_id).
    """
    agora = datetime.now(FUSO_BRASILIA)
    mes_atual = agora.strftime("%Y-%m")
    mes_nome = MESES_PT.get(agora.month, mes_atual)
    tarefas = gerenciador_automacoes.carregar_tarefas()
    grupos = carregar_grupos()
    if not grupos:
        return []

    resultados: list[dict] = []
    mudou = False

    for g in grupos:
        gid = g.get("id", "")
        if force_group_id and gid != force_group_id:
            continue
        if not force_group_id and not g.get("ativo", True):
            continue

        nome_grupo = (g.get("nome") or "").strip()
        if not nome_grupo:
            continue

        membros = [
            t
            for t in tarefas
            if t.get("ativo", True)
            and (t.get("grupo") or "").strip().lower() == nome_grupo.lower()
        ]
        if not membros and not force_group_id:
            continue

        todas_ok = bool(membros) and all(t.get("concluido_mes") == mes_atual for t in membros)
        if not force_group_id:
            if not todas_ok:
                continue
            if g.get("ultimo_disparo_mes") == mes_atual:
                continue

        nomes_tarefas = ", ".join(t.get("nome", "?") for t in membros) or "(sem tarefas)"
        ctx = {"mes": mes_nome, "grupo": nome_grupo, "tarefas": nomes_tarefas}

        def _fmt(tpl: str) -> str:
            out = tpl or ""
            for k, v in ctx.items():
                out = out.replace("{" + k + "}", v)
            return out

        logs: list[str] = []
        ok_geral = True

        wpp_dest = (g.get("whatsapp_destino") or "").strip()
        wpp_msg = _fmt(
            g.get("whatsapp_mensagem")
            or "Olá! Todos os boletos do grupo {grupo} ({mes}) — {tarefas} — já foram salvos no Google Drive."
        )
        if wpp_dest:
            ok_w, msg_w = _enviar_whatsapp_grupo(wpp_dest, wpp_msg)
            logs.append(msg_w)
            ok_geral = ok_geral and ok_w

        mail_dest = (g.get("email_destino") or "").strip()
        mail_subj = _fmt(g.get("email_assunto") or "Boletos {mes} salvos no Drive ({grupo})")
        mail_msg = _fmt(
            g.get("email_mensagem")
            or "Olá,\n\nTodos os arquivos do grupo {grupo} referentes a {mes} ({tarefas}) já estão disponíveis no Google Drive.\n\nAtenciosamente,\nJARVIS"
        )
        if mail_dest:
            ok_e, msg_e = _enviar_email_grupo(mail_dest, mail_subj, mail_msg)
            logs.append(msg_e)
            ok_geral = ok_geral and ok_e

        if not wpp_dest and not mail_dest:
            logs.append("Nenhum destinatário (WhatsApp ou E-mail) configurado no grupo.")
            ok_geral = False

        resumo = f"[{agora.strftime('%d/%m %H:%M')}] " + " | ".join(logs)
        if ok_geral and not force_group_id:
            g["ultimo_disparo_mes"] = mes_atual
        elif ok_geral and force_group_id:
            g["ultimo_disparo_mes"] = mes_atual
        g["ultimo_resultado"] = resumo
        mudou = True
        resultados.append({"grupo": nome_grupo, "ok": ok_geral, "mensagem": resumo})

    if mudou:
        salvar_grupos(grupos)
    return resultados


def listar_pastas_drive(parent_id: str = "root", query: str = "") -> dict:
    """Lista subpastas do Google Drive (ou busca pastas pelo nome em todo o Drive)."""
    parent_id = (parent_id or "root").strip() or "root"
    query = (query or "").strip()
    try:
        with google_workspace._api_call_lock:
            drive_service = google_workspace._service("drive", "v3")
            if query:
                q_esc = _escapar_query_drive(query)
                q = (
                    f"mimeType = '{FOLDER_MIME_TYPE}' "
                    f"and trashed = false "
                    f"and name contains '{q_esc}'"
                )
                resp = (
                    drive_service.files()
                    .list(
                        q=q,
                        fields="files(id, name, parents)",
                        orderBy="name",
                        pageSize=40,
                    )
                    .execute()
                )
                files = resp.get("files", [])
                parent_cache: dict[str, tuple[str, list[str]]] = {}

                def _resolve_path(folder_obj: dict) -> str:
                    parts = [folder_obj.get("name", "")]
                    curr_parents = folder_obj.get("parents") or []
                    hops = 0
                    while curr_parents and hops < 5:
                        pid = curr_parents[0]
                        if pid == "root":
                            break
                        if pid not in parent_cache:
                            try:
                                meta = (
                                    drive_service.files()
                                    .get(fileId=pid, fields="id, name, parents")
                                    .execute()
                                )
                                parent_cache[pid] = (
                                    meta.get("name", ""),
                                    meta.get("parents") or [],
                                )
                            except Exception:
                                parent_cache[pid] = ("", [])
                        pname, pparents = parent_cache[pid]
                        if not pname or pname.lower() in ("my drive", "meu drive"):
                            break
                        parts.insert(0, pname)
                        curr_parents = pparents
                        hops += 1
                    return " / ".join(p for p in parts if p)

                folders = [
                    {
                        "id": f["id"],
                        "name": f.get("name", ""),
                        "path": _resolve_path(f),
                    }
                    for f in files
                ]
                return {"ok": True, "folders": folders}

            pid_esc = _escapar_query_drive(parent_id)
            q = (
                f"'{pid_esc}' in parents "
                f"and mimeType = '{FOLDER_MIME_TYPE}' "
                f"and trashed = false"
            )
            resp = (
                drive_service.files()
                .list(
                    q=q,
                    fields="files(id, name)",
                    orderBy="name",
                    pageSize=100,
                )
                .execute()
            )
            folders = [
                {"id": f["id"], "name": f.get("name", "")}
                for f in resp.get("files", [])
            ]
            return {"ok": True, "folders": folders}
    except Exception as e:
        return {"ok": False, "error": str(e), "folders": []}


def criar_pasta_drive(nome: str, parent_id: str = "root") -> dict:
    """Cria uma nova subpasta no Google Drive dentro de parent_id."""
    nome = (nome or "").strip()
    parent_id = (parent_id or "root").strip() or "root"
    if not nome:
        return {"ok": False, "error": "Informe o nome da pasta."}
    try:
        with google_workspace._api_call_lock:
            drive_service = google_workspace._service("drive", "v3")
            metadata: dict = {
                "name": nome,
                "mimeType": FOLDER_MIME_TYPE,
            }
            if parent_id != "root":
                metadata["parents"] = [parent_id]
            created = (
                drive_service.files()
                .create(body=metadata, fields="id, name")
                .execute()
            )
            return {
                "ok": True,
                "folder": {"id": created["id"], "name": created.get("name", nome)},
            }
    except Exception as e:
        return {"ok": False, "error": str(e)}


gerenciador_automacoes = GerenciadorAgendamentosJARVIS()
