import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { ensureLocalRequest } from '@/lib/local-api-guard';

const execFileAsync = promisify(execFile);

export const revalidate = 0;

interface PowerConfig {
  global_hotkey_enabled: boolean;
  global_hotkey: string;
  wake_word_only: boolean;
  wake_words: string[];
  uia_fast_click: boolean;
  telegram_enabled: boolean;
  telegram_bot_token: string;
  telegram_allowed_chat_id: string;
}

interface RoutineItem {
  id: string;
  nome: string;
  descricao: string;
  acoes: { tipo: string; valor: string }[];
}

const DEFAULT_CONFIG: PowerConfig = {
  global_hotkey_enabled: true,
  global_hotkey: 'Alt+Space',
  wake_word_only: false,
  wake_words: ['jarvis', 'ei jarvis', 'ok jarvis', 'fala jarvis'],
  uia_fast_click: true,
  telegram_enabled: false,
  telegram_bot_token: '',
  telegram_allowed_chat_id: '',
};

const DEFAULT_ROTINAS: RoutineItem[] = [
  {
    id: 'modo-trabalho',
    nome: 'Modo Trabalho',
    descricao: 'Abre Gmail, Google Calendar, organiza os painéis e verifica lembretes.',
    acoes: [
      { tipo: 'abrir_site', valor: 'https://mail.google.com' },
      { tipo: 'abrir_site', valor: 'https://calendar.google.com' },
      { tipo: 'hud_organizar', valor: 'lado_a_lado' },
      { tipo: 'volume', valor: '45' },
    ],
  },
  {
    id: 'modo-foco',
    nome: 'Modo Foco',
    descricao: 'Ativa o Modo Orb compacto, reduz o volume e silencia distrações.',
    acoes: [
      { tipo: 'hud_orb', valor: 'true' },
      { tipo: 'volume', valor: '20' },
    ],
  },
  {
    id: 'encerrar-dia',
    nome: 'Encerrar o Dia',
    descricao: 'Minimiza janelas abertas e restaura o layout padrão do Jarvis.',
    acoes: [
      { tipo: 'hud_reset', valor: 'padrao' },
      { tipo: 'minimizar_tudo', valor: 'desktop' },
    ],
  },
];

function getBackendDir(): string {
  return path.resolve(process.cwd(), '..', 'backend');
}

function getConfigPath(): string {
  return path.join(getBackendDir(), 'jarvis_power_config.json');
}

function getRotinasPath(): string {
  return path.join(getBackendDir(), 'jarvis_rotinas.json');
}

function readPowerConfig(): PowerConfig {
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      return { ...DEFAULT_CONFIG, ...parsed };
    }
  } catch {
    // fallback
  }
  return { ...DEFAULT_CONFIG };
}

function readRotinas(): RoutineItem[] {
  try {
    const p = getRotinasPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // fallback
  }
  fs.writeFileSync(getRotinasPath(), JSON.stringify(DEFAULT_ROTINAS, null, 2), 'utf8');
  return DEFAULT_ROTINAS;
}

export async function GET(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  const config = readPowerConfig();
  const rotinas = readRotinas();
  return NextResponse.json({
    status: 'ok',
    config: {
      ...config,
      telegram_bot_token_masked: config.telegram_bot_token
        ? `${config.telegram_bot_token.slice(0, 6)}...${config.telegram_bot_token.slice(-4)}`
        : '',
    },
    rotinas,
  });
}

