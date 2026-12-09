'use client';

import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import { RoomEvent, Track } from 'livekit-client';
import {
  Bot,
  FileText,
  Loader,
  Maximize2,
  MessageSquareTextIcon,
  Minimize2,
  Minus,
  Paperclip,
  Pin,
  Plus,
  Power,
  Search,
  SendHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { type ReceivedMessage, useChat, useRoomContext } from '@livekit/components-react';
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
import {
  type CustomAgentRecord,
  MAESTRO_OPTION,
  type SpecialistCatalogItem,
  type SpecialistModelMode,
  getSpecialistById,
  mergeSpecialistsWithCustom,
} from '@/lib/specialists-catalog';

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

export interface ChatAttachmentItem {
  id: string;
  file: File;
  name: string;
  mimeType: string;
  size: number;
  previewUrl?: string;
  isImage: boolean;
}

interface LocalChatBubble {
  id: string;
  timestamp: number;
  text: string;
  targetAgentName?: string;
  attachments: Array<{
    id: string;
    name: string;
    isImage: boolean;
    previewUrl?: string;
  }>;
}

interface SpecialistReplyBubble {
  id: string;
  timestamp: number;
  agenteId: string;
  agenteNome: string;
  cor: string;
  modoEfetivo: string;
  modeloUsado: string;
  cadeia: string[];
  resposta: string;
  ok: boolean;
}

interface SavedHistoryItem {
  id: string;
  role: 'user' | 'assistant' | 'specialist';
  text: string;
  timestamp: number;
  agentId?: string;
  agentName?: string;
  cor?: string;
  modoEfetivo?: string;
  modeloUsado?: string;
  cadeia?: string[];
  attachments?: Array<{ id: string; name: string; isImage: boolean }>;
}

const IMAGE_FILE_REGEX = /\.(png|jpe?g|webp|gif|bmp)$/i;
const MAX_CHAT_ATTACHMENTS = 5;

interface AgentChatInputProps {
  chatOpen: boolean;
  onSend?: (message: string, attachments: ChatAttachmentItem[]) => Promise<void> | void;
  placeholder?: string;
  className?: string;
}

function AgentChatInput({
  chatOpen,
  onSend = async () => {},
  placeholder,
  className,
}: AgentChatInputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isSending, setIsSending] = useState(false);
  const [message, setMessage] = useState<string>('');
  const [attachments, setAttachments] = useState<ChatAttachmentItem[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const addFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    setUploadError(null);
    setAttachments((prev) => {
      const remaining = Math.max(0, MAX_CHAT_ATTACHMENTS - prev.length);
      if (remaining === 0) {
        setUploadError(`Máximo de ${MAX_CHAT_ATTACHMENTS} anexos por mensagem.`);
        return prev;
      }
      const nextItems: ChatAttachmentItem[] = incoming.slice(0, remaining).map((file, idx) => {
        const isImage = file.type.startsWith('image/') || IMAGE_FILE_REGEX.test(file.name);
        return {
          id: `att-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          name: file.name || `arquivo-${idx + 1}`,
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          isImage,
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        };
      });
      if (incoming.length > remaining) {
        setUploadError(`Máximo de ${MAX_CHAT_ATTACHMENTS} anexos por mensagem.`);
      }
      return [...prev, ...nextItems];
    });
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSending || (message.trim().length === 0 && attachments.length === 0)) return;

    try {
      setIsSending(true);
      setUploadError(null);
      await onSend(message, attachments);
      setMessage('');
      setAttachments([]);
    } catch (error) {
      console.error(error);
      setUploadError(error instanceof Error ? error.message : 'Não foi possível enviar o anexo.');
    } finally {
      setIsSending(false);
    }
  };

  const isDisabled = isSending || (message.trim().length === 0 && attachments.length === 0);

  useEffect(() => {
    if (!chatOpen) return;
    // when not disabled refocus on input
    inputRef.current?.focus();
  }, [chatOpen]);

  return (
    <form
      onSubmit={handleSubmit}
      onDragOver={(e) => {
        if (!chatOpen) return;
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDraggingOver(false);
      }}
      onDrop={(e) => {
        if (!chatOpen) return;
        e.preventDefault();
        setIsDraggingOver(false);
        if (e.dataTransfer?.files?.length) {
          addFiles(e.dataTransfer.files);
        }
      }}
      className={cn(
        'mb-3 flex w-full min-w-0 grow flex-col gap-2 rounded-md pl-1 text-sm transition-colors',
        isDraggingOver && 'border border-dashed border-cyan-400/70 bg-cyan-500/10 p-1.5',
        className
      )}
    >
      {attachments.length > 0 && (
        <div
          data-no-drag="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="flex flex-wrap gap-1.5 px-1 pt-1"
        >
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex max-w-[170px] items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-950/60 px-2 py-1 text-[11px] text-cyan-100"
            >
              {att.isImage && att.previewUrl ? (
                <img
                  src={att.previewUrl}
                  alt={att.name}
                  className="size-6 shrink-0 rounded object-cover"
                />
              ) : (
                <FileText className="size-3.5 shrink-0 text-cyan-300" />
              )}
              <span className="truncate" title={att.name}>
                {att.name}
              </span>
              <button
                type="button"
                data-no-drag="true"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => removeAttachment(att.id)}
                title="Remover anexo"
                className="ml-0.5 rounded-full p-0.5 text-cyan-300/80 transition hover:bg-white/10 hover:text-white"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {uploadError && (
        <div className="px-1 text-[11px] text-rose-300" role="alert">
          {uploadError}
        </div>
      )}

      <div className="flex w-full min-w-0 items-end gap-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          data-no-drag="true"
          accept="image/*,.pdf,.doc,.docx,.txt,.md,.csv,.json,.xls,.xlsx,.py,.ts,.tsx,.js,.html,.xml,.log"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              addFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />
        <Button
          size="icon"
          type="button"
          variant="secondary"
          disabled={!chatOpen || isSending}
          data-no-drag="true"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => fileInputRef.current?.click()}
          title="Anexar imagem, PDF ou arquivo (ou cole print com Ctrl+V)"
          aria-label="Anexar imagem ou arquivo"
          className="size-8 shrink-0 self-end rounded-full border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/30 hover:text-white"
        >
          <Plus className="size-4" />
        </Button>
        <textarea
          autoFocus
          ref={inputRef}
          value={message}
          disabled={!chatOpen}
          data-no-drag="true"
          placeholder={
            attachments.length > 0
              ? 'Pergunte sobre o anexo ou pressione Enter...'
              : placeholder || 'Digite uma ordem ou mensagem (Ctrl+V cola print)...'
          }
          onChange={(e) => setMessage(e.target.value)}
          onPaste={(e) => {
            const items = Array.from(e.clipboardData?.items || []);
            const pastedFiles: File[] = [];
            for (const item of items) {
              if (item.kind === 'file') {
                const file = item.getAsFile();
                if (file) {
                  if (!file.name || file.name === 'image.png') {
                    const ext = (file.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
                    pastedFiles.push(
                      new File([file], `print-${Date.now()}.${ext || 'png'}`, {
                        type: file.type || 'image/png',
                      })
                    );
                  } else {
                    pastedFiles.push(file);
                  }
                }
              }
            }
            if (pastedFiles.length > 0) {
              e.preventDefault();
              addFiles(pastedFiles);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (!isDisabled) {
                e.currentTarget.form?.requestSubmit();
              }
            }
          }}
          className="field-sizing-content max-h-16 min-h-8 flex-1 py-2 [scrollbar-width:thin] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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
      </div>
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
  const room = useRoomContext();
  const publishPermissions = usePublishPermissions();
  const [isChatOpenUncontrolled, setIsChatOpenUncontrolled] = useState(isChatOpen);
  const [selectedAgent, setSelectedAgent] = useState<string>('geral');
  const [activeVoiceLabel, setActiveVoiceLabel] = useState<string>('');
  const [modelMode, setModelMode] = useState<SpecialistModelMode>('auto');
  const [specialistBusy, setSpecialistBusy] = useState<string | null>(null);
  const [localAttachmentBubbles, setLocalAttachmentBubbles] = useState<LocalChatBubble[]>([]);
  const [specialistBubbles, setSpecialistBubbles] = useState<SpecialistReplyBubble[]>([]);
  const [customAgents, setCustomAgents] = useState<CustomAgentRecord[]>([]);
  const [savedHistoryItems, setSavedHistoryItems] = useState<SavedHistoryItem[]>([]);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const createdPreviewUrlsRef = useRef<string[]>([]);
  const persistedTextMapRef = useRef<Map<string, string>>(new Map());
  const pendingPersistTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const quickNotesHistoryPrivateRef = useRef(false);
  const quickNotesHistoryAwaitingAssistantRef = useRef(false);
  const quickNotesHistoryAssistantSeenRef = useRef(false);
  const quickNotesPrivateEntryIdsRef = useRef(new Set<string>());
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const orderedMessagesRef = useRef<ReceivedMessage[]>([]);

  const specialistOptions: SpecialistCatalogItem[] = mergeSpecialistsWithCustom(customAgents, true);

  const shouldSuppressHistoryEntry = (entry: SavedHistoryItem) => {
    if (quickNotesPrivateEntryIdsRef.current.has(entry.id)) return true;
    if (quickNotesHistoryPrivateRef.current) {
      if (entry.id) quickNotesPrivateEntryIdsRef.current.add(entry.id);
      if (entry.role !== 'user' && entry.id) {
        quickNotesHistoryAssistantSeenRef.current = true;
        if (quickNotesHistoryAwaitingAssistantRef.current) {
          quickNotesHistoryPrivateRef.current = false;
          quickNotesHistoryAwaitingAssistantRef.current = false;
        }
      }
      return true;
    }
    if (quickNotesHistoryAwaitingAssistantRef.current) {
      if (entry.role === 'user') return true;
      quickNotesPrivateEntryIdsRef.current.add(entry.id);
      quickNotesHistoryAwaitingAssistantRef.current = false;
      quickNotesHistoryPrivateRef.current = false;
      return true;
    }
    return false;
  };

  const persistHistoryEntry = (entry: SavedHistoryItem, immediate = true) => {
    if (shouldSuppressHistoryEntry(entry)) return;
    const cleanText = String(entry.text || '').trim();
    if (!entry.id || (!cleanText && (!entry.attachments || entry.attachments.length === 0))) return;
    if (persistedTextMapRef.current.get(entry.id) === cleanText) return;

    const existingTimer = pendingPersistTimersRef.current.get(entry.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      pendingPersistTimersRef.current.delete(entry.id);
    }

    const flush = () => {
      pendingPersistTimersRef.current.delete(entry.id);
      if (shouldSuppressHistoryEntry(entry)) return;
      if (persistedTextMapRef.current.get(entry.id) === cleanText) return;
      persistedTextMapRef.current.set(entry.id, cleanText);
      fetch('/api/chat-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...entry, text: cleanText }),
      }).catch(() => {});
    };

    if (immediate) {
      flush();
      return;
    }

    const timer = setTimeout(flush, 450);
    pendingPersistTimersRef.current.set(entry.id, timer);
  };

  useEffect(() => {
    const endPrivateNotesHistory = () => {
      quickNotesHistoryPrivateRef.current = false;
      quickNotesHistoryAwaitingAssistantRef.current = false;
      quickNotesHistoryAssistantSeenRef.current = false;
    };
    window.addEventListener('jarvis:quick-notes-history-private-end', endPrivateNotesHistory);
    return () => {
      window.removeEventListener('jarvis:quick-notes-history-private-end', endPrivateNotesHistory);
    };
  }, []);

  useEffect(() => {
    const loadSpecialistsCatalog = async () => {
      try {
        const res = await fetch('/api/specialists', { cache: 'no-store' });
        const data = await res.json();
        if (res.ok && data?.ok && Array.isArray(data.customAgents)) {
          setCustomAgents(data.customAgents as CustomAgentRecord[]);
        }
      } catch {}
    };
    const loadSavedHistory = async () => {
      try {
        const res = await fetch('/api/chat-history', { cache: 'no-store' });
        const data = await res.json();
        if (res.ok && data?.ok && Array.isArray(data.items)) {
          const items = data.items as SavedHistoryItem[];
          for (const it of items) {
            if (it?.id) persistedTextMapRef.current.set(it.id, String(it.text || '').trim());
          }
          setSavedHistoryItems(items);
        }
      } catch {}
    };
    void loadSpecialistsCatalog();
    void loadSavedHistory();

    const handleSpecUpdated = () => {
      void loadSpecialistsCatalog();
    };
    window.addEventListener('jarvis:specialists-updated', handleSpecUpdated);
    return () => {
      window.removeEventListener('jarvis:specialists-updated', handleSpecUpdated);
    };
  }, []);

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
    for (const msg of orderedMessages) {
      const txt = String(msg.message || '').trim();
      if (!msg.id || !txt || persistedTextMapRef.current.get(msg.id) === txt) continue;
      const isUser = msg.from?.isLocal === true;
      if (orderedMessages.length > 1 || isUser || txt.length > 0) {
        persistHistoryEntry(
          {
            id: msg.id,
            role: isUser ? 'user' : 'assistant',
            text: txt,
            timestamp: msg.timestamp,
          },
          false
        );
      }
    }
  }, [orderedMessages]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [
    orderedMessages,
    localAttachmentBubbles,
    specialistBubbles,
    savedHistoryItems,
    specialistBusy,
    isChatOpen,
    isChatOpenUncontrolled,
  ]);

  useEffect(() => {
    const handleSpecialistData = (
      payload: Uint8Array,
      _participant?: unknown,
      _kind?: unknown,
      topic?: string
    ) => {
      if (topic === 'jarvis.workspace') {
        try {
          const data = JSON.parse(new TextDecoder().decode(payload)) as {
            type?: string;
            action?: string;
          };
          if (data.type === 'jarvis_quick_note') {
            if (
              ['prepare', 'capture', 'save', 'history_private_start'].includes(
                String(data.action || '')
              )
            ) {
              quickNotesHistoryPrivateRef.current = true;
              quickNotesHistoryAwaitingAssistantRef.current = false;
              quickNotesHistoryAssistantSeenRef.current = false;
            } else if (data.action === 'history_private_end') {
              if (quickNotesHistoryAssistantSeenRef.current) {
                quickNotesHistoryPrivateRef.current = false;
                quickNotesHistoryAwaitingAssistantRef.current = false;
              } else {
                quickNotesHistoryAwaitingAssistantRef.current = true;
              }
            } else if (data.action === 'cancel') {
              quickNotesHistoryPrivateRef.current = false;
              quickNotesHistoryAwaitingAssistantRef.current = false;
              quickNotesHistoryAssistantSeenRef.current = false;
            }
          }
        } catch {
          // Ignore unrelated workspace packets.
        }
        return;
      }
      if (topic === 'jarvis.active_agent') {
        try {
          const data = JSON.parse(new TextDecoder().decode(payload)) as {
            type?: string;
            agente_id?: string;
            voz?: string;
          };
          if (data.type !== 'jarvis_active_agent') return;
          const nextId = String(data.agente_id || 'geral');
          setSelectedAgent(nextId);
          setActiveVoiceLabel(String(data.voz || ''));
          setSpecialistBusy(null);
        } catch {
          // ignore invalid packet
        }
        return;
      }
      if (topic !== 'jarvis.specialist_reply') return;
      try {
        const data = JSON.parse(new TextDecoder().decode(payload)) as {
          type?: string;
          id?: string;
          agente_id?: string;
          agente_nome?: string;
          cor?: string;
          modo_efetivo?: string;
          modelo_usado?: string;
          cadeia?: string[];
          resposta?: string;
          ok?: boolean;
        };
        if (data.type !== 'jarvis_specialist_reply' || !data.resposta) return;
        const opt = getSpecialistById(String(data.agente_id || 'geral'), specialistOptions);
        const replyItem: SpecialistReplyBubble = {
          id: String(data.id || `sp-${Date.now()}`),
          timestamp: Date.now(),
          agenteId: String(data.agente_id || opt.id),
          agenteNome: String(data.agente_nome || opt.shortLabel),
          cor: String(data.cor || 'cyan'),
          modoEfetivo: String(data.modo_efetivo || 'rapido'),
          modeloUsado: String(data.modelo_usado || ''),
          cadeia: Array.isArray(data.cadeia) ? data.cadeia : [],
          resposta: String(data.resposta),
          ok: Boolean(data.ok ?? true),
        };
        setSpecialistBubbles((prev) => [...prev, replyItem]);
        persistHistoryEntry({
          id: replyItem.id,
          role: 'specialist',
          text: replyItem.resposta,
          timestamp: replyItem.timestamp,
          agentId: replyItem.agenteId,
          agentName: replyItem.agenteNome,
          cor: replyItem.cor,
          modoEfetivo: replyItem.modoEfetivo,
          modeloUsado: replyItem.modeloUsado,
          cadeia: replyItem.cadeia,
        });
        setSpecialistBusy(null);
      } catch {
        // ignore invalid packet
      }
    };

    room.on(RoomEvent.DataReceived, handleSpecialistData);
    return () => {
      room.off(RoomEvent.DataReceived, handleSpecialistData);
    };
  }, [room]);

  useEffect(() => {
    const handleUiAgentSync = (ev: Event) => {
      const custom = ev as CustomEvent<{ agentId?: string; voiceName?: string }>;
      if (!custom.detail?.agentId) return;
      const nextId = String(custom.detail.agentId);
      const nextOpt = getSpecialistById(nextId, mergeSpecialistsWithCustom(customAgents, true));
      setSelectedAgent(nextId);
      setActiveVoiceLabel(
        nextId === 'geral' ? '' : String(custom.detail.voiceName || nextOpt.voiceName)
      );
      setSpecialistBusy(null);
    };
    window.addEventListener('jarvis:active-agent-ui', handleUiAgentSync);
    return () => {
      window.removeEventListener('jarvis:active-agent-ui', handleUiAgentSync);
    };
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of pendingPersistTimersRef.current.values()) {
        clearTimeout(timer);
      }
      pendingPersistTimersRef.current.clear();
      for (const url of createdPreviewUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      createdPreviewUrlsRef.current = [];
    };
  }, []);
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

  const handleSendMessage = async (message: string, attachments: ChatAttachmentItem[] = []) => {
    const trimmed = message.trim();

    if (selectedAgent === 'geral' && attachments.length === 0) {
      await send(message);
      return;
    }

    let uploadedFiles: Array<Record<string, unknown>> = [];
    if (attachments.length > 0) {
      const formData = new FormData();
      for (const att of attachments) {
        formData.append('files', att.file, att.name);
      }

      const response = await fetch('/api/chat-attachment', {
        method: 'POST',
        body: formData,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result?.error || 'Falha ao enviar os arquivos para o servidor.');
      }

      uploadedFiles = Array.isArray(result?.files) ? result.files : [];
      if (uploadedFiles.length === 0) {
        throw new Error('Nenhum arquivo válido foi salvo.');
      }

      for (const att of attachments) {
        if (att.previewUrl) {
          createdPreviewUrlsRef.current.push(att.previewUrl);
        }
      }
    }

    const activeSpec = getSpecialistById(selectedAgent, specialistOptions);
    const bubble: LocalChatBubble = {
      id: `local-att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      text: trimmed,
      targetAgentName: selectedAgent !== 'geral' ? activeSpec.shortLabel : undefined,
      attachments: attachments.map((att) => ({
        id: att.id,
        name: att.name,
        isImage: att.isImage,
        previewUrl: att.previewUrl,
      })),
    };
    setLocalAttachmentBubbles((prev) => [...prev, bubble]);
    persistHistoryEntry({
      id: bubble.id,
      role: 'user',
      text: bubble.text,
      timestamp: bubble.timestamp,
      agentName: bubble.targetAgentName,
      attachments: attachments.map((att) => ({
        id: att.id,
        name: att.name,
        isImage: att.isImage,
      })),
    });

    if (selectedAgent !== 'geral') {
      setSpecialistBusy(activeSpec.shortLabel);
      const payload = JSON.stringify({
        type: 'jarvis_chat_specialist',
        agente: selectedAgent,
        modo_modelo: modelMode,
        mensagem: trimmed,
        anexos: uploadedFiles,
      });
      await room.localParticipant.publishData(new TextEncoder().encode(payload), {
        reliable: true,
        topic: 'jarvis.chat_specialist',
      });
      return;
    }

    const payload = JSON.stringify({
      type: 'jarvis_chat_attachment',
      agente: selectedAgent,
      modo_modelo: modelMode,
      mensagem: trimmed,
      anexos: uploadedFiles,
    });
    await room.localParticipant.publishData(new TextEncoder().encode(payload), {
      reliable: true,
      topic: 'jarvis.chat_attachment',
    });
  };

  const liveIds = new Set<string>([
    ...orderedMessages.map((m) => m.id),
    ...localAttachmentBubbles.map((b) => b.id),
    ...specialistBubbles.map((s) => s.id),
  ]);
  const queryNorm = chatSearchQuery.trim().toLowerCase();

  const timelineItems = [
    ...savedHistoryItems
      .filter((item) => !liveIds.has(item.id))
      .map((item) => ({
        kind: 'history' as const,
        timestamp: item.timestamp,
        item,
      })),
    ...orderedMessages.map((msg) => ({
      kind: 'livekit' as const,
      timestamp: msg.timestamp,
      msg,
    })),
    ...localAttachmentBubbles.map((bubble) => ({
      kind: 'local_attachment' as const,
      timestamp: bubble.timestamp,
      bubble,
    })),
    ...specialistBubbles.map((reply) => ({
      kind: 'specialist_reply' as const,
      timestamp: reply.timestamp,
      reply,
    })),
  ]
    .filter((entry) => {
      if (!queryNorm) return true;
      if (entry.kind === 'history') {
        return (
          entry.item.text.toLowerCase().includes(queryNorm) ||
          (entry.item.agentName || '').toLowerCase().includes(queryNorm)
        );
      }
      if (entry.kind === 'local_attachment') {
        return entry.bubble.text.toLowerCase().includes(queryNorm);
      }
      if (entry.kind === 'specialist_reply') {
        return (
          entry.reply.resposta.toLowerCase().includes(queryNorm) ||
          entry.reply.agenteNome.toLowerCase().includes(queryNorm)
        );
      }
      return String(entry.msg.message || '')
        .toLowerCase()
        .includes(queryNorm);
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  const handleClearChatHistory = async () => {
    try {
      await fetch('/api/chat-history', { method: 'DELETE' });
    } catch {}
    for (const timer of pendingPersistTimersRef.current.values()) {
      clearTimeout(timer);
    }
    pendingPersistTimersRef.current.clear();
    persistedTextMapRef.current.clear();
    setSavedHistoryItems([]);
    setLocalAttachmentBubbles([]);
    setSpecialistBubbles([]);
  };

  const activeSpecialist = getSpecialistById(selectedAgent, specialistOptions) ?? MAESTRO_OPTION;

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
        'relative z-50 mx-auto w-fit max-w-full min-w-[300px]',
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
          className="border-input/50 flex w-full min-w-0 flex-col overflow-hidden border-b"
        >
          {/* Seletor de Agente Especialista + Nível de Inteligência (Auto / Rápido / Profundo) */}
          <div
            data-no-drag="true"
            onPointerDown={(e) => e.stopPropagation()}
            className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/20 bg-white/[0.03] px-2.5 py-1.5"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span className={cn('size-2 shrink-0 rounded-full', activeSpecialist.dotClass)} />
              <Bot className="size-3.5 shrink-0 text-cyan-300/80" />
              <select
                value={selectedAgent}
                data-no-drag="true"
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const nextAgent = e.target.value;
                  const nextOpt = getSpecialistById(nextAgent, specialistOptions);
                  setSelectedAgent(nextAgent);
                  setActiveVoiceLabel(nextAgent === 'geral' ? '' : nextOpt.voiceName);
                  setSpecialistBusy(null);
                  window.dispatchEvent(
                    new CustomEvent('jarvis:active-agent-ui', {
                      detail: {
                        agentId: nextAgent,
                        voiceName: nextAgent === 'geral' ? '' : nextOpt.voiceName,
                      },
                    })
                  );
                  const payload = JSON.stringify({
                    type: 'jarvis_set_active_agent',
                    agente_id: nextAgent,
                  });
                  room.localParticipant
                    .publishData(new TextEncoder().encode(payload), {
                      reliable: true,
                      topic: 'jarvis.active_agent',
                    })
                    .catch(() => {});
                }}
                title={activeSpecialist.description}
                aria-label="Selecionar Agente Especialista"
                className="max-w-[205px] cursor-pointer truncate rounded-md bg-transparent text-xs font-medium text-cyan-100 focus:outline-none [&_option]:bg-zinc-950 [&_option]:text-white"
              >
                {specialistOptions.map((agentOpt) => (
                  <option key={agentOpt.id} value={agentOpt.id}>
                    {agentOpt.label}
                  </option>
                ))}
              </select>
              {selectedAgent !== 'geral' && (
                <span
                  className="hidden shrink-0 rounded-full border border-white/15 bg-black/40 px-1.5 py-0.5 text-[10px] text-white/75 sm:inline-block"
                  title="Voz Gemini ativa para este especialista"
                >
                  Voz: {activeVoiceLabel || activeSpecialist.voiceName}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <div
                data-no-drag="true"
                onPointerDown={(e) => e.stopPropagation()}
                className="flex items-center gap-0.5 rounded-full border border-white/10 bg-black/50 p-0.5 text-[10px]"
                title="Nível de raciocínio do especialista: Auto (padrão por área), Rápido (Flash) ou Profundo (Pro)"
              >
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'rapido', label: 'Rápido' },
                    { id: 'profundo', label: 'Profundo' },
                  ] as const
                ).map((tier) => (
                  <button
                    key={tier.id}
                    type="button"
                    data-no-drag="true"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => setModelMode(tier.id)}
                    className={cn(
                      'cursor-pointer rounded-full px-2 py-0.5 font-medium transition-colors',
                      modelMode === tier.id
                        ? 'bg-cyan-500/30 text-cyan-100'
                        : 'text-white/55 hover:text-white/90'
                    )}
                  >
                    {tier.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-no-drag="true"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setChatSearchOpen((v) => !v);
                  if (chatSearchOpen) setChatSearchQuery('');
                }}
                title="Buscar no histórico do chat"
                className={cn(
                  'inline-flex size-6 cursor-pointer items-center justify-center rounded-full border transition',
                  chatSearchOpen
                    ? 'border-cyan-400/50 bg-cyan-500/25 text-cyan-100'
                    : 'border-white/10 bg-black/40 text-white/60 hover:text-white'
                )}
              >
                <Search className="size-3" />
              </button>

              {timelineItems.length > 0 && (
                <button
                  type="button"
                  data-no-drag="true"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => void handleClearChatHistory()}
                  title="Limpar histórico salvo do chat"
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-black/40 text-white/60 transition hover:border-rose-400/40 hover:bg-rose-500/20 hover:text-rose-200"
                >
                  <Trash2 className="size-3" />
                </button>
              )}
            </div>
          </div>

          {chatSearchOpen && (
            <div
              data-no-drag="true"
              onPointerDown={(e) => e.stopPropagation()}
              className="mb-2 px-1"
            >
              <input
                type="text"
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                placeholder="Filtrar mensagens e respostas..."
                className="w-full rounded-lg border border-cyan-500/30 bg-black/60 px-2.5 py-1 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
              />
            </div>
          )}

          {(timelineItems.length > 0 || specialistBusy) && (
            <div
              ref={chatScrollRef}
              onPointerDown={(e) => e.stopPropagation()}
              className="mb-2 flex max-h-48 w-full min-w-0 flex-col gap-1.5 overflow-y-auto px-1 pt-1 [scrollbar-width:thin]"
            >
              {timelineItems.map((entry) => {
                if (entry.kind === 'history') {
                  const { item } = entry;
                  if (item.role === 'specialist') {
                    const opt = getSpecialistById(
                      String(item.agentId || 'geral'),
                      specialistOptions
                    );
                    return (
                      <div
                        key={`hist-${item.id}`}
                        className={cn(
                          'mr-auto flex max-w-[88%] flex-col gap-1.5 rounded-2xl border px-3 py-2 text-xs leading-relaxed break-words opacity-90',
                          opt.bubbleClass
                        )}
                      >
                        <span
                          className={cn(
                            'inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            opt.badgeClass
                          )}
                        >
                          <Sparkles className="size-2.5" />
                          {item.agentName || opt.shortLabel}
                        </span>
                        <div className="whitespace-pre-wrap">{item.text}</div>
                      </div>
                    );
                  }
                  const isUserHist = item.role === 'user';
                  return (
                    <div
                      key={`hist-${item.id}`}
                      className={cn(
                        'max-w-[82%] rounded-2xl px-2.5 py-1.5 text-xs leading-snug break-words opacity-90',
                        isUserHist
                          ? 'ml-auto border border-cyan-400/35 bg-cyan-500/20 text-cyan-50'
                          : 'mr-auto border border-white/10 bg-white/5 text-white/90'
                      )}
                    >
                      {item.agentName && isUserHist && (
                        <div className="mb-0.5 text-[10px] font-semibold text-cyan-200/80">
                          Para {item.agentName}
                        </div>
                      )}
                      {item.attachments && item.attachments.length > 0 && (
                        <div className="mb-1 flex flex-wrap gap-1">
                          {item.attachments.map((att) => (
                            <span
                              key={att.id}
                              className="inline-flex items-center gap-1 rounded border border-cyan-300/30 bg-cyan-950/60 px-1.5 py-0.5 text-[10px]"
                            >
                              <Paperclip className="size-2.5" />
                              {att.name}
                            </span>
                          ))}
                        </div>
                      )}
                      {item.text}
                    </div>
                  );
                }

                if (entry.kind === 'local_attachment') {
                  const { bubble } = entry;
                  return (
                    <div
                      key={bubble.id}
                      className="ml-auto flex max-w-[82%] flex-col gap-1.5 rounded-2xl border border-cyan-400/40 bg-cyan-500/25 px-2.5 py-1.5 text-xs leading-snug break-words text-cyan-50"
                    >
                      {bubble.targetAgentName && (
                        <span className="text-[10px] font-semibold text-cyan-200/90">
                          Para {bubble.targetAgentName}
                        </span>
                      )}
                      {bubble.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {bubble.attachments.map((att) =>
                            att.isImage && att.previewUrl ? (
                              <div key={att.id} className="flex flex-col gap-0.5">
                                <img
                                  src={att.previewUrl}
                                  alt={att.name}
                                  className="max-h-24 max-w-[160px] rounded-lg border border-cyan-300/30 object-cover"
                                />
                                <span className="max-w-[160px] truncate text-[10px] text-cyan-200/80">
                                  {att.name}
                                </span>
                              </div>
                            ) : (
                              <span
                                key={att.id}
                                className="inline-flex max-w-[190px] items-center gap-1 rounded-md border border-cyan-300/35 bg-cyan-950/60 px-2 py-0.5 text-[11px] text-cyan-100"
                              >
                                <Paperclip className="size-3 shrink-0" />
                                <span className="truncate">{att.name}</span>
                              </span>
                            )
                          )}
                        </div>
                      )}
                      {bubble.text && <span>{bubble.text}</span>}
                    </div>
                  );
                }

                if (entry.kind === 'specialist_reply') {
                  const { reply } = entry;
                  const opt = getSpecialistById(reply.agenteId, specialistOptions);
                  return (
                    <div
                      key={reply.id}
                      className={cn(
                        'mr-auto flex max-w-[88%] flex-col gap-1.5 rounded-2xl border px-3 py-2 text-xs leading-relaxed break-words',
                        opt.bubbleClass
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            opt.badgeClass
                          )}
                        >
                          <Sparkles className="size-2.5" />
                          {reply.agenteNome} ·{' '}
                          {reply.modoEfetivo === 'profundo' ? 'Profundo' : 'Rápido'}
                        </span>
                        {reply.cadeia.length > 0 && (
                          <span className="rounded-full border border-white/15 bg-black/35 px-2 py-0.5 text-[10px] text-white/75">
                            {reply.cadeia.join(' | ')}
                          </span>
                        )}
                      </div>
                      <div className="whitespace-pre-wrap">{reply.resposta}</div>
                    </div>
                  );
                }

                const { msg } = entry;
                const isUser = msg.from?.isLocal === true;
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      'max-w-[82%] rounded-2xl px-2.5 py-1.5 text-xs leading-snug break-words',
                      isUser
                        ? 'ml-auto border border-cyan-400/35 bg-cyan-500/25 text-cyan-50'
                        : 'mr-auto border border-white/10 bg-white/5 text-white/90'
                    )}
                  >
                    {msg.message}
                  </div>
                );
              })}

              {specialistBusy && (
                <div className="mr-auto inline-flex items-center gap-1.5 rounded-2xl border border-cyan-400/25 bg-cyan-950/40 px-3 py-1.5 text-xs text-cyan-200">
                  <Loader className="size-3.5 animate-spin" />
                  <span>{specialistBusy} analisando...</span>
                </div>
              )}
            </div>
          )}
          <AgentChatInput
            chatOpen={isChatOpen || isChatOpenUncontrolled}
            onSend={handleSendMessage}
            placeholder={
              selectedAgent === 'geral'
                ? 'Digite uma ordem ou mensagem (Ctrl+V cola print)...'
                : `Perguntar para ${activeSpecialist.shortLabel} (Ctrl+V cola print)...`
            }
            className={cn(variant === 'livekit' && '[&_button]:rounded-full')}
          />
        </motion.div>

        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="flex grow flex-wrap items-center gap-1">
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

          <div className="flex shrink-0 items-center gap-1">
            {/* Controles da Janela Desktop (Minimizar e Maximizar/Restaurar) */}
            {typeof window !== 'undefined' &&
              Boolean(
                (window as unknown as { jarvisDesktop?: { minimizeWindow?: () => void } })
                  .jarvisDesktop?.minimizeWindow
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
                    className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full border border-cyan-500/25 bg-cyan-500/10 text-cyan-200/85 transition hover:border-cyan-400/50 hover:bg-cyan-500/20 hover:text-cyan-100"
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
                    (window as unknown as { jarvisDesktop?: { closeWindow: () => void } })
                      .jarvisDesktop?.closeWindow
                  ) {
                    (
                      window as unknown as { jarvisDesktop: { closeWindow: () => void } }
                    ).jarvisDesktop.closeWindow();
                  } else {
                    window.close();
                  }
                }}
                className="size-9 rounded-full border-red-500/30 bg-red-500/15 text-red-400 shadow-none hover:border-red-500/60 hover:bg-red-500/30 hover:text-red-200 focus:bg-red-500/30"
              >
                {null}
              </AgentDisconnectButton>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function WindowMaximizeButton() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const api = (
      window as unknown as {
        jarvisDesktop?: {
          getWindowState?: () => Promise<{ isMaximized?: boolean }>;
          onWindowStateChanged?: (cb: (state: { isMaximized?: boolean }) => void) => () => void;
        };
      }
    ).jarvisDesktop;
    if (!api) return;

    let active = true;
    if (api.getWindowState) {
      api
        .getWindowState()
        .then((st) => {
          if (active && st && typeof st.isMaximized === 'boolean') {
            setIsMaximized(st.isMaximized);
          }
        })
        .catch(() => {});
    }

    const unsub = api.onWindowStateChanged
      ? api.onWindowStateChanged((st) => {
          if (active && st && typeof st.isMaximized === 'boolean') {
            setIsMaximized(st.isMaximized);
          }
        })
      : undefined;

    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, []);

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
      className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full border border-cyan-500/25 bg-cyan-500/10 text-cyan-200/85 transition hover:border-cyan-400/50 hover:bg-cyan-500/20 hover:text-cyan-100"
    >
      {isMaximized ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
    </button>
  );
}
