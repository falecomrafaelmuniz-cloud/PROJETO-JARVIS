import { NextResponse } from 'next/server';
import { ensureLocalRequest } from '@/lib/local-api-guard';
import { deleteQuickNote, getQuickNote, updateQuickNote } from '@/lib/quick-notes-storage';

type RouteContext = { params: Promise<{ id: string }> };
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(_req: Request, { params }: RouteContext) {
  const denied = ensureLocalRequest(_req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const note = await getQuickNote(id);
    if (!note) {
      return NextResponse.json(
        { ok: false, error: 'Anotação não encontrada.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ ok: true, note }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Erro ao buscar anotação:', error);
    const message = error instanceof Error ? error.message : 'Falha ao buscar anotação.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PATCH(req: Request, { params }: RouteContext) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();
    const updates: { title?: string; content?: string } = {};
    if (typeof body.title === 'string') updates.title = body.title;
    if (typeof body.content === 'string') updates.content = body.content;
    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Nenhum campo válido para atualizar.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const note = await updateQuickNote(id, updates);
    if (!note) {
      return NextResponse.json(
        { ok: false, error: 'Anotação não encontrada.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ ok: true, note }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Erro ao atualizar anotação:', error);
    const message = error instanceof Error ? error.message : 'Falha ao atualizar anotação.';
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
    if (!(await deleteQuickNote(id))) {
      return NextResponse.json(
        { ok: false, error: 'Anotação não encontrada.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('Erro ao excluir anotação:', error);
    const message = error instanceof Error ? error.message : 'Falha ao excluir anotação.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
