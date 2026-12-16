"""Ferramentas base do WhatsApp (rascunho, envio, leitura, contatos e grupos) extraídas de agent.py."""

import asyncio
import logging
import time

from livekit.agents import function_tool

import jarvis_power_tools as power_tools

logger_memoria = logging.getLogger("jarvis.memoria")


class WhatsAppBaseToolsMixin:
    """Mixin com as ferramentas base de WhatsApp da classe Assistant."""

    def _armar_rascunho_whatsapp(
        self,
        etapa: str,
        destinatario: str = "",
        tipo: str = "texto",
        mensagem: str = "",
        arquivo: str = "",
        legenda: str = "",
        texto_origem: str = "",
    ) -> None:
        self._rascunho_whatsapp.update(
            {
                "ativo": True,
                "etapa": etapa,
                "tipo": tipo or "texto",
                "destinatario": destinatario.strip(),
                "mensagem": mensagem.strip(),
                "arquivo": arquivo.strip(),
                "legenda": legenda.strip(),
                "texto_origem": power_tools._normalizar_texto(texto_origem) if texto_origem else self._rascunho_whatsapp.get("texto_origem", ""),
                "atualizado_em": time.monotonic(),
                "enviando": False,
            }
        )
        logger_memoria.info(
            "evento=whatsapp_rascunho_armado etapa=%s tipo=%s dest=%s msg=%s",
            etapa,
            tipo,
            destinatario.strip(),
            mensagem.strip()[:80],
        )

    def _limpar_rascunho_whatsapp(self) -> None:
        self._rascunho_whatsapp.update(
            {
                "ativo": False,
                "etapa": "",
                "tipo": "texto",
                "destinatario": "",
                "mensagem": "",
                "arquivo": "",
                "legenda": "",
                "texto_origem": "",
                "atualizado_em": 0.0,
                "enviando": False,
            }
        )

    async def _enviar_whatsapp_com_dedup(self, destinatario: str, mensagem: str) -> str:
        dest = (destinatario or "").strip()
        msg = (mensagem or "").strip()
        async with self._wa_envio_lock:
            dest_n = power_tools._normalizar_texto(dest)
            msg_n = power_tools._normalizar_texto(msg)
            prev_dest, prev_msg, prev_ts = self._ultimo_envio_wa
            agora = time.monotonic()
            if prev_dest == dest_n and prev_msg == msg_n and (agora - prev_ts) < 10.0:
                self._limpar_rascunho_whatsapp()
                return f"WhatsApp já enviado há instantes para '{dest}': '{msg}'."
            resultado = await asyncio.to_thread(
                power_tools.enviar_whatsapp_automatico,
                dest,
                msg,
                True,
            )
            if "enviado" in resultado.lower():
                self._ultimo_envio_wa = (dest_n, msg_n, time.monotonic())
            self._limpar_rascunho_whatsapp()
            return resultado

    @function_tool(
        description=(
            "Prepara e envia uma mensagem de TEXTO no WhatsApp em segundo plano para qualquer contato por NOME ou NÚMERO com DDD. "
            "SEGURANÇA OBRIGATÓRIA: NUNCA envia texto sem confirmação explícita do usuário. "
            "Na primeira chamada (confirmado=False), o sistema trava o rascunho e pede para você perguntar 'Para <destinatario>: \"<mensagem>\". Confirma o envio?'. "
            "Somente após o usuário dizer 'sim/confirma/pode mandar' chame novamente com confirmado=True (ou o sistema envia automaticamente)."
        )
    )
    async def enviar_whatsapp(
        self,
        destinatario: str = "",
        mensagem: str = "",
        confirmado: bool = False,
    ) -> str:
        dest = (destinatario or "").strip() or (self._rascunho_whatsapp.get("destinatario") or "").strip()
        msg = (mensagem or "").strip() or (self._rascunho_whatsapp.get("mensagem") or "").strip()
        rasc = self._rascunho_whatsapp
        ja_aguardando_confirmacao = (
            bool(rasc.get("ativo"))
            and rasc.get("etapa") == "aguardando_confirmacao"
            and (time.monotonic() - float(rasc.get("atualizado_em") or 0.0)) >= 0.8
        )
        if dest and msg:
            if confirmado and ja_aguardando_confirmacao:
                return await self._enviar_whatsapp_com_dedup(dest, msg)
            info_dest = await asyncio.to_thread(power_tools.resolver_contato_whatsapp, dest)
            dest_real = info_dest.get("nome") or dest
            rotulo = info_dest.get("rotulo") or dest_real
            self._armar_rascunho_whatsapp(
                "aguardando_confirmacao",
                destinatario=dest_real,
                mensagem=msg,
                tipo="texto",
            )
            return (
                f"RASCUNHO PRONTO — AINDA NÃO ENVIADO! "
                f"Pergunte ao usuário em 1 frase curta e objetiva citando o contato exato: "
                f"'Para {rotulo}: \"{msg}\". Confirma o envio?' "
                f"Aguarde o usuário dizer 'sim/confirma' antes de enviar."
            )
        if dest and not msg:
            self._armar_rascunho_whatsapp("aguardando_mensagem", destinatario=dest, tipo="texto")
            return (
                f"Rascunho de WhatsApp travado para '{dest}'. Pergunte em 1 frase curta qual é a mensagem. "
                f"REGRA CRÍTICA: a próxima fala do usuário é o texto da mensagem para '{dest}' (NUNCA responda como conversa para você)."
            )
        self._armar_rascunho_whatsapp("aguardando_destinatario", tipo="texto")
        return "Rascunho de WhatsApp aberto. Pergunte em 1 frase curta para quem enviar a mensagem."

    @function_tool(
        description=(
            "Envia uma FOTO, PRINT, IMAGEM, PDF ou qualquer ARQUIVO no WhatsApp em segundo plano para um contato por NOME ou NÚMERO. "
            "Se o usuário citar 'último print', 'última foto', 'último download' ou o nome do arquivo, passe em `arquivo`. "
            "Se o usuário NÃO citar um nome de arquivo específico (ex.: 'manda um arquivo pro Rafael', 'manda isso pro fulano'), "
            "passe arquivo='' (NUNCA invente nome nem pergunte qual arquivo): a PRIMEIRA coisa que o sistema faz é abrir o Explorador/seletor "
            "de arquivos do Windows na tela para o usuário clicar no arquivo e enviar na hora. "
            "Se o usuário disser 'esse que selecionei/cliquei/estou apontando com o mouse', passe arquivo='selecionado' (usa o arquivo clicado/sob o mouse no Explorer)."
        )
    )
    async def enviar_arquivo_whatsapp(
        self,
        destinatario: str = "",
        arquivo: str = "",
        legenda: str = "",
        tipo: str = "arquivo",
    ) -> str:
        dest = (destinatario or "").strip()
        arq = (arquivo or "").strip()
        leg = (legenda or "").strip()
        tipo_norm = "foto" if any(k in (tipo or "").lower() for k in ("foto", "imagem", "print", "img")) else "arquivo"
        if not dest:
            self._armar_rascunho_whatsapp(
                "aguardando_destinatario",
                tipo=tipo_norm,
                arquivo=arq,
                legenda=leg,
            )
            return f"Rascunho de envio de {tipo_norm} no WhatsApp aberto. Pergunte em 1 frase curta para qual contato enviar."
        self._limpar_rascunho_whatsapp()
        return await asyncio.to_thread(
            power_tools.enviar_arquivo_whatsapp_automatico,
            dest,
            arq,
            leg,
            tipo_norm,
        )

    @function_tool(
        description=(
            "Lê as últimas mensagens recebidas/enviadas no WhatsApp em segundo plano "
            "(opcionalmente filtrando por nome ou número de contato)."
        )
    )
    async def ler_mensagens_whatsapp(
        self,
        contato: str = "",
        limite: int = 10,
    ) -> str:
        if contato.strip() and getattr(self, "board_room", None):
            try:
                self._rodar_em_segundo_plano(self.abrir_conversa_whatsapp(contato))
            except Exception:
                pass
        return await asyncio.to_thread(
            power_tools.ler_mensagens_whatsapp,
            contato,
            limite,
        )

    @function_tool(
        description=(
            "Lista as conversas recentes do WhatsApp em segundo plano, com contagem de mensagens não lidas."
        )
    )
    async def listar_conversas_whatsapp(
        self,
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.listar_conversas_whatsapp,
            limite,
        )

    @function_tool(
        description=(
            "Verifica o status da conexão do WhatsApp em segundo plano ou abre o QR Code para parear o celular."
        )
    )
    async def conectar_whatsapp(self) -> str:
        return await asyncio.to_thread(power_tools.conectar_whatsapp_bridge)

    @function_tool(
        description=(
            "Pesquisa na AGENDA COMPLETA de contatos do WhatsApp (mais de 1.700 contatos salvos no celular, com busca fonética) "
            "para descobrir telefone, confirmar como um nome está salvo ou listar contatos. "
            "Use SEMPRE que o usuário perguntar 'qual o número de X?', 'você tem o contato do Y?', 'procura fulano na agenda/WhatsApp'."
        )
    )
    async def buscar_contato_whatsapp(
        self,
        consulta: str = "",
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.buscar_contato_whatsapp,
            consulta,
            limite,
        )

    @function_tool(
        description=(
            "Pesquisa DENTRO do histórico de mensagens do WhatsApp por qualquer palavra-chave ou assunto "
            "(ex.: 'pix', 'contrato', 'endereço', 'boleto', 'orçamento'), opcionalmente filtrando por um contato ou grupo."
        )
    )
    async def buscar_mensagens_whatsapp(
        self,
        termo: str,
        contato: str = "",
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.buscar_mensagens_whatsapp,
            termo,
            contato,
            limite,
        )

    @function_tool(
        description=(
            "Lista e resume APENAS as conversas com mensagens NÃO LIDAS no WhatsApp. "
            "Use quando o usuário perguntar 'tenho mensagem nova no WhatsApp?', 'quem me mandou mensagem?', 'quais não lidas eu tenho?'."
        )
    )
    async def resumir_nao_lidas_whatsapp(
        self,
        limite: int = 15,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.resumir_nao_lidas_whatsapp,
            limite,
        )

    @function_tool(
        description=(
            "Marca uma conversa específica do WhatsApp (por nome ou número) ou TODAS as conversas ('todas') como lidas."
        )
    )
    async def marcar_conversa_whatsapp_lida(
        self,
        contato: str = "todas",
    ) -> str:
        return await asyncio.to_thread(
            power_tools.marcar_conversa_whatsapp_lida,
            contato,
        )

    @function_tool(
        description=(
            "Lista ou pesquisa GRUPOS do WhatsApp pelo nome (ex.: 'condomínio', 'Porto Panorama', 'Vitality', 'família')."
        )
    )
    async def listar_grupos_whatsapp(
        self,
        filtro: str = "",
        limite: int = 20,
    ) -> str:
        return await asyncio.to_thread(
            power_tools.listar_grupos_whatsapp,
            filtro,
            limite,
        )

    @function_tool(
        description=(
            "Força a ressincronização da agenda completa de contatos do celular e mapeamentos LID no WhatsApp "
            "(útil se o usuário acabou de salvar um contato novo no celular)."
        )
    )
    async def sincronizar_agenda_whatsapp(self) -> str:
        return await asyncio.to_thread(power_tools.sincronizar_agenda_whatsapp)
