'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface TransformState {
  x: number;
  y: number;
  scale: number;
}

type EdgeHover = 'none' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const MIN_SCALE = 0.2;
const MAX_SCALE = 2.25;
const PIXELS_PER_UNIT_SCALE = 140;

function clampScale(value: number) {
  return Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, value)) * 1000) / 1000;
}

function detectEdge(clientX: number, clientY: number, rect: DOMRect, circular = false): EdgeHover {
  if (circular) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = Math.min(rect.width, rect.height) / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const innerRing = Math.max(radius - 28, radius * 0.72);
    if (dist >= innerRing && dist <= radius + 18) {
      if (dx >= 0 && dy >= 0) return 'se';
      if (dx < 0 && dy < 0) return 'nw';
      if (dx >= 0 && dy < 0) return 'ne';
      return 'sw';
    }
    return 'none';
  }

  const thresholdX = Math.min(10, Math.max(7, rect.width * 0.04));
  const thresholdY = Math.min(10, Math.max(7, rect.height * 0.04));
  const cornerX = Math.min(16, Math.max(12, rect.width * 0.07));
  const cornerY = Math.min(16, Math.max(12, rect.height * 0.07));

  const nearLeft = clientX - rect.left <= thresholdX;
  const nearRight = rect.right - clientX <= thresholdX;
  const nearTop = clientY - rect.top <= thresholdY;
  const nearBottom = rect.bottom - clientY <= thresholdY;

  const cornerLeft = clientX - rect.left <= cornerX;
  const cornerRight = rect.right - clientX <= cornerX;
  const cornerTop = clientY - rect.top <= cornerY;
  const cornerBottom = rect.bottom - clientY <= cornerY;

  if (cornerTop && cornerLeft) return 'nw';
  if (cornerTop && cornerRight) return 'ne';
  if (cornerBottom && cornerLeft) return 'sw';
  if (cornerBottom && cornerRight) return 'se';
  if (nearLeft) return 'w';
  if (nearRight) return 'e';
  if (nearTop) return 'n';
  if (nearBottom) return 's';
  return 'none';
}

function getOutwardUnitVector(
  edge: EdgeHover,
  clientX: number,
  clientY: number,
  centerX: number,
  centerY: number,
  circular: boolean
): { ux: number; uy: number } {
  if (circular) {
    const dx = clientX - centerX;
    const dy = clientY - centerY;
    const len = Math.hypot(dx, dy) || 1;
    return { ux: dx / len, uy: dy / len };
  }

  const invSqrt2 = Math.SQRT1_2;
  switch (edge) {
    case 'e':
      return { ux: 1, uy: 0 };
    case 'w':
      return { ux: -1, uy: 0 };
    case 's':
      return { ux: 0, uy: 1 };
    case 'n':
      return { ux: 0, uy: -1 };
    case 'se':
      return { ux: invSqrt2, uy: invSqrt2 };
    case 'sw':
      return { ux: -invSqrt2, uy: invSqrt2 };
    case 'ne':
      return { ux: invSqrt2, uy: -invSqrt2 };
    case 'nw':
      return { ux: -invSqrt2, uy: -invSqrt2 };
    default:
      return { ux: 1, uy: 0 };
  }
}

function getCursorForEdge(edge: EdgeHover, isActive: boolean): string | undefined {
  switch (edge) {
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
    case 'n':
    case 's':
      return 'ns-resize';
    default:
      return isActive ? 'grabbing' : undefined;
  }
}

