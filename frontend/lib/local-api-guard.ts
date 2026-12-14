import { NextResponse } from 'next/server';

export const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function extractHostname(value: string): string {
  const raw = (value || '').trim().toLowerCase();
  if (!raw) return '';
  try {
    if (/^[a-z]+:\/\//i.test(raw)) {
      return new URL(raw).hostname.toLowerCase();
    }
    return new URL(`http://${raw}`).hostname.toLowerCase();
  } catch {
    return raw.split(':')[0] || '';
  }
}

/**
 * Garante que rotas sensíveis de controle local (shutdown, launcher de apps, clínica, cofre)
 * aceitem exclusivamente requisições vindas do próprio computador (localhost / Electron).
 */
export function ensureLocalRequest(req: Request): NextResponse | null {
  const hostHeader = req.headers.get('host') || '';
  const hostName = extractHostname(hostHeader);
  // Proxies como o `tailscale serve` (acesso pelo iPhone) podem reescrever o Host para
  // localhost; o host original chega em X-Forwarded-Host e também precisa ser local.
  const forwardedHost = (req.headers.get('x-forwarded-host') || '').split(',')[0] || '';
  if (forwardedHost && !ALLOWED_HOSTS.has(extractHostname(forwardedHost))) {
    return NextResponse.json(
      { ok: false, error: 'Acesso restrito a requisições locais (localhost).' },
      { status: 403 }
    );
  }
  if (hostHeader && !ALLOWED_HOSTS.has(hostName)) {
    return NextResponse.json(
      { ok: false, error: 'Acesso restrito a requisições locais (localhost).' },
      { status: 403 }
    );
  }

  const origin = req.headers.get('origin') || '';
  if (origin && origin !== 'null' && !origin.startsWith('file://')) {
    const originHost = extractHostname(origin);
    if (!ALLOWED_HOSTS.has(originHost)) {
      return NextResponse.json(
        { ok: false, error: 'Origem externa bloqueada nesta rota local.' },
        { status: 403 }
      );
    }
  }

  return null;
}
