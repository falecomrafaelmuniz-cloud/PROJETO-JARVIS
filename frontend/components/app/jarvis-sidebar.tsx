'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Brain,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Database,
  FileText,
  Film,
  FolderOpen,
  GraduationCap,
  LayoutGrid,
  Mail,
  MessageCircle,
  MessageSquare,
  RotateCcw,
  ScrollText,
  Settings,
  Sparkles,
  StickyNote,
  Star,
  Stethoscope,
  TrendingUp,
  Users,
  KeyRound,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/shadcn/utils';
import type { HudPanelsState } from '@/components/app/hud-menu';
import {
  DEFAULT_JARVIS_THEME_HEX,
  JARVIS_THEME_PRESETS,
} from '@/lib/jarvis-theme';

export interface JarvisSidebarProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  onSelectAction: (actionId: string) => void;
  activePanel?: string;
  panels?: HudPanelsState;
  dataSourcesOpen?: boolean;
  memoriesOpen?: boolean;
  chatOpen?: boolean;
  learningOpen?: boolean;
  notesOpen?: boolean;
  isOrbMode?: boolean;
  themeHex?: string;
  onChangeThemeHex?: (hex: string) => void;
}

interface SidebarItemProps {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  subtitle?: string;
  active?: boolean;
  badge?: string;
  onClick: () => void;
}

function SidebarItem({ icon: Icon, label, subtitle, active, badge, onClick }: SidebarItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-all cursor-pointer',
        active
          ? 'border-zinc-600 bg-zinc-800/90 text-zinc-100'
          : 'border-transparent hover:border-zinc-800 hover:bg-zinc-900/80 text-zinc-300'
      )}
    >
      <div
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-lg border transition',
          active
            ? 'border-zinc-600 bg-zinc-700/80 text-white'
            : 'border-zinc-800 bg-zinc-900 text-zinc-400 group-hover:text-zinc-200'
        )}
      >
        <Icon className="h-3.5 w-3.5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <p className="text-xs font-medium text-zinc-100 truncate">{label}</p>
          {badge && (
            <span className="shrink-0 rounded-md bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
              {badge}
            </span>
          )}
        </div>
        {subtitle && <p className="text-[11px] text-zinc-500 truncate">{subtitle}</p>}
      </div>
    </button>
  );
}

