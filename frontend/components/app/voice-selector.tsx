'use client';

import React, { useState } from 'react';
import { Check, ChevronDown, Sliders, Volume2, X } from 'lucide-react';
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
      {/* Cabeçalho estilo OSONE */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Volume2 className="h-3.5 w-3.5 text-[#ff6b00]" />
          <span className="font-mono text-[10px] font-bold tracking-[0.14em] text-zinc-200 uppercase">
            Voz do Sistema (Frequência Gemini Live)
          </span>
        </div>
        {onOpenFullModal && (
          <button
            type="button"
            onClick={onOpenFullModal}
            title="Abrir tela completa de configurações de voz"
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 hover:border-[#ff6b00]/50 hover:text-orange-200 transition cursor-pointer"
          >
            <Sliders className="h-2.5 w-2.5" />
            <span>Expandir</span>
          </button>
        )}
      </div>

      {/* Caixa principal clicável mostrando a voz atual (idêntica ao OSONE) */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className={cn(
          'flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer',
          expanded
            ? 'border-[#ff6b00]/60 bg-zinc-900/95 shadow-[0_0_20px_rgba(255,107,0,0.16)]'
            : 'border-white/12 bg-zinc-900/80 hover:border-[#ff6b00]/45 hover:bg-zinc-900'
        )}
      >
        <div className="min-w-0">
          <p className="font-sans text-xs font-bold text-[#ff6b00] leading-tight">
            {current.name}
          </p>
          <p className="mt-0.5 text-[10px] text-zinc-400 leading-tight">{current.subtitle}</p>
        </div>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200',
            expanded ? 'rotate-180 text-[#ff6b00]' : ''
          )}
        />
      </button>

      {/* Grade expansível de 2 colunas separada por MASCULINAS e FEMININAS */}
      {expanded && (
        <div
          className={cn(
            'overflow-y-auto rounded-xl border border-white/10 bg-zinc-950/95 p-2.5 space-y-3 pr-1.5',
            maxHeightClass
          )}
        >
          {/* Grupo Masculinas */}
          <div>
            <p className="mb-1.5 px-1 font-mono text-[9px] font-bold tracking-[0.18em] text-zinc-400 uppercase">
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
                        ? 'border-[#ff6b00]/70 bg-[#ff6b00]/15 shadow-[0_0_14px_rgba(255,107,0,0.2)]'
                        : 'border-white/8 bg-zinc-900/70 hover:border-white/25 hover:bg-zinc-900'
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className={cn(
                          'text-xs font-bold truncate',
                          isSelected ? 'text-[#ff6b00]' : 'text-zinc-100 group-hover:text-white'
                        )}
                      >
                        {voice.name}
                      </span>
                      {isSelected && <Check className="h-3 w-3 shrink-0 text-[#ff6b00]" />}
                    </div>
                    <span className="mt-0.5 text-[9.5px] text-zinc-400 truncate w-full">
                      {voice.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Grupo Femininas */}
          <div>
            <p className="mb-1.5 px-1 font-mono text-[9px] font-bold tracking-[0.18em] text-zinc-400 uppercase">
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
                        ? 'border-[#ff6b00]/70 bg-[#ff6b00]/15 shadow-[0_0_14px_rgba(255,107,0,0.2)]'
                        : 'border-white/8 bg-zinc-900/70 hover:border-white/25 hover:bg-zinc-900'
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className={cn(
                          'text-xs font-bold truncate',
                          isSelected ? 'text-[#ff6b00]' : 'text-zinc-100 group-hover:text-white'
                        )}
                      >
                        {voice.name}
                      </span>
                      {isSelected && <Check className="h-3 w-3 shrink-0 text-[#ff6b00]" />}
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
  if (!isOpen) return null;

  const models: { id: JarvisLiveModel; title: string; desc: string }[] = [
    {
      id: 'gemini-3.8-live',
      title: 'Gemini 3.8 Live (recomendado)',
      desc: 'Modelo estável e ultrarrápido do Gemini para voz em tempo real (0,4s a 0,8s).',
    },
    {
      id: 'gemini-2.5-flash-native-audio-preview-12-2025',
      title: 'Gemini 2.5 Native Audio (clássico 1º Jarvis)',
      desc: 'Sintetizador original de julho com timbre clássico nativo do 1º Jarvis.',
    },
  ];

  const styles: { id: JarvisVoiceStyle; title: string; desc: string }[] = [
    {
      id: 'descolado',
      title: 'Descolado & Parceiro',
      desc: 'Entonação viva, leve, moderna e com humor fino (temperature 0.65).',
    },
    {
      id: 'executivo',
      title: 'Executivo & Sério',
      desc: 'Entonação calma, reservada, direta e formal (temperature 0.30).',
    },
  ];

  return (
    <div
      data-no-bg-toggle="true"
      className="pointer-events-auto fixed inset-0 z-[1300] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-orange-500/25 bg-[#0b0b0e] text-zinc-100 shadow-[0_0_60px_rgba(0,0,0,0.9)]"
      >
        {/* Cabeçalho estilo OSONE Configurações */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="font-serif text-xl italic font-semibold text-white">Configurações</h2>
            <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] tracking-[0.22em] text-[#ff6b00] uppercase">
              <span className="size-1.5 rounded-full bg-[#ff6b00]" />
              JARVIS SYSTEM V3.0 · VOZ E FREQUÊNCIA GEMINI LIVE
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo em 2 colunas igual à tela de Configurações */}
        <div className="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-6 md:grid-cols-12">
          {/* Coluna Esquerda: Modelo Ao Vivo + Personalidade */}
          <div className="space-y-5 md:col-span-5">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Volume2 className="h-3.5 w-3.5 text-[#ff6b00]" />
                <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-zinc-300 uppercase">
                  Modelo da Voz Ao Vivo
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-zinc-400">
                Escolha o motor de síntese em tempo real. Ao clicar em qualquer opção ou voz ao
                lado, o Jarvis aplica imediatamente e fala uma confirmação na nova voz.
              </p>
              <div className="space-y-2 pt-1">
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
                          ? 'border-[#ff6b00]/70 bg-[#ff6b00]/12 shadow-[0_0_18px_rgba(255,107,0,0.15)]'
                          : 'border-white/10 bg-zinc-900/70 hover:border-white/25'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={cn(
                            'text-xs font-bold',
                            active ? 'text-[#ff6b00]' : 'text-zinc-100'
                          )}
                        >
                          {m.title}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 text-[#ff6b00]" />}
                      </div>
                      <span className="mt-1 text-[10.5px] leading-snug text-zinc-400">
                        {m.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 border-t border-white/10 pt-4">
              <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-zinc-300 uppercase">
                Personalidade & Entonação
              </span>
              <div className="space-y-2 pt-1">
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
                          ? 'border-[#ff6b00]/70 bg-[#ff6b00]/12 shadow-[0_0_18px_rgba(255,107,0,0.15)]'
                          : 'border-white/10 bg-zinc-900/70 hover:border-white/25'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={cn(
                            'text-xs font-bold',
                            active ? 'text-[#ff6b00]' : 'text-zinc-100'
                          )}
                        >
                          {s.title}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 text-[#ff6b00]" />}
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

          {/* Coluna Direita: VOZ DO SISTEMA (FREQUÊNCIA GEMINI LIVE) com todas as 30 vozes */}
          <div className="md:col-span-7">
            <VoiceSystemDropdown
              selectedVoice={config.voice}
              onSelectVoice={(voice) => onChangeConfig({ voice })}
              defaultExpanded={true}
              maxHeightClass="max-h-[420px]"
            />
          </div>
        </div>

        {/* Rodapé estilo OSONE */}
        <div className="flex items-center justify-between border-t border-white/10 bg-zinc-950/90 px-6 py-3.5">
          <span className="font-mono text-[10px] tracking-[0.2em] text-zinc-500 uppercase">
            QUANTUM ENCRYPTED TUNNEL ACTIVE · 30 VOZES GEMINI LIVE
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-gradient-to-r from-[#ff6b00] to-[#ff4500] px-5 py-2 font-mono text-xs font-bold tracking-wider text-white uppercase shadow-[0_0_20px_rgba(255,107,0,0.4)] hover:from-[#ff7a1a] hover:to-[#ff5500] transition cursor-pointer"
          >
            Consolidar Parâmetros
          </button>
        </div>
      </div>
    </div>
  );
}
