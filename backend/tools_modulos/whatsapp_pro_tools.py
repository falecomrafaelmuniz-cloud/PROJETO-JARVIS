"""Ferramentas WhatsApp PRO (Baileys nativo): transcrição de mídia, voz PTT, ações, enquetes, grupos, alertas VIP e multi-instância."""

from __future__ import annotations

import asyncio
import json
import os
from typing import Any

from google import genai
from google.genai import types as genai_types
import httpx
from livekit.agents import function_tool

import jarvis_power_tools as power_tools
from modelos_config import MODELOS_RAPIDO

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_CAMINHO_ALERTAS_VIP = os.path.join(_BACKEND_DIR, "alertas_whatsapp_vip.json")


def carregar_config_alertas_vip(caminho: str | None = None) -> dict[str, Any]:
    """Carrega a configuração de alertas proativos VIP do WhatsApp."""
    alvo = caminho or _CAMINHO_ALERTAS_VIP
    padrao: dict[str, Any] = {
        "ativo": True,
        "regras": [],
    }
    try:
        if os.path.isfile(alvo):
            with open(alvo, "r", encoding="utf-8") as f:
                dados = json.load(f)
            if isinstance(dados, dict):
                regras = dados.get("regras")
                return {
                    "ativo": bool(dados.get("ativo", True)),
                    "regras": [r for r in regras if isinstance(r, dict)] if isinstance(regras, list) else [],
                }
    except Exception:
        pass
    return padrao


def salvar_config_alertas_vip(cfg: dict[str, Any], caminho: str | None = None) -> None:
    """Salva atomicamente a configuração de alertas VIP do WhatsApp em JSON."""
    alvo = caminho or _CAMINHO_ALERTAS_VIP
    pasta = os.path.dirname(os.path.abspath(alvo))
    if pasta:
        os.makedirs(pasta, exist_ok=True)
    tmp = f"{alvo}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    os.replace(tmp, alvo)


def transcrever_ou_analisar_bytes_midia_sync(
    raw_bytes: bytes,
    mimetype: str,
    media_type: str = "",
    instrucao: str = "",
    client: Any = None,
) -> str:
    """Usa Gemini multimodal para transcrever áudio ou extrair/descrever imagens, vídeos e PDFs recebidos no WhatsApp."""
    if not raw_bytes:
        return "Arquivo de mídia vazio."
    mime_limpo = (mimetype or "application/octet-stream").split(";")[0].strip() or "application/octet-stream"
    tipo = (media_type or "").lower().strip()
    if not tipo:
        if mime_limpo.startswith("audio/"):
            tipo = "audio"
        elif mime_limpo.startswith("image/"):
            tipo = "image"
        elif mime_limpo.startswith("video/"):
            tipo = "video"
        else:
            tipo = "document"

    if instrucao.strip():
        prompt = f"Responda em Português do Brasil de forma fiel e direta ao pedido sobre esta mídia do WhatsApp: {instrucao.strip()}"
    elif tipo == "audio":
        prompt = (
            "Transcreva integralmente em Português do Brasil tudo o que é falado neste áudio de WhatsApp, "
            "e se for longo dê também um resumo curto de 1 linha ao final."
        )
    elif tipo == "image":
        prompt = (
            "Descreva em Português do Brasil o que há nesta imagem/foto/print de WhatsApp e extraia "
            "todo texto, valor, data, PIX, código ou informação importante visível."
        )
    elif tipo == "document":
        prompt = (
            "Leia este documento/PDF recebido no WhatsApp e apresente em Português do Brasil "
            "os pontos principais, datas, valores e conclusões."
        )
    else:
        prompt = (
            "Analise este vídeo recebido no WhatsApp e resuma em Português do Brasil "
            "o que acontece e o que é falado nele."
        )

    cli = client
    if cli is None:
        chave = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
        if not chave:
            return "Chave Gemini ausente para transcrever/analisar mídia."
        cli = genai.Client(api_key=chave)

    ultimo_erro = None
    for modelo in MODELOS_RAPIDO:
        try:
            resp = cli.models.generate_content(
                model=modelo,
                contents=[
                    genai_types.Part.from_bytes(data=raw_bytes, mime_type=mime_limpo),
                    prompt,
                ],
            )
            txt = (getattr(resp, "text", None) or "").strip()
            if txt:
                return txt
        except Exception as erro:
            ultimo_erro = erro
            continue
    return f"Não foi possível analisar esta mídia com Gemini ({ultimo_erro})."


