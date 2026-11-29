'use client';

import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import { Track } from 'livekit-client';
import { Loader, Maximize2, MessageSquareTextIcon, Minimize2, Minus, Pin, Power, SendHorizontal } from 'lucide-react';
import { motion } from 'motion/react';
import { type ReceivedMessage, useChat } from '@livekit/components-react';
import { AgentDisconnectButton } from '@/components/agents-ui/agent-disconnect-button';
import { AgentTrackControl } from '@/components/agents-ui/agent-track-control';
import {
  AgentTrackToggle,
  agentTrackToggleVariants,
} from '@/components/agents-ui/agent-track-toggle';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import {
  type UseInputControlsProps,
  useInputControls,
  usePublishPermissions,
} from '@/hooks/agents-ui/use-agent-control-bar';
import { cn } from '@/lib/shadcn/utils';

const TOGGLE_VARIANT_1 = [
  '[&_[data-state=off]]:bg-cyan-500/10 [&_[data-state=off]]:hover:bg-cyan-500/20',
  '[&_[data-state=off]_~_button]:bg-cyan-500/10 [&_[data-state=off]_~_button]:hover:bg-cyan-500/20',
  '[&_[data-state=off]]:border-cyan-500/20 [&_[data-state=off]]:hover:border-cyan-500/40',
  '[&_[data-state=off]_~_button]:border-cyan-500/20 [&_[data-state=off]_~_button]:hover:border-cyan-500/40',
  '[&_[data-state=off]]:text-destructive [&_[data-state=off]]:hover:text-destructive',
  'bg-cyan-500/5 border-cyan-500/10 text-white', // Estilo base/ON azulado
  'dark:bg-cyan-500/5',
];

const TOGGLE_VARIANT_2 = [
  'data-[state=off]:bg-cyan-500/10 data-[state=off]:hover:bg-cyan-500/20',
  'data-[state=off]:border-cyan-500/20 data-[state=off]:hover:border-cyan-500/40',
  'data-[state=off]:text-white/70 data-[state=off]:hover:text-white',
  // Estado ON usando o Azul Ciano da Orb (#1da3b9)
  'data-[state=on]:bg-cyan-500/30 data-[state=on]:hover:bg-cyan-500/40',
  'data-[state=on]:border-cyan-500/50 data-[state=on]:text-cyan-300',
  'dark:data-[state=on]:bg-cyan-500/30 dark:data-[state=on]:text-cyan-300',
];

const MOTION_PROPS = {
  variants: {
    hidden: {
      height: 0,
      opacity: 0,
      marginBottom: 0,
    },
    visible: {
      height: 'auto',
      opacity: 1,
      marginBottom: 12,
    },
  },
  initial: 'hidden',
  transition: {
    duration: 0.3,
    ease: 'easeOut' as const,
  },
};

interface AgentChatInputProps {
  chatOpen: boolean;
  onSend?: (message: string) => void;
  className?: string;
}

function AgentChatInput({ chatOpen, onSend = async () => {}, className }: AgentChatInputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [isSending, setIsSending] = useState(false);
  const [message, setMessage] = useState<string>('');

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    try {
      setIsSending(true);
      await onSend(message);
      setMessage('');
    } catch (error) {
      console.error(error);
    } finally {
      setIsSending(false);
    }
  };

  const isDisabled = isSending || message.trim().length === 0;

  useEffect(() => {
    if (!chatOpen) return;
    // when not disabled refocus on input
    inputRef.current?.focus();
  }, [chatOpen]);

  return (
    <form
      onSubmit={handleSubmit}
      className={cn('mb-3 flex grow items-end gap-2 rounded-md pl-1 text-sm', className)}
    >
      <textarea
        autoFocus
        ref={inputRef}
        value={message}
        disabled={!chatOpen}
        placeholder="Digite uma ordem ou mensagem (Enter para enviar)..."
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!isDisabled) {
              e.currentTarget.form?.requestSubmit();
            }
          }
        }}
        className="field-sizing-content max-h-16 min-h-8 flex-1 [scrollbar-width:thin] py-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      />
      <Button
        size="icon"
        type="submit"
        disabled={isDisabled}
        variant={isDisabled ? 'secondary' : 'default'}
        title={isSending ? 'Enviando...' : 'Enviar'}
        className="self-end disabled:cursor-not-allowed"
      >
        {isSending ? <Loader className="animate-spin" /> : <SendHorizontal />}
      </Button>
    </form>
  );
}

