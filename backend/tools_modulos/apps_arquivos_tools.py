"""Ferramentas de sites, programas, pastas, arquivos e terminal extraídas de agent.py."""

import asyncio
import ctypes
import logging
import os
import re
import shutil
import subprocess
import tempfile
import time
from ctypes import wintypes
from urllib.parse import quote as url_quote

import psutil
from livekit.agents import function_tool

import jarvis_web_agent
from jarvis_browser import jarvis_chrome

logger_memoria = logging.getLogger("jarvis.memoria")

# Trava contra acionamento acidental por voz (não é uma sandbox de segurança).
_PADRAO_COMANDO_DESTRUTIVO = re.compile(
    r"(?<![\w.-])(?:rm|del|erase|rd|format)(?:\.exe|\.com)?(?=\s|/)"
    r"|(?<![\w.-])(?:rmdir|remove-item|diskpart|shutdown)(?![\w-])"
    r"|\bgit(?:\.exe)?\b[^&|;\n]*?\sreset\b[^&|;\n]*?--hard\b"
    r"|\bgit(?:\.exe)?\b[^&|;\n]*?\sclean(?![\w-])"
    r"|\btaskkill(?:\.exe)?\b[^&|;\n]*?\s[/-]f(?![\w])",
    re.IGNORECASE,
)


def _comando_eh_destrutivo(comando: str) -> bool:
    limpo = (comando or "").replace("^", "").replace("`", "")
    return bool(_PADRAO_COMANDO_DESTRUTIVO.search(limpo))


def _enviar_para_lixeira_windows(caminho: str) -> None:
    """Move uma pasta para a Lixeira do Windows via SHFileOperationW (bloqueante: usar em thread)."""
    caminho = os.path.abspath(caminho)
    if os.path.dirname(caminho) == caminho:
        raise OSError("Não é permitido apagar a raiz de um disco.")
    # Só discos fixos têm Lixeira: em rede ou pendrive a exclusão seria permanente.
    unidade = os.path.splitdrive(caminho)[0] + "\\"
    if ctypes.windll.kernel32.GetDriveTypeW(unidade) != 3:
        raise OSError("Este local não tem Lixeira (rede ou mídia removível); nada foi apagado.")

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", wintypes.HWND),
            ("wFunc", wintypes.UINT),
            ("pFrom", ctypes.c_void_p),
            ("pTo", ctypes.c_void_p),
            ("fFlags", ctypes.c_uint16),
            ("fAnyOperationsAborted", wintypes.BOOL),
            ("hNameMappings", ctypes.c_void_p),
            ("lpszProgressTitle", wintypes.LPCWSTR),
        ]

    FO_DELETE = 0x0003
    FOF_SILENT = 0x0004
    FOF_NOCONFIRMATION = 0x0010
    FOF_ALLOWUNDO = 0x0040
    FOF_NOERRORUI = 0x0400
    FOF_WANTNUKEWARNING = 0x4000  # avisa na tela se o item não couber na Lixeira

    origem = ctypes.create_unicode_buffer(caminho + "\0")  # lista terminada em nulo duplo
    op = SHFILEOPSTRUCTW()
    op.wFunc = FO_DELETE
    op.pFrom = ctypes.addressof(origem)
    op.fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING
    codigo = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if codigo != 0 or op.fAnyOperationsAborted or os.path.exists(caminho):
        raise OSError(f"O Windows não moveu a pasta para a Lixeira (código {codigo}).")


