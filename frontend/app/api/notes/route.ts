import { NextResponse } from 'next/server';
import { ensureLocalRequest } from '@/lib/local-api-guard';
import { createQuickNote, listQuickNotes } from '@/lib/quick-notes-storage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    return NextResponse.json(
      { ok: true, notes: await listQuickNotes() },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('Erro ao listar anotações:', error);
    const message = error instanceof Error ? error.message : 'Falha ao listar anotações.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const body = await req.json();
    const content = typeof body.content === 'string' ? body.content : '';
    const title = typeof body.title === 'string' ? body.title : '';
    if (!content.trim() && !title.trim()) {
      return NextResponse.json(
        { ok: false, error: 'Informe um título ou conteúdo para salvar a anotação.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const note = await createQuickNote(title, content);
    return NextResponse.json({ ok: true, note }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Erro ao criar anotação:', error);
    const message = error instanceof Error ? error.message : 'Falha ao criar anotação.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
