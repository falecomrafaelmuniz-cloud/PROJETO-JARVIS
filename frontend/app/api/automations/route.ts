import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const dynamic = 'force-dynamic';

export interface AutomationTask {
  id: string;
  nome: string;
  remetente_ou_busca: string;
  pasta_drive: string;
  tipo_arquivo: string;
  organizar_por_ano_mes: boolean;
  marcar_como_lido: boolean;
  frequencia: 'diario' | 'hora_em_hora';
  horario: string;
  ativo: boolean;
  senha_anexo?: string;
  filtro_conteudo_pdf?: string;
  grupo?: string;
  concluido_mes?: string;
  criado_em_ts?: number;
  ids_processados?: string[];
  ultima_execucao_data: string;
  ultima_execucao_ts: number;
  ultimo_resultado: string;
}

export interface AutomationGroup {
  id: string;
  nome: string;
  whatsapp_destino: string;
  whatsapp_mensagem: string;
  email_destino: string;
  email_assunto: string;
  email_mensagem: string;
  ativo: boolean;
  ultimo_disparo_mes?: string;
  ultimo_resultado?: string;
}

function getTasksFilePath(): string {
  return path.resolve(process.cwd(), '..', 'backend', 'tarefas_agendadas.json');
}

function getGroupsFilePath(): string {
  return path.resolve(process.cwd(), '..', 'backend', 'grupos_automacoes.json');
}

function readTasks(): AutomationTask[] {
  const filePath = getTasksFilePath();
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, '[]', 'utf-8');
    return [];
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeTasks(tasks: AutomationTask[]): void {
  const filePath = getTasksFilePath();
  fs.writeFileSync(filePath, JSON.stringify(tasks, null, 2), 'utf-8');
}

function readGroups(): AutomationGroup[] {
  const filePath = getGroupsFilePath();
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, '[]', 'utf-8');
    return [];
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeGroups(groups: AutomationGroup[]): void {
  const filePath = getGroupsFilePath();
  fs.writeFileSync(filePath, JSON.stringify(groups, null, 2), 'utf-8');
}

