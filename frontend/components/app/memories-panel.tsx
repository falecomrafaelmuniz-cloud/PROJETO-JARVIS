'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Brain, Check, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

export interface JarvisMemoryItem {
  id: string;
  numero: string;
  dataUtc: string;
  texto: string;
}

interface MemoriesPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatDateBr(iso: string): string {
  if (!iso) return 'Data local';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function MemoriesPanel({ isOpen, onClose }: MemoriesPanelProps) {
  const [memories, setMemories] = useState<JarvisMemoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [newText, setNewText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const { style, isDragging, wasDragged, dragHandlers } = useDraggableFloating('jarvis-pos-memories-v1');

  const loadMemories = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/memories', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data?.ok && Array.isArray(data.memories)) {
        setMemories(data.memories);
      }
    } catch {
      // ignore
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      void loadMemories();
    }
  }, [isOpen, loadMemories]);

  if (!isOpen) return null;

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newText.trim();
    if (!trimmed || isSaving) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto: trimmed }),
      });
      const data = await res.json();
      if (res.ok && data?.ok && Array.isArray(data.memories)) {
        setMemories(data.memories);
        setNewText('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      const res = await fetch(`/api/memories?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data?.ok && Array.isArray(data.memories)) {
        setMemories(data.memories);
      }
    } catch {
      // ignore
    }
  };

  const handleSaveEdit = async (id: string) => {
    const trimmed = editingText.trim();
    if (!trimmed || isSaving) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/memories', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, texto: trimmed }),
      });
      const data = await res.json();
      if (res.ok && data?.ok && Array.isArray(data.memories)) {
        setMemories(data.memories);
        setEditingId(null);
        setEditingText('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const filtered = memories.filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return m.texto.toLowerCase().includes(q) || m.numero.toLowerCase().includes(q);
  });

  return (
    <div
      data-hud-panel="memories"
      style={style}
      {...dragHandlers}
      onClickCapture={(e) => {
        if (wasDragged()) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      className={cn(
        'fixed z-[1050] flex flex-col rounded-2xl border border-zinc-700/70 bg-zinc-950/95 shadow-[0_20px_60px_rgba(0,0,0,0.75)] backdrop-blur-2xl transition-shadow select-none',
        'w-[640px] max-h-[82vh] overflow-hidden text-zinc-100 font-sans',
        isDragging && 'ring-2 ring-zinc-400/60 cursor-grabbing'
      )}
    >
      {/* Cabeçalho */}
      <div className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-900/80 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 border border-zinc-700">
            <Brain className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-xs font-semibold tracking-wide uppercase text-zinc-100">
              Memórias do Jarvis
            </h2>
            <p className="text-[11px] text-zinc-400">
              Registros salvos localmente neste computador ({memories.length} salvas)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadMemories()}
            disabled={isLoading}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition cursor-pointer"
            title="Atualizar memórias"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
            title="Fechar painel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Nova Memória + Busca */}
      <div className="border-b border-zinc-800/80 bg-zinc-900/40 p-3 space-y-2.5">
        <form onSubmit={handleAddMemory} className="flex items-center gap-2">
          <input
            type="text"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="Adicionar nova memória manualmente..."
            className="h-8 flex-1 rounded-lg border border-zinc-700/80 bg-zinc-950/80 px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newText.trim() || isSaving}
            className="flex items-center gap-1.5 h-8 rounded-lg bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40 transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Salvar
          </button>
        </form>

        <div className="relative flex items-center">
          <Search className="absolute left-2.5 h-3.5 w-3.5 text-zinc-500 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar nas memórias..."
            className="h-7 w-full rounded-lg border border-zinc-800 bg-zinc-950/60 pl-8 pr-3 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Lista de Memórias */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2 max-h-[54vh]">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400">
            {memories.length === 0
              ? 'Nenhuma memória salva ainda neste computador.'
              : 'Nenhuma memória encontrada para essa busca.'}
          </div>
        ) : (
          filtered.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                className="group flex items-start justify-between gap-3 rounded-xl border border-zinc-800/90 bg-zinc-900/50 p-3 hover:border-zinc-700 transition"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                    <span className="font-semibold text-zinc-300">#{item.numero}</span>
                    <span>·</span>
                    <span>{formatDateBr(item.dataUtc)}</span>
                  </div>
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(item.id)}
                          disabled={!editingText.trim() || isSaving}
                          className="flex items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40 transition cursor-pointer"
                        >
                          <Check className="h-3 w-3" />
                          Salvar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setEditingText('');
                          }}
                          className="rounded-md border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300 transition cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-100 whitespace-pre-wrap leading-relaxed">
                      {item.texto}
                    </p>
                  )}
                </div>
                {!isEditing && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditingText(item.texto);
                      }}
                      className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
                      title="Editar memória"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMemory(item.id)}
                      className="rounded-lg p-1.5 text-zinc-500 hover:bg-red-950/40 hover:text-red-400 transition cursor-pointer"
                      title="Apagar memória"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