class AppsArquivosToolsMixin:
    """Mixin: sites, programas, pastas, arquivos e terminal da classe Assistant."""

    def buscar_atalho_programa(self, nome_programa: str):
        pastas_busca = [
            os.path.join(os.path.expanduser("~"), "Desktop"),
            os.path.join(os.path.expanduser("~"), "Área de Trabalho"),
            os.environ.get("PUBLIC", "C:\\Users\\Public") + "\\Desktop",
            os.path.join(os.environ.get("APPDATA", ""), "Microsoft\\Windows\\Start Menu\\Programs"),
            os.path.join(os.environ.get("PROGRAMDATA", "C:\\ProgramData"), "Microsoft\\Windows\\Start Menu\\Programs")
        ]
        
        nome_lower = nome_programa.lower()
        for pasta in pastas_busca:
            if not pasta or not os.path.exists(pasta):
                continue
            for root, dirs, files in os.walk(pasta):
                for file in files:
                    if file.lower().endswith('.lnk') and nome_lower in file.lower():
                        return os.path.join(root, file)

    def _abrir_no_desktop_interativo(
        self,
        alvo_exec: str,
        argumentos: str = "",
        termos_foco: list[str] | None = None,
    ) -> None:
        """Abre um aplicativo, atalho ou pasta diretamente no desktop interativo (Winsta0\\Default) e traz a janela para a frente."""
        alvo = str(alvo_exec).strip()
        args = str(argumentos or "").strip()
        eh_atalho_ou_pasta = alvo.lower().endswith(".lnk") or os.path.isdir(alvo)

        launched = False
        if not eh_atalho_ou_pasta:
            cmd_direto = f'"{alvo}" {args}'.strip() if " " in alvo else f"{alvo} {args}".strip()
            launched = jarvis_chrome._spawn_on_interactive_desktop(cmd_direto, show_window=1)

        if not launched:
            cmd_start = f'cmd.exe /c start "" "{alvo}" {args}'.strip()
            jarvis_chrome._spawn_on_interactive_desktop(
                cmd_start,
                show_window=0,
                creation_flags=0x08000000,
            )

        if not termos_foco:
            return
        time.sleep(0.55)
        try:
            user32 = ctypes.windll.user32
            try:
                hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
                if hdesk:
                    user32.SetThreadDesktop(hdesk)
            except Exception:
                pass
            encontrados = []
            termos_low = [t.lower() for t in termos_foco if t]

            def _enum_cb(hwnd, _):
                if user32.IsWindowVisible(hwnd):
                    length = user32.GetWindowTextLengthW(hwnd)
                    if length > 0:
                        buff = ctypes.create_unicode_buffer(length + 1)
                        user32.GetWindowTextW(hwnd, buff, length + 1)
                        title = (buff.value or "").lower()
                        if any(t in title for t in termos_low):
                            encontrados.append(hwnd)
                return True

            WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
            user32.EnumWindows(WNDENUMPROC(_enum_cb), 0)
            if encontrados:
                hwnd = encontrados[0]
                if user32.IsIconic(hwnd):
                    user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                try:
                    class _RECT(ctypes.Structure):
                        _fields_ = [
                            ("left", ctypes.c_long),
                            ("top", ctypes.c_long),
                            ("right", ctypes.c_long),
                            ("bottom", ctypes.c_long),
                        ]
                    rc = _RECT()
                    if user32.GetWindowRect(hwnd, ctypes.byref(rc)):
                        mon_x, mon_y, mon_w, mon_h, _ = self._obter_retangulo_monitor_alvo("atual")
                        cx = (rc.left + rc.right) // 2
                        cy = (rc.top + rc.bottom) // 2
                        if not (mon_x <= cx < mon_x + mon_w and mon_y <= cy < mon_y + mon_h):
                            w_win = max(500, min(int(rc.right - rc.left), mon_w - 80))
                            h_win = max(380, min(int(rc.bottom - rc.top), mon_h - 80))
                            nx = mon_x + (mon_w - w_win) // 2
                            ny = mon_y + (mon_h - h_win) // 2
                            user32.MoveWindow(hwnd, int(nx), int(ny), int(w_win), int(h_win), True)
                except Exception:
                    pass
                user32.SwitchToThisWindow(hwnd, True)
                user32.keybd_event(0x12, 0, 0, 0)
                user32.SetForegroundWindow(hwnd)
                user32.keybd_event(0x12, 0, 2, 0)
        except Exception:
            pass

    @function_tool(
        description=(
            "Abre um site (ou a página inicial do Google se nenhum site for informado) em APENAS UMA aba "
            "no navegador Chrome dedicado do JARVIS (laranja), deixando o Chrome pessoal azul do usuário "
            "100% intocado para uso manual. Se o usuário pedir um site específico (ex.: YouTube, GitHub, Gmail), "
            "abre diretamente esse site; se pedir apenas para abrir o navegador/Chrome, abre na página do Google. "
            "IMPORTANTE: chame esta ferramenta apenas UMA única vez por pedido."
        )
    )
    async def abrir_site(
        self,
        url: str = "",
        nome_site: str = "",
        nova_aba: bool = True,
        tela_destino: str = "",
        navegador: str = "jarvis",
    ):
        url_final = (url or nome_site or "").strip()
        for termo_nav in (
            "no seu navegador",
            "no navegador do jarvis",
            "no chrome do jarvis",
            "no seu chrome",
            "no meu navegador",
            "no meu chrome",
            "seu navegador",
            "navegador do jarvis",
            "chrome do jarvis",
            "seu chrome",
            "navegador laranja",
            "chrome laranja",
            "navegador dedicado",
        ):
            url_final = re.sub(re.escape(termo_nav), "", url_final, flags=re.IGNORECASE).strip()

        url_low = url_final.lower()

        if url_low in ("whatsapp", "zap", "whats", "painel whatsapp", "painel do whatsapp"):
            return await self.controlar_painel_hud("whatsapp", "abrir")

        # Se o usuário pediu apenas para abrir o navegador sem citar site específico -> página inicial do Google
        termos_genericos_navegador = {
            "",
            "chrome",
            "google chrome",
            "navegador",
            "navegador da internet",
            "internet",
            "meu navegador",
            "meu chrome",
            "chrome pessoal",
            "chrome azul",
            "navegador pessoal",
            "navegador azul",
            "pagina inicial",
            "página inicial",
            "nova aba",
        }
        if url_low in termos_genericos_navegador:
            url_final = "https://www.google.com"
            url_low = "google"

        mapa_sites_rapidos = {
            "youtube": "https://www.youtube.com",
            "yt": "https://www.youtube.com",
            "youtube music": "https://music.youtube.com",
            "teste de internet": "https://fast.com",
            "teste de velocidade": "https://fast.com",
            "velocidade da internet": "https://fast.com",
            "fast": "https://fast.com",
            "fast.com": "https://fast.com",
            "speedtest": "https://www.speedtest.net",
            "speed test": "https://www.speedtest.net",
            "google drive": "https://drive.google.com",
            "drive": "https://drive.google.com",
            "meu drive": "https://drive.google.com",
            "gmail": "https://mail.google.com/mail/u/0/#inbox",
            "email": "https://mail.google.com/mail/u/0/#inbox",
            "e-mail": "https://mail.google.com/mail/u/0/#inbox",
            "whatsapp": "https://web.whatsapp.com",
            "whatsapp web": "https://web.whatsapp.com",
            "google": "https://www.google.com",
            "github": "https://github.com",
        }
        if url_low in mapa_sites_rapidos:
            url_final = mapa_sites_rapidos[url_low]
        elif not url_final.startswith(("http://", "https://")):
            if "." in url_final and " " not in url_final:
                url_final = f"https://{url_final}"
            else:
                url_final = f"https://www.google.com/search?q={url_quote(url_final)}"

        # Se o modelo tentar abrir uma página de busca do YouTube, converte automaticamente para o vídeo direto tocando
        yt_search_match = re.search(
            r"youtube\.com/results\?search_query=([^&]+)", url_final, flags=re.IGNORECASE
        )
        ytm_search_match = re.search(
            r"music\.youtube\.com/search\?q=([^&]+)", url_final, flags=re.IGNORECASE
        )
        if yt_search_match or ytm_search_match:
            from urllib.parse import unquote_plus
            raw_query = (yt_search_match or ytm_search_match).group(1)
            termo_busca = unquote_plus(raw_query)
            video_id, _ = await self._buscar_video_youtube(termo_busca)
            if video_id:
                if ytm_search_match:
                    url_final = f"https://music.youtube.com/watch?v={video_id}&autoplay=1"
                else:
                    url_final = f"https://www.youtube.com/watch?v={video_id}&autoplay=1"

        if "mail.google.com" in url_final.lower():
            await self._navegar_no_gmail_navegador(url_final)
            return "Gmail aberto e focado no Chrome do JARVIS (laranja)."

        nome_exibicao = nome_site or url_final
        print(f"[AÇÃO] O Jarvis está abrindo no Chrome do JARVIS (laranja): {nome_exibicao} ({url_final})")
        res = await jarvis_web_agent.abrir_navegador_chrome_jarvis(url=url_final)
        if not res.get("ok"):
            return f"Aviso: Não foi possível abrir {nome_exibicao} no Chrome do JARVIS: {res.get('mensagem', '')}"

        if tela_destino.strip():
            await asyncio.sleep(0.5)
            alvo_mov = nome_site.strip() or url_final
            await self.mover_aba_ou_janela_para_tela(alvo_mov, tela_destino.strip())

        return res.get("mensagem", f"Pronto! {nome_exibicao} aberto no Chrome do JARVIS (laranja).")

    @function_tool(description="Abre um programa ou aplicativo no computador (opcionalmente informando em qual tela/monitor abrir).")
    async def abrir_programa(self, nome_programa: str, tela_destino: str = ""):
        nome_limpo = (
            (nome_programa or "")
            .lower()
            .replace(".exe", "")
            .replace("o programa ", "")
            .replace("aplicativo ", "")
            .strip()
        )
        print(f"[AÇÃO] O Jarvis está tentando abrir o programa: '{nome_limpo}'")

        # Se o usuário pediu para abrir painéis nativos do HUD do Jarvis (WhatsApp, Automações, Lembretes, Clínica, Power Hub)
        if any(p in nome_limpo for p in ("whatsapp", "whats", "zap")) and "web" not in nome_limpo:
            return await self.controlar_painel_hud("whatsapp", "abrir")
        if any(p in nome_limpo for p in ("clinica", "clínica", "odonto")):
            return await self.controlar_painel_hud("clinica", "abrir")
        if any(p in nome_limpo for p in ("power hub", "powerhub", "rotinas")):
            return await self.controlar_painel_hud("powerhub", "abrir")
        if any(p in nome_limpo for p in ("automacoes", "automações", "automacao", "automação")):
            return await self.listar_automacoes_agendadas()
        if any(p in nome_limpo for p in ("lembretes", "lembrete")):
            return await self.listar_lembretes_painel()

        # Unificado: qualquer pedido de navegador/Chrome feito ao JARVIS abre SEMPRE o Chrome dedicado do JARVIS (laranja) em 1 aba no Google
        if any(
            k in nome_limpo
            for k in (
                "navegador",
                "chrome",
                "internet",
            )
        ):
            res_nav = await self.abrir_navegador_jarvis()
            if tela_destino.strip():
                await asyncio.sleep(0.3)
                await self.mover_aba_ou_janela_para_tela("chrome", tela_destino.strip())
            return res_nav

        # Se o usuário pediu para abrir algo que na verdade é um site (ex: youtube, teste de internet, gmail, drive), redireciona para abrir_site
        sites_redirecionados = {
            "youtube": ("https://www.youtube.com", "YouTube"),
            "teste de internet": ("https://fast.com", "Teste de Velocidade Fast.com"),
            "teste de velocidade": ("https://fast.com", "Teste de Velocidade Fast.com"),
            "fast": ("https://fast.com", "Fast.com"),
            "fast.com": ("https://fast.com", "Fast.com"),
            "speedtest": ("https://www.speedtest.net", "Speedtest"),
            "gmail": ("https://mail.google.com/mail/u/0/#inbox", "Gmail"),
            "google drive": ("https://drive.google.com", "Google Drive"),
            "drive": ("https://drive.google.com", "Google Drive"),
        }
        if nome_limpo in sites_redirecionados:
            u, n = sites_redirecionados[nome_limpo]
            return await self.abrir_site(u, n, True, tela_destino=tela_destino)

        try:
            dicionario = {
                "google chrome": ("chrome.exe", ["google chrome", "chrome"]),
                "chrome": ("chrome.exe", ["google chrome", "chrome"]),
                "navegador": ("chrome.exe", ["google chrome", "chrome"]),
                "bloco de notas": ("notepad.exe", ["bloco de notas", "notepad", "sem título", "untitled"]),
                "notepad": ("notepad.exe", ["bloco de notas", "notepad", "sem título", "untitled"]),
                "calculadora": ("calc.exe", ["calculadora", "calculator"]),
                "calc": ("calc.exe", ["calculadora", "calculator"]),
                "paint": ("mspaint.exe", ["paint"]),
                "mspaint": ("mspaint.exe", ["paint"]),
                "explorador de arquivos": ("explorer.exe", ["explorador de arquivos", "file explorer"]),
                "explorador": ("explorer.exe", ["explorador de arquivos", "file explorer"]),
                "explorer": ("explorer.exe", ["explorador de arquivos", "file explorer"]),
                "cmd": ("cmd.exe", ["prompt de comando", "cmd"]),
                "prompt de comando": ("cmd.exe", ["prompt de comando", "cmd"]),
                "powershell": ("powershell.exe", ["powershell"]),
                "vs code": ("code", ["visual studio code", "vscode"]),
                "vscode": ("code", ["visual studio code", "vscode"]),
                "word": ("winword", ["word"]),
                "excel": ("excel", ["excel"]),
                "powerpoint": ("powerpnt", ["powerpoint"]),
                "edge": ("msedge.exe", ["edge"]),
            }
            if nome_limpo in dicionario:
                executavel, termos_foco = dicionario[nome_limpo]
                args_exec = "--hide-crash-restore-bubble" if executavel.lower() == "chrome.exe" else ""
                await asyncio.to_thread(self._abrir_no_desktop_interativo, executavel, args_exec, termos_foco)
            else:
                caminho_atalho = await asyncio.to_thread(self.buscar_atalho_programa, nome_limpo)
                if caminho_atalho:
                    print(f"[INFO] Atalho encontrado em: {caminho_atalho}")
                    await asyncio.to_thread(self._abrir_no_desktop_interativo, caminho_atalho, "", [nome_limpo])
                else:
                    await asyncio.to_thread(self._abrir_no_desktop_interativo, nome_limpo, "", [nome_limpo])

            if tela_destino.strip():
                await asyncio.sleep(0.25)
                res_move = await self.mover_aba_ou_janela_para_tela(nome_limpo, tela_destino.strip())
                return f"Programa '{nome_programa}' aberto com SUCESSO. {res_move}"
            return f"Programa '{nome_programa}' aberto com SUCESSO na tela."
        except Exception as e:
            return f"Aviso: Houve um erro ao tentar abrir o programa: {str(e)}"

    def _fechar_aba_windows_nativo(self, alvo: str) -> bool:
        """Localiza a janela do navegador com o alvo (ex: youtube, drive) e fecha unicamente essa aba com Ctrl+W, protegendo o Jarvis."""
        try:
            user32 = ctypes.windll.user32
            try:
                hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
                if hdesk:
                    user32.SetThreadDesktop(hdesk)
            except Exception:
                pass

            target_hwnd = None
            chrome_fallback_hwnd = None
            alvo_lower = (
                (alvo or "atual")
                .strip()
                .lower()
                .replace("fechar", "")
                .replace("fecha", "")
                .replace("a aba do", "")
                .replace("a aba da", "")
                .replace("a aba", "")
                .replace("aba do", "")
                .replace("aba da", "")
                .replace("o site do", "")
                .replace("o site da", "")
                .replace("o site", "")
                .strip()
            )
            if not alvo_lower:
                alvo_lower = "atual"

            termos_busca = [alvo_lower]
            termo_pesquisa_aba = alvo_lower
            if "drive" in alvo_lower:
                termos_busca.extend(["drive", "google drive", "meu drive"])
                termo_pesquisa_aba = "drive"
            if "youtube" in alvo_lower:
                termos_busca.extend(["youtube", "yt"])
                termo_pesquisa_aba = "youtube"
            if "gmail" in alvo_lower or "email" in alvo_lower or "e-mail" in alvo_lower:
                termos_busca.extend(["gmail", "mail.google.com"])
                termo_pesquisa_aba = "gmail"
            if "whatsapp" in alvo_lower:
                termos_busca.extend(["whatsapp"])
                termo_pesquisa_aba = "whatsapp"

            def enum_cb(hwnd, _):
                nonlocal target_hwnd, chrome_fallback_hwnd
                if user32.IsWindowVisible(hwnd):
                    length = user32.GetWindowTextLengthW(hwnd)
                    if length > 0:
                        buff = ctypes.create_unicode_buffer(length + 1)
                        user32.GetWindowTextW(hwnd, buff, length + 1)
                        title = buff.value.lower()

                        if any(b in title for b in ["chrome", "edge", "brave", "firefox"]):
                            if not chrome_fallback_hwnd:
                                chrome_fallback_hwnd = hwnd

                        # PROTEÇÃO ABSOLUTA: Nunca define a aba ativa do Jarvis como target_hwnd direto de Ctrl+W
                        if any(prot in title for prot in ["localhost:3000", "127.0.0.1", "jarvis - assistente"]):
                            return True

                        # Se for "atual" ou termo genérico em um navegador
                        if alvo_lower in {"atual", "esta", "essa", "aba", "guia", "navegador"}:
                            if any(b in title for b in ["chrome", "edge", "brave", "firefox"]):
                                target_hwnd = hwnd
                                return False
                        elif any(t in title for t in termos_busca):
                            target_hwnd = hwnd
                            return False
                return True

            WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
            user32.EnumWindows(WNDENUMPROC(enum_cb), 0)

            # Caso 1: Encontrou a janela cuja aba ativa bate com o alvo (ou termo genérico atual)
            if target_hwnd:
                # NUNCA chama SW_RESTORE (9) se a janela já estiver maximizada/visível, pois SW_RESTORE tira o Chrome da tela cheia!
                if user32.IsIconic(target_hwnd):
                    user32.ShowWindow(target_hwnd, 3)  # SW_SHOWMAXIMIZED
                if user32.GetForegroundWindow() != target_hwnd:
                    user32.SwitchToThisWindow(target_hwnd, True)
                    time.sleep(0.10)
                # Envia Ctrl + W
                VK_CONTROL = 0x11
                VK_W = 0x57
                KEYEVENTF_KEYUP = 0x0002
                user32.keybd_event(VK_CONTROL, 0, 0, 0)
                user32.keybd_event(VK_W, 0, 0, 0)
                time.sleep(0.05)
                user32.keybd_event(VK_W, 0, KEYEVENTF_KEYUP, 0)
                user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
                time.sleep(0.15)
                return True

            # Caso 2: O alvo está em outra aba do mesmo navegador (busca via Chrome Tab Search: Ctrl+Shift+A)
            if chrome_fallback_hwnd and alvo_lower not in {"atual", "esta", "essa", "aba", "guia"}:
                # Preserva o estado maximizado da janela (só restaura se estiver minimizada na barra de tarefas)
                if user32.IsIconic(chrome_fallback_hwnd):
                    user32.ShowWindow(chrome_fallback_hwnd, 3)  # SW_SHOWMAXIMIZED
                if user32.GetForegroundWindow() != chrome_fallback_hwnd:
                    user32.SwitchToThisWindow(chrome_fallback_hwnd, True)
                    time.sleep(0.10)
                VK_CONTROL = 0x11
                VK_SHIFT = 0x10
                VK_A = 0x41
                VK_RETURN = 0x0D
                VK_W = 0x57
                KEYEVENTF_KEYUP = 0x0002

                # Abre busca de guias no Chrome (Ctrl+Shift+A)
                user32.keybd_event(VK_CONTROL, 0, 0, 0)
                user32.keybd_event(VK_SHIFT, 0, 0, 0)
                user32.keybd_event(VK_A, 0, 0, 0)
                time.sleep(0.05)
                user32.keybd_event(VK_A, 0, KEYEVENTF_KEYUP, 0)
                user32.keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, 0)
                user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
                time.sleep(0.25)

                # Digita o termo limpo do alvo (ex: "youtube", "drive")
                for char in termo_pesquisa_aba:
                    vk = user32.VkKeyScanW(ord(char)) & 0xFF
                    if vk > 0:
                        user32.keybd_event(vk, 0, 0, 0)
                        user32.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)
                        time.sleep(0.02)
                time.sleep(0.18)

                # Pressiona Enter para ir à guia encontrada
                user32.keybd_event(VK_RETURN, 0, 0, 0)
                time.sleep(0.05)
                user32.keybd_event(VK_RETURN, 0, KEYEVENTF_KEYUP, 0)
                time.sleep(0.22)

                # Trava de segurança: confirma que a aba ativa agora NÃO é o Jarvis antes de enviar Ctrl+W
                len_atual = user32.GetWindowTextLengthW(chrome_fallback_hwnd)
                buff_atual = ctypes.create_unicode_buffer(len_atual + 1)
                user32.GetWindowTextW(chrome_fallback_hwnd, buff_atual, len_atual + 1)
                titulo_atual = buff_atual.value.lower()
                if any(prot in titulo_atual for prot in ["localhost:3000", "127.0.0.1", "jarvis - assistente"]):
                    return False

                # Fecha apenas a guia com Ctrl + W (mantendo o Chrome maximizado!)
                user32.keybd_event(VK_CONTROL, 0, 0, 0)
                user32.keybd_event(VK_W, 0, 0, 0)
                time.sleep(0.05)
                user32.keybd_event(VK_W, 0, KEYEVENTF_KEYUP, 0)
                user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
                time.sleep(0.15)
                return True

        except Exception as e:
            logger_memoria.error("evento=fechar_aba_nativo status=erro motivo=%s", e)
        return False

    @function_tool(
        description=(
            "Fecha uma aba ou site específico no navegador. Por padrão (Opção B), se o Chrome dedicado do JARVIS "
            "estiver aberto e o usuário NÃO pedir explicitamente 'no meu Chrome', fecha primeiro a aba dentro do "
            "Chrome dedicado do JARVIS (aceita nome do site, 'atual' ou 'extras' para limpar abas extras). "
            "Se o usuário disser explicitamente 'no meu Chrome' ou se o Chrome dedicado não estiver aberto, "
            "fecha a aba no Chrome pessoal do usuário."
        )
    )
    async def fechar_aba_ou_site(self, site_ou_aba: str = "atual", no_chrome_pessoal: bool = False):
        alvo = (site_ou_aba or "atual").strip().lower()
        print(f"[AÇÃO] O Jarvis está fechando a aba/site do navegador: '{alvo}' (pessoal={no_chrome_pessoal})")

        # 0. Por padrão (sem pedido explícito de 'meu Chrome'), tenta primeiro no Chrome dedicado do JARVIS
        if not no_chrome_pessoal and "meu chrome" not in alvo and "pessoal" not in alvo:
            res_jarvis = await jarvis_web_agent.fechar_aba_chrome_jarvis(alvo)
            if res_jarvis.get("ok"):
                return res_jarvis.get("mensagem", f"Aba '{site_ou_aba}' fechada no Chrome do JARVIS.")
            if res_jarvis.get("aberto") and ("jarvis" in alvo or alvo in {"extras", "outras", "duplicadas", "limpar"}):
                return res_jarvis.get("mensagem", f"Não encontrei '{site_ou_aba}' no Chrome do JARVIS.")

        # 1. Tenta fechar via extensão do Chrome pessoal
        try:
            fechou = await asyncio.to_thread(jarvis_chrome.close_tab, alvo)
            if fechou:
                return f"Aba '{site_ou_aba}' fechada com SUCESSO no seu Chrome pessoal."
        except Exception as e:
            logger_memoria.warning("evento=fechar_aba_extensao status=falha motivo=%s", e)

        # 2. Fechamento nativo Windows Win32 com foco cirúrgico (para abas destacadas ou janelas avulsas)
        fechou_nativo = await asyncio.to_thread(self._fechar_aba_windows_nativo, alvo)
        if fechou_nativo:
            return f"Aba '{site_ou_aba}' fechada com SUCESSO no navegador."

        return f"Aviso: Não encontrei a aba '{site_ou_aba}' aberta no navegador para fechar."

    @function_tool(description="Fecha um programa executável do Windows (ex.: 'notepad', 'calc', 'excel', 'word'). NÃO USE para fechar sites ou abas do navegador!")
    async def fechar_programa(self, nome_programa: str):
        nome_limpo = (nome_programa or "").lower().replace(".exe", "").replace("o programa", "").replace("aplicativo", "").strip()

        if any(p in nome_limpo for p in ("automacoes", "automações", "automacao", "automação")):
            await self._publicar_automacoes_sync("Painel de Automações fechado.", abrir_painel=False, fechar_painel=True)
            return "Painel de Automações fechado com SUCESSO."
        if any(p in nome_limpo for p in ("lembretes", "lembrete")):
            lista = await asyncio.to_thread(self._carregar_e_limpar_lembretes)
            await self._publicar_lembretes_sync(lista, abrir_painel=False)
            return "Painel de Lembretes atualizado."

        # Se o usuário pediu para fechar algo que é na verdade um site ou aba da web, redireciona para fechar_aba_ou_site
        sites_conhecidos = {"drive", "google drive", "meu drive", "gmail", "youtube", "site", "aba", "guia", "pagina", "página", "whatsapp", "web"}
        if nome_limpo in sites_conhecidos or any(nome_limpo.endswith(ext) for ext in [".com", ".br", ".org", ".net", ".io"]) or any(k in nome_limpo for k in ["drive", "youtube", "gmail", "whatsapp", "site", "aba", "guia", "video", "vídeo"]):
            return await self.fechar_aba_ou_site(nome_limpo)

        # Proteção contra fechamento de processos do sistema ou do próprio Jarvis
        processos_protegidos = {"python", "node", "npm", "cmd", "powershell"}
        if nome_limpo in processos_protegidos:
            return f"Aviso: O processo '{nome_limpo}' é essencial para o funcionamento do Jarvis e não pode ser finalizado."

        # Fechamento isolado: Chrome do JARVIS vs Chrome pessoal (nunca derruba um quando pede o outro!)
        if any(k in nome_limpo for k in ("chrome do jarvis", "navegador do jarvis", "seu chrome", "seu navegador")):
            return await self.fechar_navegador_jarvis()

        if any(k in nome_limpo for k in ("meu chrome", "chrome pessoal", "meu navegador")):
            def _fechar_somente_chrome_pessoal() -> int:
                fechados = 0
                for proc in psutil.process_iter(["pid", "name", "cmdline"]):
                    try:
                        if (proc.info.get("name") or "").lower() != "chrome.exe":
                            continue
                        cmd_str = " ".join(proc.info.get("cmdline") or []).lower()
                        if "jarvis_chrome_profile" in cmd_str:
                            continue  # Protege o Chrome dedicado do JARVIS!
                        proc.terminate()
                        fechados += 1
                    except Exception:
                        continue
                return fechados

            qtd = await asyncio.to_thread(_fechar_somente_chrome_pessoal)
            if qtd > 0:
                return "Seu Chrome pessoal foi fechado com sucesso, mantendo o Chrome dedicado do JARVIS protegido."
            return "Seu Chrome pessoal já estava fechado."

        # Se pediu para fechar o navegador genérico, fecha apenas o Chrome dedicado do JARVIS (nunca derruba o Chrome pessoal azul!)
        if nome_limpo in {"chrome", "google chrome", "navegador", "navegador da internet"}:
            return await self.fechar_navegador_jarvis()
        if nome_limpo in {"edge", "msedge", "brave", "firefox"}:
            return await self.fechar_aba_ou_site("atual")

        dicionario = {
            "bloco de notas": "notepad",
            "calculadora": "calculator", "calc": "calculator",
            "vs code": "code", "vscode": "code",
            "word": "winword", "excel": "excel", "powerpoint": "powerpnt",
            "spotify": "spotify"
        }
        processo_alvo = dicionario.get(nome_limpo, nome_limpo)

        print(f"[AÇÃO] O Jarvis está fechando o programa: '{processo_alvo}'")
        try:
            def _fechar_janelas_win32() -> int:
                user32 = ctypes.windll.user32
                try:
                    hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
                    if hdesk:
                        user32.SetThreadDesktop(hdesk)
                except Exception:
                    pass
                termos = [nome_limpo, processo_alvo]
                if processo_alvo == "notepad":
                    termos.extend(["bloco de notas", "notepad"])
                elif processo_alvo == "calculator":
                    termos.extend(["calculadora", "calculator"])
                fechadas = []

                def _cb(hwnd, _):
                    if user32.IsWindowVisible(hwnd):
                        l = user32.GetWindowTextLengthW(hwnd)
                        if l > 0:
                            b = ctypes.create_unicode_buffer(l + 1)
                            user32.GetWindowTextW(hwnd, b, l + 1)
                            t = (b.value or "").lower()
                            if any(k in t for k in termos if k):
                                user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
                                fechadas.append(hwnd)
                    return True

                WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
                user32.EnumWindows(WNDENUMPROC(_cb), 0)
                return len(fechadas)

            qtd_win32 = await asyncio.to_thread(_fechar_janelas_win32)
            if qtd_win32 > 0:
                await asyncio.sleep(0.3)
                return f"Programa '{nome_programa}' fechado com SUCESSO."

            nome_ps = processo_alvo.replace("'", "''")
            ps_command = f"""
            $proc = Get-Process -Name '{nome_ps}' -ErrorAction SilentlyContinue
            if ($proc) {{
                $proc | ForEach-Object {{
                    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
                }}
                Write-Output "SUCESSO"
            }} else {{
                Write-Output "NAO_ENCONTRADO"
            }}
            """
            result = await asyncio.to_thread(subprocess.run, ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_command], capture_output=True, text=True, timeout=5)
            await asyncio.sleep(0.3)
            saida = (result.stdout or "").strip()
            if "SUCESSO" in saida:
                return f"Programa '{nome_programa}' fechado com SUCESSO."
            elif "NAO_ENCONTRADO" in saida:
                return f"Aviso: O programa '{nome_programa}' não estava em execução."
            return f"Ação executada com SUCESSO."
        except Exception as e:
            return f"Aviso: Houve um erro ao tentar fechar o programa: {str(e)}"

    @function_tool(
        description=(
            "Executa comando no terminal do Windows. Comando destrutivo: chame com confirmado=False, "
            "peça confirmação ao usuário citando o comando e só então use confirmado=True."
        )
    )
    async def executar_comando_terminal(self, comando: str, confirmado: bool = False):
        if not confirmado and _comando_eh_destrutivo(comando):
            return (
                f"BLOQUEADO, nada foi executado. O comando é destrutivo: `{comando}`. "
                "Leia o comando ao usuário e peça confirmação. Somente se ele confirmar, chame novamente "
                "informando que o usuário CONFIRMOU, com este mesmo comando e confirmado=True."
            )
        print(f"[AÇÃO MASTER] O Jarvis está executando no terminal o comando: '{comando}'")
        def _rodar() -> tuple[int, str]:
            # stderr vai para arquivo temporário (stdout não é usado): com pipes, um programa filho
            # que continue aberto seguraria o retorno mesmo depois do timeout.
            with tempfile.TemporaryFile("w+", errors="replace") as saida_erro:
                result = subprocess.run(
                    comando, shell=True, stdout=subprocess.DEVNULL, stderr=saida_erro, timeout=30
                )
                saida_erro.seek(0)
                return result.returncode, saida_erro.read()

        try:
            codigo, erro = await asyncio.to_thread(_rodar)
            await asyncio.sleep(0.5)
            if codigo == 0:
                return f"Ação executada com SUCESSO."
            else:
                return f"Ação concluída, mas com aviso: {erro}."
        except subprocess.TimeoutExpired:
            return (
                "Aviso: o comando passou de 30 segundos e o terminal foi interrompido. "
                "Programas que ele tenha aberto podem continuar em execução."
            )
        except Exception as e:
            return f"Aviso: Houve um erro de execução: {str(e)}"

    @function_tool(description="Abre uma pasta no computador.")
    async def abrir_pasta(self, nome_ou_caminho: str):
        print(f"[AÇÃO] O Jarvis está tentando localizar e abrir: {nome_ou_caminho}")
        
        caminho_final = nome_ou_caminho
        if not os.path.exists(caminho_final):
            caminho_final = await asyncio.to_thread(self.buscar_pasta, nome_ou_caminho)

        if caminho_final and os.path.exists(caminho_final):
            try:
                nome_base = os.path.basename(os.path.normpath(caminho_final)).lower()
                await asyncio.to_thread(
                    self._abrir_no_desktop_interativo,
                    "explorer.exe",
                    f'"{caminho_final}"',
                    [nome_base, "explorador", "explorer"],
                )
                return f"Pasta '{nome_ou_caminho}' aberta com SUCESSO na tela."
            except Exception as e:
                return f"Aviso: Houve um erro no Windows. Erro: {str(e)}"
        else:
            return f"Aviso: A pasta '{nome_ou_caminho}' não foi encontrada."

    @function_tool(description="Cria uma nova pasta.")
    async def criar_pasta(self, caminho: str):
        print(f"[AÇÃO] O Jarvis está criando a pasta: {caminho}")
        try:
            os.makedirs(caminho, exist_ok=True)
            await asyncio.sleep(0.5)
            return f"Ação executada com SUCESSO."
        except Exception as e:
            return f"Aviso: Houve um erro ao criar a pasta: {str(e)}"

    @function_tool(description="Move arquivos ou pastas.")
    async def organizar_mover_item(self, origem: str, destino: str):
        print(f"[AÇÃO] O Jarvis está movendo de: {origem} para: {destino}")
        try:
            await asyncio.to_thread(shutil.move, origem, destino)
            await asyncio.sleep(0.5)
            return f"Ação executada com SUCESSO."
        except Exception as e:
            return f"Aviso: Houve um erro ao mover: {str(e)}"

    @function_tool(
        description=(
            "Apaga uma pasta (vai para a Lixeira). Chame com confirmado=False, peça confirmação ao usuário "
            "citando o caminho e só então use confirmado=True com o caminho completo."
        )
    )
    async def apagar_pasta(self, nome_ou_caminho: str, confirmado: bool = False):
        print(f"[AÇÃO] Pedido para apagar: {nome_ou_caminho} (confirmado={confirmado})")

        def _localizar() -> tuple[str | None, bool]:
            alvo = (nome_ou_caminho or "").strip().strip('"')
            if not alvo:
                return None, False
            # Só o caminho completo pode ser apagado: nome solto passa de novo pela confirmação.
            exato = os.path.isabs(alvo) and os.path.isdir(alvo)
            if not os.path.isdir(alvo):
                alvo = self.buscar_pasta(alvo)
            if not alvo or not os.path.isdir(alvo):
                return None, False
            return os.path.abspath(alvo), exato

        caminho_final, exato = await asyncio.to_thread(_localizar)
        if not caminho_final:
            return "Aviso: A pasta não foi encontrada."
        if not confirmado or not exato:
            return (
                f"NADA foi apagado. Pasta encontrada: '{caminho_final}'. "
                "Informe esse caminho ao usuário e pergunte se ele confirma. Somente se ele confirmar, chame "
                "novamente informando que o usuário CONFIRMOU, com esse caminho completo e confirmado=True."
            )
        try:
            await asyncio.to_thread(_enviar_para_lixeira_windows, caminho_final)
            return f"Pasta '{caminho_final}' enviada para a Lixeira com SUCESSO."
        except Exception as e:
            return f"Aviso: Houve um erro ao apagar: {str(e)}"

    @function_tool(description="Fecha uma pasta ou janela do Explorador de Arquivos aberta no Windows (ex.: 'Downloads', 'Desktop', 'Documentos').")
    async def fechar_pasta(self, nome_pasta: str):
        nome_limpo = (nome_pasta or "").lower().replace("fechar", "").replace("fecha", "").replace("pasta", "").replace(" a ", "").replace(" o ", "").strip()
        
        if "trabalho" in nome_limpo or "desktop" in nome_limpo or "area de trabalho" in nome_limpo or "área de trabalho" in nome_limpo:
            nome_limpo = "desktop"

        print(f"[AÇÃO] O Jarvis está tentando fechar a pasta: '{nome_limpo}'")

        try:
            nome_powershell = nome_limpo.replace("'", "''")
            ps_command = f"""
            $windows = (New-Object -comObject Shell.Application).Windows()
            $fechou = $false
            foreach ($win in $windows) {{
                if ($win.LocationName -ne $null -or $win.LocationURL -ne $null) {{
                    $nome = "$($win.LocationName)".ToLower()
                    $url = "$($win.LocationURL)".ToLower()
                    
                    if ('{nome_powershell}' -eq 'desktop') {{
                        if ($nome -match "desktop" -or $nome -match "área de trabalho" -or $url -match "desktop") {{
                            $win.Quit()
                            $fechou = $true
                        }}
                    }} else {{
                        if ($nome.Contains('{nome_powershell}') -or $url.Contains('{nome_powershell}')) {{
                            $win.Quit()
                            $fechou = $true
                        }}
                    }}
                }}
            }}
            if ($fechou) {{
                Write-Output "SUCESSO"
            }} else {{
                Write-Output "FALHA_AO_FECHAR"
            }}
            """
            result = await asyncio.to_thread(subprocess.run, ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_command], capture_output=True, text=True, timeout=5)
            await asyncio.sleep(0.5)
            
            if "SUCESSO" in (result.stdout or ""):
                return f"Pasta '{nome_pasta}' fechada com SUCESSO."
            
            # Se não encontrou como pasta do Windows e tem 'drive' no nome, pode ser a aba do Google Drive!
            if "drive" in nome_limpo:
                return await self.fechar_aba_ou_site("drive")

            return f"Aviso: O Windows não encontrou nenhuma pasta aberta com o nome '{nome_pasta}'."
        except Exception as e:
            return f"Aviso: Houve um erro ao tentar fechar a pasta: {str(e)}"
