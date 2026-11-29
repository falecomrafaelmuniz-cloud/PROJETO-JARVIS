import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import os from 'os';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export interface RealDataSourceItem {
  id: string;
  name: string;
  category: 'financas' | 'produtividade' | 'comunicacao' | 'sistema';
  description: string;
  status: 'connected' | 'attention' | 'disconnected';
  toolsCount: number;
  voiceExample: string;
  tags: string[];
  docHelp: string;
  lastSync: string;
  actionChips: string[];
  speechChips: string[];
}

export interface RealEngineItem {
  id: string;
  name: string;
  source: string;
  status: 'ativo' | 'desativado';
}

function getRepoRoot(): string {
  if (fs.existsSync(path.join(process.cwd(), 'backend'))) {
    return process.cwd();
  }
  return path.resolve(process.cwd(), '..');
}

function checkGoogleWorkspaceStatus(root: string): {
  connected: boolean;
  hasCredentials: boolean;
  reason: string;
} {
  const tokenCandidates = [
    path.join(root, 'backend', 'token.json'),
    path.join(root, 'token.json'),
  ];
  const credCandidates = [
    path.join(root, 'backend', 'credentials.json'),
    path.join(root, 'credentials.json'),
  ];

  const hasCredentials = credCandidates.some((p) => fs.existsSync(p));
  const tokenPath = tokenCandidates.find((p) => fs.existsSync(p));

  if (!tokenPath) {
    return {
      connected: false,
      hasCredentials,
      reason: hasCredentials
        ? 'Credenciais encontradas, mas falta autorizar sua conta Google. Execute autorizar_google.bat na pasta do Jarvis.'
        : 'Não conectado neste computador. Adicione credentials.json e execute autorizar_google.bat para vincular sua conta Google.',
    };
  }

  try {
    const raw = fs.readFileSync(tokenPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.token || parsed.refresh_token)) {
      return {
        connected: true,
        hasCredentials,
        reason: 'Conectado localmente via OAuth Google (token.json ativo).',
      };
    }
    return {
      connected: false,
      hasCredentials,
      reason: 'Arquivo token.json incompleto. Execute autorizar_google.bat para renovar a autorização.',
    };
  } catch {
    return {
      connected: false,
      hasCredentials,
      reason: 'Não foi possível ler o token.json local. Execute autorizar_google.bat para reautorizar.',
    };
  }
}

async function checkWhatsAppStatus(): Promise<{
  connected: boolean;
  hasSavedSession: boolean;
  reason: string;
}> {
  const authDir = path.join(process.env.LOCALAPPDATA || os.homedir(), 'Jarvis', 'whatsapp_auth');
  const hasSavedSession = fs.existsSync(path.join(authDir, 'creds.json'));

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch('http://127.0.0.1:3011/status', {
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (data?.connected) {
        return {
          connected: true,
          hasSavedSession: true,
          reason: 'WhatsApp conectado e pronto para ler e enviar mensagens em segundo plano.',
        };
      }
      return {
        connected: false,
        hasSavedSession,
        reason: 'Ponte WhatsApp online, aguardando leitura do QR Code no painel WhatsApp do HUD.',
      };
    }
  } catch {
    // Bridge offline
  }

  if (hasSavedSession) {
    return {
      connected: false,
      hasSavedSession: true,
      reason: 'Sessão salva encontrada neste computador. Abra o painel WhatsApp no HUD para reconectar.',
    };
  }

  return {
    connected: false,
    hasSavedSession: false,
    reason: 'Não conectado. Abra o painel WhatsApp no HUD e escaneie o QR Code com seu celular.',
  };
}

function checkTelegramStatus(root: string): { connected: boolean; reason: string } {
  const cfgPath = path.join(root, 'backend', 'jarvis_power_config.json');
  if (!fs.existsSync(cfgPath)) {
    return {
      connected: false,
      reason: 'Não configurado. Ative e informe o token do seu bot no painel Power Hub.',
    };
  }
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    if (cfg?.telegram_enabled && String(cfg?.telegram_bot_token || '').trim().length > 0) {
      return {
        connected: true,
        reason: 'Bot do Telegram ativo e configurado localmente no Power Hub.',
      };
    }
  } catch {
    // ignore
  }
  return {
    connected: false,
    reason: 'Não configurado. Ative e informe o token do seu bot no painel Power Hub.',
  };
}

