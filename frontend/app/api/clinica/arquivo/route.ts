import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

export const revalidate = 0;

function resolveArquivosRoot(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '..', 'backend', 'clinica_arquivos'),
    path.resolve(process.cwd(), 'backend', 'clinica_arquivos'),
  ];
  return candidates.find((d) => fs.existsSync(d)) || candidates[0];
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const cpf = (searchParams.get('cpf') || '').replace(/\D+/g, '');
  const pasta = (searchParams.get('pasta') || '').replace(/[^a-z0-9_]/gi, '');
  const disco = path.basename(searchParams.get('disco') || '');
  const mime = searchParams.get('mime') || 'application/octet-stream';

  if (!cpf || !pasta || !disco) {
    return new NextResponse('Parâmetros inválidos', { status: 400 });
  }
  const root = resolveArquivosRoot();
  if (!root) return new NextResponse('Diretório não encontrado', { status: 404 });

  const filePath = path.join(root, cpf, pasta, disco);
  if (!fs.existsSync(filePath)) {
    return new NextResponse('Arquivo não encontrado', { status: 404 });
  }

  const buf = fs.readFileSync(filePath);
  return new NextResponse(buf, {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Disposition': `inline; filename="${disco}"`,
      'Cache-Control': 'no-store',
    },
  });
}
