import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ensureLocalRequest } from '@/lib/local-api-guard';

export const revalidate = 0;

function resolvePythonAndScript(): { pythonExe: string; scriptPath: string } | null {
  const roots = [
    path.resolve(process.cwd(), '..'),
    path.resolve(process.cwd()),
  ];
  for (const r of roots) {
    const scriptPath = path.join(r, 'backend', 'clinica_odonto.py');
    if (fs.existsSync(scriptPath)) {
      const venvPy = path.join(r, '.venv', 'Scripts', 'python.exe');
      return {
        pythonExe: fs.existsSync(venvPy) ? venvPy : 'python',
        scriptPath,
      };
    }
  }
  return null;
}

function runClinicaCli(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const paths = resolvePythonAndScript();
    if (!paths) {
      reject(new Error('backend/clinica_odonto.py não encontrado'));
      return;
    }
    const child = spawn(paths.pythonExe, [paths.scriptPath], {
      cwd: path.dirname(paths.scriptPath),
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(stderr.trim() || `Python exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim() || '{}'));
      } catch {
        reject(new Error(`Resposta inválida do módulo Clínica: ${stdout.slice(0, 200)}`));
      }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

export async function GET(req: NextRequest) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || 'resumo';
  const payload: Record<string, unknown> = { action };
  searchParams.forEach((v, k) => {
    if (k !== 'action') payload[k] = v;
  });
  try {
    const data = await runClinicaCli(payload);
    return NextResponse.json(data, { status: data.ok === false ? 400 : 200 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, erro: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const data = await runClinicaCli(body);
    return NextResponse.json(data, { status: data.ok === false ? 400 : 200 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, erro: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
