import { timingSafeEqual } from 'node:crypto';
import { ALLOWED_HOSTS, extractHostname } from '@/lib/local-api-guard';

/**
 * Acesso remoto ao JARVIS (iPhone / celular via Tailscale).
 *
 * Regras:
 * - Requisições vindas do próprio PC (localhost / Electron) continuam exatamente como antes
 *   e recebem o LIVEKIT_URL local (ws://127.0.0.1:7880).
 * - Requisições vindas de outro aparelho (ex.: https://meu-pc.tailnet.ts.net/mobile) só
 *   recebem credenciais se o PIN do celular (JARVIS_MOBILE_PIN) estiver configurado e for
 *   enviado no cabeçalho `x-jarvis-pin`. Elas recebem o endereço público seguro do LiveKit
 *   (LIVEKIT_PUBLIC_URL, ex.: wss://meu-pc.tailnet.ts.net:8443), porque o iPhone não alcança
 *   o 127.0.0.1 do PC e o Safari exige conexão segura (wss) para usar o microfone.
 */

export const MOBILE_PIN_HEADER = 'x-jarvis-pin';

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** true quando a requisição veio do próprio computador (navegador local ou Electron). */
export function isLocalRequest(req: Request): boolean {
  // Quando o `tailscale serve` faz o proxy, o Host chega como localhost, mas o host original
  // vem em X-Forwarded-Host. Consideramos o host original para não tratar o celular como local.
  const forwarded = req.headers.get('x-forwarded-host') || '';
  const host = forwarded.split(',')[0] || req.headers.get('host') || '';
  const name = extractHostname(host);
  if (name && !ALLOWED_HOSTS.has(name)) return false;

  // Qualquer sinal de proxy (Tailscale, túnel) com cliente fora do PC = remoto.
  if (req.headers.get('tailscale-user-login')) return false;
  const forwardedFor = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (forwardedFor && !LOOPBACK_IPS.has(forwardedFor)) return false;

  return true;
}

/** Compara o PIN em tempo constante. */
export function isValidMobilePin(received: string | null | undefined): boolean {
  const expected = (process.env.JARVIS_MOBILE_PIN || '').trim();
  const got = (received || '').trim();
  if (!expected || !got) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(got, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type RemoteAccessDecision =
  | { ok: true; serverUrl: string; remote: boolean }
  | { ok: false; status: number; error: string };

/**
 * Decide qual endereço do LiveKit entregar e se a requisição remota está autorizada.
 */
export function resolveLiveKitAccess(req: Request, localUrl: string): RemoteAccessDecision {
  if (isLocalRequest(req)) {
    return { ok: true, serverUrl: localUrl, remote: false };
  }

  const publicUrl = (process.env.LIVEKIT_PUBLIC_URL || '').trim();
  const pinConfigured = Boolean((process.env.JARVIS_MOBILE_PIN || '').trim());

  if (!publicUrl || !pinConfigured) {
    return {
      ok: false,
      status: 503,
      error:
        'Acesso pelo celular ainda não configurado no PC. Rode configurar_iphone.ps1 no computador do Jarvis.',
    };
  }

  if (!isValidMobilePin(req.headers.get(MOBILE_PIN_HEADER))) {
    return { ok: false, status: 401, error: 'PIN do Jarvis incorreto.' };
  }

  return { ok: true, serverUrl: publicUrl, remote: true };
}
