import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  deleteQuickNoteAttachment,
  getQuickNoteAttachmentPath,
  saveQuickNoteAttachments,
} from '@/lib/quick-notes-storage';

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    const formData = await req.formData();
    const files = formData.getAll('files').filter((file): file is File => file instanceof File);
    if (files.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Selecione pelo menos um arquivo.' },
        { status: 400 }
      );
    }
    const attachments = await saveQuickNoteAttachments(id, files);
    if (!attachments) {
      return NextResponse.json({ ok: false, error: 'Anotação não encontrada.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, attachments });
  } catch (error) {
    console.error('Erro ao salvar anexos da anotação:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao salvar anexos.' }, { status: 500 });
  }
}

export async function GET(req: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    const fileId = new URL(req.url).searchParams.get('file') || '';
    const filePath = getQuickNoteAttachmentPath(id, fileId);
    if (!filePath) {
      return NextResponse.json({ ok: false, error: 'Arquivo não encontrado.' }, { status: 404 });
    }
    const filename = path.basename(filePath).replace(/^[a-z0-9]{8}-/, '');
    const inlineImageTypes: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.bmp': 'image/bmp',
    };
    const imageType = inlineImageTypes[path.extname(filename).toLowerCase()];
    return new Response(fs.readFileSync(filePath), {
      headers: {
        'Content-Type': imageType || 'application/octet-stream',
        'Content-Disposition': `${imageType ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('Erro ao baixar anexo da anotação:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao baixar anexo.' }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    const fileId = new URL(req.url).searchParams.get('file') || '';
    if (!deleteQuickNoteAttachment(id, fileId)) {
      return NextResponse.json({ ok: false, error: 'Arquivo não encontrado.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Erro ao excluir anexo da anotação:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao excluir anexo.' }, { status: 500 });
  }
}
