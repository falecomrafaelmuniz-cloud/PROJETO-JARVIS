'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Minus, Square, X } from 'lucide-react';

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
    setMaximized(panelEl.classList.contains('hud-panel-maximized'));
    return () => {
      panelEl.classList.remove('hud-panel-maximized');
    };
  }, [getPanelEl]);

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

  const handleClose = () => {
    const panelEl = getPanelEl();
    if (panelEl) {
      panelEl.classList.remove('hud-panel-maximized');
    }
    setMaximized(false);
    onClose?.();
  };

  const handleDetach = () => {
    const panelEl = getPanelEl();
    const panelId = panelEl?.dataset.hudPanel;
    if (!panelEl || !panelId) return;
    const title =
      panelEl.querySelector('[data-panel-title]')?.textContent?.trim() ||
      panelId;
    const desktop = (
      window as unknown as {
        jarvisDesktop?: {
          detachPanel?: (panelId: string, title: string) => Promise<boolean>;
        };
      }
    ).jarvisDesktop;
    void desktop?.detachPanel?.(panelId, title);
    handleClose();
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
      {getPanelEl() ? (
        <button
          type="button"
          data-no-drag="true"
          onClick={handleDetach}
          title="Abrir em janela livre"
          aria-label="Abrir em janela livre"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-300/85 transition hover:bg-cyan-600/30 hover:text-cyan-200 cursor-pointer"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      ) : null}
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
