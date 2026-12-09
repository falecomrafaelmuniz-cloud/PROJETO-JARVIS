import { NextResponse } from 'next/server';
import { createQuickNote, listQuickNotes } from '@/lib/quick-notes-storage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    return NextResponse.json({ ok: true, notes: listQuickNotes() });
  } catch (error) {
    console.error('Erro ao listar anotações:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao listar anotações.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const content = typeof body.content === 'string' ? body.content : '';
    const title = typeof body.title === 'string' ? body.title : '';
    if (!content.trim() && !title.trim()) {
      return NextResponse.json(
        { ok: false, error: 'Informe um título ou conteúdo para salvar a anotação.' },
        { status: 400 }
      );
    }
    return NextResponse.json({ ok: true, note: createQuickNote(title, content) }, { status: 201 });
  } catch (error) {
    console.error('Erro ao criar anotação:', error);
    return NextResponse.json({ ok: false, error: 'Falha ao criar anotação.' }, { status: 500 });
  }
}
