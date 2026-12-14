'use client';

import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Room, TokenSource } from 'livekit-client';
import {
  useLocalParticipant,
  useSession,
  useSessionContext,
  useSessionMessages,
  useTrackVolume,
  useVoiceAssistant,
} from '@livekit/components-react';
import { Loader, LockKeyhole, Mic, MicOff, PhoneOff, SendHorizontal } from 'lucide-react';
import type { AppConfig } from '@/app-config';
import { AgentChatTranscript } from '@/components/agents-ui/agent-chat-transcript';
import { AgentSessionProvider } from '@/components/agents-ui/agent-session-provider';
import { StartAudioButton } from '@/components/agents-ui/start-audio-button';
import { useAutoReconnect } from '@/hooks/useAutoReconnect';
import { cn } from '@/lib/shadcn/utils';

/**
 * JARVIS no iPhone.
 *
 * Tela leve, pensada para o Safari / app na Tela de Início (PWA). Ela conversa com o mesmo
 * cérebro do JARVIS que roda no PC (agente Python + LiveKit local), então voz, ferramentas,
 * memórias, agenda, e-mail e WhatsApp continuam funcionando exatamente como no computador.
 */

const PIN_STORAGE_KEY = 'jarvis-mobile-pin';
const MANUAL_DISCONNECT_EVENT = 'jarvis:manual-disconnect';

function isLocalBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname);
}

const STATE_LABEL: Record<string, string> = {
  disconnected: 'Desconectado',
  connecting: 'Conectando ao Jarvis…',
  'pre-connect-buffering': 'Pode falar…',
  initializing: 'Acordando o Jarvis…',
  idle: 'Pronto',
  listening: 'Ouvindo',
  thinking: 'Pensando…',
  speaking: 'Falando',
  failed: 'Falha ao conectar',
};

interface MobileAppProps {
  appConfig: AppConfig;
}

export function MobileApp({ appConfig }: MobileAppProps) {
  const [pin, setPin] = useState<string | null>(null);
  const [pinReady, setPinReady] = useState(false);
  const [pinError, setPinError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (isLocalBrowser()) {
      setPin('');
    } else {
      try {
        setPin(localStorage.getItem(PIN_STORAGE_KEY));
      } catch {
        setPin(null);
      }
    }
    setPinReady(true);
  }, []);

  const savePin = useCallback((value: string) => {
    try {
      localStorage.setItem(PIN_STORAGE_KEY, value);
    } catch {}
    setPinError(undefined);
    setPin(value);
  }, []);

  const forgetPin = useCallback(() => {
    try {
      localStorage.removeItem(PIN_STORAGE_KEY);
    } catch {}
    setPinError('PIN incorreto. Confira o PIN mostrado no computador do Jarvis.');
    setPin(null);
  }, []);

  if (!pinReady) {
    return <MobileShell />;
  }

  if (pin === null) {
    return (
      <MobileShell>
        <PinGate onSubmit={savePin} error={pinError} />
      </MobileShell>
    );
  }

  return <MobileSession key={pin} appConfig={appConfig} pin={pin} onPinRejected={forgetPin} />;
}

function MobileShell({ children }: { children?: ReactNode }) {
  return (
    <main
      className="flex h-svh w-full flex-col bg-[#05070f] text-white"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      {children}
    </main>
  );
}

function PinGate({ onSubmit, error }: { onSubmit: (pin: string) => void; error?: string }) {
  const [value, setValue] = useState('');
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = value.trim();
    if (clean.length >= 4) onSubmit(clean);
  };

  return (
    <form onSubmit={handleSubmit} className="m-auto flex w-full max-w-xs flex-col items-center gap-5 px-6">
      <div className="flex size-16 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-500/10">
        <LockKeyhole className="size-7 text-cyan-300" />
      </div>
      <div className="text-center">
        <h1 className="text-xl font-semibold">JARVIS</h1>
        <p className="mt-1 text-sm text-white/60">Digite o PIN que o computador do Jarvis mostrou.</p>
      </div>
      <input
        inputMode="numeric"
        autoComplete="one-time-code"
        type="password"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="w-full rounded-xl border border-cyan-400/30 bg-white/5 px-4 py-3 text-center text-2xl tracking-[0.4em] outline-none focus:border-cyan-300"
        placeholder="••••••"
        aria-label="PIN do Jarvis"
      />
      {error && <p className="text-center text-sm text-red-400">{error}</p>}
      <button
        type="submit"
        className="w-full rounded-xl bg-cyan-500 py-3 font-semibold text-[#05070f] active:bg-cyan-400 disabled:opacity-40"
        disabled={value.trim().length < 4}
      >
        Entrar
      </button>
    </form>
  );
}

