"""Ferramentas de controle de janelas do Windows e da janela do JARVIS extraídas de agent.py."""

import asyncio
import ctypes
import logging
import time
from ctypes import wintypes

from livekit.agents import function_tool

from jarvis_browser import jarvis_chrome

logger_memoria = logging.getLogger("jarvis.memoria")


class JanelasToolsMixin:
    """Mixin: controle de janelas do Windows e da janela do JARVIS da classe Assistant."""

    def _minimizar_windows_nativo(self, alvo: str) -> str:
        """Minimiza cirurgicamente pastas, programas, abas/sites ou todas as janelas via Win32 API."""
        user32 = ctypes.windll.user32
        SW_SHOWMINIMIZED = 2
        SW_MINIMIZE = 6
        try:
            hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
            if hdesk:
                user32.SetThreadDesktop(hdesk)
        except Exception:
            pass

        alvo_limpo = (
            (alvo or "atual")
            .lower()
            .replace("minimizar", "")
            .replace("minimize", "")
            .replace("minimiza", "")
            .replace("a pasta", "")
            .replace("o programa", "")
            .replace("a janela", "")
            .replace("a aba", "")
            .replace("o site", "")
            .strip()
        )
        if not alvo_limpo:
            alvo_limpo = "atual"

        # 1. Minimizar TUDO (Mostrar área de trabalho / Win+D)
        if alvo_limpo in {"tudo", "todas", "todas as janelas", "area de trabalho", "área de trabalho", "desktop", "tela"}:
            VK_LWIN = 0x5B
            VK_D = 0x44
            KEYEVENTF_KEYUP = 0x0002
            user32.keybd_event(VK_LWIN, 0, 0, 0)
            user32.keybd_event(VK_D, 0, 0, 0)
            time.sleep(0.04)
            user32.keybd_event(VK_D, 0, KEYEVENTF_KEYUP, 0)
            user32.keybd_event(VK_LWIN, 0, KEYEVENTF_KEYUP, 0)
            return "Todas as janelas foram minimizadas."

        # 2. Minimizar a janela ativa do momento
        if alvo_limpo in {"atual", "ativa", "esta", "essa", "isso", "janela", "janela atual"}:
            fg = user32.GetForegroundWindow()
            if fg and user32.IsWindowVisible(fg):
                user32.ShowWindow(fg, SW_MINIMIZE)
                return "Janela atual minimizada com sucesso."

        # 3. Se for especificamente a janela do próprio Jarvis:
        eh_pedido_jarvis = any(
            k in alvo_limpo for k in ("jarvis", "sua janela", "sua tela", "voce", "você", "seu app", "sua", "tela do jarvis", "sistema jarvis")
        )

        # 4. Mapeamento de sinônimos de programas, pastas e sites
        if eh_pedido_jarvis:
            termos_busca = ["jarvis system", "jarvis", "localhost:3000"]
        else:
            termos_busca = [alvo_limpo]

        mapa_sinonimos = {
            "jarvis": ["jarvis system", "jarvis", "localhost:3000"],
            "calculadora": ["calculadora", "calculator", "calc"],
            "bloco de notas": ["bloco de notas", "notepad"],
            "notepad": ["bloco de notas", "notepad"],
            "vscode": ["visual studio code", "vscode", "vs code", "antigravity", "code"],
            "vs code": ["visual studio code", "vscode", "vs code"],
            "explorador": ["explorador de arquivos", "file explorer", "explorer"],
            "pastas": ["explorador de arquivos", "file explorer"],
            "downloads": ["downloads", "transferências"],
            "documentos": ["documentos", "documents"],
            "imagens": ["imagens", "pictures"],
            "navegador": ["chrome", "edge", "brave", "firefox"],
            "chrome": ["google chrome", "chrome"],
            "youtube": ["youtube"],
            "drive": ["google drive", "meu drive", "drive"],
            "gmail": ["gmail", "mail.google"],
            "email": ["gmail", "mail.google", "outlook"],
            "whatsapp": ["whatsapp"],
            "spotify": ["spotify"],
            "word": ["word"],
            "excel": ["excel"],
            "powerpoint": ["powerpoint"],
            "terminal": ["powershell", "prompt de comando", "terminal", "cmd"],
        }
        for chave, lista in mapa_sinonimos.items():
            if chave in alvo_limpo:
                termos_busca.extend(lista)

        janelas_encontradas: list[tuple[int, str]] = []
        navegador_visivel = False
        eh_pedido_aba_ou_site = any(
            k in alvo.lower() for k in ("aba", "guia", "site", "youtube", "drive", "gmail", "whatsapp")
        )

        def enum_cb(hwnd, _):
            nonlocal navegador_visivel
            if user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd):
                length = user32.GetWindowTextLengthW(hwnd)
                if length > 0:
                    buff = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, buff, length + 1)
                    titulo = buff.value
                    titulo_low = titulo.lower()
                    if titulo_low in {"program manager", "windows input experience", "configurações"}:
                        return True
                    if any(b in titulo_low for b in ("chrome", "edge", "brave")):
                        navegador_visivel = True
                    if any(t in titulo_low for t in termos_busca):
                        janelas_encontradas.append((hwnd, titulo))
            return True

        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        user32.EnumWindows(WNDENUMPROC(enum_cb), 0)

        if janelas_encontradas:
            if eh_pedido_jarvis:
                for hwnd, _ in janelas_encontradas:
                    user32.ShowWindow(hwnd, SW_MINIMIZE)
                return "Janela do Jarvis minimizada com sucesso."
            # Se for uma ABA específica em um navegador (ex: YouTube) e a extensão não destacou antes,
            # usa o atalho nativo do Chrome para destacar a aba em uma nova janela e minimizar SÓ ela!
            for hwnd, titulo in janelas_encontradas:
                titulo_low = titulo.lower()
                if eh_pedido_aba_ou_site and any(b in titulo_low for b in ("chrome", "edge", "brave")):
                    if user32.GetForegroundWindow() != hwnd:
                        user32.SwitchToThisWindow(hwnd, True)
                        time.sleep(0.10)
                    # Foca a barra de endereço (Ctrl+L) e copia a URL para reabrir ou usa Shift+Alt+I / destacamento,
                    # ou alterna para a próxima aba (Ctrl+Tab) para ocultar apenas a aba atual sem minimizar as outras!
                    VK_CONTROL = 0x11
                    VK_TAB = 0x09
                    KEYEVENTF_KEYUP = 0x0002
                    user32.keybd_event(VK_CONTROL, 0, 0, 0)
                    user32.keybd_event(VK_TAB, 0, 0, 0)
                    time.sleep(0.04)
                    user32.keybd_event(VK_TAB, 0, KEYEVENTF_KEYUP, 0)
                    user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
                    return f"Aba '{alvo_limpo}' ocultada (alternando para outra aba e mantendo a janela aberta)."
                user32.ShowWindow(hwnd, SW_SHOWMINIMIZED)
            nomes = ", ".join(t for _, t in janelas_encontradas[:3])
            return f"Janela(s) minimizada(s) com sucesso: {nomes}."

        if eh_pedido_aba_ou_site and navegador_visivel:
            return f"Aba '{alvo_limpo}' já está ocultada em segundo plano (mantendo as demais abas abertas)."

        return ""

    def _maximizar_ou_restaurar_windows_nativo(self, alvo: str) -> str:
        """Restaura e maximiza janelas minimizadas, pastas, programas ou abas do navegador via Win32 API."""
        user32 = ctypes.windll.user32
        SW_RESTORE = 9
        SW_SHOWMAXIMIZED = 3
        try:
            hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
            if hdesk:
                user32.SetThreadDesktop(hdesk)
        except Exception:
            pass

        alvo_limpo = (
            (alvo or "atual")
            .lower()
            .replace("maximizar", "")
            .replace("maximize", "")
            .replace("maximiza", "")
            .replace("restaurar", "")
            .replace("restaura", "")
            .replace("voltar", "")
            .replace("volta", "")
            .replace("a pasta", "")
            .replace("o programa", "")
            .replace("a janela", "")
            .replace("a aba", "")
            .replace("o site", "")
            .strip()
        )
        if not alvo_limpo:
            alvo_limpo = "atual"

        # 1. Maximizar/restaurar TUDO (Win+Shift+M restaura janelas minimizadas no Windows)
        if alvo_limpo in {"tudo", "todas", "todas as janelas"}:
            VK_LWIN = 0x5B
            VK_SHIFT = 0x10
            VK_M = 0x4D
            KEYEVENTF_KEYUP = 0x0002
            user32.keybd_event(VK_LWIN, 0, 0, 0)
            user32.keybd_event(VK_SHIFT, 0, 0, 0)
            user32.keybd_event(VK_M, 0, 0, 0)
            time.sleep(0.04)
            user32.keybd_event(VK_M, 0, KEYEVENTF_KEYUP, 0)
            user32.keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, 0)
            user32.keybd_event(VK_LWIN, 0, KEYEVENTF_KEYUP, 0)
            return "Todas as janelas foram restauradas na tela."

        # 2. Maximizar a janela atual
        if alvo_limpo in {"atual", "ativa", "esta", "essa", "isso", "janela", "janela atual"}:
            fg = user32.GetForegroundWindow()
            if fg:
                length = user32.GetWindowTextLengthW(fg)
                buff = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(fg, buff, length + 1)
                titulo_fg = buff.value.lower()
                if any(k in titulo_fg for k in ("jarvis", "localhost:3000")):
                    if user32.IsIconic(fg) or user32.IsZoomed(fg):
                        user32.ShowWindow(fg, SW_RESTORE)
                    return "Janela do Jarvis trazida ao foco."
                user32.ShowWindow(fg, SW_SHOWMAXIMIZED)
                return "Janela atual maximizada com sucesso."

        eh_pedido_jarvis = any(
            k in alvo_limpo for k in ("jarvis", "sua janela", "sua tela", "voce", "você", "seu app", "sua", "tela do jarvis", "sistema jarvis")
        )
        if eh_pedido_jarvis:
            termos_busca = ["jarvis system", "jarvis", "localhost:3000"]
        else:
            termos_busca = [alvo_limpo]

        mapa_sinonimos = {
            "jarvis": ["jarvis system", "jarvis", "localhost:3000"],
            "calculadora": ["calculadora", "calculator", "calc"],
            "bloco de notas": ["bloco de notas", "notepad"],
            "notepad": ["bloco de notas", "notepad"],
            "vscode": ["visual studio code", "vscode", "vs code", "antigravity", "code"],
            "vs code": ["visual studio code", "vscode", "vs code"],
            "explorador": ["explorador de arquivos", "file explorer", "explorer"],
            "pastas": ["explorador de arquivos", "file explorer"],
            "downloads": ["downloads", "transferências"],
            "documentos": ["documentos", "documents"],
            "imagens": ["imagens", "pictures"],
            "navegador": ["chrome", "edge", "brave", "firefox"],
            "chrome": ["google chrome", "chrome"],
            "youtube": ["youtube"],
            "drive": ["google drive", "meu drive", "drive"],
            "gmail": ["gmail", "mail.google"],
            "email": ["gmail", "mail.google", "outlook"],
            "whatsapp": ["whatsapp"],
            "spotify": ["spotify"],
            "word": ["word"],
            "excel": ["excel"],
            "powerpoint": ["powerpoint"],
            "terminal": ["powershell", "prompt de comando", "terminal", "cmd"],
        }
        for chave, lista in mapa_sinonimos.items():
            if chave in alvo_limpo:
                termos_busca.extend(lista)

        janelas_encontradas: list[tuple[int, str]] = []
        chrome_hwnd: int | None = None

        def enum_cb(hwnd, _):
            nonlocal chrome_hwnd
            if user32.IsWindowVisible(hwnd):
                length = user32.GetWindowTextLengthW(hwnd)
                if length > 0:
                    buff = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, buff, length + 1)
                    titulo = buff.value
                    titulo_low = titulo.lower()
                    if any(b in titulo_low for b in ("chrome", "edge", "brave")) and chrome_hwnd is None:
                        chrome_hwnd = hwnd
                    if any(t in titulo_low for t in termos_busca):
                        janelas_encontradas.append((hwnd, titulo))
            return True

        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        user32.EnumWindows(WNDENUMPROC(enum_cb), 0)

        if janelas_encontradas:
            if eh_pedido_jarvis:
                for hwnd, _ in janelas_encontradas:
                    if user32.IsIconic(hwnd):
                        user32.ShowWindow(hwnd, SW_RESTORE)
                    user32.SwitchToThisWindow(hwnd, True)
                return "Janela do Jarvis restaurada ao foco."

            for hwnd, _ in janelas_encontradas:
                if user32.IsIconic(hwnd):
                    user32.ShowWindow(hwnd, SW_RESTORE)
                user32.ShowWindow(hwnd, SW_SHOWMAXIMIZED)
                user32.SwitchToThisWindow(hwnd, True)
            nomes = ", ".join(t for _, t in janelas_encontradas[:3])
            return f"Janela(s) restaurada(s) e maximizada(s) com sucesso: {nomes}."

        # Se o usuário pediu para maximizar uma aba (ex: YouTube, Drive, Gmail) que está em segundo plano no Chrome:
        # restaura o Chrome e busca a aba via Ctrl+Shift+A!
        if chrome_hwnd and any(k in alvo_limpo for k in ("youtube", "drive", "gmail", "whatsapp", "aba", "site")):
            if user32.IsIconic(chrome_hwnd):
                user32.ShowWindow(chrome_hwnd, SW_RESTORE)
            user32.ShowWindow(chrome_hwnd, SW_SHOWMAXIMIZED)
            user32.SwitchToThisWindow(chrome_hwnd, True)
            time.sleep(0.15)
            VK_CONTROL = 0x11
            VK_SHIFT = 0x10
            VK_A = 0x41
            VK_RETURN = 0x0D
            KEYEVENTF_KEYUP = 0x0002
            user32.keybd_event(VK_CONTROL, 0, 0, 0)
            user32.keybd_event(VK_SHIFT, 0, 0, 0)
            user32.keybd_event(VK_A, 0, 0, 0)
            time.sleep(0.05)
            user32.keybd_event(VK_A, 0, KEYEVENTF_KEYUP, 0)
            user32.keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, 0)
            user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
            time.sleep(0.18)
            termo_digitar = "youtube" if "youtube" in alvo_limpo else ("drive" if "drive" in alvo_limpo else alvo_limpo)
            for char in termo_digitar:
                vk = user32.VkKeyScanW(ord(char)) & 0xFF
                if vk > 0:
                    user32.keybd_event(vk, 0, 0, 0)
                    user32.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)
                    time.sleep(0.02)
            time.sleep(0.15)
            user32.keybd_event(VK_RETURN, 0, 0, 0)
            time.sleep(0.05)
            user32.keybd_event(VK_RETURN, 0, KEYEVENTF_KEYUP, 0)
            return f"Aba '{alvo_limpo}' restaurada e maximizada na tela."

        return ""

    def _restaurar_jarvis_se_minimizado_sync(self) -> bool:
        """Se a janela do Electron do JARVIS estiver minimizada (iconic), restaura antes do IPC fullscreen."""
        try:
            user32 = ctypes.windll.user32
            SW_RESTORE = 9
            encontrou_minimizada = False

            def enum_cb(hwnd, _):
                nonlocal encontrou_minimizada
                if not user32.IsWindowVisible(hwnd):
                    return True
                length = user32.GetWindowTextLengthW(hwnd)
                if length <= 0:
                    return True
                buff = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(hwnd, buff, length + 1)
                titulo_low = buff.value.lower()
                if any(k in titulo_low for k in ("jarvis system", "localhost:3000")):
                    if user32.IsIconic(hwnd):
                        user32.ShowWindow(hwnd, SW_RESTORE)
                        encontrou_minimizada = True
                    user32.SwitchToThisWindow(hwnd, True)
                return True

            WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
            user32.EnumWindows(WNDENUMPROC(enum_cb), 0)
            return encontrou_minimizada
        except Exception:
            return False

    def _janela_ativa_eh_jarvis_sync(self) -> bool:
        """Retorna True se a janela atualmente em primeiro plano pertence ao JARVIS."""
        try:
            user32 = ctypes.windll.user32
            fg = user32.GetForegroundWindow()
            if not fg:
                return False
            length = user32.GetWindowTextLengthW(fg)
            if length <= 0:
                return False
            buff = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(fg, buff, length + 1)
            titulo_low = buff.value.lower()
            return any(k in titulo_low for k in ("jarvis system", "jarvis", "localhost:3000"))
        except Exception:
            return False

    @function_tool(
        description=(
            "Controla instantaneamente a PRÓPRIA janela e os modos visuais do JARVIS no desktop (latência zero, sem risco de erro Win32). "
            "Use OBRIGATORIAMENTE sempre que o usuário pedir para maximizar, colocar em tela cheia, minimizar, restaurar, "
            "mostrar/focar, alternar modo orb, expandir ou mover a janela do próprio JARVIS para outro monitor "
            "(ex.: 'maximiza você', 'maximiza sua janela', 'tela cheia', 'minimiza você', 'restaura sua janela', "
            "'volta pro tamanho normal', 'modo orb', 'sai do modo orb', 'passa você pro outro monitor'). "
            "`acao`: 'maximizar' (tela cheia escondendo a barra de tarefas), 'minimizar', 'restaurar' (tamanho normal), "
            "'focar', 'alternar', 'orb', 'sair_orb' / 'expandir', ou 'mover_monitor'. "
            "`monitor`: opcional ao mover de monitor ('next', 'prev', 'primary', 'secondary', '1', '2', '3')."
        )
    )
    async def controlar_janela_jarvis(self, acao: str = "maximizar", monitor: str = "") -> str:
        acao_raw = (acao or "maximizar").lower().strip()
        mon_raw = (monitor or "").lower().strip()

        if any(k in acao_raw for k in ("mover_monitor", "trocar_monitor", "outro_monitor", "monitor", "tela_2", "tela 2")):
            monitor_norm = "next"
            if any(k in mon_raw or k in acao_raw for k in ("anterior", "prev", "esquerda")):
                monitor_norm = "prev"
            elif any(k in mon_raw or k in acao_raw for k in ("principal", "primary", "1")):
                monitor_norm = "1"
            elif any(k in mon_raw or k in acao_raw for k in ("secundar", "secondary", "2")):
                monitor_norm = "2"
            elif "3" in mon_raw or "3" in acao_raw:
                monitor_norm = "3"
            elif mon_raw in {"next", "prev", "primary", "secondary"}:
                monitor_norm = mon_raw
            await asyncio.to_thread(self._restaurar_jarvis_se_minimizado_sync)
            ok = await self._publicar_hud(
                {"type": "jarvis_window_control", "action": "move_monitor", "monitor": monitor_norm}
            )
            if ok:
                return f"Janela do JARVIS movida para o monitor solicitado ({monitor_norm}), chefe."
            return "Não consegui comunicar com a interface visual do JARVIS agora."

        if any(k in acao_raw for k in ("sair_orb", "sair do orb", "expandir", "completo")):
            await asyncio.to_thread(self._restaurar_jarvis_se_minimizado_sync)
            await self._publicar_hud({"type": "jarvis_hud_orb_mode", "orbMode": False, "compact": False})
            await self._publicar_hud({"type": "jarvis_window_control", "action": "focus"})
            return "Modo completo do JARVIS restaurado na tela, chefe."

        if any(k in acao_raw for k in ("orb", "modo_orb", "compacto", "flutuante")):
            await self._publicar_hud({"type": "jarvis_hud_orb_mode", "orbMode": True, "compact": True})
            return "Modo Orb ativado, chefe."

        if any(k in acao_raw for k in ("minimiz", "ocult", "escond", "recolher_janela")):
            ok = await self._publicar_hud({"type": "jarvis_window_control", "action": "minimize"})
            if ok:
                return "Janela do JARVIS minimizada, chefe."
            res_win = await asyncio.to_thread(self._minimizar_windows_nativo, "jarvis")
            return res_win or "Janela do JARVIS minimizada, chefe."

        if any(k in acao_raw for k in ("restaur", "desmaximiz", "normal", "tamanho_normal", "sair_tela_cheia", "diminuir")):
            await asyncio.to_thread(self._restaurar_jarvis_se_minimizado_sync)
            ok = await self._publicar_hud({"type": "jarvis_window_control", "action": "restore"})
            if ok:
                return "Janela do JARVIS restaurada ao tamanho normal, chefe."
            return "Não consegui comunicar com a interface visual do JARVIS agora."

        if any(k in acao_raw for k in ("focar", "focus", "mostrar", "trazer", "aparecer")):
            await asyncio.to_thread(self._restaurar_jarvis_se_minimizado_sync)
            ok = await self._publicar_hud({"type": "jarvis_window_control", "action": "focus"})
            if ok:
                return "Janela do JARVIS trazida para frente, chefe."
            return "Não consegui comunicar com a interface visual do JARVIS agora."

        if any(k in acao_raw for k in ("alternar", "toggle")):
            await asyncio.to_thread(self._restaurar_jarvis_se_minimizado_sync)
            ok = await self._publicar_hud({"type": "jarvis_window_control", "action": "toggle_maximize"})
            if ok:
                return "Estado da janela do JARVIS alternado, chefe."
            return "Não consegui comunicar com a interface visual do JARVIS agora."

        # Padrão: maximizar em tela cheia real (esconde barra de tarefas)
        await asyncio.to_thread(self._restaurar_jarvis_se_minimizado_sync)
        ok = await self._publicar_hud({"type": "jarvis_window_control", "action": "maximize"})
        if ok:
            return "Janela do JARVIS maximizada em tela cheia, chefe."
        return "Não consegui comunicar com a interface visual do JARVIS agora."

    @function_tool(
        description=(
            "Minimiza qualquer janela, pasta do Explorador de Arquivos, programa/aplicativo, aba/site específico do navegador "
            "ou todas as janelas abertas no computador. "
            "Quando o usuário pede para minimizar UMA aba específica (ex.: 'minimiza a aba do youtube'), destaca e minimiza APENAS aquela aba sem minimizar as outras abas do Chrome! "
            "Exemplos de `alvo`: 'atual', 'tudo', 'pasta downloads', 'calculadora', 'bloco de notas', 'aba do youtube', 'drive', 'gmail', 'navegador', 'lousa'."
        )
    )
    async def minimizar_item_ou_janela(self, alvo: str = "atual"):
        alvo_norm = (alvo or "atual").strip().lower()
        print(f"[AÇÃO] O Jarvis está minimizando: '{alvo_norm}'")

        # 1. Se o usuário pediu para minimizar painéis internos da interface do Jarvis (janela de e-mail)
        if "rascunho" in alvo_norm or ("janela" in alvo_norm and "email" in alvo_norm):
            return await self.fechar_rascunho_email()

        # 1.5. Se for especificamente a janela do próprio Jarvis: usa controle nativo Electron via jarvis.hud
        eh_pedido_jarvis = any(
            k in alvo_norm
            for k in (
                "jarvis",
                "sua janela",
                "sua tela",
                "voce",
                "você",
                "te minimiza",
                "se minimiza",
                "seu app",
                "sua",
                "tela do jarvis",
                "sistema jarvis",
            )
        )
        if eh_pedido_jarvis:
            return await self.controlar_janela_jarvis("minimizar")

        if alvo_norm in {"atual", "ativa", "janela", "janela atual"} and await asyncio.to_thread(
            self._janela_ativa_eh_jarvis_sync
        ):
            return await self.controlar_janela_jarvis("minimizar")

        # 2. Se for um site ou aba específica aberta no Chrome, destaca e minimiza APENAS aquela aba (preservando as outras abas abertas!)
        eh_site_ou_aba = any(
            k in alvo_norm
            for k in ("aba", "guia", "site", "youtube", "drive", "gmail", "whatsapp")
        )
        if eh_site_ou_aba:
            try:
                modo_ext = await asyncio.to_thread(jarvis_chrome.minimize_tab_or_window, alvo_norm)
                if modo_ext in {"detached_and_minimized", "switched_to_jarvis", "window_minimized"}:
                    return f"Aba '{alvo}' minimizada com sucesso (mantendo todas as outras abas abertas)."
            except Exception:
                pass

        # 3. Se for uma pasta específica no Explorador de Arquivos ou qualquer janela do Windows (programa, pasta, navegador, ou tudo)
        res_win = await asyncio.to_thread(self._minimizar_windows_nativo, alvo_norm)
        if res_win:
            return res_win

        return f"Aviso: Não encontrei nenhuma janela, pasta ou aba visível correspondente a '{alvo}' para minimizar."

    @function_tool(
        description=(
            "Maximiza, restaura ou traz de volta para a frente qualquer janela, pasta do Explorador de Arquivos, "
            "programa/aplicativo, aba/site do navegador (ex.: 'maximiza a aba do youtube', 'restaura o navegador', "
            "'maximiza a pasta downloads', 'maximiza a calculadora', 'maximiza tudo', 'maximiza a lousa')."
        )
    )
    async def maximizar_ou_restaurar_item_ou_janela(self, alvo: str = "atual"):
        alvo_norm = (alvo or "atual").strip().lower()
        print(f"[AÇÃO] O Jarvis está maximizando/restaurando: '{alvo_norm}'")

        # 1. Painéis internos do Jarvis
        if "rascunho" in alvo_norm or ("janela" in alvo_norm and "email" in alvo_norm):
            return await self.abrir_rascunho_email(reiniciar=False)

        # 1.5. Se for especificamente a janela do próprio Jarvis: usa controle nativo Electron via jarvis.hud
        eh_pedido_jarvis = any(
            k in alvo_norm
            for k in (
                "jarvis",
                "sua janela",
                "sua tela",
                "voce",
                "você",
                "seu app",
                "sua",
                "tela do jarvis",
                "sistema jarvis",
            )
        )
        quer_restaurar = any(k in alvo_norm for k in ("restaur", "desmaximiz", "normal", "sair", "diminuir"))
        if eh_pedido_jarvis:
            return await self.controlar_janela_jarvis("restaurar" if quer_restaurar else "maximizar")

        if alvo_norm in {"atual", "ativa", "esta", "essa", "isso", "janela", "janela atual"} and await asyncio.to_thread(
            self._janela_ativa_eh_jarvis_sync
        ):
            return await self.controlar_janela_jarvis("restaurar" if quer_restaurar else "maximizar")

        # 2. Aba ou site no Chrome via extensão (restaura a janela se estiver minimizada, maximiza e foca na aba solicitada!)
        eh_site_ou_aba = any(
            k in alvo_norm
            for k in ("aba", "guia", "site", "youtube", "drive", "gmail", "whatsapp", "chrome", "navegador")
        )
        if eh_site_ou_aba:
            try:
                modo_ext = await asyncio.to_thread(jarvis_chrome.focus_or_maximize_tab, alvo_norm)
                if modo_ext:
                    return f"'{alvo}' restaurado e maximizado na tela com sucesso."
            except Exception:
                pass

        # 3. Janelas do Windows (pastas, programas, navegador ou tudo)
        res_win = await asyncio.to_thread(self._maximizar_ou_restaurar_windows_nativo, alvo_norm)
        if res_win:
            return res_win

        return f"Aviso: Não encontrei nenhuma janela, pasta ou aba correspondente a '{alvo}' para maximizar/restaurar."

    def _mover_janela_windows_para_monitor(
        self,
        alvo: str,
        mon_x: int,
        mon_y: int,
        mon_w: int,
        mon_h: int,
        desc_monitor: str,
        forcar_maximizar: bool = False,
    ) -> str:
        """Move uma janela, pasta ou aba destacada para as coordenadas de outro monitor via Win32 API."""
        user32 = ctypes.windll.user32
        SW_RESTORE = 9
        SW_SHOWMAXIMIZED = 3

        class RECT(ctypes.Structure):
            _fields_ = [
                ("left", ctypes.c_long),
                ("top", ctypes.c_long),
                ("right", ctypes.c_long),
                ("bottom", ctypes.c_long),
            ]

        try:
            hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
            if hdesk:
                user32.SetThreadDesktop(hdesk)
        except Exception:
            pass

        alvo_limpo = (
            (alvo or "atual")
            .lower()
            .replace("mover", "")
            .replace("move", "")
            .replace("passar", "")
            .replace("passa", "")
            .replace("jogar", "")
            .replace("joga", "")
            .replace("mandar", "")
            .replace("manda", "")
            .replace("transferir", "")
            .replace("transfere", "")
            .replace("a pasta", "")
            .replace("o programa", "")
            .replace("a janela", "")
            .replace("a aba", "")
            .replace("essa aba", "")
            .replace("esta aba", "")
            .replace("o site", "")
            .replace("do google", "")
            .strip()
        )
        if not alvo_limpo:
            alvo_limpo = "atual"

        def _posicionar_hwnd_no_monitor(hwnd: int, maximizar_preferido: bool = False) -> None:
            estava_maximizada = bool(user32.IsZoomed(hwnd))
            estava_minimizada = bool(user32.IsIconic(hwnd))
            rc = RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rc))
            larg_orig = max(400, int(rc.right - rc.left))
            alt_orig = max(300, int(rc.bottom - rc.top))

            # Precisa estar em estado 'normal' (restaurada) antes de MoveWindow para mudar o monitor associado no Windows
            if estava_maximizada or estava_minimizada:
                user32.ShowWindow(hwnd, SW_RESTORE)
                time.sleep(0.06)

            buff_chk = ctypes.create_unicode_buffer(512)
            user32.GetWindowTextW(hwnd, buff_chk, 512)
            eh_jarvis_hwnd = any(k in buff_chk.value.lower() for k in ("jarvis", "localhost:3000"))

            if (estava_maximizada or maximizar_preferido or forcar_maximizar) and not eh_jarvis_hwnd:
                larg_nova = min(max(850, int(mon_w * 0.78)), mon_w - 60)
                alt_nova = min(max(620, int(mon_h * 0.78)), mon_h - 60)
                novo_x = mon_x + (mon_w - larg_nova) // 2
                novo_y = mon_y + (mon_h - alt_nova) // 2
                user32.MoveWindow(hwnd, int(novo_x), int(novo_y), int(larg_nova), int(alt_nova), True)
                time.sleep(0.05)
                user32.ShowWindow(hwnd, SW_SHOWMAXIMIZED)
            else:
                larg_nova = min(larg_orig, mon_w - 40)
                alt_nova = min(alt_orig, mon_h - 40)
                novo_x = mon_x + (mon_w - larg_nova) // 2
                novo_y = mon_y + (mon_h - alt_nova) // 2
                user32.MoveWindow(hwnd, int(novo_x), int(novo_y), int(larg_nova), int(alt_nova), True)
                if eh_jarvis_hwnd:
                    user32.ShowWindow(hwnd, SW_RESTORE)

            try:
                user32.SetForegroundWindow(hwnd)
            except Exception:
                pass

        # 1. Janela em primeiro plano ("atual", "ativa", "essa", "isso")
        if alvo_limpo in {"atual", "ativa", "esta", "essa", "isso", "janela", "janela atual", "aba", "aba atual"}:
            fg = user32.GetForegroundWindow()
            if fg:
                _posicionar_hwnd_no_monitor(fg, maximizar_preferido=forcar_maximizar)
                return f"Janela atual movida com sucesso para a {desc_monitor}."

        eh_pedido_jarvis = any(
            k in alvo_limpo for k in ("jarvis", "sua janela", "sua tela", "voce", "você", "seu app", "sua", "tela do jarvis", "sistema jarvis")
        )
        if eh_pedido_jarvis:
            termos_busca = ["jarvis system", "jarvis", "localhost:3000"]
        else:
            termos_busca = [alvo_limpo]

        mapa_sinonimos = {
            "jarvis": ["jarvis system", "jarvis", "jarvis - assistente", "localhost:3000"],
            "calculadora": ["calculadora", "calculator", "calc"],
            "bloco de notas": ["bloco de notas", "notepad"],
            "notepad": ["bloco de notas", "notepad"],
            "vscode": ["visual studio code", "vscode", "vs code", "antigravity", "code"],
            "vs code": ["visual studio code", "vscode", "vs code"],
            "explorador": ["explorador de arquivos", "file explorer", "explorer"],
            "pastas": ["explorador de arquivos", "file explorer"],
            "downloads": ["downloads", "transferências"],
            "documentos": ["documentos", "documents"],
            "imagens": ["imagens", "pictures"],
            "navegador": ["chrome", "edge", "brave", "firefox"],
            "chrome": ["google chrome", "chrome"],
            "youtube": ["youtube"],
            "drive": ["google drive", "meu drive", "drive"],
            "gmail": ["gmail", "mail.google"],
            "email": ["gmail", "mail.google", "outlook"],
            "whatsapp": ["whatsapp"],
            "spotify": ["spotify"],
            "word": ["word"],
            "excel": ["excel"],
            "powerpoint": ["powerpoint"],
            "terminal": ["powershell", "prompt de comando", "terminal", "cmd"],
        }
        for chave, lista in mapa_sinonimos.items():
            if chave in alvo_limpo:
                termos_busca.extend(lista)

        janelas_encontradas: list[tuple[int, str]] = []

        def enum_cb(hwnd, _):
            if user32.IsWindowVisible(hwnd):
                length = user32.GetWindowTextLengthW(hwnd)
                if length > 0:
                    buff = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, buff, length + 1)
                    titulo = buff.value
                    titulo_low = titulo.lower()
                    # Protege a janela do Jarvis para não ser movida por engano
                    if "jarvis" not in alvo_limpo and ("jarvis - assistente" in titulo_low or "localhost:3000" in titulo_low):
                        return True
                    if forcar_maximizar and not any(b in titulo_low for b in ("google chrome", "chrome", "edge", "brave", "firefox")):
                        return True
                    if any(t in titulo_low for t in termos_busca if t):
                        janelas_encontradas.append((hwnd, titulo))
            return True

        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        user32.EnumWindows(WNDENUMPROC(enum_cb), 0)

        if janelas_encontradas:
            hwnd_alvo, titulo_alvo = janelas_encontradas[0]
            eh_app_pequeno = any(k in alvo_limpo for k in ("calculadora", "calc"))
            _posicionar_hwnd_no_monitor(hwnd_alvo, maximizar_preferido=not eh_app_pequeno)
            return f"'{titulo_alvo}' movido com sucesso para a {desc_monitor}."

        return ""

    @function_tool(
        description=(
            "Move ou passa qualquer aba/site aberto no navegador (ex.: aba do Google Drive, YouTube, Gmail, WhatsApp, aba atual) "
            "ou qualquer programa, aplicativo ou pasta aberta do Windows (ex.: Calculadora, Bloco de Notas, pasta Downloads, VS Code) "
            "para outra tela/monitor (ex.: 'tela 1', 'tela 2', 'tela 3', 'tela da direita', 'tela da esquerda', 'tela de cima', 'tela principal'). "
            "Se for uma aba que está junto com outras abas no Chrome, ela destaca SOMENTE aquela aba em uma janela própria e a envia maximizada para a tela escolhida!"
        )
    )
    async def mover_aba_ou_janela_para_tela(
        self,
        item_ou_aba: str = "atual",
        tela_destino: str = "tela 2",
    ) -> str:
        alvo_norm = (item_ou_aba or "atual").strip().lower()
        print(f"[AÇÃO] O Jarvis está movendo '{item_ou_aba}' para '{tela_destino}'")

        mon_x, mon_y, mon_w, mon_h, desc_monitor = await asyncio.to_thread(
            self._obter_retangulo_monitor_alvo, tela_destino
        )

        # 0. Se for o próprio Jarvis ("move sua janela para o monitor 2", etc.)
        eh_pedido_jarvis = any(
            k in alvo_norm for k in ("jarvis", "sua janela", "sua tela", "voce", "você", "seu app", "sua", "tela do jarvis", "sistema jarvis")
        )
        if eh_pedido_jarvis:
            res_win = await asyncio.to_thread(
                self._mover_janela_windows_para_monitor,
                "jarvis",
                mon_x,
                mon_y,
                mon_w,
                mon_h,
                desc_monitor,
                False,
            )
            return res_win or f"Janela do Jarvis movida para a {desc_monitor}."

        eh_site_ou_aba = (
            any(
                k in alvo_norm
                for k in (
                    "aba",
                    "guia",
                    "site",
                    "navegador",
                    "chrome",
                    "youtube",
                    "drive",
                    "gmail",
                    "whatsapp",
                    "google",
                    "fast",
                    "speedtest",
                    "http",
                    ".com",
                    ".br",
                    ".net",
                    ".org",
                )
            )
            or alvo_norm in {"atual", "ativa", "ativo", "essa", "esta", "isso"}
        )

        # 1. Se for aba/site do Chrome (ou comando genérico "essa aba"/"atual"), destaca a aba via extensão e posiciona no monitor alvo
        if eh_site_ou_aba:
            try:
                res_ext = await asyncio.to_thread(
                    jarvis_chrome.move_tab_to_monitor,
                    alvo_norm,
                    mon_x,
                    mon_y,
                    mon_w,
                    mon_h,
                )
                if res_ext and res_ext.get("ok"):
                    await asyncio.sleep(0.18)
                    titulo_real = str(res_ext.get("title") or "").strip()
                    alvo_win32 = titulo_real if titulo_real else "chrome"
                    await asyncio.to_thread(
                        self._mover_janela_windows_para_monitor,
                        alvo_win32,
                        mon_x,
                        mon_y,
                        mon_w,
                        mon_h,
                        desc_monitor,
                        True,
                    )
                    titulo_aba = titulo_real or item_ou_aba
                    return f"Aba '{titulo_aba}' destacada e enviada para a {desc_monitor} com sucesso."
            except Exception as erro:
                logger_memoria.warning("evento=mover_aba_ext status=erro motivo=%s", erro)

        # 2. Movimentação nativa de programas, pastas do Explorer ou janelas abertas via Win32
        res_win = await asyncio.to_thread(
            self._mover_janela_windows_para_monitor,
            alvo_norm,
            mon_x,
            mon_y,
            mon_w,
            mon_h,
            desc_monitor,
            eh_site_ou_aba,
        )
        if res_win:
            return res_win

        # 3. Se o programa/pasta ainda não estava aberto quando o usuário pediu 'abre X na tela Y', abre agora e move!
        programas_auto_abertura = {
            "bloco de notas": "notepad.exe",
            "notepad": "notepad.exe",
            "calculadora": "calc.exe",
            "calc": "calc.exe",
            "paint": "mspaint.exe",
            "mspaint": "mspaint.exe",
            "explorador": "explorer.exe",
            "explorador de arquivos": "explorer.exe",
        }
        if alvo_norm in programas_auto_abertura:
            await asyncio.to_thread(
                self._abrir_no_desktop_interativo,
                programas_auto_abertura[alvo_norm],
                "",
                [alvo_norm, "sem título", "notepad", "calculadora"],
            )
            res_win2 = await asyncio.to_thread(
                self._mover_janela_windows_para_monitor,
                alvo_norm,
                mon_x,
                mon_y,
                mon_w,
                mon_h,
                desc_monitor,
                False,
            )
            if res_win2:
                return res_win2

        return f"Aviso: Não encontrei nenhuma aba, pasta ou janela aberta correspondente a '{item_ou_aba}' para mover para a {desc_monitor}."
