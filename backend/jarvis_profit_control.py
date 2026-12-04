# -*- coding: utf-8 -*-
"""
Controlador Win32 / MDI do ProfitPRO (Nelogica) para o JARVIS.
Varre janelas principais e subjanelas filhas MDI (EnumChildWindows) do processo profitchart,
incluindo TLanguageEditorForm (Editor de Estratégias) e TKoTMDIForm (Gráficos).
"""

from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
import tempfile
from typing import Any


def _run_ps_sta(ps_script: str, timeout: int = 15) -> dict[str, Any]:
    if sys.platform != "win32":
        return {"ok": False, "error": "Controle do Profit disponível apenas no Windows."}

    encoded = base64.b64encode(ps_script.encode("utf-16-le")).decode("ascii")
    proc = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded],
        capture_output=True,
        text=True,
        timeout=timeout,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    out = (proc.stdout or "").strip()
    if not out:
        err = (proc.stderr or "").strip()
        return {"ok": False, "error": err or f"PowerShell retornou código {proc.returncode}"}

    last_line = out.splitlines()[-1].strip()
    try:
        return json.loads(last_line)
    except json.JSONDecodeError:
        return {"ok": False, "error": last_line}


_WIN32_CSHARP = r"""
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class JarvisProfitWin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder strText, int maxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public class WinItem {
    public IntPtr TopHwnd;
    public IntPtr TargetHwnd;
    public string Title;
    public string ClassName;
    public int Width;
    public int Height;
    public bool IsChild;
  }

  static string Txt(IntPtr h) {
    int l = GetWindowTextLength(h);
    if (l <= 0) return "";
    StringBuilder sb = new StringBuilder(l + 1);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }

  static string Cls(IntPtr h) {
    StringBuilder c = new StringBuilder(128);
    GetClassName(h, c, c.Capacity);
    return c.ToString();
  }

  public static List<WinItem> ListAll() {
    var list = new List<WinItem>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lp) {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      string pn = "";
      try { pn = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (!pn.Contains("profit")) return true;

      RECT tr;
      GetWindowRect(hWnd, out tr);
      list.Add(new WinItem {
        TopHwnd = hWnd, TargetHwnd = hWnd,
        Title = Txt(hWnd), ClassName = Cls(hWnd),
        Width = tr.Right - tr.Left, Height = tr.Bottom - tr.Top, IsChild = false
      });

      EnumChildWindows(hWnd, delegate(IntPtr ch, IntPtr lp2) {
        if (!IsWindowVisible(ch)) return true;
        RECT r;
        if (!GetWindowRect(ch, out r)) return true;
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 180 || h < 120) return true;
        string cc = Cls(ch);
        string ct = Txt(ch);
        string lcc = cc.ToLowerInvariant();
        if (lcc.Contains("editor") || lcc.Contains("kotmdiform") || lcc.Contains("financialreport") || !string.IsNullOrEmpty(ct)) {
          list.Add(new WinItem {
            TopHwnd = hWnd, TargetHwnd = ch,
            Title = ct, ClassName = cc,
            Width = w, Height = h, IsChild = true
          });
        }
        return true;
      }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    return list;
  }

  public static void FocusAndClick(IntPtr topHwnd, IntPtr targetHwnd, double xRatio, double yRatio) {
    if (IsIconic(topHwnd)) ShowWindow(topHwnd, 9);
    if (targetHwnd != topHwnd && IsIconic(targetHwnd)) ShowWindow(targetHwnd, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(topHwnd);
    System.Threading.Thread.Sleep(250);
    RECT r;
    if (GetWindowRect(targetHwnd, out r)) {
      int cx = r.Left + (int)((r.Right - r.Left) * xRatio);
      int cy = r.Top + (int)((r.Bottom - r.Top) * yRatio);
      SetCursorPos(cx, cy);
      System.Threading.Thread.Sleep(50);
      mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
      System.Threading.Thread.Sleep(35);
      mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    }
  }

  public static void SendCtrlKey(byte vk) {
    const byte VK_CONTROL = 0x11;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(45);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  public static void SendCtrlShiftKey(byte vk) {
    const byte VK_CONTROL = 0x11;
    const byte VK_SHIFT   = 0x10;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(55);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  public static void SendKey(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(35);
    keybd_event(vk, 0, 0x0002, UIntPtr.Zero);
  }
}
"""


def list_profit_windows() -> dict[str, Any]:
    ps = f"""
$ErrorActionPreference = 'Stop'
Add-Type @"
{_WIN32_CSHARP}
"@
$items = [JarvisProfitWin]::ListAll()
$out = @()
foreach ($it in $items) {{
  $out += [PSCustomObject]@{{
    title = if ($it.Title) {{ $it.Title }} else {{ "(sem titulo)" }}
    class = $it.ClassName
    size  = "$($it.Width)x$($it.Height)"
    child = $it.IsChild
  }}
}}
@{{ ok = $true; windows = $out }} | ConvertTo-Json -Compress -Depth 4
"""
    return _run_ps_sta(ps)


