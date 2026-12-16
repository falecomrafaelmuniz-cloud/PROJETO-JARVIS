'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RoomEvent } from 'livekit-client';
import {
  Brain,
  Check,
  CloudUpload,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  Mic,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useRoomContext } from '@livekit/components-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';
import {
  type CustomAgentRecord,
  GEMINI_VOICES_LIST,
  mergeSpecialistsWithCustom,
  SPECIALIST_COLOR_CLASSES,
  type SpecialistCatalogItem,
} from '@/lib/specialists-catalog';

interface CardFileItem {
  id: string;
  nome: string;
  arquivo_salvo: string;
  caminho: string;
  mime: string;
  tamanho: number;
  extracao_status: 'ok' | 'multimodal' | 'binario' | 'erro';
  texto_extraido: string;
}

interface LearningCardItem {
  id: string;
  titulo: string;
  instrucoes: string;
  ativo: boolean;
  criado_em: string;
  atualizado_em: string;
  arquivos: CardFileItem[];
}

interface SiteItem {
  id: string;
  nome: string;
  url: string;
  dominio: string;
  instrucoes: string;
  usuario: string;
  tem_senha_cofre: boolean;
  metodo_login?: 'senha' | 'google' | 'chrome';
  ativo: boolean;
  criado_em: string;
  atualizado_em: string;
}

type SiteLoginMethod = 'senha' | 'google' | 'chrome';

interface AgentBucket {
  cards: LearningCardItem[];
  sites: SiteItem[];
}

interface SpecialistsPanelProps {
  isOpen?: boolean;
  onClose?: () => void;
}