export function useDraggableFloating(
  storageKey: string,
  options?: { circular?: boolean; defaultScale?: number; transformOrigin?: string }
) {
  const isCircular = Boolean(options?.circular);
  const defaultScale = clampScale(options?.defaultScale ?? 1);
  const transformOrigin = options?.transformOrigin ?? 'center center';
  const [state, setState] = useState<TransformState>({ x: 0, y: 0, scale: defaultScale });
  const [hydrated, setHydrated] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [edgeHover, setEdgeHover] = useState<EdgeHover>('none');

  const activePointerRef = useRef<{ el: HTMLElement; pointerId: number } | null>(null);
  const panelElRef = useRef<HTMLElement | null>(null);
  const clampRafRef = useRef<number | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);

  const interactionRef = useRef<{
    mode: 'move' | 'resize';
    edge: EdgeHover;
    startX: number;
    startY: number;
    initialX: number;
    initialY: number;
    initialScale: number;
    baseWidth: number;
    baseHeight: number;
    initialLeft: number;
    initialTop: number;
    initialRight: number;
    initialBottom: number;
    outwardX: number;
    outwardY: number;
    moved: boolean;
  } | null>(null);

  const persist = useCallback(
    (next: TransformState) => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
    },
    [storageKey]
  );

  const clampToViewport = useCallback(() => {
    const el = panelElRef.current;
    if (!el || interactionRef.current) return;
    if (el.classList.contains('hud-panel-maximized')) return;
    if (typeof window === 'undefined') return;

    const rect = el.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let dx = 0;
    let dy = 0;

    if (rect.width > vw - pad * 2) {
      dx = pad - rect.left;
    } else if (rect.left < pad) {
      dx = pad - rect.left;
    } else if (rect.right > vw - pad) {
      dx = vw - pad - rect.right;
    }

    if (rect.height > vh - pad * 2) {
      dy = pad - rect.top;
    } else if (rect.top < pad) {
      dy = pad - rect.top;
    } else if (rect.bottom > vh - pad) {
      dy = vh - pad - rect.bottom;
    }

    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
      setState((prev) => {
        const next: TransformState = {
          ...prev,
          x: Math.round(prev.x + dx),
          y: Math.round(prev.y + dy),
        };
        persist(next);
        return next;
      });
    }
  }, [persist]);

  const scheduleClamp = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (clampRafRef.current !== null) {
      window.cancelAnimationFrame(clampRafRef.current);
    }
    clampRafRef.current = window.requestAnimationFrame(() => {
      clampRafRef.current = null;
      clampToViewport();
    });
  }, [clampToViewport]);

  const attachPanelElement = useCallback(
    (node: HTMLElement | null) => {
      if (panelElRef.current === node) return;
      if (resizeObserverRef.current) {
        resizeObserverRef.current.disconnect();
        resizeObserverRef.current = null;
      }
      panelElRef.current = node;
      if (node && typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
          scheduleClamp();
        });
        ro.observe(node);
        resizeObserverRef.current = ro;
        scheduleClamp();
      }
    },
    [scheduleClamp]
  );

  useEffect(() => {
    if (!hydrated || typeof document === 'undefined') return;
    const syncPanelEl = () => {
      if (panelElRef.current && panelElRef.current.isConnected) return;
      const found = document.querySelector<HTMLElement>(
        `[data-drag-key="${CSS.escape(storageKey)}"]`
      );
      attachPanelElement(found);
    };

    syncPanelEl();
    window.addEventListener('resize', scheduleClamp);
    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            if (panelElRef.current && !panelElRef.current.isConnected) {
              attachPanelElement(null);
            }
            syncPanelEl();
          })
        : null;
    if (mo && document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
    return () => {
      window.removeEventListener('resize', scheduleClamp);
      mo?.disconnect();
    };
  }, [hydrated, storageKey, attachPanelElement, scheduleClamp]);

  useEffect(() => {
    return () => {
      if (resizeObserverRef.current) {
        resizeObserverRef.current.disconnect();
        resizeObserverRef.current = null;
      }
      if (clampRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(clampRafRef.current);
        clampRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<TransformState>;
        const x = typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? parsed.x : 0;
        const y = typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? parsed.y : 0;
        const scale =
          typeof parsed.scale === 'number' && Number.isFinite(parsed.scale)
            ? clampScale(parsed.scale)
            : defaultScale;
        setState({ x, y, scale });
      }
    } catch {
      // ignore storage errors
    } finally {
      setHydrated(true);
    }
  }, [storageKey, defaultScale]);

  useEffect(() => {
    const handleWindowPointerMove = (event: PointerEvent) => {
      const current = interactionRef.current;
      if (!current) return;

      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      const threshold = current.mode === 'resize' ? 2 : 5;

      if (!current.moved) {
        if (Math.abs(dx) <= threshold && Math.abs(dy) <= threshold) {
          return;
        }
        current.moved = true;
        setIsDragging(true);
      }

      if (current.mode === 'resize') {
        const pad = 8;
        const outwardPixels = dx * current.outwardX + dy * current.outwardY;
        const maxScaleW =
          current.baseWidth > 0 ? (window.innerWidth - pad * 2) / current.baseWidth : MAX_SCALE;
        const maxScaleH =
          current.baseHeight > 0 ? (window.innerHeight - pad * 2) / current.baseHeight : MAX_SCALE;
        const maxAllowedScale = Math.max(
          MIN_SCALE,
          Math.min(MAX_SCALE, maxScaleW, maxScaleH)
        );
        const rawScale = clampScale(
          current.initialScale + outwardPixels / PIXELS_PER_UNIT_SCALE
        );
        const nextScale = Math.min(rawScale, Math.floor(maxAllowedScale * 1000) / 1000);

        // Mantém o painel inteiro dentro da janela do JARVIS ao aumentar/diminuir
        const halfDW = (current.baseWidth * (nextScale - current.initialScale)) / 2;
        const halfDH = (current.baseHeight * (nextScale - current.initialScale)) / 2;
        let shiftX = 0;
        let shiftY = 0;
        const newLeft = current.initialLeft - halfDW;
        const newRight = current.initialRight + halfDW;
        const newTop = current.initialTop - halfDH;
        const newBottom = current.initialBottom + halfDH;
        if (newLeft < pad) shiftX += pad - newLeft;
        else if (newRight > window.innerWidth - pad) shiftX -= newRight - (window.innerWidth - pad);
        if (newTop < pad) shiftY += pad - newTop;
        else if (newBottom > window.innerHeight - pad) shiftY -= newBottom - (window.innerHeight - pad);

        setState((prev) => ({
          ...prev,
          x: current.initialX + shiftX,
          y: current.initialY + shiftY,
          scale: nextScale,
        }));
        return;
      }

      // Mantém o painel inteiro dentro dos 4 lados da janela do JARVIS ao mover
      const pad = 8;
      const minDx = pad - current.initialLeft;
      const maxDx = window.innerWidth - pad - current.initialRight;
      const minDy = pad - current.initialTop;
      const maxDy = window.innerHeight - pad - current.initialBottom;
      const clampedDx = minDx <= maxDx ? Math.min(Math.max(dx, minDx), maxDx) : minDx;
      const clampedDy = minDy <= maxDy ? Math.min(Math.max(dy, minDy), maxDy) : minDy;

      setState((prev) => ({
        ...prev,
        x: current.initialX + clampedDx,
        y: current.initialY + clampedDy,
      }));
    };

    const handleWindowPointerUp = () => {
      if (activePointerRef.current) {
        try {
          activePointerRef.current.el.releasePointerCapture?.(activePointerRef.current.pointerId);
        } catch {
          // ignore if already released
        }
        activePointerRef.current = null;
      }
      const current = interactionRef.current;
      if (!current) return;

      if (current.moved) {
        setState((prev) => {
          persist(prev);
          return prev;
        });
        setIsDragging(false);
        setEdgeHover('none');
        setTimeout(() => {
          interactionRef.current = null;
        }, 0);
      } else {
        interactionRef.current = null;
      }
    };

    const handleResetLayout = () => {
      setTimeout(() => {
        const resetState: TransformState = { x: 0, y: 0, scale: defaultScale };
        setState(resetState);
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // ignore storage errors
        }
      }, 0);
    };

    const handleSetTransforms = (event: Event) => {
      const customEvent = event as CustomEvent<{ positions?: Record<string, Partial<TransformState>> }>;
      const pos = customEvent.detail?.positions?.[storageKey];
      if (!pos) return;
      setTimeout(() => {
        setState((prev) => {
          const next: TransformState = {
            x: typeof pos.x === 'number' && Number.isFinite(pos.x) ? pos.x : prev.x,
            y: typeof pos.y === 'number' && Number.isFinite(pos.y) ? pos.y : prev.y,
            scale: typeof pos.scale === 'number' && Number.isFinite(pos.scale) ? clampScale(pos.scale) : prev.scale,
          };
          persist(next);
          return next;
        });
      }, 0);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    window.addEventListener('jarvis:hud-reset-layout', handleResetLayout);
    window.addEventListener('jarvis:hud-set-transforms', handleSetTransforms);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
      window.removeEventListener('jarvis:hud-reset-layout', handleResetLayout);
      window.removeEventListener('jarvis:hud-set-transforms', handleSetTransforms);
    };
  }, [persist, storageKey, defaultScale]);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      if (event.currentTarget.classList.contains('hud-panel-maximized')) return;
      const target = event.target as HTMLElement | null;
      const noDragEl = target?.closest('button, a, input, textarea, select, [data-no-drag="true"]');
      const handleEl = target?.closest('[data-drag-handle="true"]');

      // Botões/inputs dentro do painel ou do cabeçalho nunca iniciam arraste (exceto a própria mãozinha)
      if (noDragEl && noDragEl !== handleEl) {
        return;
      }

      const isHandle = Boolean(handleEl);
      const rect = event.currentTarget.getBoundingClientRect();
      const edge: EdgeHover = isHandle
        ? 'none'
        : detectEdge(event.clientX, event.clientY, rect, isCircular);

      if (!isHandle && edge === 'none' && target?.closest('[data-scrollable="true"]')) {
        return;
      }

      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        activePointerRef.current = { el: event.currentTarget, pointerId: event.pointerId };
      } catch {
        // ignore if pointer capture is unsupported
      }

      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const { ux, uy } = getOutwardUnitVector(
        edge,
        event.clientX,
        event.clientY,
        centerX,
        centerY,
        isCircular
      );

      const safeScale = state.scale || 1;
      interactionRef.current = {
        mode: edge !== 'none' ? 'resize' : 'move',
        edge,
        startX: event.clientX,
        startY: event.clientY,
        initialX: state.x,
        initialY: state.y,
        initialScale: state.scale,
        baseWidth: rect.width / safeScale,
        baseHeight: rect.height / safeScale,
        initialLeft: rect.left,
        initialTop: rect.top,
        initialRight: rect.right,
        initialBottom: rect.bottom,
        outwardX: ux,
        outwardY: uy,
        moved: false,
      };
    },
    [isCircular, state.scale, state.x, state.y]
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.currentTarget.classList.contains('hud-panel-maximized')) return;
      if (interactionRef.current) return;
      const target = event.target as HTMLElement | null;
      const noDragEl = target?.closest('button, a, input, textarea, select, [data-no-drag="true"]');
      const handleEl = target?.closest('[data-drag-handle="true"]');
      if (handleEl || noDragEl) {
        setEdgeHover((prev) => (prev === 'none' ? prev : 'none'));
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const detected = detectEdge(event.clientX, event.clientY, rect, isCircular);
      setEdgeHover((prev) => (prev === detected ? prev : detected));
    },
    [isCircular]
  );

  const onPointerLeave = useCallback(() => {
    if (!interactionRef.current) {
      setEdgeHover('none');
    }
  }, []);

  const wasDragged = useCallback(() => {
    return Boolean(interactionRef.current?.moved);
  }, []);

  const resetTransform = useCallback(() => {
    setState({ x: 0, y: 0, scale: defaultScale });
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore storage errors
    } finally {
      setHydrated(true);
    }
  }, [storageKey, defaultScale]);

  const cursorStyle = getCursorForEdge(edgeHover, isDragging);

  return {
    style: {
      transform: `translate3d(${state.x}px, ${state.y}px, 0) scale(${state.scale})`,
      transformOrigin,
      transition:
        isDragging || !hydrated ? 'none' : 'transform 0.38s cubic-bezier(0.16, 1, 0.3, 1)',
      ...(cursorStyle ? { cursor: cursorStyle } : {}),
    },
    scale: state.scale,
    isDragging,
    isResizingEdge: edgeHover !== 'none',
    wasDragged,
    resetTransform,
    dragHandlers: {
      'data-drag-key': storageKey,
      onPointerDown,
      onPointerMove,
      onPointerLeave,
      'data-edge-hover': edgeHover !== 'none' ? 'true' : 'false',
    },
  };
}
