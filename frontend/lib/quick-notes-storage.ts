import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

export const MAX_QUICK_NOTE_ATTACHMENT_BYTES = 50 * 1024 * 1024;

export interface QuickNoteAttachment {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
  mimeType?: string;
}

export interface QuickNote {
  id: string;
  number: number;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  attachments: QuickNoteAttachment[];
}

interface DriveBridgeResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

interface DownloadedAttachment {
  name: string;
  mimeType: string;
  contentBase64: string;
}

function getBackendDir(): string {
  return path.resolve(process.cwd(), '..', 'backend');
}

function runDriveBridge<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const backendDir = getBackendDir();
    const rootDir = path.resolve(backendDir, '..');
    const venvPython = path.join(rootDir, '.venv', 'Scripts', 'python.exe');
    const pythonExe = fs.existsSync(venvPython) ? venvPython : 'python';
    const scriptPath = path.join(backendDir, 'quick_notes_drive.py');
    const child = spawn(pythonExe, [scriptPath, action], {
      cwd: backendDir,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = '';
    let settled = false;
    const maxOutputBytes = 80 * 1024 * 1024;
    const timer = setTimeout(() => {
      child.kill();
      finishWithError(new Error('A operação com o Google Drive excedeu o tempo limite.'));
    }, 180000);

    const finishWithError = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxOutputBytes) {
        child.kill();
        finishWithError(new Error('A resposta do Google Drive excedeu o limite de tamanho.'));
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf-8')).slice(-4000);
    });
    child.stdin.on('error', (error) => finishWithError(error));
    child.on('error', (error) => finishWithError(error));
    child.on('close', (code) => {
      if (settled) return;
      clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString('utf-8').trim();
      let response: DriveBridgeResponse<T>;
      try {
        response = JSON.parse(stdout) as DriveBridgeResponse<T>;
      } catch {
        finishWithError(
          new Error(stderr.trim() || 'O serviço de anotações retornou uma resposta inválida.')
        );
        return;
      }
      if (code !== 0 || !response.ok) {
        finishWithError(
          new Error(
            response.error || stderr.trim() || 'Falha ao acessar as anotações no Google Drive.'
          )
        );
        return;
      }
      if (response.data === undefined) {
        finishWithError(new Error('O serviço de anotações retornou uma resposta incompleta.'));
        return;
      }
      settled = true;
      resolve(response.data);
    });

    child.stdin.end(JSON.stringify(payload));
  });
}

export function listQuickNotes(): Promise<QuickNote[]> {
  return runDriveBridge<QuickNote[]>('list');
}

export function getQuickNote(id: string): Promise<QuickNote | null> {
  return runDriveBridge<QuickNote | null>('get', { id });
}

export function createQuickNote(title: string, content: string): Promise<QuickNote> {
  return runDriveBridge<QuickNote>('create', { title, content });
}

export function updateQuickNote(
  id: string,
  updates: { title?: string; content?: string }
): Promise<QuickNote | null> {
  return runDriveBridge<QuickNote | null>('update', { id, updates });
}

export function deleteQuickNote(id: string): Promise<boolean> {
  return runDriveBridge<boolean>('delete', { id });
}

export async function saveQuickNoteAttachments(
  id: string,
  files: File[]
): Promise<QuickNoteAttachment[] | null> {
  const totalSize = files.reduce((total, file) => total + file.size, 0);
  if (totalSize > MAX_QUICK_NOTE_ATTACHMENT_BYTES) {
    throw new Error('O total de anexos por envio pode ter no máximo 50 MB.');
  }
  const preparedFiles = await Promise.all(
    files.map(async (file) => {
      return {
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64: Buffer.from(await file.arrayBuffer()).toString('base64'),
      };
    })
  );
  return runDriveBridge<QuickNoteAttachment[] | null>('upload', { id, files: preparedFiles });
}

export async function getQuickNoteAttachment(
  id: string,
  fileId: string
): Promise<{ name: string; mimeType: string; content: Buffer } | null> {
  const attachment = await runDriveBridge<DownloadedAttachment | null>('download', {
    id,
    fileId,
  });
  if (!attachment) return null;
  return {
    name: attachment.name,
    mimeType: attachment.mimeType,
    content: Buffer.from(attachment.contentBase64, 'base64'),
  };
}

export function deleteQuickNoteAttachment(id: string, fileId: string): Promise<boolean> {
  return runDriveBridge<boolean>('delete_attachment', { id, fileId });
}