function formatBytes(size: number): string {
  if (!size || size < 1024) return `${Math.max(1, size || 0)} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageMimeOrName(mime: string, name: string): boolean {
  return mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
}

export function SpecialistsPanel({ isOpen = false, onClose }: SpecialistsPanelProps) {
  const room = useRoomContext();
  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-specialists-v1', false);
  const { style: dragStyle, isDragging, dragHandlers } = useDraggableFloating('jarvis-pos-specialists-v1');

  const [selectedAgentId, setSelectedAgentId] = useState<string>('clinica');
  const [activeVoiceAgent, setActiveVoiceAgent] = useState<string>('geral');
  const [tab, setTab] = useState<'cards' | 'sites'>('cards');
  const [buckets, setBuckets] = useState<Record<string, AgentBucket>>({});
  const [customAgents, setCustomAgents] = useState<CustomAgentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  // Estado do formulário de Novo Especialista Customizado
  const [agentFormOpen, setAgentFormOpen] = useState(false);
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const [agentFormName, setAgentFormName] = useState('');
  const [agentFormDesc, setAgentFormDesc] = useState('');
  const [agentFormInstr, setAgentFormInstr] = useState('');
  const [agentFormVoice, setAgentFormVoice] = useState('Orus');
  const [agentFormColor, setAgentFormColor] = useState('cyan');
  const [agentFormMode, setAgentFormMode] = useState<'auto' | 'rapido' | 'profundo'>('auto');

  // Estado do formulário de Card
  const [cardFormOpen, setCardFormOpen] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [cardTitle, setCardTitle] = useState('');
  const [cardInstructions, setCardInstructions] = useState('');
  const [cardPendingFiles, setCardPendingFiles] = useState<File[]>([]);
  const [cardExistingFiles, setCardExistingFiles] = useState<CardFileItem[]>([]);
  const [cardRemoveFileIds, setCardRemoveFileIds] = useState<string[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const quickCardFileInputRef = useRef<HTMLInputElement>(null);
  const [quickUploadCardId, setQuickUploadCardId] = useState<string | null>(null);

  // Estado do formulário de Site
  const [siteFormOpen, setSiteFormOpen] = useState(false);
  const [editingSiteId, setEditingSiteId] = useState<string | null>(null);
  const [siteName, setSiteName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [siteInstructions, setSiteInstructions] = useState('');
  const [siteUser, setSiteUser] = useState('');
  const [sitePassword, setSitePassword] = useState('');
  const [showSitePassword, setShowSitePassword] = useState(false);
  const [siteMethod, setSiteMethod] = useState<SiteLoginMethod>('senha');

  const specialistsList: SpecialistCatalogItem[] = mergeSpecialistsWithCustom(customAgents, false);

  const flashStatus = useCallback((text: string, isError = false) => {
    setStatusMsg({ text, isError });
    setTimeout(() => setStatusMsg(null), 4500);
  }, []);

  const notifyKbUpdated = useCallback(
    (agentId: string) => {
      window.dispatchEvent(new CustomEvent('jarvis:specialists-updated'));
      if (room?.localParticipant) {
        const payload = JSON.stringify({
          type: 'jarvis_kb_updated',
          agente_id: agentId,
        });
        room.localParticipant
          .publishData(new TextEncoder().encode(payload), {
            reliable: true,
            topic: 'jarvis.kb_updated',
          })
          .catch(() => {});
      }
    },
    [room]
  );

  const fetchKnowledge = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/specialists', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data?.ok) {
        if (data.agents) setBuckets(data.agents as Record<string, AgentBucket>);
        if (Array.isArray(data.customAgents)) {
          setCustomAgents(data.customAgents as CustomAgentRecord[]);
        }
      }
    } catch {
      flashStatus('Falha ao carregar base dos especialistas.', true);
    } finally {
      setLoading(false);
    }
  }, [flashStatus]);

  useEffect(() => {
    if (isOpen) {
      void fetchKnowledge();
    }
  }, [isOpen, fetchKnowledge]);

  // Sincroniza agente ativo na voz pelo LiveKit e pelo evento UI do chat
  useEffect(() => {
    if (!room) return;
    const handleData = (payload: Uint8Array, _p: unknown, _k: unknown, topic?: string) => {
      if (topic !== 'jarvis.active_agent') return;
      try {
        const data = JSON.parse(new TextDecoder().decode(payload)) as {
          type?: string;
          agente_id?: string;
        };
        if (data.type === 'jarvis_active_agent' || data.type === 'jarvis_set_active_agent') {
          setActiveVoiceAgent(String(data.agente_id || 'geral'));
        }
      } catch {}
    };
    room.on(RoomEvent.DataReceived, handleData);
    return () => {
      room.off(RoomEvent.DataReceived, handleData);
    };
  }, [room]);

  useEffect(() => {
    const handleUiSync = (ev: Event) => {
      const custom = ev as CustomEvent<{ agentId?: string }>;
      if (custom.detail?.agentId) {
        setActiveVoiceAgent(String(custom.detail.agentId));
      }
    };
    window.addEventListener('jarvis:active-agent-ui', handleUiSync);
    return () => window.removeEventListener('jarvis:active-agent-ui', handleUiSync);
  }, []);

  const switchVoiceAgent = useCallback(
    (targetAgentId: string) => {
      const spec = specialistsList.find((s) => s.id === targetAgentId);
      setActiveVoiceAgent(targetAgentId);
      window.dispatchEvent(
        new CustomEvent('jarvis:active-agent-ui', {
          detail: {
            agentId: targetAgentId,
            voiceName: targetAgentId === 'geral' ? '' : spec?.voiceName || '',
          },
        })
      );
      if (room?.localParticipant) {
        const payload = JSON.stringify({
          type: 'jarvis_set_active_agent',
          agente_id: targetAgentId,
        });
        room.localParticipant
          .publishData(new TextEncoder().encode(payload), {
            reliable: true,
            topic: 'jarvis.active_agent',
          })
          .catch(() => {});
      }
      flashStatus(
        targetAgentId === 'geral'
          ? 'Voz e chat retornados para o JARVIS Maestro.'
          : `Voz e chat conectados ao especialista ${spec?.label || targetAgentId} (${spec?.voiceName || ''}).`
      );
    },
    [room, flashStatus, specialistsList]
  );

  const selectedSpec =
    specialistsList.find((s) => s.id === selectedAgentId) ?? specialistsList[0];
  const currentBucket: AgentBucket = buckets[selectedSpec.id] ?? { cards: [], sites: [] };

  const openNewAgentForm = () => {
    setEditingCustomId(null);
    setAgentFormName('');
    setAgentFormDesc('');
    setAgentFormInstr('');
    setAgentFormVoice('Orus');
    setAgentFormColor('cyan');
    setAgentFormMode('auto');
    setAgentFormOpen(true);
  };

  const openEditCustomAgentForm = (spec: SpecialistCatalogItem) => {
    if (!spec.custom) return;
    setEditingCustomId(spec.id);
    setAgentFormName(spec.label);
    setAgentFormDesc(spec.description);
    setAgentFormInstr(spec.instructions || '');
    setAgentFormVoice(spec.voiceName || 'Orus');
    setAgentFormColor(spec.cor || 'cyan');
    setAgentFormMode(spec.modoPadrao || 'auto');
    setAgentFormOpen(true);
  };

  const handleSaveCustomAgent = async () => {
    if (!agentFormName.trim()) {
      flashStatus('Informe o nome do novo especialista.', true);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_custom_agent',
          agentId: editingCustomId || undefined,
          nome: agentFormName.trim(),
          descricao: agentFormDesc.trim(),
          instrucoes: agentFormInstr.trim(),
          voz: agentFormVoice,
          cor: agentFormColor,
          modo_padrao: agentFormMode,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        flashStatus(data?.error || 'Falha ao salvar especialista personalizado.', true);
        return;
      }
      const savedId = String(data.agent?.id || selectedSpec.id);
      setAgentFormOpen(false);
      await fetchKnowledge();
      setSelectedAgentId(savedId);
      notifyKbUpdated(savedId);
      flashStatus(
        editingCustomId
          ? `Especialista "${agentFormName.trim()}" atualizado!`
          : `Novo especialista "${agentFormName.trim()}" criado e pronto para voz e chat!`
      );
    } catch {
      flashStatus('Erro ao salvar especialista personalizado.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomAgent = async (agentId: string, label: string) => {
    setSaving(true);
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_custom_agent', agentId }),
      });
      if (res.ok) {
        if (selectedAgentId === agentId) setSelectedAgentId('clinica');
        if (activeVoiceAgent === agentId) switchVoiceAgent('geral');
        await fetchKnowledge();
        notifyKbUpdated('geral');
        flashStatus(`Especialista "${label}" removido.`);
      }
    } catch {
      flashStatus('Erro ao excluir especialista personalizado.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncDrive = async () => {
    setSyncingDrive(true);
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_drive' }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        flashStatus(data?.error || 'Falha ao sincronizar com o Drive.', true);
        return;
      }
      await fetchKnowledge();
      notifyKbUpdated(selectedSpec.id);
      flashStatus(
        data.sync?.synced === false
          ? 'Google Drive não conectado neste PC ainda.'
          : 'Conhecimento, especialistas, lembretes e atalhos sincronizados com seu Google Drive!'
      );
    } catch {
      flashStatus('Erro de rede ao sincronizar com o Drive.', true);
    } finally {
      setSyncingDrive(false);
    }
  };

  const resetCardForm = () => {
    setCardFormOpen(false);
    setEditingCardId(null);
    setCardTitle('');
    setCardInstructions('');
    setCardPendingFiles([]);
    setCardExistingFiles([]);
    setCardRemoveFileIds([]);
  };

  const openNewCardForm = () => {
    setEditingCardId(null);
    setCardTitle('');
    setCardInstructions('');
    setCardPendingFiles([]);
    setCardExistingFiles([]);
    setCardRemoveFileIds([]);
    setCardFormOpen(true);
    setTab('cards');
  };

  const openEditCardForm = (card: LearningCardItem) => {
    setEditingCardId(card.id);
    setCardTitle(card.titulo);
    setCardInstructions(card.instrucoes);
    setCardPendingFiles([]);
    setCardExistingFiles(card.arquivos || []);
    setCardRemoveFileIds([]);
    setCardFormOpen(true);
    setTab('cards');
  };

  const appendCardFiles = (files: File[]) => {
    if (!files.length) return;
    setCardPendingFiles((prev) => [...prev, ...files]);
  };

  const handleSaveCard = async () => {
    if (!cardTitle.trim() && !cardInstructions.trim() && cardPendingFiles.length === 0) {
      flashStatus('Preencha um título, instrução ou suba pelo menos um arquivo.', true);
      return;
    }
    setSaving(true);
    try {
      const formData = new FormData();
      formData.append('action', editingCardId ? 'update_card' : 'create_card');
      formData.append('agentId', selectedSpec.id);
      if (editingCardId) {
        formData.append('cardId', editingCardId);
        if (cardRemoveFileIds.length > 0) {
          formData.append('removeFileIds', JSON.stringify(cardRemoveFileIds));
        }
      }
      formData.append('titulo', cardTitle.trim() || 'Instrução de Aprendizado');
      formData.append('instrucoes', cardInstructions.trim());
      for (const f of cardPendingFiles) {
        formData.append('files', f, f.name);
      }

      const res = await fetch('/api/specialists', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        flashStatus(data?.error || 'Falha ao salvar card de aprendizado.', true);
        return;
      }
      resetCardForm();
      await fetchKnowledge();
      notifyKbUpdated(selectedSpec.id);
      flashStatus(
        editingCardId
          ? 'Card atualizado e indexado no RAG para o especialista!'
          : 'Novo aprendizado salvo e indexado no RAG!'
      );
    } catch {
      flashStatus('Erro de rede ao salvar card.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickAddFilesToCard = async (cardId: string, files: File[]) => {
    if (!files.length) return;
    setSaving(true);
    try {
      const formData = new FormData();
      formData.append('action', 'add_files_to_card');
      formData.append('agentId', selectedSpec.id);
      formData.append('cardId', cardId);
      for (const f of files) {
        formData.append('files', f, f.name);
      }
      const res = await fetch('/api/specialists', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        flashStatus(data?.error || 'Falha ao anexar arquivos no card.', true);
        return;
      }
      await fetchKnowledge();
      notifyKbUpdated(selectedSpec.id);
      flashStatus(`${files.length} arquivo(s) adicionado(s) e indexado(s) no card!`);
    } catch {
      flashStatus('Erro ao enviar arquivo para o card.', true);
    } finally {
      setSaving(false);
      setQuickUploadCardId(null);
    }
  };

  const handleToggleCardActive = async (card: LearningCardItem) => {
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_card',
          agentId: selectedSpec.id,
          cardId: card.id,
          ativo: !card.ativo,
        }),
      });
      if (res.ok) {
        await fetchKnowledge();
        notifyKbUpdated(selectedSpec.id);
      }
    } catch {}
  };

  const handleDeleteCard = async (cardId: string) => {
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_card',
          agentId: selectedSpec.id,
          cardId,
        }),
      });
      if (res.ok) {
        await fetchKnowledge();
        notifyKbUpdated(selectedSpec.id);
        flashStatus('Card removido.');
      }
    } catch {
      flashStatus('Falha ao excluir card.', true);
    }
  };

  const resetSiteForm = () => {
    setSiteFormOpen(false);
    setEditingSiteId(null);
    setSiteName('');
    setSiteUrl('');
    setSiteInstructions('');
    setSiteUser('');
    setSitePassword('');
    setShowSitePassword(false);
    setSiteMethod('senha');
  };

  const openNewSiteForm = () => {
    setEditingSiteId(null);
    setSiteName('');
    setSiteUrl('');
    setSiteInstructions('');
    setSiteUser('');
    setSitePassword('');
    setShowSitePassword(false);
    setSiteMethod('senha');
    setSiteFormOpen(true);
    setTab('sites');
  };

  const openEditSiteForm = (site: SiteItem) => {
    setEditingSiteId(site.id);
    setSiteName(site.nome);
    setSiteUrl(site.url);
    setSiteInstructions(site.instrucoes);
    setSiteUser(site.usuario || '');
    setSitePassword('');
    setShowSitePassword(false);
    setSiteMethod(site.metodo_login || 'senha');
    setSiteFormOpen(true);
    setTab('sites');
  };

  const handleSaveSite = async () => {
    if (!siteUrl.trim()) {
      flashStatus('Informe a URL do site para salvar.', true);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_site',
          agentId: selectedSpec.id,
          siteId: editingSiteId || undefined,
          nome: siteName.trim(),
          url: siteUrl.trim(),
          instrucoes: siteInstructions.trim(),
          usuario: siteUser.trim(),
          senha: siteMethod === 'senha' ? sitePassword : '',
          metodo: siteMethod,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        flashStatus(data?.error || 'Falha ao salvar site.', true);
        return;
      }
      resetSiteForm();
      await fetchKnowledge();
      notifyKbUpdated(selectedSpec.id);
      flashStatus(
        data.vaultMessage || 'Site cadastrado! O especialista já pode acessá-lo no Chrome do JARVIS.'
      );
    } catch {
      flashStatus('Erro de rede ao salvar site.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSite = async (site: SiteItem) => {
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_site',
          agentId: selectedSpec.id,
          siteId: site.id,
          removeFromVault: site.tem_senha_cofre,
        }),
      });
      if (res.ok) {
        await fetchKnowledge();
        notifyKbUpdated(selectedSpec.id);
        flashStatus('Site removido da lista do especialista.');
      }
    } catch {
      flashStatus('Falha ao excluir site.', true);
    }
  };

  const handleOpenSiteInJarvisChrome = async (url: string) => {
    setSaving(true);
    try {
      const res = await fetch('/api/specialists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open_site', url }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        flashStatus(data?.error || 'Erro ao abrir Chrome do JARVIS.', true);
      } else {
        flashStatus(data.mensagem || 'Site aberto no Chrome dedicado do JARVIS.');
      }
    } catch {
      flashStatus('Erro ao acionar o navegador do JARVIS.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleConsultSiteNow = async (site: SiteItem) => {
    if (!room?.localParticipant) {
      flashStatus('Conecte a sessão do Jarvis para consultar o site em tempo real.', true);
      return;
    }
    const mission = `Consulte agora o site "${site.nome}" (${site.url}) usando navegar_e_consultar_site.${
      site.instrucoes ? ` Siga exatamente estas instruções: ${site.instrucoes}` : ''
    }`;
    const payload = JSON.stringify({
      type: 'jarvis_chat_specialist',
      agente: selectedSpec.id,
      modo_modelo: 'auto',
      mensagem: mission,
      anexos: [],
    });
    try {
      await room.localParticipant.publishData(new TextEncoder().encode(payload), {
        reliable: true,
        topic: 'jarvis.chat_specialist',
      });
      flashStatus(`Missão enviada para ${selectedSpec.label} consultar ${site.nome} agora!`);
    } catch {
      flashStatus('Falha ao enviar missão para o especialista.', true);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      data-hud-panel="specialists"
      style={dragStyle}
      {...dragHandlers}
      className={cn(
        'fixed top-14 left-1/2 -translate-x-1/2 z-[150] flex flex-col select-none',
        'w-[800px] max-w-[95vw] rounded-2xl border border-cyan-500/30 bg-black/88 shadow-[0_0_32px_rgba(6,182,212,0.22)] backdrop-blur-2xl',
        minimized ? 'max-h-[54px]' : 'max-h-[82vh]',
        isDragging ? 'ring-1 ring-cyan-300/60' : ''
      )}
    >
      {/* Input oculto para upload rápido de arquivos direto em um card existente */}
      <input
        ref={quickCardFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          const targetId = quickUploadCardId;
          e.target.value = '';
          if (targetId && picked.length > 0) {
            void handleQuickAddFilesToCard(targetId, picked);
          }
        }}
      />

      {/* Cabeçalho */}
      <div className="flex items-center justify-between gap-2 border-b border-cyan-500/20 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-500/15 text-cyan-300">
            <Users className="size-4" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-bold tracking-wider uppercase text-cyan-100">
              Especialistas · Cérebro & Sites
            </h3>
            <p className="truncate text-[10px] text-cyan-300/70">
              Ensine por cards + arquivos e conecte sites com login criptografado
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" data-no-drag="true">
          {activeVoiceAgent !== 'geral' ? (
            <button
              type="button"
              onClick={() => switchVoiceAgent('geral')}
              title="Voltar voz e chat para o JARVIS Maestro"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/25 transition cursor-pointer"
            >
              <Mic className="size-3 animate-pulse" />
              <span>
                No ar: {specialistsList.find((s) => s.id === activeVoiceAgent)?.shortLabel || activeVoiceAgent}
              </span>
              <span className="ml-0.5 text-white/60">· Voltar p/ Jarvis</span>
            </button>
          ) : (
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-white/65">
              <Sparkles className="size-2.5 text-cyan-300" />
              JARVIS Maestro ativo
            </span>
          )}

          <button
            type="button"
            disabled={syncingDrive}
            onClick={() => void handleSyncDrive()}
            title="Sincronizar especialistas, cards, sites, lembretes e atalhos com o seu Google Drive privado"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-cyan-300/20 bg-cyan-400/10 px-2 text-[10px] font-medium text-cyan-200/90 hover:border-cyan-300/45 hover:bg-cyan-400/20 disabled:opacity-50 transition cursor-pointer"
          >
            <CloudUpload className={cn('size-3', syncingDrive && 'animate-pulse')} />
            <span className="hidden sm:inline">Sync Drive</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchKnowledge()}
            title="Recarregar conhecimento"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-cyan-300/20 bg-cyan-400/10 text-cyan-200/80 hover:border-cyan-300/45 hover:bg-cyan-400/20 transition cursor-pointer"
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

      {/* Corpo em 2 colunas */}
      {!minimized && (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row overflow-hidden" data-no-drag="true">
          {/* Coluna Esquerda: Lista dos Especialistas (Nativos + Customizados) */}
          <div className="w-full md:w-[235px] shrink-0 border-b md:border-b-0 md:border-r border-cyan-500/15 bg-black/35 p-2.5 overflow-y-auto max-h-[210px] md:max-h-none space-y-1.5">
            <button
              type="button"
              onClick={openNewAgentForm}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-cyan-400/45 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/20 transition cursor-pointer mb-1.5"
            >
              <Plus className="size-3.5" />
              Novo Especialista
            </button>

            {specialistsList.map((spec) => {
              const bucket = buckets[spec.id];
              const cardsCount = bucket?.cards?.length || 0;
              const sitesCount = bucket?.sites?.length || 0;
              const isSelected = spec.id === selectedSpec.id && !agentFormOpen;
              const isVoiceActive = activeVoiceAgent === spec.id;

              return (
                <div
                  key={spec.id}
                  onClick={() => {
                    setAgentFormOpen(false);
                    setSelectedAgentId(spec.id);
                    resetCardForm();
                    resetSiteForm();
                  }}
                  className={cn(
                    'group flex flex-col gap-1 rounded-xl border p-2 transition cursor-pointer',
                    isSelected
                      ? 'border-cyan-400/55 bg-cyan-500/15 shadow-[0_0_12px_rgba(6,182,212,0.18)]'
                      : 'border-white/10 bg-white/[0.02] hover:border-cyan-400/30 hover:bg-white/[0.05]'
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className={cn('size-2 shrink-0 rounded-full', spec.dotClass)} />
                      <span className="truncate text-xs font-semibold text-white">{spec.label}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        switchVoiceAgent(isVoiceActive ? 'geral' : spec.id);
                      }}
                      title={
                        isVoiceActive
                          ? 'Clique para voltar ao JARVIS Maestro'
                          : `Falar ao vivo com ${spec.label} (voz ${spec.voiceName})`
                      }
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold transition cursor-pointer',
                        isVoiceActive
                          ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-200'
                          : 'border-white/15 bg-black/50 text-white/70 hover:border-cyan-400/50 hover:text-cyan-200'
                      )}
                    >
                      <Mic className="size-2.5" />
                      {isVoiceActive ? 'NO AR' : spec.voiceName}
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-white/55">
                    <span>
                      🧠 {cardsCount} {cardsCount === 1 ? 'card' : 'cards'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {spec.custom && (
                        <span className="rounded bg-white/10 px-1 text-[8px] uppercase text-cyan-200">
                          Custom
                        </span>
                      )}
                      <span>
                        🌐 {sitesCount} {sitesCount === 1 ? 'site' : 'sites'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Coluna Direita: Estação do Especialista Selecionado */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3.5">
            {agentFormOpen ? (
              <div className="flex-1 overflow-y-auto pr-1 space-y-3">
                <div className="rounded-xl border border-cyan-400/35 bg-zinc-950/90 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-cyan-200">
                      {editingCustomId ? 'Editar Especialista Personalizado' : 'Criar Novo Especialista'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAgentFormOpen(false)}
                      className="text-white/50 hover:text-white cursor-pointer"
                    >
                      <X className="size-4" />
                    </button>
                  </div>

                  <input
                    type="text"
                    value={agentFormName}
                    onChange={(e) => setAgentFormName(e.target.value)}
                    placeholder="Nome (ex: Contador Fiscal, Professor de Inglês, Personal Trainer)"
                    className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
                  />

                  <input
                    type="text"
                    value={agentFormDesc}
                    onChange={(e) => setAgentFormDesc(e.target.value)}
                    placeholder="Resumo da especialidade (ex: Imposto de Renda, contabilidade médica e Carnê-Leão)"
                    className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
                  />

                  <textarea
                    rows={4}
                    value={agentFormInstr}
                    onChange={(e) => setAgentFormInstr(e.target.value)}
                    placeholder="Personalidade, regras de atuação e foco técnico deste especialista..."
                    className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-2 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none resize-y"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="mb-1 block text-[10px] text-white/60">Voz Gemini</label>
                      <select
                        value={agentFormVoice}
                        onChange={(e) => setAgentFormVoice(e.target.value)}
                        className="w-full rounded-lg border border-white/15 bg-black/70 px-2 py-1.5 text-xs text-white focus:border-cyan-400/60 focus:outline-none [&_option]:bg-zinc-950"
                      >
                        {GEMINI_VOICES_LIST.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] text-white/60">Cor</label>
                      <select
                        value={agentFormColor}
                        onChange={(e) => setAgentFormColor(e.target.value)}
                        className="w-full rounded-lg border border-white/15 bg-black/70 px-2 py-1.5 text-xs text-white focus:border-cyan-400/60 focus:outline-none [&_option]:bg-zinc-950"
                      >
                        {Object.entries(SPECIALIST_COLOR_CLASSES).map(([k, info]) => (
                          <option key={k} value={k}>
                            {info.colorName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] text-white/60">Modo padrão</label>
                      <select
                        value={agentFormMode}
                        onChange={(e) =>
                          setAgentFormMode(e.target.value as 'auto' | 'rapido' | 'profundo')
                        }
                        className="w-full rounded-lg border border-white/15 bg-black/70 px-2 py-1.5 text-xs text-white focus:border-cyan-400/60 focus:outline-none [&_option]:bg-zinc-950"
                      >
                        <option value="auto">Auto</option>
                        <option value="rapido">Rápido (Flash)</option>
                        <option value="profundo">Profundo (Pro)</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setAgentFormOpen(false)}
                      className="rounded-lg border border-white/15 px-3 py-1.5 text-[11px] text-white/70 hover:text-white cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveCustomAgent()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/25 px-3 py-1.5 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/35 disabled:opacity-50 cursor-pointer"
                    >
                      {saving ? (
                        <>
                          <Loader2 className="size-3.5 animate-spin" />
                          Salvando...
                        </>
                      ) : (
                        <>
                          <Check className="size-3.5" />
                          Salvar Especialista
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
            {/* Cabeçalho do especialista selecionado */}
            <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 mb-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn('size-2.5 rounded-full', selectedSpec.dotClass)} />
                  <h4 className="text-sm font-bold text-white">{selectedSpec.label}</h4>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-[10px] font-medium',
                      selectedSpec.badgeClass
                    )}
                  >
                    Voz: {selectedSpec.voiceName}
                  </span>
                  {selectedSpec.custom && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditCustomAgentForm(selectedSpec)}
                        title="Editar especialista personalizado"
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-white/15 bg-white/5 text-white/70 hover:text-white cursor-pointer"
                      >
                        <Edit3 className="size-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCustomAgent(selectedSpec.id, selectedSpec.label)}
                        title="Excluir especialista personalizado"
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="size-2.5" />
                      </button>
                    </div>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-white/65">{selectedSpec.description}</p>
              </div>

              <button
                type="button"
                onClick={() =>
                  switchVoiceAgent(activeVoiceAgent === selectedSpec.id ? 'geral' : selectedSpec.id)
                }
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer',
                  activeVoiceAgent === selectedSpec.id
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                    : 'border-cyan-400/45 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/30'
                )}
              >
                <Mic className="size-3.5" />
                {activeVoiceAgent === selectedSpec.id
                  ? 'Voltar p/ Jarvis'
                  : 'Falar com este Especialista'}
              </button>
            </div>

            {statusMsg && (
              <div
                className={cn(
                  'mb-2.5 flex items-center justify-between rounded-lg border px-3 py-1.5 text-[11px]',
                  statusMsg.isError
                    ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                    : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                )}
              >
                <span>{statusMsg.text}</span>
                <button
                  type="button"
                  onClick={() => setStatusMsg(null)}
                  className="ml-2 opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="size-3" />
                </button>
              </div>
            )}

            {/* Abas: Aprender (Cards) vs Sites & Logins */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
                <button
                  type="button"
                  onClick={() => setTab('cards')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition cursor-pointer',
                    tab === 'cards'
                      ? 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/40'
                      : 'text-white/65 hover:text-white'
                  )}
                >
                  <Brain className="size-3.5" />
                  Aprender (Cards · {currentBucket.cards.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('sites')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition cursor-pointer',
                    tab === 'sites'
                      ? 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/40'
                      : 'text-white/65 hover:text-white'
                  )}
                >
                  <Globe className="size-3.5" />
                  Sites & Logins ({currentBucket.sites.length})
                </button>
              </div>

              {tab === 'cards' ? (
                <button
                  type="button"
                  onClick={openNewCardForm}
                  className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/45 bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30 transition cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  Novo Card
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openNewSiteForm}
                  className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/45 bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30 transition cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  Adicionar Site
                </button>
              )}
            </div>

            {/* Conteúdo rolável da aba */}
            <div className="min-h-0 flex-1 overflow-y-auto pr-1 space-y-3">
              {tab === 'cards' && (
                <>
                  {cardFormOpen && (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingFiles(true);
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        setIsDraggingFiles(false);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingFiles(false);
                        const dropped = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
                        appendCardFiles(dropped);
                      }}
                      className={cn(
                        'rounded-xl border p-3 space-y-2.5 bg-zinc-950/90 transition',
                        isDraggingFiles ? 'border-cyan-400 bg-cyan-950/30' : 'border-cyan-400/35'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-cyan-200">
                          {editingCardId
                            ? `Editando card em ${selectedSpec.label}`
                            : `Novo card de aprendizado para ${selectedSpec.label}`}
                        </span>
                        <button
                          type="button"
                          onClick={resetCardForm}
                          className="text-white/50 hover:text-white cursor-pointer"
                        >
                          <X className="size-4" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={cardTitle}
                        onChange={(e) => setCardTitle(e.target.value)}
                        placeholder="Título do card (ex: Protocolo de Implante / Minha Estratégia WDO)"
                        className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
                      />

                      <textarea
                        rows={4}
                        value={cardInstructions}
                        onChange={(e) => setCardInstructions(e.target.value)}
                        onPaste={(e) => {
                          const items = e.clipboardData?.items;
                          if (!items) return;
                          const pastedImages: File[] = [];
                          for (const item of items) {
                            if (item.kind === 'file' && item.type.startsWith('image/')) {
                              const file = item.getAsFile();
                              if (file) {
                                const ext = file.type.split('/')[1] || 'png';
                                pastedImages.push(
                                  new File([file], `print-${Date.now()}.${ext}`, { type: file.type })
                                );
                              }
                            }
                          }
                          if (pastedImages.length > 0) {
                            e.preventDefault();
                            appendCardFiles(pastedImages);
                          }
                        }}
                        placeholder="Escreva regras, prompts, fluxos ou ensinamentos para este especialista (você também pode colar prints com Ctrl+V ou arrastar arquivos aqui)..."
                        className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-2 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none resize-y"
                      />

                      {/* Arquivos existentes no card (ao editar) */}
                      {cardExistingFiles.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[10px] font-medium text-white/60">Arquivos já salvos no card:</p>
                          <div className="flex flex-wrap gap-1.5">
                            {cardExistingFiles.map((arq) => {
                              const markedForRemoval = cardRemoveFileIds.includes(arq.id);
                              return (
                                <div
                                  key={arq.id}
                                  className={cn(
                                    'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px]',
                                    markedForRemoval
                                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 line-through opacity-60'
                                      : 'border-white/15 bg-white/5 text-white/85'
                                  )}
                                >
                                  <FileText className="size-3 text-cyan-300" />
                                  <span className="max-w-[160px] truncate">{arq.nome}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCardRemoveFileIds((prev) =>
                                        prev.includes(arq.id)
                                          ? prev.filter((id) => id !== arq.id)
                                          : [...prev, arq.id]
                                      )
                                    }
                                    title={markedForRemoval ? 'Desfazer remoção' : 'Remover arquivo'}
                                    className="text-white/60 hover:text-rose-300 cursor-pointer"
                                  >
                                    <X className="size-3" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Arquivos novos pendentes de envio */}
                      {cardPendingFiles.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[10px] font-medium text-cyan-300/80">
                            Novos arquivos para enviar e indexar ({cardPendingFiles.length}):
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {cardPendingFiles.map((f, idx) => (
                              <div
                                key={`${f.name}-${idx}`}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-2 py-1 text-[10px] text-cyan-100"
                              >
                                {isImageMimeOrName(f.type, f.name) ? (
                                  <ImageIcon className="size-3 text-cyan-300" />
                                ) : (
                                  <FileText className="size-3 text-cyan-300" />
                                )}
                                <span className="max-w-[160px] truncate">{f.name}</span>
                                <span className="text-white/50">({formatBytes(f.size)})</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCardPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-white/60 hover:text-rose-300 cursor-pointer"
                                >
                                  <X className="size-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div>
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              const picked = e.target.files ? Array.from(e.target.files) : [];
                              appendCardFiles(picked);
                              e.target.value = '';
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-white/85 hover:border-cyan-400/50 hover:bg-cyan-500/15 transition cursor-pointer"
                          >
                            <Upload className="size-3.5 text-cyan-300" />
                            + Subir Arquivos (PDF, Word, Excel, Print, Áudio, Código...)
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={resetCardForm}
                            className="rounded-lg border border-white/15 px-3 py-1.5 text-[11px] text-white/70 hover:text-white cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleSaveCard()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/25 px-3 py-1.5 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/35 disabled:opacity-50 cursor-pointer"
                          >
                            {saving ? (
                              <>
                                <Loader2 className="size-3.5 animate-spin" />
                                Indexando arquivos...
                              </>
                            ) : (
                              <>
                                <Check className="size-3.5" />
                                Salvar Card
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {currentBucket.cards.length === 0 && !cardFormOpen ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-8 text-center">
                      <Brain className="size-8 text-cyan-400/50 mb-2" />
                      <p className="text-xs font-medium text-white/80">
                        Nenhum card de aprendizado ainda para {selectedSpec.label}.
                      </p>
                      <p className="mt-1 max-w-md text-[11px] text-white/50">
                        Clique em <strong>+ Novo Card</strong> para escrever instruções personalizadas e subir qualquer arquivo (PDFs, planilhas, documentos, prints, áudios) para torná-lo especialista na sua rotina.
                      </p>
                    </div>
                  ) : (
                    currentBucket.cards.map((card) => (
                      <div
                        key={card.id}
                        className={cn(
                          'rounded-xl border p-3 transition space-y-2',
                          card.ativo
                            ? 'border-white/15 bg-white/[0.03]'
                            : 'border-white/10 bg-black/40 opacity-60'
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <h5 className="truncate text-xs font-bold text-white">{card.titulo}</h5>
                              <button
                                type="button"
                                onClick={() => void handleToggleCardActive(card)}
                                title={card.ativo ? 'Ativo no cérebro (clique para pausar)' : 'Pausado (clique para reativar)'}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold cursor-pointer',
                                  card.ativo
                                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                                    : 'border-zinc-500/40 bg-zinc-700/30 text-zinc-300'
                                )}
                              >
                                {card.ativo ? <Play className="size-2.5" /> : <Pause className="size-2.5" />}
                                {card.ativo ? 'Ativo' : 'Pausado'}
                              </button>
                            </div>
                            {card.instrucoes && (
                              <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-white/75 line-clamp-4">
                                {card.instrucoes}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setQuickUploadCardId(card.id);
                                quickCardFileInputRef.current?.click();
                              }}
                              title="Subir + arquivos neste card"
                              className="inline-flex items-center gap-1 rounded-md border border-cyan-400/30 bg-cyan-500/10 px-1.5 py-1 text-[10px] font-medium text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                            >
                              <Plus className="size-3" />
                              Arquivo
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditCardForm(card)}
                              title="Editar card"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-white/75 hover:text-white cursor-pointer"
                            >
                              <Edit3 className="size-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteCard(card.id)}
                              title="Excluir card"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </div>
                        </div>

                        {card.arquivos?.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {card.arquivos.map((arq) => {
                              const statusBadge =
                                arq.extracao_status === 'multimodal'
                                  ? 'Visão IA'
                                  : arq.extracao_status === 'ok'
                                    ? 'Lido pela IA'
                                    : arq.extracao_status === 'erro'
                                      ? 'Erro leitura'
                                      : 'Salvo';
                              const fileUrl = `/api/specialists/file?agent=${encodeURIComponent(selectedSpec.id)}&file=${encodeURIComponent(arq.arquivo_salvo)}`;
                              return (
                                <a
                                  key={arq.id}
                                  href={fileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={
                                    arq.texto_extraido
                                      ? `Clique para abrir · Trecho lido: ${arq.texto_extraido.slice(0, 180)}`
                                      : 'Clique para abrir arquivo'
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-2 py-1 text-[10px] text-white/85 hover:border-cyan-400/50 hover:text-cyan-100 transition"
                                >
                                  {isImageMimeOrName(arq.mime, arq.nome) ? (
                                    <ImageIcon className="size-3 text-cyan-300" />
                                  ) : (
                                    <FileText className="size-3 text-cyan-300" />
                                  )}
                                  <span className="max-w-[150px] truncate">{arq.nome}</span>
                                  <span className="rounded bg-cyan-500/20 px-1 py-0.5 text-[9px] text-cyan-200">
                                    {statusBadge}
                                  </span>
                                  <ExternalLink className="size-2.5 opacity-60" />
                                </a>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </>
              )}

              {tab === 'sites' && (
                <>
                  {siteFormOpen && (
                    <div className="rounded-xl border border-cyan-400/35 bg-zinc-950/90 p-3 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-cyan-200">
                          {editingSiteId
                            ? `Editar site de ${selectedSpec.label}`
                            : `Adicionar site para ${selectedSpec.label} consultar`}
                        </span>
                        <button
                          type="button"
                          onClick={resetSiteForm}
                          className="text-white/50 hover:text-white cursor-pointer"
                        >
                          <X className="size-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={siteName}
                          onChange={(e) => setSiteName(e.target.value)}
                          placeholder="Nome do site (ex: Portal OdontoPro / TradingView)"
                          className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
                        />
                        <input
                          type="url"
                          value={siteUrl}
                          onChange={(e) => setSiteUrl(e.target.value)}
                          placeholder="URL (ex: https://app.odontopro.com.br)"
                          className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
                        />
                      </div>

                      <textarea
                        rows={2}
                        value={siteInstructions}
                        onChange={(e) => setSiteInstructions(e.target.value)}
                        placeholder="O que o especialista deve consultar ou fazer neste site (ex: Verificar boletos em aberto, consultar calendário econômico)..."
                        className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none resize-y"
                      />

                      <label className="block space-y-1">
                        <span className="text-[10px] text-white/60">Como você entra neste site?</span>
                        <select
                          value={siteMethod}
                          onChange={(e) => setSiteMethod(e.target.value as SiteLoginMethod)}
                          className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400/60 focus:outline-none"
                        >
                          <option value="senha">Usuário/CPF e senha (guardo a senha no Cofre do Windows)</option>
                          <option value="google">Botão &quot;Continuar com Google&quot; (não guarda senha)</option>
                          <option value="chrome">Senha já salva no Chrome / Google (não guarda senha)</option>
                        </select>
                      </label>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {siteMethod !== 'chrome' && (
                          <input
                            type="text"
                            value={siteUser}
                            onChange={(e) => setSiteUser(e.target.value)}
                            placeholder={
                              siteMethod === 'google'
                                ? 'E-mail da conta Google (opcional · vazio usa a 1ª conta do Chrome)'
                                : 'Login / E-mail / Usuário (opcional)'
                            }
                            autoComplete="off"
                            className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
                          />
                        )}
                        {siteMethod === 'senha' && (
                        <div className="relative">
                          <input
                            type={showSitePassword ? 'text' : 'password'}
                            value={sitePassword}
                            onChange={(e) => setSitePassword(e.target.value)}
                            placeholder={
                              editingSiteId
                                ? 'Nova senha (deixe vazio para manter atual)'
                                : 'Senha (opcional · vai pro Cofre do Windows)'
                            }
                            autoComplete="new-password"
                            className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 pr-8 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSitePassword((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-white/50 hover:text-white cursor-pointer"
                          >
                            {showSitePassword ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                          </button>
                        </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300/85">
                          <Lock className="size-3" />
                          Senha criptografada no Cofre do Windows (nunca vai pro Git nem pro modelo de IA)
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={resetSiteForm}
                            className="rounded-lg border border-white/15 px-3 py-1.5 text-[11px] text-white/70 hover:text-white cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleSaveSite()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/25 px-3 py-1.5 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/35 disabled:opacity-50 cursor-pointer"
                          >
                            {saving ? (
                              <>
                                <Loader2 className="size-3.5 animate-spin" />
                                Salvando...
                              </>
                            ) : (
                              <>
                                <Check className="size-3.5" />
                                Salvar Site
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {currentBucket.sites.length === 0 && !siteFormOpen ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-8 text-center">
                      <Globe className="size-8 text-cyan-400/50 mb-2" />
                      <p className="text-xs font-medium text-white/80">
                        Nenhum site cadastrado ainda para {selectedSpec.label}.
                      </p>
                      <p className="mt-1 max-w-md text-[11px] text-white/50">
                        Adicione portais, dashboards ou sistemas com usuário e senha salvos com segurança no Cofre do Windows para este especialista consultar direto no Chrome dedicado do JARVIS.
                      </p>
                    </div>
                  ) : (
                    currentBucket.sites.map((site) => (
                      <div
                        key={site.id}
                        className="rounded-xl border border-white/15 bg-white/[0.03] p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h5 className="text-xs font-bold text-white">{site.nome}</h5>
                              {site.tem_senha_cofre ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-semibold text-emerald-200">
                                  <Lock className="size-2.5" />
                                  Auto-login no Cofre
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[9px] font-medium text-cyan-200">
                                  <Globe className="size-2.5" />
                                  Chrome Persistente
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-cyan-300/80">{site.url}</p>
                            {site.usuario && (
                              <p className="mt-0.5 text-[10px] text-white/55">
                                Login: <span className="text-white/80">{site.usuario}</span>
                              </p>
                            )}
                            {site.instrucoes && (
                              <p className="mt-1 text-[11px] text-white/75">{site.instrucoes}</p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditSiteForm(site)}
                              title="Editar site"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-white/75 hover:text-white cursor-pointer"
                            >
                              <Edit3 className="size-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteSite(site)}
                              title="Excluir site"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleOpenSiteInJarvisChrome(site.url)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-400/35 bg-orange-500/15 px-2.5 py-1 text-[10px] font-medium text-orange-200 hover:bg-orange-500/25 transition cursor-pointer"
                          >
                            <ExternalLink className="size-3" />
                            Abrir no Chrome do Jarvis
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleConsultSiteNow(site)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-2.5 py-1 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/30 transition cursor-pointer"
                          >
                            <Search className="size-3" />
                            Consultar agora
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
