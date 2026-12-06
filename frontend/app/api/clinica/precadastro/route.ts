import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

export const revalidate = 0;

const TOKEN_RE = /^[A-Za-z0-9_-]{6,64}$/;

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

function runClinicaPublic(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const paths = resolvePythonAndScript();
    if (!paths) {
      reject(new Error('Módulo da clínica indisponível.'));
      return;
    }
    const child = spawn(paths.pythonExe, [paths.scriptPath], {
      cwd: path.dirname(paths.scriptPath),
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(stderr.trim() || `Python exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim() || '{}'));
      } catch {
        reject(new Error('Resposta inválida do servidor da clínica.'));
      }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const token = String(searchParams.get('token') || '').trim();
  if (!TOKEN_RE.test(token)) {
    return NextResponse.json({ ok: false, erro: 'Token inválido.' }, { status: 400 });
  }
  try {
    const data = await runClinicaPublic({ action: 'obter_precadastro', token });
    return NextResponse.json(data, { status: data.ok === false ? 404 : 200 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, erro: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const token = String(body?.token || '').trim();
    if (!TOKEN_RE.test(token)) {
      return NextResponse.json({ ok: false, erro: 'Token inválido.' }, { status: 400 });
    }
    const payload = {
      ...body,
      action: 'submeter_precadastro',
      token,
    };
    const data = await runClinicaPublic(payload);
    return NextResponse.json(data, { status: data.ok === false ? 400 : 200 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, erro: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
