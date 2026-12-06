import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const agentRaw = (searchParams.get('agent') || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const fileRaw = path.basename((searchParams.get('file') || '').trim());

    if (!agentRaw || !fileRaw) {
      return NextResponse.json({ ok: false, error: 'Parâmetros agent e file são obrigatórios.' }, { status: 400 });
    }

    const baseDir = path.resolve(
      process.cwd(),
      '..',
      'backend',
      'especialistas_conhecimento',
      'arquivos',
      agentRaw
    );
    const fullPath = path.resolve(baseDir, fileRaw);
    if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) {
      return NextResponse.json({ ok: false, error: 'Arquivo não encontrado.' }, { status: 404 });
    }

    const ext = path.extname(fileRaw).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    const buffer = fs.readFileSync(fullPath);

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="${encodeURIComponent(fileRaw)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao abrir arquivo do especialista';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
