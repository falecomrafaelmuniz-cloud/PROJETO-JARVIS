import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ensureLocalRequest } from '@/lib/local-api-guard';

export const revalidate = 0;

function resolveBridgeConfig(rawInstance?: string | null): {
  instance: 'pessoal' | 'clinica';
  port: number;
  baseUrl: string;
} {
  const norm = String(rawInstance || 'pessoal').toLowerCase().trim();
  if (norm === 'clinica' || norm === 'clínica' || norm === '2') {
    return { instance: 'clinica', port: 3012, baseUrl: 'http://127.0.0.1:3012' };
  }
  return { instance: 'pessoal', port: 3011, baseUrl: 'http://127.0.0.1:3011' };
}

async function isBridgeUp(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/status`, { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

let lastBridgeError = '';
let installError = '';
let installErrorAt = 0;
const startFailures = new Map<string, { at: number; error: string }>();
let installing: Promise<string> | null = null;

// Instala as dependências da ponte (node_modules não vai ao GitHub). Retorna '' se OK, ou a mensagem de erro.
function installBridgeDeps(bridgeDir: string): Promise<string> {
  if (installing) return installing;
  installing = new Promise<string>((resolve) => {
    let out = '';
    try {
      const child = spawn('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], {
        cwd: bridgeDir,
        shell: process.platform === 'win32',
        windowsHide: true,
      });
      child.stdout?.on('data', (d) => { out += String(d); });
      child.stderr?.on('data', (d) => { out += String(d); });
      const timer = setTimeout(() => { child.kill(); resolve('npm install demorou demais (mais de 5 min). Verifique a internet.'); }, 300000);
      child.on('error', (e) => { clearTimeout(timer); resolve(`npm não encontrado ou falhou: ${e.message}`); });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve(code === 0 ? '' : `npm install falhou (código ${code}): ${out.trim().slice(-300)}`);
      });
    } catch (e) {
      resolve(`npm install falhou: ${(e as Error).message}`);
    }
  }).finally(() => { installing = null; });
  return installing;
}

async function ensureBridge(rawInstance?: string | null): Promise<{ up: boolean; baseUrl: string; error?: string }> {
  const cfg = resolveBridgeConfig(rawInstance);
  if (await isBridgeUp(cfg.baseUrl)) return { up: true, baseUrl: cfg.baseUrl };
  const candidates = [
    path.resolve(process.cwd(), '..', 'backend', 'whatsapp_bridge'),
    path.resolve(process.cwd(), 'backend', 'whatsapp_bridge'),
  ];
  const bridgeDir = candidates.find((d) => fs.existsSync(path.join(d, 'server.mjs')));
  if (!bridgeDir) return { up: false, baseUrl: cfg.baseUrl, error: 'Ponte WhatsApp (backend/whatsapp_bridge/server.mjs) não encontrada.' };

  const nm = path.join(bridgeDir, 'node_modules');
  const depsOk = ['@whiskeysockets/baileys', 'qrcode', 'pino'].every((p) => fs.existsSync(path.join(nm, ...p.split('/'))));
  if (!depsOk) {
    // Instala em segundo plano (não trava a requisição); o painel mostra o andamento.
    if (!installing) {
      if (installError && Date.now() - installErrorAt < 60000) {
        return { up: false, baseUrl: cfg.baseUrl, error: installError };
      }
      installError = '';
      void installBridgeDeps(bridgeDir).then((err) => { installError = err; installErrorAt = Date.now(); });
    }
    return {
      up: false,
      baseUrl: cfg.baseUrl,
      error: installError || 'Instalando componentes do WhatsApp (só na primeira vez, pode levar 1 a 2 minutos)...',
    };
  }
  const recent = startFailures.get(cfg.instance);
  if (recent && Date.now() - recent.at < 30000) return { up: false, baseUrl: cfg.baseUrl, error: recent.error };

  const logPath = path.join(bridgeDir, `bridge_${cfg.instance}.log`);
  try {
    const fd = fs.openSync(logPath, 'w');
    const child = spawn('node', ['server.mjs'], {
      cwd: bridgeDir,
      env: {
        ...process.env,
        JARVIS_WA_PORT: String(cfg.port),
        JARVIS_WA_INSTANCE: cfg.instance,
      },
      detached: true,
      stdio: ['ignore', fd, fd],
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch (e) {
    const error = `Não foi possível iniciar o Node: ${(e as Error).message}`;
    lastBridgeError = error;
    return { up: false, baseUrl: cfg.baseUrl, error };
  }

  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 350));
    if (await isBridgeUp(cfg.baseUrl)) {
      lastBridgeError = '';
      return { up: true, baseUrl: cfg.baseUrl };
    }
  }
  let tail = '';
  try { tail = fs.readFileSync(logPath, 'utf8').trim().slice(-300); } catch {}
  const error = `A ponte do WhatsApp não iniciou.${tail ? ' Log: ' + tail : ''} Verifique se o Node.js é v22.5 ou superior (node -v).`;
  lastBridgeError = error;
  startFailures.set(cfg.instance, { at: Date.now(), error });
  return { up: false, baseUrl: cfg.baseUrl, error };
}

export async function GET(req: NextRequest) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || 'status';
  const instanceParam = searchParams.get('instance') || 'pessoal';
  const { up, baseUrl, error: bridgeError } = await ensureBridge(instanceParam);
  if (!up) {
    return NextResponse.json({ ok: false, error: 'BRIDGE_UNAVAILABLE', detail: bridgeError || '' }, { status: 503 });
  }

  const forward = new URL(`${baseUrl}/${action}`);
  searchParams.forEach((val, key) => {
    if (key !== 'action' && key !== 'instance') forward.searchParams.set(key, val);
  });

  try {
    const res = await fetch(forward.toString(), { cache: 'no-store' });
    const contentType = res.headers.get('content-type') || '';
    if (action === 'avatar') {
      if (!res.ok || !contentType.startsWith('image/')) {
        return new NextResponse(null, { status: 404 });
      }
      const buf = await res.arrayBuffer();
      return new NextResponse(buf, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=1800',
        },
      });
    }
    if (action === 'media') {
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: 'MEDIA_NOT_AVAILABLE' }, { status: res.status });
      }
      const buf = await res.arrayBuffer();
      const disp = res.headers.get('content-disposition');
      return new NextResponse(buf, {
        status: 200,
        headers: {
          'Content-Type': contentType || 'application/octet-stream',
          'Cache-Control': 'public, max-age=3600',
          ...(disp ? { 'Content-Disposition': disp } : {}),
        },
      });
    }
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'BRIDGE_ERROR' },
      { status: 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body?.action || 'send');
    const instanceParam = String(body?.instance || new URL(req.url).searchParams.get('instance') || 'pessoal');
    const { up, baseUrl, error: bridgeError } = await ensureBridge(instanceParam);
    if (!up) {
      return NextResponse.json({ ok: false, error: 'BRIDGE_UNAVAILABLE', detail: bridgeError || '' }, { status: 503 });
    }
    const res = await fetch(`${baseUrl}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'BRIDGE_ERROR' },
      { status: 502 }
    );
  }
}
