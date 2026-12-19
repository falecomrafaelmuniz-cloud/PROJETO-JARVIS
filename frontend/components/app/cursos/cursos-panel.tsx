'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Languages,
  Pause,
  Play,
  Turtle,
  Volume2,
} from 'lucide-react';
import { useLocalParticipant } from '@livekit/components-react';
import { Cena, type CenaDados } from '@/components/app/cursos/cena';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import curso from '@/lib/cursos/ingles.json';
import { cn } from '@/lib/shadcn/utils';

type Quadro = { quem: string; en: string; pt: string; cena: CenaDados };
type Aula = {
  id: string;
  titulo: string;
  tema: string;
  vocabulario: string[][];
  quadros: Quadro[];
};

const AULAS = curso.aulas as unknown as Aula[];
const NOMES = curso.personagens as Record<string, string>;
const CHAVE_PROGRESSO = 'jarvis-curso-ingles-progresso-v1';

/** Progresso por aula: quantos quadros já foram vistos. */
type Progresso = Record<string, number>;

function lerProgresso(): Progresso {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_PROGRESSO) ?? '{}') as Progresso;
  } catch {
    return {};
  }
}

function Barra({ valor, className }: { valor: number; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-valuenow={valor}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-2 overflow-hidden rounded-full bg-white/10', className)}
    >
      <div
        className={cn(
          'h-full rounded-full transition-all duration-500',
          valor >= 100 ? 'bg-emerald-400' : 'bg-amber-400'
        )}
        style={{ width: `${valor}%` }}
      />
    </div>
  );
}

function percentual(aula: Aula, progresso: Progresso) {
  return Math.round((Math.min(progresso[aula.id] ?? 0, aula.quadros.length) / aula.quadros.length) * 100);
}

interface CursosPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export function CursosPanel({ isOpen, onClose }: CursosPanelProps) {
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-cursos-v1', false);
  const { style: dragStyle, isDragging, dragHandlers } = useDraggableFloating('jarvis-pos-cursos-v1');
  const { localParticipant } = useLocalParticipant();

  const [progresso, setProgresso] = useState<Progresso>({});
  const [aulaId, setAulaId] = useState<string | null>(null);
  const [indice, setIndice] = useState(0);
  const [tocando, setTocando] = useState(false);
  const [continuo, setContinuo] = useState(false);
  const [repetindo, setRepetindo] = useState(false);
  const [palavra, setPalavra] = useState(-1);
  const [traducao, setTraducao] = useState(true);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const esperaRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micDesligadoRef = useRef(false);
  const participanteRef = useRef(localParticipant);
  participanteRef.current = localParticipant;

  const aula = AULAS.find((a) => a.id === aulaId) ?? null;
  const quadro = aula?.quadros[indice] ?? null;

  useEffect(() => {
    setProgresso(lerProgresso());
  }, []);

  // O microfone do JARVIS fica desligado enquanto a aula toca, para ele não responder ao áudio
  const silenciarMic = useCallback(() => {
    const p = participanteRef.current;
    if (!p?.isMicrophoneEnabled || micDesligadoRef.current) return;
    micDesligadoRef.current = true;
    void p.setMicrophoneEnabled(false).catch(() => {});
  }, []);

  const religarMic = useCallback(() => {
    if (!micDesligadoRef.current) return;
    micDesligadoRef.current = false;
    void participanteRef.current?.setMicrophoneEnabled(true).catch(() => {});
  }, []);

