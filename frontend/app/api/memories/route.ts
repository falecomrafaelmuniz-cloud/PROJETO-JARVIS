import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export interface JarvisMemoryItem {
  id: string;
  numero: string;
  dataUtc: string;
  texto: string;
}

function getRepoRoot(): string {
  if (fs.existsSync(path.join(process.cwd(), 'backend'))) {
    return process.cwd();
  }
  return path.resolve(process.cwd(), '..');
}

function getMemoriesFilePath(): string {
  return path.join(getRepoRoot(), 'Memorias_do_Jarvis.txt');
}

function parseMemories(raw: string): JarvisMemoryItem[] {
  const blocks = raw
    .split(/\n-{20,}\s*\n?/)
    .map((b) => b.trim())
    .filter(Boolean);

  const items: JarvisMemoryItem[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const lines = block.split(/\r?\n/);

    let numero = String(i + 1).padStart(4, '0');
    let dataUtc = '';
    let id = `mem-${i + 1}`;
    const bodyLines: string[] = [];

    for (const line of lines) {
      const memMatch = line.match(/^Memória\s+(\S+)/i);
      if (memMatch) {
        numero = memMatch[1].trim();
        continue;
      }
      const dateMatch = line.match(/^Data de gravação \(UTC\):\s*(.+)$/i);
      if (dateMatch) {
        dataUtc = dateMatch[1].trim();
        continue;
      }
      const idMatch = line.match(/^ID local:\s*(.+)$/i);
      if (idMatch) {
        id = idMatch[1].trim();
        continue;
      }
      bodyLines.push(line);
    }

    const texto = bodyLines.join('\n').trim();
    if (texto) {
      items.push({ id, numero, dataUtc, texto });
    }
  }

  return items.reverse();
}

function serializeMemories(itemsNewestFirst: JarvisMemoryItem[]): string {
  const chronological = [...itemsNewestFirst].reverse();
  return chronological
    .map(
      (m) =>
        `Memória ${m.numero}\nData de gravação (UTC): ${m.dataUtc || new Date().toISOString()}\nID local: ${m.id}\n\n${m.texto}\n\n----------------------------------------`
    )
    .join('\n\n');
}

export async function GET() {
  try {
    const filePath = getMemoriesFilePath();
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ ok: true, memories: [], total: 0 });
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const memories = parseMemories(raw);
    return NextResponse.json({ ok: true, memories, total: memories.length });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Erro ao ler memórias.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const texto = String(body?.texto || '').trim();
    if (!texto) {
      return NextResponse.json({ ok: false, error: 'Texto da memória obrigatório.' }, { status: 400 });
    }

    const filePath = getMemoriesFilePath();
    const existing = fs.existsSync(filePath)
      ? parseMemories(fs.readFileSync(filePath, 'utf-8'))
      : [];

    const maxNum = existing.reduce((acc, m) => {
      const n = parseInt(m.numero, 10);
      return Number.isFinite(n) && n > acc ? n : acc;
    }, 0);

    const newItem: JarvisMemoryItem = {
      id: crypto.randomUUID(),
      numero: String(maxNum + 1).padStart(4, '0'),
      dataUtc: new Date().toISOString(),
      texto,
    };

    const next = [newItem, ...existing];
    fs.writeFileSync(filePath, serializeMemories(next) + '\n', 'utf-8');

    return NextResponse.json({ ok: true, memory: newItem, memories: next, total: next.length });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Erro ao salvar memória.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ ok: false, error: 'ID não informado.' }, { status: 400 });
    }

    const filePath = getMemoriesFilePath();
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ ok: true, memories: [], total: 0 });
    }

    const existing = parseMemories(fs.readFileSync(filePath, 'utf-8'));
    const next = existing.filter((m) => m.id !== id);
    fs.writeFileSync(filePath, next.length > 0 ? serializeMemories(next) + '\n' : '', 'utf-8');

    return NextResponse.json({ ok: true, memories: next, total: next.length });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Erro ao apagar memória.' },
      { status: 500 }
    );
  }
}
