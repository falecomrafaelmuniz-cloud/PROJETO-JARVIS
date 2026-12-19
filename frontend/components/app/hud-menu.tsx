'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  ChevronDown,
  Clock,
  Code2,
  Film,
  FolderOpen,
  Hand,
  LayoutGrid,
  Mail,
  MessageCircle,
  Newspaper,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
  Stethoscope,
  TrendingUp,
  Users,
  Zap,
  GraduationCap,
  KeyRound,
} from 'lucide-react';
import { VoiceSystemDropdown } from '@/components/app/voice-selector';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import {
  DEFAULT_JARVIS_THEME_HEX,
  JARVIS_THEME_PRESETS,
} from '@/lib/jarvis-theme';
import type { JarvisVoiceConfig } from '@/lib/jarvis-voices';
import { cn } from '@/lib/shadcn/utils';

export type HudPanelId =
  | 'system'
  | 'clock'
  | 'activity'
  | 'trader'
  | 'acoes'
  | 'briefing'
  | 'automations'
  | 'reminders'
  | 'favorites'
  | 'email'
  | 'files'
  | 'neural'
  | 'videos'
  | 'antigravity'
  | 'powerhub'
  | 'whatsapp'
  | 'clinica'
  | 'specialists'
  | 'cofre'
  | 'cursos';

export type HudPanelsState = Record<HudPanelId, boolean>;

export const DEFAULT_HUD_PANELS: HudPanelsState = {
  system: false,
  clock: false,
  activity: false,
  trader: false,
  acoes: false,
  briefing: false,
  automations: false,
  reminders: false,
  favorites: false,
  email: false,
  files: false,
  neural: false,
  videos: false,
  antigravity: false,
  powerhub: false,
  whatsapp: false,
  clinica: false,
  specialists: false,
  cofre: false,
  cursos: false,
};

interface HudMenuProps {
  panels: HudPanelsState;
  onTogglePanel: (id: HudPanelId) => void;
  onOpenNeuralConfig: () => void;
  onResetLayout: () => void;
  onOrganizeLayout?: () => void;
  orbStyle?: 'vanta' | 'quantum';
  onToggleOrbStyle?: () => void;
  voiceConfig?: JarvisVoiceConfig;
  onChangeVoiceConfig?: (next: Partial<JarvisVoiceConfig>) => void;
  onOpenVoiceModal?: () => void;
  themeHex?: string;
  onChangeThemeHex?: (hex: string) => void;
  docked?: boolean;
  orbMode?: boolean;
  onToggleOrbMode?: () => void;
  compactMode?: boolean;
  onToggleCompactMode?: () => void;
}

