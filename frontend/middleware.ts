import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Proteção do acesso pelo iPhone (Tailscale).
 *
 * Quando o JARVIS é aberto por outro aparelho através do Tailscale
 * (https://<pc>.<tailnet>.ts.net), só a tela do celular e o que ela precisa ficam
 * disponíveis. Todo o resto do HUD e das rotas /api do PC continua acessível apenas
 * no próprio computador. Acessos locais (localhost / Electron) e o túnel da Clínica
 * não são afetados por este filtro.
 */

const MOBILE_ALLOWED_PREFIXES = [
  '/mobile',
  '/api/connection-details',
  '/manifest.webmanifest',
  '/jarvis-icon-',
  '/_next/',
  '/favicon.ico',
  '/everett-light.woff',
  '/commit-mono-400-regular.woff',
];

function firstHeaderValue(value: string | null): string {
  return (value || '').split(',')[0].trim().toLowerCase();
}

// Faixa de endereços da rede Tailscale (CGNAT 100.64.0.0/10).
function isTailscaleIp(ip: string): boolean {
  const m = ip.replace(/^::ffff:/, '').match(/^100\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const second = Number(m[1]);
  return second >= 64 && second <= 127;
}

function isTailscaleRequest(req: NextRequest): boolean {
  if (req.headers.get('tailscale-user-login')) return true;
  if (isTailscaleIp(firstHeaderValue(req.headers.get('x-forwarded-for')))) return true;
  const hosts = [
    firstHeaderValue(req.headers.get('x-forwarded-host')),
    firstHeaderValue(req.headers.get('host')),
  ];
  return hosts.some((h) => h.split(':')[0].endsWith('.ts.net'));
}

// JARVIS na nuvem: quando esta tela é publicada na internet (ex.: Vercel), só a tela
// do celular fica disponível. No PC esta variável não existe e nada muda.
const MODO_NUVEM = process.env.JARVIS_MODO_NUVEM === '1';

export function middleware(req: NextRequest) {
  if (!MODO_NUVEM && !isTailscaleRequest(req)) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (pathname === '/') {
    // Redirecionamento relativo: atrás do proxy o Next enxerga localhost:3000.
    return new NextResponse(null, { status: 307, headers: { Location: '/mobile' } });
  }

  if (MOBILE_ALLOWED_PREFIXES.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { ok: false, error: 'Disponível apenas no computador do Jarvis.' },
      { status: 403 }
    );
  }
  return new NextResponse('Disponível apenas no computador do Jarvis.', { status: 403 });
}

export const config = {
  matcher: '/:path*',
};
