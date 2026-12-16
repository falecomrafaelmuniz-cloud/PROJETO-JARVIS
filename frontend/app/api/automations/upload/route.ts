import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 64 * 1024 * 1024;

function getAnexosDir(): string {
  return path.resolve(process.cwd(), '..', 'backend', 'whatsapp_anexos');
}

function safeName(original: string): string {
  const base = path.basename(original || 'arquivo').replace(/[^\w.\- ()À-ÿ]/g, '_');
  return base.slice(-120) || 'arquivo';
}

// Recebe um arquivo (multipart, campo "file") e guarda em backend/whatsapp_anexos/.
// Devolve o nome interno salvo, que a automação usa depois para enviar pelo WhatsApp.
export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'Nenhum arquivo enviado.' }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'Arquivo maior que 64 MB (limite do WhatsApp).' },
        { status: 413 }
      );
    }
    const dir = getAnexosDir();
    fs.mkdirSync(dir, { recursive: true });
    const nome = safeName(file.name);
    const stored = `${crypto.randomBytes(4).toString('hex')}_${nome}`;
    fs.writeFileSync(path.join(dir, stored), Buffer.from(await file.arrayBuffer()));
    return NextResponse.json({
      ok: true,
      anexo: {
        path: stored,
        nome,
        mimetype: file.type || '',
        size: file.size,
      },
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
