'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';

export function usePanelMinimized(storageKey: string, defaultMinimized = false) {
  const [minimized, setMinimized] = useState(defaultMinimized);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === 'true') setMinimized(true);
      else if (raw === 'false') setMinimized(false);
    } catch {
      // ignore storage failures
    }
  }, [storageKey]);

  const setAndPersist = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setMinimized((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        try {
          window.localStorage.setItem(storageKey, String(resolved));
        } catch {
          // ignore storage failures
        }
        return resolved;
      });
    },
    [storageKey]
  );

  const toggleMinimized = useCallback(() => {
    setAndPersist((prev) => !prev);
  }, [setAndPersist]);

  return [minimized, toggleMinimized, setAndPersist] as const;
}

interface PanelHeaderControlsProps {
  minimized: boolean;
  onToggleMinimize: () => void;
  onClose?: () => void;
  dragTitle?: string;
  minimizeTitle?: string;
  expandTitle?: string;
  maximizeTitle?: string;
  restoreTitle?: string;
  closeTitle?: string;
}

export function PanelHeaderControls({
  minimized,
  onToggleMinimize,
  onClose,
  minimizeTitle = 'Minimizar',
  expandTitle = 'Restaurar tamanho',
  maximizeTitle = 'Maximizar',
  restoreTitle = 'Restaurar',
  closeTitle = 'Fechar',
}: PanelHeaderControlsProps) {
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const [maximized, setMaximized] = useState(false);

  const getPanelEl = useCallback(() => {
    return controlsRef.current?.closest('[data-hud-panel]') as HTMLElement | null;
  }, []);

  useEffect(() => {
    const panelEl = getPanelEl();
    if (!panelEl) return;
    const isMaximized = panelEl.classList.contains('hud-panel-maximized');
    setMaximized(isMaximized);
    return () => {
      panelEl.classList.remove('hud-panel-maximized');
    };
  }, [getPanelEl]);

  // Refs para o listener de comandos (voz/backend) sempre enxergar o estado mais recente
  const minimizedRef = useRef(minimized);
  const toggleRef = useRef(onToggleMinimize);
  const panelIdRef = useRef('');
  useEffect(() => {
    minimizedRef.current = minimized;
    toggleRef.current = onToggleMinimize;
  });

  // Comandos externos (JARVIS por voz): minimize | maximize | unmaximize | restore, para um painel ou 'all'
  useEffect(() => {
    const onCommand = (ev: Event) => {
      const detail = ((ev as CustomEvent).detail ?? {}) as { panel?: string; action?: string };
      const panelEl = getPanelEl();
      if (!panelEl) return;
      const id = panelEl.dataset.hudPanel ?? '';
      const target = String(detail.panel ?? '').toLowerCase().trim();
      if (target !== 'all' && target !== id) return;
      const action = String(detail.action ?? '').toLowerCase().trim();
      const unmaximize = () => {
        panelEl.classList.remove('hud-panel-maximized');
        setMaximized(false);
      };
      if (action === 'minimize') {
        unmaximize();
        if (!minimizedRef.current) toggleRef.current();
      } else if (action === 'maximize') {
        if (target === 'all') return;
        if (minimizedRef.current) toggleRef.current();
        panelEl.classList.add('hud-panel-maximized');
        setMaximized(true);
      } else if (action === 'unmaximize') {
        unmaximize();
      } else if (action === 'restore') {
        unmaximize();
        if (minimizedRef.current) toggleRef.current();
      }
    };
    window.addEventListener('jarvis:panel-command', onCommand);
    return () => window.removeEventListener('jarvis:panel-command', onCommand);
  }, [getPanelEl]);

  // Reporta o estado (minimizado/maximizado) para o HUD, que repassa ao backend
  useEffect(() => {
    const id = getPanelEl()?.dataset.hudPanel ?? '';
    if (!id) return;
    panelIdRef.current = id;
    window.dispatchEvent(
      new CustomEvent('jarvis:panel-state', { detail: { panel: id, minimized, maximized } })
    );
  }, [minimized, maximized, getPanelEl]);

  useEffect(() => {
    return () => {
      if (!panelIdRef.current) return;
      window.dispatchEvent(
        new CustomEvent('jarvis:panel-state', { detail: { panel: panelIdRef.current, gone: true } })
      );
    };
  }, []);

  const handleMinimize = () => {
    const panelEl = getPanelEl();
    if (panelEl?.classList.contains('hud-panel-maximized')) {
      panelEl.classList.remove('hud-panel-maximized');
      setMaximized(false);
    }
    onToggleMinimize();
  };

  const handleToggleMaximize = () => {
    const panelEl = getPanelEl();
    if (!panelEl) return;
    if (minimized) {
      onToggleMinimize();
    }
    const next = !panelEl.classList.contains('hud-panel-maximized');
    panelEl.classList.toggle('hud-panel-maximized', next);
    setMaximized(next);
  };

  useEffect(() => {
    if (!maximized) return;
    window.dispatchEvent(new CustomEvent('jarvis:close-hud-sidebar'));
    const panelEl = getPanelEl();
    if (panelEl) {
      window.dispatchEvent(new CustomEvent('jarvis:panel-maximized', {
        detail: { panel: panelEl.dataset.hudPanel ?? '' },
      }));
    }
  }, [maximized, getPanelEl]);

  const handleClose = () => {
    const panelEl = getPanelEl();
    if (panelEl) {
      panelEl.classList.remove('hud-panel-maximized');
    }
    setMaximized(false);
    onClose?.();
  };

  return (
    <div ref={controlsRef} data-no-drag="true" className="ml-auto flex shrink-0 items-center gap-0.5 self-start">
      <button
        type="button"
        data-no-drag="true"
        onClick={handleMinimize}
        title={minimized ? expandTitle : minimizeTitle}
        aria-label={minimized ? expandTitle : minimizeTitle}
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-300/85 transition hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        data-no-drag="true"
        onClick={handleToggleMaximize}
        title={maximized ? restoreTitle : maximizeTitle}
        aria-label={maximized ? restoreTitle : maximizeTitle}
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-300/85 transition hover:bg-white/10 hover:text-white cursor-pointer"
      >
        {maximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
      </button>
      {onClose ? (
        <button
          type="button"
          data-no-drag="true"
          onClick={handleClose}
          title={closeTitle}
          aria-label={closeTitle}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-300/85 transition hover:bg-rose-600 hover:text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}
