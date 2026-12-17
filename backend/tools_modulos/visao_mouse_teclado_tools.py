"""Ferramentas de monitores, captura, visão Gemini, mouse, teclado e clipboard extraídas de agent.py."""

import asyncio
import ctypes
import json
import logging
import os
import re
import subprocess
import tempfile
import time
import uuid
from ctypes import wintypes
from datetime import datetime
from zoneinfo import ZoneInfo

from google.genai import types as genai_types
from livekit.agents import function_tool
from PIL import Image

import jarvis_power_tools as power_tools
from modelos_config import MODELOS_TEXTO_RAPIDO, MODELOS_VISAO

logger_memoria = logging.getLogger("jarvis.memoria")

CHAVE_API = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")


class VisaoMouseTecladoToolsMixin:
    """Mixin com as ferramentas de tela, visão, mouse, teclado e clipboard da classe Assistant."""

    def _capturar_imagem_clipboard_ou_tela(
        self,
        apenas_clipboard: bool = False,
        nome_prefixo: str = "Captura_Tela",
    ) -> str | None:
        pasta_temp = os.path.join(tempfile.gettempdir(), "jarvis-email-attachments")
        os.makedirs(pasta_temp, exist_ok=True)
        nome_limpo = re.sub(r"[^a-zA-Z0-9_-]+", "_", nome_prefixo).strip("_")[:40] or "Captura"
        caminho_destino = os.path.join(pasta_temp, f"{nome_limpo}_{uuid.uuid4().hex[:6]}.png")
        caminho_ps = caminho_destino.replace("'", "''")
        modo_clip = "$true" if apenas_clipboard else "$false"

        ps_script = f"""
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $destino = '{caminho_ps}'
        $apenasClip = {modo_clip}
        if ([System.Windows.Forms.Clipboard]::ContainsImage()) {{
            $img = [System.Windows.Forms.Clipboard]::GetImage()
            if ($img -ne $null) {{
                $img.Save($destino, [System.Drawing.Imaging.ImageFormat]::Png)
                $img.Dispose()
                Write-Output $destino
                exit 0
            }}
        }}
        if (-not $apenasClip) {{
            $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
            $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
            $graphics = [System.Drawing.Graphics]::FromImage($bmp)
            $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
            $bmp.Save($destino, [System.Drawing.Imaging.ImageFormat]::Png)
            $graphics.Dispose()
            $bmp.Dispose()
            Write-Output $destino
        }}
        """
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=5,
            )
            saida = (proc.stdout or "").strip()
            if saida and os.path.isfile(saida):
                return os.path.abspath(saida)
        except Exception as erro:
            logger_memoria.error("evento=captura_tela_anexo status=erro motivo=%s", erro)
        return None

    def _listar_monitores_windows(self) -> list[dict]:
        """Retorna lista ordenada dos monitores conectados no Windows (DISPLAY1 = Tela 1, etc.)."""
        user32 = ctypes.windll.user32

        class RECT(ctypes.Structure):
            _fields_ = [
                ("left", ctypes.c_long),
                ("top", ctypes.c_long),
                ("right", ctypes.c_long),
                ("bottom", ctypes.c_long),
            ]

        class MONITORINFOEXW(ctypes.Structure):
            _fields_ = [
                ("cbSize", wintypes.DWORD),
                ("rcMonitor", RECT),
                ("rcWork", RECT),
                ("dwFlags", wintypes.DWORD),
                ("szDevice", wintypes.WCHAR * 32),
            ]

        brutos: list[tuple[int, int, int, int, int, bool, str]] = []

        def _monitor_enum_proc(hMonitor, hdcMonitor, lprcMonitor, dwData):
            mi = MONITORINFOEXW()
            mi.cbSize = ctypes.sizeof(MONITORINFOEXW)
            if user32.GetMonitorInfoW(hMonitor, ctypes.byref(mi)):
                r = mi.rcMonitor
                m_num = 99
                dev = mi.szDevice or ""
                match_d = re.search(r"(\d+)$", dev)
                if match_d:
                    m_num = int(match_d.group(1))
                elif mi.dwFlags & 1:
                    m_num = 1
                brutos.append((m_num, int(r.left), int(r.top), int(r.right), int(r.bottom), bool(mi.dwFlags & 1), dev))
            elif lprcMonitor:
                r = lprcMonitor.contents
                brutos.append((99, int(r.left), int(r.top), int(r.right), int(r.bottom), False, ""))
            return True

        MONITORENUMPROC = ctypes.WINFUNCTYPE(
            ctypes.c_int,
            wintypes.HMONITOR,
            wintypes.HDC,
            ctypes.POINTER(RECT),
            wintypes.LPARAM,
        )
        try:
            user32.EnumDisplayMonitors(0, 0, MONITORENUMPROC(_monitor_enum_proc), 0)
        except Exception:
            pass

        ordenados = sorted(brutos, key=lambda m: (m[0], m[1], m[2]))
        monitores: list[dict] = []
        for idx, (_num, l, t, r, b, eh_principal, dev) in enumerate(ordenados, start=1):
            w = r - l
            h = b - t
            pos_partes = []
            if eh_principal or (l == 0 and t == 0):
                pos_partes.append("Principal")
            if t < -100:
                pos_partes.append("Acima")
            elif t > 100:
                pos_partes.append("Abaixo")
            if l >= 1000:
                pos_partes.append("Direita")
            elif l <= -1000:
                pos_partes.append("Esquerda")
            monitores.append({
                "numero": idx,
                "device": dev,
                "principal": eh_principal or (l == 0 and t == 0),
                "left": l,
                "top": t,
                "right": r,
                "bottom": b,
                "width": w,
                "height": h,
                "posicao": ", ".join(pos_partes) if pos_partes else f"Tela {idx}",
            })
        return monitores

    @function_tool(
        description="Lista quantas telas/monitores estão conectados ao computador, suas numerações (Tela 1, 2, 3...) e posições."
    )
    async def listar_telas_ou_monitores(self) -> str:
        monitores = await asyncio.to_thread(self._listar_monitores_windows)
        if not monitores:
            return "Detectei apenas 1 tela principal."
        partes = [
            f"Tela {m['numero']} ({m['posicao']}, {m['width']}x{m['height']})"
            for m in monitores
        ]
        return f"Você tem {len(monitores)} telas conectadas: " + "; ".join(partes) + "."

    def _obter_retangulo_monitor_alvo(self, alvo_tela: str = "atual") -> tuple[int, int, int, int, str]:
        """Retorna (x, y, largura, altura, descricao) do monitor desejado suportando múltiplos monitores."""
        user32 = ctypes.windll.user32

        class RECT(ctypes.Structure):
            _fields_ = [
                ("left", ctypes.c_long),
                ("top", ctypes.c_long),
                ("right", ctypes.c_long),
                ("bottom", ctypes.c_long),
            ]

        class POINT(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

        monitores_dict = self._listar_monitores_windows()
        monitores = [(m["left"], m["top"], m["right"], m["bottom"]) for m in monitores_dict]
        if not monitores:
            w_pad = user32.GetSystemMetrics(0) or 1920
            h_pad = user32.GetSystemMetrics(1) or 1080
            return (0, 0, w_pad, h_pad, "Tela Principal")

        alvo = (alvo_tela or "atual").strip().lower()

        # 1. Todas as telas juntas (Desktop Virtual Completo)
        if any(t in alvo for t in ("todas", "tudo", "todos os monitores", "todas as telas")):
            vx = user32.GetSystemMetrics(76)  # SM_XVIRTUALSCREEN
            vy = user32.GetSystemMetrics(77)  # SM_YVIRTUALSCREEN
            vw = user32.GetSystemMetrics(78)  # SM_CXVIRTUALSCREEN
            vh = user32.GetSystemMetrics(79)  # SM_CYVIRTUALSCREEN
            if vw > 0 and vh > 0:
                return (vx, vy, vw, vh, f"Todas as {len(monitores)} telas")

        # 2. Tela Principal / Primária (a que começa em 0,0)
        if any(t in alvo for t in ("principal", "primaria", "primária")):
            for idx, (l, t, r, b) in enumerate(monitores, start=1):
                if l == 0 and t == 0:
                    return (l, t, r - l, b - t, f"Tela Principal (Monitor {idx})")

        # 3. Por número do monitor ("tela 1", "monitor 2", "segunda tela", "terceira tela")
        mapa_num = {
            1: ("1", "tela 1", "monitor 1", "primeira", "primeiro"),
            2: ("2", "tela 2", "monitor 2", "segunda", "segundo", "secundaria", "secundária"),
            3: ("3", "tela 3", "monitor 3", "terceira", "terceiro"),
            4: ("4", "tela 4", "monitor 4", "quarta", "quarto"),
        }
        for num_idx, palavras in mapa_num.items():
            if alvo == str(num_idx) or any(p in alvo for p in palavras if len(p) > 1):
                idx_escolhido = min(num_idx, len(monitores)) - 1
                l, t, r, b = monitores[idx_escolhido]
                return (l, t, r - l, b - t, f"Tela {idx_escolhido + 1}")

        # 4. Por posição física ("esquerda", "direita", "meio", "cima", "baixo")
        if "esquerda" in alvo:
            l, t, r, b = min(monitores, key=lambda m: m[0])
            return (l, t, r - l, b - t, "Tela da Esquerda")
        if "direita" in alvo:
            l, t, r, b = max(monitores, key=lambda m: m[0])
            return (l, t, r - l, b - t, "Tela da Direita")
        if "meio" in alvo or "central" in alvo or "centro" in alvo:
            meio_idx = len(monitores) // 2
            l, t, r, b = monitores[meio_idx]
            return (l, t, r - l, b - t, "Tela Central")
        if "cima" in alvo or "superior" in alvo:
            l, t, r, b = min(monitores, key=lambda m: m[1])
            return (l, t, r - l, b - t, "Tela Superior")
        if "baixo" in alvo or "inferior" in alvo:
            l, t, r, b = max(monitores, key=lambda m: m[1])
            return (l, t, r - l, b - t, "Tela Inferior")

        # 5. Por nome de janela/programa/site aberto (ex: "youtube", "calculadora", "vscode", "downloads")
        if alvo not in {"atual", "ativa", "esta", "essa", "mouse", "cursor", "foco", "padrao", "padrão", ""}:
            alvo_janela_rect = None

            def _enum_win_cb(hwnd, _):
                nonlocal alvo_janela_rect
                if user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd):
                    length = user32.GetWindowTextLengthW(hwnd)
                    if length > 0:
                        buff = ctypes.create_unicode_buffer(length + 1)
                        user32.GetWindowTextW(hwnd, buff, length + 1)
                        titulo = buff.value.lower()
                        if alvo in titulo:
                            rc = RECT()
                            if user32.GetWindowRect(hwnd, ctypes.byref(rc)):
                                alvo_janela_rect = (rc.left, rc.top, rc.right, rc.bottom)
                                return False
                return True

            WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
            user32.EnumWindows(WNDENUMPROC(_enum_win_cb), 0)

            if alvo_janela_rect:
                cx = (alvo_janela_rect[0] + alvo_janela_rect[2]) // 2
                cy = (alvo_janela_rect[1] + alvo_janela_rect[3]) // 2
                for idx, (l, t, r, b) in enumerate(monitores, start=1):
                    if l <= cx < r and t <= cy < b:
                        return (l, t, r - l, b - t, f"Tela {idx} (onde está '{alvo_tela}')")

        # 6. Padrão Inteligente ("atual"): Captura o monitor onde está o cursor do MOUSE no momento!
        pt = POINT()
        if user32.GetCursorPos(ctypes.byref(pt)):
            for idx, (l, t, r, b) in enumerate(monitores, start=1):
                if l <= pt.x < r and t <= pt.y < b:
                    return (l, t, r - l, b - t, f"Tela {idx} (onde está o mouse)")

        l, t, r, b = monitores[0]
        return (l, t, r - l, b - t, "Tela 1")

    def _capturar_imagem_tela(self, alvo_tela: str = "atual") -> Image.Image | None:
        # 1. Tenta captura nativa GDI BitBlt com anexação ao Desktop interativo e suporte multi-monitor (~15ms)
        try:
            user32 = ctypes.windll.user32
            gdi32 = ctypes.windll.gdi32
            hdesk = user32.OpenDesktopW("Default", 0, False, 0x01FF)
            if hdesk:
                user32.SetThreadDesktop(hdesk)

            try:
                user32.SetProcessDPIAware()
            except Exception:
                pass

            x_src, y_src, w, h, _ = self._obter_retangulo_monitor_alvo(alvo_tela)
            if w > 0 and h > 0:
                hdc_screen = user32.GetDC(0)
                hdc_mem = gdi32.CreateCompatibleDC(hdc_screen)
                hbm = gdi32.CreateCompatibleBitmap(hdc_screen, w, h)
                old_bm = gdi32.SelectObject(hdc_mem, hbm)
                gdi32.BitBlt(hdc_mem, 0, 0, w, h, hdc_screen, x_src, y_src, 0x00CC0020)

                class BITMAPINFOHEADER(ctypes.Structure):
                    _fields_ = [
                        ("biSize", wintypes.DWORD),
                        ("biWidth", wintypes.LONG),
                        ("biHeight", wintypes.LONG),
                        ("biPlanes", wintypes.WORD),
                        ("biBitCount", wintypes.WORD),
                        ("biCompression", wintypes.DWORD),
                        ("biSizeImage", wintypes.DWORD),
                        ("biXPelsPerMeter", wintypes.LONG),
                        ("biYPelsPerMeter", wintypes.LONG),
                        ("biClrUsed", wintypes.DWORD),
                        ("biClrImportant", wintypes.DWORD),
                    ]

                bmi = BITMAPINFOHEADER()
                bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
                bmi.biWidth = w
                bmi.biHeight = -h
                bmi.biPlanes = 1
                bmi.biBitCount = 32
                bmi.biCompression = 0

                buf = ctypes.create_string_buffer(w * h * 4)
                gdi32.GetDIBits(hdc_mem, hbm, 0, h, buf, ctypes.byref(bmi), 0)

                gdi32.SelectObject(hdc_mem, old_bm)
                gdi32.DeleteObject(hbm)
                gdi32.DeleteDC(hdc_mem)
                user32.ReleaseDC(0, hdc_screen)

                img = Image.frombuffer("RGBA", (w, h), buf, "raw", "BGRA", 0, 1).convert("RGB")
                extrema = img.getextrema()
                if any(mx > 0 for _, mx in extrema):
                    return img
        except Exception as erro_gdi:
            logger_memoria.warning("evento=captura_tela_gdi_fallback motivo=%s", erro_gdi)

        # 2. Fallback via Windows Forms / Graphics CopyFromScreen
        caminho = self._capturar_imagem_clipboard_ou_tela(apenas_clipboard=False, nome_prefixo="Jarvis_Visao_Tela")
        if caminho and os.path.isfile(caminho):
            try:
                im = Image.open(caminho)
                im.load()
                return im.convert("RGB")
            except Exception:
                pass

        return None

    def _obter_posicao_atual_mouse(self) -> tuple[int, int]:
        user32 = ctypes.windll.user32
        class _POINT(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]
        pt = _POINT()
        if user32.GetCursorPos(ctypes.byref(pt)):
            return int(pt.x), int(pt.y)
        return 0, 0

    def _executar_clique_mouse(
        self,
        x: int,
        y: int,
        tipo_clique: str = "esquerdo",
        clique_duplo: bool = False,
    ) -> None:
        user32 = ctypes.windll.user32
        user32.SetCursorPos(int(x), int(y))
        time.sleep(0.04)
        tipo = (tipo_clique or "esquerdo").strip().lower()
        if "direito" in tipo:
            user32.mouse_event(0x0008, 0, 0, 0, 0)  # MOUSEEVENTF_RIGHTDOWN
            time.sleep(0.03)
            user32.mouse_event(0x0010, 0, 0, 0, 0)  # MOUSEEVENTF_RIGHTUP
            if clique_duplo:
                time.sleep(0.08)
                user32.mouse_event(0x0008, 0, 0, 0, 0)  # MOUSEEVENTF_RIGHTDOWN
                time.sleep(0.03)
                user32.mouse_event(0x0010, 0, 0, 0, 0)  # MOUSEEVENTF_RIGHTUP
        elif "meio" in tipo or "scroll" in tipo:
            user32.mouse_event(0x0020, 0, 0, 0, 0)  # MOUSEEVENTF_MIDDLEDOWN
            time.sleep(0.03)
            user32.mouse_event(0x0040, 0, 0, 0, 0)  # MOUSEEVENTF_MIDDLEUP
        else:
            user32.mouse_event(0x0002, 0, 0, 0, 0)  # MOUSEEVENTF_LEFTDOWN
            time.sleep(0.03)
            user32.mouse_event(0x0004, 0, 0, 0, 0)  # MOUSEEVENTF_LEFTUP
            if clique_duplo:
                time.sleep(0.08)
                user32.mouse_event(0x0002, 0, 0, 0, 0)  # MOUSEEVENTF_LEFTDOWN
                time.sleep(0.03)
                user32.mouse_event(0x0004, 0, 0, 0, 0)  # MOUSEEVENTF_LEFTUP

    def _executar_scroll_mouse(self, quantidade_linhas: int = 5, direcao: str = "baixo") -> None:
        user32 = ctypes.windll.user32
        passos = abs(int(quantidade_linhas or 5))
        delta = -120 if str(direcao).lower() in ("baixo", "down", "descer", "descendo") else 120
        for _ in range(passos):
            user32.mouse_event(0x0800, 0, 0, delta, 0)  # MOUSEEVENTF_WHEEL
            time.sleep(0.03)

    def _localizar_elemento_tela(self, alvo: str, qual_tela: str = "atual") -> dict:
        termo = (alvo or "").strip()
        if not termo:
            return {"encontrado": False, "motivo": "Nenhum alvo informado"}

        img = self._capturar_imagem_tela(qual_tela)
        if not img:
            return {"encontrado": False, "motivo": "Não foi possível capturar a imagem da tela"}

        x_src, y_src, w, h, desc_monitor = self._obter_retangulo_monitor_alvo(qual_tela)
        largura_orig, altura_orig = img.size

        prompt = (
            f"Você é um sistema de visão computacional de altíssima precisão para controle de mouse e automação de interface no Windows.\n"
            f"O usuário deseja interagir com o seguinte alvo na tela: '{termo}'.\n"
            f"Exemplos de alvos possíveis:\n"
            f"- Campo de pesquisa / barra de busca / input de texto (ex: 'Pesquise fotos e álbuns', 'barra de pesquisa', 'campo de texto');\n"
            f"- Botão de ação (ex: 'Concluir', 'Salvar', 'Enviar', 'Pesquisar', 'Adicionar', 'Cancelar');\n"
            f"- Foto, miniatura ou imagem (ex: 'foto da geladeira', 'painel do carro', 'terceira foto');\n"
            f"- Círculo ou caixa de seleção / checkbox para marcar ou desselecionar uma foto/item (ex: 'círculo de seleção', 'marcar foto');\n"
            f"- Link, aba do navegador, ícone ou menu.\n\n"
            f"Analise a imagem da tela e localize com máxima precisão a caixa delimitadora 2D (bounding box) "
            f"do elemento correspondente no formato [ymin, xmin, ymax, xmax] normalizado de 0 a 1000.\n"
            f"Se o usuário pedir para 'marcar' ou 'selecionar' um item (como uma foto numa galeria), localize preferencialmente o círculo ou caixa de seleção daquele item.\n"
            f"Se houver múltiplos elementos semelhantes, escolha o que melhor corresponde à descrição '{termo}'. Se for por ordem ('primeira', 'segunda', 'terceira'), "
            f"respeite a ordem de leitura (esquerda para direita, cima para baixo).\n"
            f"Retorne sua resposta ESTRITAMENTE em formato JSON:\n"
            f'{{"encontrado": true, "box_2d": [ymin, xmin, ymax, xmax], "descricao": "descrição concisa do elemento localizado"}}\n'
            f'Se o elemento não estiver visível nesta tela, retorne:\n'
            f'{{"encontrado": false, "motivo": "não localizado visualmente na tela atual"}}'
        )

        if not CHAVE_API:
            return {"encontrado": False, "motivo": "GOOGLE_API_KEY não configurada"}

        client = self._obter_genai_client()
        resp_json = None
        for m in MODELOS_TEXTO_RAPIDO[:2]:
            try:
                resp = client.models.generate_content(model=m, contents=[img, prompt])
                if resp and resp.text:
                    txt = resp.text.strip()
                    if "```" in txt:
                        m_json = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", txt, re.DOTALL)
                        if m_json:
                            txt = m_json.group(1)
                    resp_json = json.loads(txt)
                    if resp_json:
                        break
            except Exception:
                continue

        if not resp_json or not resp_json.get("encontrado"):
            motivo = resp_json.get("motivo", "não localizado visualmente") if resp_json else "tempo limite de visão"
            return {"encontrado": False, "motivo": motivo}

        box = resp_json.get("box_2d")
        if not box or len(box) != 4:
            return {"encontrado": False, "motivo": "coordenadas inválidas"}

        ymin, xmin, ymax, xmax = [float(v) for v in box]
        x_norm = (xmin + xmax) / 2.0
        y_norm = (ymin + ymax) / 2.0

        target_x = x_src + int((x_norm / 1000.0) * largura_orig)
        target_y = y_src + int((y_norm / 1000.0) * altura_orig)
        descricao = resp_json.get("descricao", termo)

        return {
            "encontrado": True,
            "target_x": target_x,
            "target_y": target_y,
            "descricao": descricao,
            "desc_monitor": desc_monitor,
            "box_2d": box,
        }

    @staticmethod
    def _executar_limpar_campo() -> None:
        user32 = ctypes.windll.user32
        KEYEVENTF_KEYUP = 0x0002
        VK_CONTROL = 0x11
        VK_A = 0x41
        VK_BACK = 0x08

        time.sleep(0.05)
        user32.keybd_event(VK_CONTROL, 0, 0, 0)
        user32.keybd_event(VK_A, 0, 0, 0)
        time.sleep(0.03)
        user32.keybd_event(VK_A, 0, KEYEVENTF_KEYUP, 0)
        user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
        time.sleep(0.05)
        user32.keybd_event(VK_BACK, 0, 0, 0)
        time.sleep(0.03)
        user32.keybd_event(VK_BACK, 0, KEYEVENTF_KEYUP, 0)

    def _executar_teclas_teclado(self, comando_tecla: str, repeticoes: int = 1) -> tuple[bool, str]:
        user32 = ctypes.windll.user32
        KEYEVENTF_KEYUP = 0x0002

        KEY_MAP = {
            'enter': 0x0D, 'return': 0x0D, 'intro': 0x0D,
            'esc': 0x1B, 'escape': 0x1B,
            'tab': 0x09,
            'backspace': 0x08, 'back': 0x08, 'apagar': 0x08,
            'delete': 0x2E, 'del': 0x2E,
            'space': 0x20, 'espaco': 0x20, 'espaço': 0x20,
            'up': 0x26, 'seta_cima': 0x26, 'cima': 0x26,
            'down': 0x28, 'seta_baixo': 0x28, 'baixo': 0x28,
            'left': 0x25, 'seta_esquerda': 0x25, 'esquerda': 0x25,
            'right': 0x27, 'seta_direita': 0x27, 'direita': 0x27,
            'home': 0x24, 'end': 0x23, 'fim': 0x23,
            'pageup': 0x21, 'pgup': 0x21,
            'pagedown': 0x22, 'pgdn': 0x22,
        }
        for i in range(1, 13):
            KEY_MAP[f"f{i}"] = 0x6F + i

        MODIFIERS = {
            'ctrl': 0x11, 'control': 0x11,
            'alt': 0x12,
            'shift': 0x10,
            'win': 0x5B, 'windows': 0x5B,
        }

        parts = [p.strip().lower() for p in (comando_tecla or "").replace('+', ' ').replace('-', ' ').split() if p.strip()]
        if not parts:
            return False, "Nenhuma tecla especificada."

        mods = []
        main_key = None
        for p in parts:
            if p in MODIFIERS:
                mods.append(MODIFIERS[p])
            elif p in KEY_MAP:
                main_key = KEY_MAP[p]
            elif len(p) == 1 and p.isalnum():
                main_key = ord(p.upper())

        if main_key is None and not mods:
            return False, f"Tecla ou atalho '{comando_tecla}' não reconhecido."

        reps = max(1, min(int(repeticoes or 1), 20))
        for _ in range(reps):
            for m in mods:
                user32.keybd_event(m, 0, 0, 0)
                time.sleep(0.02)
            if main_key is not None:
                user32.keybd_event(main_key, 0, 0, 0)
                time.sleep(0.03)
                user32.keybd_event(main_key, 0, KEYEVENTF_KEYUP, 0)
            for m in reversed(mods):
                time.sleep(0.02)
                user32.keybd_event(m, 0, KEYEVENTF_KEYUP, 0)
            if reps > 1:
                time.sleep(0.08)

        msg = f"Tecla/Atalho '{comando_tecla}' pressionado com sucesso"
        if reps > 1:
            msg += f" {reps} vezes."
        else:
            msg += "."
        return True, msg

    def _chamar_gemini_visao(self, imagem_pil: Image.Image, prompt: str) -> str:
        if not CHAVE_API:
            return "Aviso: Chave de API do Gemini não configurada no ambiente."
        client = self._obter_genai_client()

        img_otimizada = imagem_pil.copy()
        if img_otimizada.width > 1280 or img_otimizada.height > 720:
            img_otimizada.thumbnail((1280, 720), Image.Resampling.LANCZOS)

        import io
        buf = io.BytesIO()
        img_otimizada.convert("RGB").save(buf, format="JPEG", quality=85)
        part_img = genai_types.Part.from_bytes(data=buf.getvalue(), mime_type="image/jpeg")

        modelos = list(MODELOS_VISAO)
        ultimo_erro = None
        for m in modelos:
            try:
                resp = client.models.generate_content(
                    model=m,
                    contents=[prompt, part_img],
                )
                if resp and resp.text:
                    return resp.text.strip()
            except Exception as e:
                ultimo_erro = e
                continue
        return f"Aviso: Não foi possível analisar visualmente a tela no momento ({ultimo_erro})."

    @function_tool(
        description=(
            "Lê o conteúdo atual da área de transferência (Ctrl+C) ou copia um novo texto para ela. "
            "Use sempre que o usuário disser: 'o que está copiado?', 'leia o que copiei', "
            "'copie esse link', 'copie esse texto para a área de transferência', 'copie isso'."
        )
    )
    async def gerenciar_area_transferencia(self, acao: str = "ler", texto_para_copiar: str = "") -> str:
        def _exec_clipboard():
            import tkinter as tk
            acao_norm = (acao or "ler").lower().strip()
            r = None
            try:
                r = tk.Tk()
                r.withdraw()
                if acao_norm in {"capturar_selecao", "selecao", "ler_selecao", "selecionado"}:
                    texto_sel = power_tools.capturar_texto_selecionado_windows()
                    if not texto_sel:
                        return "Nenhum texto estava selecionado na tela atual."
                    return f"Texto selecionado capturado ({len(texto_sel)} caracteres):\n{texto_sel[:3500]}"
                if acao_norm in {"copiar", "salvar", "escrever", "set"}:
                    if not texto_para_copiar:
                        return "Aviso: informe o texto que você deseja copiar."
                    r.clipboard_clear()
                    r.clipboard_append(texto_para_copiar)
                    r.update()
                    previa = texto_para_copiar[:60] + ("..." if len(texto_para_copiar) > 60 else "")
                    return f"Texto copiado para a área de transferência com sucesso: '{previa}'."
                else:
                    try:
                        conteudo = r.clipboard_get()
                        if not conteudo or not conteudo.strip():
                            return "A área de transferência está vazia no momento."
                        tamanho = len(conteudo)
                        previa = conteudo[:300]
                        return f"Conteúdo da área de transferência ({tamanho} caracteres):\n{previa}"
                    except tk.TclError:
                        return "A área de transferência está vazia ou contém apenas dados não textuais."
            except Exception as e:
                return f"Aviso: Não foi possível acessar a área de transferência: {e}"
            finally:
                if r:
                    try:
                        r.destroy()
                    except Exception:
                        pass

        return await asyncio.to_thread(_exec_clipboard)

    def _resolver_pasta_destino_print(self, pasta_destino: str) -> str:
        pasta_usuario = os.path.expanduser("~")
        bruto = (pasta_destino or "Downloads").strip().strip("\"'")

        if os.path.isdir(bruto):
            return os.path.abspath(bruto)

        limpo = (
            bruto.lower()
            .replace("na pasta", "")
            .replace("dentro da pasta", "")
            .replace("para a pasta", "")
            .replace("pasta", "")
            .strip(" /\\:,-")
        )
        if not limpo:
            limpo = "downloads"

        # Verifica pastas padrão do sistema
        desktop_dir = (
            os.path.join(pasta_usuario, "Desktop")
            if os.path.isdir(os.path.join(pasta_usuario, "Desktop"))
            else os.path.join(pasta_usuario, "Área de Trabalho")
        )
        downloads_dir = os.path.join(pasta_usuario, "Downloads")
        docs_dir = (
            os.path.join(pasta_usuario, "Documents")
            if os.path.isdir(os.path.join(pasta_usuario, "Documents"))
            else os.path.join(pasta_usuario, "Documentos")
        )
        pics_dir = (
            os.path.join(pasta_usuario, "Pictures")
            if os.path.isdir(os.path.join(pasta_usuario, "Pictures"))
            else os.path.join(pasta_usuario, "Imagens")
        )

        if limpo in {"downloads", "download", "transferencias", "transferências"}:
            return downloads_dir
        if limpo in {"desktop", "area de trabalho", "área de trabalho", "trabalho"}:
            return desktop_dir
        if limpo in {"documentos", "documents", "meus documentos"}:
            return docs_dir
        if limpo in {"imagens", "pictures", "fotos", "minhas imagens"}:
            return pics_dir
        if limpo in {"jarvis", "projeto jarvis"}:
            return os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

        # Se o usuário pediu ex: "prints na área de trabalho" ou "teste em downloads"
        for marcador_desk in ("na área de trabalho", "na area de trabalho", "no desktop", "em desktop"):
            if marcador_desk in limpo:
                sub = limpo.replace(marcador_desk, "").strip(" /\\:,-")
                if sub:
                    caminho_sub = os.path.join(desktop_dir, sub)
                    os.makedirs(caminho_sub, exist_ok=True)
                    return caminho_sub
                return desktop_dir

        for marcador_dl in ("em downloads", "no downloads", "nos downloads", "na downloads"):
            if marcador_dl in limpo:
                sub = limpo.replace(marcador_dl, "").strip(" /\\:,-")
                if sub:
                    caminho_sub = os.path.join(downloads_dir, sub)
                    os.makedirs(caminho_sub, exist_ok=True)
                    return caminho_sub
                return downloads_dir

        # Busca pasta existente pelo nome exato (preservando capitalização real)
        nome_original = (
            re.sub(r"(?i)^(na\s+pasta|dentro\s+da\s+pasta|para\s+a\s+pasta|pasta)\s+", "", bruto)
            .strip(" /\\:,-")
        )
        encontrada = self.buscar_pasta(nome_original or limpo)
        if encontrada and os.path.isdir(encontrada):
            return os.path.abspath(encontrada)

        # Busca aproximada (contendo o termo) nas pastas principais
        for base in (desktop_dir, downloads_dir, docs_dir, pics_dir, pasta_usuario):
            if not os.path.isdir(base):
                continue
            try:
                for item in os.listdir(base):
                    caminho_item = os.path.join(base, item)
                    if os.path.isdir(caminho_item) and limpo in item.lower():
                        return os.path.abspath(caminho_item)
            except OSError:
                continue

        # Se a pasta ainda não existir, cria automaticamente na Área de Trabalho (ou no caminho relativo informado)
        nome_seguro = re.sub(r'[<>:"/\\|?*]', "_", nome_original or limpo).strip() or "Prints_Jarvis"
        novo_caminho = os.path.join(desktop_dir, nome_seguro)
        os.makedirs(novo_caminho, exist_ok=True)
        return os.path.abspath(novo_caminho)

    @function_tool(
        description=(
            "Tira um print (captura de tela / screenshot) em alta resolução e salva na pasta específica solicitada pelo usuário, com suporte a múltiplos monitores. "
            "Use SEMPRE que o usuário pedir para tirar um print, capturar a tela ou salvar uma foto da tela em alguma pasta. "
            "Parâmetros: "
            "`pasta_destino` (nome ou caminho da pasta onde salvar; padrão: 'Downloads'), "
            "`qual_tela` (qual monitor ou tela capturar: 'atual' para a tela onde está o mouse, 'tela 1', 'tela 2', 'tela 3', 'principal', 'esquerda', 'direita', 'todas', ou o nome do aplicativo/site como 'youtube', 'calculadora', 'vscode'; padrão: 'atual'), "
            "e `nome_arquivo` (opcional, nome personalizado para o arquivo PNG)."
        )
    )
    async def tirar_print_e_salvar(
        self,
        pasta_destino: str = "Downloads",
        qual_tela: str = "atual",
        nome_arquivo: str = "",
    ) -> str:
        print(f"[AÇÃO] O Jarvis está tirando print ({qual_tela}) para salvar em: '{pasta_destino}'")
        try:
            def _executar_print() -> tuple[str, str]:
                _, _, _, _, desc_monitor = self._obter_retangulo_monitor_alvo(qual_tela)
                img = self._capturar_imagem_tela(qual_tela)
                if img is None:
                    raise RuntimeError("Não foi possível capturar a imagem da tela no momento.")

                pasta_final = self._resolver_pasta_destino_print(pasta_destino)
                os.makedirs(pasta_final, exist_ok=True)

                agora = datetime.now(ZoneInfo("America/Sao_Paulo"))
                timestamp = agora.strftime("%Y-%m-%d_%H-%M-%S")

                nome_limpo = (nome_arquivo or "").strip().strip("\"'")
                if nome_limpo and nome_limpo.lower() not in {"print", "captura", "tela", "screenshot", "padrao", "padrão"}:
                    nome_limpo = re.sub(r'[<>:"/\\|?*]', "_", nome_limpo).strip()
                    if not nome_limpo.lower().endswith((".png", ".jpg", ".jpeg")):
                        nome_limpo = f"{nome_limpo}.png"
                    caminho_arquivo = os.path.join(pasta_final, nome_limpo)
                    if os.path.exists(caminho_arquivo):
                        base_n, ext_n = os.path.splitext(nome_limpo)
                        caminho_arquivo = os.path.join(pasta_final, f"{base_n}_{timestamp}{ext_n}")
                else:
                    caminho_arquivo = os.path.join(pasta_final, f"Print_Jarvis_{timestamp}.png")

                if caminho_arquivo.lower().endswith((".jpg", ".jpeg")):
                    img.convert("RGB").save(caminho_arquivo, format="JPEG", quality=95)
                else:
                    img.save(caminho_arquivo, format="PNG")

                return os.path.abspath(caminho_arquivo), desc_monitor

            caminho_salvo, desc_tela = await asyncio.to_thread(_executar_print)
            return f"Print ({desc_tela}) capturado e salvo com SUCESSO em: {caminho_salvo}"
        except Exception as erro:
            logger_memoria.error("evento=tirar_print_e_salvar status=erro motivo=%s", erro)
            return f"Aviso: Não foi possível tirar ou salvar o print da tela: {erro}"

    @function_tool(
        description=(
            "Tira uma foto da tela do PC e analisa em detalhe o que está aparecendo na tela do computador do usuário "
            "(usando visão multimodal avançada do Gemini). "
            "Use sempre que o usuário perguntar 'o que você está vendo?', 'lê essa tela para mim', "
            "'está vendo essa parte?', 'qual o erro?', 'resume o que está aberto aqui', "
            "NÃO use para a câmera, nem quando o usuário estiver compartilhando a tela ao vivo (nesses casos você já vê as imagens), "
            "exceto se precisar ler texto miúdo da tela. Use também durante uma aula quando você quiser checar a tela para comentar elementos visuais ou diagramas específicos."
        )
    )
    async def analisar_tela_ou_janela_ativa(self, pergunta_ou_foco: str = ""):
        img = await asyncio.to_thread(self._capturar_imagem_tela)
        if not img:
            return "Aviso: Não foi possível capturar a imagem da tela no momento."

        aba = await asyncio.to_thread(self._obter_aba_ativa_navegador)
        contexto_janela = ""
        if aba.get("title") or aba.get("url"):
            contexto_janela = f"\nJanela/Aba ativa detectada: {aba.get('title', '')} ({aba.get('url', '')})"

        foco = (pergunta_ou_foco or "").strip()
        if foco:
            prompt = (
                f"Você é o assistente inteligente Jarvis com visão da tela do computador do usuário.{contexto_janela}\n\n"
                f"Responda à solicitação do usuário com precisão, clareza e objetividade com base exclusivamente no que está visível na tela: '{foco}'. "
                f"Destaque dados numéricos, mensagens, títulos ou botões relevantes."
            )
        else:
            prompt = (
                f"Você é o assistente inteligente Jarvis com visão da tela do computador do usuário.{contexto_janela}\n\n"
                "Descreva de forma concisa, objetiva e inteligente o que está aberto e visível nesta tela "
                "(quais programas, janelas, sites, documentos ou conteúdos principais estão em exibição e seu resumo)."
            )

        return await asyncio.to_thread(self._chamar_gemini_visao, img, prompt)

    @function_tool(
        description=(
            "Localiza visualmente e clica com precisão do mouse em QUALQUER botão, foto, miniatura, "
            "caixa ou círculo de seleção (checkbox), link, ícone ou elemento visual na tela do computador. "
            "Exemplos: 'clica na foto da geladeira', 'marca a caixinha da terceira foto', 'clica no botão Concluir', "
            "'clica no botão de fechar', 'clica na aba do WhatsApp', 'clica duas vezes no arquivo X'. "
            "`alvo`: o nome ou descrição do elemento a ser clicado na tela (ex: 'botão Concluir', 'círculo de seleção da foto da geladeira', 'foto do motor'). "
            "`tipo_clique`: 'esquerdo', 'direito' ou 'duplo'. "
            "`clique_duplo`: True para dar dois cliques rápidos com o botão esquerdo."
        )
    )
    async def clicar_em_elemento_ou_imagem(
        self,
        alvo: str,
        tipo_clique: str = "esquerdo",
        clique_duplo: bool = False,
        qual_tela: str = "atual",
    ) -> str:
        termo = (alvo or "").strip()
        if not termo:
            return "Aviso: informe o que você deseja clicar na tela (ex.: 'botão Concluir', 'foto da geladeira', 'círculo de seleção da foto')."

        loc = None
        if self._power_config.get("uia_fast_click", True) and qual_tela == "atual":
            loc = await asyncio.to_thread(power_tools.localizar_elemento_uia_windows, termo, False)
        if not loc or not loc.get("encontrado"):
            loc = await asyncio.to_thread(self._localizar_elemento_tela, termo, qual_tela)
        if not loc.get("encontrado"):
            motivo = loc.get("motivo", "não localizado visualmente")
            return f"Não consegui localizar '{termo}' na tela atual ({motivo}). Você pode pedir para rolar a página ou especificar com outros detalhes."

        target_x = loc["target_x"]
        target_y = loc["target_y"]
        desc = loc.get("descricao", termo)
        desc_monitor = loc.get("desc_monitor", "tela")

        print(f"[CLIQUE VISUAL] Clicando em '{desc}' nas coordenadas ({target_x}, {target_y}) na {desc_monitor}")
        await asyncio.to_thread(self._executar_clique_mouse, target_x, target_y, tipo_clique, clique_duplo)

        if loc.get("via") == "uia":
            return f"Cliquei instantaneamente em '{desc}' ({desc_monitor})."

        # Aguarda 0.8s para a ação refletir na tela
        await asyncio.sleep(0.8)

        # Inspeciona a tela após o clique para reportar ao usuário o que abriu ou mudou
        nova_visao = ""
        try:
            img_pos = await asyncio.to_thread(self._capturar_imagem_tela, qual_tela)
            if img_pos:
                prompt_pos = (
                    f"O usuário clicou em '{desc}'. "
                    "Descreva em 1 ou 2 frases curtas o que aconteceu ou o que se abriu na tela agora."
                )
                nova_visao = await asyncio.to_thread(self._chamar_gemini_visao, img_pos, prompt_pos)
        except Exception:
            pass

        msg_ret = f"Cliquei com sucesso em '{desc}' na tela ({desc_monitor}, posição x={target_x}, y={target_y})."
        if nova_visao and not nova_visao.startswith("Aviso:"):
            msg_ret += f" O que apareceu na tela: {nova_visao}"
        return msg_ret

    @function_tool(
        description=(
            "Executa IMEDIATAMENTE um clique na posição EXATA onde o cursor do mouse do usuário já está parado na tela. "
            "NÃO precisa procurar nada visualmente nem tirar print: é instantâneo e ultra rápido. "
            "Use sempre que o usuário disser comandos diretos de mouse: "
            "- 'clica', 'clicar', 'dá um clique' -> tipo_clique='esquerdo', clique_duplo=False; "
            "- 'clique duplo', 'dois cliques', 'duplo clique', 'clica duas vezes' -> tipo_clique='esquerdo', clique_duplo=True; "
            "- 'clica com botão direito', 'clique com botão direito', 'botão direito' -> tipo_clique='direito', clique_duplo=False; "
            "- 'clique duplo com botão direito', 'dois cliques com botão direito' -> tipo_clique='direito', clique_duplo=True. "
            "`tipo_clique`: 'esquerdo' ou 'direito'. "
            "`clique_duplo`: True para dois cliques rápidos, False para clique simples."
        )
    )
    async def clicar_na_posicao_atual_do_mouse(
        self,
        tipo_clique: str = "esquerdo",
        clique_duplo: bool = False,
    ) -> str:
        x, y = await asyncio.to_thread(self._obter_posicao_atual_mouse)
        tipo_normalizado = "direito" if "direito" in str(tipo_clique).lower() else "esquerdo"
        duplo = bool(clique_duplo)

        print(f"[CLIQUE MOUSE ATUAL] Clicando na posição ({x}, {y}) | Botão: {tipo_normalizado} | Duplo: {duplo}")
        await asyncio.to_thread(self._executar_clique_mouse, x, y, tipo_normalizado, duplo)

        nome_botao = "botão direito" if tipo_normalizado == "direito" else "botão esquerdo"
        acao = "Clique duplo com o" if duplo else "Clique com o"
        return f"{acao} {nome_botao} executado onde o mouse estava apontado ({x}, {y})."

    @function_tool(
        description=(
            "Localiza visualmente um campo de busca/pesquisa ou caixa de texto na tela, clica nele com precisão, "
            "limpa o texto anterior (se houver), digita o termo desejado e opcionalmente pressiona Enter para submeter. "
            "Use sempre que o usuário pedir: 'pesquise por X no campo de busca', 'procure fotos de geladeira', "
            "'digite X na barra de pesquisa e dê enter', 'busque tal termo no Google Fotos/YouTube/site', 'clique e escreva X'. "
            "`alvo_campo`: descrição do campo onde deve clicar para digitar (ex: 'campo de pesquisa Pesquise fotos e álbuns', 'barra de busca', 'campo de texto'). "
            "`texto_para_digitar`: o texto que deve ser digitado/pesquisado. "
            "`pressionar_enter`: True para apertar Enter após digitar e submeter a busca (padrão True). "
            "`limpar_campo_antes`: True para selecionar tudo (Ctrl+A) e apagar antes de digitar (padrão True)."
        )
    )
    async def procurar_e_escrever_na_tela(
        self,
        alvo_campo: str = "campo de pesquisa",
        texto_para_digitar: str = "",
        pressionar_enter: bool = True,
        limpar_campo_antes: bool = True,
        qual_tela: str = "atual",
    ) -> str:
        termo_campo = (alvo_campo or "campo de pesquisa").strip()
        loc = None
        if self._power_config.get("uia_fast_click", True) and qual_tela == "atual":
            loc = await asyncio.to_thread(power_tools.localizar_elemento_uia_windows, termo_campo, True)
        if not loc or not loc.get("encontrado"):
            loc = await asyncio.to_thread(self._localizar_elemento_tela, termo_campo, qual_tela)
        if not loc.get("encontrado") and termo_campo != "campo de pesquisa":
            loc = await asyncio.to_thread(self._localizar_elemento_tela, "campo de pesquisa ou barra de busca", qual_tela)

        if not loc.get("encontrado"):
            motivo = loc.get("motivo", "não localizado visualmente")
            return f"Não consegui localizar o campo de busca '{termo_campo}' na tela ({motivo})."

        target_x = loc["target_x"]
        target_y = loc["target_y"]
        desc = loc.get("descricao", termo_campo)

        # 1. Clica no campo
        await asyncio.to_thread(self._executar_clique_mouse, target_x, target_y, "esquerdo", False)
        await asyncio.sleep(0.3)

        # 2. Limpa o campo se solicitado
        if limpar_campo_antes:
            await asyncio.to_thread(self._executar_limpar_campo)
            await asyncio.sleep(0.08)

        # 3. Digita / cola o texto e dá Enter
        if texto_para_digitar:
            await asyncio.to_thread(self._copiar_para_clipboard, texto_para_digitar)
            await asyncio.to_thread(self._executar_colar_no_cursor, pressionar_enter)
        elif pressionar_enter:
            await asyncio.to_thread(self._executar_teclas_teclado, "enter", 1)

        # 4. Aguarda a página reagir e lê o que apareceu
        await asyncio.sleep(1.0)
        nova_visao = ""
        try:
            img_pos = await asyncio.to_thread(self._capturar_imagem_tela, qual_tela)
            if img_pos:
                prompt_pos = (
                    f"O usuário pesquisou por '{texto_para_digitar}' no campo '{desc}'. "
                    "Descreva em 1 ou 2 frases curtas e objetivas o que apareceu ou mudou na tela agora."
                )
                nova_visao = await asyncio.to_thread(self._chamar_gemini_visao, img_pos, prompt_pos)
        except Exception:
            pass

        msg_ret = f"Pesquisei por '{texto_para_digitar}' no campo '{desc}'"
        if pressionar_enter:
            msg_ret += " e apertei Enter."
        else:
            msg_ret += "."
        if nova_visao and not nova_visao.startswith("Aviso:"):
            msg_ret += f" O que apareceu na tela: {nova_visao}"
        return msg_ret

    @function_tool(
        description=(
            "Pressiona uma ou mais teclas ou atalhos de teclado no computador. "
            "Suporta teclas: 'enter', 'esc', 'tab', 'backspace', 'delete', 'espaco', 'seta_baixo', 'seta_cima', "
            "'seta_esquerda', 'seta_direita', 'page_down', 'page_up', 'home', 'end', 'f5'. "
            "Suporta atalhos: 'ctrl+a', 'ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+f', 'ctrl+w', 'ctrl+t', 'ctrl+z', 'alt+f4', 'alt+tab'. "
            "Exemplos de pedidos: 'dê enter', 'aperte enter', 'aperte esc', 'dê tab', 'aperte ctrl+a', 'selecione tudo com ctrl+a'."
        )
    )
    async def pressionar_teclas_teclado(
        self,
        teclas: str,
        repeticoes: int = 1,
    ) -> str:
        sucesso, msg = await asyncio.to_thread(self._executar_teclas_teclado, teclas, repeticoes)
        return msg

    @function_tool(
        description=(
            "Rola (faz scroll) na página da web, aplicativo ou tela ativa para cima ou para baixo com a rodinha do mouse. "
            "Use quando o usuário pedir 'rola para baixo', 'desce a página', 'sobe', 'mostra mais fotos', "
            "ou quando quiser visualizar mais conteúdos que estão abaixo na tela."
        )
    )
    async def rolar_pagina_ou_tela(
        self,
        direcao: str = "baixo",
        quantidade_linhas: int = 5,
    ) -> str:
        await asyncio.to_thread(self._executar_scroll_mouse, quantidade_linhas, direcao)
        dir_txt = "baixo" if str(direcao).lower() in ("baixo", "down", "descer", "descendo") else "cima"
        return f"Rolei a página para {dir_txt} com sucesso."

    @staticmethod
    def _copiar_para_clipboard(texto: str) -> bool:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        kernel32.GlobalAlloc.restype = ctypes.c_void_p
        kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
        kernel32.GlobalLock.restype = ctypes.c_void_p
        kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
        kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
        user32.OpenClipboard.argtypes = [ctypes.c_void_p]
        user32.SetClipboardData.restype = ctypes.c_void_p
        user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]

        CF_UNICODETEXT = 13
        GMEM_MOVEABLE = 0x0002

        dados = str(texto).encode("utf-16le") + b"\x00\x00"
        h_mem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(dados))
        if not h_mem:
            return False

        ptr = kernel32.GlobalLock(h_mem)
        if not ptr:
            kernel32.GlobalFree(h_mem)
            return False

        ctypes.memmove(ptr, dados, len(dados))
        kernel32.GlobalUnlock(h_mem)

        aberto = False
        for _ in range(6):
            if user32.OpenClipboard(None):
                aberto = True
                break
            time.sleep(0.02)

        if not aberto:
            kernel32.GlobalFree(h_mem)
            return False

        try:
            user32.EmptyClipboard()
            user32.SetClipboardData(CF_UNICODETEXT, h_mem)
        finally:
            user32.CloseClipboard()
        return True

    @staticmethod
    def _executar_colar_no_cursor(pressionar_enter: bool = False) -> None:
        user32 = ctypes.windll.user32
        VK_CONTROL = 0x11
        VK_V = 0x56
        VK_RETURN = 0x0D
        KEYEVENTF_KEYUP = 0x0002

        time.sleep(0.06)
        user32.keybd_event(VK_CONTROL, 0, 0, 0)
        user32.keybd_event(VK_V, 0, 0, 0)
        time.sleep(0.03)
        user32.keybd_event(VK_V, 0, KEYEVENTF_KEYUP, 0)
        user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)

        if pressionar_enter:
            time.sleep(0.08)
            user32.keybd_event(VK_RETURN, 0, 0, 0)
            time.sleep(0.03)
            user32.keybd_event(VK_RETURN, 0, KEYEVENTF_KEYUP, 0)

    @function_tool(
        description=(
            "Digita, redige ou cola um texto diretamente onde o cursor do usuário estiver ativo/piscando na tela "
            "(Bloco de Notas, Word, e-mail, terminal, navegador, Notion, Slack, Teams, Discord, etc.). "
            "IMPORTANTE: NUNCA use para enviar WhatsApp nem peça para abrir conversa no WhatsApp — para WhatsApp use SEMPRE enviar_whatsapp. "
            "Use sempre que o usuário pedir: 'digita aqui', 'escreva aqui', 'redija uma mensagem aqui', "
            "'escreve para mim no cursor', 'preenche com tal texto', 'cola esse texto onde estou digitando', "
            "'responda a essa mensagem no chat', 'escreva uma resposta educada dizendo que...'. "
            "Você mesmo pode redigir a mensagem completa, profissional, natural e adequada com base no que o usuário instruiu "
            "e passar o texto pronto no parâmetro `texto`. "
            "`texto`: o conteúdo completo que deve ser escrito no cursor ativo. "
            "`pressionar_enter`: coloque True se o usuário pediu para enviar ou apertar Enter logo em seguida (ex.: em apps de chat). "
            "`apenas_copiar`: coloque True se o usuário pediu apenas para copiar o texto para a área de transferência sem colar."
        )
    )
    async def digitar_ou_redigir_no_cursor(
        self,
        texto: str,
        pressionar_enter: bool = False,
        apenas_copiar: bool = False,
    ) -> str:
        if not texto:
            return "Erro: nenhum texto fornecido para digitar ou colar."

        copiado = await asyncio.to_thread(self._copiar_para_clipboard, texto)
        if not copiado:
            return "Não foi possível acessar a área de transferência do Windows para colar o texto."

        if apenas_copiar:
            return "Texto copiado com sucesso para a área de transferência."

        # Cola so na janela em foco: se for o proprio JARVIS, o texto cairia nele e
        # nao no app do usuario. Avisa em vez de dizer "sucesso" sem ter colado.
        titulo_foco = await asyncio.to_thread(self._titulo_janela_em_foco)
        if "assistente de voz" in titulo_foco.lower():
            return (
                "NÃO colei: a janela em foco é o próprio JARVIS, então o texto não iria para o app do usuário. "
                "O texto ficou copiado na área de transferência. Peça para o usuário clicar no campo onde quer "
                "escrever (ou use a ferramenta do navegador do JARVIS se o campo estiver no Chrome do JARVIS) "
                "e diga a ele que não foi inserido."
            )

        await asyncio.to_thread(self._executar_colar_no_cursor, pressionar_enter)
        preview = texto.strip().replace("\n", " ")
        if len(preview) > 50:
            preview = preview[:47] + "..."
        onde = f" na janela '{titulo_foco[:60]}'" if titulo_foco else ""
        if pressionar_enter:
            return f"Colei{onde} e enviei com Enter: '{preview}'. (Não é possível confirmar que o campo aceitou o texto.)"
        return f"Colei{onde}: '{preview}'. (Não é possível confirmar que o campo aceitou o texto.)"

    @staticmethod
    def _titulo_janela_em_foco() -> str:
        try:
            user32 = ctypes.windll.user32
            hwnd = user32.GetForegroundWindow()
            if not hwnd:
                return ""
            tamanho = user32.GetWindowTextLengthW(hwnd)
            buf = ctypes.create_unicode_buffer(tamanho + 1)
            user32.GetWindowTextW(hwnd, buf, tamanho + 1)
            return buf.value or ""
        except Exception:
            return ""

    @staticmethod
    def _enviar_atalho_teclado(*vks: int, repeticoes: int = 1) -> None:
        user32 = ctypes.windll.user32
        for _ in range(max(1, int(repeticoes))):
            for vk in vks:
                user32.keybd_event(vk, 0, 0, 0)
            for vk in reversed(vks):
                user32.keybd_event(vk, 0, 2, 0)
            time.sleep(0.05)