export function JarvisSidebar({
  isOpen,
  onToggleOpen,
  onSelectAction,
  panels,
  dataSourcesOpen = false,
  memoriesOpen = false,
  chatOpen = false,
  learningOpen = false,
  notesOpen = false,
  isOrbMode = false,
  themeHex = DEFAULT_JARVIS_THEME_HEX,
  onChangeThemeHex,
}: JarvisSidebarProps) {
  const [connectedSourcesCount, setConnectedSourcesCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/data-sources', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (!active || !data?.ok || !Array.isArray(data.sources)) return;
        const count = data.sources.filter((s: { status: string }) => s.status === 'connected').length;
        setConnectedSourcesCount(count);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dataSourcesOpen]);

  if (isOrbMode) return null;

  return (
    <>
      {/* Botão de Toggle na borda esquerda (quando recolhido) */}
      {!isOpen && (
        <button
          type="button"
          onClick={onToggleOpen}
          title="Abrir Menu do Jarvis"
          className={cn(
            'fixed top-1/2 left-0 -translate-y-1/2 z-[1020]',
            'flex h-14 w-6 items-center justify-center rounded-r-xl border border-l-0 border-zinc-700/80',
            'bg-zinc-950/95 text-zinc-300 shadow-[0_0_20px_rgba(0,0,0,0.85)] backdrop-blur-xl',
            'hover:w-8 hover:bg-zinc-800 hover:text-white transition-all cursor-pointer'
          )}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      )}

      {/* Sidebar Lateral Única em Preto Carbono Neutro */}
      <aside
        data-jarvis-sidebar={isOpen ? 'open' : 'closed'}
        className={cn(
          'fixed top-0 left-0 bottom-0 z-[1030] flex flex-col font-sans',
          'w-[290px] sm:w-[305px] border-r border-zinc-800 bg-[#09090b]/95 shadow-[0_0_45px_rgba(0,0,0,0.92)] backdrop-blur-2xl',
          'transition-transform duration-300 select-none overflow-hidden',
          isOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        {/* Header do Menu */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 bg-zinc-950/90">
          <div>
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#10b981]" />
              <h2 className="text-sm font-semibold tracking-wider uppercase text-zinc-100">
                JARVIS
              </h2>
            </div>
            <p className="text-[11px] text-zinc-400">
              Central de Controle
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleOpen}
            title="Recolher menu lateral"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>

        {/* Lista Unificada */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {/* PRINCIPAL */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] tracking-wider uppercase text-zinc-500 font-semibold">
              Principal
            </p>
            <SidebarItem
              icon={MessageSquare}
              label="Chat"
              subtitle="Conversar e enviar comandos"
              active={chatOpen}
              onClick={() => onSelectAction('chat')}
            />
            <SidebarItem
              icon={BookOpen}
              label="Aprender"
              subtitle="Aulas com voz, imagens e mapa visual"
              active={learningOpen}
              onClick={() => onSelectAction('learning')}
            />
            <SidebarItem
              icon={GraduationCap}
              label="Curso de Idiomas"
              subtitle="Inglês em aulas curtas com historinha"
              active={Boolean(panels?.cursos)}
              onClick={() => onSelectAction('cursos')}
            />
            <SidebarItem
              icon={StickyNote}
              label="Anotações"
              subtitle="Captura rápida por voz ou texto"
              active={notesOpen}
              onClick={() => onSelectAction('notes')}
            />
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => onSelectAction('orb-mode')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Modo Orb
              </button>
              <button
                type="button"
                onClick={() => onSelectAction('organize')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition cursor-pointer"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Organizar
              </button>
            </div>
          </div>

          {/* FERRAMENTAS */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] tracking-wider uppercase text-zinc-500 font-semibold">
              Ferramentas
            </p>
            <SidebarItem
              icon={Users}
              label="Especialistas"
              subtitle="Cérebro, arquivos e sites"
              active={Boolean(panels?.specialists)}
              onClick={() => onSelectAction('specialists')}
            />
            <SidebarItem
              icon={KeyRound}
              label="Cofre de Logins"
              subtitle="Sites com login automático"
              active={Boolean(panels?.cofre)}
              onClick={() => onSelectAction('cofre')}
            />
            <SidebarItem
              icon={Bell}
              label="Lembretes"
              active={Boolean(panels?.reminders)}
              onClick={() => onSelectAction('reminders')}
            />
            <SidebarItem
              icon={Bot}
              label="Automações"
              active={Boolean(panels?.automations)}
              onClick={() => onSelectAction('automations')}
            />
            <SidebarItem
              icon={FolderOpen}
              label="Central de Arquivos"
              active={Boolean(panels?.files)}
              onClick={() => onSelectAction('files')}
            />
            <SidebarItem
              icon={MessageCircle}
              label="WhatsApp"
              active={Boolean(panels?.whatsapp)}
              onClick={() => onSelectAction('whatsapp')}
            />
            <SidebarItem
              icon={Mail}
              label="E-mail"
              active={Boolean(panels?.email)}
              onClick={() => onSelectAction('email')}
            />
            <SidebarItem
              icon={Stethoscope}
              label="Clínica Odonto"
              active={Boolean(panels?.clinica)}
              onClick={() => onSelectAction('clinica')}
            />
            <SidebarItem
              icon={Film}
              label="Estúdio de Vídeos"
              active={Boolean(panels?.videos)}
              onClick={() => onSelectAction('videos')}
            />
            <SidebarItem
              icon={Star}
              label="Atalhos"
              active={Boolean(panels?.favorites)}
              onClick={() => onSelectAction('favorites')}
            />
            <SidebarItem
              icon={Code2}
              label="Antigravity Code"
              active={Boolean(panels?.antigravity)}
              onClick={() => onSelectAction('antigravity')}
            />
          </div>

          {/* TRADER */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] tracking-wider uppercase text-zinc-500 font-semibold">
              Trader
            </p>
            <SidebarItem
              icon={FileText}
              label="Briefing do Dia"
              subtitle="Abertura 9h & Direção WIN / WDO"
              active={Boolean(panels?.briefing)}
              onClick={() => onSelectAction('briefing')}
            />
            <SidebarItem
              icon={TrendingUp}
              label="Financeiro / Trader B3"
              subtitle="Mini Dólar (CME) & Mini Índice"
              active={Boolean(panels?.trader)}
              onClick={() => onSelectAction('finance')}
            />
            <SidebarItem
              icon={BarChart3}
              label="Painel das Ações (IBOV)"
              subtitle="Setores · Abert. 10h & 15m"
              active={Boolean(panels?.acoes)}
              onClick={() => onSelectAction('acoes')}
            />
          </div>

          {/* DADOS & MEMÓRIA */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] tracking-wider uppercase text-zinc-500 font-semibold">
              Dados & Memória
            </p>
            <SidebarItem
              icon={Database}
              label="Central de Integrações"
              subtitle="Conexões reais deste PC"
              badge={connectedSourcesCount !== null ? `${connectedSourcesCount} ativas` : undefined}
              active={dataSourcesOpen}
              onClick={() => onSelectAction('data-sources')}
            />
            <SidebarItem
              icon={Brain}
              label="Memórias do Jarvis"
              subtitle="Registros salvos localmente"
              active={memoriesOpen}
              onClick={() => onSelectAction('memory')}
            />
          </div>

          {/* SISTEMA & APARÊNCIA */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] tracking-wider uppercase text-zinc-500 font-semibold">
              Sistema & Aparência
            </p>
            <SidebarItem
              icon={Zap}
              label="Power Hub"
              subtitle="Rotinas, Busca PC e Telegram"
              active={Boolean(panels?.powerhub)}
              onClick={() => onSelectAction('powerhub')}
            />
            <SidebarItem
              icon={Activity}
              label="Monitoramento"
              subtitle="Saúde do sistema e hardware"
              active={Boolean(panels?.system)}
              onClick={() => onSelectAction('monitoring')}
            />
            <SidebarItem
              icon={ScrollText}
              label="Logs de Atividade"
              active={Boolean(panels?.activity)}
              onClick={() => onSelectAction('logs')}
            />
            <SidebarItem
              icon={Clock}
              label="Relógio"
              active={Boolean(panels?.clock)}
              onClick={() => onSelectAction('clock')}
            />
            <SidebarItem
              icon={Settings}
              label="Voz & Estilo"
              subtitle="Vozes Gemini Live e configurações"
              onClick={() => onSelectAction('settings')}
            />
            <SidebarItem
              icon={RotateCcw}
              label="Restaurar Layout"
              onClick={() => onSelectAction('get-started')}
            />

            {onChangeThemeHex && (
              <div className="px-2 pt-2 space-y-1.5">
                <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                  Cor de Destaque
                </p>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {JARVIS_THEME_PRESETS.map((preset) => {
                    const active = themeHex.toLowerCase() === preset.hex.toLowerCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.label}
                        onClick={() => onChangeThemeHex(preset.hex)}
                        className={cn(
                          'size-5 rounded-full border transition cursor-pointer',
                          active ? 'border-white scale-110' : 'border-zinc-700 hover:scale-105'
                        )}
                        style={{ backgroundColor: preset.hex }}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Rodapé */}
        <div className="border-t border-zinc-800 bg-zinc-950/90 p-3">
          <div className="flex items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
            <span className="relative flex size-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-200">
                Sistema Online
              </p>
              <p className="text-[10px] text-zinc-400">Todos os módulos operacionais</p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
