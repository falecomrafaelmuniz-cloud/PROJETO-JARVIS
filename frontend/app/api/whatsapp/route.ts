import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ensureLocalRequest } from '@/lib/local-api-guard';

export const revalidate = 0;

const BRIDGE_URL = 'http://127.0.0.1:3011';

async function isBridgeUp(): Promise<boolean> {
  try {
    const res = await fetch(`${BRIDGE_URL}/status`, { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureBridge(): Promise<boolean> {
  if (await isBridgeUp()) return true;
  const candidates = [
    path.resolve(process.cwd(), '..', 'backend', 'whatsapp_bridge'),
    path.resolve(process.cwd(), 'backend', 'whatsapp_bridge'),
  ];
  const bridgeDir = candidates.find((d) => fs.existsSync(path.join(d, 'server.mjs')));
  if (!bridgeDir) return false;

  try {
    const child = spawn('node', ['server.mjs'], {
      cwd: bridgeDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {
    return false;
  }

  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 350));
    if (await isBridgeUp()) return true;
  }
  return false;
}

export async function GET(req: NextRequest) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || 'status';
  const up = await ensureBridge();
  if (!up) {
    return NextResponse.json({ ok: false, error: 'BRIDGE_UNAVAILABLE' }, { status: 503 });
  }

  const forward = new URL(`${BRIDGE_URL}/${action}`);
  searchParams.forEach((val, key) => {
    if (key !== 'action') forward.searchParams.set(key, val);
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
  const up = await ensureBridge();
  if (!up) {
    return NextResponse.json({ ok: false, error: 'BRIDGE_UNAVAILABLE' }, { status: 503 });
  }

  try {
    const body = await req.json();
    const action = String(body?.action || 'send');
    const res = await fetch(`${BRIDGE_URL}/${action}`, {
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