def send_ntsl_to_profit_editor(ntsl_code: str) -> tuple[bool, str]:
    code = (ntsl_code or "").replace("\r?\n", "\r\n")
    if "\r\n" not in code and "\n" in code:
        code = code.replace("\n", "\r\n")
    if not code.strip():
        return False, "Código NTSL vazio."

    fd, tmp_path = tempfile.mkstemp(prefix="jarvis_profit_", suffix=".txt")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(code)

        escaped = tmp_path.replace("'", "''")
        ps = f"""
$ErrorActionPreference = 'Stop'
$code = [System.IO.File]::ReadAllText('{escaped}', [System.Text.Encoding]::UTF8)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Clipboard]::SetText($code)

Add-Type @"
{_WIN32_CSHARP}
"@

$items = [JarvisProfitWin]::ListAll()
$best = $null
$bestScore = 99
foreach ($it in $items) {{
  $lt = ($it.Title + "").ToLowerInvariant()
  $lc = ($it.ClassName + "").ToLowerInvariant()
  $sc = 99
  if ($lc -eq "tlanguageeditorform" -or $lc.Contains("languageeditor")) {{ $sc = 0 }}
  elseif ($lt.Contains("editor de estrat") -or $lt.Contains("macro_dolar")) {{ $sc = 1 }}
  if ($sc -lt $bestScore) {{ $bestScore = $sc; $best = $it }}
}}

if ($null -eq $best) {{
  $mainProfit = $items | Where-Object {{ ($_.ClassName + "").ToLowerInvariant() -eq "tprofitchartform" }} | Select-Object -First 1
  if ($null -ne $mainProfit) {{
    [JarvisProfitWin]::ShowWindow($mainProfit.TopHwnd, 9) | Out-Null
    [JarvisProfitWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
    [JarvisProfitWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [JarvisProfitWin]::SetForegroundWindow($mainProfit.TopHwnd) | Out-Null
    Start-Sleep -Milliseconds 250
    [JarvisProfitWin]::SendCtrlShiftKey(0x45) # Ctrl+Shift+E
    for ($a = 0; $a -lt 12; $a++) {{
      Start-Sleep -Milliseconds 250
      $items2 = [JarvisProfitWin]::ListAll()
      foreach ($it in $items2) {{
        $lt = ($it.Title + "").ToLowerInvariant()
        $lc = ($it.ClassName + "").ToLowerInvariant()
        if ($lc -eq "tlanguageeditorform" -or $lc.Contains("languageeditor") -or $lt.Contains("editor de estrat") -or $lt.Contains("macro_dolar")) {{
          $best = $it
          break
        }}
      }}
      if ($null -ne $best) {{
        Start-Sleep -Milliseconds 400
        break
      }}
    }}
  }}
}}

if ($null -eq $best) {{
  @{{ ok = $false; error = "Editor de Estrategias (TLanguageEditorForm) nao encontrado mesmo apos Ctrl+Shift+E. Codigo copiado para Ctrl+V." }} | ConvertTo-Json -Compress
  exit 0
}}

$wasMax = [JarvisProfitWin]::IsZoomed($best.TopHwnd)
$origRect = New-Object JarvisProfitWin+RECT
[JarvisProfitWin]::GetWindowRect($best.TopHwnd, [ref]$origRect) | Out-Null
if ($best.TargetHwnd -ne $best.TopHwnd -and [JarvisProfitWin]::IsIconic($best.TargetHwnd)) {{
  [JarvisProfitWin]::ShowWindow($best.TargetHwnd, 9) | Out-Null
}}
[JarvisProfitWin]::FocusAndClick($best.TopHwnd, $best.TargetHwnd, 0.28, 0.45)
Start-Sleep -Milliseconds 180

# Trava de seguranca: verifica o codigo atual antes de sobrescrever
[System.Windows.Forms.Clipboard]::Clear()
Start-Sleep -Milliseconds 50
[JarvisProfitWin]::SendCtrlKey(0x41) # Ctrl+A
Start-Sleep -Milliseconds 120
[JarvisProfitWin]::SendCtrlKey(0x43) # Ctrl+C
Start-Sleep -Milliseconds 250
$existing = ""
try {{ $existing = [System.Windows.Forms.Clipboard]::GetText() }} catch {{}}
[System.Windows.Forms.Clipboard]::SetText($code)

$isSafeTarget = ([string]::IsNullOrWhiteSpace($existing)) -or ($existing.Length -lt 25) -or $existing.Contains("MACRO DOLAR CME") -or $existing.Contains("p1_AM(")
if (-not $isSafeTarget) {{
  @{{ ok = $false; error = "Aba aberta no Editor nao e Macro_Dolar_CME_Auto. Por seguranca nao sobrescrevi! Abra Macro_Dolar_CME_Auto no Editor." }} | ConvertTo-Json -Compress
  exit 0
}}

[JarvisProfitWin]::SendCtrlKey(0x41) # Ctrl+A
Start-Sleep -Milliseconds 120
[JarvisProfitWin]::SendCtrlKey(0x56) # Ctrl+V
Start-Sleep -Milliseconds 300
[JarvisProfitWin]::SendCtrlKey(0x24) # Ctrl+Home (tira selecao e vai para linha 1)
Start-Sleep -Milliseconds 120
[JarvisProfitWin]::SendCtrlKey(0x53) # Ctrl+S
Start-Sleep -Milliseconds 650
if ($best.TargetHwnd -ne $best.TopHwnd) {{
  [JarvisProfitWin]::PostMessage($best.TargetHwnd, 0x0112, [IntPtr]0xF020, [IntPtr]::Zero) | Out-Null
  Start-Sleep -Milliseconds 120
  [JarvisProfitWin]::ShowWindow($best.TargetHwnd, 6) | Out-Null
}}
$ow = $origRect.Right - $origRect.Left
$oh = $origRect.Bottom - $origRect.Top
if ($wasMax -or ($ow -gt 1200 -and $oh -gt 650)) {{
  [JarvisProfitWin]::ShowWindow($best.TopHwnd, 3) | Out-Null
}} else {{
  if ($ow -gt 800 -and $oh -gt 500) {{
    [JarvisProfitWin]::MoveWindow($best.TopHwnd, $origRect.Left, $origRect.Top, $ow, $oh, $true) | Out-Null
  }}
}}

@{{ ok = $true; message = "Atualizado e salvo em: $($best.Title) ($($best.ClassName))" }} | ConvertTo-Json -Compress
"""
        res = _run_ps_sta(ps, timeout=20)
        if res.get("ok"):
            return True, str(res.get("message") or "Atualizado no Editor do Profit!")
        return False, str(res.get("error") or "Falha ao enviar para o Editor do Profit.")
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


