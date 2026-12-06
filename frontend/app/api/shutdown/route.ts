import { NextResponse } from 'next/server';
import { spawn } from 'child_process';
import { ensureLocalRequest } from '@/lib/local-api-guard';

export const revalidate = 0;

export async function POST(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const psCommand = [
      'Start-Sleep -Milliseconds 450;',
      "Get-Process -Name 'electron' -ErrorAction SilentlyContinue | ForEach-Object { & taskkill /F /T /PID $_.Id 2>$null | Out-Null };",
      "Get-CimInstance Win32_Process -Filter \"Name = 'python.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'agent\\.py' } | ForEach-Object { & taskkill /F /T /PID $_.ProcessId 2>$null | Out-Null };",
      "Get-Process -Name 'livekit-server' -ErrorAction SilentlyContinue | ForEach-Object { & taskkill /F /T /PID $_.Id 2>$null | Out-Null };",
      "Get-CimInstance Win32_Process -Filter \"Name = 'cmd.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'JARVIS 1/2|JARVIS 2/2|pnpm dev|next dev' } | ForEach-Object { & taskkill /F /T /PID $_.ProcessId 2>$null | Out-Null };",
      "Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'next|pnpm|start-server\\.js|whatsapp_bridge' } | ForEach-Object { & taskkill /F /T /PID $_.ProcessId 2>$null | Out-Null };",
      "$p3000 = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue; if ($p3000) { $p3000 | ForEach-Object { & taskkill /F /T /PID $_.OwningProcess 2>$null | Out-Null } };",
    ].join(' ');

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCommand],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }
    );
    child.unref();

    return NextResponse.json({ status: 'shutting_down' });
  } catch (error) {
    return new NextResponse(
      error instanceof Error ? error.message : 'Erro ao desligar servidores',
      { status: 500 }
    );
  }
}
