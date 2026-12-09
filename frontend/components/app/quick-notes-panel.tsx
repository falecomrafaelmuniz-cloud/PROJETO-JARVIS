'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { RoomEvent } from 'livekit-client';
import {
  Archive,
  Check,
  FileText,
  LoaderCircle,
  Mic,
  Paperclip,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useRoomContext } from '@livekit/components-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

interface NoteAttachment {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
}

interface QuickNote {
  id: string;
  number: number;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  attachments: NoteAttachment[];
}

interface QuickNotesPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value)
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isPreviewableImage(filename: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(filename);
}

const NOTE_PALETTES = [
  {
    bubble: 'border-sky-300/20 bg-sky-300/[0.06]',
    selected: 'border-sky-300/40 bg-sky-300/[0.14]',
    number: 'bg-sky-300/20 text-sky-100',
  },
  {
    bubble: 'border-violet-300/20 bg-violet-300/[0.06]',
    selected: 'border-violet-300/40 bg-violet-300/[0.14]',
    number: 'bg-violet-300/20 text-violet-100',
  },
  {
    bubble: 'border-emerald-300/20 bg-emerald-300/[0.06]',
    selected: 'border-emerald-300/40 bg-emerald-300/[0.14]',
    number: 'bg-emerald-300/20 text-emerald-100',
  },
  {
    bubble: 'border-rose-300/20 bg-rose-300/[0.06]',
    selected: 'border-rose-300/40 bg-rose-300/[0.14]',
    number: 'bg-rose-300/20 text-rose-100',
  },
  {
    bubble: 'border-amber-300/20 bg-amber-300/[0.06]',
    selected: 'border-amber-300/40 bg-amber-300/[0.14]',
    number: 'bg-amber-300/20 text-amber-100',
  },
] as const;

function getNotePalette(noteId: string) {
  let hash = 0;
  for (let index = 0; index < noteId.length; index += 1) {
    hash = (hash * 31 + noteId.charCodeAt(index)) >>> 0;
  }
  return NOTE_PALETTES[hash % NOTE_PALETTES.length] || NOTE_PALETTES[0];
}

