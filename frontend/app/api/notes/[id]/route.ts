import { NextResponse } from 'next/server';
import { deleteQuickNote, getQuickNote, updateQuickNote } from '@/lib/quick-notes-storage';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    const note = getQuickNote(id);
    if (!note) {
      return NextResponse.json({ ok: false, error: 'Anotação não encontrada.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, note });
  } catch (error) {
    console.error('Erro ao buscar anotação:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao buscar anotação.' }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    const body = await req.json();
    const updates: { title?: string; content?: string } = {};
    if (typeof body.title === 'string') updates.title = body.title;
    if (typeof body.content === 'string') updates.content = body.content;
    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Nenhum campo válido para atualizar.' },
        { status: 400 }
      );
    }
    const note = updateQuickNote(id, updates);
    if (!note) {
      return NextResponse.json({ ok: false, error: 'Anotação não encontrada.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, note });
  } catch (error) {
    console.error('Erro ao atualizar anotação:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao atualizar anotação.' }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    if (!deleteQuickNote(id)) {
      return NextResponse.json({ ok: false, error: 'Anotação não encontrada.' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Erro ao excluir anotação:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao excluir anotação.' }, { status: 500 });
  }
}