/**
 * Configuration for which controls to display in the AgentControlBar.
 */
export interface AgentControlBarControls {
  /**
   * Whether to show the leave/disconnect button.
   * @defaultValue true
   */
  leave?: boolean;
  /**
   * Whether to show the camera toggle control.
   * @defaultValue true (if camera publish permission is granted)
   */
  camera?: boolean;
  /**
   * Whether to show the microphone toggle control.
   * @defaultValue true (if microphone publish permission is granted)
   */
  microphone?: boolean;
  /**
   * Whether to show the screen share toggle control.
   * @defaultValue true (if screen share publish permission is granted)
   */
  screenShare?: boolean;
  /**
   * Whether to show the chat toggle control.
   * @defaultValue true (if data publish permission is granted)
   */
  chat?: boolean;
}

export interface AgentControlBarProps extends UseInputControlsProps {
  /**
   * The visual style of the control bar.
   * @default 'default'
   */
  variant?: 'default' | 'outline' | 'livekit';
  /**
   * This takes an object with the following keys: `leave`, `microphone`, `screenShare`, `camera`, `chat`.
   * Each key maps to a boolean value that determines whether the control is displayed.
   *
   * @default
   * {
   *   leave: true,
   *   microphone: true,
   *   screenShare: true,
   *   camera: true,
   *   chat: true,
   * }
   */
  controls?: AgentControlBarControls;
  /**
   * Whether to save user choices.
   * @default true
   */
  saveUserChoices?: boolean;
  /**
   * Whether the agent is connected to a session.
   * @default false
   */
  isConnected?: boolean;
  /**
   * Whether the chat input interface is open.
   * @default false
   */
  isChatOpen?: boolean;
  /**
   * The callback for when the user disconnects.
   */
  onDisconnect?: () => void;
  /**
   * The callback for when the chat is opened or closed.
   */
  onIsChatOpenChange?: (open: boolean) => void;
  /**
   * The callback for when a device error occurs.
   */
  onDeviceError?: (error: { source: Track.Source; error: Error }) => void;
  /**
   * Messages to display inside the compact control bar chat drawer.
   */
  messages?: ReceivedMessage[];
  /**
   * Extra controls rendered inside the control bar button row.
   */
  extraControls?: ReactNode;
}

/**
 * A control bar specifically designed for voice assistant interfaces.
 * Provides controls for microphone, camera, screen share, chat, and disconnect.
 * Includes an expandable chat input for text-based interaction with the agent.
 *
 * @extends ComponentProps<'div'>
 *
 * @example
 * ```tsx
 * <AgentControlBar
 *   variant="livekit"
 *   isConnected={true}
 *   onDisconnect={() => handleDisconnect()}
 *   controls={{
 *     microphone: true,
 *     camera: true,
 *     screenShare: false,
 *     chat: true,
 *     leave: true,
 *   }}
 * />
 * ```
 */
