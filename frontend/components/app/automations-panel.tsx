'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RoomEvent } from 'livekit-client';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  FolderOpen,
  FolderPlus,
  KeyRound,
  Mail,
  MessageCircle,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { useRoomContext } from '@livekit/components-react';
import { PanelHeaderControls, usePanelMinimized } from '@/components/app/panel-header-controls';
import { useDraggableFloating } from '@/hooks/use-draggable-floating';
import { cn } from '@/lib/shadcn/utils';

const AUTOMATIONS_TOPIC = 'jarvis.automations';

export interface AutomationItem {
  id: string;
  nome: string;
  remetente_ou_busca: string;
  pasta_drive: string;
  tipo_arquivo: string;
  organizar_por_ano_mes: boolean;
  marcar_como_lido: boolean;
  frequencia: 'diario' | 'hora_em_hora' | 'unica' | 'semanal' | 'mensal';
  horario: string;
  ativo: boolean;
  senha_anexo?: string;
  filtro_conteudo_pdf?: string;
  grupo?: string;
  concluido_mes?: string;
  ultima_execucao_data: string;
  ultima_execucao_ts: number;
  ultimo_resultado: string;
  // Mensagem agendada de WhatsApp (tipo === 'whatsapp_msg')
  tipo?: string;
  destinatarios?: string;
  mensagem?: string;
  anexos?: WhatsappAnexo[];
  data_unica?: string;
  dias_semana?: number[];
  dia_mes?: number;
  intervalo_horas?: number;
  total_envios?: number;
}

export interface WhatsappAnexo {
  path: string;
  nome: string;
  mimetype: string;
  size?: number;
}

type WhatsappFreq = 'unica' | 'diario' | 'semanal' | 'mensal' | 'hora_em_hora';

const WHATSAPP_TIPO = 'whatsapp_msg';
const DIAS_SEMANA_CURTO = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function describeWhatsappSchedule(item: AutomationItem): string {
  const h = item.horario || '09:00';
  switch (item.frequencia) {
    case 'unica': {
      const [y, m, d] = (item.data_unica || '').split('-');
      return `Uma vez em ${d && m && y ? `${d}/${m}/${y}` : '(sem data)'} às ${h}`;
    }
    case 'semanal': {
      const dias = (item.dias_semana || []).map((n) => DIAS_SEMANA_CURTO[n]).filter(Boolean);
      return `Toda ${dias.join(', ') || '(sem dias)'} às ${h}`;
    }
    case 'mensal':
      return `Todo dia ${item.dia_mes || 1} do mês às ${h}`;
    case 'hora_em_hora': {
      const n = item.intervalo_horas || 1;
      return n > 1 ? `A cada ${n}h a partir das ${h}` : `De hora em hora a partir das ${h}`;
    }
    default:
      return `Diariamente às ${h}`;
  }
}

function formatBytes(n?: number): string {
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export interface AutomationGroup {
  id: string;
  nome: string;
  whatsapp_destino: string;
  whatsapp_mensagem: string;
  email_destino: string;
  email_assunto: string;
  email_mensagem: string;
  ativo: boolean;
  ultimo_disparo_mes?: string;
  ultimo_resultado?: string;
}

interface AutomationsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenRequest?: () => void;
}

