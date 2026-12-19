'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

type LoginMethod = 'senha' | 'google' | 'chrome';

interface CofreItem {
  dominio: string;
  usuario: string;
  apelido: string;
  url?: string;
  metodo?: LoginMethod;
  atualizado_em?: string;
}

interface CofrePanelProps {
  isOpen?: boolean;
  onClose?: () => void;
}

const METHOD_INFO: Record<LoginMethod, { label: string; hint: string; badge: string }> = {
  senha: {
    label: 'Usuário/CPF e senha',
    hint: 'A senha fica criptografada no Cofre do Windows e nunca passa pela IA.',
    badge: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200',
  },
  google: {
    label: 'Botão "Continuar com Google"',
    hint: 'Não guarda senha: o JARVIS clica no botão do Google e escolhe a conta do Chrome.',
    badge: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
  },
  chrome: {
    label: 'Senha salva no Chrome / Google',
    hint: 'Não guarda senha: o Chrome preenche com o Gerenciador de Senhas do Google.',
    badge: 'border-violet-400/40 bg-violet-500/15 text-violet-200',
  },
};

export function CofrePanel({ isOpen = false, onClose }: CofrePanelProps) {
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-cofre-v1', false);
  const {
    style: dragStyle,
    isDragging,
    dragHandlers,
  } = useDraggableFloating('jarvis-pos-cofre-v1');

  const [items, setItems] = useState<CofreItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [url, setUrl] = useState('');
  const [metodo, setMetodo] = useState<LoginMethod>('senha');
  const [usuario, setUsuario] = useState('');
  const [senha, setSenha] = useState('');
  const [showSenha, setShowSenha] = useState(false);

  const flash = useCallback((text: string, error = false) => {
    setStatus({ text, error });
    window.setTimeout(() => setStatus(null), 6000);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/cofre', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        flash(data?.error || 'Falha ao carregar o Cofre.', true);
        return;
      }
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      flash('Erro de rede ao carregar o Cofre.', true);
    } finally {
      setLoading(false);
    }
  }, [flash]);

  useEffect(() => {
    if (isOpen) void load();
  }, [isOpen, load]);

  const openEdit = (item: CofreItem) => {
    const m: LoginMethod = item.metodo || 'senha';
    setEditando(item.dominio);
    setNome(item.apelido || '');
    setUrl(item.url || item.dominio);
    setMetodo(m);
    setUsuario(m === 'senha' ? item.usuario || '' : '');
    setSenha('');
    setShowSenha(false);
    setFormOpen(true);
  };

  const resetForm = () => {
    setFormOpen(false);
    setEditando(null);
    setNome('');
    setUrl('');
    setMetodo('senha');
    setUsuario('');
    setSenha('');
    setShowSenha(false);
  };

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/cofre', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { ok: res.ok && Boolean(data?.ok), data };
  };

  const handleSave = async () => {
    if (!url.trim()) {
      flash('Informe o endereço do site.', true);
      return;
    }
    if (metodo === 'senha' && (!usuario.trim() || (!senha && !editando))) {
      flash('Para entrar com senha, informe o usuário/CPF e a senha.', true);
      return;
    }
    setSaving(true);
    try {
      const { ok, data } = await post({
        action: 'save',
        nome: nome.trim(),
        url: url.trim(),
        metodo,
        usuario: usuario.trim(),
        senha: metodo === 'senha' ? senha : '',
        editando: editando || undefined,
      });
      if (!ok) {
        flash(data?.error || 'Falha ao salvar.', true);
        return;
      }
      resetForm();
      await load();
      flash(data.mensagem || 'Site cadastrado no Cofre!');
    } catch {
      flash('Erro de rede ao salvar.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: CofreItem) => {
    if (
      !window.confirm(
        `Remover "${item.apelido || item.dominio}" do Cofre? A senha guardada também será apagada.`
      )
    ) {
      return;
    }
    try {
      const { ok, data } = await post({ action: 'delete', url: item.dominio });
      if (!ok) {
        flash(data?.error || 'Falha ao remover.', true);
        return;
      }
      await load();
      flash(data.mensagem || 'Removido do Cofre.');
    } catch {
      flash('Erro de rede ao remover.', true);
    }
  };

  const handleOpen = async (item: CofreItem) => {
    flash(`Abrindo ${item.apelido || item.dominio} e entrando sozinho...`);
    try {
      const { ok, data } = await post({ action: 'open', url: item.url || item.dominio });
      if (!ok) flash(data?.error || 'Não foi possível abrir o site.', true);
    } catch {
      flash('Erro de rede ao abrir o site.', true);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      data-hud-panel="cofre"
      style={dragStyle}
      {...dragHandlers}
      className={cn(
        'fixed top-14 left-1/2 z-[150] flex -translate-x-1/2 flex-col select-none',
        'w-[560px] max-w-[95vw] rounded-2xl border border-emerald-500/30 bg-black/88 shadow-[0_0_32px_rgba(16,185,129,0.2)] backdrop-blur-2xl',
        minimized ? 'max-h-[54px]' : 'max-h-[82vh]',
        isDragging ? 'ring-1 ring-emerald-300/60' : ''
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-emerald-500/20 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-emerald-400/35 bg-emerald-500/15 text-emerald-300">
            <KeyRound className="size-4" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-bold tracking-wider text-emerald-100 uppercase">
              Cofre de Logins
            </h3>
            <p className="truncate text-[10px] text-emerald-300/70">
              Sites em que o JARVIS entra sozinho. Senhas nunca passam pela IA
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" data-no-drag="true">
          <button
            type="button"
            onClick={() => void load()}
            title="Recarregar"
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-emerald-300/20 bg-emerald-400/10 text-emerald-200/80 transition hover:bg-emerald-400/20"
          >
            <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
          </button>
          <PanelHeaderControls
            minimized={minimized}
            onToggleMinimize={toggleMinimized}
            onClose={onClose}
          />
        </div>
      </div>

      {!minimized && (
        <div
          className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3"
          data-no-drag="true"
        >
          {status && (
            <div
              className={cn(
                'rounded-lg border px-3 py-1.5 text-[11px]',
                status.error
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200'
              )}
            >
              {status.text}
            </div>
          )}

          {!formOpen && (
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-emerald-400/45 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/20"
            >
              <Plus className="size-3.5" />
              Cadastrar site
            </button>
          )}

          {formOpen && (
            <div className="space-y-2.5 rounded-xl border border-emerald-400/35 bg-zinc-950/90 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-200">
                  {editando ? 'Editar site' : 'Cadastrar site'}
                </span>
                <button
                  type="button"
                  onClick={resetForm}
                  className="cursor-pointer text-white/50 hover:text-white"
                >
                  <X className="size-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Nome (ex: Clear, Make)"
                  className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-emerald-400/60 focus:outline-none"
                />
                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="Endereço (ex: portal.clear.com.br)"
                  className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-emerald-400/60 focus:outline-none"
                />
              </div>

              <label className="block space-y-1">
                <span className="text-[10px] text-white/60">Como você entra neste site?</span>
                <select
                  value={metodo}
                  onChange={(e) => setMetodo(e.target.value as LoginMethod)}
                  className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white focus:border-emerald-400/60 focus:outline-none"
                >
                  {(Object.keys(METHOD_INFO) as LoginMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {METHOD_INFO[m].label}
                    </option>
                  ))}
                </select>
                <span className="block text-[10px] text-emerald-300/80">
                  {METHOD_INFO[metodo].hint}
                </span>
              </label>

              {metodo !== 'chrome' && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={usuario}
                    onChange={(e) => setUsuario(e.target.value)}
                    placeholder={
                      metodo === 'google'
                        ? 'E-mail da conta Google (opcional)'
                        : 'Usuário / CPF / E-mail'
                    }
                    autoComplete="off"
                    className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-emerald-400/60 focus:outline-none"
                  />
                  {metodo === 'senha' && (
                    <div className="relative">
                      <input
                        type={showSenha ? 'text' : 'password'}
                        value={senha}
                        onChange={(e) => setSenha(e.target.value)}
                        placeholder={editando ? 'Nova senha (vazio mantém a atual)' : 'Senha'}
                        autoComplete="new-password"
                        className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 pr-8 text-xs text-white placeholder:text-white/40 focus:border-emerald-400/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSenha((v) => !v)}
                        className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-white/50 hover:text-white"
                      >
                        {showSenha ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300/85">
                  <ShieldCheck className="size-3" />
                  Nunca vai pro Git nem pro modelo de IA
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="cursor-pointer rounded-lg border border-white/15 px-3 py-1.5 text-[11px] text-white/70 hover:text-white"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/25 px-3 py-1.5 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/35 disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Check className="size-3.5" />
                    )}
                    {saving ? 'Salvando...' : 'Salvar'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {items.length === 0 && !formOpen ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-8 text-center">
              <Globe className="mb-2 size-8 text-emerald-400/50" />
              <p className="text-xs font-medium text-white/80">Nenhum site cadastrado neste PC.</p>
              <p className="mt-1 max-w-sm text-[11px] text-white/50">
                Cadastre os sites em que você faz login. Cada um ganha um número: peça &quot;abre o
                número 2&quot; ou &quot;abre o [site]&quot; que o JARVIS entra sozinho.
              </p>
            </div>
          ) : (
            items.map((item, index) => {
              const m: LoginMethod = item.metodo || 'senha';
              return (
                <div
                  key={item.dominio}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 bg-white/[0.03] p-3"
                >
                  <span
                    title={`Diga: "abre o número ${index + 1}"`}
                    className="flex size-7 shrink-0 items-center justify-center rounded-full border border-emerald-400/50 bg-emerald-500/20 text-xs font-bold text-emerald-100"
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h5 className="truncate text-xs font-bold text-white">
                      {item.apelido || item.dominio}
                    </h5>
                    {/* Selo do método sempre na linha de baixo do nome, igual em todos os cartões */}
                    <span
                      className={cn(
                        'mt-0.5 flex w-fit items-center gap-1 rounded-full border px-1.5 text-[8px] leading-[14px] font-medium whitespace-nowrap',
                        METHOD_INFO[m].badge
                      )}
                    >
                      <Lock className="size-2" />
                      {METHOD_INFO[m].label}
                    </span>
                    <p className="mt-0.5 truncate text-[11px] text-emerald-300/80">
                      {item.dominio}
                    </p>
                    {m === 'senha' && item.usuario && (
                      <p className="mt-0.5 text-[10px] text-white/55">
                        Login: <span className="text-white/80">{item.usuario}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleOpen(item)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-semibold text-emerald-100 transition hover:bg-emerald-500/30"
                    >
                      <ExternalLink className="size-3" />
                      Abrir e entrar
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      title="Editar site"
                      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-white/15 bg-white/5 text-white/75 hover:text-white"
                    >
                      <Edit3 className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      title="Remover do Cofre"
                      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