export function AgentControlBar({
  variant = 'default',
  controls,
  isChatOpen = false,
  isConnected = false,
  saveUserChoices = true,
  onDisconnect,
  onDeviceError,
  onIsChatOpenChange,
  messages = [],
  extraControls,
  className,
  ...props
}: AgentControlBarProps & ComponentProps<'div'>) {
  const { send } = useChat();
  const publishPermissions = usePublishPermissions();
  const [isChatOpenUncontrolled, setIsChatOpenUncontrolled] = useState(isChatOpen);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const orderedMessagesRef = useRef<ReceivedMessage[]>([]);

  // Mantém a ordem real de conversa: evita que a transcrição finalizada do usuário
  // receba um novo streamInfo.id no fim do turno e pule para baixo da resposta do Jarvis.
  const orderedMessages = (() => {
    if (messages.length === 0) {
      orderedMessagesRef.current = [];
      return [];
    }

    const currentList = [...orderedMessagesRef.current];
    const incomingIds = new Set(messages.map((m) => m.id));

    for (const msg of messages) {
      const existingIdx = currentList.findIndex((item) => item.id === msg.id);
      if (existingIdx !== -1) {
        currentList[existingIdx] = msg;
        continue;
      }

      const isUser = msg.from?.isLocal === true;
      // Verifica se uma mensagem parcial do mesmo autor acabou de trocar de streamInfo.id ao finalizar
      const replacedIdx = currentList.findIndex(
        (item) => (item.from?.isLocal === true) === isUser && !incomingIds.has(item.id)
      );
      if (replacedIdx !== -1) {
        currentList[replacedIdx] = msg;
        continue;
      }

      currentList.push(msg);
    }

    // Remove itens antigos que não existem mais e não foram substituídos
    const finalFiltered = currentList.filter((item) => incomingIds.has(item.id));
    orderedMessagesRef.current = finalFiltered;
    return finalFiltered;
  })();

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [orderedMessages, isChatOpen, isChatOpenUncontrolled]);
  const {
    micTrackRef, // Sync'ed with hook
    cameraToggle,
    microphoneToggle,
    screenShareToggle,
    handleAudioDeviceChange,
    handleVideoDeviceChange,
    handleMicrophoneDeviceSelectError,
    handleCameraDeviceSelectError,
  } = useInputControls({ onDeviceError, saveUserChoices });

  // --- Alterna visibilidade ao clicar fora dos painéis (ao redor do orb) ---
  const [isVisible, setIsVisible] = useState(true);
  const [isLocked, setIsLocked] = useState(false); // Trava a barra sempre visível quando ativado

  useEffect(() => {
    const handleToggleBar = () => {
      if (isLocked) return;
      setIsVisible((prev) => !prev);
    };

    window.addEventListener('jarvis:toggle-control-bar', handleToggleBar);
    return () => {
      window.removeEventListener('jarvis:toggle-control-bar', handleToggleBar);
    };
  }, [isLocked]);

  const handleSendMessage = async (message: string) => {
    await send(message);
  };

  const visibleControls = {
    leave: controls?.leave ?? true,
    microphone: controls?.microphone ?? publishPermissions.microphone,
    screenShare: controls?.screenShare ?? publishPermissions.screenShare,
    camera: controls?.camera ?? publishPermissions.camera,
    chat: controls?.chat ?? publishPermissions.data,
  };

  const isEmpty = Object.values(visibleControls).every((value) => !value);

  if (isEmpty) {
    console.warn('AgentControlBar: `visibleControls` contains only false values.');
    return null;
  }

  return (
    <motion.div
      data-control-bar="true"
      initial={false}
      animate={{
        y: isVisible || isChatOpen || isChatOpenUncontrolled || isLocked ? 0 : 20,
        opacity: isVisible || isChatOpen || isChatOpenUncontrolled || isLocked ? 1 : 0,
      }}
      transition={{ duration: 0.35, ease: 'easeInOut' }}
      className={cn(
        'relative z-50 mx-auto w-fit min-w-[300px]',
        !isVisible &&
          !isChatOpen &&
          !isChatOpenUncontrolled &&
          !isLocked &&
          'pointer-events-none transition-all'
      )}
    >
      <div
        aria-label="Controles do assistente de voz"
        className={cn(
          'relative flex flex-col border border-cyan-400/30 bg-black/80 p-3 backdrop-blur-2xl transition-all duration-200',
          'shadow-[0_0_20px_rgba(6,182,212,0.18)] shadow-[0_8px_32px_rgba(0,0,0,0.6)] ring-1 shadow-cyan-950/40 ring-cyan-500/20',
          variant === 'livekit' ? 'rounded-[31px]' : 'rounded-xl',
          className
        )}
        {...props}
      >
        {/* Visual de linhas holográficas nos cantos superiores */}
        <div className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/60 to-transparent" />
        <div className="pointer-events-none absolute -top-1 left-1/2 h-1.5 w-16 -translate-x-1/2 rounded-full bg-cyan-400/40 blur-xs" />
        <motion.div
          {...MOTION_PROPS}
          inert={!(isChatOpen || isChatOpenUncontrolled)}
          animate={isChatOpen || isChatOpenUncontrolled ? 'visible' : 'hidden'}
          className="border-input/50 flex w-full max-w-[340px] flex-col overflow-hidden border-b"
        >
          {orderedMessages.length > 0 && (
            <div
              ref={chatScrollRef}
              onPointerDown={(e) => e.stopPropagation()}
              className="mb-2 flex max-h-36 w-full flex-col gap-1.5 overflow-y-auto px-1 pt-1 [scrollbar-width:thin]"
            >
              {orderedMessages.map((msg) => {
                const isUser = msg.from?.isLocal === true;
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      'max-w-[88%] rounded-2xl px-2.5 py-1.5 text-xs leading-snug break-words',
                      isUser
                        ? 'ml-auto border border-cyan-400/35 bg-cyan-500/25 text-cyan-50'
                        : 'mr-auto border border-white/10 bg-white/5 text-white/90'
                    )}
                  >
                    {msg.message}
                  </div>
                );
              })}
            </div>
          )}
          <AgentChatInput
            chatOpen={isChatOpen || isChatOpenUncontrolled}
            onSend={handleSendMessage}
            className={cn(variant === 'livekit' && '[&_button]:rounded-full')}
          />
        </motion.div>

        <div className="flex gap-1">
          <div className="flex grow items-center gap-1">
            {/* Botão Discreto de Trava (Pin) */}
            <button
              onClick={() => setIsLocked(!isLocked)}
              className={cn(
                'mr-2 rounded-full p-2 transition-all duration-300',
                isLocked
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-white/40 hover:bg-white/5 hover:text-white/60'
              )}
              title={isLocked ? 'Auto-hide desativado' : 'Ativar auto-hide'}
            >
              <motion.div
                animate={{ rotate: isLocked ? 45 : 0 }}
                transition={{ type: 'spring', stiffness: 300 }}
              >
                <Pin className="size-4" />
              </motion.div>
            </button>

            {/* Toggle Microphone */}
            {visibleControls.microphone && (
              <AgentTrackControl
                variant={variant === 'outline' ? 'outline' : 'default'}
                kind="audioinput"
                aria-label="Alternar microfone"
                source={Track.Source.Microphone}
                pressed={microphoneToggle.enabled}
                disabled={microphoneToggle.pending}
                audioTrack={micTrackRef}
                onPressedChange={microphoneToggle.toggle}
                onActiveDeviceChange={handleAudioDeviceChange}
                onMediaDeviceError={handleMicrophoneDeviceSelectError}
                className={cn(
                  variant === 'livekit' && [
                    TOGGLE_VARIANT_1,
                    'rounded-full [&_button:first-child]:rounded-l-full [&_button:last-child]:rounded-r-full',
                  ]
                )}
              />
            )}

            {/* Toggle Camera */}
            {visibleControls.camera && (
              <AgentTrackControl
                variant={variant === 'outline' ? 'outline' : 'default'}
                kind="videoinput"
                aria-label="Alternar câmera"
                source={Track.Source.Camera}
                pressed={cameraToggle.enabled}
                pending={cameraToggle.pending}
                disabled={cameraToggle.pending}
                onPressedChange={cameraToggle.toggle}
                onMediaDeviceError={handleCameraDeviceSelectError}
                onActiveDeviceChange={handleVideoDeviceChange}
                className={cn(
                  variant === 'livekit' && [
                    TOGGLE_VARIANT_1,
                    'rounded-full [&_button:first-child]:rounded-l-full [&_button:last-child]:rounded-r-full',
                  ]
                )}
              />
            )}

            {/* Toggle Screen Share */}
            {visibleControls.screenShare && (
              <AgentTrackToggle
                variant={variant === 'outline' ? 'outline' : 'default'}
                aria-label="Alternar compartilhamento de tela"
                source={Track.Source.ScreenShare}
                pressed={screenShareToggle.enabled}
                disabled={screenShareToggle.pending}
                onPressedChange={screenShareToggle.toggle}
                className={cn(variant === 'livekit' && [TOGGLE_VARIANT_2, 'rounded-full'])}
              />
            )}

            {/* Toggle Transcript */}
            {visibleControls.chat && (
              <Toggle
                variant={variant === 'outline' ? 'outline' : 'default'}
                pressed={isChatOpen || isChatOpenUncontrolled}
                aria-label="Alternar transcrição"
                onPressedChange={(state: boolean) => {
                  if (!onIsChatOpenChange) setIsChatOpenUncontrolled(state);
                  else onIsChatOpenChange(state);
                }}
                className={agentTrackToggleVariants({
                  variant: variant === 'outline' ? 'outline' : 'default',
                  className: cn(variant === 'livekit' && [TOGGLE_VARIANT_2, 'rounded-full']),
                })}
              >
                <MessageSquareTextIcon />
              </Toggle>
            )}

            {extraControls}
          </div>

          {/* Controles da Janela Desktop (Minimizar e Maximizar/Restaurar) */}
          {typeof window !== 'undefined' &&
            Boolean(
              (window as unknown as { jarvisDesktop?: { minimizeWindow?: () => void } }).jarvisDesktop
                ?.minimizeWindow
            ) && (
              <div className="flex items-center gap-1" data-no-drag="true">
                <button
                  type="button"
                  title="Minimizar janela do Jarvis"
                  aria-label="Minimizar janela do Jarvis"
                  onClick={() => {
                    (
                      window as unknown as { jarvisDesktop?: { minimizeWindow?: () => void } }
                    ).jarvisDesktop?.minimizeWindow?.();
                  }}
                  className="inline-flex size-9 items-center justify-center rounded-full border border-cyan-500/25 bg-cyan-500/10 text-cyan-200/85 hover:border-cyan-400/50 hover:bg-cyan-500/20 hover:text-cyan-100 transition cursor-pointer"
                >
                  <Minus className="size-4" />
                </button>
                <WindowMaximizeButton />
              </div>
            )}

          {/* Disconnect & Full System Shutdown */}
          {visibleControls.leave && (
            <AgentDisconnectButton
              variant="outline"
              size="icon"
              title="Desligar e fechar o Jarvis"
              aria-label="Desligar e fechar o Jarvis"
              icon={<Power className="size-4" />}
              disabled={!isConnected}
              onClick={async (e) => {
                e?.stopPropagation?.();
                (window as unknown as { __jarvisShutDown?: boolean }).__jarvisShutDown = true;
                try {
                  await fetch('/api/shutdown', { method: 'POST' });
                } catch {}
                try {
                  onDisconnect?.();
                } catch {}
                if (
                  typeof window !== 'undefined' &&
                  (window as unknown as { jarvisDesktop?: { closeWindow: () => void } }).jarvisDesktop?.closeWindow
                ) {
                  (window as unknown as { jarvisDesktop: { closeWindow: () => void } }).jarvisDesktop.closeWindow();
                } else {
                  window.close();
                }
              }}
              className="size-9 rounded-full border-red-500/30 bg-red-500/15 text-red-400 hover:border-red-500/60 hover:bg-red-500/30 hover:text-red-200 focus:bg-red-500/30 shadow-none"
            >
              {null}
            </AgentDisconnectButton>
          )}
        </div>
      </div>
    </motion.div>
  );
}

function WindowMaximizeButton() {
  const [isMaximized, setIsMaximized] = useState(false);

  const handleToggle = async () => {
    const api = (
      window as unknown as {
        jarvisDesktop?: { toggleMaximizeWindow?: () => Promise<boolean> };
      }
    ).jarvisDesktop;
    if (!api?.toggleMaximizeWindow) return;
    try {
      const next = await api.toggleMaximizeWindow();
      setIsMaximized(Boolean(next));
    } catch {}
  };

  return (
    <button
      type="button"
      title={isMaximized ? 'Restaurar tamanho da janela' : 'Maximizar janela do Jarvis'}
      aria-label={isMaximized ? 'Restaurar tamanho da janela' : 'Maximizar janela do Jarvis'}
      onClick={handleToggle}
      className="inline-flex size-9 items-center justify-center rounded-full border border-cyan-500/25 bg-cyan-500/10 text-cyan-200/85 hover:border-cyan-400/50 hover:bg-cyan-500/20 hover:text-cyan-100 transition cursor-pointer"
    >
      {isMaximized ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
    </button>
  );
}