export async function GET() {
  const root = getRepoRoot();
  const google = checkGoogleWorkspaceStatus(root);
  const whatsapp = await checkWhatsAppStatus();
  const telegram = checkTelegramStatus(root);

  const googleStatus = google.connected ? 'connected' : 'disconnected';
  const googleLastSync = google.connected ? 'Conectado · OAuth local' : 'Não conectado';

  const sources: RealDataSourceItem[] = [
    {
      id: 'gdrive',
      name: 'Google Drive',
      category: 'produtividade',
      description: 'Busca, leitura e abertura de documentos, planilhas e pastas no seu Google Drive.',
      status: googleStatus,
      toolsCount: 4,
      voiceExample: 'Jarvis, encontre a planilha financeira no meu Google Drive.',
      tags: ['Arquivos', 'Nuvem', 'Planilhas', 'Docs'],
      docHelp: google.reason,
      lastSync: googleLastSync,
      actionChips: ['buscar', 'abrir', 'planilhas', 'documentos'],
      speechChips: ['"Abra o arquivo de metas no Drive."', '"Busque o PDF do contrato no Drive."'],
    },
    {
      id: 'gmail',
      name: 'Gmail',
      category: 'comunicacao',
      description: 'Leitura de e-mails prioritários, envio de mensagens com anexos e monitoramento.',
      status: googleStatus,
      toolsCount: 4,
      voiceExample: 'Jarvis, leia meus últimos e-mails.',
      tags: ['E-mails', 'Caixa de Entrada', 'Envio', 'Alertas'],
      docHelp: google.reason,
      lastSync: googleLastSync,
      actionChips: ['novos e-mails', 'resumo', 'enviar e-mail'],
      speechChips: ['"Recebi algum e-mail importante?"', '"Envie um e-mail para..."'],
    },
    {
      id: 'gcalendar',
      name: 'Google Agenda',
      category: 'produtividade',
      description: 'Consulta e criação de compromissos, reuniões e lembretes com horário.',
      status: googleStatus,
      toolsCount: 4,
      voiceExample: 'Jarvis, quais são meus compromissos para hoje?',
      tags: ['Agenda', 'Reuniões', 'Horários', 'Eventos'],
      docHelp: google.reason,
      lastSync: googleLastSync,
      actionChips: ['hoje', 'amanhã', 'criar evento'],
      speechChips: ['"O que tenho na agenda hoje?"', '"Marque uma reunião amanhã às 15h."'],
    },
    {
      id: 'googlecontatos',
      name: 'Google Contatos',
      category: 'comunicacao',
      description: 'Consulta de telefones e e-mails salvos na sua agenda de contatos Google.',
      status: googleStatus,
      toolsCount: 2,
      voiceExample: 'Jarvis, qual o telefone de contato do Paulo?',
      tags: ['Pessoas', 'Telefones', 'Contatos', 'E-mails'],
      docHelp: google.reason,
      lastSync: googleLastSync,
      actionChips: ['buscar contato', 'telefone', 'e-mail'],
      speechChips: ['"Encontre o número do João."', '"Qual o e-mail de contato da clínica?"'],
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp',
      category: 'comunicacao',
      description: 'Leitura de conversas e envio de mensagens em segundo plano via ponte local.',
      status: whatsapp.connected ? 'connected' : 'disconnected',
      toolsCount: 4,
      voiceExample: 'Jarvis, leia minhas últimas mensagens do WhatsApp.',
      tags: ['Mensagens', 'Conversas', 'Contatos', 'Ponte Local'],
      docHelp: whatsapp.reason,
      lastSync: whatsapp.connected ? 'Conectado · Pareado' : 'Aguardando conexão',
      actionChips: ['mensagens', 'enviar', 'conversas'],
      speechChips: ['"Tem mensagem nova no WhatsApp?"', '"Mande um WhatsApp para..."'],
    },
    {
      id: 'telegram',
      name: 'Telegram Bot',
      category: 'comunicacao',
      description: 'Controle remoto do Jarvis e recebimento de alertas diretamente pelo seu Telegram.',
      status: telegram.connected ? 'connected' : 'disconnected',
      toolsCount: 2,
      voiceExample: 'Jarvis, envie o resumo no meu Telegram.',
      tags: ['Telegram', 'Remoto', 'Bot', 'Alertas'],
      docHelp: telegram.reason,
      lastSync: telegram.connected ? 'Conectado · Power Hub' : 'Não configurado',
      actionChips: ['status', 'enviar alerta', 'power hub'],
      speechChips: ['"Mande essa informação no meu Telegram."'],
    },
    {
      id: 'workspace',
      name: 'Arquivos & Notebooks',
      category: 'produtividade',
      description: 'Central local de documentos, PDFs, imagens e cadernos temáticos para análise com IA.',
      status: 'connected',
      toolsCount: 4,
      voiceExample: 'Jarvis, analise o arquivo que enviei no workspace.',
      tags: ['PDFs', 'Documentos', 'Notebooks', 'Local'],
      docHelp: 'Recurso local ativo. Todos os arquivos ficam salvos apenas no seu computador.',
      lastSync: 'Ativo · Armazenamento local',
      actionChips: ['analisar', 'notebooks', 'upload'],
      speechChips: ['"Resuma o documento do meu notebook."', '"Abra a central de arquivos."'],
    },
    {
      id: 'powerhub',
      name: 'Automação Windows',
      category: 'sistema',
      description: 'Controle nativo de aplicativos, janelas, cliques, Office, arquivos e rotinas no PC.',
      status: 'connected',
      toolsCount: 10,
      voiceExample: 'Jarvis, abra o Excel e crie uma planilha.',
      tags: ['Windows', 'Apps', 'Rotinas', 'Office'],
      docHelp: 'Motor local de automação ativo no seu computador.',
      lastSync: 'Ativo · Local',
      actionChips: ['abrir app', 'rotinas', 'buscar arquivo'],
      speechChips: ['"Abra o Chrome."', '"Execute minha rotina da manhã."'],
    },
    {
      id: 'browser',
      name: 'Navegador & Web',
      category: 'produtividade',
      description: 'Pesquisa na internet, navegação em abas do Chrome e controle de mídia/YouTube.',
      status: 'connected',
      toolsCount: 6,
      voiceExample: 'Jarvis, pesquise as notícias de hoje no navegador.',
      tags: ['Chrome', 'Pesquisa', 'YouTube', 'Abas'],
      docHelp: 'Motor de navegador local ativo e pronto para uso.',
      lastSync: 'Ativo · Local',
      actionChips: ['pesquisar', 'abrir site', 'controlar aba'],
      speechChips: ['"Pesquise a previsão do tempo."', '"Pule o anúncio no YouTube."'],
    },
    {
      id: 'quant',
      name: 'Mercado Financeiro (Quant)',
      category: 'financas',
      description: 'Painel de cotações, ativos e acompanhamento de mercado integrado ao HUD.',
      status: 'connected',
      toolsCount: 3,
      voiceExample: 'Jarvis, abra o painel Quant para acompanhar o mercado.',
      tags: ['Cotações', 'Mercado', 'Ativos', 'Quant'],
      docHelp: 'Módulo financeiro integrado ao HUD e salvo localmente.',
      lastSync: 'Ativo · HUD',
      actionChips: ['cotações', 'abrir quant', 'ativos'],
      speechChips: ['"Abra o painel financeiro."'],
    },
  ];

  const engines: RealEngineItem[] = [
    {
      id: 'google-workspace',
      name: 'google_workspace',
      source: 'Drive, Gmail, Agenda e Contatos (OAuth local)',
      status: google.connected ? 'ativo' : 'desativado',
    },
    {
      id: 'whatsapp-bridge',
      name: 'whatsapp_bridge',
      source: 'Ponte local Baileys (127.0.0.1:3011)',
      status: whatsapp.connected ? 'ativo' : 'desativado',
    },
    {
      id: 'windows-power-tools',
      name: 'windows_power_tools',
      source: 'Automação nativa Windows, Office e Rotinas',
      status: 'ativo',
    },
    {
      id: 'jarvis-browser',
      name: 'jarvis_browser',
      source: 'Controle de navegador Chrome e pesquisa web',
      status: 'ativo',
    },
  ];

  return NextResponse.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    sources,
    engines,
  });
}