interface MenuItemDef {
  id: HudPanelId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const MENU_ITEMS: MenuItemDef[] = [
  { id: 'system', label: 'Sistema', icon: Activity },
  { id: 'clock', label: 'Relógio', icon: Clock },
  { id: 'activity', label: 'Atividades', icon: Zap },
  { id: 'files', label: 'Central de Arquivos', icon: FolderOpen },
  { id: 'trader', label: 'Trader B3', icon: TrendingUp },
  { id: 'acoes', label: 'Ações IBOV (15m)', icon: BarChart3 },
  { id: 'briefing', label: 'Briefing 9h (WIN/WDO)', icon: Newspaper },
  { id: 'automations', label: 'Automações', icon: Bot },
  { id: 'reminders', label: 'Lembretes', icon: Bell },
  { id: 'favorites', label: 'Atalhos', icon: Star },
  { id: 'email', label: 'E-mail', icon: Mail },
  { id: 'neural', label: 'Rede Neural', icon: Sparkles },
  { id: 'antigravity', label: 'Antigravity Code', icon: Code2 },
  { id: 'videos', label: 'Vídeos', icon: Film },
  { id: 'powerhub', label: 'Power Hub', icon: Zap },
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { id: 'clinica', label: 'Clínica Odonto', icon: Stethoscope },
  { id: 'specialists', label: 'Especialistas', icon: Users },
  { id: 'cofre', label: 'Cofre de Logins', icon: KeyRound },
  { id: 'cursos', label: 'Curso de Idiomas', icon: GraduationCap },
];

export function HudMenu({
  panels,
  onTogglePanel,
  onOpenNeuralConfig,
  onResetLayout,
  onOrganizeLayout,
  orbStyle = 'vanta',
  onToggleOrbStyle,
  voiceConfig,
  onChangeVoiceConfig,
  onOpenVoiceModal,
  themeHex = DEFAULT_JARVIS_THEME_HEX,
  onChangeThemeHex,
  docked = false,
  orbMode = false,
  onToggleOrbMode,
  compactMode,
  onToggleCompactMode,
}: HudMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { style, isDragging, wasDragged, dragHandlers } =
    useDraggableFloating('jarvis-pos-hud-menu-v1');

  useEffect(() => {
    if (!open) return;
    const handlePointerDownOutside = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, [open]);

  const activeCount = MENU_ITEMS.filter((item) => panels[item.id]).length;

  return (
    <div
      ref={containerRef}
      style={docked ? undefined : style}
      {...(docked ? { 'data-no-drag': 'true' } : dragHandlers)}
      className={cn(
        docked
          ? 'relative ml-1 select-none'
          : 'fixed top-3 left-1/2 z-[1000] -translate-x-1/2 select-none',
        !docked && (open || isDragging) ? 'z-[1100]' : '',
        docked && open ? 'z-[1100]' : ''
      )}
    >
      {docked ? (
        <button
          type="button"
          data-no-drag="true"
          onClick={() => setOpen((prev) => !prev)}
          title="Abrir menu de painéis do Jarvis"
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium tracking-wide transition cursor-pointer',
            open
              ? 'border-cyan-400/60 bg-cyan-500/30 text-cyan-200'
              : 'border-cyan-400/25 bg-cyan-500/10 text-cyan-300/90 hover:border-cyan-400/45 hover:bg-cyan-500/20'
          )}
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Painéis</span>
          <span className="rounded-full border border-cyan-300/30 bg-cyan-400/15 px-1.5 py-0.2 text-[10px] font-semibold text-cyan-200">
            {activeCount}/{MENU_ITEMS.length}
          </span>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 transition-transform duration-200',
              open ? 'rotate-0' : 'rotate-180'
            )}
          />
        </button>
      ) : (
        <div className="flex items-center gap-1 rounded-full border border-cyan-300/35 bg-[#070709]/90 p-1 text-xs text-cyan-100 shadow-[0_10px_30px_rgba(0,0,0,0.85)] backdrop-blur-md">
          <span
            data-drag-handle="true"
            title="Segure e arraste para mover o menu"
            aria-label="Mover menu"
            className="inline-flex h-6 w-6 cursor-grab items-center justify-center rounded-full text-cyan-300/75 transition hover:bg-cyan-400/15 hover:text-cyan-100 active:cursor-grabbing"
          >
            <Hand className="h-3 w-3" />
          </span>

          <button
            type="button"
            data-no-drag="true"
            onClick={() => {
              if (!wasDragged()) setOpen((prev) => !prev);
            }}
            className="inline-flex items-center gap-2 rounded-full px-2.5 py-1 font-medium tracking-wide transition hover:bg-cyan-400/15 cursor-pointer"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-cyan-300" />
            <span>Painéis</span>
            <span className="rounded-full border border-cyan-300/30 bg-cyan-400/15 px-1.5 py-0.2 text-[10px] font-semibold text-cyan-200">
              {activeCount}/{MENU_ITEMS.length}
            </span>
            <ChevronDown
              className={cn(
                'h-3.5 w-3.5 text-cyan-300/80 transition-transform duration-200',
                open ? 'rotate-180' : ''
              )}
            />
          </button>
        </div>
      )}

      {open && (
        <div
          data-no-drag="true"
          style={{
            ...(docked ? {} : { marginLeft: '50%' }),
            boxShadow:
              '0 24px 60px rgba(0,0,0,0.92), 0 0 32px color-mix(in srgb, var(--color-cyan-500, #ff5500) 20%, transparent)',
          }}
          className={cn(
            'w-[365px] sm:w-[400px] max-h-[82vh] overflow-y-auto rounded-2xl border border-cyan-400/35 bg-[#07070a]/96 p-3.5 text-zinc-100 backdrop-blur-2xl select-none',
            docked
              ? 'absolute bottom-full left-1/2 z-[1100] mb-3 -translate-x-1/2'
              : 'mt-2 -translate-x-1/2'
          )}
        >
          {/* Cabeçalho */}
          <div className="mb-2.5 flex items-center justify-between border-b border-cyan-400/20 pb-2">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-cyan-400 shadow-[0_0_8px_currentColor] animate-pulse" />
              <p className="text-[11px] font-mono font-bold tracking-[0.2em] text-cyan-200 uppercase">
                PAINÉIS DO JARVIS
              </p>
            </div>
            <span className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[9px] font-mono font-semibold text-cyan-300">
              {activeCount}/{MENU_ITEMS.length} ATIVOS
            </span>
          </div>

          {/* Barra de Ações Rápidas */}
          <div className="grid grid-cols-4 gap-1.5 mb-3">
            {(onToggleOrbMode || onToggleCompactMode) && (
              <button
                type="button"
                onClick={onToggleOrbMode || onToggleCompactMode}
                title={
                  orbMode || compactMode
                    ? 'Expandir para modo completo'
                    : 'Ativar Modo Orb (apenas o Orb flutuante 5x5 cm)'
                }
                className={cn(
                  'flex h-8 w-full items-center justify-center gap-1 rounded-lg border text-[10px] font-mono font-medium transition cursor-pointer px-1 text-center',
                  orbMode || compactMode
                    ? 'border-cyan-400/65 bg-cyan-500/25 text-cyan-100'
                    : 'border-cyan-400/30 bg-cyan-500/10 text-cyan-200 hover:border-cyan-400/60 hover:bg-cyan-500/20'
                )}
              >
                <Sparkles className="h-3 w-3 shrink-0" />
                <span className="truncate">{orbMode || compactMode ? 'Expandir' : 'Modo Orb'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onResetLayout}
              title="Restaurar layout padrão de 3 janelas (Sistema, Relógio e Atividades)"
              className="flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-1 text-[10px] font-mono font-medium text-cyan-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/20 cursor-pointer text-center"
            >
              <RotateCcw className="h-3 w-3 shrink-0" />
              <span className="truncate">Padrão</span>
            </button>

            {onOrganizeLayout && (
              <button
                type="button"
                onClick={onOrganizeLayout}
                title="Distribuir painéis abertos de forma organizada e sem sobreposição"
                className="flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-1 text-[10px] font-mono font-medium text-cyan-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/20 cursor-pointer text-center"
              >
                <LayoutGrid className="h-3 w-3 shrink-0" />
                <span className="truncate">Organizar</span>
              </button>
            )}

            {onToggleOrbStyle && (
              <button
                type="button"
                onClick={onToggleOrbStyle}
                title="Estilo do Orb Quântico"
                className="flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-1 text-[10px] font-mono font-medium text-cyan-100 transition hover:border-cyan-400/60 hover:bg-cyan-500/25 cursor-pointer text-center"
              >
                <Sparkles className="h-3 w-3 shrink-0 text-cyan-300" />
                <span className="truncate">{orbStyle === 'quantum' ? 'Quântico' : 'Clássico'}</span>
              </button>
            )}
          </div>

          {/* Lista de Painéis em Preto Carbono Neutro (zero azulado) */}
          <div className="grid grid-cols-2 gap-1.5">
            {MENU_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = panels[id];
              return (
                <div key={id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onTogglePanel(id)}
                    className={cn(
                      'flex flex-1 items-center justify-between rounded-lg border px-2.5 py-2 text-left text-[11px] font-medium transition cursor-pointer',
                      active
                        ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                        : 'border-white/10 bg-zinc-900/80 text-zinc-300 hover:border-cyan-400/40 hover:bg-zinc-900 hover:text-cyan-100'
                    )}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Icon
                        className={cn(
                          'h-3.5 w-3.5 shrink-0',
                          active ? 'text-cyan-300' : 'text-zinc-400'
                        )}
                      />
                      <span className="truncate">{label}</span>
                    </span>
                    <span
                      className={cn(
                        'ml-1.5 h-2 w-2 shrink-0 rounded-full',
                        active
                          ? 'bg-cyan-400 shadow-[0_0_8px_currentColor]'
                          : 'bg-zinc-700'
                      )}
                    />
                  </button>
                  {id === 'neural' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!panels.neural) {
                          onTogglePanel('neural');
                        }
                        onOpenNeuralConfig();
                        setOpen(false);
                      }}
                      title="Configurar cores e densidade da Rede Neural"
                      aria-label="Configurar Rede Neural"
                      className="inline-flex h-full items-center justify-center rounded-lg border border-white/10 bg-zinc-900/80 px-2 text-cyan-300/80 transition hover:border-cyan-400/50 hover:bg-cyan-500/15 hover:text-cyan-100 cursor-pointer"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Seletor de Voz do Sistema na paleta nativa do Jarvis */}
          {voiceConfig && onChangeVoiceConfig && (
            <div className="mt-3 border-t border-cyan-400/15 pt-2.5 space-y-2">
              <VoiceSystemDropdown
                selectedVoice={voiceConfig.voice}
                onSelectVoice={(voice) => onChangeVoiceConfig({ voice })}
                maxHeightClass="max-h-[200px]"
                onOpenFullModal={() => {
                  setOpen(false);
                  onOpenVoiceModal?.();
                }}
              />
              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => onChangeVoiceConfig({ style: 'descolado' })}
                  title="Entonação Descolada & Parceira (temperature 0.65)"
                  className={cn(
                    'flex h-7 items-center justify-center gap-1 rounded-lg border px-2 text-[10px] font-mono font-semibold transition cursor-pointer',
                    voiceConfig.style === 'descolado'
                      ? 'border-cyan-400/65 bg-cyan-500/20 text-cyan-100'
                      : 'border-white/10 bg-zinc-900/80 text-zinc-400 hover:border-cyan-400/35 hover:text-zinc-200'
                  )}
                >
                  <span>😎</span>
                  <span className="truncate">Tom Descolado</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeVoiceConfig({ style: 'executivo' })}
                  title="Entonação Executiva & Séria (temperature 0.30)"
                  className={cn(
                    'flex h-7 items-center justify-center gap-1 rounded-lg border px-2 text-[10px] font-mono font-semibold transition cursor-pointer',
                    voiceConfig.style === 'executivo'
                      ? 'border-cyan-400/65 bg-cyan-500/20 text-cyan-100'
                      : 'border-white/10 bg-zinc-900/80 text-zinc-400 hover:border-cyan-400/35 hover:text-zinc-200'
                  )}
                >
                  <span>🎩</span>
                  <span className="truncate">Tom Executivo</span>
                </button>
              </div>
            </div>
          )}

          {/* Cor do Jarvis */}
          {onChangeThemeHex && (
            <div className="mt-3 border-t border-cyan-400/15 pt-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-semibold tracking-[0.16em] text-cyan-200/85 uppercase">
                  Cor do Jarvis (Orb + Painéis)
                </span>
                <button
                  type="button"
                  onClick={() => onChangeThemeHex(DEFAULT_JARVIS_THEME_HEX)}
                  className="text-[10px] font-medium text-cyan-300/80 hover:text-cyan-100 cursor-pointer"
                >
                  Padrão
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {JARVIS_THEME_PRESETS.map((preset) => {
                  const isSelected = themeHex.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onChangeThemeHex(preset.hex)}
                      title={preset.label}
                      aria-label={`Cor ${preset.label}`}
                      style={{ backgroundColor: preset.hex }}
                      className={cn(
                        'size-6 rounded-full border transition-transform hover:scale-110 cursor-pointer',
                        isSelected
                          ? 'scale-110 border-white ring-2 ring-white/60'
                          : 'border-white/25'
                      )}
                    />
                  );
                })}
                <label
                  title="Escolher qualquer cor personalizada"
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-cyan-400/35 bg-zinc-900/90 px-2 text-[10px] font-semibold text-cyan-100 hover:border-cyan-400/70"
                >
                  <span>Outra</span>
                  <input
                    type="color"
                    value={themeHex}
                    onChange={(e) => onChangeThemeHex(e.target.value)}
                    aria-label="Escolher cor personalizada do Jarvis"
                    className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
