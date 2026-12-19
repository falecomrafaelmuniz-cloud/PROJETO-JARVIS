'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, LayoutGrid, MessageCircle, Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useRemoteParticipants,
  useRoomContext,
  useSessionContext,
  useSessionMessages,
  useTrackVolume,
  useVoiceAssistant,
} from '@livekit/components-react';
import { RoomEvent } from 'livekit-client';
import type { AppConfig } from '@/app-config';
import {
  AgentControlBar,
  type AgentControlBarControls,
} from '@/components/agents-ui/agent-control-bar';
import { ActivityPanel } from '@/components/app/activity-panel';
import { AntigravityPanel } from '@/components/app/antigravity-panel';
import { AutomationsPanel } from '@/components/app/automations-panel';
import { ClockWidget } from '@/components/app/clock-widget';
import { EmailComposer } from '@/components/app/email-composer';
import {
  DEFAULT_HUD_PANELS,
  type HudPanelId,
  type HudPanelsState,
} from '@/components/app/hud-menu';
import { LocationSharing } from '@/components/app/location-sharing';
import { RemindersPanel } from '@/components/app/reminders-panel';
import { FavoritesPanel } from '@/components/app/favorites-panel';
import { SystemDashboard } from '@/components/app/system-dashboard';
import { NeuralNetworkVisualizer } from '@/components/app/neural-network';
import { QuantPanel } from '@/components/app/quant-panel';
import { TileLayout } from '@/components/app/tile-layout';
import { WorkspaceFilesPanel } from '@/components/app/workspace-files-panel';
import { QuantumParticleOrb } from '@/components/app/quantum-particle-orb';
import { VideoStudioPanel } from '@/components/app/video-studio-panel';
import { JarvisSidebar } from '@/components/app/jarvis-sidebar';
import { DataSourcesPanel } from '@/components/app/data-sources-panel';
import { MemoriesPanel } from '@/components/app/memories-panel';
import { PowerHubPanel } from '@/components/app/power-hub-panel';
import { WhatsAppPanel } from '@/components/app/whatsapp-panel';
import { ClinicaOdontoPanel } from '@/components/app/clinica-odonto-panel';
import { BriefingPanel } from '@/components/app/briefing-panel';
import { AcoesPanel } from '@/components/app/acoes-panel';
import { SpecialistsPanel } from '@/components/app/specialists-panel';
import { CofrePanel } from '@/components/app/cofre-panel';
import { CursosPanel } from '@/components/app/cursos/cursos-panel';
import { QuickNotesPanel } from '@/components/app/quick-notes-panel';
import { LearningPanel } from '@/components/app/learning-panel';
import { VoiceSettingsModal } from '@/components/app/voice-selector';
import type { JarvisVoiceConfig } from '@/lib/jarvis-voices';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import {
  calculateLayoutPositions,
  calculateSinglePanelTransform,
  HUD_PANEL_STORAGE_KEYS,
  type LayoutMode,
} from '@/lib/hud-layout-manager';
import { organizeHudPanelsDom, positionSinglePanelDom } from '@/lib/hud-dom-layout';
import {
  applyJarvisThemeHex,
  DEFAULT_JARVIS_THEME_HEX,
  hexToNumber,
  loadJarvisThemeHex,
  saveJarvisThemeHex,
} from '@/lib/jarvis-theme';
import { cn } from '@/lib/shadcn/utils';
import { Shimmer } from '../ai-elements/shimmer';

const MotionBottom = motion.create('div');

const MotionMessage = motion.create(Shimmer);

