'use client';

import { useEffect, useMemo } from 'react';
import { Room, TokenSource } from 'livekit-client';
import { useSession } from '@livekit/components-react';
import type { AppConfig } from '@/app-config';
import { AgentSessionProvider } from '@/components/agents-ui/agent-session-provider';
import { SessionView } from '@/components/app/session-view';
import { getSandboxTokenSource } from '@/lib/utils';

interface StandalonePanelViewProps {
  appConfig: AppConfig;
}

export function StandalonePanelView({ appConfig }: StandalonePanelViewProps) {
  const tokenSource = useMemo(() => {
    return typeof process.env.NEXT_PUBLIC_CONN_DETAILS_ENDPOINT === 'string'
      ? getSandboxTokenSource(appConfig)
      : TokenSource.endpoint('/api/connection-details');
  }, [appConfig]);

  const room = useMemo(
    () =>
      new Room({
        audioCaptureDefaults: {
          autoGainControl: true,
          echoCancellation: true,
          noiseSuppression: true,
        },
        publishDefaults: {
          stopMicTrackOnMute: false,
        },
      }),
    []
  );

  const session = useSession(tokenSource, {
    room,
    agentConnectTimeoutMilliseconds: 30_000,
    ...(appConfig.agentName ? { agentName: appConfig.agentName } : {}),
  });

  useEffect(() => {
    void session.start();
  }, [session]);

  return (
    <AgentSessionProvider session={session}>
      <main className="grid h-svh grid-cols-1 place-content-center">
        <SessionView appConfig={appConfig} />
      </main>
    </AgentSessionProvider>
  );
}
