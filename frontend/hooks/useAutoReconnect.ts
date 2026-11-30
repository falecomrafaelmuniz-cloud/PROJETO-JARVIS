import { useEffect, useRef } from 'react';
import { DisconnectReason, RoomEvent } from 'livekit-client';

export function useAutoReconnect(session: any) {
  const { room, start, connect } = session;
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const attemptsRef = useRef(0);
  const manualDisconnectRef = useRef(false);
  const agentTimeoutRef = useRef(false);

  useEffect(() => {
    if (!room) return;

    const handleManualDisconnect = () => {
      manualDisconnectRef.current = true;
      agentTimeoutRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const handleAgentTimeout = () => {
      agentTimeoutRef.current = true;
      manualDisconnectRef.current = false;
    };

    const handleConnected = () => {
      attemptsRef.current = 0;
      manualDisconnectRef.current = false;
      agentTimeoutRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const handleDisconnected = (reason?: DisconnectReason) => {
      const wasAgentTimeout = agentTimeoutRef.current;
      agentTimeoutRef.current = false;

      // Não tenta reconectar se o próprio usuário encerrou a sessão manualmente
      if (
        manualDisconnectRef.current ||
        (reason === DisconnectReason.CLIENT_INITIATED && !wasAgentTimeout)
      ) {
        attemptsRef.current = 0;
        return;
      }

      const attempt = attemptsRef.current + 1;
      attemptsRef.current = attempt;
      // Backoff progressivo (2.5s, 5s, 7.5s, 10s, 12s) para evitar loops frenéticos
      const delayMs = Math.min(2500 * attempt, 12000);
      console.log(
        `🔌 Conexão perdida (motivo=${reason ?? 'desconhecido'}, timeoutAgente=${wasAgentTimeout}). Tentando reconectar em ${delayMs}ms (tentativa ${attempt})...`
      );

      if (timerRef.current) clearTimeout(timerRef.current);

      timerRef.current = setTimeout(async () => {
        try {
          console.log('🔄 Iniciando reconexão automática...');
          const reconnectFn =
            typeof start === 'function'
              ? start
              : typeof connect === 'function'
                ? connect
                : null;
          if (reconnectFn) {
            await reconnectFn();
            console.log('✅ Reconectado com sucesso!');
          } else {
            console.warn('⚠️ Função start/connect não encontrada na sessão.');
            location.reload();
          }
        } catch (error) {
          console.error('❌ Falha ao reconectar:', error);
        }
      }, delayMs);
    };

    window.addEventListener('jarvis:manual-disconnect', handleManualDisconnect);
    window.addEventListener('jarvis:agent-timeout', handleAgentTimeout);
    room.on(RoomEvent.Connected, handleConnected);
    room.on(RoomEvent.Disconnected, handleDisconnected);

    return () => {
      window.removeEventListener('jarvis:manual-disconnect', handleManualDisconnect);
      window.removeEventListener('jarvis:agent-timeout', handleAgentTimeout);
      room.off(RoomEvent.Connected, handleConnected);
      room.off(RoomEvent.Disconnected, handleDisconnected);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [room, start, connect]);
}
