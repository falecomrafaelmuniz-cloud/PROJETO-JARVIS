"""Ferramentas de Favoritos, Rotinas, Power Hub, Automações e Lembretes extraídas de agent.py."""

import asyncio
import json
import logging
import os
import re
import subprocess
import uuid
from datetime import datetime
from urllib.parse import quote as url_quote
from zoneinfo import ZoneInfo

from livekit.agents import function_tool

import jarvis_power_tools as power_tools
from jarvis_automacoes import gerenciador_automacoes
from jarvis_browser import jarvis_chrome

logger_memoria = logging.getLogger("jarvis.memoria")

# Este módulo fica em backend/tools_modulos/; os JSON e .ps1 continuam em backend/.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class FavoritosRotinasToolsMixin:
    """Mixin de favoritos/atalhos, rotinas, Power Hub, automações e lembretes do painel."""

    async def _publicar_automacoes_sync(
        self,
        mensagem: str = "",
        abrir_painel: bool = True,
        fechar_painel: bool = False,
    ) -> None:
        try:
            tarefas = await asyncio.to_thread(gerenciador_automacoes.listar_agendados)
            payload = {
                "type": "jarvis_automations_sync",
                "automations": tarefas,
                "message": mensagem,
                "open_panel": abrir_painel,
                "close_panel": fechar_painel,
            }
            await self.board_room.local_participant.publish_data(
                json.dumps(payload, ensure_ascii=False),
                topic="jarvis.automations",
            )
        except Exception as erro:
            logger_memoria.warning("evento=publicar_automacoes_sync status=erro motivo=%s", erro)

    @function_tool(
        description=(
            "Cria ou atualiza uma automação/rotina agendada no painel de Automações do Jarvis. "
            "Toda automação busca anexos no Gmail conforme o remetente ou termo informado e salva automaticamente "
            "na pasta escolhida do Google Drive (opcionalmente organizando em subpastas de Ano/Mês). "
            "Se o PDF tiver senha para abrir, informe em `senha_anexo` para que o Jarvis remova a senha automaticamente antes de salvar no Drive."
        )
    )
    async def criar_ou_configurar_automacao(
        self,
        nome: str,
        remetente_ou_busca: str,
        pasta_drive: str,
        horario: str = "08:00",
        frequencia: str = "diario",
        tipo_arquivo: str = "pdf",
        organizar_por_ano_mes: bool = True,
        ativo: bool = True,
        id_tarefa: str = "",
        senha_anexo: str = "",
    ) -> str:
        t = await asyncio.to_thread(
            gerenciador_automacoes.criar_ou_atualizar_agendamento,
            nome,
            remetente_ou_busca,
            pasta_drive,
            horario,
            frequencia,
            tipo_arquivo,
            organizar_por_ano_mes,
            True,
            ativo,
            id_tarefa,
            senha_anexo,
        )
        info_senha = f", senha PDF '{t.get('senha_anexo')}' (desbloqueio automático)" if t.get("senha_anexo") else ""
        msg = (
            f"Automação '{t.get('nome')}' salva com sucesso: busca '{t.get('remetente_ou_busca')}', "
            f"pasta Drive '{t.get('pasta_drive')}', frequência '{t.get('frequencia')}' às {t.get('horario')}{info_senha}."
        )
        await self._publicar_automacoes_sync(msg)
        return msg

    @function_tool(
        description=(
            "Executa imediatamente uma automação/rotina agendada que foi criada no painel de Automações do Jarvis "
            "(equivalente ao botão 'Executar agora'). Informe o nome ou ID da automação criada."
        )
    )
    async def executar_automacao_agendada_agora(
        self,
        id_ou_nome_tarefa: str,
    ) -> str:
        print(f"[AUTOMAÇÃO] Disparo manual imediato: '{id_ou_nome_tarefa}'")
        resultado = await asyncio.to_thread(
            gerenciador_automacoes.executar_agora,
            id_ou_nome_tarefa,
        )
        msg = str(resultado.get("mensagem") or "Automação executada.")
        await self._publicar_automacoes_sync(msg)
        return msg

    @function_tool(
        description=(
            "Abre o Painel de Automações na tela do Jarvis e lista todas as automações e rotinas criadas "
            "(status ATIVO/PAUSADO, horário programado, filtro do Gmail, pasta do Drive e resultado da última execução)."
        )
    )
    async def listar_automacoes_agendadas(self) -> str:
        tarefas = await asyncio.to_thread(gerenciador_automacoes.listar_agendados)
        await self._publicar_automacoes_sync("Painel de Automações aberto.", abrir_painel=True)
        if not tarefas:
            return "Painel de Automações aberto na tela! Nenhuma automação criada até o momento. Você pode criar clicando no botão '+ Criar' em Automações ou pedindo por voz."
        linhas: list[str] = []
        for t in tarefas:
            status = "ATIVO" if t.get("ativo", True) else "PAUSADO"
            selo_mes = f" | FEITA NO MÊS ({t.get('concluido_mes')})" if t.get("concluido_mes") else ""
            linhas.append(
                f"- [{status}{selo_mes}] {t.get('nome')} | Horário: {t.get('horario')} ({t.get('frequencia')}) "
                f"| Busca Gmail: {t.get('remetente_ou_busca')} | Pasta Drive: {t.get('pasta_drive')} "
                f"| Última execução: {t.get('ultima_execucao_data') or 'nunca'} "
                f"| Último resultado: {t.get('ultimo_resultado', 'N/A')}"
            )
        return "Painel de Automações aberto na tela do Jarvis! Automações criadas:\n" + "\n".join(linhas)

    @function_tool(
        description="Exclui/remove uma automação agendada do painel de Automações do Jarvis pelo nome ou ID."
    )
    async def excluir_automacao_agendada(
        self,
        id_ou_nome_tarefa: str,
    ) -> str:
        removida = await asyncio.to_thread(
            gerenciador_automacoes.excluir_agendamento,
            id_ou_nome_tarefa,
        )
        if removida:
            msg = f"Automação '{id_ou_nome_tarefa}' removida com sucesso."
            await self._publicar_automacoes_sync(msg)
            return msg
        return f"Não encontrei nenhuma automação com o nome ou ID '{id_ou_nome_tarefa}'."

    def _caminho_arquivo_lembretes(self) -> str:
        return os.path.join(_BACKEND_DIR, "lembretes_jarvis.json")

    def _carregar_e_limpar_lembretes(self) -> list[dict]:
        caminho = self._caminho_arquivo_lembretes()
        if not os.path.exists(caminho):
            return []
        try:
            with open(caminho, "r", encoding="utf-8") as f:
                dados = json.load(f)
            if not isinstance(dados, list):
                return []
            hoje = datetime.now(ZoneInfo("America/Sao_Paulo")).strftime("%Y-%m-%d")
            ativos = [
                item
                for item in dados
                if not (
                    item.get("status") == "concluido"
                    and item.get("concluido_em_data")
                    and str(item.get("concluido_em_data")) < hoje
                )
            ]
            if len(ativos) != len(dados):
                with open(caminho, "w", encoding="utf-8") as f:
                    json.dump(ativos, f, indent=2, ensure_ascii=False)
            return ativos
        except Exception:
            return []

    def _salvar_lembretes(self, lista: list[dict]) -> None:
        caminho = self._caminho_arquivo_lembretes()
        with open(caminho, "w", encoding="utf-8") as f:
            json.dump(lista, f, indent=2, ensure_ascii=False)

    async def _publicar_lembretes_sync(self, lista: list[dict], abrir_painel: bool = True) -> None:
        try:
            if self.board_room and self.board_room.local_participant:
                payload = {
                    "type": "jarvis_reminders_sync",
                    "reminders": lista,
                    "open_panel": abrir_painel,
                }
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.reminders",
                )
        except Exception as erro:
            logger_memoria.warning("evento=publicar_lembretes_sync erro=%s", erro)

    @function_tool(
        description="Abre o Painel de Lembretes na tela e lista todos os lembretes ativos e seus status (Vermelho, Amarelo ou Verde)."
    )
    async def listar_lembretes_painel(self) -> str:
        lista = await asyncio.to_thread(self._carregar_e_limpar_lembretes)
        await self._publicar_lembretes_sync(lista, abrir_painel=True)
        if not lista:
            return "O painel de Lembretes está aberto, mas ainda não há nenhum lembrete cadastrado."
        linhas = []
        for idx, item in enumerate(lista, start=1):
            st = item.get("status", "pendente")
            cor = "VERMELHO (Pendente)" if st == "pendente" else "AMARELO (Em andamento)" if st == "em_andamento" else "VERDE (Concluído)"
            linhas.append(f"{idx:02d}. [{cor}] {item.get('texto')}")
        return "Lembretes no painel:\n" + "\n".join(linhas)

    @function_tool(
        description="Exclui/apaga imediatamente um lembrete do Painel de Lembretes pelo número (1, 2, 3...) ou texto."
    )
    async def excluir_lembrete_painel(self, numero_ou_texto: str) -> str:
        lista = await asyncio.to_thread(self._carregar_e_limpar_lembretes)
        if not lista:
            return "Não há lembretes para excluir."
        alvo_str = str(numero_ou_texto or "").strip().lower()
        num_match = re.search(r"\d+", alvo_str)
        removido = None
        if num_match:
            idx = int(num_match.group(0)) - 1
            if 0 <= idx < len(lista):
                removido = lista.pop(idx)
        if removido is None:
            for i, item in enumerate(lista):
                if alvo_str in str(item.get("texto") or "").lower() or alvo_str == str(item.get("id") or "").lower():
                    removido = lista.pop(i)
                    break
        if removido is None:
            return f"Não encontrei o lembrete '{numero_ou_texto}'."
        await asyncio.to_thread(self._salvar_lembretes, lista)
        await self._publicar_lembretes_sync(lista, abrir_painel=True)
        return f"Lembrete '{removido.get('texto')}' excluído do painel."

    # =========================================================================
    # BARRA DE FAVORITOS E MARCADORES WEB
    # =========================================================================

    def _caminho_arquivo_favoritos(self) -> str:
        return os.path.join(_BACKEND_DIR, "favoritos_jarvis.json")

    def _carregar_favoritos(self) -> list[dict]:
        caminho = self._caminho_arquivo_favoritos()
        try:
            if not os.path.exists(caminho):
                with open(caminho, "w", encoding="utf-8") as f:
                    json.dump([], f, indent=2, ensure_ascii=False)
                return []
            with open(caminho, "r", encoding="utf-8") as f:
                dados = json.load(f)
                if not isinstance(dados, list):
                    return []
                # Higieniza: nomes sempre em MAIÚSCULAS e limpa eventual https:// de aplicativos
                for item in dados:
                    if isinstance(item, dict):
                        cat_low = str(item.get("categoria") or "").lower()
                        nome_orig = str(item.get("nome") or "")
                        url_orig = str(item.get("url") or "")
                        tipo_orig = str(item.get("tipo") or "")

                        # Auto-correção: se a categoria for Pastas ou for pasta, garante tipo='pasta'
                        eh_pasta = (
                            tipo_orig == "pasta"
                            or cat_low in ("pastas", "pasta")
                            or nome_orig.lower().startswith("pasta ")
                            or "pasta" in nome_orig.lower()
                            or (url_orig and ("\\" in url_orig or "/" in url_orig) and not url_orig.lower().startswith("http") and not url_orig.lower().endswith(".exe"))
                        )
                        if eh_pasta:
                            item["tipo"] = "pasta"
                            item["categoria"] = "Pastas"
                            item["nome"] = re.sub(r'^(a\s+)?pasta\s+', '', nome_orig, flags=re.I).strip().upper()
                            # Se a url for apenas um nome (ex: "Projetos"), tenta recuperar o caminho real no disco
                            if url_orig and not os.path.isdir(url_orig):
                                achado = self.buscar_pasta(url_orig or nome_orig)
                                if achado and os.path.isdir(achado):
                                    item["url"] = achado
                        elif item.get("nome"):
                            item["nome"] = str(item["nome"]).upper()

                        if item.get("tipo") == "app" and str(item.get("url", "")).lower().startswith("http"):
                            item["url"] = re.sub(r"^https?://", "", str(item["url"]), flags=re.I).rstrip("/")
                return dados
        except Exception as e:
            logger_memoria.warning("evento=carregar_favoritos erro=%s", e)
            return []

    def _salvar_favoritos(self, lista: list[dict]) -> None:
        caminho = self._caminho_arquivo_favoritos()
        try:
            with open(caminho, "w", encoding="utf-8") as f:
                json.dump(lista, f, indent=2, ensure_ascii=False)
        except Exception as e:
            logger_memoria.warning("evento=salvar_favoritos erro=%s", e)

    async def _publicar_favoritos_sync(self, lista: list[dict], abrir_painel: bool = True) -> None:
        try:
            if self.board_room and self.board_room.local_participant:
                payload = {
                    "type": "jarvis_favorites_sync",
                    "favorites": lista,
                    "open_panel": abrir_painel,
                }
                await self.board_room.local_participant.publish_data(
                    json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                    reliable=True,
                    topic="jarvis.favorites",
                )
                if abrir_painel:
                    payload_hud = {"type": "hud_panel_toggle", "panel": "favorites", "action": "open"}
                    await self.board_room.local_participant.publish_data(
                        json.dumps(payload_hud, ensure_ascii=False).encode("utf-8"),
                        reliable=True,
                        topic="jarvis.hud",
                    )
        except Exception as erro:
            logger_memoria.warning("evento=publicar_favoritos_sync erro=%s", erro)

    def _classificar_e_resolver_atalho(self, item_ou_url: str, nome: str = "", categoria: str = "", tipo: str = "auto") -> dict:
        alvo = str(item_ou_url or nome or "").strip()
        nome_alvo = str(nome or "").strip()
        cat_alvo = str(categoria or "").strip()

        # Força detecção de pasta se a categoria for Pastas ou o nome indicar pasta
        if cat_alvo.lower() in ("pastas", "pasta") or alvo.lower().startswith(("pasta ", "a pasta ")) or "pasta" in alvo.lower():
            tipo = "pasta"
            cat_alvo = "Pastas"
        tipo_alvo = str(tipo or "auto").strip().lower()
        alvo_low = alvo.lower()

        pasta_usuario = os.path.expanduser("~")

        # 1. Ferramentas de Sistema Windows
        mapa_sistema = {
            "painel de controle": ("control", "PAINEL DE CONTROLE", "Sistema"),
            "painel de controles": ("control", "PAINEL DE CONTROLE", "Sistema"),
            "control panel": ("control", "PAINEL DE CONTROLE", "Sistema"),
            "configuracoes": ("ms-settings:", "CONFIGURAÇÕES DO WINDOWS", "Sistema"),
            "configurações": ("ms-settings:", "CONFIGURAÇÕES DO WINDOWS", "Sistema"),
            "configuracoes do windows": ("ms-settings:", "CONFIGURAÇÕES DO WINDOWS", "Sistema"),
            "configurações do windows": ("ms-settings:", "CONFIGURAÇÕES DO WINDOWS", "Sistema"),
            "settings": ("ms-settings:", "CONFIGURAÇÕES DO WINDOWS", "Sistema"),
            "gerenciador de tarefas": ("taskmgr", "GERENCIADOR DE TAREFAS", "Sistema"),
            "taskmgr": ("taskmgr", "GERENCIADOR DE TAREFAS", "Sistema"),
            "task manager": ("taskmgr", "GERENCIADOR DE TAREFAS", "Sistema"),
            "limpeza de disco": ("cleanmgr", "LIMPEZA DE DISCO", "Sistema"),
            "cleanmgr": ("cleanmgr", "LIMPEZA DE DISCO", "Sistema"),
            "prompt de comando": ("cmd", "PROMPT DE COMANDO", "Sistema"),
            "prompt": ("cmd", "PROMPT DE COMANDO", "Sistema"),
            "cmd": ("cmd", "PROMPT DE COMANDO", "Sistema"),
            "powershell": ("powershell", "POWERSHELL", "Sistema"),
            "servicos": ("services.msc", "SERVIÇOS DO WINDOWS", "Sistema"),
            "serviços": ("services.msc", "SERVIÇOS DO WINDOWS", "Sistema"),
            "gerenciador de dispositivos": ("devmgmt.msc", "GERENCIADOR DE DISPOSITIVOS", "Sistema"),
            "conexoes de rede": ("ncpa.cpl", "CONEXÕES DE REDE", "Sistema"),
            "explorador de arquivos": ("explorer", "EXPLORADOR DE ARQUIVOS", "Sistema"),
            "meu computador": ("explorer", "MEU COMPUTADOR", "Sistema"),
            "este computador": ("explorer", "ESTE COMPUTADOR", "Sistema"),
        }

        # 2. Pastas Padrão do Windows
        mapa_pastas_padrao = {
            "downloads": os.path.join(pasta_usuario, "Downloads"),
            "download": os.path.join(pasta_usuario, "Downloads"),
            "transferencias": os.path.join(pasta_usuario, "Downloads"),
            "transferências": os.path.join(pasta_usuario, "Downloads"),
            "documentos": os.path.join(pasta_usuario, "Documents"),
            "documents": os.path.join(pasta_usuario, "Documents"),
            "desktop": os.path.join(pasta_usuario, "Desktop"),
            "area de trabalho": os.path.join(pasta_usuario, "Desktop"),
            "área de trabalho": os.path.join(pasta_usuario, "Desktop"),
            "imagens": os.path.join(pasta_usuario, "Pictures"),
            "pictures": os.path.join(pasta_usuario, "Pictures"),
            "fotos": os.path.join(pasta_usuario, "Pictures"),
            "videos": os.path.join(pasta_usuario, "Videos"),
            "vídeos": os.path.join(pasta_usuario, "Videos"),
            "musicas": os.path.join(pasta_usuario, "Music"),
            "músicas": os.path.join(pasta_usuario, "Music"),
        }

        exts_documentos = {
            ".pdf", ".xlsx", ".xls", ".docx", ".doc", ".pptx", ".ppt",
            ".txt", ".csv", ".json", ".xml", ".jpg", ".jpeg", ".png",
            ".gif", ".bmp", ".webp", ".mp3", ".wav", ".mp4", ".mkv",
            ".avi", ".zip", ".rar", ".7z", ".iso", ".epub"
        }
        exts_scripts = {".bat", ".cmd", ".ps1", ".py", ".vbs", ".sh"}

        alvo_sem_prefixo = (
            alvo_low.replace("abrir ", "")
            .replace("o programa ", "")
            .replace("o aplicativo ", "")
            .replace("o site ", "")
            .replace("a pasta ", "")
            .replace("o arquivo ", "")
            .replace("pasta ", "")
            .strip()
        )

        # Checagem 1: Ferramenta do Sistema
        if tipo_alvo == "sistema" or alvo_sem_prefixo in mapa_sistema or alvo_low in mapa_sistema:
            cmd, n_sist, cat_sist = mapa_sistema.get(alvo_sem_prefixo, mapa_sistema.get(alvo_low, (alvo, nome_alvo or alvo, "Sistema")))
            return {
                "tipo": "sistema",
                "url": cmd,
                "nome": (nome_alvo or n_sist).upper(),
                "categoria": cat_alvo or cat_sist,
            }

        # Checagem 2: Pasta
        eh_pasta_sugerida = (
            tipo_alvo in ("pasta", "folder", "diretorio", "diretório")
            or cat_alvo.lower() in ("pastas", "pasta")
            or alvo_low.startswith(("pasta ", "a pasta ", "diretório ", "o diretorio "))
            or "pasta" in alvo_low
            or alvo_sem_prefixo in mapa_pastas_padrao
            or os.path.isdir(alvo)
            or (alvo.endswith("\\") or alvo.endswith("/"))
        )
        if eh_pasta_sugerida:
            caminho_pasta = None
            if alvo_sem_prefixo in mapa_pastas_padrao:
                caminho_pasta = mapa_pastas_padrao[alvo_sem_prefixo]
            elif os.path.isdir(alvo):
                caminho_pasta = os.path.abspath(alvo)
            else:
                caminho_pasta = self.buscar_pasta(alvo_sem_prefixo or alvo)

            if caminho_pasta and os.path.isdir(caminho_pasta):
                n_pasta = nome_alvo or os.path.basename(os.path.normpath(caminho_pasta))
                n_pasta_limpa = re.sub(r'^(a\s+)?pasta\s+', '', n_pasta.strip(), flags=re.IGNORECASE)
                if not n_pasta_limpa:
                    n_pasta_limpa = os.path.basename(os.path.normpath(caminho_pasta))
                return {
                    "tipo": "pasta",
                    "url": caminho_pasta,
                    "nome": n_pasta_limpa.upper(),
                    "categoria": cat_alvo or "Pastas",
                }
            elif tipo_alvo in ("pasta", "folder", "diretorio", "diretório") or cat_alvo.lower() in ("pastas", "pasta") or alvo_low.startswith(("pasta ", "a pasta ")) or "pasta" in alvo_low:
                n_pasta_limpa = re.sub(r'^(a\s+)?pasta\s+', '', (nome_alvo or alvo_sem_prefixo).strip(), flags=re.IGNORECASE)
                return {
                    "tipo": "pasta",
                    "url": alvo,
                    "nome": (n_pasta_limpa or alvo_sem_prefixo).upper(),
                    "categoria": "Pastas",
                    "caminho_pendente": True,
                }

        # Checagem 3: Arquivo / Documento ou Script
        _, ext = os.path.splitext(alvo_low)
        eh_script = tipo_alvo == "script" or ext in exts_scripts
        eh_arquivo = tipo_alvo in ("arquivo", "documento", "file") or ext in exts_documentos or os.path.isfile(alvo)

        if eh_script or eh_arquivo:
            caminho_arq = None
            if os.path.isfile(alvo):
                caminho_arq = os.path.abspath(alvo)
            else:
                caminho_arq = self.buscar_arquivo_local(alvo)

            if caminho_arq and os.path.isfile(caminho_arq):
                n_arq = nome_alvo or os.path.basename(caminho_arq)
                t_final = "script" if (eh_script or os.path.splitext(caminho_arq)[1].lower() in exts_scripts) else "arquivo"
                cat_padrao = "Scripts" if t_final == "script" else "Arquivos"
                return {
                    "tipo": t_final,
                    "url": caminho_arq,
                    "nome": n_arq.upper(),
                    "categoria": cat_alvo or cat_padrao,
                }

        # Checagem 4: Site / Link Web
        mapa_sites_rapidos = {
            "youtube": "https://www.youtube.com",
            "google": "https://www.google.com",
            "gmail": "https://mail.google.com/mail/u/0/#inbox",
            "chatgpt": "https://chatgpt.com",
            "canva": "https://www.canva.com",
            "github": "https://github.com",
            "mercadolivre": "https://www.mercadolivre.com.br",
            "mercado livre": "https://www.mercadolivre.com.br",
            "instagram": "https://www.instagram.com",
            "tiktok": "https://www.tiktok.com",
            "netflix": "https://www.netflix.com",
            "whatsapp web": "https://web.whatsapp.com",
            "whatsapp": "https://web.whatsapp.com",
            "drive": "https://drive.google.com",
            "google drive": "https://drive.google.com",
        }

        eh_site = (
            tipo_alvo in ("site", "web", "url", "link")
            or alvo.startswith(("http://", "https://"))
            or ("." in alvo and " " not in alvo and not alvo_low.endswith(".exe"))
            or "www." in alvo_low
            or alvo_sem_prefixo in mapa_sites_rapidos
        )

        if eh_site:
            url_site = alvo
            if alvo_sem_prefixo in mapa_sites_rapidos:
                url_site = mapa_sites_rapidos[alvo_sem_prefixo]
            elif not url_site.startswith(("http://", "https://")):
                url_site = f"https://{url_site}"

            if not nome_alvo:
                try:
                    from urllib.parse import urlparse
                    parsed = urlparse(url_site)
                    dominio = parsed.netloc.replace("www.", "")
                    nome_alvo = dominio.split(".")[0].capitalize() if dominio else alvo
                except Exception:
                    nome_alvo = alvo
            return {
                "tipo": "site",
                "url": url_site,
                "nome": nome_alvo.upper(),
                "categoria": cat_alvo or "Sites",
            }

        # Checagem 5: Aplicativo / Programa (Calculadora, Cortecloud, Excel, etc.)
        alvo_app = re.sub(r"^https?://", "", alvo, flags=re.I).rstrip("/")
        nome_app = (nome_alvo or alvo_app).upper()
        return {
            "tipo": "app",
            "url": alvo_app,
            "nome": nome_app,
            "categoria": cat_alvo or "Aplicativos",
        }

    def _executar_ps_dialog(self, script_nome: str, args: list[str] = None) -> str:
        script = os.path.join(_BACKEND_DIR, script_nome)
        if not os.path.isfile(script):
            return ""
        cmd = [
            "powershell.exe",
            "-STA",
            "-NoProfile",
            "-ExecutionPolicy", "Bypass",
            "-File", script,
        ]
        if args:
            cmd.extend(args)
        try:
            startupinfo = None
            if os.name == "nt":
                startupinfo = subprocess.STARTUPINFO()
                startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                startupinfo.wShowWindow = 1  # SW_SHOWNORMAL (garante exibição visível e interativa na tela)

            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="ignore",
                startupinfo=startupinfo,
                timeout=120
            )
            return (res.stdout or "").strip()
        except Exception as e:
            logger_memoria.warning("evento=executar_ps_dialog_erro script=%s erro=%s", script_nome, e)
            return ""

    async def _abrir_dialogo_selecionar_pasta(self, caminho_inicial: str = "") -> str:
        """Abre a janela nativa do Windows (FolderBrowserDialog) para o usuário escolher uma pasta com o mouse."""
        args = ["-InitialPath", caminho_inicial] if (caminho_inicial and os.path.isdir(caminho_inicial)) else []
        return await asyncio.to_thread(self._executar_ps_dialog, "browse_folder.ps1", args)

    async def _abrir_dialogo_selecionar_arquivo(self) -> str:
        """Abre a janela nativa do Windows (OpenFileDialog) para o usuário escolher um arquivo com o mouse."""
        return await asyncio.to_thread(self._executar_ps_dialog, "browse_file.ps1", [])

    @function_tool(
        description=(
            "SEMPRE QUE O USUÁRIO PEDIR PARA SALVAR, ADICIONAR OU CRIAR UM ATALHO PARA UMA PASTA DO COMPUTADOR "
            "(ex.: 'cria um atalho da pasta projeto', 'salva a pasta Projetos nos atalhos', 'adiciona a pasta tal aos atalhos'). "
            "Esta ferramenta ABRE O EXPLORADOR DE ARQUIVOS DO WINDOWS NA TELA para o usuário conduzir até a pasta ou conferir se escolheu a pasta certa!"
        )
    )
    async def adicionar_pasta_favorita(self, nome_ou_caminho: str = "", categoria: str = "Pastas") -> str:
        """Abre o seletor de pastas na tela do Windows para o usuário escolher ou confirmar a pasta exata."""
        sugestao = str(nome_ou_caminho or "").strip()
        caminho_inicial = ""
        if sugestao:
            if os.path.isdir(sugestao):
                caminho_inicial = os.path.abspath(sugestao)
            else:
                caminho_encontrado = await asyncio.to_thread(self.buscar_pasta, sugestao)
                if caminho_encontrado and os.path.isdir(caminho_encontrado):
                    caminho_inicial = caminho_encontrado

        # Abre SEMPRE a janela do Windows na tela com foco prioritário para o usuário escolher ou confirmar
        caminho_escolhido = await self._abrir_dialogo_selecionar_pasta(caminho_inicial=caminho_inicial)
        if not caminho_escolhido or not os.path.isdir(caminho_escolhido):
            return "Nenhuma pasta foi selecionada na janela do Windows. A criação do atalho foi cancelada."

        nome_puro = os.path.basename(os.path.normpath(caminho_escolhido))
        nome_final = re.sub(r'^(a\s+)?pasta\s+', '', nome_puro, flags=re.I).strip().upper()
        if not nome_final:
            nome_final = nome_puro.upper()

        return await self.adicionar_favorito(
            item_ou_url=caminho_escolhido,
            nome=nome_final,
            categoria="Pastas",
            tipo="pasta",
            pasta_confirmada=True
        )

    @function_tool(
        description=(
            "Adiciona um ARQUIVO OU DOCUMENTO DO COMPUTADOR (ex.: 'planilha.xlsx', 'relatório.pdf', 'contrato.docx', fotos, etc.) "
            "no painel ATALHOS do Jarvis. Se o usuário pedir para 'escolher um arquivo', abre a janela do Windows para selecionar o arquivo!"
        )
    )
    async def adicionar_arquivo_favorito(self, nome_ou_caminho: str = "", categoria: str = "Arquivos") -> str:
        """Salva um arquivo ou documento no painel Atalhos do Jarvis (abrindo a janela seletora se necessário)."""
        caminho_alvo = str(nome_ou_caminho or "").strip()
        if not caminho_alvo or any(g in caminho_alvo.lower() for g in ["escolher", "selecionar", "procurar"]):
            caminho_alvo = await self._abrir_dialogo_selecionar_arquivo()
            if not caminho_alvo:
                return "Nenhum arquivo foi selecionado na janela do Windows."

        return await self.adicionar_favorito(item_ou_url=caminho_alvo, nome="", categoria=categoria or "Arquivos", tipo="arquivo")

    @function_tool(
        description=(
            "Adiciona, favorita ou salva APENAS UM APLICATIVO OU PROGRAMA EXECUTÁVEL (.exe) DO COMPUTADOR (ex.: Calculadora, Excel, Bloco de Notas, Cortecloud, WhatsApp, Word, Spotify, Chrome, etc.) no painel ATALHOS. "
            "ATENÇÃO: NÃO USE ESTA FERRAMENTA PARA PASTAS! Se o usuário pedir atalho para qualquer PASTA ou DIRETÓRIO, use OBRIGATORIAMENTE 'adicionar_pasta_favorita'!"
        )
    )
    async def adicionar_aplicativo_favorito(self, nome_aplicativo: str, categoria: str = "Aplicativos") -> str:
        """Salva um aplicativo ou programa instalado no Windows no painel Atalhos do Jarvis."""
        alvo_check = str(nome_aplicativo or "").strip().lower()
        cat_check = str(categoria or "").strip().lower()
        if (
            cat_check in ("pastas", "pasta")
            or alvo_check.startswith(("pasta ", "a pasta ", "diretório ", "o diretório ", "diretorio ", "o diretorio "))
            or "pasta " in alvo_check
            or os.path.isdir(nome_aplicativo)
        ):
            nome_limpo_pasta = re.sub(r'^(a\s+)?pasta\s+', '', str(nome_aplicativo or '').strip(), flags=re.I)
            return await self.adicionar_pasta_favorita(nome_ou_caminho=nome_limpo_pasta, categoria="Pastas")
        return await self.adicionar_favorito(item_ou_url=nome_aplicativo, nome=nome_aplicativo, categoria=categoria or "Aplicativos", tipo="app")

    @function_tool(
        description=(
            "Adiciona, favorita ou salva um SITE, LINK OU PÁGINA WEB (ex.: YouTube, Google, Portal do Aluno, etc.) no painel ATALHOS do Jarvis (NÃO é a barra de favoritos do Chrome/navegador). "
            "Se o usuário disser 'salve este site' ou estiver vendo uma página no navegador, captura automaticamente a aba ativa."
        )
    )
    async def adicionar_site_favorito(self, url_ou_site: str = "", nome: str = "", categoria: str = "Sites") -> str:
        """Salva um site ou link da web no painel Atalhos do Jarvis."""
        return await self.adicionar_favorito(item_ou_url=url_ou_site, nome=nome, categoria=categoria or "Sites", tipo="site")

    @function_tool(
        description=(
            "Adiciona um item ao painel ATALHOS do Jarvis (Sites, Ferramentas de Sistema, Scripts, etc.). "
            "ATENÇÃO: Se o usuário pedir atalho para QUALQUER PASTA DO COMPUTADOR, use OBRIGATORIAMENTE 'adicionar_pasta_favorita', que abre a janela na tela para escolher/confirmar com o mouse!\n"
            "Se o usuário pedir atalho para um APLICATIVO OU PROGRAMA, use 'adicionar_aplicativo_favorito'."
        )
    )
    async def adicionar_favorito(self, item_ou_url: str = "", nome: str = "", categoria: str = "", tipo: str = "auto", pasta_confirmada: bool = False) -> str:
        alvo = str(item_ou_url or nome or "").strip()
        nome_alvo = str(nome or "").strip()
        cat_alvo = str(categoria or "").strip()

        # Se for pasta e ainda não foi confirmada pelo diálogo, encaminha SEMPRE para adicionar_pasta_favorita
        eh_pasta = (
            cat_alvo.lower() in ("pastas", "pasta")
            or alvo.lower().startswith(("pasta ", "a pasta "))
            or "pasta" in alvo.lower()
            or tipo == "pasta"
        )
        if eh_pasta and not pasta_confirmada:
            termo = re.sub(r'^(a\s+)?pasta\s+', '', alvo or nome_alvo, flags=re.I).strip()
            return await self.adicionar_pasta_favorita(nome_ou_caminho=termo, categoria="Pastas")

        # Força detecção de pasta se a categoria for Pastas ou o nome indicar pasta
        if cat_alvo.lower() in ("pastas", "pasta") or alvo.lower().startswith(("pasta ", "a pasta ")) or "pasta" in alvo.lower():
            tipo = "pasta"
            cat_alvo = "Pastas"

        # Se pediu o site atual ou não passou nada, tenta capturar aba do navegador
        if not alvo or any(termo in alvo.lower() for termo in ["este site", "site atual", "essa aba", "esta aba"]):
            aba = await asyncio.to_thread(self._obter_aba_ativa_navegador)
            if aba.get("url"):
                alvo = aba["url"]
                if not nome_alvo:
                    nome_alvo = aba.get("title") or ""
                tipo = "site"

        if not alvo:
            return "Não consegui identificar o item para adicionar aos Atalhos. Por favor, diga o nome, link ou caminho."

        # Usa o motor especialista para classificar e resolver caminho/tipo
        classificado = self._classificar_e_resolver_atalho(
            item_ou_url=alvo,
            nome=nome_alvo,
            categoria=cat_alvo,
            tipo=tipo or "auto"
        )

        alvo_final = classificado["url"]
        nome_final = classificado["nome"]
        tipo_final = classificado["tipo"]
        cat_final = classificado["categoria"]

        # Proteção para Pastas: NUNCA salva atalho quebrado sem caminho físico no disco!
        if tipo_final == "pasta" or classificado.get("caminho_pendente"):
            if not os.path.isdir(alvo_final):
                escolhido = await self._abrir_dialogo_selecionar_pasta()
                if escolhido and os.path.isdir(escolhido):
                    alvo_final = escolhido
                    nome_final = re.sub(r'^(a\s+)?pasta\s+', '', os.path.basename(os.path.normpath(escolhido)), flags=re.I).strip().upper()
                else:
                    return (
                        f"Aviso: Não consegui localizar a pasta '{alvo}' no computador. "
                        "A janela para seleção de pasta foi aberta, mas nenhuma pasta foi escolhida."
                    )

        lista = await asyncio.to_thread(self._carregar_favoritos)

        # Evita duplicatas pelo mesmo identificador ou nome
        encontrado = None
        for item in lista:
            url_existente = str(item.get("url") or "").rstrip("/\\").lower()
            nome_existente = str(item.get("nome") or "").strip().lower()
            tipo_existente = str(item.get("tipo") or "").lower()
            if (url_existente == alvo_final.rstrip("/\\").lower()) or (tipo_existente == tipo_final and nome_existente == nome_final.lower()):
                encontrado = item
                break

        hoje_str = datetime.now().strftime("%d/%m/%Y %H:%M")
        rotulos_tipo = {
            "site": "Site",
            "app": "Aplicativo",
            "pasta": "Pasta",
            "arquivo": "Arquivo",
            "sistema": "Ferramenta de Sistema",
            "script": "Script",
        }
        nome_tipo_legivel = rotulos_tipo.get(tipo_final, "Atalho")

        if encontrado:
            encontrado["nome"] = nome_final
            encontrado["url"] = alvo_final
            encontrado["tipo"] = tipo_final
            encontrado["categoria"] = cat_final
            encontrado["atualizado_em"] = hoje_str
            msg = f"{nome_tipo_legivel} '{nome_final}' atualizado nos Atalhos (categoria: '{cat_final}')!"
        else:
            novo_id = f"fav-{uuid.uuid4().hex[:8]}"
            novo_fav = {
                "id": novo_id,
                "nome": nome_final,
                "url": alvo_final,
                "tipo": tipo_final,
                "categoria": cat_final,
                "criado_em": hoje_str,
                "ordem": len(lista),
            }
            lista.append(novo_fav)
            msg = f"{nome_tipo_legivel} '{nome_final}' adicionado com sucesso aos Atalhos (categoria: {cat_final})!"

        await asyncio.to_thread(self._salvar_favoritos, lista)
        await self._publicar_favoritos_sync(lista, abrir_painel=True)
        return msg

    @function_tool(
        description="Abre o painel Atalhos na tela e lista todos os atalhos (sites, programas, pastas, arquivos) salvos. Pode filtrar por 'categoria' se desejado."
    )
    async def listar_favoritos(self, categoria: str = "") -> str:
        lista = await asyncio.to_thread(self._carregar_favoritos)
        await self._publicar_favoritos_sync(lista, abrir_painel=True)
        if not lista:
            return "O painel Atalhos está aberto na tela, mas ainda não há nenhum atalho salvo."

        filtro = str(categoria or "").strip().lower()
        if filtro:
            filtrados = [f for f in lista if filtro in str(f.get("categoria", "")).lower()]
        else:
            filtrados = lista

        if not filtrados:
            return f"Não encontrei atalhos na categoria '{categoria}'. Total de {len(lista)} atalhos salvos em outras categorias."

        linhas = []
        for idx, item in enumerate(filtrados, start=1):
            cat = f" [{item.get('categoria')}]" if item.get("categoria") else ""
            linhas.append(f"{idx:02d}. {item.get('nome')}{cat} - {item.get('url')}")
        return "Painel de Atalhos:\n" + "\n".join(linhas)

    @function_tool(
        description="Abre um atalho do painel Atalhos pelo nome (ex: 'YouTube', 'Calculadora', 'Projetos', 'Cortecloud') ou número da lista."
    )
    async def abrir_favorito(self, nome_ou_url: str) -> str:
        lista = await asyncio.to_thread(self._carregar_favoritos)
        if not lista:
            return "Não há nenhum atalho cadastrado."

        termo = str(nome_ou_url or "").strip().lower()
        encontrado = None

        num_match = re.search(r"^\s*(\d+)\s*$", termo)
        if num_match:
            idx = int(num_match.group(1)) - 1
            if 0 <= idx < len(lista):
                encontrado = lista[idx]

        if not encontrado:
            for item in lista:
                nome_item = str(item.get("nome") or "").lower()
                url_item = str(item.get("url") or "").lower()
                if termo == nome_item or termo in nome_item or termo in url_item:
                    encontrado = item
                    break

        if not encontrado:
            return f"Não encontrei nenhum atalho correspondente a '{nome_ou_url}' no painel Atalhos."

        url_final = encontrado.get("url")
        nome_final = encontrado.get("nome")
        tipo_final = str(encontrado.get("tipo", "site")).lower()

        if tipo_final == "pasta":
            caminho_abrir = url_final
            if not caminho_abrir or not os.path.isdir(caminho_abrir):
                caminho_recup = await asyncio.to_thread(self.buscar_pasta, nome_final or url_final)
                if caminho_recup and os.path.isdir(caminho_recup):
                    caminho_abrir = caminho_recup
                    encontrado["url"] = caminho_recup
                    await asyncio.to_thread(self._salvar_favoritos, lista)
            await self.abrir_pasta(nome_ou_caminho=caminho_abrir)
            return f"Abrindo pasta '{nome_final}' no computador."
        elif tipo_final == "arquivo":
            await asyncio.to_thread(jarvis_chrome._spawn_on_interactive_desktop, f'cmd.exe /c start "" "{url_final}"', show_window=0)
            return f"Abrindo arquivo '{nome_final}' no computador."
        elif tipo_final == "sistema":
            await asyncio.to_thread(jarvis_chrome._spawn_on_interactive_desktop, f'cmd.exe /c start "" {url_final}', show_window=1)
            return f"Abrindo ferramenta de sistema '{nome_final}'."
        elif tipo_final == "script":
            await asyncio.to_thread(jarvis_chrome._spawn_on_interactive_desktop, f'cmd.exe /c start "" "{url_final}"', show_window=1)
            return f"Executando script '{nome_final}'."
        elif tipo_final == "app" or not str(url_final).startswith(("http://", "https://")):
            await self.abrir_programa(nome_programa=url_final or nome_final)
            return f"Abrindo aplicativo '{nome_final}' no computador."
        else:
            await self.abrir_site(url=url_final, nome_site=nome_final)
            return f"Abrindo '{nome_final}' ({url_final}) no navegador."

    @function_tool(
        description="Renomeia ou edita um favorito existente. Permite alterar o nome, a URL ou a categoria pelo identificador (nome atual, número da lista ou id)."
    )
    async def renomear_favorito(self, identificador: str, novo_nome: str, nova_url: str = "", nova_categoria: str = "") -> str:
        lista = await asyncio.to_thread(self._carregar_favoritos)
        if not lista:
            return "Não há favoritos cadastrados para renomear."

        alvo = str(identificador or "").strip().lower()
        encontrado = None

        num_match = re.search(r"^\s*(\d+)\s*$", alvo)
        if num_match:
            idx = int(num_match.group(1)) - 1
            if 0 <= idx < len(lista):
                encontrado = lista[idx]

        if not encontrado:
            for item in lista:
                if alvo == str(item.get("id", "")).lower() or alvo in str(item.get("nome", "")).lower() or alvo in str(item.get("url", "")).lower():
                    encontrado = item
                    break

        if not encontrado:
            return f"Não encontrei o favorito '{identificador}' para renomear."

        antigo_nome = encontrado.get("nome")
        if novo_nome:
            encontrado["nome"] = novo_nome.strip().upper()
        # Para aplicativos, NUNCA permite corromper o comando com https
        if nova_url and encontrado.get("tipo") != "app":
            u = nova_url.strip()
            if not u.startswith(("http://", "https://")):
                u = f"https://{u}"
            encontrado["url"] = u
        elif encontrado.get("tipo") == "app":
            if str(encontrado.get("url", "")).lower().startswith("http"):
                encontrado["url"] = re.sub(r"^https?://", "", str(encontrado["url"]), flags=re.I).rstrip("/")
        if nova_categoria:
            encontrado["categoria"] = nova_categoria.strip()

        await asyncio.to_thread(self._salvar_favoritos, lista)
        await self._publicar_favoritos_sync(lista, abrir_painel=True)
        return f"Favorito '{antigo_nome}' atualizado para '{encontrado.get('nome')}' com sucesso."

    @function_tool(
        description="Exclui/apaga um site ou aplicativo da Barra de Favoritos pelo nome, número da lista ou id."
    )
    async def remover_favorito(self, identificador: str) -> str:
        lista = await asyncio.to_thread(self._carregar_favoritos)
        if not lista:
            return "A Barra de Favoritos já está vazia."

        alvo = str(identificador or "").strip().lower()
        removido = None

        num_match = re.search(r"^\s*(\d+)\s*$", alvo)
        if num_match:
            idx = int(num_match.group(1)) - 1
            if 0 <= idx < len(lista):
                removido = lista.pop(idx)

        if not removido:
            for i, item in enumerate(lista):
                if alvo == str(item.get("id", "")).lower() or alvo in str(item.get("nome", "")).lower() or alvo in str(item.get("url", "")).lower():
                    removido = lista.pop(i)
                    break

        if not removido:
            return f"Não encontrei o favorito '{identificador}' para remover."

        await asyncio.to_thread(self._salvar_favoritos, lista)
        await self._publicar_favoritos_sync(lista, abrir_painel=True)
        return f"Favorito '{removido.get('nome')}' removido com sucesso."

    async def _executar_acao_unica_rotina(self, acao: dict) -> str:
        tipo = str(acao.get("tipo") or "").lower().strip()
        valor = str(acao.get("valor") or "").strip()
        if tipo == "abrir_site" and valor:
            return await self.abrir_site(valor)
        if tipo == "abrir_programa" and valor:
            return await self.abrir_programa(valor)
        if tipo == "volume" and valor.isdigit():
            return await self.ajustar_volume_porcentagem(volume=int(valor))
        if tipo == "hud_organizar":
            return await self.organizar_layout_paineis(modo=valor or "lado_a_lado")
        if tipo == "hud_orb":
            return await self.controlar_janela_jarvis(acao="orb" if valor.lower() == "true" else "sair_orb")
        if tipo == "hud_reset":
            return await self.resetar_layout_paineis()
        if tipo == "minimizar_tudo":
            return await self.controlar_sistema_windows(comando="mostrar_area_trabalho")
        return ""

    @function_tool(
        description=(
            "Executa uma rotina composta em paralelo (ex.: 'Modo Trabalho', 'Modo Foco', 'Encerrar o Dia' ou qualquer rotina criada no Power Hub). "
            "Dispara todas as ações da rotina ao mesmo tempo para máxima velocidade."
        )
    )
    async def executar_rotina_jarvis(self, nome_rotina: str = "Modo Trabalho") -> str:
        rotinas = await asyncio.to_thread(power_tools.carregar_rotinas)
        alvo_norm = power_tools._normalizar_texto(nome_rotina)
        escolhida = None
        for r in rotinas:
            if alvo_norm in power_tools._normalizar_texto(r.get("nome", "")) or alvo_norm == r.get("id", ""):
                escolhida = r
                break
        if not escolhida:
            nomes = ", ".join(r.get("nome", "") for r in rotinas)
            return f"Rotina '{nome_rotina}' não encontrada. Rotinas disponíveis: {nomes}."
        acoes = escolhida.get("acoes") or []
        if not acoes:
            return f"A rotina '{escolhida['nome']}' não possui ações configuradas."
        resultados = await asyncio.gather(
            *(self._executar_acao_unica_rotina(a) for a in acoes),
            return_exceptions=True,
        )
        ok_count = sum(1 for r in resultados if isinstance(r, str) and r)
        return f"Rotina '{escolhida['nome']}' executada em paralelo ({ok_count}/{len(acoes)} ações concluídas)."

    @function_tool(
        description=(
            "Executa superpoderes locais rápidos no PC e celular: "
            "acao='buscar_arquivo' (busca arquivos no PC por nome), "
            "'buscar_conteudo' (busca texto DENTRO de Word, Excel, PDF e TXT no PC), "
            "'ler_office' (lê texto de arquivo Word/Excel/PDF), "
            "'criar_docx' (cria e abre arquivo Word .docx em Documentos usando parametro=nome e conteudo=texto), "
            "'ler_pagina_stealth' (lê conteúdo web sem bloqueios simples), "
            "'enviar_telegram' (envia mensagem para o Telegram configurado), "
            "'enviar_arquivo_telegram' (envia arquivo local para o Telegram), "
            "'enviar_whatsapp' (envia mensagem automática no WhatsApp em 1 comando para contato por NOME ou NÚMERO: parametro=nome_ou_numero, conteudo=mensagem), "
            "'abrir_whatsapp' (abre o WhatsApp Web/Desktop)."
        )
    )
    async def executar_acao_power_pc(
        self,
        acao: str,
        parametro: str = "",
        conteudo: str = "",
    ) -> str:
        cmd = (acao or "").strip().lower()
        if cmd in {"buscar_arquivo", "buscar_conteudo"}:
            res = await asyncio.to_thread(
                power_tools.buscar_arquivos_ou_conteudo_pc,
                parametro,
                "",
                cmd == "buscar_conteudo",
            )
            itens = res.get("resultados") or []
            if not itens:
                return f"Nenhum arquivo encontrado para '{parametro}'."
            linhas = [f"- {i['nome']} ({i['caminho']})" + (f" | Trecho: {i['trecho']}" if i.get("trecho") else "") for i in itens[:6]]
            return "\n".join(linhas)
        if cmd == "ler_office":
            return await asyncio.to_thread(power_tools.ler_documento_office_local, parametro)
        if cmd == "criar_docx":
            destino = await asyncio.to_thread(power_tools.criar_documento_docx_local, parametro, parametro, conteudo)
            return f"Documento Word criado e aberto com sucesso em: {destino}"
        if cmd == "ler_pagina_stealth":
            return await asyncio.to_thread(power_tools.ler_pagina_stealth, parametro)
        if cmd == "enviar_telegram":
            return await power_tools.enviar_mensagem_telegram(conteudo or parametro)
        if cmd == "enviar_arquivo_telegram":
            return await power_tools.enviar_arquivo_telegram(parametro)
        if cmd == "enviar_whatsapp":
            return await self.enviar_whatsapp(
                destinatario=parametro,
                mensagem=conteudo,
                confirmado=False,
            )
        if cmd == "abrir_whatsapp":
            if parametro and conteudo:
                return await self.enviar_whatsapp(
                    destinatario=parametro,
                    mensagem=conteudo,
                    confirmado=False,
                )
            if not parametro.strip() and not conteudo.strip():
                return await self.controlar_painel_hud("whatsapp", "abrir")
            num = re.sub(r"\D+", "", parametro)
            msg_q = url_quote(conteudo or "")
            url = f"https://web.whatsapp.com/send?phone={num}&text={msg_q}" if num else "https://web.whatsapp.com"
            return await self.abrir_site(url, nome_site="WhatsApp")
        return f"Ação '{acao}' não reconhecida."

    @function_tool(
        description=(
            "Agenda uma rotina automática recorrente para o JARVIS entrar em um site pelo Chrome (via Agente Web CDP), "
            "verificar uma informação ou status (ex.: chamado da MIDE, fatura, pedido) no horário escolhido "
            "(diário ou de hora em hora) e opcionalmente avisar no Telegram."
        )
    )
    async def agendar_monitoramento_site(
        self,
        nome: str,
        url: str,
        objetivo: str,
        horario: str = "09:00",
        frequencia: str = "diario",
        notificar_telegram: bool = False,
    ) -> str:
        tarefa = await asyncio.to_thread(
            gerenciador_automacoes.criar_ou_atualizar_agendamento_site,
            nome=nome,
            url=url,
            objetivo=objetivo,
            horario=horario,
            frequencia=frequencia,
            notificar_telegram=notificar_telegram,
        )
        freq_txt = "de hora em hora" if tarefa.get("frequencia") == "hora_em_hora" else f"todos os dias às {tarefa.get('horario')}"
        tg_txt = " com aviso no Telegram" if notificar_telegram else ""
        return (
            f"Monitoramento agendado '{tarefa.get('nome')}' (ID {tarefa.get('id')}) criado com sucesso: "
            f"vai consultar {tarefa.get('url')} {freq_txt}{tg_txt}."
        )

    async def processar_selecao_pelo_painel(self, modo: str = "resumir") -> None:
        texto = await asyncio.to_thread(power_tools.capturar_texto_selecionado_windows)
        if not texto:
            if self._active_agent_session:
                await self._active_agent_session.generate_reply(
                    user_input="Avise brevemente que nenhum texto estava selecionado no computador."
                )
            return
        if self._active_agent_session:
            await self._active_agent_session.generate_reply(
                user_input=(
                    f"O usuário selecionou o seguinte texto na tela e pediu para '{modo}' em Português do Brasil:\n\n"
                    f"{texto[:2500]}"
                )
            )