export function AutomationsPanel({ isOpen, onClose, onOpenRequest }: AutomationsPanelProps) {
  const room = useRoomContext();
  const [automations, setAutomations] = useState<AutomationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  // Form states
  const [nome, setNome] = useState('');
  const [remetenteOuBusca, setRemetenteOuBusca] = useState('');
  const [pastaDrive, setPastaDrive] = useState('');
  const [tipoArquivo, setTipoArquivo] = useState('pdf');
  const [organizarPorAnoMes, setOrganizarPorAnoMes] = useState(true);
  const [marcarComoLido, setMarcarComoLido] = useState(true);
  const [frequencia, setFrequencia] = useState<'diario' | 'hora_em_hora'>('diario');
  const [horario, setHorario] = useState('08:00');
  const [senhaAnexo, setSenhaAnexo] = useState('');
  const [filtroConteudoPdf, setFiltroConteudoPdf] = useState('');
  const [grupo, setGrupo] = useState('');

  // Form de mensagem agendada no WhatsApp
  const [formKind, setFormKind] = useState<'gmail' | 'whatsapp'>('gmail');
  const [wNome, setWNome] = useState('');
  const [wDestinos, setWDestinos] = useState('');
  const [wMensagem, setWMensagem] = useState('');
  const [wAnexos, setWAnexos] = useState<WhatsappAnexo[]>([]);
  const [wFreq, setWFreq] = useState<WhatsappFreq>('diario');
  const [wHorario, setWHorario] = useState('09:00');
  const [wDataUnica, setWDataUnica] = useState('');
  const [wDiasSemana, setWDiasSemana] = useState<number[]>([]);
  const [wDiaMes, setWDiaMes] = useState(1);
  const [wIntervalo, setWIntervalo] = useState(1);
  const [runFeedback, setRunFeedback] = useState<{ id: string; ok: boolean; msg: string } | null>(
    null
  );
  const [wBusca, setWBusca] = useState('');
  const [wResultados, setWResultados] = useState<
    Array<{ key: string; name: string; detail: string; isGroup: boolean }>
  >([]);
  const [wBuscando, setWBuscando] = useState(false);
  const [wBuscaMsg, setWBuscaMsg] = useState('');
  const [wUploading, setWUploading] = useState(false);
  const [wSaving, setWSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'rotinas' | 'grupos'>('rotinas');
  const [groups, setGroups] = useState<AutomationGroup[]>([]);
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupWhatsappDestino, setGroupWhatsappDestino] = useState('');
  const [groupWhatsappMsg, setGroupWhatsappMsg] = useState('');
  const [groupEmailDestino, setGroupEmailDestino] = useState('');
  const [groupEmailAssunto, setGroupEmailAssunto] = useState('');
  const [groupEmailMsg, setGroupEmailMsg] = useState('');
  const [groupFormError, setGroupFormError] = useState('');
  const [testingGroupId, setTestingGroupId] = useState<string | null>(null);

  // Navegador visual de pastas do Google Drive
  const [showDrivePicker, setShowDrivePicker] = useState(false);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState('');
  const [driveFolders, setDriveFolders] = useState<Array<{ id: string; name: string; path?: string }>>([]);
  const [driveStack, setDriveStack] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [driveSearch, setDriveSearch] = useState('');
  const [driveIsSearchMode, setDriveIsSearchMode] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [minimized, toggleMinimized] = usePanelMinimized('jarvis-panel-min-automations-v1', false);
  const {
    style: dragStyle,
    isDragging,
    isResizingEdge,
    dragHandlers,
  } = useDraggableFloating('jarvis-pos-automations-panel-v2');

  const fetchAutomations = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/automations', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.automations)) {
          setAutomations(json.automations);
        }
        if (Array.isArray(json.groups)) {
          setGroups(json.groups);
        }
      }
    } catch (err) {
      console.warn('Erro ao buscar automações:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      fetchAutomations();
    }
  }, [isOpen, fetchAutomations]);

  // Busca de contatos/grupos do WhatsApp por nome (com atraso para não consultar a cada tecla)
  useEffect(() => {
    const q = wBusca.trim();
    if (formKind !== 'whatsapp' || q.length < 2) {
      setWResultados([]);
      setWBuscaMsg('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setWBuscando(true);
      try {
        const enc = encodeURIComponent(q);
        const [rc, rg] = await Promise.all([
          fetch(`/api/whatsapp?action=contacts&limit=8&q=${enc}`, { cache: 'no-store' }),
          fetch(`/api/whatsapp?action=groups&limit=5&q=${enc}`, { cache: 'no-store' }),
        ]);
        const jc = rc.ok ? await rc.json() : null;
        const jg = rg.ok ? await rg.json() : null;
        if (cancelled) return;
        if (!jc && !jg) {
          setWResultados([]);
          setWBuscaMsg('WhatsApp não está conectado. Conecte no painel do WhatsApp ou digite o telefone.');
          return;
        }
        const contatos = ((jc?.contacts || []) as Array<{ id: string; name: string; phone: string }>)
          .filter((c) => c.id.endsWith('@s.whatsapp.net') || c.id.endsWith('@lid'))
          .map((c) => ({
            key: c.id,
            name: c.name,
            detail: c.id.endsWith('@s.whatsapp.net') ? c.phone : 'contato',
            isGroup: false,
          }));
        const grupos = ((jg?.groups || []) as Array<{ id: string; name: string }>).map((g) => ({
          key: g.id,
          name: g.name,
          detail: 'grupo',
          isGroup: true,
        }));
        const todos = [...contatos, ...grupos];
        setWResultados(todos);
        setWBuscaMsg(todos.length === 0 ? 'Nenhum contato ou grupo encontrado com esse nome.' : '');
      } catch {
        if (!cancelled) {
          setWResultados([]);
          setWBuscaMsg('Não foi possível buscar os contatos agora.');
        }
      } finally {
        if (!cancelled) setWBuscando(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [wBusca, formKind]);

  const handleAddDestino = (nomeContato: string) => {
    setWDestinos((prev) => {
      const atuais = prev
        .split(/[;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (atuais.some((s) => s.toLowerCase() === nomeContato.toLowerCase())) return prev;
      return [...atuais, nomeContato].join('; ');
    });
    setWBusca('');
    setWResultados([]);
  };

  useEffect(() => {
    const handleData = (
      payload: Uint8Array,
      _participant?: unknown,
      _kind?: unknown,
      topic?: string
    ) => {
      if (topic !== AUTOMATIONS_TOPIC) return;
      try {
        const packet = JSON.parse(new TextDecoder().decode(payload));
        if (packet?.type === 'jarvis_automations_sync' && Array.isArray(packet.automations)) {
          setAutomations(packet.automations);
          if (Array.isArray(packet.groups)) {
            setGroups(packet.groups);
          }
          setRunningId(null);
          if (packet.open_panel && onOpenRequest) {
            onOpenRequest();
          }
          if (packet.close_panel) {
            onClose();
          }
        }
      } catch {
        // ignore
      }
    };

    room.on(RoomEvent.DataReceived, handleData);
    return () => {
      room.off(RoomEvent.DataReceived, handleData);
    };
  }, [room, onOpenRequest, onClose]);

  const resetForm = () => {
    setEditingId(null);
    setNome('');
    setRemetenteOuBusca('');
    setPastaDrive('');
    setTipoArquivo('pdf');
    setOrganizarPorAnoMes(true);
    setMarcarComoLido(true);
    setFrequencia('diario');
    setHorario('08:00');
    setSenhaAnexo('');
    setFiltroConteudoPdf('');
    setGrupo('');
    setShowDrivePicker(false);
    setFormError('');
    setFormKind('gmail');
    setWNome('');
    setWDestinos('');
    setWBusca('');
    setWResultados([]);
    setWMensagem('');
    setWAnexos([]);
    setWFreq('diario');
    setWHorario('09:00');
    setWDataUnica('');
    setWDiasSemana([]);
    setWDiaMes(1);
    setWIntervalo(1);
  };

  const resetGroupForm = () => {
    setEditingGroupId(null);
    setGroupName('');
    setGroupWhatsappDestino('');
    setGroupWhatsappMsg(
      'Olá! Todos os boletos/documentos do grupo {grupo} ({mes}) já foram salvos na pasta:\n{tarefas}'
    );
    setGroupEmailDestino('');
    setGroupEmailAssunto('Documentos {grupo} disponíveis ({mes})');
    setGroupEmailMsg(
      'Olá,\n\nTodos os arquivos das rotinas do grupo {grupo} referentes a {mes} já estão salvos no Google Drive:\n{tarefas}\n\nAtenciosamente,\nJARVIS'
    );
    setGroupFormError('');
  };

  const handleOpenCreate = () => {
    if (activeTab === 'grupos') {
      resetGroupForm();
      setShowGroupForm(true);
      return;
    }
    resetForm();
    setShowForm(true);
  };

  const handleOpenEdit = (item: AutomationItem) => {
    if (item.tipo === WHATSAPP_TIPO) {
      resetForm();
      setFormKind('whatsapp');
      setEditingId(item.id);
      setWNome(item.nome);
      setWDestinos(item.destinatarios || item.remetente_ou_busca || '');
      setWMensagem(item.mensagem || '');
      setWAnexos(item.anexos || []);
      setWFreq((item.frequencia as WhatsappFreq) || 'diario');
      setWHorario(item.horario || '09:00');
      setWDataUnica(item.data_unica || '');
      setWDiasSemana(item.dias_semana || []);
      setWDiaMes(item.dia_mes || 1);
      setWIntervalo(item.intervalo_horas || 1);
      setShowForm(true);
      return;
    }
    setFormKind('gmail');
    setEditingId(item.id);
    setNome(item.nome);
    setRemetenteOuBusca(item.remetente_ou_busca);
    setPastaDrive(item.pasta_drive);
    setTipoArquivo(item.tipo_arquivo || 'pdf');
    setOrganizarPorAnoMes(item.organizar_por_ano_mes ?? true);
    setMarcarComoLido(item.marcar_como_lido ?? true);
    setFrequencia(item.frequencia === 'hora_em_hora' ? 'hora_em_hora' : 'diario');
    setHorario(item.horario || '08:00');
    setSenhaAnexo(item.senha_anexo || '');
    setFiltroConteudoPdf(item.filtro_conteudo_pdf || '');
    setGrupo(item.grupo || '');
    setShowDrivePicker(false);
    setFormError('');
    setShowForm(true);
  };

  const handleOpenEditGroup = (grp: AutomationGroup) => {
    setEditingGroupId(grp.id);
    setGroupName(grp.nome);
    setGroupWhatsappDestino(grp.whatsapp_destino || '');
    setGroupWhatsappMsg(grp.whatsapp_mensagem || '');
    setGroupEmailDestino(grp.email_destino || '');
    setGroupEmailAssunto(grp.email_assunto || '');
    setGroupEmailMsg(grp.email_mensagem || '');
    setGroupFormError('');
    setShowGroupForm(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim() || !remetenteOuBusca.trim() || !pastaDrive.trim()) {
      setFormError('Preencha o Nome, o Remetente/Busca no Gmail e o Nome da Pasta no Drive.');
      return;
    }

    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_or_update',
          id: editingId || '',
          nome: nome.trim(),
          remetente_ou_busca: remetenteOuBusca.trim(),
          pasta_drive: pastaDrive.trim(),
          tipo_arquivo: tipoArquivo,
          organizar_por_ano_mes: organizarPorAnoMes,
          marcar_como_lido: marcarComoLido,
          frequencia,
          horario,
          senha_anexo: senhaAnexo.trim(),
          filtro_conteudo_pdf: filtroConteudoPdf.trim(),
          grupo: grupo.trim(),
          ativo: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFormError(json.error || 'Erro ao salvar automação.');
        return;
      }
      if (Array.isArray(json.automations)) {
        setAutomations(json.automations);
      }
      setShowForm(false);
      resetForm();
    } catch (err) {
      setFormError(String(err));
    }
  };

  const handleUploadAnexos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setWUploading(true);
    setFormError('');
    try {
      const novos: WhatsappAnexo[] = [];
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        const res = await fetch('/api/automations/upload', { method: 'POST', body: fd });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          setFormError(`${file.name}: ${json.error || 'falha no envio do arquivo.'}`);
          continue;
        }
        novos.push(json.anexo);
      }
      if (novos.length) setWAnexos((prev) => [...prev, ...novos]);
    } catch (err) {
      setFormError(String(err));
    } finally {
      setWUploading(false);
    }
  };

  const handleSaveWhatsapp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wDestinos.trim()) {
      setFormError('Informe o destinatário (nome do contato/grupo ou telefone com DDD).');
      return;
    }
    if (!wMensagem.trim() && wAnexos.length === 0) {
      setFormError('Escreva uma mensagem ou anexe ao menos um arquivo.');
      return;
    }
    if (wFreq === 'unica' && !wDataUnica) {
      setFormError('Escolha a data do envio.');
      return;
    }
    if (wFreq === 'semanal' && wDiasSemana.length === 0) {
      setFormError('Escolha ao menos um dia da semana.');
      return;
    }
    setWSaving(true);
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'whatsapp_create_or_update',
          id: editingId || '',
          nome: wNome.trim() || `WhatsApp para ${wDestinos.split(/[;,\n]/)[0].trim()}`,
          destinatarios: wDestinos.trim(),
          mensagem: wMensagem,
          anexos: wAnexos,
          frequencia: wFreq,
          horario: wHorario,
          data_unica: wDataUnica,
          dias_semana: wDiasSemana,
          dia_mes: wDiaMes,
          intervalo_horas: wIntervalo,
          ativo: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFormError(json.error || 'Erro ao salvar mensagem agendada.');
        return;
      }
      if (Array.isArray(json.automations)) setAutomations(json.automations);
      setShowForm(false);
      resetForm();
    } catch (err) {
      setFormError(String(err));
    } finally {
      setWSaving(false);
    }
  };

  const handleToggleActive = async (item: AutomationItem) => {
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle',
          id: item.id,
          ativo: !item.ativo,
        }),
      });
      const json = await res.json();
      if (json.ok && Array.isArray(json.automations)) {
        setAutomations(json.automations);
      }
      if (json.ok && Array.isArray(json.groups)) {
        setGroups(json.groups);
      }
    } catch (err) {
      console.warn('Erro ao alternar status da automação:', err);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete',
          id,
        }),
      });
      const json = await res.json();
      if (json.ok && Array.isArray(json.automations)) {
        setAutomations(json.automations);
      }
      if (json.ok && Array.isArray(json.groups)) {
        setGroups(json.groups);
      }
    } catch (err) {
      console.warn('Erro ao excluir automação:', err);
    }
  };

  const handleSaveGroupForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) {
      setGroupFormError('Informe o nome do grupo (ex: BOLETOS APTO).');
      return;
    }
    if (!groupWhatsappDestino.trim() && !groupEmailDestino.trim()) {
      setGroupFormError('Informe ao menos um destino (WhatsApp ou E-mail).');
      return;
    }
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'group_create_or_update',
          id: editingGroupId || '',
          nome: groupName.trim(),
          whatsapp_destino: groupWhatsappDestino.trim(),
          whatsapp_mensagem: groupWhatsappMsg.trim(),
          email_destino: groupEmailDestino.trim(),
          email_assunto: groupEmailAssunto.trim(),
          email_mensagem: groupEmailMsg.trim(),
          ativo: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setGroupFormError(json.error || 'Erro ao salvar grupo.');
        return;
      }
      if (Array.isArray(json.groups)) {
        setGroups(json.groups);
      }
      setShowGroupForm(false);
      resetGroupForm();
    } catch (err) {
      setGroupFormError(String(err));
    }
  };

  const handleToggleGroup = async (grp: AutomationGroup) => {
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'group_toggle',
          id: grp.id,
          ativo: !grp.ativo,
        }),
      });
      const json = await res.json();
      if (json.ok && Array.isArray(json.groups)) {
        setGroups(json.groups);
      }
    } catch (err) {
      console.warn('Erro ao alternar status do grupo:', err);
    }
  };

  const handleDeleteGroup = async (id: string) => {
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'group_delete',
          id,
        }),
      });
      const json = await res.json();
      if (json.ok && Array.isArray(json.groups)) {
        setGroups(json.groups);
      }
    } catch (err) {
      console.warn('Erro ao excluir grupo:', err);
    }
  };

  const handleTestGroup = async (grp: AutomationGroup) => {
    setTestingGroupId(grp.id);
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'group_test',
          id: grp.id,
        }),
      });
      const json = await res.json();
      if (json.ok && Array.isArray(json.groups)) {
        setGroups(json.groups);
      }
    } catch (err) {
      console.warn('Erro ao testar disparo do grupo:', err);
    } finally {
      setTestingGroupId(null);
    }
  };

  const loadDriveFolders = async (parentId: string, query = '') => {
    setDriveLoading(true);
    setDriveError('');
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'drive_folders',
          parent_id: parentId,
          query,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setDriveError(json.error || 'Não foi possível listar as pastas do Google Drive.');
        setDriveFolders([]);
      } else {
        setDriveFolders(Array.isArray(json.folders) ? json.folders : []);
      }
    } catch (err) {
      setDriveError(String(err));
      setDriveFolders([]);
    } finally {
      setDriveLoading(false);
    }
  };

  const handleOpenDrivePicker = () => {
    const nextOpen = !showDrivePicker;
    setShowDrivePicker(nextOpen);
    if (nextOpen) {
      const initialStack = [{ id: 'root', name: 'Meu Drive' }];
      setDriveStack(initialStack);
      setDriveSearch('');
      setDriveIsSearchMode(false);
      loadDriveFolders('root', '');
    }
  };

  const handleEnterDriveFolder = (folder: { id: string; name: string }) => {
    const nextStack = [...driveStack, { id: folder.id, name: folder.name }];
    setDriveStack(nextStack);
    setDriveIsSearchMode(false);
    setDriveSearch('');
    loadDriveFolders(folder.id, '');
  };

  const handleJumpBreadcrumb = (index: number) => {
    const nextStack = driveStack.slice(0, index + 1);
    const target = nextStack[nextStack.length - 1] || { id: 'root', name: 'Meu Drive' };
    setDriveStack(nextStack);
    setDriveIsSearchMode(false);
    setDriveSearch('');
    loadDriveFolders(target.id, '');
  };

  const handleSearchDriveFolders = () => {
    const q = driveSearch.trim();
    if (!q) {
      setDriveIsSearchMode(false);
      const curr = driveStack[driveStack.length - 1] || { id: 'root', name: 'Meu Drive' };
      loadDriveFolders(curr.id, '');
      return;
    }
    setDriveIsSearchMode(true);
    loadDriveFolders('root', q);
  };

  const handleSelectDriveFolder = (folder: { id: string; name: string; path?: string }) => {
    if (folder.path) {
      setPastaDrive(folder.path);
    } else {
      const prefixParts = driveStack.slice(1).map((s) => s.name);
      const fullPath = [...prefixParts, folder.name].join(' / ');
      setPastaDrive(fullPath);
    }
    setShowDrivePicker(false);
  };

  const handleSelectCurrentDriveFolder = () => {
    const prefixParts = driveStack.slice(1).map((s) => s.name);
    if (prefixParts.length > 0) {
      setPastaDrive(prefixParts.join(' / '));
      setShowDrivePicker(false);
    }
  };

  const handleCreateDriveFolder = async () => {
    const nomePasta = newFolderName.trim();
    if (!nomePasta) return;
    const curr = driveStack[driveStack.length - 1] || { id: 'root', name: 'Meu Drive' };
    setCreatingFolder(true);
    setDriveError('');
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'drive_create_folder',
          nome: nomePasta,
          parent_id: curr.id,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setDriveError(json.error || 'Erro ao criar pasta.');
      } else {
        setNewFolderName('');
        await loadDriveFolders(curr.id, '');
      }
    } catch (err) {
      setDriveError(String(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleRunNow = async (item: AutomationItem) => {
    setRunningId(item.id);
    setRunFeedback(null);
    if (item.tipo === WHATSAPP_TIPO) {
      // Envio direto (não depende da sessão de voz) e com retorno imediato na tela
      try {
        const res = await fetch('/api/automations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'whatsapp_run_now', id: item.id }),
        });
        const json = await res.json();
        if (Array.isArray(json.automations)) setAutomations(json.automations);
        setRunFeedback({
          id: item.id,
          ok: Boolean(json.ok),
          msg: json.mensagem || json.error || 'Sem resposta do envio.',
        });
      } catch (err) {
        setRunFeedback({ id: item.id, ok: false, msg: `Falha ao enviar: ${String(err)}` });
      } finally {
        setRunningId(null);
      }
      return;
    }
    try {
      const data = new TextEncoder().encode(
        JSON.stringify({
          type: 'jarvis_automation_run_now',
          id: item.id,
        })
      );
      await room.localParticipant.publishData(data, {
        reliable: true,
        topic: AUTOMATIONS_TOPIC,
      });
      setTimeout(() => {
        fetchAutomations();
        setRunningId(null);
      }, 4500);
    } catch (err) {
      console.warn('Erro ao disparar automação:', err);
      setRunningId(null);
    }
  };

  if (!isOpen) return null;

  const kindSelector = !editingId ? (
    <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/10 bg-black/50 p-1">
      <button
        type="button"
        onClick={() => setFormKind('gmail')}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-mono text-[10px] font-bold transition',
          formKind === 'gmail'
            ? 'bg-cyan-500/25 text-cyan-100'
            : 'text-slate-400 hover:text-slate-200'
        )}
      >
        <Mail className="size-3" />
        <span>Gmail ➔ Drive</span>
      </button>
      <button
        type="button"
        onClick={() => setFormKind('whatsapp')}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-mono text-[10px] font-bold transition',
          formKind === 'whatsapp'
            ? 'bg-emerald-500/25 text-emerald-100'
            : 'text-slate-400 hover:text-slate-200'
        )}
      >
        <MessageCircle className="size-3" />
        <span>Mensagem WhatsApp</span>
      </button>
    </div>
  ) : null;

  const inputCls =
    'w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none';
  const labelCls = 'block font-mono text-[10px] tracking-wider text-slate-300 uppercase';

  return (
    <aside
      style={dragStyle} data-hud-panel="automations"
      {...dragHandlers}
      title="Arraste pela mãozinha para mover · Arraste pelas bordas para aumentar ou diminuir"
      className={cn(
        'pointer-events-auto fixed bottom-24 right-3 z-40 flex max-h-[75vh] w-[min(28rem,calc(100vw-1.5rem))] touch-none flex-col overflow-hidden rounded-2xl border border-cyan-500/35 bg-black/90 text-slate-100 shadow-[0_0_35px_rgba(6,182,212,0.22)] backdrop-blur-2xl select-none',
        isResizingEdge ? 'ring-2 ring-cyan-300/70' : '',
        isDragging ? 'cursor-grabbing' : 'cursor-default'
      )}
    >
      {/* Cabeçalho (arrastável) */}
      <div
        data-drag-handle="true"
        className="flex cursor-grab items-center justify-between border-b border-cyan-500/20 bg-cyan-950/30 px-4 py-3 active:cursor-grabbing"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/15 text-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.3)]">
            <Workflow className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-mono text-xs font-bold tracking-wider text-cyan-200 uppercase">
                Automações
              </h2>
              <span className="rounded-full border border-cyan-400/30 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                {automations.length}
              </span>
            </div>
            <p className="text-[10px] text-slate-400">
              Gmail ➔ Drive · Mensagens agendadas no WhatsApp
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {!showForm && !showGroupForm && !minimized && (
            <button
              type="button"
              data-no-drag="true"
              onClick={handleOpenCreate}
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-2 py-1 font-mono text-[10px] font-bold text-cyan-200 shadow-[0_0_12px_rgba(6,182,212,0.3)] transition hover:bg-cyan-500/35 hover:text-white"
            >
              <Plus className="size-3" />
              <span>{activeTab === 'grupos' ? 'Criar Grupo' : 'Criar'}</span>
            </button>
          )}
          <button
            type="button"
            data-no-drag="true"
            onClick={fetchAutomations}
            title="Atualizar lista"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-cyan-300/20 bg-cyan-400/10 text-cyan-200/80 transition hover:border-cyan-300/45 hover:bg-cyan-400/20 hover:text-cyan-100"
          >
            <RefreshCw className={cn('size-3', loading ? 'animate-spin text-cyan-300' : '')} />
          </button>
          <PanelHeaderControls
            minimized={minimized}
            onToggleMinimize={toggleMinimized}
            onClose={onClose}
          />
        </div>
      </div>

      {/* Abas Rotinas | Grupos */}
      {!minimized && (
        <div className="flex border-b border-cyan-500/20 bg-slate-950/60 px-4 pt-2 gap-2">
          <button
            type="button"
            data-no-drag="true"
            onClick={() => {
              setActiveTab('rotinas');
              setShowGroupForm(false);
            }}
            className={cn(
              'rounded-t-lg border-b-2 px-3 py-1.5 font-mono text-[11px] font-bold transition',
              activeTab === 'rotinas'
                ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            )}
          >
            Rotinas ({automations.length})
          </button>
          <button
            type="button"
            data-no-drag="true"
            onClick={() => {
              setActiveTab('grupos');
              setShowForm(false);
            }}
            className={cn(
              'rounded-t-lg border-b-2 px-3 py-1.5 font-mono text-[11px] font-bold transition',
              activeTab === 'grupos'
                ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            )}
          >
            Grupos / Cadeia ({groups.length})
          </button>
        </div>
      )}

      {/* Corpo do Painel */}
      {!minimized && (
      <div
        data-scrollable="true"
        className="flex-1 space-y-3 overflow-y-auto p-4"
      >
        {activeTab === 'grupos' ? (
          showGroupForm ? (
            <form onSubmit={handleSaveGroupForm} className="space-y-3 rounded-xl border border-amber-500/30 bg-slate-950/80 p-3.5">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="font-mono text-xs font-bold text-amber-300 uppercase">
                  {editingGroupId ? 'Editar Grupo / Cadeia' : '+ Novo Grupo / Cadeia'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowGroupForm(false);
                    resetGroupForm();
                  }}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Cancelar
                </button>
              </div>

              {groupFormError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                  {groupFormError}
                </div>
              )}

              <div className="space-y-1">
                <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                  Nome do Grupo
                </label>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Ex: BOLETOS APTO"
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                />
                <p className="text-[10px] text-slate-400">
                  Vincule suas rotinas a este mesmo nome de grupo. Quando todas concluírem no mês, o Jarvis dispara os avisos abaixo.
                </p>
              </div>

              <div className="space-y-2 rounded-lg border border-emerald-500/20 bg-emerald-950/20 p-2.5">
                <label className="block font-mono text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
                  Aviso por WhatsApp (Opcional)
                </label>
                <input
                  type="text"
                  value={groupWhatsappDestino}
                  onChange={(e) => setGroupWhatsappDestino(e.target.value)}
                  placeholder="Nome do contato ou telefone com DDD (ex: Rosa Imobiliária ou 5511999999999)"
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
                />
                <textarea
                  rows={2}
                  value={groupWhatsappMsg}
                  onChange={(e) => setGroupWhatsappMsg(e.target.value)}
                  placeholder="Mensagem WhatsApp (variáveis: {grupo}, {mes}, {tarefas})"
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
                />
              </div>

              <div className="space-y-2 rounded-lg border border-cyan-500/20 bg-cyan-950/20 p-2.5">
                <label className="block font-mono text-[10px] font-bold tracking-wider text-cyan-300 uppercase">
                  Aviso por E-mail (Opcional)
                </label>
                <input
                  type="email"
                  value={groupEmailDestino}
                  onChange={(e) => setGroupEmailDestino(e.target.value)}
                  placeholder="Ex: rosa@imobiliaria.com.br"
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
                <input
                  type="text"
                  value={groupEmailAssunto}
                  onChange={(e) => setGroupEmailAssunto(e.target.value)}
                  placeholder="Assunto do e-mail"
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
                <textarea
                  rows={3}
                  value={groupEmailMsg}
                  onChange={(e) => setGroupEmailMsg(e.target.value)}
                  placeholder="Corpo do e-mail (variáveis: {grupo}, {mes}, {tarefas})"
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowGroupForm(false);
                    resetGroupForm();
                  }}
                  className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/25 px-4 py-1.5 font-mono text-xs font-bold text-amber-100 shadow-[0_0_15px_rgba(245,158,11,0.3)] transition hover:bg-amber-500/40"
                >
                  <CheckCircle2 className="size-3.5" />
                  <span>Salvar Grupo</span>
                </button>
              </div>
            </form>
          ) : groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-amber-500/25 bg-white/[0.02] px-4 py-8 text-center">
              <Zap className="mb-2 size-8 text-amber-400/50" />
              <p className="text-xs font-semibold text-slate-200">
                Nenhum grupo em cadeia criado ainda
              </p>
              <p className="mt-1 max-w-xs text-[11px] text-slate-400">
                Crie um grupo (ex: <strong>BOLETOS APTO</strong>) para avisar automaticamente no WhatsApp e E-mail assim que todas as rotinas do mês estiverem salvas.
              </p>
              <button
                type="button"
                onClick={handleOpenCreate}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/20 px-4 py-2 font-mono text-xs font-bold text-amber-200 transition hover:bg-amber-500/35"
              >
                <Plus className="size-4" />
                <span>+ Criar Grupo</span>
              </button>
            </div>
          ) : (
            groups.map((grp) => {
              const nowMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
              const members = automations.filter(
                (t) => t.ativo && (t.grupo || '').trim().toLowerCase() === grp.nome.trim().toLowerCase()
              );
              const doneCount = members.filter((t) => t.concluido_mes === nowMonth).length;
              const isTesting = testingGroupId === grp.id;
              return (
                <div
                  key={grp.id}
                  className={cn(
                    'rounded-xl border p-3 transition-all',
                    grp.ativo
                      ? 'border-amber-500/30 bg-slate-900/75 shadow-[0_0_15px_rgba(245,158,11,0.1)]'
                      : 'border-white/10 bg-black/50 opacity-70'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'size-2.5 shrink-0 rounded-full',
                          grp.ativo ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]' : 'bg-slate-600'
                        )}
                      />
                      <h3 className="text-xs font-bold text-white">{grp.nome}</h3>
                    </div>
                    <span className="rounded-md border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-200">
                      {doneCount}/{members.length} no mês ({nowMonth})
                    </span>
                  </div>

                  <div className="mt-2 space-y-1 text-[11px] text-slate-300">
                    {members.length === 0 ? (
                      <p className="text-[10px] text-slate-400">
                        Nenhuma rotina ativa vinculada a este grupo ainda. Edite suas rotinas e preencha o campo Grupo com <strong>{grp.nome}</strong>.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {members.map((m) => {
                          const ok = m.concluido_mes === nowMonth;
                          return (
                            <span
                              key={m.id}
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[10px] font-medium border',
                                ok
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                                  : 'border-white/10 bg-white/5 text-slate-400'
                              )}
                            >
                              {ok ? '✓ ' : '○ '}
                              {m.nome}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {grp.whatsapp_destino && (
                      <div className="text-[10px] text-emerald-300/90">
                        WhatsApp → <strong>{grp.whatsapp_destino}</strong>
                      </div>
                    )}
                    {grp.email_destino && (
                      <div className="text-[10px] text-cyan-300/90">
                        E-mail → <strong>{grp.email_destino}</strong>
                      </div>
                    )}
                  </div>

                  {grp.ultimo_resultado && (
                    <div className="mt-2 rounded-lg border border-white/5 bg-black/50 px-2.5 py-1.5 text-[10px] text-slate-400">
                      {grp.ultimo_resultado}
                      {grp.ultimo_disparo_mes === nowMonth ? ` · Disparado em ${nowMonth}` : ''}
                    </div>
                  )}

                  <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2">
                    <button
                      type="button"
                      disabled={isTesting}
                      onClick={() => handleTestGroup(grp)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 font-mono text-[10px] font-bold text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      <Play className={cn('size-3', isTesting ? 'animate-spin' : '')} />
                      <span>{isTesting ? 'Disparando...' : 'Testar Disparo'}</span>
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleGroup(grp)}
                        title={grp.ativo ? 'Pausar grupo' : 'Ativar grupo'}
                        className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 transition hover:border-amber-400/40 hover:text-amber-200"
                      >
                        {grp.ativo ? <Pause className="size-3" /> : <Play className="size-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEditGroup(grp)}
                        title="Editar grupo"
                        className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 transition hover:border-amber-400/40 hover:text-amber-200"
                      >
                        <Pencil className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteGroup(grp.id)}
                        title="Excluir grupo"
                        className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-400 transition hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )
        ) : showForm && formKind === 'whatsapp' ? (
          <form
            onSubmit={handleSaveWhatsapp}
            className="space-y-3 rounded-xl border border-emerald-500/30 bg-slate-950/80 p-3.5"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="font-mono text-xs font-bold text-emerald-300 uppercase">
                {editingId ? 'Editar Mensagem WhatsApp' : '+ Mensagem Agendada WhatsApp'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="text-xs text-slate-400 hover:text-white"
              >
                Cancelar
              </button>
            </div>

            {kindSelector}

            {formError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                {formError}
              </div>
            )}

            <div className="space-y-1">
              <label className={labelCls}>Nome da Automação (Opcional)</label>
              <input
                type="text"
                value={wNome}
                onChange={(e) => setWNome(e.target.value)}
                placeholder="Ex: Bom dia equipe / Lembrete aluguel"
                className={inputCls}
              />
            </div>

            <div className="space-y-1">
              <label className={labelCls}>Para quem enviar</label>
              <input
                type="text"
                value={wDestinos}
                onChange={(e) => setWDestinos(e.target.value)}
                placeholder="Nome do contato/grupo ou telefone com DDD (ex: Rosa; 5511999998888)"
                className={inputCls}
              />
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={wBusca}
                  onChange={(e) => setWBusca(e.target.value)}
                  placeholder="Buscar contato ou grupo pelo nome..."
                  className="w-full rounded-lg border border-white/15 bg-slate-950 py-1.5 pr-3 pl-7 text-[11px] text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
                />
              </div>
              {(wBuscando || wResultados.length > 0 || wBuscaMsg) && (
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-emerald-500/25 bg-black/80 p-1.5">
                  {wBuscando && <div className="px-1 py-1 text-[10px] text-slate-400">Buscando...</div>}
                  {!wBuscando && wBuscaMsg && (
                    <div className="px-1 py-1 text-[10px] text-slate-400">{wBuscaMsg}</div>
                  )}
                  {wResultados.map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => handleAddDestino(r.name)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-white/10 bg-slate-900/60 px-2 py-1.5 text-left transition hover:border-emerald-400/50 hover:bg-emerald-500/10"
                    >
                      <span className="truncate text-[11px] font-medium text-slate-100">{r.name}</span>
                      <span
                        className={cn(
                          'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px]',
                          r.isGroup
                            ? 'border border-amber-400/40 bg-amber-500/15 text-amber-200'
                            : 'text-slate-400'
                        )}
                      >
                        {r.detail}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-slate-400">
                Digite o telefone com DDD ou busque pelo nome acima. Vários destinatários separados por{' '}
                <strong>;</strong> — cada um recebe a mensagem.
              </p>
            </div>

            <div className="space-y-1">
              <label className={labelCls}>Mensagem</label>
              <textarea
                rows={4}
                value={wMensagem}
                onChange={(e) => setWMensagem(e.target.value)}
                placeholder="Texto da mensagem (com anexo, vira a legenda do primeiro arquivo)"
                className={inputCls}
              />
              <p className="text-[10px] text-slate-400">
                Variáveis: <strong>{'{data}'}</strong>, <strong>{'{hora}'}</strong>,{' '}
                <strong>{'{dia_semana}'}</strong> — trocadas na hora do envio.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className={cn(labelCls, 'flex items-center gap-1.5')}>
                <Paperclip className="size-3 text-emerald-400" />
                <span>Anexos (imagem, vídeo, áudio, PDF, planilha...)</span>
              </label>
              {wAnexos.length > 0 && (
                <div className="space-y-1">
                  {wAnexos.map((a, idx) => (
                    <div
                      key={a.path}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-900/70 px-2.5 py-1.5 text-[11px] text-slate-200"
                    >
                      <span className="truncate">
                        {a.nome}
                        {a.size ? (
                          <span className="ml-1.5 text-[10px] text-slate-500">{formatBytes(a.size)}</span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        onClick={() => setWAnexos((prev) => prev.filter((_, i) => i !== idx))}
                        title="Remover anexo"
                        className="shrink-0 rounded border border-white/10 p-0.5 text-slate-400 hover:border-rose-400/40 hover:text-rose-300"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 font-mono text-[10px] font-bold text-emerald-200 transition hover:bg-emerald-500/30">
                <Plus className="size-3" />
                <span>{wUploading ? 'Enviando arquivo...' : 'Adicionar arquivo'}</span>
                <input
                  type="file"
                  multiple
                  disabled={wUploading}
                  className="hidden"
                  onChange={(e) => {
                    handleUploadAnexos(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
              <p className="text-[10px] text-slate-400">
                Limite de 64 MB por arquivo. Os arquivos ficam guardados neste PC.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className={labelCls}>Frequência</label>
                <select
                  value={wFreq}
                  onChange={(e) => setWFreq(e.target.value as WhatsappFreq)}
                  className="w-full rounded-lg border border-white/15 bg-black/80 px-2.5 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                >
                  <option value="unica">Uma única vez</option>
                  <option value="diario">Todos os dias</option>
                  <option value="semanal">Dias da semana</option>
                  <option value="mensal">Todo mês (dia fixo)</option>
                  <option value="hora_em_hora">A cada X horas</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className={labelCls}>
                  {wFreq === 'hora_em_hora' ? 'Começar às' : 'Horário'}
                </label>
                <input
                  type="time"
                  value={wHorario}
                  onChange={(e) => setWHorario(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                />
              </div>
            </div>

            {wFreq === 'unica' && (
              <div className="space-y-1">
                <label className={labelCls}>Data do envio</label>
                <input
                  type="date"
                  value={wDataUnica}
                  onChange={(e) => setWDataUnica(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                />
              </div>
            )}

            {wFreq === 'semanal' && (
              <div className="space-y-1">
                <label className={labelCls}>Dias da semana</label>
                <div className="flex flex-wrap gap-1.5">
                  {DIAS_SEMANA_CURTO.map((dia, idx) => {
                    const on = wDiasSemana.includes(idx);
                    return (
                      <button
                        key={dia}
                        type="button"
                        onClick={() =>
                          setWDiasSemana((prev) =>
                            prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx]
                          )
                        }
                        className={cn(
                          'rounded-md border px-2.5 py-1 font-mono text-[10px] font-bold transition',
                          on
                            ? 'border-emerald-400/60 bg-emerald-500/30 text-emerald-100'
                            : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
                        )}
                      >
                        {dia}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {wFreq === 'mensal' && (
              <div className="space-y-1">
                <label className={labelCls}>Dia do mês</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={wDiaMes}
                  onChange={(e) => setWDiaMes(Number(e.target.value) || 1)}
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                />
                <p className="text-[10px] text-slate-400">
                  Em meses mais curtos (ex: dia 31 em abril) envia no último dia do mês.
                </p>
              </div>
            )}

            {wFreq === 'hora_em_hora' && (
              <div className="space-y-1">
                <label className={labelCls}>Repetir a cada (horas)</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={wIntervalo}
                  onChange={(e) => setWIntervalo(Number(e.target.value) || 1)}
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                />
              </div>
            )}

            <p className="rounded-lg border border-amber-500/25 bg-amber-950/20 px-2.5 py-1.5 text-[10px] text-amber-200/90">
              O JARVIS precisa estar aberto e o WhatsApp conectado no horário. Se estiver fechado por
              mais de 2h além do horário, a mensagem do dia não é enviada (evita &ldquo;bom dia&rdquo; à noite).
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={wSaving || wUploading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/25 px-4 py-1.5 font-mono text-xs font-bold text-emerald-100 shadow-[0_0_15px_rgba(16,185,129,0.3)] transition hover:bg-emerald-500/40 disabled:opacity-50"
              >
                <CheckCircle2 className="size-3.5" />
                <span>{wSaving ? 'Salvando...' : 'Salvar Mensagem'}</span>
              </button>
            </div>
          </form>
        ) : showForm ? (
          <form onSubmit={handleSaveForm} className="space-y-3 rounded-xl border border-cyan-500/25 bg-slate-950/80 p-3.5">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="font-mono text-xs font-bold text-cyan-300 uppercase">
                {editingId ? 'Editar Automação' : '+ Nova Automação'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="text-xs text-slate-400 hover:text-white"
              >
                Cancelar
              </button>
            </div>

            {kindSelector}

            {formError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                {formError}
              </div>
            )}

            <div className="space-y-1">
              <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                Nome da Automação
              </label>
              <input
                type="text"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Ex: Boletos Administradora / Notas Fiscais"
                className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                Remetente ou Filtro no Gmail
              </label>
              <input
                type="text"
                value={remetenteOuBusca}
                onChange={(e) => setRemetenteOuBusca(e.target.value)}
                placeholder="Ex: boletos@graiche.com.br; enel; vivo"
                className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <p className="text-[10px] text-slate-400">
                Pode colocar quantos remetentes quiser separados por <strong>;</strong> (ponto e vírgula) ou <strong>,</strong> (vírgula).
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                  Tipo de Anexo
                </label>
                <select
                  value={tipoArquivo}
                  onChange={(e) => setTipoArquivo(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-black/80 px-2.5 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                >
                  <option value="pdf">Apenas PDF (.pdf)</option>
                  <option value="todos">Qualquer Anexo</option>
                  <option value="xml">Nota Fiscal (.xml)</option>
                  <option value="planilha">Planilha (.xlsx/.csv)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                  Pasta no Google Drive
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={pastaDrive}
                    onChange={(e) => setPastaDrive(e.target.value)}
                    placeholder="Clique em Procurar ou digite"
                    className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/70 px-2.5 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleOpenDrivePicker}
                    title="Navegar pelas pastas do Google Drive"
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-2 font-mono text-[10px] font-bold transition',
                      showDrivePicker
                        ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                        : 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/30'
                    )}
                  >
                    <FolderOpen className="size-3.5" />
                    <span>Procurar</span>
                  </button>
                </div>
              </div>
            </div>

            {showDrivePicker && (
              <div className="space-y-2 rounded-xl border border-cyan-500/35 bg-black/85 p-2.5 shadow-[0_0_20px_rgba(6,182,212,0.18)]">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1.5">
                  <span className="font-mono text-[10px] font-bold tracking-wider text-cyan-300 uppercase">
                    Escolher Pasta do Google Drive
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowDrivePicker(false)}
                    className="text-[10px] text-slate-400 hover:text-white"
                  >
                    Fechar
                  </button>
                </div>

                {/* Busca global no Drive */}
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={driveSearch}
                    onChange={(e) => setDriveSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSearchDriveFolders();
                      }
                    }}
                    placeholder="Buscar pasta pelo nome (ex: Vitality, Graiche, Enel)..."
                    className="min-w-0 flex-1 rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-[11px] text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSearchDriveFolders}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-2.5 py-1.5 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/35"
                  >
                    <Search className="size-3" />
                    <span>Buscar</span>
                  </button>
                </div>

                {/* Breadcrumb / Navegação */}
                {!driveIsSearchMode ? (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-slate-900/70 px-2 py-1">
                    <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-300">
                      {driveStack.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleJumpBreadcrumb(driveStack.length - 2)}
                          className="mr-1 inline-flex items-center gap-0.5 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-slate-200 hover:bg-white/15"
                        >
                          <ArrowLeft className="size-2.5" />
                          <span>Voltar</span>
                        </button>
                      )}
                      {driveStack.map((item, idx) => (
                        <React.Fragment key={item.id}>
                          {idx > 0 && <ChevronRight className="size-3 text-slate-500" />}
                          <button
                            type="button"
                            onClick={() => handleJumpBreadcrumb(idx)}
                            className={cn(
                              'rounded px-1 py-0.5 hover:bg-white/10',
                              idx === driveStack.length - 1
                                ? 'font-bold text-amber-300'
                                : 'text-slate-300'
                            )}
                          >
                            {item.name}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                    {driveStack.length > 1 && (
                      <button
                        type="button"
                        onClick={handleSelectCurrentDriveFolder}
                        className="rounded border border-emerald-400/45 bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/35"
                      >
                        ✓ Usar esta pasta
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between rounded-lg bg-slate-900/70 px-2 py-1 text-[10px] text-slate-300">
                    <span>Resultados da busca por &ldquo;{driveSearch}&rdquo;</span>
                    <button
                      type="button"
                      onClick={() => {
                        setDriveSearch('');
                        setDriveIsSearchMode(false);
                        const curr = driveStack[driveStack.length - 1] || { id: 'root', name: 'Meu Drive' };
                        loadDriveFolders(curr.id, '');
                      }}
                      className="text-cyan-300 hover:underline"
                    >
                      Limpar busca
                    </button>
                  </div>
                )}

                {driveError && (
                  <div className="rounded border border-rose-500/40 bg-rose-950/40 px-2 py-1 text-[10px] text-rose-200">
                    {driveError}
                  </div>
                )}

                {/* Lista de pastas */}
                <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                  {driveLoading ? (
                    <div className="py-4 text-center text-[11px] text-slate-400">
                      Carregando pastas do Google Drive...
                    </div>
                  ) : driveFolders.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-slate-400">
                      Nenhuma subpasta encontrada aqui.
                    </div>
                  ) : (
                    driveFolders.map((folder) => (
                      <div
                        key={folder.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-2 py-1.5 transition hover:border-cyan-400/40"
                      >
                        <button
                          type="button"
                          onClick={() => handleEnterDriveFolder(folder)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          title="Clique para abrir esta pasta"
                        >
                          <FolderOpen className="size-3.5 shrink-0 text-amber-400" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11px] font-medium text-slate-100">
                              {folder.name}
                            </div>
                            {folder.path && folder.path !== folder.name && (
                              <div className="truncate text-[9px] text-slate-400">
                                {folder.path}
                              </div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectDriveFolder(folder)}
                          className="shrink-0 rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/35"
                        >
                          Usar
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Criar nova pasta aqui */}
                {!driveIsSearchMode && (
                  <div className="flex gap-1.5 border-t border-white/10 pt-2">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="Criar nova subpasta aqui (ex: VIVO)..."
                      className="min-w-0 flex-1 rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1 text-[11px] text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={creatingFolder || !newFolderName.trim()}
                      onClick={handleCreateDriveFolder}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-40"
                    >
                      <FolderPlus className="size-3" />
                      <span>{creatingFolder ? 'Criando...' : 'Criar Pasta'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                  Frequência
                </label>
                <select
                  value={frequencia}
                  onChange={(e) => setFrequencia(e.target.value as 'diario' | 'hora_em_hora')}
                  className="w-full rounded-lg border border-white/15 bg-black/80 px-2.5 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                >
                  <option value="diario">Diariamente</option>
                  <option value="hora_em_hora">De hora em hora</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                  Horário
                </label>
                <input
                  type="time"
                  value={horario}
                  onChange={(e) => setHorario(e.target.value)}
                  disabled={frequencia === 'hora_em_hora'}
                  className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white disabled:opacity-40 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                <KeyRound className="size-3 text-cyan-400" />
                <span>Senha do PDF / Anexo (Opcional)</span>
              </label>
              <input
                type="text"
                value={senhaAnexo}
                onChange={(e) => setSenhaAnexo(e.target.value)}
                placeholder="Ex: 2138 (4 primeiros dígitos do CPF)"
                className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <p className="text-[10px] text-slate-400">
                Se o PDF tiver senha, o Jarvis destrava automaticamente e já salva aberto (sem senha) no Drive.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block font-mono text-[10px] tracking-wider text-slate-300 uppercase">
                Filtro dentro do PDF (Opcional)
              </label>
              <input
                type="text"
                value={filtroConteudoPdf}
                onChange={(e) => setFiltroConteudoPdf(e.target.value)}
                placeholder="Ex: 11-97498-4567; 11-2216-4567 (só salva se achar no PDF)"
                className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <p className="text-[10px] text-slate-400">
                Útil quando o mesmo remetente manda mais de uma conta (ex: São Paulo vs Litoral). Separe múltiplos termos por <strong>;</strong>.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block font-mono text-[10px] tracking-wider text-amber-300 uppercase">
                Grupo / Cadeia (Opcional)
              </label>
              <input
                type="text"
                value={grupo}
                onChange={(e) => setGrupo(e.target.value)}
                list="jarvis-groups-datalist"
                placeholder="Ex: BOLETOS APTO"
                className="w-full rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <datalist id="jarvis-groups-datalist">
                {groups.map((g) => (
                  <option key={g.id} value={g.nome} />
                ))}
              </datalist>
              <p className="text-[10px] text-slate-400">
                Rotinas com o mesmo nome de grupo disparam um aviso automático quando todas terminarem no mês.
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={organizarPorAnoMes}
                  onChange={(e) => setOrganizarPorAnoMes(e.target.checked)}
                  className="rounded border-white/20 bg-black text-cyan-400 focus:ring-cyan-400"
                />
                <span>Criar subpasta automática por Ano e Mês (Ex: 2026 / 11 NOVEMBRO)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={marcarComoLido}
                  onChange={(e) => setMarcarComoLido(e.target.checked)}
                  className="rounded border-white/20 bg-black text-cyan-400 focus:ring-cyan-400"
                />
                <span>Marcar e-mail como lido após salvar o arquivo no Drive</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/10"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/25 px-4 py-1.5 font-mono text-xs font-bold text-cyan-100 shadow-[0_0_15px_rgba(6,182,212,0.35)] transition hover:bg-cyan-500/40"
              >
                <CheckCircle2 className="size-3.5" />
                <span>Salvar Automação</span>
              </button>
            </div>
          </form>
        ) : automations.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-8 text-center">
            <Zap className="mb-2 size-8 text-cyan-400/50" />
            <p className="text-xs font-semibold text-slate-200">
              Nenhuma automação criada ainda
            </p>
            <p className="mt-1 max-w-xs text-[11px] text-slate-400">
              Clique no botão <span className="font-bold text-cyan-300">+ Criar</span> acima para configurar sua primeira rotina automática entre Gmail e Google Drive.
            </p>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/50 bg-cyan-500/20 px-4 py-2 font-mono text-xs font-bold text-cyan-200 shadow-[0_0_15px_rgba(6,182,212,0.3)] transition hover:bg-cyan-500/35"
            >
              <Plus className="size-4" />
              <span>+ Criar Automação</span>
            </button>
          </div>
        ) : (
          automations.map((item) => {
            const isRunning = runningId === item.id;
            const nowMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
            const isWpp = item.tipo === WHATSAPP_TIPO;
            const resText = (item.ultimo_resultado || '').trim();
            // WhatsApp: "feita" = último disparo enviado sem falhas; Gmail: concluída no mês
            const isDoneMonth = isWpp
              ? /\]\s*Enviado/i.test(resText) && !/falhou/i.test(resText)
              : item.concluido_mes === nowMonth;
            const isError =
              !isDoneMonth &&
              /erro|falha|inválid|permissão|não encontrada|indisponível|desconectad|não enviada|nada para enviar/i.test(
                resText
              );
            const doneLabel = isWpp ? 'Enviada' : 'Feita no mês';
            const waitLabel = isWpp ? 'Agendada' : 'Aguardando mês';
            const linkedGroup = item.grupo
              ? groups.find(
                  (g) => g.nome.trim().toLowerCase() === item.grupo!.trim().toLowerCase()
                )
              : undefined;
            const showGroupNotice =
              linkedGroup &&
              linkedGroup.ultimo_resultado &&
              (linkedGroup.ultimo_disparo_mes === nowMonth ||
                /enviado|erro|indisponível/i.test(linkedGroup.ultimo_resultado));
            return (
              <div
                key={item.id}
                className={cn(
                  'overflow-hidden rounded-xl border transition-all',
                  item.ativo
                    ? isDoneMonth
                      ? 'border-emerald-500/35 bg-slate-900/75 shadow-[0_0_15px_rgba(16,185,129,0.12)]'
                      : isError
                        ? 'border-rose-500/40 bg-slate-900/75 shadow-[0_0_15px_rgba(244,63,94,0.12)]'
                        : 'border-amber-500/30 bg-slate-900/75 shadow-[0_0_15px_rgba(245,158,11,0.08)]'
                    : 'border-white/10 bg-black/50 opacity-70'
                )}
              >
                {/* Barra mensal de status no topo do card */}
                <div
                  title={
                    !item.ativo
                      ? 'Pausada'
                      : isDoneMonth
                        ? `Concluída no mês (${nowMonth})`
                        : isError
                          ? 'Erro na última execução'
                          : `Aguardando execução no mês (${nowMonth})`
                  }
                  className={cn(
                    'h-1.5 w-full transition-colors',
                    !item.ativo
                      ? 'bg-slate-700'
                      : isDoneMonth
                        ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]'
                        : isError
                          ? 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.8)]'
                          : 'bg-amber-400/90 shadow-[0_0_8px_rgba(251,191,36,0.5)]'
                  )}
                />
                <div className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'size-2.5 shrink-0 rounded-full',
                        !item.ativo
                          ? 'bg-slate-600'
                          : isDoneMonth
                            ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                            : isError
                              ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)]'
                              : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                      )}
                    />
                    <h3 className="text-xs font-bold text-white">{item.nome}</h3>
                  </div>

                  <span
                    className={cn(
                      'rounded-md px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                      !item.ativo
                        ? 'border border-white/10 bg-white/5 text-slate-400'
                        : isDoneMonth
                          ? 'border border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                          : isError
                            ? 'border border-rose-400/40 bg-rose-500/15 text-rose-300'
                            : 'border border-amber-400/40 bg-amber-500/15 text-amber-300'
                    )}
                  >
                    {!item.ativo
                      ? 'Pausado'
                      : isDoneMonth
                        ? doneLabel
                        : isError
                          ? 'Erro'
                          : waitLabel}
                  </span>
                </div>

                {/* Detalhes da regra */}
                <div className="mt-2 space-y-1 text-[11px] text-slate-300">
                  {isWpp ? (
                    <>
                      <div className="flex items-center gap-1.5">
                        <MessageCircle className="size-3 shrink-0 text-emerald-400" />
                        <span className="truncate">
                          Para: <strong className="text-emerald-200">{item.destinatarios || item.remetente_ou_busca}</strong>
                        </span>
                      </div>
                      {item.mensagem && (
                        <div className="line-clamp-2 rounded border border-white/5 bg-black/40 px-2 py-1 text-[10px] whitespace-pre-line text-slate-300">
                          {item.mensagem}
                        </div>
                      )}
                      {(item.anexos?.length ?? 0) > 0 && (
                        <div className="flex items-center gap-1.5 text-[10px] text-emerald-300/90">
                          <Paperclip className="size-3 shrink-0" />
                          <span className="truncate">
                            {item.anexos!.map((a) => a.nome).join(', ')}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                        <Clock className="size-3 shrink-0 text-slate-400" />
                        <span>{describeWhatsappSchedule(item)}</span>
                      </div>
                    </>
                  ) : (
                    <>
                  <div className="flex items-center gap-1.5">
                    <Mail className="size-3 shrink-0 text-cyan-400" />
                    <span className="truncate">
                      Gmail: <strong className="text-cyan-200">{item.remetente_ou_busca}</strong> ({(item.tipo_arquivo || 'pdf').toUpperCase()})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <FolderOpen className="size-3 shrink-0 text-amber-400" />
                    <span className="truncate">
                      Drive: <strong className="text-amber-200">{item.pasta_drive}</strong>
                      {item.organizar_por_ano_mes ? ' / ANO / MÊS' : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                    <Clock className="size-3 shrink-0 text-slate-400" />
                    <span>
                      {item.frequencia === 'hora_em_hora'
                        ? 'Executa de hora em hora'
                        : `Diariamente às ${item.horario}`}
                    </span>
                  </div>
                    </>
                  )}
                  {item.senha_anexo && (
                    <div className="flex items-center gap-1.5 text-[10px] text-cyan-300/90">
                      <KeyRound className="size-3 shrink-0 text-cyan-400" />
                      <span>
                        Desbloqueio automático de PDF ativo (Senha: <strong>{item.senha_anexo}</strong>)
                      </span>
                    </div>
                  )}
                  {item.filtro_conteudo_pdf && (
                    <div className="text-[10px] text-cyan-200/80">
                      Filtro PDF: <strong>{item.filtro_conteudo_pdf}</strong>
                    </div>
                  )}
                  {item.grupo && (
                    <div className="flex items-center gap-2 pt-0.5 text-[10px]">
                      <span className="rounded border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-200">
                        Grupo: {item.grupo}
                      </span>
                    </div>
                  )}
                </div>

                {/* Só exibe resultado quando a automação foi concluída no mês ou deu erro */}
                {(isDoneMonth || isError) && resText && (
                  <div
                    className={cn(
                      'mt-2 rounded-lg border px-2.5 py-1.5 text-[10px]',
                      isDoneMonth
                        ? 'border-emerald-500/25 bg-emerald-950/25 text-emerald-200/90'
                        : 'border-rose-500/35 bg-rose-950/35 text-rose-200'
                    )}
                  >
                    {resText}
                  </div>
                )}

                {runFeedback?.id === item.id && !resText.includes(runFeedback.msg) && (
                  <div
                    className={cn(
                      'mt-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]',
                      runFeedback.ok
                        ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200'
                        : 'border-rose-500/35 bg-rose-950/35 text-rose-200'
                    )}
                  >
                    {runFeedback.msg}
                  </div>
                )}

                {/* Status de disparo do grupo (WhatsApp e E-mail) */}
                {showGroupNotice && (
                  <div className="mt-1.5 rounded-lg border border-cyan-500/20 bg-cyan-950/25 px-2.5 py-1.5 text-[10px] text-cyan-200/90">
                    <strong>Aviso ({linkedGroup.nome}):</strong> {linkedGroup.ultimo_resultado}
                  </div>
                )}

                {/* Ações */}
                <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => handleRunNow(item)}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1 font-mono text-[10px] font-bold text-cyan-200 transition hover:bg-cyan-500/30 disabled:opacity-50"
                  >
                    <Play className={cn('size-3', isRunning ? 'animate-spin' : '')} />
                    <span>
                      {isRunning ? (isWpp ? 'Enviando...' : 'Executando...') : isWpp ? 'Enviar agora' : 'Executar agora'}
                    </span>
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(item)}
                      title={item.ativo ? 'Pausar automação' : 'Ativar automação'}
                      className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 transition hover:border-cyan-400/40 hover:text-cyan-200"
                    >
                      {item.ativo ? <Pause className="size-3" /> : <Play className="size-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(item)}
                      title="Editar automação"
                      className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 transition hover:border-cyan-400/40 hover:text-cyan-200"
                    >
                      <Pencil className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      title="Excluir automação"
                      className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-400 transition hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      )}
    </aside>
  );
}
