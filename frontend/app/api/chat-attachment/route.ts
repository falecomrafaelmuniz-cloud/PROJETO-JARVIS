import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';

export const revalidate = 0;

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

export interface SavedChatAttachment {
  id: string;
  nome: string;
  caminho: string;
  mimeType: string;
  tamanho: number;
  ehImagem: boolean;
}

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const entries = formData.getAll('files');
    if (!entries || entries.length === 0) {
      return NextResponse.json({ files: [] });
    }

    const uploadDir = path.join(os.tmpdir(), 'jarvis-chat-attachments');
    await mkdir(uploadDir, { recursive: true });

    const savedFiles: SavedChatAttachment[] = [];

    for (const entry of entries) {
      if (!(entry instanceof File)) continue;

      if (entry.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json(
          {
            error: `O arquivo "${entry.name}" excede o limite de 25 MB (${Math.round(entry.size / (1024 * 1024))} MB).`,
          },
          { status: 400 }
        );
      }

      const baseName = path.basename(entry.name || 'arquivo');
      const safeName = baseName.replace(/[^a-zA-Z0-9._\-() ]+/g, '_').trim() || 'arquivo';
      const uniqueId = randomUUID().slice(0, 8);
      const targetPath = path.join(uploadDir, `${uniqueId}-${safeName}`);
      const arrayBuffer = await entry.arrayBuffer();
      await writeFile(targetPath, Buffer.from(arrayBuffer));

      const ext = path.extname(safeName).toLowerCase();
      const mimeType = entry.type || 'application/octet-stream';
      const ehImagem = mimeType.startsWith('image/') || IMAGE_EXTENSIONS.has(ext);

      savedFiles.push({
        id: `chat-${uniqueId}`,
        nome: safeName,
        caminho: targetPath,
        mimeType,
        tamanho: entry.size,
        ehImagem,
      });
    }

    return NextResponse.json({ files: savedFiles });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha ao salvar anexo do chat';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