const BOTTOM_VIEW_MOTION_PROPS = {
  variants: {
    visible: {
      opacity: 1,
      translateY: '0%',
    },
    hidden: {
      opacity: 0,
      translateY: '100%',
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
  transition: {
    duration: 0.3,
    delay: 0.5,
    ease: 'easeOut' as const,
  },
};

const SHIMMER_MOTION_PROPS = {
  variants: {
    visible: {
      opacity: 1,
      transition: {
        ease: 'easeIn' as const,
        duration: 0.5,
        delay: 0.8,
      },
    },
    hidden: {
      opacity: 0,
      transition: {
        ease: 'easeIn' as const,
        duration: 0.5,
        delay: 0,
      },
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
};

interface FadeProps {
  top?: boolean;
  bottom?: boolean;
  className?: string;
}

export function Fade({ top = false, bottom = false, className }: FadeProps) {
  return (
    <div
      className={cn(
        'from-background pointer-events-none h-4 bg-linear-to-b to-transparent',
        top && 'bg-linear-to-b',
        bottom && 'bg-linear-to-t',
        className
      )}
    />
  );
}

interface SessionViewProps {
  appConfig: AppConfig;
  onManualDisconnect?: () => void;
}

interface P5Instance {
  pixelDensity?: (val: number) => void;
  frameRate?: (fps: number) => void;
  noLoop?: () => void;
  loop?: () => void;
}

interface VantaEffect {
  options: { chaos: number };
  p5?: P5Instance;
  setOptions(options: { chaos: number }): void;
  destroy(): void;
}

interface VantaTrunkOptions {
  el: HTMLDivElement;
  p5: unknown;
  mouseControls: boolean;
  touchControls: boolean;
  gyroControls: boolean;
  minHeight: number;
  minWidth: number;
  scale: number;
  scaleMobile: number;
  color: number;
  backgroundColor: number;
  spacing: number;
  chaos: number;
}

type VantaWindow = Window & {
  VANTA?: {
    TRUNK?: (options: VantaTrunkOptions) => VantaEffect;
  };
  p5?: unknown;
};

// --- Sub-componente para controle de performance da Orb ---
const VantaController = ({ vantaRef }: { vantaRef: React.RefObject<VantaEffect | null> }) => {
  const { audioTrack } = useVoiceAssistant();
  const volume = useTrackVolume(audioTrack);

  useEffect(() => {
    const effect = vantaRef.current;
    if (!effect) return;

    // Atualizar Chaos conforme Volume (Reatividade à voz)
    const baseChaos = 3.0;
    const voiceChaos = volume * 7.0;
    const finalChaos = baseChaos + voiceChaos;

    if (Math.abs(effect.options.chaos - finalChaos) > 0.05) {
      effect.options.chaos = finalChaos;
    }
  }, [volume, vantaRef]);

  return null;
};

// --- Componente Modular da Orb com seu próprio ciclo de vida ---
const VantaOrb = ({
  color,
  vantaRef,
}: {
  color: number;
  vantaRef: React.RefObject<VantaEffect | null>;
}) => {
  const localRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vantaEffect: VantaEffect | null = null;
    let attempts = 0;
    let initTimer: ReturnType<typeof setTimeout> | undefined;

    const handleVisibilityChange = () => {
      if (!vantaEffect?.p5) return;
      try {
        if (document.hidden) {
          vantaEffect.p5.noLoop?.();
        } else {
          vantaEffect.p5.loop?.();
        }
      } catch {
        // ignora se o p5 ainda estiver inicializando
      }
    };

    const tryInitVanta = () => {
      const el = localRef.current;
      const win = window as VantaWindow;
      const trunk = win.VANTA?.TRUNK;
      const p5 = win.p5;

      if (el && trunk && p5) {
        try {
          // A cor agora vem via prop
          vantaEffect = trunk({
            el: el,
            p5,
            mouseControls: false,
            touchControls: false,
            gyroControls: false,
            minHeight: 200.0,
            minWidth: 200.0,
            scale: 1.0,
            scaleMobile: 1.0,
            color: color,
            backgroundColor: 0x000000,
            spacing: 0.0,
            chaos: 3.0,
          });
          if (vantaEffect?.p5) {
            try {
              vantaEffect.p5.pixelDensity?.(1);
              vantaEffect.p5.frameRate?.(36);
            } catch {
              // fallback silencioso
            }
          }
          vantaRef.current = vantaEffect;
        } catch (error) {
          console.error('Vanta Orb Init Error:', error);
          attempts++;
          if (attempts < 10) initTimer = setTimeout(tryInitVanta, 500);
        }
      } else {
        attempts++;
        if (attempts < 50) initTimer = setTimeout(tryInitVanta, 100);
      }
    };

    tryInitVanta();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearTimeout(initTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (vantaEffect) {
        try {
          if (vantaRef.current === vantaEffect) {
            vantaRef.current = null;
          }
          vantaEffect.destroy();
        } catch (error) {
          console.error('Vanta Orb Cleanup Error:', error);
        }
      }
    };
  }, [color, vantaRef]);

  return (
    <div
      ref={localRef}
      className="h-[1000px] w-[1000px]"
      style={{
        transform: 'scale(0.5) translateY(-15%)',
        transformOrigin: 'center center',
      }}
    />
  );
};

export const SessionView = ({
  appConfig,
  onManualDisconnect,
  ...props
}: React.ComponentProps<'section'> & SessionViewProps) => {
  const room = useRoomContext();
  const session = useSessionContext();
  const { state: agentState } = useVoiceAssistant();
  const { messages } = useSessionMessages(session);
  const [chatOpen, setChatOpen] = useState(false);
  const [learningOpen, setLearningOpen] = useState(false);
  const [quickNotesOpen, setQuickNotesOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dataSourcesOpen, setDataSourcesOpen] = useState(false);
  const [memoriesOpen, setMemoriesOpen] = useState(false);

  useEffect(() => {
    const closeSidebar = () => setSidebarOpen(false);
    window.addEventListener('jarvis:close-hud-sidebar', closeSidebar);
    return () => window.removeEventListener('jarvis:close-hud-sidebar', closeSidebar);
  }, []);
  const [hudPanels, setHudPanels] = useState<HudPanelsState>(DEFAULT_HUD_PANELS);
  const hudPanelsRef = useRef<HudPanelsState>(DEFAULT_HUD_PANELS);
  useEffect(() => {
    hudPanelsRef.current = hudPanels;
  }, [hudPanels]);
  const [neuralConfigSignal, setNeuralConfigSignal] = useState(0);
  const [orbStyle, setOrbStyle] = useState<'vanta' | 'quantum'>('quantum');
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [voiceConfig, setVoiceConfig] = useState<JarvisVoiceConfig>({
    voice: 'Puck',
    style: 'descolado',
    model: 'gemini-3.8-live',
  });
  const [themeHex, setThemeHex] = useState<string>(DEFAULT_JARVIS_THEME_HEX);

  useEffect(() => {
    let active = true;
    try {
      const cached = localStorage.getItem('jarvis-voice-config-v2');
      if (cached) {
        const parsed = JSON.parse(cached) as Partial<JarvisVoiceConfig>;
        if (parsed.voice && parsed.style && parsed.model) {
          setVoiceConfig(parsed as JarvisVoiceConfig);
        }
      }
    } catch {}
    fetch('/api/voice-style', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.voice) return;
        const nextCfg: JarvisVoiceConfig = {
          voice: String(data.voice),
          style: data.style === 'executivo' ? 'executivo' : 'descolado',
          model:
            data.model === 'gemini-2.5-flash-native-audio-preview-12-2025'
              ? 'gemini-2.5-flash-native-audio-preview-12-2025'
              : 'gemini-3.8-live',
        };
        setVoiceConfig(nextCfg);
        try {
          localStorage.setItem('jarvis-voice-config-v2', JSON.stringify(nextCfg));
        } catch {}
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleChangeVoiceConfig = useCallback(
    async (partial: Partial<JarvisVoiceConfig>) => {
      let merged!: JarvisVoiceConfig;
      setVoiceConfig((prev) => {
        merged = { ...prev, ...partial };
        try {
          localStorage.setItem('jarvis-voice-config-v2', JSON.stringify(merged));
        } catch {}
        return merged;
      });
      try {
        await fetch('/api/voice-style', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(partial),
        });
      } catch {}
      try {
        if (room?.localParticipant) {
          const payload = new TextEncoder().encode(
            JSON.stringify({
              type: 'jarvis_set_voice_config',
              ...partial,
            })
          );
          await room.localParticipant.publishData(payload, {
            reliable: true,
            topic: 'jarvis.hud',
          });
        }
      } catch {}
    },
    [room]
  );

  useEffect(() => {
    const savedTheme = loadJarvisThemeHex();
    setThemeHex(savedTheme);
    applyJarvisThemeHex(savedTheme);
  }, []);

  const handleChangeThemeHex = useCallback((hex: string) => {
    const saved = saveJarvisThemeHex(hex);
    setThemeHex(saved);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('jarvis-orb-style-v1', 'quantum');
      setOrbStyle('quantum');
    } catch {}
  }, []);

  const toggleOrbStyle = useCallback(() => {
    setOrbStyle('quantum');
  }, []);

  const [isOrbMode, setIsOrbMode] = useState(false);

  useEffect(() => {
    // Regra de entrada: sempre iniciar em Modo Clássico maximizado pegando toda a tela
    setIsOrbMode(false);
    try {
      localStorage.setItem('jarvis-orb-mode-v1', 'false');
      localStorage.setItem('jarvis-hud-compact-v1', 'false');
      const desktop = (
        window as unknown as {
          jarvisDesktop?: {
            setOrbMode?: (b: boolean) => void;
            setMaximizeWindow?: (b: boolean) => Promise<boolean>;
          };
        }
      ).jarvisDesktop;
      desktop?.setOrbMode?.(false);
      window.setTimeout(() => {
        void desktop?.setMaximizeWindow?.(true);
      }, 80);
    } catch {}
  }, []);

  // Auto-selecionar microfone profissional configurado
  useEffect(() => {
    if (!room?.localParticipant) return;
    const preferredLabel = process.env.NEXT_PUBLIC_JARVIS_PREFERRED_MIC_LABEL?.toLowerCase();
    if (!preferredLabel) return;

    let mounted = true;
    const selectPreferredMic = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter((d) => d.kind === 'audioinput' && d.label);
        const match = audioInputs.find((d) => d.label.toLowerCase().includes(preferredLabel));
        if (match && mounted) {
          await room.switchActiveDevice('audioinput', match.deviceId);
          console.log('[JARVIS] Microfone profissional selecionado:', match.label);
        }
      } catch (e) {
        console.warn('[JARVIS] Falha ao selecionar microfone preferido:', e);
      }
    };

    // Aguardar room estar conectado
    if (room.state === 'connected') {
      selectPreferredMic();
    } else {
      const onConnected = () => {
        room.off(RoomEvent.Connected, onConnected);
        selectPreferredMic();
      };
      room.on(RoomEvent.Connected, onConnected);
      return () => {
        mounted = false;
        room.off(RoomEvent.Connected, onConnected);
      };
    }
  }, [room]);

  const toggleOrbMode = useCallback(() => {
    setIsOrbMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('jarvis-orb-mode-v1', String(next));
        if (typeof window !== 'undefined' && (window as unknown as { jarvisDesktop?: { setOrbMode: (b: boolean) => void } }).jarvisDesktop) {
          (window as unknown as { jarvisDesktop: { setOrbMode: (b: boolean) => void } }).jarvisDesktop.setOrbMode(next);
        }
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      (window as unknown as { jarvisDesktop?: { onToggleOrbMode?: (cb: () => void) => () => void } }).jarvisDesktop
        ?.onToggleOrbMode
    ) {
      const unsub = (
        window as unknown as { jarvisDesktop: { onToggleOrbMode: (cb: () => void) => () => void } }
      ).jarvisDesktop.onToggleOrbMode(() => {
        toggleOrbMode();
      });
      return unsub;
    }
  }, [toggleOrbMode]);

  // Escuta comandos de voz para abrir/fechar/alternar painéis do HUD em tempo real
  useEffect(() => {
    if (!room) return;
    const handleData = (
      payload: Uint8Array,
      _participant?: unknown,
      _kind?: unknown,
      topic?: string
    ) => {
      if (topic !== 'jarvis.hud' && topic !== 'jarvis.workspace') return;
      try {
        const packet = JSON.parse(new TextDecoder().decode(payload));
        if (packet?.type === 'jarvis_voice_config_sync' || packet?.type === 'jarvis_voice_style_sync') {
          setVoiceConfig((prev) => {
            const nextCfg: JarvisVoiceConfig = {
              voice: packet.voice ? String(packet.voice) : prev.voice,
              style: packet.style === 'executivo' ? 'executivo' : packet.style ? 'descolado' : prev.style,
              model:
                packet.model === 'gemini-2.5-flash-native-audio-preview-12-2025'
                  ? 'gemini-2.5-flash-native-audio-preview-12-2025'
                  : packet.model
                    ? 'gemini-3.8-live'
                    : prev.model,
            };
            try {
              localStorage.setItem('jarvis-voice-config-v2', JSON.stringify(nextCfg));
            } catch {}
            return nextCfg;
          });
          return;
        }
        if (packet?.type === 'jarvis_hud_orb_mode' || packet?.type === 'jarvis_hud_compact_mode') {
          const force = packet.orbMode !== undefined ? packet.orbMode : packet.compact;
          setIsOrbMode((prev) => {
            const next = typeof force === 'boolean' ? force : !prev;
            try {
              localStorage.setItem('jarvis-orb-mode-v1', String(next));
              if (typeof window !== 'undefined' && (window as unknown as { jarvisDesktop?: { setOrbMode: (b: boolean) => void } }).jarvisDesktop) {
                (window as unknown as { jarvisDesktop: { setOrbMode: (b: boolean) => void } }).jarvisDesktop.setOrbMode(next);
              }
            } catch {}
            return next;
          });
          return;
        }
        if (packet?.type === 'jarvis_switch_notebook') {
          setPanelOpen('files', true);
          return;
        }
        if (packet?.type === 'jarvis_whatsapp_open_chat') {
          setIsOrbMode((prevOrb) => {
            if (prevOrb) {
              try {
                localStorage.setItem('jarvis-orb-mode-v1', 'false');
                const d = (window as unknown as { jarvisDesktop?: { setOrbMode?: (b: boolean) => void } }).jarvisDesktop;
                d?.setOrbMode?.(false);
              } catch {}
            }
            return false;
          });
          setHudPanels((prev) => {
            if (prev.whatsapp) return prev;
            const next = { ...prev, whatsapp: true };
            try {
              localStorage.setItem('jarvis-hud-panels-v2', JSON.stringify(next));
            } catch {}
            return next;
          });
          if (typeof window !== 'undefined') {
            (window as unknown as { __jarvisPendingWaChat?: unknown }).__jarvisPendingWaChat = packet;
            window.dispatchEvent(new CustomEvent('jarvis:whatsapp-open-chat', { detail: packet }));
          }
          return;
        }
        if (packet?.type === 'jarvis_window_control') {
          const desktop =
            typeof window !== 'undefined'
              ? (
                  window as unknown as {
                    jarvisDesktop?: {
                      setOrbMode?: (b: boolean) => void;
                      minimizeWindow?: () => void;
                      toggleMaximizeWindow?: () => Promise<boolean>;
                      setMaximizeWindow?: (b: boolean) => Promise<boolean>;
                      restoreWindow?: () => Promise<{ isMaximized: boolean }>;
                      focusWindow?: () => Promise<boolean>;
                      moveToMonitor?: (target?: string) => Promise<{ moved: boolean }>;
                    };
                  }
                ).jarvisDesktop
              : undefined;
          const winAction = String(packet.action || '').toLowerCase().trim();
          const exitOrbIfNeeded = () => {
            setIsOrbMode((prevOrb) => {
              if (prevOrb) {
                try {
                  localStorage.setItem('jarvis-orb-mode-v1', 'false');
                  desktop?.setOrbMode?.(false);
                } catch {}
              }
              return false;
            });
          };

          if (winAction === 'maximize' || winAction === 'fullscreen') {
            exitOrbIfNeeded();
            if (desktop?.setMaximizeWindow) {
              void desktop.setMaximizeWindow(true);
            } else if (typeof document !== 'undefined') {
              document.documentElement.requestFullscreen?.().catch(() => {});
            }
          } else if (winAction === 'restore' || winAction === 'unmaximize' || winAction === 'normal') {
            exitOrbIfNeeded();
            if (desktop?.restoreWindow) {
              void desktop.restoreWindow();
            } else if (desktop?.setMaximizeWindow) {
              void desktop.setMaximizeWindow(false);
            } else if (typeof document !== 'undefined' && document.fullscreenElement) {
              document.exitFullscreen?.().catch(() => {});
            }
          } else if (winAction === 'minimize') {
            desktop?.minimizeWindow?.();
          } else if (winAction === 'focus' || winAction === 'show') {
            void desktop?.focusWindow?.();
          } else if (winAction === 'toggle_maximize') {
            exitOrbIfNeeded();
            void desktop?.toggleMaximizeWindow?.();
          } else if (winAction === 'move_monitor') {
            void desktop?.moveToMonitor?.(String(packet.monitor || 'next'));
          }
          return;
        }
        if (packet?.type === 'jarvis_hud_control') {
          const target = String(packet.panel || '').toLowerCase().trim();
          const action = String(packet.action || 'open').toLowerCase().trim();
          const desktopOrb =
            typeof window !== 'undefined'
              ? (window as unknown as { jarvisDesktop?: { setOrbMode?: (b: boolean) => void } }).jarvisDesktop
              : undefined;
          const exitOrbForPanel = () => {
            if (action === 'open' || action === 'toggle') {
              setIsOrbMode((prevOrb) => {
                if (prevOrb) {
                  try {
                    localStorage.setItem('jarvis-orb-mode-v1', 'false');
                    desktopOrb?.setOrbMode?.(false);
                  } catch {}
                }
                return false;
              });
            }
          };

          const panelMap: Record<string, HudPanelId> = {
            files: 'files',
            arquivos: 'files',
            arquivo: 'files',
            central: 'files',
            central_arquivos: 'files',
            workspace: 'files',
            notebook: 'files',
            notebooks: 'files',
            caderno: 'files',
            cadernos: 'files',
            reminders: 'reminders',
            lembretes: 'reminders',
            lembrete: 'reminders',
            favorites: 'favorites',
            favoritos: 'favorites',
            favorito: 'favorites',
            atalhos: 'favorites',
            atalho: 'favorites',
            bookmarks: 'favorites',
            automations: 'automations',
            automacoes: 'automations',
            automacao: 'automations',
            tarefas_agendadas: 'automations',
            email: 'email',
            emails: 'email',
            rascunho: 'email',
            system: 'system',
            sistema: 'system',
            dashboard: 'system',
            metricas: 'system',
            activity: 'activity',
            atividades: 'activity',
            atividade: 'activity',
            tarefas: 'activity',
            acoes: 'acoes',
            painel_acoes: 'acoes',
            painel_de_acoes: 'acoes',
            painel_das_acoes: 'acoes',
            acoes_ibov: 'acoes',
            acoes_b3: 'acoes',
            ibov: 'acoes',
            ibovespa: 'acoes',
            setores: 'acoes',
            trader: 'trader',
            quant: 'trader',
            mercado: 'trader',
            b3: 'trader',
            dolar: 'trader',
            wdo: 'trader',
            cme: 'trader',
            briefing: 'briefing',
            briefing_do_dia: 'briefing',
            pre_abertura: 'briefing',
            abertura: 'briefing',
            breathing: 'briefing',
            clock: 'clock',
            relogio: 'clock',
            neural: 'neural',
            rede_neural: 'neural',
            antigravity: 'antigravity',
            codigo: 'antigravity',
            desenvolvimento: 'antigravity',
            dev: 'antigravity',
            programacao: 'antigravity',
            whatsapp: 'whatsapp',
            whats: 'whatsapp',
            zap: 'whatsapp',
            whatsapp_panel: 'whatsapp',
            clinica: 'clinica',
            clinic: 'clinica',
            odonto: 'clinica',
            clinica_odonto: 'clinica',
            specialists: 'specialists',
            especialistas: 'specialists',
            especialista: 'specialists',
            agentes: 'specialists',
            equipe: 'specialists',
            cofre: 'cofre',
            senhas: 'cofre',
            logins: 'cofre',
            cursos: 'cursos',
            curso: 'cursos',
            ingles: 'cursos',
            idiomas: 'cursos',
            powerhub: 'powerhub',
            power_hub: 'powerhub',
            rotinas: 'powerhub',
            videos: 'videos',
            estudio: 'videos',
          };

          // Minimizar / maximizar / restaurar painel(is) individualmente (sem mexer na janela do Electron)
          if (['minimize', 'maximize', 'restore', 'unmaximize'].includes(action)) {
            const isAll = ['all', 'todos', 'tudo'].includes(target);
            let domId: string = panelMap[target] ?? target;
            if (['notes', 'anotacoes', 'anotacao', 'anotações', 'anotação', 'bloco_de_notas'].includes(target)) domId = 'notes';
            else if (['memories', 'memorias', 'memórias', 'memoria', 'memória'].includes(target)) domId = 'memories';
            else if (['data_sources', 'fontes', 'integracoes', 'integrações', 'conexoes', 'conexões'].includes(target)) domId = 'data-sources';
            else if (['voice_settings', 'voz', 'configuracoes', 'configurações', 'config_voz', 'ajustes'].includes(target)) domId = 'voice';
            const send = () =>
              window.dispatchEvent(
                new CustomEvent('jarvis:panel-command', { detail: { panel: isAll ? 'all' : domId, action } })
              );
            const hudId = panelMap[target];
            if (action === 'maximize') {
              setIsOrbMode((prevOrb) => {
                if (prevOrb) {
                  try {
                    localStorage.setItem('jarvis-orb-mode-v1', 'false');
                    desktopOrb?.setOrbMode?.(false);
                  } catch {}
                }
                return false;
              });
            }
            if (!isAll && hudId && action === 'maximize' && !hudPanelsRef.current[hudId]) {
              setPanelOpen(hudId, true);
              setTimeout(send, 250);
            } else {
              send();
            }
            return;
          }

          if (['notes', 'anotacoes', 'anotacao', 'anotações', 'anotação', 'bloco_de_notas'].includes(target)) {
            if (action === 'open' || action === 'toggle') exitOrbForPanel();
            setQuickNotesOpen((prev) => (action === 'open' ? true : action === 'close' ? false : !prev));
            return;
          }

          if (target === 'all' || target === 'todos' || target === 'tudo') {
            const nextVal = action === 'open' ? true : action === 'close' ? false : undefined;
            if (nextVal === true) exitOrbForPanel();
            if (nextVal === false) {
              setChatOpen(false);
              setQuickNotesOpen(false);
              setSidebarOpen(false);
              setMemoriesOpen(false);
              setDataSourcesOpen(false);
              setVoiceModalOpen(false);
            }
            setHudPanels((prev) => {
              const next = { ...prev };
              (Object.keys(next) as HudPanelId[]).forEach((k) => {
                next[k] = nextVal !== undefined ? nextVal : !prev[k];
              });
              try {
                localStorage.setItem('jarvis-hud-panels-v2', JSON.stringify(next));
              } catch {}
              return next;
            });
            return;
          }

          if (['orb', 'modo_orb', 'compacto', 'dock', 'mini', 'flutuante'].includes(target)) {
            setIsOrbMode((prevOrb) => {
              const nextVal = action === 'open' ? true : action === 'close' ? false : !prevOrb;
              try {
                localStorage.setItem('jarvis-orb-mode-v1', String(nextVal));
                desktopOrb?.setOrbMode?.(nextVal);
              } catch {}
              return nextVal;
            });
            return;
          }

          if (['chat', 'conversa', 'mensagens', 'historico', 'histórico'].includes(target)) {
            exitOrbForPanel();
            setChatOpen((prev) => (action === 'open' ? true : action === 'close' ? false : !prev));
            return;
          }

          if (['sidebar', 'menu', 'menu_lateral', 'navegacao', 'navegação'].includes(target)) {
            exitOrbForPanel();
            setSidebarOpen((prev) => (action === 'open' ? true : action === 'close' ? false : !prev));
            return;
          }

          if (['learning', 'aprender', 'aprendizado', 'aprendizagem', 'aula'].includes(target)) {
            exitOrbForPanel();
            setLearningOpen((prev) =>
              action === 'open' ? true : action === 'close' ? false : !prev
            );
            return;
          }

          if (['memories', 'memorias', 'memórias', 'memoria', 'memória'].includes(target)) {
            exitOrbForPanel();
            setMemoriesOpen((prev) => (action === 'open' ? true : action === 'close' ? false : !prev));
            return;
          }

          if (['data_sources', 'fontes', 'integracoes', 'integrações', 'conexoes', 'conexões'].includes(target)) {
            exitOrbForPanel();
            setDataSourcesOpen((prev) => (action === 'open' ? true : action === 'close' ? false : !prev));
            return;
          }

          if (['voice_settings', 'voz', 'configuracoes', 'configurações', 'config_voz', 'ajustes'].includes(target)) {
            exitOrbForPanel();
            setVoiceModalOpen((prev) => (action === 'open' ? true : action === 'close' ? false : !prev));
            return;
          }

          if (['organize', 'organizar', 'layout'].includes(target)) {
            exitOrbForPanel();
            setTimeout(() => {
              const activePanels = (Object.keys(hudPanelsRef.current) as HudPanelId[]).filter(
                (k) => hudPanelsRef.current[k]
              );
              const positions =
                organizeHudPanelsDom(activePanels) ??
                calculateLayoutPositions(activePanels, 'side_by_side', window.innerWidth, window.innerHeight);
              window.dispatchEvent(
                new CustomEvent('jarvis:hud-set-transforms', {
                  detail: { positions },
                })
              );
            }, 0);
            return;
          }

          if (['reset', 'resetar', 'padrao', 'padrão'].includes(target)) {
            setHudPanels(DEFAULT_HUD_PANELS);
            try {
              localStorage.setItem('jarvis-hud-panels-v2', JSON.stringify(DEFAULT_HUD_PANELS));
            } catch {}
            Object.values(HUD_PANEL_STORAGE_KEYS).forEach((key) => {
              try {
                localStorage.removeItem(key);
              } catch {}
            });
            setChatOpen(false);
            setQuickNotesOpen(false);
            setSidebarOpen(false);
            setMemoriesOpen(false);
            setDataSourcesOpen(false);
            setVoiceModalOpen(false);
            window.dispatchEvent(new CustomEvent('jarvis:hud-reset-layout'));
            return;
          }

          const panelId = panelMap[target];
          if (panelId) {
            if (action === 'open' || action === 'toggle') {
              exitOrbForPanel();
            }
            setHudPanels((prev) => {
              const current = prev[panelId];
              const nextVal = action === 'open' ? true : action === 'close' ? false : !current;
              if (current === nextVal) return prev;
              const next = { ...prev, [panelId]: nextVal };
              try {
                localStorage.setItem('jarvis-hud-panels-v2', JSON.stringify(next));
              } catch {}
              return next;
            });
            if (
              panelId === 'trader' &&
              (packet?.tab === 'wdo' || ['dolar', 'wdo', 'cme'].includes(target))
            ) {
              try {
                localStorage.setItem('jarvis-quant-active-tab-v1', 'wdo');
                window.dispatchEvent(new CustomEvent('jarvis-trader-tab', { detail: 'wdo' }));
              } catch {}
            }
          }
        }

        // Organização e Posicionamento Inteligente dos Layouts do HUD (Anti-sobreposição)
        if (
          packet?.type === 'jarvis_hud_organize' ||
          packet?.type === 'jarvis_hud_layout' ||
          packet?.type === 'jarvis_hud_reset_layout'
        ) {
          if (packet.type === 'jarvis_hud_reset_layout' || packet.action === 'reset' || packet.mode === 'reset') {
            setHudPanels(DEFAULT_HUD_PANELS);
            persistHudPanels(DEFAULT_HUD_PANELS);
            Object.values(HUD_PANEL_STORAGE_KEYS).forEach((key) => {
              try {
                localStorage.removeItem(key);
              } catch {}
            });
            window.dispatchEvent(new CustomEvent('jarvis:hud-reset-layout'));
            return;
          }

          const targetPanelRaw = String(packet.panel || '').toLowerCase().trim();
          const panelMap: Record<string, HudPanelId> = {
            files: 'files', arquivos: 'files', central: 'files', workspace: 'files', caderno: 'files',
            reminders: 'reminders', lembretes: 'reminders', lembrete: 'reminders',
            favorites: 'favorites', favoritos: 'favorites', favorito: 'favorites', atalhos: 'favorites', atalho: 'favorites', bookmarks: 'favorites',
            system: 'system', sistema: 'system', dashboard: 'system',
            trader: 'trader', quant: 'trader', mercado: 'trader',
            acoes: 'acoes', ibov: 'acoes', setores: 'acoes',
            briefing: 'briefing',
            automations: 'automations', automacoes: 'automations',
            activity: 'activity', atividades: 'activity',
            email: 'email', emails: 'email',
            clock: 'clock', relogio: 'clock',
            powerhub: 'powerhub', rotinas: 'powerhub', poderes: 'powerhub',
            whatsapp: 'whatsapp', whats: 'whatsapp', zap: 'whatsapp',
            clinica: 'clinica', clinic: 'clinica', odonto: 'clinica',
            specialists: 'specialists', especialistas: 'specialists', especialista: 'specialists', agentes: 'specialists', equipe: 'specialists',
            cofre: 'cofre', senhas: 'cofre', logins: 'cofre',
            cursos: 'cursos', curso: 'cursos', ingles: 'cursos', idiomas: 'cursos',
            videos: 'videos', estudio: 'videos',
          };

          const targetPanelId = panelMap[targetPanelRaw];

          if (targetPanelId && packet.position) {
            // Posicionamento de um painel específico
            const transform = calculateSinglePanelTransform(
              targetPanelId,
              String(packet.position || 'center'),
              String(packet.size || 'normal'),
              typeof window !== 'undefined' ? window.innerWidth : 1920,
              typeof window !== 'undefined' ? window.innerHeight : 1080
            );
            const storageKey = HUD_PANEL_STORAGE_KEYS[targetPanelId];
            setTimeout(() => {
              // Usa as medidas reais do painel na tela; cai no cálculo fixo se não achar o elemento
              const measured = positionSinglePanelDom(
                targetPanelId,
                String(packet.position || 'center'),
                String(packet.size || 'normal')
              );
              window.dispatchEvent(
                new CustomEvent('jarvis:hud-set-transforms', {
                  detail: { positions: measured ?? { [storageKey]: transform } },
                })
              );
            }, 50);
            return;
          }

          // Organização coletiva de painéis abertos (evita que fiquem um em cima do outro)
          const mode = (packet.mode as LayoutMode) || 'side_by_side';
          setTimeout(() => {
            const activePanels = (Object.keys(hudPanelsRef.current) as HudPanelId[]).filter(
              (k) => hudPanelsRef.current[k]
            );
            const positions =
              organizeHudPanelsDom(activePanels) ??
              calculateLayoutPositions(activePanels, mode, window.innerWidth, window.innerHeight);
            window.dispatchEvent(
              new CustomEvent('jarvis:hud-set-transforms', {
                detail: { positions },
              })
            );
          }, 0);
        }
      } catch (err) {
        console.warn('Erro ao processar mensagem jarvis.hud:', err);
      }
    };

    room.on(RoomEvent.DataReceived, handleData);
    return () => {
      room.off(RoomEvent.DataReceived, handleData);
    };
  }, [room]);

  useEffect(() => {
    const handlePickWaPrecadastro = (e: Event) => {
      const custom = e as CustomEvent<unknown>;
      if (typeof window !== 'undefined') {
        (window as unknown as { __jarvisPendingWaPrecadastro?: unknown }).__jarvisPendingWaPrecadastro =
          custom.detail ?? { active: true };
      }
      setIsOrbMode((prevOrb) => {
        if (prevOrb) {
          try {
            localStorage.setItem('jarvis-orb-mode-v1', 'false');
            const d = (window as unknown as { jarvisDesktop?: { setOrbMode?: (b: boolean) => void } }).jarvisDesktop;
            d?.setOrbMode?.(false);
          } catch {}
        }
        return false;
      });
      setHudPanels((prev) => {
        if (prev.whatsapp) return prev;
        const next = { ...prev, whatsapp: true };
        try {
          localStorage.setItem('jarvis-hud-panels-v2', JSON.stringify(next));
        } catch {}
        return next;
      });
    };

    window.addEventListener('jarvis:whatsapp-pick-precadastro', handlePickWaPrecadastro);
    return () => {
      window.removeEventListener('jarvis:whatsapp-pick-precadastro', handlePickWaPrecadastro);
    };
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('jarvis-hud-panels-v2');
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<HudPanelsState>;
        setHudPanels((prev) => ({
          ...prev,
          ...(typeof parsed.system === 'boolean' ? { system: parsed.system } : {}),
          ...(typeof parsed.clock === 'boolean' ? { clock: parsed.clock } : {}),
          ...(typeof parsed.activity === 'boolean' ? { activity: parsed.activity } : {}),
          ...(typeof parsed.trader === 'boolean' ? { trader: parsed.trader } : {}),
          ...(typeof parsed.acoes === 'boolean' ? { acoes: parsed.acoes } : {}),
          ...(typeof parsed.automations === 'boolean' ? { automations: parsed.automations } : {}),
          ...(typeof parsed.reminders === 'boolean' ? { reminders: parsed.reminders } : {}),
          ...(typeof parsed.favorites === 'boolean' ? { favorites: parsed.favorites } : {}),
          ...(typeof parsed.email === 'boolean' ? { email: parsed.email } : {}),
          ...(typeof parsed.files === 'boolean' ? { files: parsed.files } : {}),
          ...(typeof parsed.neural === 'boolean' ? { neural: parsed.neural } : {}),
          ...(typeof parsed.videos === 'boolean' ? { videos: parsed.videos } : {}),
          ...(typeof parsed.powerhub === 'boolean' ? { powerhub: parsed.powerhub } : {}),
          ...(typeof parsed.whatsapp === 'boolean' ? { whatsapp: parsed.whatsapp } : {}),
          ...(typeof parsed.clinica === 'boolean' ? { clinica: parsed.clinica } : {}),
          ...(typeof parsed.specialists === 'boolean' ? { specialists: parsed.specialists } : {}),
          ...(typeof parsed.cofre === 'boolean' ? { cofre: parsed.cofre } : {}),
          ...(typeof parsed.cursos === 'boolean' ? { cursos: parsed.cursos } : {}),
          ...(typeof parsed.antigravity === 'boolean' ? { antigravity: parsed.antigravity } : {}),
        }));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const persistHudPanels = useCallback((next: HudPanelsState) => {
    try {
      localStorage.setItem('jarvis-hud-panels-v2', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  const setPanelOpen = useCallback(
    (id: HudPanelId, open: boolean) => {
      setHudPanels((prev) => {
        if (prev[id] === open) return prev;
        const next = { ...prev, [id]: open };
        persistHudPanels(next);
        return next;
      });

      // Se for a central de arquivos, sincroniza imediatamente com o Jarvis backend
      if (id === 'files' && room?.localParticipant) {
        try {
          const payload = JSON.stringify({
            type: 'jarvis_active_notebook_sync',
            isOpen: open,
          });
          room.localParticipant.publishData(new TextEncoder().encode(payload), {
            reliable: true,
            topic: 'jarvis.workspace',
          });
        } catch {}
      }
    },
    [persistHudPanels, room]
  );

  // Espelha para o backend quais painéis estão abertos / minimizados / maximizados,
  // para o JARVIS saber o estado real antes de agir e confirmar o resultado.
  const panelStatesRef = useRef<Record<string, { minimized: boolean; maximized: boolean }>>({});
  const panelStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publishPanelState = useCallback(() => {
    if (panelStateTimerRef.current) clearTimeout(panelStateTimerRef.current);
    panelStateTimerRef.current = setTimeout(() => {
      if (!room?.localParticipant) return;
      const states = panelStatesRef.current;
      const open = (Object.keys(hudPanelsRef.current) as HudPanelId[]).filter((k) => hudPanelsRef.current[k]);
      const payload = JSON.stringify({
        type: 'jarvis_hud_panel_state',
        open,
        known: Object.keys(hudPanelsRef.current),
        minimized: Object.keys(states).filter((k) => states[k].minimized),
        maximized: Object.keys(states).filter((k) => states[k].maximized),
      });
      try {
        void room.localParticipant
          .publishData(new TextEncoder().encode(payload), { reliable: true, topic: 'jarvis.hud' })
          .catch(() => {});
      } catch {}
    }, 150);
  }, [room]);

  useEffect(() => {
    const onPanelState = (ev: Event) => {
      const d = ((ev as CustomEvent).detail ?? {}) as {
        panel?: string;
        minimized?: boolean;
        maximized?: boolean;
        gone?: boolean;
      };
      if (!d.panel) return;
      if (d.gone) delete panelStatesRef.current[d.panel];
      else panelStatesRef.current[d.panel] = { minimized: !!d.minimized, maximized: !!d.maximized };
      publishPanelState();
    };
    window.addEventListener('jarvis:panel-state', onPanelState);
    return () => window.removeEventListener('jarvis:panel-state', onPanelState);
  }, [publishPanelState]);

  useEffect(() => {
    publishPanelState();
  }, [hudPanels, publishPanelState]);

  const toggleHudPanel = useCallback(
    (id: HudPanelId) => {
      setHudPanels((prev) => {
        const next = { ...prev, [id]: !prev[id] };
        persistHudPanels(next);
        return next;
      });
    },
    [persistHudPanels]
  );

  const handleCloseSystem = useCallback(() => setPanelOpen('system', false), [setPanelOpen]);
  const handleCloseClock = useCallback(() => setPanelOpen('clock', false), [setPanelOpen]);
  const handleCloseActivity = useCallback(() => setPanelOpen('activity', false), [setPanelOpen]);
  const handleCloseTrader = useCallback(() => setPanelOpen('trader', false), [setPanelOpen]);
  const handleCloseAutomations = useCallback(() => setPanelOpen('automations', false), [setPanelOpen]);
  const handleOpenAutomations = useCallback(() => setPanelOpen('automations', true), [setPanelOpen]);
  const handleCloseReminders = useCallback(() => setPanelOpen('reminders', false), [setPanelOpen]);
  const handleOpenReminders = useCallback(() => setPanelOpen('reminders', true), [setPanelOpen]);
  const handleCloseFavorites = useCallback(() => setPanelOpen('favorites', false), [setPanelOpen]);
  const handleOpenFavorites = useCallback(() => setPanelOpen('favorites', true), [setPanelOpen]);
  const handleCloseEmail = useCallback(() => setPanelOpen('email', false), [setPanelOpen]);
  const handleOpenEmail = useCallback(() => setPanelOpen('email', true), [setPanelOpen]);
  const handleCloseFiles = useCallback(() => setPanelOpen('files', false), [setPanelOpen]);
  const handleCloseVideos = useCallback(() => setPanelOpen('videos', false), [setPanelOpen]);
  const handleCloseAntigravity = useCallback(() => setPanelOpen('antigravity', false), [setPanelOpen]);
  const handleOpenAntigravity = useCallback(() => setPanelOpen('antigravity', true), [setPanelOpen]);
  const handleClosePowerHub = useCallback(() => setPanelOpen('powerhub', false), [setPanelOpen]);

  const handleOpenNeuralConfig = useCallback(() => {
    setNeuralConfigSignal((prev) => prev + 1);
  }, []);

  const handleResetHudLayout = useCallback(() => {
    setHudPanels(DEFAULT_HUD_PANELS);
    persistHudPanels(DEFAULT_HUD_PANELS);
    Object.values(HUD_PANEL_STORAGE_KEYS).forEach((key) => {
      try {
        localStorage.removeItem(key);
      } catch {}
    });
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('jarvis:hud-reset-layout'));
    }, 0);
  }, [persistHudPanels]);

  const handleOrganizeHudLayout = useCallback(() => {
    const activePanels = (Object.keys(hudPanels) as HudPanelId[]).filter(
      (k) => hudPanels[k]
    );
    if (activePanels.length === 0) return;
    setTimeout(() => {
      const positions =
        organizeHudPanelsDom(activePanels) ??
        calculateLayoutPositions(activePanels, 'auto', window.innerWidth, window.innerHeight);
      window.dispatchEvent(
        new CustomEvent('jarvis:hud-set-transforms', {
          detail: { positions },
        })
      );
    }, 0);
  }, [hudPanels]);

  const handleSidebarAction = useCallback(
    (actionId: string) => {
      switch (actionId) {
        case 'chat':
          setChatOpen((prev) => !prev);
          break;
        case 'learning':
          setLearningOpen((prev) => !prev);
          break;
        case 'notes':
          setQuickNotesOpen((prev) => !prev);
          break;
        case 'jarvis':
          setHudPanels({
            system: false,
            clock: true,
            activity: false,
            neural: false,
            email: false,
            automations: false,
            trader: false,
            acoes: false,
            briefing: false,
            videos: false,
            reminders: false,
            favorites: false,
            files: false,
            antigravity: false,
            powerhub: false,
            whatsapp: false,
            clinica: false,
            specialists: false,
            cofre: false,
            cursos: false,
          });
          setDataSourcesOpen(false);
          break;
        case 'briefing':
          toggleHudPanel('briefing');
          break;
        case 'data-sources':
          setDataSourcesOpen((prev) => !prev);
          break;
        case 'memory':
          setMemoriesOpen((prev) => !prev);
          break;
        case 'monitoring':
          toggleHudPanel('system');
          break;
        case 'finance':
          toggleHudPanel('trader');
          break;
        case 'acoes':
          toggleHudPanel('acoes');
          break;
        case 'powerhub':
          toggleHudPanel('powerhub');
          break;
        case 'logs':
          toggleHudPanel('activity');
          break;
        case 'reminders':
          toggleHudPanel('reminders');
          break;
        case 'automations':
          toggleHudPanel('automations');
          break;
        case 'files':
          toggleHudPanel('files');
          break;
        case 'whatsapp':
          toggleHudPanel('whatsapp');
          break;
        case 'email':
          toggleHudPanel('email');
          break;
        case 'clinica':
          toggleHudPanel('clinica');
          break;
        case 'specialists':
          toggleHudPanel('specialists');
          break;
        case 'cursos':
          toggleHudPanel('cursos');
          break;
        case 'cofre':
          toggleHudPanel('cofre');
          break;
        case 'videos':
          toggleHudPanel('videos');
          break;
        case 'favorites':
          toggleHudPanel('favorites');
          break;
        case 'antigravity':
          toggleHudPanel('antigravity');
          break;
        case 'clock':
          toggleHudPanel('clock');
          break;
        case 'orb-mode':
          setSidebarOpen(false);
          toggleOrbMode();
          break;
        case 'organize':
          handleOrganizeHudLayout();
          break;
        case 'settings':
          setSidebarOpen(false);
          setVoiceModalOpen(true);
          break;
        case 'get-started':
          setMemoriesOpen(false);
          setDataSourcesOpen(false);
          handleResetHudLayout();
          break;
        default:
          break;
      }
    },
    [handleOrganizeHudLayout, handleResetHudLayout, toggleHudPanel, toggleOrbMode]
  );

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const vantaEffectRef = useRef<VantaEffect | null>(null);
  const {
    style: controlBarDragStyle,
    isDragging: isControlBarDragging,
    isResizingEdge: isControlBarResizingEdge,
    wasDragged: wasControlBarDragged,
    dragHandlers: controlBarDragHandlers,
  } = useDraggableFloating('jarvis-pos-control-bar-v1');
  const {
    style: orbDragStyle,
    isDragging: isOrbDragging,
    isResizingEdge: isOrbResizingEdge,
    wasDragged: wasOrbDragged,
    dragHandlers: orbDragHandlers,
  } = useDraggableFloating('jarvis-pos-vanta-orb-v1', { circular: true });

  // Refs e Handlers para arrasto e duplo clique infalível no Modo Orb no Desktop
  const orbDragStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const orbInitialWinPosRef = useRef<{ x: number; y: number } | null>(null);
  const orbHasDraggedRef = useRef<boolean>(false);
  const orbLastClickTimeRef = useRef<number>(0);

  const handleOrbPointerDown = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOrbMode) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    orbHasDraggedRef.current = false;
    orbDragStartPosRef.current = { x: e.screenX, y: e.screenY };

    if (
      typeof window !== 'undefined' &&
      (window as unknown as { jarvisDesktop?: { getWindowPos?: () => Promise<[number, number]> } }).jarvisDesktop
        ?.getWindowPos
    ) {
      try {
        const [wx, wy] = await (
          window as unknown as { jarvisDesktop: { getWindowPos: () => Promise<[number, number]> } }
        ).jarvisDesktop.getWindowPos();
        orbInitialWinPosRef.current = { x: wx, y: wy };
      } catch {}
    }
  };

  const handleOrbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOrbMode || !orbDragStartPosRef.current) return;
    const dx = e.screenX - orbDragStartPosRef.current.x;
    const dy = e.screenY - orbDragStartPosRef.current.y;
    if (!orbHasDraggedRef.current && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
      orbHasDraggedRef.current = true;
    }
    if (orbHasDraggedRef.current && orbInitialWinPosRef.current) {
      if (
        typeof window !== 'undefined' &&
        (window as unknown as { jarvisDesktop?: { moveWindow?: (x: number, y: number) => void } }).jarvisDesktop
          ?.moveWindow
      ) {
        (
          window as unknown as { jarvisDesktop: { moveWindow: (x: number, y: number) => void } }
        ).jarvisDesktop.moveWindow(
          orbInitialWinPosRef.current.x + dx,
          orbInitialWinPosRef.current.y + dy
        );
      }
    }
  };

  const handleOrbPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOrbMode) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    const wasDragging = orbHasDraggedRef.current;
    orbDragStartPosRef.current = null;
    orbInitialWinPosRef.current = null;

    if (!wasDragging) {
      const now = Date.now();
      if (now - orbLastClickTimeRef.current < 450) {
        toggleOrbMode();
        orbLastClickTimeRef.current = 0;
      } else {
        orbLastClickTimeRef.current = now;
      }
    }
  };

  const handleOrbClick = () => {
    if (!isOrbMode) return;
    const now = Date.now();
    if (now - orbLastClickTimeRef.current < 450) {
      toggleOrbMode();
      orbLastClickTimeRef.current = 0;
    } else {
      orbLastClickTimeRef.current = now;
    }
  };

  // Monitora participantes para detectar Persona (Alice/Járvis)
  const participants = useRemoteParticipants();
  const agentParticipant = participants.find((p) => !p.isLocal);
  const agentPersona = agentParticipant?.attributes?.['agent_persona'] || 'jarvis';

  // Definição de Cores
  const currentColor =
    agentPersona === 'alice' ? 0xff69b4 : hexToNumber(themeHex);

  useEffect(() => {
    const loadScript = (src: string): Promise<boolean> => {
      return new Promise((resolve) => {
        if (typeof document === 'undefined') return resolve(false);
        if (document.querySelector(`script[src="${src}"]`)) return resolve(true);
        const script = document.createElement('script');
        script.src = src;
        script.async = true;
        script.onload = () => resolve(true);
        script.onerror = () => resolve(false);
        document.body.appendChild(script);
      });
    };

    const setup = async () => {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.4.0/p5.min.js');
      await loadScript('https://cdn.jsdelivr.net/npm/vanta@0.5.24/dist/vanta.trunk.min.js');
    };
    setup();
  }, []);

  const controls: AgentControlBarControls = {
    leave: true,
    microphone: true,
    chat: appConfig.supportsChatInput,
    camera: appConfig.supportsVideoInput,
    screenShare: appConfig.supportsScreenShare,
  };

  useEffect(() => {
    const lastMessage = messages.at(-1);
    const lastMessageIsLocal = lastMessage?.from?.isLocal === true;
    if (scrollAreaRef.current && lastMessageIsLocal) {
      scrollAreaRef.current.scrollTop = scrollAreaRef.current.scrollHeight;
    }
  }, [messages]);

  const handleDisconnect = () => {
    persistHudPanels(hudPanelsRef.current);
    if (onManualDisconnect) onManualDisconnect();
    try {
      if (session.end) session.end();
    } catch (e) {
      console.warn('Erro ao desconectar sessão:', e);
    }
  };

  const handleBackgroundClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (wasOrbDragged() || wasControlBarDragged()) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          '[data-hud-panel], aside, [data-control-bar="true"], [data-no-bg-toggle="true"], button, a, input, textarea, select, [role="dialog"]'
        )
      ) {
        return;
      }
      window.dispatchEvent(new CustomEvent('jarvis:toggle-control-bar'));
    },
    [wasControlBarDragged, wasOrbDragged]
  );

  const isElectron = typeof window !== 'undefined' && Boolean((window as unknown as { jarvisDesktop?: unknown }).jarvisDesktop);

  // Arrasto suave da janela inteira do Jarvis com o botão esquerdo (Modo Completo)
  const winDragStartRef = useRef<{ x: number; y: number } | null>(null);
  const winInitialPosRef = useRef<{ x: number; y: number } | null>(null);
  const winHasDraggedRef = useRef<boolean>(false);
  const [isWinDragging, setIsWinDragging] = useState(false);

  const handleWindowPointerDown = async (e: React.PointerEvent<HTMLElement>) => {
    if (isOrbMode || !isElectron || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        '[data-hud-panel], aside, [data-control-bar="true"], [data-no-bg-toggle="true"], [data-orb-drag-area="true"], button, a, input, textarea, select, [role="dialog"]'
      )
    ) {
      return;
    }
    winHasDraggedRef.current = false;
    winDragStartRef.current = { x: e.screenX, y: e.screenY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    const desktopApi = (
      window as unknown as { jarvisDesktop?: { getWindowPos?: () => Promise<[number, number]> } }
    ).jarvisDesktop;
    if (desktopApi?.getWindowPos) {
      try {
        const [wx, wy] = await desktopApi.getWindowPos();
        winInitialPosRef.current = { x: wx, y: wy };
      } catch {}
    }
  };

  const handleWindowPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!winDragStartRef.current) return;
    const dx = e.screenX - winDragStartRef.current.x;
    const dy = e.screenY - winDragStartRef.current.y;
    if (!winHasDraggedRef.current && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
      winHasDraggedRef.current = true;
      setIsWinDragging(true);
    }
    if (winHasDraggedRef.current && winInitialPosRef.current) {
      const desktopApi = (
        window as unknown as { jarvisDesktop?: { moveWindow?: (x: number, y: number) => void } }
      ).jarvisDesktop;
      desktopApi?.moveWindow?.(
        winInitialPosRef.current.x + dx,
        winInitialPosRef.current.y + dy
      );
    }
  };

  const handleWindowPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (!winDragStartRef.current) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    winDragStartRef.current = null;
    winInitialPosRef.current = null;
    setIsWinDragging(false);
    if (winHasDraggedRef.current) {
      setTimeout(() => {
        winHasDraggedRef.current = false;
      }, 80);
    }
  };

  return (
    <section
      onPointerDown={handleWindowPointerDown}
      onPointerMove={handleWindowPointerMove}
      onPointerUp={handleWindowPointerUp}
      onPointerCancel={handleWindowPointerUp}
      onClick={(e) => {
        if (winHasDraggedRef.current) return;
        handleBackgroundClick(e);
      }}
      className={cn(
        "relative flex h-svh w-svw flex-col",
        isWinDragging ? "cursor-grabbing select-none" : "",
        isOrbMode
          ? "hud-orb-mode overflow-hidden bg-transparent select-none pointer-events-none"
          : "hud-full-mode bg-[#030712] pointer-events-auto overflow-hidden bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(14,165,233,0.15),rgba(255,255,255,0))] bg-[linear-gradient(to_right,#0ea5e90a_1px,transparent_1px),linear-gradient(to_bottom,#0ea5e90a_1px,transparent_1px)] bg-[size:40px_40px]"
      )}
      {...props}
    >
      {!isOrbMode && <VantaController vantaRef={vantaEffectRef} />}

      {/* Painéis Visuais do HUD (ocultos no Modo Orb) */}
      <ActivityPanel isOpen={!isOrbMode && hudPanels.activity} onClose={handleCloseActivity} />
      <SystemDashboard isOpen={!isOrbMode && hudPanels.system} onClose={handleCloseSystem} />
      <ClockWidget isOpen={!isOrbMode && hudPanels.clock} onClose={handleCloseClock} />
      <LocationSharing />
      <NeuralNetworkVisualizer
        isOpen={!isOrbMode && hudPanels.neural}
        configOpenSignal={neuralConfigSignal}
      />
      <EmailComposer
        isOpen={!isOrbMode && hudPanels.email}
        onClose={handleCloseEmail}
        onOpenRequest={handleOpenEmail}
      />
      {!isOrbMode && hudPanels.trader && (
        <QuantPanel
          isOpen={hudPanels.trader}
          onClose={handleCloseTrader}
          onOpenAcoes={() => setPanelOpen('acoes', true)}
        />
      )}
      <AcoesPanel
        isOpen={!isOrbMode && hudPanels.acoes}
        onClose={() => toggleHudPanel('acoes')}
        onOpenTrader={() => setPanelOpen('trader', true)}
      />
      <BriefingPanel
        isOpen={!isOrbMode && hudPanels.briefing}
        onClose={() => toggleHudPanel('briefing')}
        onOpenTrader={() => setHudPanels((p) => ({ ...p, trader: true }))}
      />
      {!isOrbMode && hudPanels.videos && (
        <VideoStudioPanel isOpen={hudPanels.videos} onClose={handleCloseVideos} />
      )}
      <AutomationsPanel
        isOpen={!isOrbMode && hudPanels.automations}
        onClose={handleCloseAutomations}
        onOpenRequest={handleOpenAutomations}
      />
      <RemindersPanel
        isOpen={!isOrbMode && hudPanels.reminders}
        onClose={handleCloseReminders}
        onOpenRequest={handleOpenReminders}
      />
      <FavoritesPanel
        isOpen={!isOrbMode && hudPanels.favorites}
        onClose={handleCloseFavorites}
        onOpenRequest={handleOpenFavorites}
      />
      <WorkspaceFilesPanel
        isOpen={!isOrbMode && hudPanels.files}
        onClose={handleCloseFiles}
        onOpenEmailComposer={handleOpenEmail}
      />
      <QuickNotesPanel
        isOpen={!isOrbMode && quickNotesOpen}
        onClose={() => setQuickNotesOpen(false)}
      />
      <AntigravityPanel
        isOpen={!isOrbMode && hudPanels.antigravity}
        onClose={handleCloseAntigravity}
        onOpenRequest={handleOpenAntigravity}
      />
      <PowerHubPanel
        isOpen={!isOrbMode && hudPanels.powerhub}
        onClose={handleClosePowerHub}
      />
      <ClinicaOdontoPanel
        isOpen={!isOrbMode && hudPanels.clinica}
        onClose={() => toggleHudPanel('clinica')}
      />
      <WhatsAppPanel
        isOpen={!isOrbMode && hudPanels.whatsapp}
        onClose={() => toggleHudPanel('whatsapp')}
      />
      <SpecialistsPanel
        isOpen={!isOrbMode && hudPanels.specialists}
        onClose={() => toggleHudPanel('specialists')}
      />
      <CofrePanel
        isOpen={!isOrbMode && hudPanels.cofre}
        onClose={() => toggleHudPanel('cofre')}
      />
      <CursosPanel
        isOpen={!isOrbMode && hudPanels.cursos}
        onClose={() => toggleHudPanel('cursos')}
      />
      <LearningPanel
        isOpen={!isOrbMode && learningOpen}
        messages={messages}
        isAgentBusy={agentState === 'thinking' || agentState === 'speaking'}
        onClose={() => setLearningOpen(false)}
      />

      {/* Menu Lateral Único de Navegação */}
      <JarvisSidebar
          isOpen={sidebarOpen}
          onToggleOpen={() => setSidebarOpen((prev) => !prev)}
          onSelectAction={handleSidebarAction}
          panels={hudPanels}
          dataSourcesOpen={dataSourcesOpen}
          memoriesOpen={memoriesOpen}
          chatOpen={chatOpen}
          learningOpen={learningOpen}
          notesOpen={quickNotesOpen}
          isOrbMode={isOrbMode}
          themeHex={themeHex}
          onChangeThemeHex={handleChangeThemeHex}
        />

      {/* Central de Fontes de Dados & Integrações Locais */}
      <DataSourcesPanel
        isOpen={!isOrbMode && dataSourcesOpen}
        onClose={() => setDataSourcesOpen(false)}
      />

      {/* Memórias Reais do Jarvis */}
      <MemoriesPanel
        isOpen={!isOrbMode && memoriesOpen}
        onClose={() => setMemoriesOpen(false)}
      />

      {/* Modal Completo de Configurações de Voz (Estilo OSONE) */}
      <VoiceSettingsModal
        isOpen={!isOrbMode && voiceModalOpen}
        onClose={() => setVoiceModalOpen(false)}
        config={voiceConfig}
        onChangeConfig={handleChangeVoiceConfig}
      />

      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
          <AnimatePresence mode="wait">
            <motion.div
              key={session.isConnected ? `vanta-${agentPersona}` : 'vanta-disconnected'}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.5, ease: 'easeInOut' }}
              className={cn("absolute inset-0 flex items-center justify-center", !isOrbMode && "p5-canvas-container")}
            >
              <div
                data-orb-drag-area="true"
                style={
                  isOrbMode
                    ? ({
                        ...(isElectron ? {} : orbDragStyle),
                        width: '5cm',
                        height: '5cm',
                        opacity: 1,
                      } as React.CSSProperties)
                    : orbDragStyle
                }
                {...(isOrbMode && isElectron
                  ? {
                      onPointerDown: handleOrbPointerDown,
                      onPointerMove: handleOrbPointerMove,
                      onPointerUp: handleOrbPointerUp,
                    }
                  : orbDragHandlers)}
                onClickCapture={(event) => {
                  if (wasOrbDragged()) {
                    event.stopPropagation();
                    event.preventDefault();
                  }
                }}
                onClick={isOrbMode ? handleOrbClick : undefined}
                onDoubleClick={toggleOrbMode}
                title={
                  isOrbMode
                    ? "Arraste para mover · Clique duas vezes para voltar ao modo normal"
                    : "Arraste pelo centro · Duplo clique para alternar para Modo Orb"
                }
                className={cn(
                  'pointer-events-auto relative flex touch-none items-center justify-center select-none',
                  isOrbMode
                    ? 'transition-all duration-300 cursor-pointer active:scale-95'
                    : 'size-[360px] rounded-full transition-shadow duration-200 cursor-grab',
                  !isOrbMode && isOrbResizingEdge ? 'ring-1 ring-cyan-300/60' : '',
                  isOrbDragging ? 'cursor-grabbing' : ''
                )}
              >
                <div
                  className={cn(
                    "pointer-events-none flex flex-col items-center justify-center transition-transform duration-500",
                    isOrbMode && "scale-[0.46]"
                  )}
                >
                  {orbStyle === 'quantum' ? (
                    <QuantumParticleOrb
                      key={`q-${currentColor}`}
                      color={currentColor}
                      isOrbMode={isOrbMode}
                    />
                  ) : (
                    <div
                      className={cn(isOrbMode && 'rounded-full')}
                      style={
                        isOrbMode
                          ? {
                              filter: 'brightness(1.25) contrast(1.15)',
                            }
                          : undefined
                      }
                    >
                      <VantaOrb key={`v-${currentColor}`} color={currentColor} vantaRef={vantaEffectRef} />
                    </div>
                  )}
                  {/* Status Cyberpunk Neural - visível apenas no modo completo */}
                  {!isOrbMode && (
                    <div className="mt-1 flex flex-col items-center justify-center text-center pointer-events-none select-none">
                      <div className="flex items-center gap-2 text-[10px] font-mono tracking-[0.25em] uppercase text-cyan-400 font-semibold drop-shadow-[0_0_8px_rgba(255,85,0,0.6)]">
                        <span className="inline-block size-1.5 rounded-xs bg-cyan-500 animate-pulse" />
                        {agentState === 'thinking' ? 'PROCESSANDO REDE NEURAL' : session.isConnected ? 'NEURAL LINK ACTIVE' : 'SISTEMA EM ESPERA'}
                      </div>
                      <p className="mt-0.5 font-serif italic text-xs tracking-wider text-cyan-200/75 drop-shadow-[0_0_6px_rgba(255,85,0,0.3)]">
                        {agentState === 'thinking'
                          ? '"Sintetizando pensamentos..."'
                          : agentState === 'speaking'
                            ? '"Transmitindo resposta..."'
                            : session.isConnected
                              ? '"Ouvindo seus pensamentos..."'
                              : '"Aguardando conexão..."'}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>

        {!isOrbMode && (
          <div className="relative z-10">
            <TileLayout chatOpen={chatOpen} />
          </div>
        )}
      </div>

      <div className="pointer-events-none flex-1" />

      {!isOrbMode && (
        <MotionBottom
          {...BOTTOM_VIEW_MOTION_PROPS}
          className="relative z-10 mx-auto mb-4 w-full max-w-4xl px-3 pb-3 md:pb-12"
        >
          {appConfig.isPreConnectBufferEnabled && (
            <AnimatePresence>
              {messages.length === 0 && (
                <MotionMessage
                  key="pre-connect-message"
                  duration={2}
                  aria-hidden={messages.length > 0}
                  {...SHIMMER_MOTION_PROPS}
                  className="pointer-events-none mx-auto block w-full max-w-2xl pb-8 text-center text-sm font-semibold"
                >
                  O Jarvis está ouvindo, pode falar...
                </MotionMessage>
              )}
            </AnimatePresence>
          )}

          <div
            style={controlBarDragStyle}
            {...controlBarDragHandlers}
            onClickCapture={(event) => {
              if (wasControlBarDragged()) {
                event.stopPropagation();
                event.preventDefault();
              }
            }}
            title="Arraste pelo centro para mover · Arraste pela borda para aumentar ou diminuir"
            className={cn(
              'relative mx-auto w-fit max-w-full touch-none rounded-[31px] bg-transparent transition-shadow select-none',
              isControlBarDragging || isControlBarResizingEdge ? 'ring-1 ring-cyan-300/60' : '',
              isControlBarDragging ? 'cursor-grabbing' : 'cursor-grab'
            )}
          >
            <AgentControlBar
              variant="livekit"
              controls={controls}
              isChatOpen={chatOpen}
              messages={messages}
              isConnected={true}
              saveUserChoices={false}
              onDisconnect={handleDisconnect}
              onIsChatOpenChange={setChatOpen}
              extraControls={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-no-drag="true"
                    title="Abrir/Fechar painel Aprender"
                    aria-label="Aprender"
                    onClick={() => setLearningOpen((prev) => !prev)}
                    className={cn(
                      'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition cursor-pointer',
                      learningOpen
                        ? 'border-cyan-300/70 bg-cyan-400/20 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.2)]'
                        : 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200 hover:border-cyan-300/60 hover:bg-cyan-400/20'
                    )}
                  >
                    <BookOpen className="size-3.5" />
                    <span className="hidden sm:inline">Aprender</span>
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title="Abrir/Fechar Painel Completo do WhatsApp"
                    aria-label="WhatsApp"
                    onClick={() => toggleHudPanel('whatsapp')}
                    className={cn(
                      'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition cursor-pointer',
                      hudPanels.whatsapp
                        ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300/90 hover:border-emerald-400/60 hover:bg-emerald-500/20'
                    )}
                  >
                    <MessageCircle className="size-3.5" />
                    <span className="hidden sm:inline">WhatsApp</span>
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title="Alternar Modo Orb"
                    aria-label="Modo Orb"
                    onClick={toggleOrbMode}
                    className={cn(
                      'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition cursor-pointer',
                      isOrbMode
                        ? 'border-zinc-400/70 bg-zinc-700/60 text-zinc-100'
                        : 'border-zinc-700/70 bg-zinc-900/70 text-zinc-300 hover:border-zinc-500 hover:bg-zinc-800/80'
                    )}
                  >
                    <Sparkles className="size-3.5" />
                    <span className="hidden sm:inline">Orb</span>
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title="Abrir/Fechar Central de Controle Lateral"
                    aria-label="Menu"
                    onClick={() => setSidebarOpen((prev) => !prev)}
                    className={cn(
                      'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition cursor-pointer',
                      sidebarOpen
                        ? 'border-zinc-400/70 bg-zinc-700/60 text-zinc-100'
                        : 'border-zinc-700/70 bg-zinc-900/70 text-zinc-300 hover:border-zinc-500 hover:bg-zinc-800/80'
                    )}
                  >
                    <LayoutGrid className="size-3.5" />
                    <span className="hidden sm:inline">Menu</span>
                  </button>
                </div>
              }
            />
          </div>
        </MotionBottom>
      )}
    </section>
  );
};
