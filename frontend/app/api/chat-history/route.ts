import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { ensureLocalRequest } from '@/lib/local-api-guard';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MAX_HISTORY_ITEMS = 200;

export interface ChatHistoryEntry {
  id: string;
  role: 'user' | 'assistant' | 'specialist';
  text: string;
  timestamp: number;
  agentId?: string;
  agentName?: string;
  cor?: string;
  modoEfetivo?: string;
  modeloUsado?: string;
  cadeia?: string[];
  attachments?: Array<{ id: string; name: string; isImage: boolean }>;
}

function getHistoryPath(): string {
  const backendDir = path.resolve(process.cwd(), '..', 'backend');
  if (!fs.existsSync(backendDir)) {
    fs.mkdirSync(backendDir, { recursive: true });
  }
  return path.join(backendDir, 'historico_chat_jarvis.json');
}

function readHistory(): ChatHistoryEntry[] {
  const filePath = getHistoryPath();
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return Array.isArray(raw) ? (raw as ChatHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeHistory(items: ChatHistoryEntry[]): void {
  const filePath = getHistoryPath();
  const trimmed = items.slice(-MAX_HISTORY_ITEMS);
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

export async function GET(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  return NextResponse.json({ ok: true, items: readHistory() });
}

export async function POST(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as Partial<ChatHistoryEntry>;
    const id = String(body.id || '').trim();
    const text = String(body.text || '').trim();
    const role = body.role;
    if (!id || (!text && (!body.attachments || body.attachments.length === 0))) {
      return NextResponse.json({ ok: false, error: 'Entrada de histórico inválida.' }, { status: 400 });
    }
    if (role !== 'user' && role !== 'assistant' && role !== 'specialist') {
      return NextResponse.json({ ok: false, error: 'Role inválida.' }, { status: 400 });
    }

    const list = readHistory();
    const entry: ChatHistoryEntry = {
      id,
      role,
      text,
      timestamp: typeof body.timestamp === 'number' ? body.timestamp : Date.now(),
      agentId: body.agentId,
      agentName: body.agentName,
      cor: body.cor,
      modoEfetivo: body.modoEfetivo,
      modeloUsado: body.modeloUsado,
      cadeia: Array.isArray(body.cadeia) ? body.cadeia : undefined,
      attachments: Array.isArray(body.attachments) ? body.attachments : undefined,
    };

    const existingIdx = list.findIndex((item) => item.id === id);
    if (existingIdx !== -1) {
      list[existingIdx] = entry;
    } else {
      list.push(entry);
    }

    list.sort((a, b) => a.timestamp - b.timestamp);
    writeHistory(list);
    return NextResponse.json({ ok: true, total: Math.min(list.length, MAX_HISTORY_ITEMS) });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro ao gravar histórico' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    writeHistory([]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro ao limpar histórico' },
      { status: 500 }
    );
  }
}
