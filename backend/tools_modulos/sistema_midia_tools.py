"""Ferramentas de sistema Windows, mídia, busca local, localização e memória extraídas de agent.py."""

import asyncio
import ctypes
import json
import logging
import os
import re
import subprocess
import uuid
from datetime import datetime, timezone
from urllib.parse import quote as url_quote
from zoneinfo import ZoneInfo

import httpx
from livekit.agents import function_tool

import jarvis_web_agent
from google_workspace import GoogleWorkspaceError, google_workspace
from jarvis_browser import jarvis_chrome
from memoria_sistema import DISTANCIA_MAXIMA_MEMORIA, _lock_memorias_txt, colecao_memoria

logger_memoria = logging.getLogger("jarvis.memoria")

# Este módulo fica em backend/tools_modulos/; Memorias_do_Jarvis.txt continua na raiz do projeto.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class SistemaMidiaToolsMixin:
    """Mixin com as ferramentas de sistema, mídia, busca local e memória da classe Assistant."""

    @function_tool(
        description=(
            "Consulta a MEMÓRIA DE CONTEXTO E CURTO PRAZO (leitura instantânea e real em disco): "
            "recupera os últimos turnos do chat (historico_chat_jarvis.json), falas recentes da voz, ações "
            "executadas e a análise completa das últimas fotos, prints e arquivos enviados no chat. "
            "Use SEMPRE que o usuário disser: 'continua a explicação', 'vê no nosso chat', 'qual era a palavra da foto?', "
            "'o que você acabou de falar/abrir/fazer?', 'repete', 'do que estávamos falando?', mesmo após reconexão ou reinício. "
            "Parâmetros: `ultimos` (padrão 20) e `incluir_anexos` (padrão True)."
        )
    )
    async def consultar_memoria_curto_prazo(self, ultimos: int = 20, incluir_anexos: bool = True) -> str:
        return self._memoria_curta.resumo(ultimos=ultimos, incluir_anexos=incluir_anexos)

    def buscar_arquivo_local(self, nome_ou_caminho: str) -> str | None:
        termo = nome_ou_caminho.strip().strip('"').strip("'")
        if not termo:
            return None
        if os.path.isfile(termo):
            return os.path.abspath(termo)

        pasta_usuario = os.path.expanduser("~")
        locais_rapidos = [
            os.path.join(pasta_usuario, "Downloads"),
            os.path.join(pasta_usuario, "Desktop"),
            os.path.join(pasta_usuario, "Área de Trabalho"),
            os.path.join(pasta_usuario, "Documents"),
            os.path.join(pasta_usuario, "Documentos"),
            os.path.join(pasta_usuario, "Pictures"),
            os.path.join(pasta_usuario, "Imagens"),
            os.path.join(pasta_usuario, "Videos"),
            os.path.join(pasta_usuario, "Vídeos"),
            os.path.join(pasta_usuario, "Music"),
            os.path.join(pasta_usuario, "Músicas"),
            pasta_usuario,
        ]
        termo_lower = termo.lower()
        candidatos_parciais: list[tuple[float, str]] = []

        for local in locais_rapidos:
            if not os.path.exists(local):
                continue
            try:
                for item in os.listdir(local):
                    caminho_item = os.path.join(local, item)
                    if not os.path.isfile(caminho_item):
                        continue
                    item_lower = item.lower()
                    if item_lower == termo_lower:
                        return caminho_item
                    if termo_lower in item_lower:
                        try:
                            mtime = os.path.getmtime(caminho_item)
                        except OSError:
                            mtime = 0.0
                        candidatos_parciais.append((mtime, caminho_item))
            except OSError:
                continue

        if candidatos_parciais:
            candidatos_parciais.sort(key=lambda par: par[0], reverse=True)
            return candidatos_parciais[0][1]
        return None

    def _obter_selecao_explorador_arquivos(self) -> list[str]:
        """Lê os arquivos/pastas que o usuário deixou clicados/selecionados no Explorador de Arquivos do Windows ou copiados no Clipboard."""
        try:
            import ctypes
            fg_hwnd = ctypes.windll.user32.GetForegroundWindow()
        except Exception:
            fg_hwnd = 0

        ps_script = f"""
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        $fg = {int(fg_hwnd)}
        $prioritarios = @()
        $outros = @()
        try {{
            $shell = New-Object -ComObject Shell.Application
            foreach ($w in $shell.Windows()) {{
                try {{
                    $sel = @($w.Document.SelectedItems() | ForEach-Object {{ $_.Path }} | Where-Object {{ $_ }})
                    if ($sel.Count -gt 0) {{
                        if ([int64]$w.HWND -eq $fg) {{
                            $prioritarios += $sel
                        }} else {{
                            $outros += $sel
                        }}
                    }}
                }} catch {{}}
            }}
        }} catch {{}}
        $resultado = @()
        if ($prioritarios.Count -gt 0) {{
            $resultado = $prioritarios
        }} elseif ($outros.Count -gt 0) {{
            $resultado = $outros
        }} else {{
            try {{
                Add-Type -AssemblyName System.Windows.Forms
                if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {{
                    $resultado = @([System.Windows.Forms.Clipboard]::GetFileDropList())
                }}
            }} catch {{}}
        }}
        $resultado | ConvertTo-Json -Compress
        """
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=4,
            )
            saida = (proc.stdout or "").strip()
            if not saida:
                return []
            dados = json.loads(saida)
            if isinstance(dados, str):
                caminhos_brutos = [dados]
            elif isinstance(dados, list):
                caminhos_brutos = [str(x) for x in dados if x]
            else:
                caminhos_brutos = []
        except Exception:
            caminhos_brutos = []

        preparados: list[str] = []
        vistos: set[str] = set()
        for c in caminhos_brutos:
            prep = self._preparar_caminho_anexo_local(c)
            if prep and prep.lower() not in vistos:
                vistos.add(prep.lower())
                preparados.append(prep)
        return preparados

    def _obter_aba_ativa_navegador(self) -> dict[str, str]:
        """Obtém a URL e o título da aba ativa do navegador (via extensão do Chrome ou UIAutomation do Windows)."""
        aba = jarvis_chrome.get_active_tab()
        if aba.get("url"):
            return aba

        ps_script = r"""
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        try {
            Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
            $procs = Get-Process | Where-Object { $_.ProcessName -in 'chrome','msedge','brave' -and $_.MainWindowHandle -ne 0 }
            foreach ($p in $procs) {
                try {
                    $el = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
                    $cond = New-Object System.Windows.Automation.PropertyCondition(
                        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                        [System.Windows.Automation.ControlType]::Edit
                    )
                    $edits = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
                    foreach ($edit in $edits) {
                        try {
                            $vp = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
                            $val = $vp.Current.Value
                            if ($val -and $val -notmatch 'localhost:3000|127\.0\.0\.1:3000') {
                                if ($val -match '^https?://') {
                                    @{ url = $val; title = $p.MainWindowTitle } | ConvertTo-Json -Compress
                                    exit 0
                                } elseif ($val -match '^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(/|$)') {
                                    @{ url = "https://$val"; title = $p.MainWindowTitle } | ConvertTo-Json -Compress
                                    exit 0
                                }
                            }
                        } catch {}
                    }
                } catch {}
            }
        } catch {}
        """
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3.5,
            )
            saida = (proc.stdout or "").strip()
            if saida:
                dados = json.loads(saida)
                if isinstance(dados, dict) and dados.get("url"):
                    return {
                        "url": str(dados.get("url") or ""),
                        "title": str(dados.get("title") or ""),
                    }
        except Exception:
            pass
        return {"url": "", "title": ""}

    def buscar_pasta(self, nome_pasta: str):
        if not nome_pasta:
            return None
        pasta_usuario = os.path.expanduser("~")
        if os.path.isdir(nome_pasta):
            return os.path.abspath(nome_pasta)

        nome_limpo = (
            (nome_pasta or "")
            .strip()
            .lower()
            .replace("pasta ", "")
            .replace("a pasta ", "")
            .strip(" \"'/\\")
        )
        if not nome_limpo:
            return None

        def _corresponde(alvo_candidato: str) -> bool:
            c = alvo_candidato.strip().lower()
            if not c:
                return False
            if c == nome_limpo or c == nome_pasta.lower():
                return True
            # Singular / Plural (ex: projeto vs projetos, download vs downloads)
            if c.rstrip('s') == nome_limpo.rstrip('s'):
                return True
            if len(nome_limpo) >= 4 and (c.startswith(nome_limpo) or nome_limpo.startswith(c)):
                return True
            return False

        mapa_pastas_sistema = {
            "downloads": [os.path.join(pasta_usuario, "Downloads")],
            "download": [os.path.join(pasta_usuario, "Downloads")],
            "transferencias": [os.path.join(pasta_usuario, "Downloads")],
            "transferências": [os.path.join(pasta_usuario, "Downloads")],
            "desktop": [os.path.join(pasta_usuario, "Desktop"), os.path.join(pasta_usuario, "Área de Trabalho")],
            "area de trabalho": [os.path.join(pasta_usuario, "Desktop"), os.path.join(pasta_usuario, "Área de Trabalho")],
            "área de trabalho": [os.path.join(pasta_usuario, "Desktop"), os.path.join(pasta_usuario, "Área de Trabalho")],
            "documentos": [os.path.join(pasta_usuario, "Documents"), os.path.join(pasta_usuario, "Documentos")],
            "documento": [os.path.join(pasta_usuario, "Documents"), os.path.join(pasta_usuario, "Documentos")],
            "documents": [os.path.join(pasta_usuario, "Documents"), os.path.join(pasta_usuario, "Documentos")],
            "imagens": [os.path.join(pasta_usuario, "Pictures"), os.path.join(pasta_usuario, "Imagens")],
            "pictures": [os.path.join(pasta_usuario, "Pictures"), os.path.join(pasta_usuario, "Imagens")],
            "fotos": [os.path.join(pasta_usuario, "Pictures"), os.path.join(pasta_usuario, "Imagens")],
            "videos": [os.path.join(pasta_usuario, "Videos"), os.path.join(pasta_usuario, "Vídeos")],
            "vídeos": [os.path.join(pasta_usuario, "Videos"), os.path.join(pasta_usuario, "Vídeos")],
            "musicas": [os.path.join(pasta_usuario, "Music"), os.path.join(pasta_usuario, "Músicas")],
            "músicas": [os.path.join(pasta_usuario, "Music"), os.path.join(pasta_usuario, "Músicas")],
        }
        for chave, rotas in mapa_pastas_sistema.items():
            if _corresponde(chave):
                for cand in rotas:
                    if os.path.isdir(cand):
                        return cand

        # 1. Checa Acesso Rápido (Quick Access) do Windows (onde o usuário fixa pastas como PROJETOS!)
        try:
            cmd_qa = (
                'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command '
                '"(New-Object -ComObject Shell.Application).Namespace(\'shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}\').Items() '
                '| ForEach-Object { try { if ($_.Path -and (Test-Path -Path $_.Path -PathType Container)) { $_.Path } } catch {} }"'
            )
            res_qa = subprocess.run(cmd_qa, shell=True, capture_output=True, text=True, timeout=2)
            if res_qa.stdout:
                for line in res_qa.stdout.splitlines():
                    p = line.strip()
                    if p and os.path.isdir(p):
                        base_p = os.path.basename(os.path.normpath(p))
                        if _corresponde(base_p):
                            return p
        except Exception:
            pass

        # 2. Verifica janelas do Windows Explorer abertas no sistema
        try:
            cmd_ps = (
                'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command '
                '"(New-Object -ComObject Shell.Application).Windows() | ForEach-Object { try { $_.Document.Folder.Self.Path } catch {} }"'
            )
            res = subprocess.run(cmd_ps, shell=True, capture_output=True, text=True, timeout=2)
            if res.stdout:
                for line in res.stdout.splitlines():
                    p = line.strip()
                    if p and os.path.isdir(p):
                        base_p = os.path.basename(os.path.normpath(p))
                        if _corresponde(base_p):
                            return p
        except Exception:
            pass

        # 3. Varredura rápida em raízes prioritárias (Dropbox, OneDrive, Documentos, Desktop, C:\)
        raizes_busca = []
        dropbox_path = os.path.join(pasta_usuario, "Dropbox")
        if os.path.isdir(dropbox_path):
            raizes_busca.append(dropbox_path)
        for env_var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]:
            od = os.environ.get(env_var)
            if od and os.path.isdir(od) and od not in raizes_busca:
                raizes_busca.append(od)
        raizes_busca.extend([
            os.path.join(pasta_usuario, "Desktop"),
            os.path.join(pasta_usuario, "Área de Trabalho"),
            os.path.join(pasta_usuario, "Documents"),
            os.path.join(pasta_usuario, "Documentos"),
            os.path.join(pasta_usuario, "Downloads"),
            pasta_usuario,
            "C:\\",
            "D:\\",
        ])
        skip_dirs = {
            'appdata', 'node_modules', '.git', '__pycache__', 'windows',
            'program files', 'program files (x86)', 'programdata', 'local settings',
            '.vscode', '.gemini', '.cache', 'temp', 'recovery', '$recycle.bin', 'system volume information'
        }
        for raiz in raizes_busca:
            if not raiz or not os.path.isdir(raiz):
                continue
            try:
                for root, dirs, _ in os.walk(raiz):
                    dirs[:] = [d for d in dirs if d.lower() not in skip_dirs and not d.startswith('.')]
                    rel = os.path.relpath(root, raiz)
                    depth = 0 if rel == '.' else len(rel.split(os.sep))
                    if depth > 4:
                        dirs[:] = []
                        continue
                    for d in dirs:
                        if _corresponde(d):
                            return os.path.join(root, d)
            except Exception:
                continue
        return None

    # --- INÍCIO DAS FERRAMENTAS DO JARVIS ---

    @function_tool(
        description="Obrigatória sempre que o usuário perguntar as horas, a hora atual, a data ou o horário local. Retorna a data e hora atuais no fuso de Brasília (America/Sao_Paulo); use exatamente esse resultado e nunca responda com UTC ou com o relógio do servidor."
    )
    async def obter_horario_brasilia(self) -> str:
        agora = datetime.now(ZoneInfo("America/Sao_Paulo"))
        dias_semana = (
            "segunda-feira",
            "terça-feira",
            "quarta-feira",
            "quinta-feira",
            "sexta-feira",
            "sábado",
            "domingo",
        )
        data_hora = (
            f"{dias_semana[agora.weekday()]}, "
            f"{agora.day:02d}/{agora.month:02d}/{agora.year}, "
            f"{agora.hour:02d}:{agora.minute:02d}:{agora.second:02d}"
        )
        return f"Horário oficial de Brasília (America/Sao_Paulo): {data_hora} (UTC-03:00)."

    @function_tool(
        description="Retorna a localização compartilhada nesta sessão, incluindo país, estado e cidade aproximada quando identificados, além das coordenadas. Use sempre que o usuário perguntar onde está ou fizer um pedido que dependa da localização. Se nomes de localidade não estiverem disponíveis, informe as coordenadas sem inventar nomes."
    )
    async def obter_localizacao_atual(self) -> str:
        latitude = self.location_state.get("latitude")
        longitude = self.location_state.get("longitude")
        cidade = self.location_state.get("city")

        if not cidade or not isinstance(latitude, (int, float)) or not isinstance(longitude, (int, float)):
            try:
                async with httpx.AsyncClient(timeout=2.5) as client:
                    resp = await client.get("http://ip-api.com/json/?fields=status,country,regionName,city,lat,lon")
                    if resp.status_code == 200:
                        dados = resp.json()
                        if dados.get("status") == "success":
                            self.location_state["latitude"] = dados.get("lat")
                            self.location_state["longitude"] = dados.get("lon")
                            self.location_state["city"] = dados.get("city")
                            self.location_state["state"] = dados.get("regionName")
                            pais = "Brasil" if dados.get("country") == "Brazil" else dados.get("country")
                            self.location_state["country"] = pais
                            latitude = self.location_state["latitude"]
                            longitude = self.location_state["longitude"]
            except Exception:
                pass

        if (
            isinstance(latitude, bool)
            or not isinstance(latitude, (int, float))
            or isinstance(longitude, bool)
            or not isinstance(longitude, (int, float))
        ):
            return (
                "A localização atual não está disponível nesta sessão. "
                "Não há coordenadas disponíveis para identificar onde o usuário está."
            )

        place = ", ".join(
            value
            for field in ("city", "state", "country")
            if isinstance((value := self.location_state.get(field)), str)
        )
        if place:
            return (
                f"Localização aproximada atual do usuário: {place}. "
                f"Coordenadas: latitude {latitude}, longitude {longitude}."
            )
        return (
            f"Localização compartilhada nesta sessão: latitude {latitude}, longitude {longitude}. "
            "O nome do país, estado ou cidade ainda não foi identificado."
        )

    @function_tool(description="Obrigatória quando o usuário pedir para lembrar, guardar, anotar ou gravar uma informação: salva localmente e acrescenta uma nova entrada numerada ao final do único arquivo Memorias_do_Jarvis.txt na pasta Memórias do Jarvis do Google Drive. Não recria, substitui, apaga nem cria outro arquivo de memória.")
    async def salvar_na_memoria(self, informacao_detalhada: str):
        logger_memoria.info("evento=salvar status=iniciado")
        id_unico = str(uuid.uuid4())
        try:
            await asyncio.to_thread(
                colecao_memoria.add,
                documents=[informacao_detalhada],
                ids=[id_unico],
                metadatas=[{"drive_archive_status": "pendente"}],
            )
        except Exception as e:
            logger_memoria.error("evento=salvar status=erro tipo=%s", type(e).__name__)
            return "Aviso: não foi possível salvar a informação na memória local."

        logger_memoria.info("evento=salvar_local status=sucesso")
        try:
            arquivo_drive = await asyncio.to_thread(
                google_workspace.archive_jarvis_memory,
                informacao_detalhada,
                id_unico,
            )
        except GoogleWorkspaceError as e:
            logger_memoria.error(
                "evento=salvar_drive status=erro tipo=%s",
                type(e).__name__,
            )
            return (
                "A informação foi salva na memória local, mas não consegui arquivá-la "
                f"no Google Drive. Motivo: {e}"
            )
        except Exception as e:
            logger_memoria.error(
                "evento=salvar_drive status=erro tipo=%s",
                type(e).__name__,
            )
            return (
                "A informação foi salva na memória local, mas ocorreu uma falha técnica "
                "ao arquivá-la no Google Drive."
            )

        try:
            registro = await asyncio.to_thread(
                colecao_memoria.get,
                ids=[id_unico],
                include=["metadatas"],
            )
            metadados = (registro.get("metadatas") or [{}])[0] or {}
            metadados.update(
                {
                    "drive_archive_status": "salvo",
                    "drive_archive_file_id": arquivo_drive["id"],
                    "drive_archive_name": arquivo_drive["nome"],
                }
            )
            await asyncio.to_thread(
                colecao_memoria.update,
                ids=[id_unico],
                metadatas=[metadados],
            )
        except Exception as e:
            logger_memoria.error(
                "evento=marcar_arquivo_drive status=erro tipo=%s",
                type(e).__name__,
            )

        logger_memoria.info(
            "evento=salvar_drive status=sucesso numero=%04d",
            arquivo_drive["numero_memoria"],
        )

        # Atualiza em tempo real o arquivo de texto local aberto no editor
        try:
            caminho_local_txt = os.path.join(os.path.dirname(_BACKEND_DIR), "Memorias_do_Jarvis.txt")
            bloco_local = (
                f"\n\nMemória {arquivo_drive['numero_memoria']:04d}\n"
                f"Data de gravação (UTC): {datetime.now(timezone.utc).isoformat()}\n"
                f"ID local: {id_unico}\n\n"
                f"{informacao_detalhada}\n\n"
                f"----------------------------------------"
            )
            def _gravar_txt_local() -> None:
                with _lock_memorias_txt:
                    with open(caminho_local_txt, "a", encoding="utf-8") as f_local:
                        f_local.write(bloco_local)
                    try:
                        import sync_memoria_chroma
                        raiz_mem = os.path.dirname(_BACKEND_DIR)
                        with open(caminho_local_txt, "r", encoding="utf-8") as f_read:
                            sync_memoria_chroma._save_sync_state(raiz_mem, sync_memoria_chroma._sha256(f_read.read()))
                    except Exception:
                        pass

            await asyncio.to_thread(_gravar_txt_local)
        except Exception as erro_txt:
            logger_memoria.warning("evento=salvar_local_txt status=erro motivo=%s", erro_txt)

        return (
            "Informação guardada na memória local e arquivada no Google Drive "
            f"como {arquivo_drive['nome']}."
        )

    @function_tool(description="Retorna a quantidade exata (ou a lista completa, se incluir_lista=True) das memórias de longo prazo salvas. Use incluir_lista=False quando o usuário perguntar apenas QUANTAS memórias existem, e incluir_lista=True apenas quando pedir para LISTAR ou dizer QUAIS são.")
    async def contar_ou_listar_memorias(self, incluir_lista: bool = False):
        try:
            import sync_memoria_chroma
            raiz_mem = os.path.dirname(_BACKEND_DIR)
            caminho_txt = os.path.join(raiz_mem, "Memorias_do_Jarvis.txt")
            if os.path.exists(caminho_txt):
                with open(caminho_txt, "r", encoding="utf-8") as f_txt:
                    blocos = sync_memoria_chroma._parse_blocks(f_txt.read())
                itens = [
                    p.strip()
                    for b in blocos
                    for p in re.split(r"\n\s*\n+", b["body"])
                    if p.strip()
                ]
                total = len(itens)
                if not incluir_lista:
                    return (
                        f"Total exato de memórias de longo prazo salvas: {total}. "
                        "Informe apenas essa quantidade ao usuário, sem listar as memórias."
                    )
                lista_fmt = "\n".join(
                    f"#{idx:03d}: {txt}" for idx, txt in enumerate(itens, start=1)
                )
                return (
                    f"Total exato de memórias de longo prazo salvas: {total}.\n"
                    f"Lista completa:\n{lista_fmt}"
                )
            total_chroma = await asyncio.to_thread(colecao_memoria.count)
            return f"Total de memórias salvas no banco vetorial: {total_chroma}."
        except Exception as e:
            logger_memoria.error("evento=contar_memorias status=erro tipo=%s", type(e).__name__)
            return "Não foi possível contar as memórias agora."

    @function_tool(description="Busca anotações ou fatos pessoais específicos na memória de longo prazo (ex: carro, pai, profissão). Para saber QUANTAS memórias existem ou listar todas, use contar_ou_listar_memorias.")
    async def buscar_na_memoria(self, assunto_ou_pergunta: str):
        logger_memoria.info("evento=buscar status=iniciado")
        try:
            pergunta_lower = (assunto_ou_pergunta or "").strip().lower()
            palavras = pergunta_lower.split()
            pediu_lista = any(
                p in pergunta_lower for p in ("listar", "liste", "quais são", "quais sao", "todas")
            )
            pediu_contagem = any(
                p in pergunta_lower
                for p in (
                    "quanta",
                    "quantos",
                    "total",
                    "contar",
                    "número de mem",
                    "numero de mem",
                )
            ) or (
                len(palavras) <= 2
                and any(
                    w in pergunta_lower
                    for w in ("memória", "memoria", "lembrança", "lembranca")
                )
            )
            if pediu_lista or pediu_contagem:
                return await self.contar_ou_listar_memorias(incluir_lista=pediu_lista)

            quantidade_memorias = await asyncio.to_thread(colecao_memoria.count)
            if quantidade_memorias == 0:
                logger_memoria.info("evento=buscar status=sem_resultados resultados=0")
                return "Nenhuma lembrança encontrada sobre esse assunto na memória."

            resultados = await asyncio.to_thread(
                colecao_memoria.query,
                query_texts=[assunto_ou_pergunta],
                n_results=min(10, quantidade_memorias),
                include=["documents", "distances"],
            )
            documentos = resultados.get("documents", [[]])[0] or []
            distancias = resultados.get("distances", [[]])[0] or []
            lembrancas_relevantes = [
                documento
                for documento, distancia in zip(documentos, distancias)
                if documento and distancia <= DISTANCIA_MAXIMA_MEMORIA
            ]
            if lembrancas_relevantes:
                lembrancas = "\n".join(lembrancas_relevantes)
                logger_memoria.info(
                    "evento=buscar status=sucesso resultados=%d",
                    len(lembrancas_relevantes),
                )
                return f"Lembranças encontradas na memória:\n{lembrancas}"
            logger_memoria.info(
                "evento=buscar status=sem_resultados resultados=0 candidatos=%d",
                len(documentos),
            )
            return "Nenhuma lembrança encontrada sobre esse assunto na memória."
        except Exception as e:
            logger_memoria.error("evento=buscar status=erro tipo=%s", type(e).__name__)
            return f"Aviso: Erro ao tentar buscar na memória."

    async def _buscar_video_youtube(self, consulta: str) -> tuple[str | None, str | None]:
        termo = consulta.strip()
        if not termo:
            return None, None
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        }
        try:
            async with httpx.AsyncClient(
                timeout=4.5,
                follow_redirects=True,
                headers=headers,
            ) as client:
                resp = await client.get(
                    "https://www.youtube.com/results",
                    params={"search_query": termo},
                )
                if resp.status_code != 200:
                    return None, None
                html = resp.text
                match = re.search(
                    r'"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})".*?"title":\{"runs":\[\{"text":"([^"]+)"',
                    html,
                )
                if match:
                    return match.group(1), match.group(2)
                fallback = re.search(r'"videoId":"([a-zA-Z0-9_-]{11})"', html)
                if fallback:
                    return fallback.group(1), termo
        except Exception as erro:
            logger_memoria.warning(
                "evento=busca_youtube status=erro tipo=%s",
                type(erro).__name__,
            )
        return None, None

    @function_tool(
        description=(
            "Busca uma música, vídeo ou artista e já abre tocando automaticamente no YouTube ou YouTube Music, "
            "sem cair na página de pesquisa e sem o usuário precisar clicar. "
            "Use plataforma='youtube' (padrão) ou plataforma='youtube_music'."
        )
    )
    async def tocar_musica(self, musica_ou_artista: str, plataforma: str = "youtube"):
        termo = musica_ou_artista.strip()
        if not termo:
            return "Aviso: informe o nome da música ou artista para tocar."

        video_id, titulo = await self._buscar_video_youtube(termo)
        usar_yt_music = "music" in plataforma.lower()

        if video_id:
            if usar_yt_music:
                url_direta = f"https://music.youtube.com/watch?v={video_id}&autoplay=1"
                nome_plataforma = "YouTube Music"
            else:
                url_direta = f"https://www.youtube.com/watch?v={video_id}&autoplay=1"
                nome_plataforma = "YouTube"
        else:
            query_enc = url_quote(termo)
            if usar_yt_music:
                url_direta = f"https://music.youtube.com/search?q={query_enc}"
                nome_plataforma = "YouTube Music"
            else:
                url_direta = f"https://www.youtube.com/results?search_query={query_enc}"
                nome_plataforma = "YouTube"

        print(f"[AÇÃO] O Jarvis está tocando '{titulo or termo}' em {nome_plataforma}: {url_direta}")
        res_musica = await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_direta)
        if not res_musica.get("ok"):
            return f"Aviso: Não foi possível abrir a música no navegador do JARVIS: {res_musica.get('mensagem', '')}"

        return f"Tocando agora '{titulo or termo}' no {nome_plataforma} (Chrome do JARVIS)."

    @function_tool(
        description=(
            "Controla a reprodução de música/mídia no computador (YouTube, YouTube Music, Spotify, etc.) "
            "sem precisar clicar. Ações aceitas: 'pausar', 'continuar', 'proxima', 'anterior', "
            "'aumentar_volume', 'diminuir_volume', 'mutar'."
        )
    )
    async def controlar_midia(self, acao: str):
        import ctypes
        acao_limpa = acao.strip().lower()
        mapa_teclas = {
            "pausar": (0xB3, 1),
            "play": (0xB3, 1),
            "continuar": (0xB3, 1),
            "proxima": (0xB0, 1),
            "próxima": (0xB0, 1),
            "avancar": (0xB0, 1),
            "anterior": (0xB1, 1),
            "voltar": (0xB1, 1),
            "aumentar_volume": (0xAF, 5),
            "diminuir_volume": (0xAE, 5),
            "mutar": (0xAD, 1),
        }
        item = mapa_teclas.get(acao_limpa)
        if not item:
            return (
                "Aviso: ação de mídia inválida. Use 'pausar', 'continuar', 'proxima', "
                "'anterior', 'aumentar_volume', 'diminuir_volume' ou 'mutar'."
            )
        vk_code, repeticoes = item
        try:
            user32 = ctypes.windll.user32
            for _ in range(repeticoes):
                user32.keybd_event(vk_code, 0, 0, 0)
                user32.keybd_event(vk_code, 0, 2, 0)
            return f"Comando de mídia '{acao_limpa}' executado com sucesso."
        except Exception as erro:
            return f"Aviso: não foi possível enviar o comando de mídia: {erro}"

    @function_tool(
        description=(
            "Ajusta ou consulta o volume do computador em porcentagem exata (0% a 100%). "
            "Use sempre que o usuário pedir: 'coloque o volume em 30%', 'volume no 50', 'deixe o volume no máximo', "
            "'aumenta 10% do volume', 'qual o volume atual?', 'volume em 80%'."
        )
    )
    async def ajustar_volume_porcentagem(self, volume: int = -1, relativo: str = "") -> str:
        def _exec_volume():
            try:
                from pycaw.pycaw import AudioUtilities
                device = AudioUtilities.GetSpeakers()
                vol_atual = round(device.volume_percent)
                if volume == -1 and not relativo:
                    return f"O volume atual do computador está em {vol_atual}%."

                novo_vol = vol_atual
                if relativo:
                    rel_limpo = relativo.lower().strip()
                    if "aument" in rel_limpo or "+" in rel_limpo:
                        delta = volume if volume > 0 else 10
                        novo_vol = min(100, vol_atual + delta)
                    elif "diminu" in rel_limpo or "abaix" in rel_limpo or "-" in rel_limpo:
                        delta = volume if volume > 0 else 10
                        novo_vol = max(0, vol_atual - delta)
                else:
                    novo_vol = max(0, min(100, volume))

                device.EndpointVolume.SetMasterVolumeLevelScalar(novo_vol / 100.0, None)
                return f"Volume ajustado de {vol_atual}% para {novo_vol}%."
            except Exception as e:
                return f"Aviso: Não foi possível ajustar o volume por porcentagem: {e}"

        return await asyncio.to_thread(_exec_volume)

    @function_tool(
        description=(
            "Localiza, abre ou lista os arquivos mais recentes baixados na pasta Downloads do computador. "
            "Use sempre que o usuário disser: 'abra o último download', 'abra o arquivo que acabei de baixar', "
            "'mostre os últimos downloads', 'qual foi o último PDF baixado?', 'abra a pasta de downloads'."
        )
    )
    async def gerenciar_ultimos_downloads(self, acao: str = "abrir", filtro_tipo: str = "") -> str:
        def _exec_downloads():
            pasta_downloads = os.path.expanduser("~/Downloads")
            if not os.path.exists(pasta_downloads):
                return "Pasta Downloads não encontrada no sistema."

            acao_norm = (acao or "abrir").lower().strip()
            if acao_norm in {"mostrar_pasta", "abrir_pasta", "pasta"}:
                os.startfile(pasta_downloads)
                return "Pasta Downloads aberta na tela."

            arquivos = []
            filtro_norm = (filtro_tipo or "").lower().strip()
            for entrada in os.scandir(pasta_downloads):
                if entrada.is_file():
                    nome = entrada.name
                    if filtro_norm and filtro_norm not in nome.lower():
                        continue
                    try:
                        mtime = entrada.stat().st_mtime
                        tamanho = entrada.stat().st_size
                        arquivos.append((mtime, entrada.path, nome, tamanho))
                    except Exception:
                        continue

            if not arquivos:
                return f"Nenhum arquivo recente encontrado na pasta Downloads{' com o filtro ' + filtro_norm if filtro_norm else ''}."

            arquivos.sort(key=lambda x: x[0], reverse=True)

            if acao_norm in {"listar", "ver", "quais"}:
                top5 = arquivos[:5]
                linhas = []
                for _, _, nome, tam in top5:
                    tam_kb = round(tam / 1024, 1)
                    linhas.append(f"• {nome} ({tam_kb} KB)")
                return "Últimos downloads encontrados:\n" + "\n".join(linhas)

            # Ação padrão: abrir o arquivo mais recente
            ultimo_caminho = arquivos[0][1]
            ultimo_nome = arquivos[0][2]
            try:
                os.startfile(ultimo_caminho)
                return f"Abrindo o último download: '{ultimo_nome}'."
            except Exception as e:
                return f"Aviso: Não foi possível abrir o arquivo '{ultimo_nome}': {e}"

        return await asyncio.to_thread(_exec_downloads)

    @function_tool(
        description=(
            "Executa comandos nativos do sistema operacional Windows: bloquear tela, esvaziar lixeira, "
            "mostrar área de trabalho (minimizar tudo), ou agendar/cancelar desligamento. "
            "Use sempre que o usuário pedir: 'bloqueie o computador', 'trave a tela', 'esvazie a lixeira', "
            "'minimize tudo', 'mostre a área de trabalho', 'desligue o PC em X minutos', 'cancele o desligamento'."
        )
    )
    async def controlar_sistema_windows(self, comando: str, minutos: int = 0) -> str:
        cmd = (comando or "").lower().strip()
        try:
            if cmd in {"bloquear", "travar", "lock", "bloqueie"}:
                ctypes.windll.user32.LockWorkStation()
                return "Computador bloqueado com sucesso."

            elif cmd in {"esvaziar_lixeira", "limpar_lixeira", "lixeira"}:
                # SHERB_NOCONFIRMATION (1) | SHERB_NOPROGRESSUI (2) | SHERB_NOSOUND (4) = 7
                ctypes.windll.shell32.SHEmptyRecycleBinW(None, None, 7)
                return "Lixeira do Windows esvaziada com sucesso."

            elif cmd in {"mostrar_area_trabalho", "minimizar_tudo", "desktop", "area_trabalho"}:
                user32 = ctypes.windll.user32
                user32.keybd_event(0x5B, 0, 0, 0)       # Win down
                user32.keybd_event(ord('D'), 0, 0, 0)   # D down
                await asyncio.sleep(0.05)
                user32.keybd_event(ord('D'), 0, 2, 0)   # D up
                user32.keybd_event(0x5B, 0, 2, 0)       # Win up
                return "Área de trabalho exibida (todas as janelas minimizadas)."

            elif cmd in {"desligar", "desligar_agendado", "shutdown"}:
                segundos = max(60, minutos * 60) if minutos > 0 else 60
                os.system(f"shutdown /s /t {segundos}")
                minutos_txt = f"{round(segundos / 60)} minutos" if segundos >= 60 else f"{segundos} segundos"
                return f"Desligamento do computador programado para daqui a {minutos_txt}. Para cancelar, diga 'Jarvis, cancele o desligamento'."

            elif cmd in {"cancelar_desligamento", "abortar_desligamento"}:
                os.system("shutdown /a")
                return "Desligamento agendado cancelado com sucesso."

            else:
                return f"Comando do Windows '{cmd}' não reconhecido. Use: 'bloquear', 'esvaziar_lixeira', 'mostrar_area_trabalho' ou 'desligar'."
        except Exception as e:
            return f"Aviso: Não foi possível executar o comando de sistema '{cmd}': {e}"