def focus_profit_window(query: str = "") -> tuple[bool, str]:
    q = (query or "").strip().lower().replace('"', "").replace("'", "")
    ps = f"""
$ErrorActionPreference = 'Stop'
Add-Type @"
{_WIN32_CSHARP}
"@
$q = "{q}"
$items = [JarvisProfitWin]::ListAll()
$best = $null
$bestScore = 99
foreach ($it in $items) {{
  $lt = ($it.Title + "").ToLowerInvariant()
  $lc = ($it.ClassName + "").ToLowerInvariant()
  $sc = 99
  if ($q -and ($lt.Contains($q) -or $lc.Contains($q))) {{ $sc = 0 }}
  elseif (-not $q -and $lc -eq "tprofitchartform") {{ $sc = 1 }}
  elseif ($q -eq "editor" -and $lc -eq "tlanguageeditorform") {{ $sc = 0 }}
  if ($sc -lt $bestScore) {{ $bestScore = $sc; $best = $it }}
}}
if ($null -eq $best) {{
  @{{ ok = $false; error = "Nenhuma janela do Profit correspondente a '$q' foi encontrada." }} | ConvertTo-Json -Compress
  exit 0
}}
[JarvisProfitWin]::FocusAndClick($best.TopHwnd, $best.TargetHwnd, 0.5, 0.5)
@{{ ok = $true; message = "Janela focada: $($best.Title) ($($best.ClassName))" }} | ConvertTo-Json -Compress
"""
    res = _run_ps_sta(ps)
    if res.get("ok"):
        return True, str(res.get("message"))
    return False, str(res.get("error"))


