'use client';

import { useEffect } from 'react';
import { ConnectionState, LocalAudioTrack, type Room, Track } from 'livekit-client';

const INTERVALO_MS = 2000;
const POLLS_PARA_AGIR = 2; // ~4s com o mic caido antes de tentar recuperar
const ESPERA_ENTRE_TENTATIVAS_MS = 6000;

/**
 * Guardiao do microfone.
 *
 * O Chromium/Windows as vezes derruba a captura sozinho (MediaStreamTrack "muted"
 * ou "ended": troca de dispositivo, outro app pegando o mic, driver). O JARVIS
 * fica mudo por minutos porque ninguem reativa. Aqui detectamos SO a queda feita
 * pelo sistema (track.muted / readyState ended) e reiniciamos a captura.
 * Mute manual pelo usuario (track.enabled = false) nunca e desfeito.
 */
export function useMicGuardian(room: Room) {
  useEffect(() => {
    let caidoPolls = 0;
    let ultimaTentativa = 0;
    let rodando = false;

    const verificar = async () => {
      if (rodando || room.state !== ConnectionState.Connected) {
        caidoPolls = 0;
        return;
      }
      const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const track = pub?.track;
      const mst = track?.mediaStreamTrack;
      if (!pub || !track || !mst) {
        caidoPolls = 0;
        return;
      }
      const usuarioMutou = !mst.enabled;
      const quedaDoSistema = mst.readyState === 'ended' || mst.muted === true;
      if (usuarioMutou || !quedaDoSistema) {
        caidoPolls = 0;
        return;
      }
      caidoPolls += 1;
      if (caidoPolls < POLLS_PARA_AGIR) return;
      if (Date.now() - ultimaTentativa < ESPERA_ENTRE_TENTATIVAS_MS) return;

      rodando = true;
      ultimaTentativa = Date.now();
      try {
        console.warn('[JARVIS] Microfone caiu pelo sistema; reiniciando captura.');
        if (track instanceof LocalAudioTrack) {
          await track.restartTrack();
        } else {
          await room.localParticipant.setMicrophoneEnabled(false);
          await room.localParticipant.setMicrophoneEnabled(true);
        }
      } catch (err) {
        console.warn('[JARVIS] restartTrack falhou; religando o microfone.', err);
        try {
          await room.localParticipant.setMicrophoneEnabled(false);
          await room.localParticipant.setMicrophoneEnabled(true);
        } catch {
          // tenta de novo no proximo ciclo
        }
      } finally {
        rodando = false;
        caidoPolls = 0;
      }
    };

    const id = window.setInterval(() => void verificar(), INTERVALO_MS);
    return () => window.clearInterval(id);
  }, [room]);
}
