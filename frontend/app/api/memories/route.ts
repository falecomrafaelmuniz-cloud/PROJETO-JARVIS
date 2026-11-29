import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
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

interface RawMemoryBlock {
  id: string;
  numero: string;
  dataUtc: string;
  paragraphs: string[];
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

async function syncChroma(action: 'upsert' | 'delete' | 'pull' | 'push', docId?: string, text?: string): Promise<void> {
  const root = getRepoRoot();
  const pythonExe = path.join(root, '.venv', 'Scripts', 'python.exe');
  const scriptPath = path.join(root, 'backend', 'sync_memoria_chroma.py');
  if (!fs.existsSync(pythonExe) || !fs.existsSync(scriptPath)) return;

  const args = docId ? [scriptPath, action, docId] : [scriptPath, action];

  await new Promise<void>((resolve) => {
    const child = execFile(
      pythonExe,
      args,
      { cwd: root, timeout: 20_000 },
      () => resolve()
    );
    if (action === 'upsert' && text && child.stdin) {
      child.stdin.write(text, 'utf-8');
      child.stdin.end();
    }
  });
}

function parseRawBlocks(raw: string): RawMemoryBlock[] {
  const blocks = raw
    .split(/\n-{20,}\s*\n?/)
    .map((b) => b.trim())
    .filter(Boolean);

  const parsed: RawMemoryBlock[] = [];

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

    const bodyText = bodyLines.join('\n').trim();
    if (!bodyText) continue;

    const paragraphs = bodyText
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (paragraphs.length > 0) {
      parsed.push({ id, numero, dataUtc, paragraphs });
    }
  }

  return parsed;
}

function flattenForUi(rawBlocks: RawMemoryBlock[]): JarvisMemoryItem[] {
  const items: JarvisMemoryItem[] = [];
  let seq = 1;

  for (const block of rawBlocks) {
    if (block.paragraphs.length === 1) {
      items.push({
        id: block.id,
        numero: String(seq++).padStart(3, '0'),
        dataUtc: block.dataUtc,
        texto: block.paragraphs[0],
      });
    } else {
      block.paragraphs.forEach((p, idx) => {
        items.push({
          id: `${block.id}::${idx}`,
          numero: String(seq++).padStart(3, '0'),
          dataUtc: block.dataUtc,
          texto: p,
        });
      });
    }
  }

  return items.reverse();
}

function serializeBlocks(rawBlocks: RawMemoryBlock[]): string {
  return rawBlocks
    .filter((b) => b.paragraphs.length > 0)
    .map(
      (b) =>
        `Memória ${b.numero}\nData de gravação (UTC): ${b.dataUtc || new Date().toISOString()}\nID local: ${b.id}\n\n${b.paragraphs.join('\n\n')}\n\n----------------------------------------`
    )
    .join('\n\n');
}

export async function GET() {
  try {
    await syncChroma('pull');
    const filePath = getMemoriesFilePath();
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ ok: true, memories: [], total: 0 });
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const blocks = parseRawBlocks(raw);
    const memories = flattenForUi(blocks);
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
    const blocks = fs.existsSync(filePath)
      ? parseRawBlocks(fs.readFileSync(filePath, 'utf-8'))
      : [];

    const maxNum = blocks.reduce((acc, m) => {
      const n = parseInt(m.numero, 10);
      return Number.isFinite(n) && n > acc ? n : acc;
    }, 0);

    const newId = crypto.randomUUID();
    blocks.push({
      id: newId,
      numero: String(maxNum + 1).padStart(4, '0'),
      dataUtc: new Date().toISOString(),
      paragraphs: [texto],
    });

    fs.writeFileSync(filePath, serializeBlocks(blocks) + '\n', 'utf-8');
    await syncChroma('upsert', newId, texto);
    await syncChroma('push');
    const memories = flattenForUi(blocks);

    return NextResponse.json({ ok: true, memories, total: memories.length });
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

    const blocks = parseRawBlocks(fs.readFileSync(filePath, 'utf-8'));
    const [baseId, subIdxStr] = id.split('::');
    const subIdx = subIdxStr !== undefined ? parseInt(subIdxStr, 10) : null;

    const nextBlocks = blocks
      .map((b) => {
        if (b.id !== baseId) return b;
        if (subIdx === null || Number.isNaN(subIdx)) {
          return { ...b, paragraphs: [] };
        }
        return {
          ...b,
          paragraphs: b.paragraphs.filter((_, idx) => idx !== subIdx),
        };
      })
      .filter((b) => b.paragraphs.length > 0);

    const serialized = serializeBlocks(nextBlocks);
    fs.writeFileSync(filePath, serialized ? serialized + '\n' : '', 'utf-8');

    const remainingBlock = nextBlocks.find((b) => b.id === baseId);
    if (remainingBlock && remainingBlock.paragraphs.length > 0) {
      await syncChroma('upsert', baseId, remainingBlock.paragraphs.join('\n\n'));
    } else {
      await syncChroma('delete', baseId);
    }
    await syncChroma('push');

    const memories = flattenForUi(nextBlocks);
    return NextResponse.json({ ok: true, memories, total: memories.length });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Erro ao apagar memória.' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const id = String(body?.id || '').trim();
    const texto = String(body?.texto || '').trim();
    if (!id || !texto) {
      return NextResponse.json({ ok: false, error: 'ID e texto obrigatórios.' }, { status: 400 });
    }

    const filePath = getMemoriesFilePath();
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ ok: false, error: 'Arquivo de memórias não encontrado.' }, { status: 404 });
    }

    const blocks = parseRawBlocks(fs.readFileSync(filePath, 'utf-8'));
    const [baseId, subIdxStr] = id.split('::');
    const subIdx = subIdxStr !== undefined ? parseInt(subIdxStr, 10) : 0;

    let updated = false;
    const nextBlocks = blocks.map((b) => {
      if (b.id !== baseId) return b;
      const nextParagraphs = [...b.paragraphs];
      const targetIdx = Number.isNaN(subIdx) ? 0 : subIdx;
      if (targetIdx >= 0 && targetIdx < nextParagraphs.length) {
        nextParagraphs[targetIdx] = texto;
        updated = true;
      }
      return { ...b, paragraphs: nextParagraphs };
    });

    if (!updated) {
      return NextResponse.json({ ok: false, error: 'Memória não encontrada.' }, { status: 404 });
    }

    const serialized = serializeBlocks(nextBlocks);
    fs.writeFileSync(filePath, serialized ? serialized + '\n' : '', 'utf-8');

    const remainingBlock = nextBlocks.find((b) => b.id === baseId);
    if (remainingBlock && remainingBlock.paragraphs.length > 0) {
      await syncChroma('upsert', baseId, remainingBlock.paragraphs.join('\n\n'));
    } else {
      await syncChroma('delete', baseId);
    }
    await syncChroma('push');

    const memories = flattenForUi(nextBlocks);
    return NextResponse.json({ ok: true, memories, total: memories.length });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Erro ao editar memória.' },
      { status: 500 }
    );
  }
}