interface MobileSessionProps {
  appConfig: AppConfig;
  pin: string;
  onPinRejected: () => void;
}

function MobileSession({ appConfig, pin, onPinRejected }: MobileSessionProps) {
  const tokenSource = useMemo(
    () =>
      TokenSource.endpoint('/api/connection-details', {
        headers: pin ? { 'x-jarvis-pin': pin } : {},
      }),
    [pin]
  );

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

  const sessionOptions = useMemo(
    () => ({
      room,
      agentConnectTimeoutMilliseconds: 30_000,
      ...(appConfig.agentName ? { agentName: appConfig.agentName } : {}),
    }),
    [room, appConfig.agentName]
  );

  const session = useSession(tokenSource, sessionOptions);
  useAutoReconnect(session);

  return (
    <AgentSessionProvider session={session}>
      <MobileShell>
        <MobileView pin={pin} onPinRejected={onPinRejected} />
      </MobileShell>
    </AgentSessionProvider>
  );
}

function JarvisOrb({ state }: { state: string }) {
  const { audioTrack } = useVoiceAssistant();
  const volume = useTrackVolume(audioTrack);
  const active = state === 'speaking' || state === 'listening' || state === 'thinking';
  const scale = 1 + Math.min(volume, 1) * 0.35;

  return (
    <div className="relative flex size-56 items-center justify-center">
      <div
        className={cn(
          'absolute inset-0 rounded-full bg-cyan-500/20 blur-2xl transition-opacity duration-500',
          active ? 'opacity-100' : 'opacity-40'
        )}
      />
      <div
        className={cn(
          'relative size-36 rounded-full border border-cyan-300/50 bg-gradient-to-br from-cyan-400/60 via-sky-600/40 to-indigo-700/50 shadow-[0_0_60px_rgba(34,211,238,0.45)] transition-transform duration-100',
          state === 'thinking' && 'animate-pulse'
        )}
        style={{ transform: `scale(${scale})` }}
      />
    </div>
  );
}

