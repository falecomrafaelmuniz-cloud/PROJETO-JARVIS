import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';

export interface QuickNoteAttachment {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
}

export interface QuickNote {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  attachments: QuickNoteAttachment[];
}

interface StoredQuickNote extends Omit<QuickNote, 'attachments'> {}

export function getQuickNotesRootDir(): string {
  const root = path.resolve(process.cwd(), '..', 'backend', 'workspace_arquivos', 'anotacoes');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function isSafeId(id: string): boolean {
  return /^[a-zA-Z0-9-]+$/.test(id);
}

function getNoteDir(id: string): string | null {
  if (!isSafeId(id)) return null;
  const dir = path.join(getQuickNotesRootDir(), id);
  return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : null;
}

function readAttachments(dir: string): QuickNoteAttachment[] {
  const attachmentsDir = path.join(dir, 'files');
  if (!fs.existsSync(attachmentsDir)) return [];

  return fs.readdirSync(attachmentsDir).flatMap((id) => {
    const filePath = path.join(attachmentsDir, id);
    try {
      const stats = fs.statSync(filePath);
      if (!stats.isFile()) return [];
      return [
        {
          id,
          name: id.replace(/^[a-z0-9]{8}-/, ''),
          size: stats.size,
          uploadedAt: stats.mtime.toISOString(),
        },
      ];
    } catch (error) {
      console.error('Erro ao ler anexo de anotação:', error);
      return [];
    }
  });
}

export function listQuickNotes(): QuickNote[] {
  return fs
    .readdirSync(getQuickNotesRootDir())
    .flatMap((id) => {
      const dir = getNoteDir(id);
      if (!dir) return [];

      try {
        const note = JSON.parse(
          fs.readFileSync(path.join(dir, 'note.json'), 'utf-8')
        ) as StoredQuickNote;
        return [{ ...note, attachments: readAttachments(dir) }];
      } catch (error) {
        console.error(`Erro ao ler anotação ${id}:`, error);
        return [];
      }
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getQuickNote(id: string): QuickNote | null {
  const dir = getNoteDir(id);
  if (!dir) return null;
  try {
    const note = JSON.parse(
      fs.readFileSync(path.join(dir, 'note.json'), 'utf-8')
    ) as StoredQuickNote;
    return { ...note, attachments: readAttachments(dir) };
  } catch (error) {
    console.error(`Erro ao ler anotação ${id}:`, error);
    return null;
  }
}

export function createQuickNote(title: string, content: string): QuickNote {
  const id = randomUUID();
  const now = new Date().toISOString();
  const note: StoredQuickNote = {
    id,
    title: title.trim() || 'Anotação rápida',
    content,
    createdAt: now,
    updatedAt: now,
  };
  const dir = path.join(getQuickNotesRootDir(), id);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'note.json'), JSON.stringify(note, null, 2), 'utf-8');
  return { ...note, attachments: [] };
}

export function updateQuickNote(
  id: string,
  updates: { title?: string; content?: string }
): QuickNote | null {
  const dir = getNoteDir(id);
  if (!dir) return null;

  const filePath = path.join(dir, 'note.json');
  const note = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as StoredQuickNote;
  if (updates.title !== undefined) note.title = updates.title.trim() || 'Anotação rápida';
  if (updates.content !== undefined) note.content = updates.content;
  note.updatedAt = new Date().toISOString();
  fs.writeFileSync(filePath, JSON.stringify(note, null, 2), 'utf-8');
  return { ...note, attachments: readAttachments(dir) };
}

export function deleteQuickNote(id: string): boolean {
  const dir = getNoteDir(id);
  if (!dir) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

export async function saveQuickNoteAttachments(
  id: string,
  files: File[]
): Promise<QuickNoteAttachment[] | null> {
  const dir = getNoteDir(id);
  if (!dir) return null;

  const attachmentsDir = path.join(dir, 'files');
  fs.mkdirSync(attachmentsDir, { recursive: true });
  for (const file of files) {
    const rawName = path.basename(file.name || 'arquivo').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const savedName = `${randomUUID().slice(0, 8)}-${rawName}`;
    fs.writeFileSync(path.join(attachmentsDir, savedName), Buffer.from(await file.arrayBuffer()));
  }
  updateQuickNote(id, {});
  return readAttachments(dir);
}

export function getQuickNoteAttachmentPath(id: string, fileId: string): string | null {
  const dir = getNoteDir(id);
  const safeFileId = path.basename(fileId);
  if (!dir || !safeFileId || safeFileId !== fileId) return null;
  const filePath = path.join(dir, 'files', safeFileId);
  return fs.existsSync(filePath) && fs.statSync(filePath).isFile() ? filePath : null;
}

export function deleteQuickNoteAttachment(id: string, fileId: string): boolean {
  const filePath = getQuickNoteAttachmentPath(id, fileId);
  if (!filePath) return false;
  fs.unlinkSync(filePath);
  const note = getQuickNote(id);
  if (note) updateQuickNote(id, {});
  return true;
}