def change_profit_chart_symbol_or_timeframe(value: str, chart_query: str = "") -> tuple[bool, str]:
    val = (value or "").strip().upper()
    if not val:
        return False, "Informe o ticker (ex: WDOF27) ou tempo gráfico (ex: 5, 15, 60, 1D)."
    q = (chart_query or "").strip().lower().replace('"', "").replace("'", "")
    # Escapa caracteres especiais do SendKeys
    safe_keys = val.replace("+", "{+}").replace("^", "{^}").replace("%", "{%}").replace("~", "{~}")
    ps = f"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
{_WIN32_CSHARP}
"@
$q = "{q}"
$items = [JarvisProfitWin]::ListAll()
$best = $null
$bestScore = 99
foreach ($it in $items) {{
  $lt = ($it.Title + "").ToLowerInvariant()
  $lc = ($it.ClassName + "").ToLowerInvariant()
  if (-not ($lc.Contains("kotmdiform") -or $lc -eq "tprofitchartform")) {{ continue }}
  $sc = 99
  if ($q -and $lt.Contains($q)) {{ $sc = 0 }}
  elseif (-not $q -and $lc.Contains("kotmdiform")) {{ $sc = 1 }}
  elseif (-not $q -and $lc -eq "tprofitchartform") {{ $sc = 2 }}
  if ($sc -lt $bestScore) {{ $bestScore = $sc; $best = $it }}
}}
if ($null -eq $best) {{
  @{{ ok = $false; error = "Nenhum grafico do Profit encontrado." }} | ConvertTo-Json -Compress
  exit 0
}}
[JarvisProfitWin]::FocusAndClick($best.TopHwnd, $best.TargetHwnd, 0.5, 0.5)
Start-Sleep -Milliseconds 120
[System.Windows.Forms.SendKeys]::SendWait("{safe_keys}{{ENTER}}")
@{{ ok = $true; message = "Enviado '{val}' para o grafico: $($best.Title)" }} | ConvertTo-Json -Compress
"""
    res = _run_ps_sta(ps)
    if res.get("ok"):
        return True, str(res.get("message"))
    return False, str(res.get("error"))


def send_profit_shortcut(action: str, window_query: str = "") -> tuple[bool, str]:
    act = (action or "").strip().lower()
    q = (window_query or "").strip().lower().replace('"', "").replace("'", "")
    action_map = {
        "salvar": ("ctrl_s", "Salvar (Ctrl+S)"),
        "compilar": ("f7", "Compilar/Executar (F7)"),
        "executar": ("f7", "Compilar/Executar (F7)"),
        "zoom_mais": ("plus", "Aumentar Zoom (+)"),
        "zoom_menos": ("minus", "Diminuir Zoom (-)"),
        "ultimo_candle": ("end", "Ir para último candle (End)"),
        "maximizar": ("max", "Maximizar janela"),
        "restaurar": ("restore", "Restaurar janela"),
    }
    if act not in action_map:
        return False, f"Ação desconhecida: '{action}'. Use: {', '.join(action_map.keys())}."
    mode, desc = action_map[act]

    ps = f"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
{_WIN32_CSHARP}
"@
$q = "{q}"
$items = [JarvisProfitWin]::ListAll()
$best = $null
$bestScore = 99
foreach ($it in $items) {{
  $lt = ($it.Title + "").ToLowerInvariant()
  $lc = ($it.ClassName + "").ToLowerInvariant()
  $sc = 99
  if ($q -and ($lt.Contains($q) -or $lc.Contains($q))) {{ $sc = 0 }}
  elseif (-not $q -and $lc -eq "tlanguageeditorform") {{ $sc = 1 }}
  elseif (-not $q -and $lc -eq "tprofitchartform") {{ $sc = 2 }}
  if ($sc -lt $bestScore) {{ $bestScore = $sc; $best = $it }}
}}
if ($null -eq $best) {{
  @{{ ok = $false; error = "Janela do Profit nao encontrada." }} | ConvertTo-Json -Compress
  exit 0
}}
if ("{mode}" -eq "max") {{
  [JarvisProfitWin]::ShowWindow($best.TopHwnd, 3) | Out-Null
  @{{ ok = $true; message = "Janela maximizada: $($best.Title)" }} | ConvertTo-Json -Compress
  exit 0
}}
if ("{mode}" -eq "restore") {{
  [JarvisProfitWin]::ShowWindow($best.TopHwnd, 9) | Out-Null
  @{{ ok = $true; message = "Janela restaurada: $($best.Title)" }} | ConvertTo-Json -Compress
  exit 0
}}
[JarvisProfitWin]::FocusAndClick($best.TopHwnd, $best.TargetHwnd, 0.35, 0.45)
Start-Sleep -Milliseconds 120
switch ("{mode}") {{
  "ctrl_s" {{ [JarvisProfitWin]::SendCtrlKey(0x53) }}
  "f7"     {{ [JarvisProfitWin]::SendKey(0x76) }}
  "plus"   {{ [System.Windows.Forms.SendKeys]::SendWait("{{+}}") }}
  "minus"  {{ [System.Windows.Forms.SendKeys]::SendWait("-") }}
  "end"    {{ [JarvisProfitWin]::SendKey(0x23) }}
}}
@{{ ok = $true; message = "Executado '{desc}' em: $($best.Title)" }} | ConvertTo-Json -Compress
"""
    res = _run_ps_sta(ps)
    if res.get("ok"):
        return True, str(res.get("message"))
    return False, str(res.get("error"))
