import { useEffect, useRef } from 'react';
import { DisconnectReason, RoomEvent } from 'livekit-client';

export function useAutoReconnect(session: any) {
  const { room, start, connect } = session;
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const attemptsRef = useRef(0);

  useEffect(() => {
    if (!room) return;

    const handleConnected = () => {
      attemptsRef.current = 0;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const handleDisconnected = (reason?: DisconnectReason) => {
      // Não tenta reconectar automaticamente se o próprio usuário encerrou a sessão
      if (reason === DisconnectReason.CLIENT_INITIATED) {
        attemptsRef.current = 0;
        return;
      }

      const attempt = attemptsRef.current + 1;
      attemptsRef.current = attempt;
      // Backoff progressivo (2.5s, 5s, 8s, 12s) para evitar loops frenéticos de reload
      const delayMs = Math.min(2500 * attempt, 12000);
      console.log(`🔌 Conexão perdida (motivo=${reason ?? 'desconhecido'}). Tentando reconectar em ${delayMs}ms (tentativa ${attempt})...`);

      if (timerRef.current) clearTimeout(timerRef.current);

      timerRef.current = setTimeout(async () => {
        try {
          console.log('🔄 Iniciando reconexão automática...');
          const reconnectFn = typeof start === 'function' ? start : typeof connect === 'function' ? connect : null;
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

    room.on(RoomEvent.Connected, handleConnected);
    room.on(RoomEvent.Disconnected, handleDisconnected);

    return () => {
      room.off(RoomEvent.Connected, handleConnected);
      room.off(RoomEvent.Disconnected, handleDisconnected);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [room, start, connect]);
}
