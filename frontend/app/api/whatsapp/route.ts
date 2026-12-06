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

async function ensureBridge(rawInstance?: string | null): Promise<{ up: boolean; baseUrl: string }> {
  const cfg = resolveBridgeConfig(rawInstance);
  if (await isBridgeUp(cfg.baseUrl)) return { up: true, baseUrl: cfg.baseUrl };
  const candidates = [
    path.resolve(process.cwd(), '..', 'backend', 'whatsapp_bridge'),
    path.resolve(process.cwd(), 'backend', 'whatsapp_bridge'),
  ];
  const bridgeDir = candidates.find((d) => fs.existsSync(path.join(d, 'server.mjs')));
  if (!bridgeDir) return { up: false, baseUrl: cfg.baseUrl };

  try {
    const child = spawn('node', ['server.mjs'], {
      cwd: bridgeDir,
      env: {
        ...process.env,
        JARVIS_WA_PORT: String(cfg.port),
        JARVIS_WA_INSTANCE: cfg.instance,
      },
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {
    return { up: false, baseUrl: cfg.baseUrl };
  }

  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 350));
    if (await isBridgeUp(cfg.baseUrl)) return { up: true, baseUrl: cfg.baseUrl };
  }
  return { up: false, baseUrl: cfg.baseUrl };
}

export async function GET(req: NextRequest) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || 'status';
  const instanceParam = searchParams.get('instance') || 'pessoal';
  const { up, baseUrl } = await ensureBridge(instanceParam);
  if (!up) {
    return NextResponse.json({ ok: false, error: 'BRIDGE_UNAVAILABLE' }, { status: 503 });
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
    const { up, baseUrl } = await ensureBridge(instanceParam);
    if (!up) {
      return NextResponse.json({ ok: false, error: 'BRIDGE_UNAVAILABLE' }, { status: 503 });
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
