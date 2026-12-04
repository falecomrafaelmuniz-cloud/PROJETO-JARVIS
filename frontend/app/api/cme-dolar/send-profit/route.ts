import { NextResponse } from 'next/server';
import { spawn } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function buildPsScript(tmpFilePath: string): string {
  const escapedPath = tmpFilePath.replace(/'/g, "''");
  return `
$ErrorActionPreference = 'Stop'
$tmpPath = '${escapedPath}'
$code = [System.IO.File]::ReadAllText($tmpPath, [System.Text.Encoding]::UTF8)
if ([string]::IsNullOrWhiteSpace($code)) {
  Write-Output '{"ok":false,"error":"Codigo NTSL vazio."}'
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms
$clipOk = $false
for ($i = 0; $i -lt 3; $i++) {
  try {
    [System.Windows.Forms.Clipboard]::SetText($code)
    $clipOk = $true
    break
  } catch {
    Start-Sleep -Milliseconds 60
  }
}
if (-not $clipOk) {
  Set-Clipboard -Value $code
}

Add-Type @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class ProfitWinHelper {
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
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static Tuple<IntPtr, string, int> FindCodeEditorChild(IntPtr parentHwnd) {
    IntPtr foundChild = IntPtr.Zero;
    string foundClass = "";
    int bestChildScore = 99;
    EnumChildWindows(parentHwnd, delegate(IntPtr child, IntPtr lp) {
      if (!IsWindowVisible(child)) return true;
      StringBuilder c = new StringBuilder(128);
      GetClassName(child, c, c.Capacity);
      string rawCls = c.ToString();
      string cn = rawCls.ToLowerInvariant();
      int cScore = 99;
      if (cn.Contains("synedit") || cn.Contains("scintilla") || cn.Contains("codeeditor")) {
        cScore = 0;
      } else if (cn.Contains("chrome_renderwidgethosthwnd") || cn.Contains("chrome_widgetwin")) {
        cScore = 1;
      } else if (cn.Contains("memo") || cn.Contains("richedit")) {
        cScore = 2;
      }
      if (cScore < bestChildScore) {
        RECT r;
        if (GetWindowRect(child, out r) && (r.Right - r.Left) > 150 && (r.Bottom - r.Top) > 100) {
          bestChildScore = cScore;
          foundChild = child;
          foundClass = rawCls;
        }
      }
      return true;
    }, IntPtr.Zero);
    return Tuple.Create(foundChild, foundClass, bestChildScore);
  }

  public static Tuple<IntPtr, IntPtr, string, string> FindProfitEditor() {
    IntPtr bestParent = IntPtr.Zero;
    IntPtr bestChild = IntPtr.Zero;
    string bestTitle = "";
    int bestScore = 99;
    var foundList = new System.Collections.Generic.List<string>();

    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;

      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (!procName.Contains("profit")) return true;

      int len = GetWindowTextLength(hWnd);
      string title = "";
      if (len > 0) {
        StringBuilder sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        title = sb.ToString();
      }
      StringBuilder cls = new StringBuilder(128);
      GetClassName(hWnd, cls, cls.Capacity);
      string clsName = cls.ToString();

      foundList.Add((string.IsNullOrEmpty(title) ? "(sem titulo)" : title) + " (" + clsName + ")");

      var childRes = FindCodeEditorChild(hWnd);
      IntPtr editorChild = childRes.Item1;
      string editorCls = childRes.Item2;
      int childScore = childRes.Item3;

      string low = title.ToLowerInvariant();
      string lowCls = clsName.ToLowerInvariant();

      int score = 99;
      if (editorChild != IntPtr.Zero && childScore == 0) {
        score = 0;
      } else if (editorChild != IntPtr.Zero) {
        score = 1;
      } else if (low.Contains("macro_dolar") || low.Contains("editor") || lowCls.Contains("editor") || lowCls.Contains("strategy")) {
        score = 2;
      }

      if (score < bestScore) {
        bestScore = score;
        bestParent = hWnd;
        bestChild = editorChild;
        bestTitle = (string.IsNullOrEmpty(title) ? clsName : title) + (string.IsNullOrEmpty(editorCls) ? "" : " [" + editorCls + "]");
      }
      return true;
    }, IntPtr.Zero);

    return Tuple.Create(bestParent, bestChild, bestTitle, string.Join(" | ", foundList));
  }

  public static void ClickInsideChild(IntPtr childHwnd) {
    if (childHwnd == IntPtr.Zero) return;
    RECT r;
    if (GetWindowRect(childHwnd, out r)) {
      int cx = r.Left + (r.Right - r.Left) / 4;
      int cy = r.Top + (r.Bottom - r.Top) / 2;
      SetCursorPos(cx, cy);
      System.Threading.Thread.Sleep(60);
      mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); // MOUSEEVENTF_LEFTDOWN
      System.Threading.Thread.Sleep(40);
      mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero); // MOUSEEVENTF_LEFTUP
    }
  }

  public static void SendCtrlKey(byte vk) {
    const byte VK_CONTROL = 0x11;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(50);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
"@

$found = [ProfitWinHelper]::FindProfitEditor()
$hwnd = $found.Item1
$hChild = $found.Item2
$title = $found.Item3
$allWins = $found.Item4

if ($hwnd -eq [IntPtr]::Zero) {
  $escapedWins = $allWins.Replace('"', '\"')
  Write-Output "{""ok"":false,""error"":""Editor de Estrategias nao encontrado aberto no Profit. Codigo copiado para Ctrl+V. Janelas: $escapedWins""}"
  exit 0
}

[ProfitWinHelper]::ShowWindow($hwnd, 9) | Out-Null
[ProfitWinHelper]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[ProfitWinHelper]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[ProfitWinHelper]::SetForegroundWindow($hwnd) | Out-Null
Start-Sleep -Milliseconds 300

[ProfitWinHelper]::ClickInsideChild($hChild)
Start-Sleep -Milliseconds 150

[ProfitWinHelper]::SendCtrlKey(0x41) # Ctrl+A
Start-Sleep -Milliseconds 150
[ProfitWinHelper]::SendCtrlKey(0x56) # Ctrl+V
Start-Sleep -Milliseconds 300
[ProfitWinHelper]::SendCtrlKey(0x53) # Ctrl+S

$escapedTitle = $title.Replace('"', '\"')
Write-Output "{""ok"":true,""message"":""Atualizado e salvo em: $escapedTitle""}"
`;
}

function runPowerShell(encodedScript: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodedScript],
      { windowsHide: true }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(stderr.trim() || `PowerShell saiu com código ${code}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

export async function POST(request: Request) {
  if (process.platform !== 'win32') {
    return NextResponse.json(
      { ok: false, error: 'Envio direto disponível apenas no Windows.' },
      { status: 400 }
    );
  }

  const tmpFile = join(tmpdir(), `jarvis_cme_ntsl_${Date.now()}.txt`);
  try {
    const body = (await request.json()) as { code?: string };
    const code = (body?.code ?? '').replace(/\r?\n/g, '\r\n');
    if (!code.trim()) {
      return NextResponse.json({ ok: false, error: 'Código NTSL vazio.' }, { status: 400 });
    }

    writeFileSync(tmpFile, code, 'utf8');
    const encodedScript = Buffer.from(buildPsScript(tmpFile), 'utf16le').toString('base64');
    const stdout = await runPowerShell(encodedScript);
    const lastLine = stdout.trim().split(/\r?\n/).pop() || '{}';
    const parsed = JSON.parse(lastLine) as { ok?: boolean; message?: string; error?: string };

    if (!parsed.ok) {
      return NextResponse.json(
        { ok: false, error: parsed.error || 'Falha ao enviar para o Profit.' },
        { status: 200 }
      );
    }

    return NextResponse.json({ ok: true, message: parsed.message || 'Atualizado no Profit!' });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro ao acionar o Profit.' },
      { status: 500 }
    );
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {
      // ignore
    }
  }
}
