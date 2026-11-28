'use client';

import React, { useState } from 'react';
import { Check, ChevronDown, Cpu, Sliders, Sparkles, Volume2 } from 'lucide-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import {
  FEMININE_VOICES,
  getVoicePreset,
  type JarvisLiveModel,
  type JarvisVoiceConfig,
  type JarvisVoiceStyle,
  MASCULINE_VOICES,
} from '@/lib/jarvis-voices';
import { cn } from '@/lib/shadcn/utils';

interface VoiceSystemDropdownProps {
  selectedVoice: string;
  onSelectVoice: (voiceName: string) => void;
  defaultExpanded?: boolean;
  maxHeightClass?: string;
  onOpenFullModal?: () => void;
}

export function VoiceSystemDropdown({
  selectedVoice,
  onSelectVoice,
  defaultExpanded = false,
  maxHeightClass = 'max-h-[250px]',
  onOpenFullModal,
}: VoiceSystemDropdownProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const current = getVoicePreset(selectedVoice);

  const handleChoose = (voiceName: string) => {
    onSelectVoice(voiceName);
    if (!defaultExpanded) {
      setExpanded(false);
    }
  };

  return (
    <div className="space-y-2 select-none" data-no-drag="true">
      {/* Cabeçalho integrado ao tema dinâmico do Jarvis */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Volume2 className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <span className="font-mono text-[10px] font-bold tracking-[0.14em] text-cyan-200/90 uppercase truncate">
            Voz do Sistema (Gemini Live)
          </span>
        </div>
        {onOpenFullModal && (
          <button
            type="button"
            onClick={onOpenFullModal}
            title="Abrir painel completo de vozes do Jarvis"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[9px] font-semibold text-cyan-200 hover:border-cyan-400/60 hover:bg-cyan-500/20 transition cursor-pointer"
          >
            <Sliders className="h-2.5 w-2.5" />
            <span>Painel</span>
          </button>
        )}
      </div>

      {/* Caixa clicável principal mostrando a voz ativa */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className={cn(
          'flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer',
          expanded
            ? 'border-cyan-400/65 bg-cyan-500/15'
            : 'border-white/10 bg-zinc-900/85 hover:border-cyan-400/45 hover:bg-zinc-900'
        )}
      >
        <div className="min-w-0">
          <p className="font-mono text-xs font-bold text-cyan-300 leading-tight">{current.name}</p>
          <p className="mt-0.5 text-[10px] text-zinc-400 leading-tight">{current.subtitle}</p>
        </div>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200',
            expanded ? 'rotate-180 text-cyan-300' : ''
          )}
        />
      </button>

      {/* Grade de 2 colunas: MASCULINAS e FEMININAS */}
      {expanded && (
        <div
          className={cn(
            'overflow-y-auto rounded-xl border border-white/10 bg-black/70 p-2.5 space-y-3 pr-1.5',
            maxHeightClass
          )}
        >
          <div>
            <p className="mb-1.5 px-1 font-mono text-[9px] font-bold tracking-[0.18em] text-cyan-300/80 uppercase">
              Masculinas ({MASCULINE_VOICES.length})
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {MASCULINE_VOICES.map((voice) => {
                const isSelected = voice.name === current.name;
                return (
                  <button
                    key={voice.name}
                    type="button"
                    onClick={() => handleChoose(voice.name)}
                    className={cn(
                      'group flex flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-all cursor-pointer',
                      isSelected
                        ? 'border-cyan-400/70 bg-cyan-500/20'
                        : 'border-white/10 bg-zinc-900/75 hover:border-cyan-400/40 hover:bg-zinc-900'
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className={cn(
                          'font-mono text-xs font-bold truncate',
                          isSelected ? 'text-cyan-200' : 'text-zinc-100 group-hover:text-white'
                        )}
                      >
                        {voice.name}
                      </span>
                      {isSelected && <Check className="h-3 w-3 shrink-0 text-cyan-300" />}
                    </div>
                    <span className="mt-0.5 text-[9.5px] text-zinc-400 truncate w-full">
                      {voice.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-1.5 px-1 font-mono text-[9px] font-bold tracking-[0.18em] text-cyan-300/80 uppercase">
              Femininas ({FEMININE_VOICES.length})
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {FEMININE_VOICES.map((voice) => {
                const isSelected = voice.name === current.name;
                return (
                  <button
                    key={voice.name}
                    type="button"
                    onClick={() => handleChoose(voice.name)}
                    className={cn(
                      'group flex flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-all cursor-pointer',
                      isSelected
                        ? 'border-cyan-400/70 bg-cyan-500/20'
                        : 'border-white/10 bg-zinc-900/75 hover:border-cyan-400/40 hover:bg-zinc-900'
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className={cn(
                          'font-mono text-xs font-bold truncate',
                          isSelected ? 'text-cyan-200' : 'text-zinc-100 group-hover:text-white'
                        )}
                      >
                        {voice.name}
                      </span>
                      {isSelected && <Check className="h-3 w-3 shrink-0 text-cyan-300" />}
                    </div>
                    <span className="mt-0.5 text-[9.5px] text-zinc-400 truncate w-full">
                      {voice.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface VoiceSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: JarvisVoiceConfig;
  onChangeConfig: (next: Partial<JarvisVoiceConfig>) => void;
}

export function VoiceSettingsModal({
  isOpen,
  onClose,
  config,
  onChangeConfig,
}: VoiceSettingsModalProps) {
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-voice-v1', false);
  const {
    style: dragStyle,
    isDragging,
    wasDragged,
    dragHandlers,
  } = useDraggableFloating('jarvis-pos-voice-panel-v1');

  if (!isOpen) return null;

  const models: { id: JarvisLiveModel; title: string; badge: string; desc: string }[] = [
    {
      id: 'gemini-3.8-live',
      title: 'Gemini 3.8 Live',
      badge: 'RECOMENDADO',
      desc: 'Motor oficial ultrarrápido de voz em tempo real (0,4s a 0,8s).',
    },
    {
      id: 'gemini-2.5-flash-native-audio-preview-12-2025',
      title: 'Gemini 2.5 Native Audio',
      badge: 'CLÁSSICO',
      desc: 'Sintetizador original de julho com timbre nativo do 1º Jarvis.',
    },
  ];

  const styles: { id: JarvisVoiceStyle; title: string; icon: string; desc: string }[] = [
    {
      id: 'descolado',
      title: 'Descolado & Parceiro',
      icon: '😎',
      desc: 'Entonação viva, leve, moderna e com humor fino (temp 0.65).',
    },
    {
      id: 'executivo',
      title: 'Executivo & Sério',
      icon: '🎩',
      desc: 'Entonação calma, reservada, direta e formal (temp 0.30).',
    },
  ];

  return (
    <aside
      aria-label="Central de Voz do Jarvis"
      data-hud-panel="voice"
      data-no-bg-toggle="true"
      style={dragStyle}
      {...dragHandlers}
      onClickCapture={(e) => {
        if (wasDragged()) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      className={cn(
        'pointer-events-auto fixed top-14 left-1/2 -translate-x-1/2 z-[1150] flex flex-col overflow-hidden rounded-2xl text-zinc-100 select-none',
        'w-[min(760px,calc(100vw-1.5rem))] max-h-[82vh]',
        isDragging ? 'ring-1 ring-cyan-300/80 cursor-grabbing' : 'cursor-grab'
      )}
    >
      {/* Linha luminosa superior padrão do HUD do Jarvis */}
      <div className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/70 to-transparent" />

      {/* Cabeçalho padrão dos painéis nativos do Jarvis */}
      <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-zinc-950/70 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/15 text-cyan-300">
            <Volume2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-mono text-xs font-bold tracking-[0.18em] text-cyan-200 uppercase truncate">
                Central de Voz · Frequência Gemini Live
              </h2>
              <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[9px] font-semibold text-cyan-300">
                <span className="size-1.5 rounded-full bg-cyan-400 animate-pulse" />
                {config.voice.toUpperCase()}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-[10px] text-zinc-400 truncate">
              30 vozes nativas em tempo real · clique em qualquer voz para ouvir na hora
            </p>
          </div>
        </div>

        <PanelHeaderControls
          minimized={minimized}
          onToggleMinimize={toggleMinimized}
          onClose={onClose}
        />
      </div>

      {/* Corpo do Painel */}
      {!minimized && (
        <>
          <div
            data-no-drag="true"
            className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-12 cursor-default"
          >
            {/* Coluna Esquerda: Motor + Personalidade */}
            <div className="space-y-4 md:col-span-5">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                  <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-cyan-200/90 uppercase">
                    Motor de Síntese Ao Vivo
                  </span>
                </div>
                <div className="space-y-2">
                  {models.map((m) => {
                    const active = config.model === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onChangeConfig({ model: m.id })}
                        className={cn(
                          'flex w-full flex-col rounded-xl border p-3 text-left transition-all cursor-pointer',
                          active
                            ? 'border-cyan-400/70 bg-cyan-500/15'
                            : 'border-white/10 bg-zinc-900/75 hover:border-cyan-400/35 hover:bg-zinc-900'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              'font-mono text-xs font-bold',
                              active ? 'text-cyan-200' : 'text-zinc-100'
                            )}
                          >
                            {m.title}
                          </span>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[8.5px] font-bold tracking-wider',
                              active
                                ? 'bg-cyan-400/25 text-cyan-200 border border-cyan-400/40'
                                : 'bg-white/5 text-zinc-400 border border-white/10'
                            )}
                          >
                            {m.badge}
                          </span>
                        </div>
                        <span className="mt-1 text-[10.5px] leading-snug text-zinc-400">
                          {m.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 border-t border-white/10 pt-3.5">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                  <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-cyan-200/90 uppercase">
                    Personalidade & Entonação
                  </span>
                </div>
                <div className="space-y-2">
                  {styles.map((s) => {
                    const active = config.style === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onChangeConfig({ style: s.id })}
                        className={cn(
                          'flex w-full flex-col rounded-xl border p-3 text-left transition-all cursor-pointer',
                          active
                            ? 'border-cyan-400/70 bg-cyan-500/15'
                            : 'border-white/10 bg-zinc-900/75 hover:border-cyan-400/35 hover:bg-zinc-900'
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={cn(
                              'font-mono text-xs font-bold flex items-center gap-1.5',
                              active ? 'text-cyan-200' : 'text-zinc-100'
                            )}
                          >
                            <span>{s.icon}</span>
                            <span>{s.title}</span>
                          </span>
                          {active && <Check className="h-3.5 w-3.5 text-cyan-300" />}
                        </div>
                        <span className="mt-1 text-[10.5px] leading-snug text-zinc-400">
                          {s.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Coluna Direita: As 30 Vozes (Masculinas + Femininas) */}
            <div className="md:col-span-7">
              <VoiceSystemDropdown
                selectedVoice={config.voice}
                onSelectVoice={(voice) => onChangeConfig({ voice })}
                defaultExpanded={true}
                maxHeightClass="max-h-[380px]"
              />
            </div>
          </div>

          {/* Rodapé padrão Jarvis */}
          <div
            data-no-drag="true"
            className="flex items-center justify-between border-t border-white/10 bg-zinc-950/85 px-4 py-2.5 cursor-default"
          >
            <span className="font-mono text-[9.5px] tracking-[0.18em] text-zinc-500 uppercase truncate">
              JARVIS NEURAL AUDIO · VOZ ATIVA: {config.voice.toUpperCase()}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-cyan-400/50 bg-cyan-500/20 px-4 py-1.5 font-mono text-[10.5px] font-bold tracking-wider text-cyan-100 uppercase hover:border-cyan-400/80 hover:bg-cyan-500/35 transition cursor-pointer"
            >
              Concluir
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
