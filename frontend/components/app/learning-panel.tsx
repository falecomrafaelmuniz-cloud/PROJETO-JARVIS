'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ExternalLink,
  Image,
  LoaderCircle,
  Search,
  Sparkles,
  Video,
} from 'lucide-react';
import type { ReceivedMessage } from '@livekit/components-react';
import { useRoomContext } from '@livekit/components-react';
import { MessageResponse } from '@/components/ai-elements/message';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import type { LearningImage } from '@/lib/learning-images';
import { cn } from '@/lib/shadcn/utils';

interface LearningPanelProps {
  isOpen: boolean;
  messages: ReceivedMessage[];
  isAgentBusy: boolean;
  onClose: () => void;
}

function normalizeSearchWord(word: string) {
  return word
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isOneEditApart(first: string, second: string) {
  if (Math.abs(first.length - second.length) > 1 || first === second) return false;

  let firstIndex = 0;
  let secondIndex = 0;
  let edits = 0;
  while (firstIndex < first.length && secondIndex < second.length) {
    if (first[firstIndex] === second[secondIndex]) {
      firstIndex += 1;
      secondIndex += 1;
      continue;
    }

    edits += 1;
    if (edits > 1) return false;
    if (first.length === second.length) {
      firstIndex += 1;
      secondIndex += 1;
    } else if (first.length > second.length) {
      firstIndex += 1;
    } else {
      secondIndex += 1;
    }
  }

  return edits + Number(firstIndex < first.length || secondIndex < second.length) === 1;
}

function resolveImageSearchTopic(topic: string, explanation: string) {
  const responseWords = explanation.match(/[A-Za-z0-9À-ÿ]+/g) ?? [];
  return topic.replace(/[A-Za-z0-9À-ÿ]+/g, (word) => {
    const normalizedWord = normalizeSearchWord(word);
    if (normalizedWord.length < 6) return word;

    const correction = responseWords.find((candidate) => {
      const normalizedCandidate = normalizeSearchWord(candidate);
      return (
        normalizedCandidate.length >= 6 &&
        normalizedCandidate[0] === normalizedWord[0] &&
        candidate[0] === candidate[0].toLocaleUpperCase() &&
        isOneEditApart(normalizedWord, normalizedCandidate)
      );
    });
    return correction ?? word;
  });
}

export function LearningPanel({ isOpen, messages, isAgentBusy, onClose }: LearningPanelProps) {
  const room = useRoomContext();
  const [minimized, toggleMinimized, setMinimized] = usePanelMinimized(
    'jarvis-panel-min-learning-v1',
    false
  );
  const {
    style: dragStyle,
    isDragging,
    isResizingEdge,
    dragHandlers,
  } = useDraggableFloating('jarvis-pos-learning-v1');
  const [topic, setTopic] = useState('');
  const [activeTopic, setActiveTopic] = useState('');
  const [requestStartedAt, setRequestStartedAt] = useState<number | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const [images, setImages] = useState<LearningImage[]>([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [imagesError, setImagesError] = useState('');

  const explanationMessages = useMemo(
    () =>
      messages.filter(
        (message) =>
          !message.from?.isLocal &&
          requestStartedAt !== null &&
          new Date(message.timestamp).getTime() >= requestStartedAt
      ),
    [messages, requestStartedAt]
  );

  const explanationText = useMemo(
    () => explanationMessages.map((message) => message.message).join('\n'),
    [explanationMessages]
  );
  const imageSearchTopic = useMemo(
    () => resolveImageSearchTopic(activeTopic, explanationText),
    [activeTopic, explanationText]
  );

  useEffect(() => {
    if (isOpen) setMinimized(false);
  }, [isOpen, setMinimized]);

  useEffect(() => {
    if (explanationMessages.length > 0) setIsSending(false);
  }, [explanationMessages.length]);

  const visualSteps = useMemo(
    () =>
      explanationMessages
        .flatMap((message) =>
          Array.from(message.message.matchAll(/^#{1,3}\s+(.+?)\s*#*\s*$/gm), (match) =>
            match[1].replace(/\*\*/g, '').trim()
          )
        )
        .filter(Boolean)
        .slice(0, 5),
    [explanationMessages]
  );

  useEffect(() => {
    if (!activeTopic) {
      setImages([]);
      setImagesError('');
      setImagesLoading(false);
      return;
    }
    if (!explanationText.trim() || isAgentBusy) return;

    const controller = new AbortController();
    setImages([]);
    setImagesError('');
    setImagesLoading(true);

    fetch(`/api/learning/images?topic=${encodeURIComponent(imageSearchTopic)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = (await response.json()) as {
          ok?: boolean;
          error?: string;
          images?: LearningImage[];
        };
        if (!response.ok || !result.ok || !Array.isArray(result.images)) {
          throw new Error(result.error || 'Não foi possível carregar as imagens.');
        }
        setImages(result.images);
      })
      .catch((imageError: unknown) => {
        if (controller.signal.aborted) return;
        console.error('Falha ao carregar imagens da aula:', imageError);
        setImagesError('Não foi possível carregar imagens para este assunto.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setImagesLoading(false);
      });

    return () => controller.abort();
  }, [activeTopic, explanationText, imageSearchTopic, isAgentBusy]);

  const searchTerm = encodeURIComponent(imageSearchTopic || activeTopic);
  const resources = [
    {
      label: 'Imagens',
      description: 'Veja fotos e diagramas',
      href: `https://www.google.com/search?tbm=isch&q=${searchTerm}`,
      icon: Image,
    },
    {
      label: 'Vídeos',
      description: 'Explore animações e documentários',
      href: `https://www.youtube.com/results?search_query=${searchTerm}`,
      icon: Video,
    },
    {
      label: 'Fontes',
      description: 'Encontre outras explicações',
      href: `https://www.google.com/search?q=${searchTerm}`,
      icon: Search,
    },
  ];

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTopic = topic.trim();
    if (!trimmedTopic || isSending) return;

    const prompt = [
      `Quero aprender sobre: ${trimmedTopic}.`,
      'Explique em português brasileiro, de forma brilhante, clara e envolvente, como uma narrativa visual contínua.',
      'Cubra o essencial com precisão e rapidez: comece com uma ideia surpreendente, explique como funciona em etapas conectadas, use uma analogia concreta e mostre por que isso importa no mundo real.',
      'Organize em no máximo 5 seções curtas, cada uma com título Markdown começando por ##. Faça os títulos seguirem a progressão lógica da explicação. Prefira frases diretas e exemplos visuais que eu consiga imaginar.',
      'Não faça perguntas, não inclua pausas interativas, exercícios, desafios ou quiz. Não peça que eu responda nada.',
      'Conclua com uma síntese curta. Se o assunto for amplo, priorize os conceitos fundamentais sem fingir que esgotou o tema.',
    ].join(' ');

    setActiveTopic(trimmedTopic);
    setRequestStartedAt(Date.now());
    setError('');
    setIsSending(true);

    try {
      await room.localParticipant.sendText(prompt, { topic: 'lk.chat' });
    } catch (sendError) {
      console.error('Falha ao iniciar explicação do JARVIS:', sendError);
      setIsSending(false);
      setError('Não consegui enviar o assunto ao JARVIS. Verifique a conexão e tente novamente.');
    }
  }

  if (!isOpen) return null;

  return (
    <section
      aria-label="Aprender com o JARVIS"
      style={dragStyle}
      data-hud-panel="learning"
      {...dragHandlers}
      title="Arraste pela barra superior para mover · Puxe qualquer borda ou canto para redimensionar"
      className={cn(
        'pointer-events-auto fixed top-10 left-1/2 z-40 flex w-[96vw] max-w-6xl -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-cyan-500/35 bg-zinc-950/95 text-zinc-100 shadow-[0_24px_70px_rgba(0,0,0,0.92)] backdrop-blur-xl transition-shadow',
        !minimized && 'h-[calc(100vh-96px)] max-h-[900px]',
        (isDragging || isResizingEdge) && 'border-cyan-300/75 ring-2 ring-cyan-400/75'
      )}
    >
      <header className="border-b border-cyan-500/20 px-4 py-2.5" data-drag-handle="true">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-cyan-400/45 bg-cyan-500/15 text-cyan-300">
              <BookOpen className="size-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold tracking-wider text-cyan-300 uppercase">
                JARVIS / APRENDER
              </p>
              <p className="truncate text-[11px] text-zinc-400">
                Uma explicação contínua, visual e sem interrupções
              </p>
            </div>
          </div>
          <PanelHeaderControls
            minimized={minimized}
            onToggleMinimize={toggleMinimized}
            onClose={onClose}
          />
        </div>
      </header>

      {!minimized && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_290px]">
          <main
            className="min-h-0 flex-1 overflow-y-auto lg:flex-none"
            data-no-drag="true"
            data-scrollable="true"
          >
            <div className="mx-auto w-full max-w-3xl px-5 py-5 sm:px-7 sm:py-6">
              {!activeTopic && (
                <div className="mb-6">
                  <p className="mb-3 flex items-center gap-2 text-[11px] font-bold tracking-[0.22em] text-cyan-300 uppercase">
                    <Sparkles className="size-4" />
                    Curiosidade em movimento
                  </p>
                  <h1 className="max-w-2xl text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
                    Um assunto. Uma explicação que fica.
                  </h1>
                  <p className="mt-3 max-w-xl text-sm leading-6 text-zinc-400">
                    Diga o que quer entender. O JARVIS conecta as ideias e conta a história sem
                    testes, pausas ou desvios.
                  </p>
                </div>
              )}

              <form
                onSubmit={handleSubmit}
                className="sticky top-0 z-10 mb-5 flex gap-2 border-b border-white/[0.06] bg-zinc-950/95 py-2 backdrop-blur-xl"
              >
                <input
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                  placeholder="Ex.: como funciona um buraco negro?"
                  aria-label="Assunto que deseja aprender"
                  className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3.5 text-sm text-white transition outline-none placeholder:text-zinc-500 focus:border-cyan-300/50 focus:bg-white/[0.08]"
                />
                <button
                  type="submit"
                  disabled={!topic.trim() || isSending}
                  className={cn(
                    'flex shrink-0 items-center gap-2 rounded-2xl bg-cyan-300 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-50'
                  )}
                >
                  {isSending ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Sparkles className="size-4" />
                  )}
                  <span className="hidden sm:inline">Explicar</span>
                </button>
              </form>

              {error && (
                <p
                  role="alert"
                  className="mb-5 rounded-xl border border-rose-400/20 bg-rose-400/10 px-4 py-3 text-sm text-rose-200"
                >
                  {error}
                </p>
              )}

              {activeTopic && (
                <div className="mb-4 flex items-center gap-2 text-xs font-medium tracking-wider text-zinc-400 uppercase">
                  <span className="size-1.5 rounded-full bg-cyan-300 shadow-[0_0_10px_#67e8f9]" />
                  Explicando:{' '}
                  <span className="tracking-normal text-zinc-200 normal-case">{activeTopic}</span>
                </div>
              )}

              {explanationMessages.length > 0 ? (
                <div
                  className="space-y-5 border-l border-cyan-300/20 pl-5 sm:pl-7"
                  aria-live="polite"
                >
                  {visualSteps.length > 1 && (
                    <section className="mb-6 rounded-2xl border border-cyan-300/15 bg-cyan-300/[0.04] p-4">
                      <p className="mb-3 text-[10px] font-bold tracking-[0.18em] text-cyan-200 uppercase">
                        Mapa da explicação
                      </p>
                      <div className="flex items-center gap-2 overflow-x-auto pb-1">
                        {visualSteps.map((step, index) => (
                          <React.Fragment key={`${step}-${index}`}>
                            <span className="shrink-0 rounded-xl border border-cyan-200/20 bg-slate-950/70 px-3 py-2 text-xs font-medium text-zinc-100">
                              {step}
                            </span>
                            {index < visualSteps.length - 1 && (
                              <ArrowRight className="size-4 shrink-0 text-cyan-300" />
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    </section>
                  )}
                  {explanationMessages.map((message, index) => (
                    <article
                      key={message.id}
                      className="animate-in fade-in slide-in-from-bottom-2 duration-500"
                    >
                      {index === 0 && (
                        <p className="mb-3 text-[10px] font-bold tracking-[0.2em] text-cyan-300 uppercase">
                          A explicação
                        </p>
                      )}
                      <div className="prose prose-invert prose-headings:mb-3 prose-headings:mt-7 prose-headings:text-white prose-strong:text-cyan-100 prose-a:text-cyan-200 max-w-none text-[15px] leading-7 text-zinc-200">
                        <MessageResponse>{message.message}</MessageResponse>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="flex min-h-52 flex-col items-center justify-center rounded-3xl border border-dashed border-white/10 bg-[radial-gradient(ellipse_at_center,rgba(34,211,238,0.08),transparent_70%)] px-6 text-center">
                  <div className="relative mb-5 flex size-16 items-center justify-center rounded-full border border-cyan-300/20 bg-cyan-300/[0.06]">
                    <span className="absolute inset-0 animate-ping rounded-full border border-cyan-300/20" />
                    {isSending ? (
                      <LoaderCircle className="size-6 animate-spin text-cyan-200" />
                    ) : (
                      <Sparkles className="size-6 text-cyan-200" />
                    )}
                  </div>
                  <p className="text-sm font-semibold text-zinc-200">
                    {isSending
                      ? 'Preparando sua explicação…'
                      : 'Sua próxima descoberta começa aqui'}
                  </p>
                  <p className="mt-2 max-w-sm text-xs leading-5 text-zinc-500">
                    {isSending
                      ? 'O JARVIS está organizando as ideias para explicar com clareza.'
                      : 'A resposta aparece nesta tela e também é narrada pelo JARVIS.'}
                  </p>
                </div>
              )}
            </div>
          </main>

          <aside
            className="max-h-60 shrink-0 overflow-y-auto border-t border-white/10 bg-white/[0.025] p-4 sm:p-5 lg:max-h-none lg:border-t-0 lg:border-l"
            data-no-drag="true"
            data-scrollable="true"
          >
            <p className="text-[11px] font-bold tracking-[0.18em] text-zinc-400 uppercase">
              Imagens da aula
            </p>
            <p className="mt-2 text-xs leading-5 text-zinc-500">
              Referências visuais relacionadas ao assunto, com autoria e licença na fonte.
            </p>
            {imagesLoading && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-black/20 p-3 text-xs text-zinc-400">
                <LoaderCircle className="size-4 animate-spin text-cyan-200" />
                Buscando imagens…
              </div>
            )}
            {activeTopic && explanationMessages.length === 0 && !imagesLoading && !imagesError && (
              <p className="mt-4 rounded-xl border border-white/[0.08] bg-black/20 p-3 text-xs leading-5 text-zinc-400">
                Assim que a explicação chegar, vou buscar imagens relacionadas a ela.
              </p>
            )}
            {activeTopic &&
              explanationMessages.length > 0 &&
              isAgentBusy &&
              !imagesLoading &&
              !imagesError &&
              images.length === 0 && (
                <p className="mt-4 rounded-xl border border-white/[0.08] bg-black/20 p-3 text-xs leading-5 text-zinc-400">
                  Selecionando imagens com base no que o JARVIS está explicando…
                </p>
              )}
            {imagesError && (
              <p
                role="status"
                className="mt-4 rounded-xl border border-amber-300/15 bg-amber-300/[0.06] p-3 text-xs leading-5 text-amber-100/80"
              >
                {imagesError} Você ainda pode abrir a busca de imagens abaixo.
              </p>
            )}
            {!imagesLoading &&
              !imagesError &&
              activeTopic &&
              explanationMessages.length > 0 &&
              !isAgentBusy &&
              images.length === 0 && (
                <p className="mt-4 rounded-xl border border-white/[0.08] bg-black/20 p-3 text-xs leading-5 text-zinc-400">
                  Nenhuma imagem encontrada para este assunto.
                </p>
              )}
            {images.length > 0 && (
              <div className="mt-4 grid gap-3">
                {images.map((image) => (
                  <a
                    key={image.id}
                    href={image.pageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group overflow-hidden rounded-2xl border border-white/[0.08] bg-black/25 transition hover:border-cyan-300/25"
                  >
                    <img
                      src={image.thumbnailUrl}
                      alt={image.title}
                      loading="lazy"
                      decoding="async"
                      className="h-28 w-full bg-black/40 object-cover transition duration-500 group-hover:scale-[1.03]"
                    />
                    <span className="block p-3">
                      <span className="line-clamp-2 block text-xs font-semibold text-zinc-200">
                        {image.title}
                      </span>
                      <span className="mt-1 block truncate text-[10px] text-zinc-500">
                        {image.artist} · {image.license}
                      </span>
                      <span className="mt-2 flex items-center gap-1 text-[10px] font-medium text-cyan-200">
                        Ver fonte e licença <ExternalLink className="size-3" />
                      </span>
                    </span>
                  </a>
                ))}
              </div>
            )}

            <p className="mt-6 border-t border-white/[0.08] pt-5 text-[11px] font-bold tracking-[0.18em] text-zinc-400 uppercase">
              Continue explorando
            </p>
            {activeTopic ? (
              <div className="mt-5 space-y-2">
                {resources.map(({ label, description, href, icon: Icon }) => (
                  <a
                    key={label}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-black/20 p-3 transition hover:border-cyan-300/25 hover:bg-cyan-300/[0.06]"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-cyan-200">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-zinc-200">{label}</span>
                      <span className="block truncate text-[11px] text-zinc-500">
                        {description}
                      </span>
                    </span>
                    <ExternalLink className="size-3.5 text-zinc-600 transition group-hover:text-cyan-200" />
                  </a>
                ))}
              </div>
            ) : (
              <div className="mt-5 rounded-2xl border border-white/[0.08] bg-black/20 p-4">
                <ArrowUpRight className="mb-3 size-4 text-cyan-200" />
                <p className="text-xs leading-5 text-zinc-400">
                  Os atalhos para fotos, vídeos e pesquisa aparecem aqui junto com o assunto da
                  aula.
                </p>
              </div>
            )}
            <div className="mt-6 border-t border-white/[0.08] pt-5">
              <p className="text-[10px] font-bold tracking-[0.18em] text-zinc-500 uppercase">
                O ritmo
              </p>
              <p className="mt-2 text-xs leading-5 text-zinc-400">
                Ideia central, funcionamento, exemplo e contexto — costurados numa única explicação.
              </p>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