function MobileView({ pin, onPinRejected }: { pin: string; onPinRejected: () => void }) {
  const session = useSessionContext();
  const { isConnected, connectionState, start, end } = session;
  const { state: agentState } = useVoiceAssistant();
  const { messages, send, isSending } = useSessionMessages(session);
  const { isMicrophoneEnabled, localParticipant } = useLocalParticipant();
  const [starting, setStarting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [text, setText] = useState('');
  const startedOnceRef = useRef(false);

  const handleStart = useCallback(async () => {
    setErrorText(null);
    setStarting(true);
    // Libera o áudio ainda dentro do toque (regra do iOS para tocar som).
    session.room.startAudio().catch(() => {});
    try {
      const check = await fetch('/api/connection-details', {
        method: 'GET',
        cache: 'no-store',
        headers: pin ? { 'x-jarvis-pin': pin } : {},
      });
      if (check.status === 401) {
        onPinRejected();
        return;
      }
      if (!check.ok) {
        const data = await check.json().catch(() => null);
        throw new Error(`${check.status} ${data?.error ?? ''}`);
      }
      // Precisa acontecer dentro do toque do usuário para o iOS liberar microfone e áudio.
      await start({ tracks: { microphone: { enabled: true } } });
      startedOnceRef.current = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/401|PIN/i.test(msg)) {
        onPinRejected();
        return;
      }
      if (/503|configurad/i.test(msg)) {
        setErrorText('O acesso pelo celular ainda não foi ligado no computador do Jarvis.');
      } else if (/Permission|NotAllowed/i.test(msg)) {
        setErrorText('Permita o microfone para o Jarvis nos Ajustes do Safari.');
      } else {
        setErrorText('Não consegui falar com o computador do Jarvis. Ele está ligado e no Tailscale?');
      }
    } finally {
      setStarting(false);
    }
  }, [start, onPinRejected, pin, session.room]);

  const handleEnd = useCallback(async () => {
    window.dispatchEvent(new CustomEvent(MANUAL_DISCONNECT_EVENT));
    await end();
  }, [end]);

  const toggleMic = useCallback(async () => {
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {}
  }, [localParticipant, isMicrophoneEnabled]);

  const handleSend = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const msg = text.trim();
      if (!msg || !isConnected) return;
      setText('');
      try {
        await send(msg);
      } catch {
        setText(msg);
      }
    },
    [text, isConnected, send]
  );

  const connecting = starting || (connectionState as string) === 'connecting';
  const label = isConnected
    ? (STATE_LABEL[agentState] ?? 'Conectado')
    : connecting
      ? STATE_LABEL.connecting
      : 'Toque para falar com o Jarvis';

  return (
    <>
      <header className="flex items-center justify-between px-5 pt-3 pb-2">
        <span className="text-sm font-semibold tracking-[0.3em] text-cyan-300">JARVIS</span>
        <span
          className={cn(
            'flex items-center gap-2 text-xs',
            isConnected ? 'text-emerald-300' : 'text-white/50'
          )}
        >
          <span className={cn('size-2 rounded-full', isConnected ? 'bg-emerald-400' : 'bg-white/30')} />
          {isConnected ? 'Conectado ao PC' : 'Offline'}
        </span>
      </header>

      <section className="flex flex-col items-center gap-3 pt-4">
        <button
          type="button"
          onClick={isConnected ? toggleMic : handleStart}
          disabled={connecting}
          aria-label={isConnected ? 'Ligar ou desligar microfone' : 'Falar com o Jarvis'}
          className="rounded-full outline-none"
        >
          <JarvisOrb state={isConnected ? agentState : 'disconnected'} />
        </button>
        <p className="flex items-center gap-2 text-sm text-white/70">
          {connecting && <Loader className="size-4 animate-spin" />}
          {label}
        </p>
        {errorText && <p className="px-6 text-center text-sm text-red-400">{errorText}</p>}
        <StartAudioButton label="Tocar áudio do Jarvis" className="mt-1" />
      </section>

      <section className="min-h-0 flex-1 px-3 pt-2">
        {isConnected && (
          <AgentChatTranscript
            agentState={agentState}
            messages={messages}
            className="h-full"
          />
        )}
      </section>

      {isConnected && (
        <footer className="flex flex-col gap-2 px-3 pb-3">
          <form onSubmit={handleSend} className="flex items-center gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Escreva para o Jarvis…"
              enterKeyHint="send"
              className="min-w-0 flex-1 rounded-full border border-cyan-400/25 bg-white/5 px-4 py-3 text-base outline-none focus:border-cyan-300"
            />
            <button
              type="submit"
              disabled={!text.trim() || isSending}
              aria-label="Enviar"
              className="flex size-12 items-center justify-center rounded-full bg-cyan-500 text-[#05070f] disabled:opacity-40"
            >
              <SendHorizontal className="size-5" />
            </button>
          </form>
          <div className="flex items-center justify-center gap-6 pt-1">
            <button
              type="button"
              onClick={toggleMic}
              aria-label={isMicrophoneEnabled ? 'Silenciar microfone' : 'Ligar microfone'}
              className={cn(
                'flex size-14 items-center justify-center rounded-full border',
                isMicrophoneEnabled
                  ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                  : 'border-red-400/40 bg-red-500/15 text-red-300'
              )}
            >
              {isMicrophoneEnabled ? <Mic className="size-6" /> : <MicOff className="size-6" />}
            </button>
            <button
              type="button"
              onClick={handleEnd}
              aria-label="Encerrar conversa"
              className="flex size-14 items-center justify-center rounded-full bg-red-600 text-white"
            >
              <PhoneOff className="size-6" />
            </button>
          </div>
        </footer>
      )}
    </>
  );
}