export async function POST(request: Request) {
  const denied = ensureLocalRequest(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    const action = String(body?.action || 'save_config');
    const backendDir = getBackendDir();
    const pythonExe = path.resolve(process.cwd(), '..', '.venv', 'Scripts', 'python.exe');

    if (action === 'save_config') {
      const current = readPowerConfig();
      const incoming = (body?.config || {}) as Partial<PowerConfig>;
      const next: PowerConfig = {
        ...current,
        ...incoming,
        telegram_bot_token:
          incoming.telegram_bot_token !== undefined
            ? String(incoming.telegram_bot_token).trim()
            : current.telegram_bot_token,
        telegram_allowed_chat_id:
          incoming.telegram_allowed_chat_id !== undefined
            ? String(incoming.telegram_allowed_chat_id).trim()
            : current.telegram_allowed_chat_id,
      };
      fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
      return NextResponse.json({ status: 'ok', config: next });
    }

    if (action === 'save_routine') {
      const rotina = body?.rotina as RoutineItem | undefined;
      if (!rotina?.nome?.trim()) {
        return NextResponse.json({ status: 'error', message: 'Nome da rotina é obrigatório.' }, { status: 400 });
      }
      const rotinas = readRotinas();
      const id =
        rotina.id ||
        rotina.nome
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
      const idx = rotinas.findIndex((r) => r.id === id);
      const item: RoutineItem = {
        id,
        nome: rotina.nome.trim(),
        descricao: String(rotina.descricao || 'Rotina personalizada em paralelo'),
        acoes: Array.isArray(rotina.acoes) ? rotina.acoes : [],
      };
      if (idx >= 0) rotinas[idx] = item;
      else rotinas.push(item);
      fs.writeFileSync(getRotinasPath(), JSON.stringify(rotinas, null, 2), 'utf8');
      return NextResponse.json({ status: 'ok', rotinas });
    }

    if (action === 'delete_routine') {
      const id = String(body?.id || '');
      const rotinas = readRotinas().filter((r) => r.id !== id);
      fs.writeFileSync(getRotinasPath(), JSON.stringify(rotinas, null, 2), 'utf8');
      return NextResponse.json({ status: 'ok', rotinas });
    }

    if (action === 'search_files') {
      const termo = String(body?.termo || '').trim();
      const inside = Boolean(body?.dentro_do_arquivo);
      if (!termo) {
        return NextResponse.json({ status: 'ok', resultados: [] });
      }
      const pyScript = `
import json, sys
sys.path.insert(0, ${JSON.stringify(backendDir)})
from jarvis_power_tools import buscar_arquivos_ou_conteudo_pc
res = buscar_arquivos_ou_conteudo_pc(${JSON.stringify(termo)}, dentro_do_arquivo=${inside ? 'True' : 'False'}, limite=12)
print(json.dumps(res, ensure_ascii=False))
`;
      const { stdout } = await execFileAsync(pythonExe, ['-c', pyScript], { timeout: 15_000 });
      const parsed = JSON.parse(stdout.trim());
      return NextResponse.json({ status: 'ok', ...parsed });
    }

    if (action === 'open_file') {
      const caminho = String(body?.caminho || '').trim();
      if (!caminho || !fs.existsSync(caminho)) {
        return NextResponse.json({ status: 'error', message: 'Arquivo não encontrado.' }, { status: 404 });
      }
      await execFileAsync('cmd.exe', ['/c', 'start', '', caminho], { timeout: 5_000 });
      return NextResponse.json({ status: 'ok' });
    }

    if (action === 'test_telegram') {
      const pyScript = `
import asyncio, sys
sys.path.insert(0, ${JSON.stringify(backendDir)})
from jarvis_power_tools import enviar_mensagem_telegram
print(asyncio.run(enviar_mensagem_telegram("JARVIS Power Hub: Ponte remota conectada com sucesso!")))
`;
      const { stdout } = await execFileAsync(pythonExe, ['-c', pyScript], { timeout: 12_000 });
      return NextResponse.json({ status: 'ok', message: stdout.trim() });
    }

    if (action === 'send_whatsapp') {
      const destinatario = String(body?.destinatario || '').trim();
      const mensagem = String(body?.mensagem || '').trim();
      if (!destinatario || !mensagem) {
        return NextResponse.json(
          { status: 'error', message: 'Informe contato/número e mensagem.' },
          { status: 400 }
        );
      }
      const pyScript = `
import sys
sys.path.insert(0, ${JSON.stringify(backendDir)})
from jarvis_power_tools import enviar_whatsapp_automatico
print(enviar_whatsapp_automatico(${JSON.stringify(destinatario)}, ${JSON.stringify(mensagem)}, True))
`;
      const { stdout } = await execFileAsync(pythonExe, ['-c', pyScript], { timeout: 20_000 });
      return NextResponse.json({ status: 'ok', message: stdout.trim() });
    }

    return NextResponse.json({ status: 'error', message: 'Ação desconhecida.' }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      {
        status: 'error',
        message: error instanceof Error ? error.message : 'Erro no Power Hub.',
      },
      { status: 500 }
    );
  }
}
