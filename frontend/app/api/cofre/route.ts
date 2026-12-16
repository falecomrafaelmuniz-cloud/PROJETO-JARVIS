import { NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ensureLocalRequest } from '@/lib/local-api-guard';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type LoginMethod = 'senha' | 'google' | 'chrome';

interface CofreItem {
  dominio: string;
  usuario: string;
  apelido: string;
  metodo?: LoginMethod;
  conta_google?: string;
  atualizado_em?: string;
}

interface PyResult {
  ok?: boolean;
  mensagem?: string;
  items?: CofreItem[];
}

function getBackendDir(): string {
  return path.resolve(process.cwd(), '..', 'backend');
}

// Roda jarvis_especialistas_kb.py (cofre do Windows). A senha vai só pelo stdin: nunca em argumento, log ou resposta.
function runCofrePython(
  args: string[],
  stdinText?: string
): Promise<{ code: number; parsed: PyResult | null; stderr: string }> {
  return new Promise((resolve) => {
    const backendDir = getBackendDir();
    const venvPy = path.join(path.resolve(backendDir, '..'), '.venv', 'Scripts', 'python.exe');
    const pythonExe = fs.existsSync(venvPy) ? venvPy : 'python';
    const child = spawn(pythonExe, [path.join(backendDir, 'jarvis_especialistas_kb.py'), ...args], {
      cwd: backendDir,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
    }, 60000);

    child.stdout.on('data', (c) => (stdout += c.toString('utf-8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf-8')));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 1, parsed: null, stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let parsed: PyResult | null = null;
      const lines = stdout.trim().split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          parsed = JSON.parse(lines[i]) as PyResult;
          break;
        } catch {}
      }
      resolve({ code: code ?? 1, parsed, stderr });
    });

    if (stdinText !== undefined) child.stdin.write(stdinText);
    child.stdin.end();
  });
}

function normalizeUrl(raw: string): string {
  const t = (raw || '').trim();
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

export async function GET(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  const res = await runCofrePython(['list_vault']);
  if (!res.parsed?.ok) {
    return NextResponse.json({ ok: false, error: res.stderr || 'Falha ao ler o Cofre.' }, { status: 500 });
  }
  // Nunca devolve senhas: o índice só tem site, usuário e método
  return NextResponse.json({ ok: true, items: res.parsed.items ?? [] });
}

export async function POST(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'Requisição inválida.' }, { status: 400 });
  }

  const action = String(payload.action || '');
  const url = normalizeUrl(String(payload.url || ''));
  if (!url) {
    return NextResponse.json({ ok: false, error: 'Informe o endereço do site.' }, { status: 400 });
  }

  if (action === 'save') {
    const nome = String(payload.nome || '').trim();
    const usuario = String(payload.usuario || '').trim();
    const senha = String(payload.senha || '');
    const metodo: LoginMethod =
      payload.metodo === 'google' || payload.metodo === 'chrome' ? payload.metodo : 'senha';

    const editando = String(payload.editando || '').trim();

    // Ao editar, senha vazia mantém a senha atual guardada no Cofre do Windows
    if (metodo === 'senha' && (!usuario || (!senha && !editando))) {
      return NextResponse.json(
        { ok: false, error: 'Para entrar com senha, informe o usuário/CPF e a senha.' },
        { status: 400 }
      );
    }

    const args = ['save_credential', '--url', url, '--user', usuario, '--name', nome, '--metodo', metodo];
    if (editando) args.push('--editando', editando);
    const res = await runCofrePython(args, metodo === 'senha' ? senha : undefined);
    if (!res.parsed?.ok) {
      return NextResponse.json(
        { ok: false, error: res.parsed?.mensagem || res.stderr || 'Falha ao salvar no Cofre.' },
        { status: 500 }
      );
    }
    return NextResponse.json({ ok: true, mensagem: res.parsed.mensagem });
  }

  if (action === 'delete') {
    const res = await runCofrePython(['delete_credential', '--url', url]);
    if (!res.parsed?.ok) {
      return NextResponse.json(
        { ok: false, error: res.parsed?.mensagem || res.stderr || 'Falha ao remover do Cofre.' },
        { status: 500 }
      );
    }
    return NextResponse.json({ ok: true, mensagem: res.parsed.mensagem });
  }

  if (action === 'open') {
    const res = await runCofrePython(['open_site', '--url', url]);
    if (!res.parsed?.ok) {
      return NextResponse.json(
        { ok: false, error: res.parsed?.mensagem || res.stderr || 'Não foi possível abrir o site.' },
        { status: 500 }
      );
    }
    return NextResponse.json({ ok: true, mensagem: res.parsed.mensagem });
  }

  return NextResponse.json({ ok: false, error: 'Ação desconhecida.' }, { status: 400 });
}