  const parar = useCallback(() => {
    if (esperaRef.current) clearTimeout(esperaRef.current);
    esperaRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.ontimeupdate = null;
      audio.pause();
    }
    audioRef.current = null;
    window.speechSynthesis?.cancel();
    setTocando(false);
    setContinuo(false);
    setRepetindo(false);
    setPalavra(-1);
    religarMic();
  }, [religarMic]);

  const tocar = useCallback(
    (alvo: Aula, n: number, seguir: boolean, velocidade = 1) => {
      parar();
      silenciarMic();
      const atual = alvo.quadros[n];
      const palavras = atual.en.split(' ');
      setIndice(n);
      setTocando(true);
      setContinuo(seguir);

      const terminou = (duracao: number) => {
        setTocando(false);
        setPalavra(-1);
        if (!seguir || n + 1 >= alvo.quadros.length) {
          setContinuo(false);
          religarMic();
          return;
        }
        // Pausa para o aluno repetir a frase em voz alta
        setRepetindo(true);
        esperaRef.current = setTimeout(() => tocar(alvo, n + 1, true), duracao * 1000 + 1200);
      };

      // Se o áudio gravado faltar, usa a voz em inglês do próprio computador
      const vozDoSistema = () => {
        const fala = new SpeechSynthesisUtterance(atual.en);
        fala.lang = 'en-US';
        fala.rate = velocidade * 0.85;
        fala.onend = () => terminou(Math.max(2, palavras.length * 0.5));
        window.speechSynthesis.speak(fala);
      };

      const audio = new Audio(`/cursos/ingles/${alvo.id}-${n + 1}.wav`);
      audioRef.current = audio;
      audio.playbackRate = velocidade;
      audio.ontimeupdate = () => {
        if (!audio.duration) return;
        // Destaque aproximado: proporcional ao tamanho de cada palavra
        let letras = (audio.currentTime / audio.duration) * atual.en.length;
        let i = 0;
        while (i < palavras.length - 1 && letras > palavras[i].length + 1) {
          letras -= palavras[i].length + 1;
          i += 1;
        }
        setPalavra(i);
      };
      audio.onended = () => terminou(audio.duration / velocidade);
      audio.play().catch((erro: unknown) => {
        if (audioRef.current !== audio) return; // já foi interrompido
        console.warn('Áudio da aula indisponível:', erro);
        vozDoSistema();
      });
    },
    [parar, religarMic, silenciarMic]
  );

  // Marca o quadro visto
  useEffect(() => {
    if (!isOpen || !aulaId) return;
    setProgresso((anterior) => {
      if ((anterior[aulaId] ?? 0) >= indice + 1) return anterior;
      const proximo = { ...anterior, [aulaId]: indice + 1 };
      try {
        localStorage.setItem(CHAVE_PROGRESSO, JSON.stringify(proximo));
      } catch {}
      return proximo;
    });
  }, [isOpen, aulaId, indice]);

  // Fechar, minimizar ou sair da tela interrompe o áudio e devolve o microfone
  useEffect(() => {
    if (!isOpen || minimized) parar();
  }, [isOpen, minimized, parar]);
  useEffect(() => parar, [parar]);

  const abrirAula = (id: string) => {
    parar();
    const vistos = progresso[id] ?? 0;
    const total = AULAS.find((a) => a.id === id)?.quadros.length ?? 0;
    setIndice(vistos > 0 && vistos < total ? vistos - 1 : 0);
    setAulaId(id);
  };

  const irPara = (n: number) => {
    if (!aula || n < 0 || n >= aula.quadros.length) return;
    tocar(aula, n, false);
  };

  if (!isOpen) return null;

  const geral = Math.round(AULAS.reduce((soma, a) => soma + percentual(a, progresso), 0) / AULAS.length);
  const proximaAula = aula ? AULAS[AULAS.indexOf(aula) + 1] : null;
  const ultimo = aula ? indice === aula.quadros.length - 1 : false;

  return (
    <div
      data-hud-panel="cursos"
      style={dragStyle}
      {...dragHandlers}
      className={cn(
        'fixed top-10 left-1/2 z-[150] flex -translate-x-1/2 flex-col select-none',
        'w-[760px] max-w-[95vw] rounded-2xl border border-amber-400/30 bg-zinc-950/95 text-white shadow-[0_0_32px_rgba(251,191,36,0.18)] backdrop-blur-2xl',
        minimized ? 'max-h-[54px]' : 'max-h-[86vh]',
        isDragging ? 'ring-1 ring-amber-300/60' : ''
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-amber-400/20 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-amber-400/35 bg-amber-500/15 text-amber-300">
            <GraduationCap className="size-4" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-bold tracking-wider text-amber-100 uppercase">
              Curso de Idiomas
            </h3>
            <p className="truncate text-[10px] text-amber-300/70">
              Inglês · {curso.titulo} · {geral}% do curso
            </p>
          </div>
        </div>
        <PanelHeaderControls minimized={minimized} onToggleMinimize={toggleMinimized} onClose={onClose} />
      </div>

      {!minimized && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4" data-no-drag="true">
          {!aula || !quadro ? (
            <div className="mx-auto w-full max-w-3xl">
              <div className="mb-3 flex gap-2 text-xs font-semibold">
                <span className="rounded-full bg-amber-400 px-3 py-1.5 text-zinc-950">Inglês</span>
                {['Espanhol', 'Francês'].map((idioma) => (
                  <span key={idioma} className="rounded-full border border-white/10 px-3 py-1.5 text-zinc-500">
                    {idioma} · em breve
                  </span>
                ))}
              </div>
              <Barra valor={geral} className="mb-4" />
              <div className="grid gap-3 sm:grid-cols-2">
                {AULAS.map((a, n) => {
                  const feito = percentual(a, progresso);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => abrirAula(a.id)}
                      className="cursor-pointer overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] text-left transition hover:border-amber-300/60 hover:bg-white/[0.08]"
                    >
                      <div className="aspect-[5/3] w-full">
                        <Cena cena={a.quadros[1].cena} quem={a.quadros[1].quem} falando={false} />
                      </div>
                      <div className="p-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-bold">
                            {n + 1}. {a.titulo}
                          </p>
                          {feito >= 100 && <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />}
                        </div>
                        <p className="truncate text-[11px] text-zinc-400">{a.tema}</p>
                        <div className="mt-2 flex items-center gap-2">
                          <Barra valor={feito} className="flex-1" />
                          <span className="w-9 text-right text-[11px] text-zinc-400">{feito}%</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    parar();
                    setAulaId(null);
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs hover:bg-white/10"
                >
                  <ArrowLeft className="size-3.5" /> Aulas
                </button>
                <p className="min-w-0 flex-1 truncate text-sm font-bold">{aula.titulo}</p>
                <span className="shrink-0 text-xs text-zinc-400">
                  {indice + 1} / {aula.quadros.length}
                </span>
              </div>
              <Barra valor={percentual(aula, progresso)} />

              <div className="mx-auto aspect-[5/3] max-h-[42vh] w-full max-w-full shrink-0 overflow-hidden rounded-xl bg-zinc-900">
                <Cena cena={quadro.cena} quem={quadro.quem} falando={tocando} />
              </div>

              <div className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-3 text-center select-text">
                <p className="text-[11px] font-bold tracking-widest text-amber-300 uppercase">
                  {NOMES[quadro.quem]}
                </p>
                <p className="mt-1 text-2xl leading-snug font-semibold">
                  {quadro.en.split(' ').map((p, i) => (
                    <span key={i} className={cn('rounded px-0.5', i === palavra && 'bg-amber-400 text-zinc-950')}>
                      {p}{' '}
                    </span>
                  ))}
                </p>
                {traducao && <p className="mt-1 text-sm text-zinc-400">{quadro.pt}</p>}
                <p className="mt-1 h-4 text-xs font-semibold text-emerald-300">
                  {repetindo ? 'Sua vez: repita a frase em voz alta' : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => irPara(indice - 1)}
                  disabled={indice === 0}
                  aria-label="Frase anterior"
                  className="cursor-pointer rounded-lg border border-white/10 p-2 hover:bg-white/10 disabled:cursor-default disabled:opacity-30"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => (continuo ? parar() : tocar(aula, ultimo ? 0 : indice, true))}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-zinc-950 hover:bg-amber-300"
                >
                  {continuo ? <Pause className="size-4" /> : <Play className="size-4" />}
                  {continuo ? 'Pausar' : 'Ouvir a historinha'}
                </button>
                <button
                  type="button"
                  onClick={() => tocar(aula, indice, false)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 hover:bg-white/10"
                >
                  <Volume2 className="size-4" /> Ouvir frase
                </button>
                <button
                  type="button"
                  onClick={() => tocar(aula, indice, false, 0.7)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 hover:bg-white/10"
                >
                  <Turtle className="size-4" /> Devagar
                </button>
                <button
                  type="button"
                  onClick={() => setTraducao((v) => !v)}
                  aria-pressed={traducao}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 hover:bg-white/10"
                >
                  <Languages className="size-4" /> {traducao ? 'Ocultar tradução' : 'Ver tradução'}
                </button>
                <button
                  type="button"
                  onClick={() => irPara(indice + 1)}
                  disabled={ultimo}
                  aria-label="Próxima frase"
                  className="cursor-pointer rounded-lg border border-white/10 p-2 hover:bg-white/10 disabled:cursor-default disabled:opacity-30"
                >
                  <ChevronRight className="size-4" />
                </button>
              </div>

              {ultimo && (
                <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3">
                  <p className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                    <CheckCircle2 className="size-4" /> Aula concluída! Palavras novas:
                  </p>
                  <ul className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                    {aula.vocabulario.map(([en, pt]) => (
                      <li key={en}>
                        <strong>{en}</strong> <span className="text-zinc-400">· {pt}</span>
                      </li>
                    ))}
                  </ul>
                  {proximaAula && (
                    <button
                      type="button"
                      onClick={() => abrirAula(proximaAula.id)}
                      className="mt-3 cursor-pointer rounded-lg bg-emerald-400 px-3 py-2 text-xs font-bold text-zinc-950 hover:bg-emerald-300"
                    >
                      Próxima aula: {proximaAula.titulo}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