export function QuickNotesPanel({ isOpen, onClose }: QuickNotesPanelProps) {
  const room = useRoomContext();
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-quick-notes-v1');
  const {
    style: dragStyle,
    isDragging,
    wasDragged,
    dragHandlers,
  } = useDraggableFloating('jarvis-pos-quick-notes-v1');
  const [notes, setNotes] = useState<QuickNote[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [quickDraft, setQuickDraft] = useState('');
  const [isCapturing, setIsCapturing] = useState(false);
  const [isCapturePromptPending, setIsCapturePromptPending] = useState(false);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeNote = notes.find((note) => note.id === selectedId);
  const isVoiceDraftVisible = isCapturePromptPending || isCapturing || Boolean(quickDraft);

  const loadNotes = useCallback(async () => {
    try {
      const response = await fetch('/api/notes', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok || !data.ok)
        throw new Error(data.error || 'Não foi possível carregar as anotações.');
      setNotes(data.notes);
      setSelectedId((current) =>
        data.notes.some((note: QuickNote) => note.id === current) ? current : ''
      );
    } catch (error) {
      console.error('Erro ao carregar anotações:', error);
      setErrorMessage(error instanceof Error ? error.message : 'Erro ao carregar anotações.');
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedId('');
    setErrorMessage('');
    setIsLoading(true);
    void loadNotes().finally(() => setIsLoading(false));
  }, [isOpen, loadNotes]);

  useEffect(() => {
    const active = notes.find((note) => note.id === selectedId);
    setTitle(active?.title || '');
    setContent(active?.content || '');
  }, [notes, selectedId]);

  useEffect(() => {
    if (!room?.localParticipant) return;
    const payload = JSON.stringify({ type: 'jarvis_quick_notes_sync', isOpen });
    void room.localParticipant
      .publishData(new TextEncoder().encode(payload), {
        reliable: true,
        topic: 'jarvis.workspace',
      })
      .catch((error) => console.warn('Falha ao sincronizar captura de anotações:', error));
  }, [isOpen, room]);

  const confirmVoiceNoteSaved = useCallback(async () => {
    try {
      if (!room?.localParticipant) throw new Error('O JARVIS não está conectado à sala de voz.');
      const payload = JSON.stringify({ type: 'jarvis_quick_note_saved' });
      await room.localParticipant.publishData(new TextEncoder().encode(payload), {
        reliable: true,
        topic: 'jarvis.workspace',
      });
    } catch (error) {
      console.error('Falha ao confirmar a anotação salva ao JARVIS:', error);
      setErrorMessage('Anotação salva, mas não foi possível confirmar o salvamento por voz.');
    }
  }, [room]);

  const saveVoiceNote = useCallback(
    async (noteContent: string) => {
      setIsSaving(true);
      setErrorMessage('');
      try {
        const firstLine = noteContent.split('\n').find((line) => line.trim()) || '';
        const response = await fetch('/api/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: firstLine.slice(0, 72) || 'Anotação rápida',
            content: noteContent,
          }),
        });
        const data = await response.json();
        if (!response.ok || !data.ok)
          throw new Error(data.error || 'Não foi possível salvar a anotação.');
        setNotes((current) => [data.note, ...current]);
        setSelectedId(data.note.id);
        setQuickDraft('');
        setIsCapturing(false);
        setIsCapturePromptPending(false);
        await confirmVoiceNoteSaved();
      } catch (error) {
        console.error('Erro ao salvar anotação por voz:', error);
        setQuickDraft(noteContent);
        setIsCapturePromptPending(false);
        setErrorMessage(error instanceof Error ? error.message : 'Erro ao salvar anotação.');
      } finally {
        setIsSaving(false);
        window.dispatchEvent(new Event('jarvis:quick-notes-history-private-end'));
      }
    },
    [confirmVoiceNoteSaved]
  );

  useEffect(() => {
    if (!room) return;
    const handleData = (
      payload: Uint8Array,
      _participant?: unknown,
      _kind?: unknown,
      topic?: string
    ) => {
      if (topic !== 'jarvis.workspace') return;
      try {
        const packet = JSON.parse(new TextDecoder().decode(payload));
        if (packet?.type === 'jarvis_quick_notes_refresh') {
          void loadNotes();
          return;
        }
        if (packet?.type !== 'jarvis_quick_note') return;
        if (packet.action === 'prepare') {
          setQuickDraft('');
          setIsCapturing(false);
          setIsCapturePromptPending(true);
          setErrorMessage('');
          setIsDragOver(false);
        } else if (packet.action === 'capture') {
          setQuickDraft(String(packet.content || ''));
          setIsCapturing(true);
          setIsCapturePromptPending(false);
          setIsDragOver(false);
        } else if (packet.action === 'save') {
          setIsCapturing(false);
          setIsCapturePromptPending(false);
          const noteContent = String(packet.content || '').trim();
          if (noteContent) {
            void saveVoiceNote(noteContent);
          } else {
            window.dispatchEvent(new Event('jarvis:quick-notes-history-private-end'));
          }
        } else if (packet.action === 'cancel') {
          setIsCapturing(false);
          setIsCapturePromptPending(false);
          setQuickDraft('');
          if (packet.content) setErrorMessage(String(packet.content));
        }
      } catch (error) {
        console.warn('Falha ao processar atualização de anotação rápida:', error);
      }
    };

    room.on(RoomEvent.DataReceived, handleData);
    return () => {
      room.off(RoomEvent.DataReceived, handleData);
    };
  }, [room, loadNotes, saveVoiceNote]);

  const handleCreateNote = async () => {
    setIsSaving(true);
    setErrorMessage('');
    try {
      const response = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Nova anotação', content: '' }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok)
        throw new Error(data.error || 'Não foi possível criar a anotação.');
      setNotes((current) => [data.note, ...current]);
      setSelectedId(data.note.id);
    } catch (error) {
      console.error('Erro ao criar anotação:', error);
      setErrorMessage(error instanceof Error ? error.message : 'Erro ao criar anotação.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async () => {
    if (!selectedId) {
      await saveVoiceNote(content || quickDraft);
      return;
    }
    setIsSaving(true);
    setErrorMessage('');
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(selectedId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, content }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok)
        throw new Error(data.error || 'Não foi possível salvar a anotação.');
      setNotes((current) => [data.note, ...current.filter((note) => note.id !== data.note.id)]);
    } catch (error) {
      console.error('Erro ao atualizar anotação:', error);
      setErrorMessage(error instanceof Error ? error.message : 'Erro ao salvar anotação.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpload = async (fileList: FileList | null) => {
    if (!fileList?.length || isUploading || isSaving) return;
    let noteId = selectedId;
    if (!noteId) {
      setIsSaving(true);
      try {
        const response = await fetch('/api/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: title || 'Anotação rápida', content }),
        });
        const data = await response.json();
        if (!response.ok || !data.ok)
          throw new Error(data.error || 'Não foi possível criar a anotação.');
        noteId = data.note.id;
        setNotes((current) => [data.note, ...current]);
        setSelectedId(noteId);
      } catch (error) {
        console.error('Erro ao preparar anotação para anexo:', error);
        setErrorMessage(error instanceof Error ? error.message : 'Erro ao preparar anexo.');
        setIsSaving(false);
        return;
      }
      setIsSaving(false);
    }

    setIsUploading(true);
    setErrorMessage('');
    try {
      const formData = new FormData();
      Array.from(fileList).forEach((file) => formData.append('files', file));
      const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}/attachments`, {
        method: 'POST',
        body: formData,
      });
      const data = await response.json();
      if (!response.ok || !data.ok)
        throw new Error(data.error || 'Não foi possível anexar os arquivos.');
      await loadNotes();
    } catch (error) {
      console.error('Erro ao anexar arquivo:', error);
      setErrorMessage(error instanceof Error ? error.message : 'Erro ao anexar arquivos.');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    if (!isVoiceDraftVisible) setIsDragOver(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    setIsDragOver(false);
    if (isVoiceDraftVisible) {
      setErrorMessage('Salve o rascunho por voz antes de anexar arquivos.');
      return;
    }
    void handleUpload(event.dataTransfer.files);
  };

  const handleDeleteNote = async () => {
    if (!selectedId) return;
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(selectedId)}`, {
        method: 'DELETE',
      });
      const data = await response.json();
      if (!response.ok || !data.ok)
        throw new Error(data.error || 'Não foi possível excluir a anotação.');
      const remaining = notes.filter((note) => note.id !== selectedId);
      setNotes(remaining);
      setSelectedId('');
    } catch (error) {
      console.error('Erro ao excluir anotação:', error);
      setErrorMessage(error instanceof Error ? error.message : 'Erro ao excluir anotação.');
    }
  };

  const filteredNotes = notes.filter((note) =>
    `${note.title} ${note.content}`
      .toLocaleLowerCase('pt-BR')
      .includes(search.toLocaleLowerCase('pt-BR'))
  );

  if (!isOpen) return null;

  return (
    <section
      aria-label="Painel de anotações"
      data-hud-panel="notes"
      data-no-bg-toggle="true"
      style={dragStyle}
      {...dragHandlers}
      onClickCapture={(event) => {
        if (wasDragged()) {
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      className={cn(
        'pointer-events-auto fixed top-14 right-6 z-[1050] flex w-[min(72rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0b1118] text-white shadow-[0_30px_120px_rgba(0,0,0,0.65)]',
        !minimized && 'h-[min(760px,calc(100vh-5rem))]',
        isDragging && 'cursor-grabbing ring-2 ring-amber-300/70'
      )}
    >
      <header
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] bg-[#0e151d] px-4 py-3',
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-amber-300/20 bg-amber-400/15 text-amber-300">
            <FileText className="size-4" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-xs font-semibold tracking-wide text-white uppercase">
              Anotações
            </h2>
            <p className="truncate text-[11px] text-slate-400">
              Seu espaço de ideias · {notes.length} salvas no Google Drive
            </p>
          </div>
        </div>
        <PanelHeaderControls
          minimized={minimized}
          onToggleMinimize={toggleMinimized}
          onClose={onClose}
        />
      </header>

      {!minimized && (
        <div className="flex min-h-0 flex-1 overflow-hidden" data-no-drag="true">
          <aside className="hidden w-[290px] shrink-0 flex-col border-r border-white/[0.07] bg-[#0e151d] md:flex">
            <div className="border-b border-white/[0.07] p-4">
              <label className="flex h-10 items-center gap-2 rounded-xl border border-white/[0.08] bg-black/20 px-3 text-slate-400">
                <Search className="size-4 shrink-0" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar anotações"
                  className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-slate-500"
                />
              </label>
            </div>
            <div className="flex items-center justify-between px-5 pt-4 pb-2">
              <span className="text-[10px] font-semibold tracking-[0.16em] text-slate-500 uppercase">
                Recentes · {notes.length}
              </span>
              <button
                type="button"
                onClick={() => void handleCreateNote()}
                disabled={isVoiceDraftVisible || isSaving}
                title="Criar anotação"
                aria-label="Criar anotação"
                className="flex size-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="size-4" />
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
              {isLoading ? (
                <div className="flex justify-center py-10 text-slate-500">
                  <LoaderCircle className="size-5 animate-spin" />
                </div>
              ) : filteredNotes.length ? (
                filteredNotes.map((note) => {
                  const noteNumber = note.number;
                  const palette = getNotePalette(note.id);
                  const isSelected = selectedId === note.id && !isVoiceDraftVisible;
                  return (
                    <button
                      type="button"
                      key={note.id}
                      onClick={() => setSelectedId(note.id)}
                      disabled={isVoiceDraftVisible}
                      aria-pressed={isSelected}
                      className={cn(
                        'w-full rounded-2xl rounded-bl-md border p-3 text-left transition hover:brightness-110 disabled:cursor-not-allowed',
                        isSelected ? palette.selected : palette.bubble
                      )}
                    >
                      <div className="flex items-start gap-2.5">
                        <span
                          aria-label={`Número da anotação ${noteNumber}`}
                          className={cn(
                            'flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold',
                            palette.number
                          )}
                        >
                          {String(noteNumber).padStart(2, '0')}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-slate-100">
                            {note.title || 'Anotação sem título'}
                          </span>
                          <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-slate-300/80">
                            {note.content || 'Sem conteúdo'}
                          </span>
                          <span className="mt-2 flex items-center justify-between text-[10px] text-slate-400/80">
                            <span>{formatDate(note.updatedAt)}</span>
                            {note.attachments.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Paperclip className="size-3" />
                                {note.attachments.length}
                              </span>
                            )}
                          </span>
                        </span>
                      </div>
                    </button>
                  );
                })
              ) : (
                <p className="px-3 py-8 text-center text-xs leading-relaxed text-slate-500">
                  {search
                    ? 'Nenhuma anotação encontrada.'
                    : 'Suas novas anotações aparecerão aqui.'}
                </p>
              )}
            </div>
            <div className="border-t border-white/[0.07] p-4 text-[11px] text-slate-500">
              Sincronizadas no Google Drive privado
            </div>
          </aside>

          <div
            className="relative flex min-w-0 flex-1 flex-col"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            {isDragOver && !isVoiceDraftVisible && (
              <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-amber-300 bg-[#111820]/95 text-center shadow-[0_0_40px_rgba(252,211,77,0.12)]">
                <div>
                  <Paperclip className="mx-auto mb-3 size-7 text-amber-300" />
                  <p className="text-sm font-semibold text-amber-100">
                    Solte para anexar à anotação
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Os arquivos serão salvos automaticamente
                  </p>
                </div>
              </div>
            )}
            <header className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4 sm:px-7">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300 md:hidden">
                  <FileText className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {isVoiceDraftVisible
                      ? 'Anotação por voz'
                      : activeNote?.title || 'Nenhuma anotação aberta'}
                  </p>
                  {(isVoiceDraftVisible || activeNote) && (
                    <p className="mt-0.5 text-xs text-slate-500">
                      {isVoiceDraftVisible
                        ? isCapturePromptPending
                          ? 'Preparando a captura por voz'
                          : isCapturing
                            ? 'Capturando uma nova anotação'
                            : 'Rascunho aguardando salvamento'
                        : activeNote
                          ? `Editada ${formatDate(activeNote.updatedAt)}`
                          : ''}
                    </p>
                  )}
                </div>
                {isCapturing && (
                  <span className="hidden items-center gap-1.5 rounded-full border border-rose-400/20 bg-rose-400/10 px-2.5 py-1 text-[10px] font-medium text-rose-300 sm:inline-flex">
                    <span className="size-1.5 animate-pulse rounded-full bg-rose-400" /> Ouvindo
                  </span>
                )}
              </div>
            </header>

            <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-10 sm:py-9">
              <div className="mx-auto max-w-3xl">
                <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-amber-300/90">CAPTURA RÁPIDA</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Diga “faça uma anotação”, fale naturalmente e finalize com “pronto”.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCreateNote()}
                    disabled={isVoiceDraftVisible || isSaving}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-xs text-slate-200 transition hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40 md:hidden"
                  >
                    <Plus className="size-3.5" /> Nova
                  </button>
                </div>

                {isVoiceDraftVisible ? (
                  <div className="mb-6 rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-4 sm:p-5">
                    <div className="mb-3 flex items-center gap-2 text-xs font-medium text-amber-200">
                      <Mic className="size-3.5" />
                      {isCapturePromptPending ? 'Preparando anotação' : 'Rascunho por voz'}
                      {(isCapturing || isCapturePromptPending) && (
                        <span className="ml-auto text-[10px] text-amber-200/60">em andamento</span>
                      )}
                    </div>
                    <p className="text-sm leading-7 whitespace-pre-wrap text-slate-200">
                      {quickDraft ? (
                        <>
                          {quickDraft}
                          {isCapturing && (
                            <span
                              aria-hidden="true"
                              className="ml-1 inline-block h-4 w-0.5 animate-pulse bg-amber-300 align-middle"
                            />
                          )}
                        </>
                      ) : (
                        <span className={cn(isCapturing && 'animate-pulse')}>
                          {isCapturePromptPending
                            ? 'O JARVIS está falando...'
                            : 'Pode falar, diga “pronto” quando acabar.'}
                        </span>
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => void saveVoiceNote(quickDraft)}
                      disabled={isSaving || isCapturing || !quickDraft.trim()}
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-amber-300 px-3 py-2 text-xs font-semibold text-[#17130b] transition hover:bg-amber-200 disabled:opacity-50"
                    >
                      {isSaving ? (
                        <LoaderCircle className="size-3.5 animate-spin" />
                      ) : (
                        <Check className="size-3.5" />
                      )}
                      Salvar rascunho
                    </button>
                  </div>
                ) : activeNote ? (
                  <>
                    <input
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      placeholder="Título da anotação"
                      className="mb-4 w-full bg-transparent text-2xl font-semibold tracking-tight text-white outline-none placeholder:text-slate-600 sm:text-3xl"
                    />
                    <textarea
                      value={content}
                      onChange={(event) => setContent(event.target.value)}
                      placeholder="Comece a escrever ou dite suas ideias para o JARVIS..."
                      className="min-h-[280px] w-full resize-y bg-transparent text-sm leading-7 text-slate-200 outline-none placeholder:text-slate-600 sm:min-h-[350px]"
                    />
                    {activeNote.attachments.length > 0 && (
                      <div className="mt-7 border-t border-white/[0.07] pt-5">
                        <p className="mb-3 text-[10px] font-semibold tracking-[0.16em] text-slate-500 uppercase">
                          Arquivos anexados · {activeNote.attachments.length}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {activeNote.attachments.map((file) => (
                            <a
                              key={file.id}
                              href={`/api/notes/${encodeURIComponent(activeNote.id)}/attachments?file=${encodeURIComponent(file.id)}`}
                              target={isPreviewableImage(file.name) ? '_blank' : undefined}
                              rel={isPreviewableImage(file.name) ? 'noreferrer' : undefined}
                              className="flex min-w-0 items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 transition hover:bg-white/[0.06]"
                            >
                              {isPreviewableImage(file.name) ? (
                                <Image
                                  src={`/api/notes/${encodeURIComponent(activeNote.id)}/attachments?file=${encodeURIComponent(file.id)}`}
                                  alt={file.name}
                                  width={112}
                                  height={72}
                                  unoptimized
                                  className="size-[72px] shrink-0 rounded-lg bg-black/30 object-cover"
                                />
                              ) : (
                                <Paperclip className="size-4 shrink-0 text-amber-300" />
                              )}
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs text-slate-200">
                                  {file.name}
                                </span>
                                <span className="mt-1 block text-[10px] text-slate-500">
                                  {formatSize(file.size)}
                                </span>
                              </span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                    {activeNote && (
                      <p className="mt-5 text-center text-[11px] text-slate-500">
                        Arraste arquivos para esta anotação ou use “Anexar arquivos”.
                      </p>
                    )}
                  </>
                ) : (
                  <div className="flex min-h-[330px] items-center justify-center">
                    <button
                      type="button"
                      onClick={() => void handleCreateNote()}
                      disabled={isSaving}
                      title="Criar anotação"
                      aria-label="Criar anotação"
                      className="flex size-14 items-center justify-center rounded-2xl bg-amber-300/10 text-amber-300 transition hover:bg-amber-300/20 disabled:opacity-50"
                    >
                      <Plus className="size-7" />
                    </button>
                  </div>
                )}
                {errorMessage && (
                  <p
                    role="alert"
                    className="mt-4 rounded-xl border border-rose-400/20 bg-rose-400/10 px-3 py-2 text-xs text-rose-200"
                  >
                    {errorMessage}
                  </p>
                )}
              </div>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] px-5 py-3.5 sm:px-7">
              <div className="flex items-center gap-2">
                {activeNote && !isVoiceDraftVisible && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteNote()}
                    title="Excluir anotação"
                    className="flex size-9 items-center justify-center rounded-xl text-slate-500 transition hover:bg-rose-400/10 hover:text-rose-300"
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
                {activeNote && !isVoiceDraftVisible && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploading || isSaving}
                    className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 px-3 text-xs text-slate-300 transition hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    {isUploading ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Paperclip className="size-3.5" />
                    )}
                    Anexar arquivos
                  </button>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  onChange={(event) => void handleUpload(event.target.files)}
                  className="hidden"
                />
              </div>
              <div className="flex items-center gap-3">
                <span className="hidden text-[10px] text-slate-500 sm:inline">
                  <Archive className="mr-1 inline size-3" /> Google Drive privado
                </span>
                {activeNote && !isVoiceDraftVisible && (
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={isSaving}
                    className="inline-flex h-9 items-center gap-2 rounded-xl bg-amber-300 px-4 text-xs font-semibold text-[#17130b] transition hover:bg-amber-200 disabled:opacity-50"
                  >
                    {isSaving ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Check className="size-3.5" />
                    )}
                    Salvar alterações
                  </button>
                )}
              </div>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
