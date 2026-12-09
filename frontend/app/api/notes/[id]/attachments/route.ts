import { NextResponse } from 'next/server';
import { ensureLocalRequest } from '@/lib/local-api-guard';
import {
  MAX_QUICK_NOTE_ATTACHMENT_BYTES,
  deleteQuickNoteAttachment,
  getQuickNoteAttachment,
  saveQuickNoteAttachments,
} from '@/lib/quick-notes-storage';

type RouteContext = { params: Promise<{ id: string }> };
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(req: Request, { params }: RouteContext) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const formData = await req.formData();
    const files = formData.getAll('files').filter((file): file is File => file instanceof File);
    if (files.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Selecione pelo menos um arquivo.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const totalSize = files.reduce((total, file) => total + file.size, 0);
    if (totalSize > MAX_QUICK_NOTE_ATTACHMENT_BYTES) {
      return NextResponse.json(
        { ok: false, error: 'O total de anexos por envio pode ter no máximo 50 MB.' },
        { status: 413, headers: NO_STORE_HEADERS }
      );
    }
    const attachments = await saveQuickNoteAttachments(id, files);
    if (!attachments) {
      return NextResponse.json(
        { ok: false, error: 'Anotação não encontrada.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ ok: true, attachments }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Erro ao salvar anexos da anotação:', error);
    const message = error instanceof Error ? error.message : 'Falha ao salvar anexos.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function GET(req: Request, { params }: RouteContext) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const fileId = new URL(req.url).searchParams.get('file') || '';
    const attachment = await getQuickNoteAttachment(id, fileId);
    if (!attachment) {
      return NextResponse.json(
        { ok: false, error: 'Arquivo não encontrado.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    const inlineImageTypes = new Set([
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
      'image/bmp',
    ]);
    const isInlineImage = inlineImageTypes.has(attachment.mimeType.toLowerCase());
    const body = new ArrayBuffer(attachment.content.byteLength);
    new Uint8Array(body).set(attachment.content);
    return new Response(body, {
      headers: {
        'Content-Type': attachment.mimeType || 'application/octet-stream',
        'Content-Disposition': `${isInlineImage ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store, max-age=0',
      },
    });
  } catch (error) {
    console.error('Erro ao baixar anexo da anotação:', error);
    const message = error instanceof Error ? error.message : 'Falha ao baixar anexo.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(req: Request, { params }: RouteContext) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const fileId = new URL(req.url).searchParams.get('file') || '';
    if (!(await deleteQuickNoteAttachment(id, fileId))) {
      return NextResponse.json(
        { ok: false, error: 'Arquivo não encontrado.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Erro ao excluir anexo da anotação:', error);
    const message = error instanceof Error ? error.message : 'Falha ao excluir anexo.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