export async function GET() {
  try {
    const automations = readTasks();
    const groups = readGroups();
    return NextResponse.json({ ok: true, automations, groups });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: String(err), automations: [], groups: [] },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const action = String(body.action || '');
    const tasks = readTasks();

    if (action === 'create_or_update') {
      const id = String(body.id || '').trim();
      const nome = String(body.nome || '').trim();
      const remetente_ou_busca = String(body.remetente_ou_busca || '').trim();
      const pasta_drive = String(body.pasta_drive || '').trim();
      const tipo_arquivo = String(body.tipo_arquivo || 'pdf').trim().toLowerCase();
      const organizar_por_ano_mes =
        body.organizar_por_ano_mes !== undefined ? Boolean(body.organizar_por_ano_mes) : true;
      const marcar_como_lido =
        body.marcar_como_lido !== undefined ? Boolean(body.marcar_como_lido) : true;
      const frequencia: 'diario' | 'hora_em_hora' =
        body.frequencia === 'hora_em_hora' ? 'hora_em_hora' : 'diario';
      let horario = String(body.horario || '08:00').trim();
      if (horario.length === 4 && horario.includes(':')) {
        horario = '0' + horario;
      }
      const ativo = body.ativo !== undefined ? Boolean(body.ativo) : true;
      const senha_anexo = String(body.senha_anexo || '').trim();
      const filtro_conteudo_pdf = String(body.filtro_conteudo_pdf || '').trim();
      const grupo = String(body.grupo || '').trim();

      if (!nome || !remetente_ou_busca || !pasta_drive) {
        return NextResponse.json(
          { ok: false, error: 'Preencha Nome, Remetente/Busca e Pasta do Google Drive.' },
          { status: 400 }
        );
      }

      if (id) {
        const idx = tasks.findIndex((t) => t.id === id);
        if (idx !== -1) {
          const old = tasks[idx];
          tasks[idx] = {
            ...old,
            nome,
            remetente_ou_busca,
            pasta_drive,
            tipo_arquivo,
            organizar_por_ano_mes,
            marcar_como_lido,
            frequencia,
            horario,
            ativo,
            senha_anexo,
            filtro_conteudo_pdf,
            grupo,
            ultima_execucao_data: old.horario !== horario ? '' : old.ultima_execucao_data,
          };
          writeTasks(tasks);
          return NextResponse.json({ ok: true, automations: tasks, item: tasks[idx] });
        }
      }

      const newTask: AutomationTask = {
        id: `auto-${Math.random().toString(36).substring(2, 10)}`,
        nome,
        remetente_ou_busca,
        pasta_drive,
        tipo_arquivo,
        organizar_por_ano_mes,
        marcar_como_lido,
        frequencia,
        horario,
        ativo,
        senha_anexo,
        filtro_conteudo_pdf,
        grupo,
        concluido_mes: '',
        criado_em_ts: Date.now() / 1000,
        ids_processados: [],
        ultima_execucao_data: '',
        ultima_execucao_ts: 0,
        ultimo_resultado: 'Aguardando execução',
      };
      tasks.push(newTask);
      writeTasks(tasks);
      return NextResponse.json({ ok: true, automations: tasks, item: newTask });
    }

    if (action === 'toggle') {
      const id = String(body.id || '').trim();
      const idx = tasks.findIndex((t) => t.id === id);
      if (idx !== -1) {
        tasks[idx].ativo = body.ativo !== undefined ? Boolean(body.ativo) : !tasks[idx].ativo;
        writeTasks(tasks);
      }
      return NextResponse.json({ ok: true, automations: tasks });
    }

    if (action === 'delete') {
      const id = String(body.id || '').trim();
      const filtered = tasks.filter((t) => t.id !== id);
      writeTasks(filtered);
      return NextResponse.json({ ok: true, automations: filtered });
    }

    if (action === 'group_create_or_update') {
      const groups = readGroups();
      const id = String(body.id || '').trim();
      const nome = String(body.nome || '').trim();
      const whatsapp_destino = String(body.whatsapp_destino || '').trim();
      const whatsapp_mensagem = String(body.whatsapp_mensagem || '').trim();
      const email_destino = String(body.email_destino || '').trim();
      const email_assunto = String(body.email_assunto || '').trim();
      const email_mensagem = String(body.email_mensagem || '').trim();
      const ativo = body.ativo !== undefined ? Boolean(body.ativo) : true;

      if (!nome) {
        return NextResponse.json({ ok: false, error: 'Informe o nome do grupo.' }, { status: 400 });
      }
      if (!whatsapp_destino && !email_destino) {
        return NextResponse.json(
          { ok: false, error: 'Informe ao menos um destino (WhatsApp ou E-mail).' },
          { status: 400 }
        );
      }

      if (id) {
        const idx = groups.findIndex((g) => g.id === id);
        if (idx !== -1) {
          const old = groups[idx];
          groups[idx] = {
            ...old,
            nome,
            whatsapp_destino,
            whatsapp_mensagem,
            email_destino,
            email_assunto,
            email_mensagem,
            ativo,
          };
          writeGroups(groups);
          return NextResponse.json({ ok: true, groups, group: groups[idx] });
        }
      }

      const newGroup: AutomationGroup = {
        id: `grp-${Math.random().toString(36).substring(2, 10)}`,
        nome,
        whatsapp_destino,
        whatsapp_mensagem,
        email_destino,
        email_assunto,
        email_mensagem,
        ativo,
        ultimo_disparo_mes: '',
        ultimo_resultado: 'Aguardando conclusão das rotinas do grupo neste mês',
      };
      groups.push(newGroup);
      writeGroups(groups);
      return NextResponse.json({ ok: true, groups, group: newGroup });
    }

    if (action === 'group_toggle') {
      const groups = readGroups();
      const id = String(body.id || '').trim();
      const idx = groups.findIndex((g) => g.id === id);
      if (idx !== -1) {
        groups[idx].ativo = body.ativo !== undefined ? Boolean(body.ativo) : !groups[idx].ativo;
        writeGroups(groups);
      }
      return NextResponse.json({ ok: true, groups });
    }

    if (action === 'group_delete') {
      const groups = readGroups();
      const id = String(body.id || '').trim();
      const filtered = groups.filter((g) => g.id !== id);
      writeGroups(filtered);
      return NextResponse.json({ ok: true, groups: filtered });
    }

    if (action === 'group_test') {
      const id = String(body.id || '').trim();
      if (!id) {
        return NextResponse.json({ ok: false, error: 'ID do grupo ausente.' }, { status: 400 });
      }
      const backendDir = path.resolve(process.cwd(), '..', 'backend');
      const venvPython = path.resolve(process.cwd(), '..', '.venv', 'Scripts', 'python.exe');
      const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python';
      const pyScript = [
        'import json, sys',
        'from jarvis_automacoes import verificar_e_disparar_grupos',
        `res = verificar_e_disparar_grupos(force_group_id=${JSON.stringify(id)})`,
        'print(json.dumps(res, ensure_ascii=False))',
      ].join('; ');
      const { stdout } = await execFileAsync(pythonBin, ['-c', pyScript], {
        cwd: backendDir,
        timeout: 30000,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      const lines = stdout.trim().split(/\r?\n/);
      const lastLine = lines[lines.length - 1] || '[]';
      let results: unknown[] = [];
      try {
        results = JSON.parse(lastLine);
      } catch {
        results = [];
      }
      const groups = readGroups();
      return NextResponse.json({ ok: true, results, groups });
    }

    if (action === 'drive_folders') {
      const parent_id = String(body.parent_id || 'root').trim() || 'root';
      const query = String(body.query || '').trim();
      const backendDir = path.resolve(process.cwd(), '..', 'backend');
      const venvPython = path.resolve(process.cwd(), '..', '.venv', 'Scripts', 'python.exe');
      const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python';
      const pyScript = [
        'import json',
        'from jarvis_automacoes import listar_pastas_drive',
        `res = listar_pastas_drive(parent_id=${JSON.stringify(parent_id)}, query=${JSON.stringify(query)})`,
        'print(json.dumps(res, ensure_ascii=False))',
      ].join('; ');
      const { stdout } = await execFileAsync(pythonBin, ['-c', pyScript], {
        cwd: backendDir,
        timeout: 20000,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      const lines = stdout.trim().split(/\r?\n/);
      const lastLine = lines[lines.length - 1] || '{"ok":false,"folders":[]}';
      const parsed = JSON.parse(lastLine);
      return NextResponse.json(parsed);
    }

    if (action === 'drive_create_folder') {
      const nome = String(body.nome || '').trim();
      const parent_id = String(body.parent_id || 'root').trim() || 'root';
      if (!nome) {
        return NextResponse.json({ ok: false, error: 'Informe o nome da pasta.' }, { status: 400 });
      }
      const backendDir = path.resolve(process.cwd(), '..', 'backend');
      const venvPython = path.resolve(process.cwd(), '..', '.venv', 'Scripts', 'python.exe');
      const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python';
      const pyScript = [
        'import json',
        'from jarvis_automacoes import criar_pasta_drive',
        `res = criar_pasta_drive(nome=${JSON.stringify(nome)}, parent_id=${JSON.stringify(parent_id)})`,
        'print(json.dumps(res, ensure_ascii=False))',
      ].join('; ');
      const { stdout } = await execFileAsync(pythonBin, ['-c', pyScript], {
        cwd: backendDir,
        timeout: 20000,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      const lines = stdout.trim().split(/\r?\n/);
      const lastLine = lines[lines.length - 1] || '{"ok":false}';
      const parsed = JSON.parse(lastLine);
      return NextResponse.json(parsed);
    }

    return NextResponse.json({ ok: false, error: 'Ação inválida' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