def _obter_bridge_pronta(instancia: str = "pessoal") -> tuple[str, str, str]:
    """Garante ponte ativa e conectada; retorna (url_base, inst_norm, erro_msg)."""
    url_base, _, inst_norm = power_tools.obter_url_whatsapp_bridge(instancia)
    ok, st = power_tools._ensure_whatsapp_bridge(inst_norm)
    if not ok:
        return url_base, inst_norm, f"Erro na ponte do WhatsApp ({inst_norm}): {st.get('error', 'indisponível')}"
    if not st.get("connected"):
        power_tools._abrir_qr_whatsapp(inst_norm)
        return (
            url_base,
            inst_norm,
            f"O WhatsApp [{inst_norm}] não está pareado. Abri o QR Code ({url_base}/qr) para conexão.",
        )
    return url_base, inst_norm, ""


def _resolver_ultimo_id_mensagem_sync(
    url_base: str,
    contato: str,
    somente_minhas: bool = False,
) -> tuple[str, dict | None]:
    try:
        r = httpx.get(f"{url_base}/messages", params={"to": contato, "limit": 20}, timeout=8.0)
        data = r.json()
        msgs = data.get("messages") or []
        for m in reversed(msgs):
            if somente_minhas and not m.get("fromMe"):
                continue
            mid = str(m.get("id") or "").strip()
            if mid:
                return mid, m
    except Exception:
        pass
    return "", None


