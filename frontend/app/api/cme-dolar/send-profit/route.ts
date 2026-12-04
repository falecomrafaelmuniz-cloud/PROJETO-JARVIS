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
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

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
using System.Runtime.InteropServices;

public class ProfitInputHelper {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static void ClickAt(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(60);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(40);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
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

$profitProcs = Get-Process | Where-Object { $_.ProcessName -match 'profit' }
if (-not $profitProcs) {
  Write-Output '{"ok":false,"error":"ProfitPRO nao esta aberto. Codigo copiado para Ctrl+V."}'
  exit 0
}

$root = [System.Windows.Automation.AutomationElement]::RootElement
$targetX = -1
$targetY = -1
$targetHwnd = [IntPtr]::Zero
$foundLabel = ""

foreach ($p in $profitProcs) {
  $condPid = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty,
    [int]$p.Id
  )
  $wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $condPid)
  foreach ($w in $wins) {
    $all = $w.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      [System.Windows.Automation.Condition]::TrueCondition
    )
    foreach ($el in $all) {
      $name = $el.Current.Name
      if ([string]::IsNullOrWhiteSpace($name)) { continue }
      $low = $name.ToLowerInvariant()
      if ($low.Contains("menu de compila") -or $low.Contains("código compilado") -or $low.Contains("codigo compilado") -or $low.Contains("código não compilado")) {
        $rect = $el.Current.BoundingRectangle
        if (-not $rect.IsEmpty -and $rect.Top -gt 150) {
          $targetX = [int]($rect.Left + 160)
          $targetY = [int]($rect.Top - 160)
          $targetHwnd = [IntPtr]$w.Current.NativeWindowHandle
          $foundLabel = $name
          break
        }
      }
      if ($targetX -lt 0 -and $low.Contains("macro_dolar_cme")) {
        $rect = $el.Current.BoundingRectangle
        if (-not $rect.IsEmpty) {
          $targetX = [int]($rect.Left + 120)
          $targetY = [int]($rect.Bottom + 160)
          $targetHwnd = [IntPtr]$w.Current.NativeWindowHandle
          $foundLabel = $name
          break
        }
      }
    }
    if ($targetX -ge 0) { break }
  }
  if ($targetX -ge 0) { break }
}

if ($targetX -lt 0 -or $targetHwnd -eq [IntPtr]::Zero) {
  Write-Output '{"ok":false,"error":"Editor de Estrategias nao encontrado na tela do Profit. Codigo ja esta copiado para Ctrl+V."}'
  exit 0
}

[ProfitInputHelper]::ShowWindow($targetHwnd, 9) | Out-Null
[ProfitInputHelper]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[ProfitInputHelper]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[ProfitInputHelper]::SetForegroundWindow($targetHwnd) | Out-Null
Start-Sleep -Milliseconds 300

[ProfitInputHelper]::ClickAt($targetX, $targetY)
Start-Sleep -Milliseconds 150

[ProfitInputHelper]::SendCtrlKey(0x41) # Ctrl+A
Start-Sleep -Milliseconds 150
[ProfitInputHelper]::SendCtrlKey(0x56) # Ctrl+V
Start-Sleep -Milliseconds 300
[ProfitInputHelper]::SendCtrlKey(0x53) # Ctrl+S

$escapedLabel = $foundLabel.Replace('"', '\"')
Write-Output "{""ok"":true,""message"":""Atualizado e salvo no Editor ($escapedLabel em $targetX,$targetY)""}"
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
    const body = (await request.json()) as { code?: unknown };
    const code = String(body?.code ?? '').replace(/\r?\n/g, '\r\n');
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
