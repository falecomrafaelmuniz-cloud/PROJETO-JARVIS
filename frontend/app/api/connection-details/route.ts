import { NextResponse } from 'next/server';
import { AccessToken, type AccessTokenOptions, type VideoGrant } from 'livekit-server-sdk';
import { RoomConfiguration } from '@livekit/protocol';
import { resolveLiveKitAccess } from '@/lib/remote-access';

type ConnectionDetails = {
  serverUrl: string;
  roomName: string;
  participantName: string;
  participantToken: string;
};

// NOTE: you are expected to define the following environment variables in `.env.local`:
const API_KEY = process.env.LIVEKIT_API_KEY;
const API_SECRET = process.env.LIVEKIT_API_SECRET;
const LIVEKIT_URL = process.env.LIVEKIT_URL;

// don't cache the results
export const revalidate = 0;

export async function POST(req: Request) {
  try {
    if (LIVEKIT_URL === undefined) {
      throw new Error('LIVEKIT_URL is not defined');
    }
    if (API_KEY === undefined) {
      throw new Error('LIVEKIT_API_KEY is not defined');
    }
    if (API_SECRET === undefined) {
      throw new Error('LIVEKIT_API_SECRET is not defined');
    }

    // Celular (Tailscale) recebe o endereço seguro do LiveKit e precisa do PIN;
    // o PC (localhost / Electron) continua recebendo o LIVEKIT_URL local como antes.
    const access = resolveLiveKitAccess(req, LIVEKIT_URL);
    if (!access.ok) {
      return new NextResponse(access.error, {
        status: access.status,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // Parse agent configuration from request body
    const body = await req.json().catch(() => ({}));
    const agentName: string = body?.room_config?.agents?.[0]?.agent_name;

    // Generate participant token
    const participantName = access.remote ? 'user_iphone' : 'user';
    const participantIdentity = `voice_assistant_user_${Math.floor(Math.random() * 10_000)}`;
    const roomName = `voice_assistant_room_${Math.floor(Math.random() * 10_000)}`;

    const participantToken = await createParticipantToken(
      { identity: participantIdentity, name: participantName },
      roomName,
      agentName
    );

    // Return connection details
    const data: ConnectionDetails = {
      serverUrl: access.serverUrl,
      roomName,
      participantToken: participantToken,
      participantName,
    };
    const headers = new Headers({
      'Cache-Control': 'no-store',
    });
    return NextResponse.json(data, { headers });
  } catch (error) {
    if (error instanceof Error) {
      console.error(error);
      return new NextResponse(error.message, { status: 500 });
    }
  }
}

function createParticipantToken(
  userInfo: AccessTokenOptions,
  roomName: string,
  agentName?: string
): Promise<string> {
  const at = new AccessToken(API_KEY, API_SECRET, {
    ...userInfo,
    ttl: '15m',
  });
  const grant: VideoGrant = {
    room: roomName,
    roomJoin: true,
    canPublish: true,
    canPublishData: true,
    canSubscribe: true,
  };
  at.addGrant(grant);

  if (agentName) {
    at.roomConfig = new RoomConfiguration({
      agents: [{ agentName }],
    });
  }

  return at.toJwt();
}

/**
 * Verificação rápida usada pela tela do iPhone antes de conectar:
 * confirma se o acesso pelo celular está ligado e se o PIN confere, sem gerar token.
 */
export async function GET(req: Request) {
  const access = resolveLiveKitAccess(req, LIVEKIT_URL ?? '');
  const headers = { 'Cache-Control': 'no-store' };
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.error }, { status: access.status, headers });
  }
  return NextResponse.json({ ok: true, remote: access.remote }, { headers });
}