class WhatsAppProToolsMixin:
    """Mixin com recursos avançados WhatsApp PRO (Baileys nativo) na classe Assistant."""

    async def _publicar_abrir_conversa_wa(
        self,
        jid: str,
        nome: str,
        phone: str = "",
        instancia: str = "pessoal",
    ) -> bool:
        """Publica no tópico jarvis.hud o comando para abrir e selecionar a conversa no WhatsAppPanel."""
        try:
            room = getattr(self, "board_room", None)
            if room and room.local_participant:
                payload = {
                    "type": "jarvis_whatsapp_open_chat",
                    "jid": str(jid),
                    "name": str(nome or jid),
                    "phone": str(phone or ""),
                    "instance": str(instancia or "pessoal"),
                }
                await room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.hud",
                )
                return True
        except Exception:
            pass
        return False

    @function_tool(
        description=(
            "Abre imediatamente na TELA do WhatsApp do JARVIS a conversa com um contato ou grupo específico "
            "(ex.: 'abre a conversa com Rafael Muniz', 'abre o papo da Camille', 'mostra a conversa da clínica'). "
            "Latência zero: resolve o contato, abre o painel WhatsApp se fechado e seleciona o chat na hora."
        )
    )
    async def abrir_conversa_whatsapp(
        self,
        contato: str,
        instancia: str = "pessoal",
    ) -> str:
        alvo = (contato or "").strip()
        if not alvo:
            return "Informe o nome ou número do contato para abrir a conversa no WhatsApp."

        url_base, inst_norm, err = await asyncio.to_thread(_obter_bridge_pronta, instancia)
        if err:
            return err

        def _resolver() -> dict[str, Any]:
            r = httpx.get(f"{url_base}/resolve", params={"to": alvo}, timeout=5.0)
            return r.json() if r.content else {}

        try:
            res = await asyncio.to_thread(_resolver)
        except Exception as erro:
            return f"Erro ao localizar conversa '{alvo}' no WhatsApp: {erro}"

        if not res.get("found") or not res.get("jid"):
            return (
                f"Não encontrei nenhuma conversa ou contato correspondente a '{alvo}' no WhatsApp [{inst_norm}]. "
                "Informe o nome exato como está na agenda ou o número com DDD."
            )

        jid = str(res["jid"])
        nome = str(res.get("name") or alvo)
        phone = str(res.get("phone") or "")
        ok_pub = await self._publicar_abrir_conversa_wa(jid=jid, nome=nome, phone=phone, instancia=inst_norm)
        if not ok_pub:
            return f"Localizei '{nome}' ({jid}), mas a interface visual do JARVIS não está conectada no momento."
        return f"Conversa com '{nome}' aberta na tela do WhatsApp, chefe."

    @function_tool(
        description=(
            "Transcreve automaticamente um ÁUDIO recebido no WhatsApp ou lê/analisa uma FOTO, PRINT, VÍDEO ou PDF "
            "enviado por um contato ou grupo (ex.: 'ouve o áudio da Camille', 'transcreve o último áudio do João', "
            "'lê o comprovante/foto que a clínica mandou'). Também salva a transcrição no histórico SQLite."
        )
    )
    async def analisar_midia_whatsapp(
        self,
        contato: str,
        message_id: str = "",
        instrucao: str = "",
        instancia: str = "pessoal",
    ) -> str:
        url_base, inst_norm, err = await asyncio.to_thread(_obter_bridge_pronta, instancia)
        if err:
            return err

        def _buscar_e_analisar() -> str:
            alvo_id = (message_id or "").strip()
            msg_sel: dict | None = None
            resp = httpx.get(
                f"{url_base}/messages",
                params={"to": contato.strip(), "limit": 25},
                timeout=8.0,
            )
            msgs = (resp.json() or {}).get("messages") or []
            if alvo_id:
                msg_sel = next((m for m in msgs if str(m.get("id")) == alvo_id), None)
            if msg_sel is None:
                for m in reversed(msgs):
                    if m.get("hasMedia"):
                        msg_sel = m
                        alvo_id = str(m.get("id") or "")
                        break
            if not alvo_id:
                return f"Não encontrei nenhum áudio, foto ou documento recente na conversa com '{contato}'."

            media_resp = httpx.get(f"{url_base}/media", params={"id": alvo_id}, timeout=20.0)
            if media_resp.status_code != 200 or not media_resp.content:
                return (
                    "A mídia dessa mensagem não está mais disponível para download no momento "
                    f"(status {media_resp.status_code})."
                )
            content_type = media_resp.headers.get("content-type") or (msg_sel or {}).get("mimetype") or ""
            media_type = (msg_sel or {}).get("mediaType") or ""
            analise = transcrever_ou_analisar_bytes_midia_sync(
                raw_bytes=media_resp.content,
                mimetype=content_type,
                media_type=media_type,
                instrucao=instrucao,
            )
            try:
                httpx.post(
                    f"{url_base}/message-transcript",
                    json={"id": alvo_id, "transcript": analise},
                    timeout=5.0,
                )
            except Exception:
                pass
            remetente = (msg_sel or {}).get("senderName") or contato
            return f"Análise de {media_type or 'mídia'} de {remetente} [{inst_norm}]:\n{analise}"

        return await asyncio.to_thread(_buscar_e_analisar)

    @function_tool(
        description=(
            "Envia um arquivo de áudio no WhatsApp como NOTA DE VOZ REAL gravada (`ptt=True`, com onda de voz "
            "e simulação de 'gravando áudio...') em vez de anexo comum."
        )
    )
    async def enviar_nota_voz_whatsapp(
        self,
        destinatario: str,
        caminho_audio: str = "",
        instancia: str = "pessoal",
    ) -> str:
        return await asyncio.to_thread(
            power_tools.enviar_arquivo_whatsapp_automatico,
            destinatario,
            caminho_audio,
            "",
            "audio",
            True,
            instancia,
        )

    @function_tool(
        description=(
            "Executa ações avançadas em mensagens do WhatsApp: responder citando (`responder`), reagir com emoji "
            "(`reagir`), editar mensagem enviada (`editar`), apagar para todos (`apagar`) ou encaminhar (`encaminhar`). "
            "Se `message_id` for omitido, atua automaticamente na última mensagem aplicável da conversa."
        )
    )
    async def acao_mensagem_whatsapp(
        self,
        acao: str,
        contato: str,
        texto: str = "",
        emoji: str = "",
        message_id: str = "",
        destino_encaminhar: str = "",
        instancia: str = "pessoal",
    ) -> str:
        url_base, inst_norm, err = await asyncio.to_thread(_obter_bridge_pronta, instancia)
        if err:
            return err

        op = (acao or "").lower().strip()

        def _exec() -> str:
            mid = (message_id or "").strip()
            if not mid:
                somente_minhas = op in {"editar", "edit", "apagar", "excluir", "delete"}
                mid, _ = _resolver_ultimo_id_mensagem_sync(url_base, contato, somente_minhas=somente_minhas)
                if not mid and somente_minhas:
                    mid, _ = _resolver_ultimo_id_mensagem_sync(url_base, contato, somente_minhas=False)
            if not mid:
                return f"Não encontrei nenhuma mensagem recente em '{contato}' para executar '{op}'."

            if op in {"responder", "reply", "citar"}:
                if not texto.strip():
                    return "Informe o texto da resposta."
                r = httpx.post(
                    f"{url_base}/send",
                    json={"to": contato, "message": texto.strip(), "quotedMessageId": mid},
                    timeout=15.0,
                )
            elif op in {"reagir", "react", "emoji"}:
                r = httpx.post(
                    f"{url_base}/react",
                    json={"to": contato, "messageId": mid, "emoji": emoji or "👍"},
                    timeout=12.0,
                )
            elif op in {"editar", "edit"}:
                if not texto.strip():
                    return "Informe o novo texto para editar a mensagem."
                r = httpx.post(
                    f"{url_base}/edit",
                    json={"to": contato, "messageId": mid, "newText": texto.strip()},
                    timeout=12.0,
                )
            elif op in {"apagar", "excluir", "delete", "deletar"}:
                r = httpx.post(
                    f"{url_base}/delete",
                    json={"to": contato, "messageId": mid},
                    timeout=12.0,
                )
            elif op in {"encaminhar", "forward"}:
                dest = (destino_encaminhar or "").strip()
                if not dest:
                    return "Informe `destino_encaminhar` (para quem encaminhar)."
                r = httpx.post(
                    f"{url_base}/forward",
                    json={"messageId": mid, "to": dest},
                    timeout=15.0,
                )
            else:
                return f"Ação '{acao}' não reconhecida. Use: responder, reagir, editar, apagar ou encaminhar."

            data = r.json() if r.content else {}
            if r.status_code == 200 and data.get("ok"):
                return f"Ação '{op}' executada com sucesso no WhatsApp [{inst_norm}] (id={mid})."
            return f"Não consegui executar '{op}' no WhatsApp: {data.get('error') or r.text}"

        return await asyncio.to_thread(_exec)

    @function_tool(
        description=(
            "Envia conteúdos interativos especiais pelo WhatsApp: Enquete/Votação (`enquete`, com `titulo` e "
            "`opcoes` separadas por `;` ou `,`), Localização (`localizacao` com `latitude`/`longitude`/`titulo`) "
            "ou Cartão de Contato vCard (`contato` com `nome_contato`/`telefone_contato`)."
        )
    )
    async def enviar_conteudo_especial_whatsapp(
        self,
        tipo: str,
        destinatario: str,
        titulo: str = "",
        opcoes: str = "",
        latitude: float = 0.0,
        longitude: float = 0.0,
        nome_contato: str = "",
        telefone_contato: str = "",
        instancia: str = "pessoal",
    ) -> str:
        url_base, inst_norm, err = await asyncio.to_thread(_obter_bridge_pronta, instancia)
        if err:
            return err

        kind = (tipo or "").lower().strip()

        def _exec() -> str:
            if kind in {"enquete", "poll", "votacao", "votação"}:
                sep = ";" if ";" in opcoes else ","
                lista_ops = [o.strip() for o in opcoes.split(sep) if o.strip()]
                if not titulo.strip() or len(lista_ops) < 2:
                    return "Para criar enquete, informe a pergunta em `titulo` e pelo menos 2 opções em `opcoes`."
                r = httpx.post(
                    f"{url_base}/send-poll",
                    json={"to": destinatario, "name": titulo.strip(), "options": lista_ops},
                    timeout=15.0,
                )
            elif kind in {"localizacao", "localização", "location", "mapa"}:
                r = httpx.post(
                    f"{url_base}/send-location",
                    json={
                        "to": destinatario,
                        "latitude": latitude,
                        "longitude": longitude,
                        "name": titulo.strip() or "Localização",
                        "address": opcoes.strip(),
                    },
                    timeout=15.0,
                )
            elif kind in {"contato", "contact", "vcard"}:
                if not nome_contato.strip() or not telefone_contato.strip():
                    return "Para enviar contato, informe `nome_contato` e `telefone_contato`."
                r = httpx.post(
                    f"{url_base}/send-contact",
                    json={
                        "to": destinatario,
                        "contactName": nome_contato.strip(),
                        "contactPhone": telefone_contato.strip(),
                    },
                    timeout=15.0,
                )
            else:
                return f"Tipo '{tipo}' inválido. Use: enquete, localizacao ou contato."

            data = r.json() if r.content else {}
            if r.status_code == 200 and data.get("ok"):
                return f"{kind.capitalize()} enviado no WhatsApp [{inst_norm}] para '{data.get('name') or destinatario}'!"
            return f"Falha ao enviar {kind}: {data.get('error') or r.text}"

        return await asyncio.to_thread(_exec)

    @function_tool(
        description=(
            "Gerencia GRUPOS do WhatsApp: `criar` (novo grupo com participantes), `adicionar`, `remover`, "
            "`promover` (admin), `rebaixar`, `link_convite`, `info`, `renomear` ou `descricao`."
        )
    )
    async def gerenciar_grupo_whatsapp(
        self,
        acao: str,
        grupo: str,
        participantes: str = "",
        descricao: str = "",
        instancia: str = "pessoal",
    ) -> str:
        url_base, inst_norm, err = await asyncio.to_thread(_obter_bridge_pronta, instancia)
        if err:
            return err

        op = (acao or "").lower().strip()

        def _exec() -> str:
            if op in {"criar", "create"}:
                r = httpx.post(
                    f"{url_base}/group-create",
                    json={"subject": grupo.strip(), "participants": participantes},
                    timeout=15.0,
                )
                data = r.json() if r.content else {}
                if r.status_code == 200 and data.get("ok"):
                    return f"Grupo '{grupo}' criado no WhatsApp [{inst_norm}] com {len(data.get('participants') or [])} participante(s)."
                return f"Erro ao criar grupo: {data.get('error') or r.text}"

            if op in {"adicionar", "add", "remover", "remove", "promover", "promote", "rebaixar", "demote"}:
                mapa_op = {
                    "adicionar": "add",
                    "add": "add",
                    "remover": "remove",
                    "remove": "remove",
                    "promover": "promote",
                    "promote": "promote",
                    "rebaixar": "demote",
                    "demote": "demote",
                }
                r = httpx.post(
                    f"{url_base}/group-participants",
                    json={"group": grupo, "action": mapa_op[op], "participants": participantes},
                    timeout=15.0,
                )
                data = r.json() if r.content else {}
                if r.status_code == 200 and data.get("ok"):
                    return f"Participante(s) atualizado(s) ({op}) no grupo '{grupo}'."
                return f"Erro ao atualizar participantes: {data.get('error') or r.text}"

            if op in {"link", "link_convite", "convite", "invite"}:
                r = httpx.get(f"{url_base}/group-invite", params={"group": grupo}, timeout=12.0)
                data = r.json() if r.content else {}
                if r.status_code == 200 and data.get("ok"):
                    return f"Link de convite do grupo '{grupo}': {data.get('link')}"
                return f"Erro ao obter link de convite: {data.get('error') or r.text}"

            if op in {"info", "detalhes", "participantes", "membros"}:
                r = httpx.get(f"{url_base}/group-info", params={"group": grupo}, timeout=12.0)
                data = r.json() if r.content else {}
                if r.status_code == 200 and data.get("ok"):
                    membros = [
                        f"{p.get('name')} ({p.get('admin')})" if p.get("admin") else str(p.get("name"))
                        for p in (data.get("participants") or [])[:25]
                    ]
                    return (
                        f"Grupo '{data.get('subject')}' ({data.get('size')} membros).\n"
                        f"Descrição: {data.get('desc') or '(sem descrição)'}\n"
                        f"Participantes: {', '.join(membros)}"
                    )
                return f"Erro ao consultar info do grupo: {data.get('error') or r.text}"

            if op in {"renomear", "descricao", "descrição", "subject", "description"}:
                payload: dict[str, Any] = {"group": grupo}
                if op in {"renomear", "subject"} and descricao.strip():
                    payload["subject"] = descricao.strip()
                else:
                    payload["description"] = descricao
                r = httpx.post(f"{url_base}/group-update", json=payload, timeout=12.0)
                data = r.json() if r.content else {}
                if r.status_code == 200 and data.get("ok"):
                    return f"Grupo '{grupo}' atualizado com sucesso."
                return f"Erro ao atualizar grupo: {data.get('error') or r.text}"

            return "Ação inválida. Use: criar, adicionar, remover, promover, rebaixar, link_convite, info, renomear ou descricao."

        return await asyncio.to_thread(_exec)

    @function_tool(
        description=(
            "Organiza conversas e valida números no WhatsApp: `arquivar`, `desarquivar`, `fixar`, `desafixar`, "
            "`silenciar`, `dessilenciar` ou `verificar_numero` (confirma se um telefone tem WhatsApp antes de mandar)."
        )
    )
    async def gerenciar_conversa_whatsapp(
        self,
        acao: str,
        contato: str,
        duracao_horas: int = 8,
        instancia: str = "pessoal",
    ) -> str:
        url_base, inst_norm, err = await asyncio.to_thread(_obter_bridge_pronta, instancia)
        if err:
            return err

        op = (acao or "").lower().strip()

        def _exec() -> str:
            if op in {"verificar", "verificar_numero", "checar", "check"}:
                r = httpx.get(f"{url_base}/check-number", params={"phone": contato}, timeout=10.0)
                data = r.json() if r.content else {}
                if r.status_code == 200 and data.get("ok"):
                    if data.get("exists"):
                        return f"Sim, o número +{data.get('phone')} possui WhatsApp ativo (JID: {data.get('jid')})."
                    return f"O número +{data.get('phone')} NÃO está registrado no WhatsApp."
                return f"Erro ao verificar número: {data.get('error') or r.text}"

            mapa_chat = {
                "arquivar": "archive",
                "desarquivar": "unarchive",
                "fixar": "pin",
                "desafixar": "unpin",
                "silenciar": "mute",
                "dessilenciar": "unmute",
            }
            acao_en = mapa_chat.get(op)
            if not acao_en:
                return "Ação inválida. Use: arquivar, desarquivar, fixar, desafixar, silenciar, dessilenciar ou verificar_numero."
            r = httpx.post(
                f"{url_base}/chat-action",
                json={"to": contato, "action": acao_en, "durationHours": duracao_horas},
                timeout=12.0,
            )
            data = r.json() if r.content else {}
            if r.status_code == 200 and data.get("ok"):
                return f"Conversa com '{data.get('name') or contato}' atualizada ({op}) no WhatsApp [{inst_norm}]."
            return f"Erro ao executar '{op}': {data.get('error') or r.text}"

        return await asyncio.to_thread(_exec)

    @function_tool(
        description=(
            "Configura alertas proativos por VOZ no JARVIS quando chegar mensagem/áudio de contatos VIP ou "
            "com palavras-chave urgentes no WhatsApp (`acao`: `adicionar`, `remover`, `listar`, `ativar`, `desativar`)."
        )
    )
    async def configurar_alerta_vip_whatsapp(
        self,
        acao: str = "listar",
        contato: str = "",
        palavras_chave: str = "",
        auto_transcrever_audio: bool = True,
    ) -> str:
        op = (acao or "listar").lower().strip()
        cfg = carregar_config_alertas_vip()
        regras: list[dict[str, Any]] = list(cfg.get("regras") or [])

        if op in {"ativar", "ligar"}:
            cfg["ativo"] = True
            salvar_config_alertas_vip(cfg)
            return "Alertas VIP do WhatsApp ativados."
        if op in {"desativar", "desligar", "pausar"}:
            cfg["ativo"] = False
            salvar_config_alertas_vip(cfg)
            return "Alertas VIP do WhatsApp pausados."
        if op in {"adicionar", "criar", "novo"}:
            if not contato.strip() and not palavras_chave.strip():
                return "Informe pelo menos um `contato` VIP ou `palavras_chave`."
            regra = {
                "contato": contato.strip(),
                "palavras_chave": [p.strip() for p in palavras_chave.split(",") if p.strip()],
                "auto_transcrever_audio": bool(auto_transcrever_audio),
            }
            regras.append(regra)
            cfg["ativo"] = True
            cfg["regras"] = regras
            salvar_config_alertas_vip(cfg)
            return (
                f"Alerta VIP configurado (contato='{regra['contato'] or 'qualquer'}', "
                f"palavras={regra['palavras_chave'] or 'todas'}, auto_transcrever={regra['auto_transcrever_audio']})."
            )
        if op in {"remover", "excluir", "apagar"}:
            alvo = (contato or palavras_chave or "").lower().strip()
            antes = len(regras)
            regras = [
                r for r in regras
                if alvo and alvo not in f"{r.get('contato', '')} {' '.join(r.get('palavras_chave') or [])}".lower()
            ]
            cfg["regras"] = regras
            salvar_config_alertas_vip(cfg)
            return f"Removida(s) {antes - len(regras)} regra(s) VIP."

        if not regras:
            return "Nenhum alerta VIP do WhatsApp configurado ainda."
        linhas = [
            f"{idx + 1}. Contato: {r.get('contato') or 'Qualquer'} | Palavras: {', '.join(r.get('palavras_chave') or []) or 'Todas'} | Transcrever áudio: {bool(r.get('auto_transcrever_audio', True))}"
            for idx, r in enumerate(regras)
        ]
        estado_txt = "ATIVO" if cfg.get("ativo", True) else "PAUSADO"
        return f"Alertas VIP do WhatsApp ({estado_txt}):\n" + "\n".join(linhas)

    @function_tool(
        description=(
            "Gerencia múltiplas instâncias/números do WhatsApp no JARVIS: `pessoal` (porta 3011) ou `clinica` "
            "(2º número, porta 3012). Permite ver status ou iniciar/abrir QR Code para parear o 2º número."
        )
    )
    async def gerenciar_instancia_whatsapp(
        self,
        instancia: str = "clinica",
        acao: str = "status",
    ) -> str:
        op = (acao or "status").lower().strip()
        if op in {"conectar", "parear", "qr", "iniciar", "abrir"}:
            return await asyncio.to_thread(power_tools.conectar_whatsapp_bridge, instancia)
        url_base, port, inst_norm = power_tools.obter_url_whatsapp_bridge(instancia)
        st = await asyncio.to_thread(power_tools._wa_bridge_status, inst_norm)
        if st is None:
            return f"A instância '{inst_norm}' (porta {port}) ainda está parada. Diga 'conectar whatsapp {inst_norm}' para iniciar."
        if st.get("connected"):
            return (
                f"WhatsApp [{inst_norm}] (porta {port}) conectado como "
                f"{st.get('name') or st.get('phone')} | SQLite: {'ativo' if st.get('dbEnabled') else 'off'} | "
                f"{st.get('chatsCount', 0)} conversas, {st.get('totalUnread', 0)} não lidas."
            )
        return f"WhatsApp [{inst_norm}] rodando na porta {port}, aguardando QR Code em {url_base}/qr."
