import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { ensureLocalRequest } from '@/lib/local-api-guard';
import type { CustomAgentRecord } from '@/lib/specialists-catalog';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024; // 30 MB

export interface SpecialistCardFile {
  id: string;
  nome: string;
  arquivo_salvo: string;
  caminho: string;
  mime: string;
  tamanho: number;
  extracao_status: 'ok' | 'multimodal' | 'binario' | 'erro';
  texto_extraido: string;
  texto_arquivo?: string;
}

export interface SpecialistLearningCard {
  id: string;
  titulo: string;
  instrucoes: string;
  ativo: boolean;
  criado_em: string;
  atualizado_em: string;
  arquivos: SpecialistCardFile[];
}

export interface SpecialistSiteItem {
  id: string;
  nome: string;
  url: string;
  dominio: string;
  instrucoes: string;
  usuario: string;
  tem_senha_cofre: boolean;
  metodo_login?: 'senha' | 'google' | 'chrome';
  ativo: boolean;
  criado_em: string;
  atualizado_em: string;
}

export interface SpecialistKnowledgeBucket {
  cards: SpecialistLearningCard[];
  sites: SpecialistSiteItem[];
}

interface KbDocument {
  agents: Record<string, SpecialistKnowledgeBucket>;
}

function getBackendDir(): string {
  return path.resolve(process.cwd(), '..', 'backend');
}

function getKbRootDir(): string {
  return path.join(getBackendDir(), 'especialistas_conhecimento');
}

function getKbJsonPath(): string {
  return path.join(getKbRootDir(), 'kb.json');
}

function getCustomAgentsJsonPath(): string {
  return path.join(getKbRootDir(), 'custom_agents.json');
}

const RESERVED_BUILTIN_IDS = new Set([
  'geral',
  'jarvis',
  'maestro',
  'auto',
  'clinica',
  'saude',
  'advogado',
  'trader',
  'investimentos',
  'comunicacao',
  'pesquisa',
  'marketing',
  'dev',
  'senhas',
]);

function readCustomAgents(): CustomAgentRecord[] {
  const rootDir = getKbRootDir();
  if (!fs.existsSync(rootDir)) fs.mkdirSync(rootDir, { recursive: true });
  const customPath = getCustomAgentsJsonPath();
  if (!fs.existsSync(customPath)) {
    fs.writeFileSync(customPath, '[]', 'utf-8');
    return [];
  }
  try {
    const raw = JSON.parse(fs.readFileSync(customPath, 'utf-8'));
    return Array.isArray(raw) ? (raw as CustomAgentRecord[]) : [];
  } catch {
    return [];
  }
}

function writeCustomAgents(list: CustomAgentRecord[]): void {
  const rootDir = getKbRootDir();
  if (!fs.existsSync(rootDir)) fs.mkdirSync(rootDir, { recursive: true });
  fs.writeFileSync(getCustomAgentsJsonPath(), JSON.stringify(list, null, 2), 'utf-8');
}

async function triggerReindexRag(agentId: string): Promise<void> {
  try {
    await runKbPython(['reindex_rag', '--agent', sanitizeAgentId(agentId)]);
  } catch {}
}

function getFilesDir(agentId: string): string {
  return path.join(getKbRootDir(), 'arquivos', sanitizeAgentId(agentId));
}

function getVaultIndexPath(): string {
  return path.join(getBackendDir(), 'cofre_sites_index.json');
}

function sanitizeAgentId(raw: string): string {
  const clean = (raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return clean || 'geral';
}

function resolvePythonAndScript(): { pythonExe: string; scriptPath: string } {
  const backendDir = getBackendDir();
  const rootDir = path.resolve(backendDir, '..');
  const venvPy = path.join(rootDir, '.venv', 'Scripts', 'python.exe');
  const pythonExe = fs.existsSync(venvPy) ? venvPy : 'python';
  const scriptPath = path.join(backendDir, 'jarvis_especialistas_kb.py');
  return { pythonExe, scriptPath };
}

function runKbPython<T = Record<string, unknown>>(
  args: string[],
  stdinText?: string
): Promise<{ code: number; parsed: T | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const { pythonExe, scriptPath } = resolvePythonAndScript();
    const child = spawn(pythonExe, [scriptPath, ...args], {
      cwd: getBackendDir(),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
    }, 45000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 1, parsed: null, stdout, stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let parsed: T | null = null;
      const trimmed = stdout.trim();
      if (trimmed) {
        const lines = trimmed.split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            parsed = JSON.parse(lines[i]) as T;
            break;
          } catch {}
        }
      }
      resolve({ code: code ?? 1, parsed, stdout, stderr });
    });

    if (stdinText !== undefined) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

function readKb(): KbDocument {
  const rootDir = getKbRootDir();
  const filesDir = path.join(rootDir, 'arquivos');
  if (!fs.existsSync(rootDir)) fs.mkdirSync(rootDir, { recursive: true });
  if (!fs.existsSync(filesDir)) fs.mkdirSync(filesDir, { recursive: true });

  const kbPath = getKbJsonPath();
  if (!fs.existsSync(kbPath)) {
    const empty: KbDocument = { agents: {} };
    fs.writeFileSync(kbPath, JSON.stringify(empty, null, 2), 'utf-8');
    return empty;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(kbPath, 'utf-8')) as Partial<KbDocument>;
    const agents = raw?.agents && typeof raw.agents === 'object' ? raw.agents : {};
    return { agents };
  } catch {
    return { agents: {} };
  }
}

function writeKb(kb: KbDocument): void {
  const rootDir = getKbRootDir();
  if (!fs.existsSync(rootDir)) fs.mkdirSync(rootDir, { recursive: true });
  fs.writeFileSync(getKbJsonPath(), JSON.stringify(kb, null, 2), 'utf-8');
}

function ensureBucket(kb: KbDocument, agentId: string): SpecialistKnowledgeBucket {
  const id = sanitizeAgentId(agentId);
  if (!kb.agents[id] || typeof kb.agents[id] !== 'object') {
    kb.agents[id] = { cards: [], sites: [] };
  }
  if (!Array.isArray(kb.agents[id].cards)) kb.agents[id].cards = [];
  if (!Array.isArray(kb.agents[id].sites)) kb.agents[id].sites = [];
  return kb.agents[id];
}

function readVaultIndexDomains(): Set<string> {
  const vaultPath = getVaultIndexPath();
  if (!fs.existsSync(vaultPath)) return new Set();
  try {
    const raw = JSON.parse(fs.readFileSync(vaultPath, 'utf-8')) as Record<string, unknown>;
    return new Set(Object.keys(raw || {}).map((k) => k.toLowerCase()));
  } catch {
    return new Set();
  }
}

function normalizeUrlAndDomain(rawUrl: string): { url: string; domain: string } {
  let u = (rawUrl || '').trim();
  if (!u) return { url: '', domain: '' };
  if (!/^https?:\/\//i.test(u)) {
    u = `https://${u}`;
  }
  try {
    const parsed = new URL(u);
    const domain = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return { url: parsed.toString(), domain };
  } catch {
    const clean = u.replace(/^https?:\/\//i, '').split('/')[0]?.split(':')[0] || '';
    return { url: u, domain: clean.toLowerCase().replace(/^www\./, '') };
  }
}

function domainHasVaultCredential(domain: string, vaultDomains: Set<string>): boolean {
  if (!domain || vaultDomains.size === 0) return false;
  if (vaultDomains.has(domain)) return true;
  for (const saved of vaultDomains) {
    if (domain.endsWith(`.${saved}`)) return true;
  }
  return false;
}

async function saveAndExtractUploadedFiles(
  agentId: string,
  files: File[],
  cardTitle: string
): Promise<SpecialistCardFile[]> {
  const targetDir = getFilesDir(agentId);
  await fsp.mkdir(targetDir, { recursive: true });
  const savedList: SpecialistCardFile[] = [];

  for (const file of files) {
    if (!file || typeof file.arrayBuffer !== 'function') continue;
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new Error(`O arquivo "${file.name}" excede o limite de 30 MB.`);
    }

    const originalName = path.basename(file.name || 'arquivo');
    const safeName = originalName.replace(/[^a-zA-Z0-9._\-() ]+/g, '_').trim() || 'arquivo';
    const uid = `arq-${randomUUID().slice(0, 8)}`;
    const storedName = `${uid}_${safeName}`;
    const fullPath = path.join(targetDir, storedName);

    const buf = Buffer.from(await file.arrayBuffer());
    await fsp.writeFile(fullPath, buf);

    const mime = file.type || 'application/octet-stream';
    const extRes = await runKbPython<{
      ok?: boolean;
      status?: string;
      texto?: string;
      texto_arquivo?: string;
    }>(['extract_file', '--path', fullPath, '--mime', mime, '--title', cardTitle || safeName]);

    const statusRaw = String(extRes.parsed?.status || 'binario');
    const validStatus: SpecialistCardFile['extracao_status'] =
      statusRaw === 'ok' || statusRaw === 'multimodal' || statusRaw === 'binario' || statusRaw === 'erro'
        ? statusRaw
        : 'binario';

    savedList.push({
      id: uid,
      nome: originalName,
      arquivo_salvo: storedName,
      caminho: fullPath,
      mime,
      tamanho: file.size,
      extracao_status: validStatus,
      texto_extraido: String(extRes.parsed?.texto || ''),
      texto_arquivo: extRes.parsed?.texto_arquivo ? String(extRes.parsed.texto_arquivo) : undefined,
    });
  }

  return savedList;
}

function removePhysicalFiles(files: SpecialistCardFile[]): void {
  for (const arq of files) {
    for (const p of [arq?.caminho, arq?.texto_arquivo]) {
      if (!p) continue;
      try {
        if (fs.existsSync(p)) {
          fs.unlinkSync(p);
        }
      } catch {}
    }
  }
}

export async function GET(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const kb = readKb();
    const customAgents = readCustomAgents();
    const vaultDomains = readVaultIndexDomains();

    // Sincroniza flag tem_senha_cofre de acordo com o índice atual do Cofre
    for (const bucket of Object.values(kb.agents)) {
      if (!Array.isArray(bucket?.sites)) continue;
      for (const site of bucket.sites) {
        site.tem_senha_cofre = Boolean(
          site.tem_senha_cofre && domainHasVaultCredential(site.dominio, vaultDomains)
        ) || domainHasVaultCredential(site.dominio, vaultDomains);
      }
    }

    return NextResponse.json({
      ok: true,
      agents: kb.agents,
      customAgents,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao carregar conhecimento dos especialistas';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const denied = ensureLocalRequest(req);
  if (denied) return denied;
  try {
    const contentType = req.headers.get('content-type') || '';
    const isMultipart = contentType.includes('multipart/form-data');

    let action = '';
    let payload: Record<string, unknown> = {};
    let uploadedFiles: File[] = [];

    if (isMultipart) {
      const formData = await req.formData();
      action = String(formData.get('action') || '').trim();
      for (const [k, v] of formData.entries()) {
        if (k === 'files') {
          if (v instanceof File && v.size >= 0) uploadedFiles.push(v);
        } else if (typeof v === 'string') {
          payload[k] = v;
        }
      }
    } else {
      payload = (await req.json()) as Record<string, unknown>;
      action = String(payload.action || '').trim();
    }

    const kb = readKb();
    const nowIso = new Date().toISOString();

    if (action === 'create_card') {
      const agentId = sanitizeAgentId(String(payload.agentId || ''));
      const titulo = String(payload.titulo || '').trim() || 'Novo Card de Aprendizado';
      const instrucoes = String(payload.instrucoes || '').trim();
      if (!instrucoes && uploadedFiles.length === 0) {
        return NextResponse.json(
          { ok: false, error: 'Escreva uma instrução ou envie pelo menos um arquivo para o card.' },
          { status: 400 }
        );
      }

      const arquivos = await saveAndExtractUploadedFiles(agentId, uploadedFiles, titulo);
      const card: SpecialistLearningCard = {
        id: `card-${randomUUID().slice(0, 8)}`,
        titulo,
        instrucoes,
        ativo: true,
        criado_em: nowIso,
        atualizado_em: nowIso,
        arquivos,
      };
      const bucket = ensureBucket(kb, agentId);
      bucket.cards.unshift(card);
      writeKb(kb);
      await triggerReindexRag(agentId);
      return NextResponse.json({ ok: true, card });
    }

    if (action === 'update_card') {
      const agentId = sanitizeAgentId(String(payload.agentId || ''));
      const cardId = String(payload.cardId || '').trim();
      const bucket = ensureBucket(kb, agentId);
      const card = bucket.cards.find((c) => c.id === cardId);
      if (!card) {
        return NextResponse.json({ ok: false, error: 'Card não encontrado.' }, { status: 404 });
      }

      if (payload.titulo !== undefined) {
        const t = String(payload.titulo || '').trim();
        if (t) card.titulo = t;
      }
      if (payload.instrucoes !== undefined) {
        card.instrucoes = String(payload.instrucoes || '').trim();
      }
      if (payload.ativo !== undefined) {
        card.ativo =
          typeof payload.ativo === 'boolean'
            ? payload.ativo
            : String(payload.ativo).toLowerCase() !== 'false';
      }

      let removeIds: string[] = [];
      if (Array.isArray(payload.removeFileIds)) {
        removeIds = payload.removeFileIds.map(String);
      } else if (typeof payload.removeFileIds === 'string' && payload.removeFileIds.trim()) {
        try {
          const parsed = JSON.parse(payload.removeFileIds);
          if (Array.isArray(parsed)) removeIds = parsed.map(String);
        } catch {
          removeIds = payload.removeFileIds.split(',').map((s) => s.trim());
        }
      }

      if (removeIds.length > 0) {
        const toDelete = card.arquivos.filter((a) => removeIds.includes(a.id));
        removePhysicalFiles(toDelete);
        card.arquivos = card.arquivos.filter((a) => !removeIds.includes(a.id));
      }

      if (uploadedFiles.length > 0) {
        const added = await saveAndExtractUploadedFiles(agentId, uploadedFiles, card.titulo);
        card.arquivos.push(...added);
      }

      card.atualizado_em = nowIso;
      writeKb(kb);
      await triggerReindexRag(agentId);
      return NextResponse.json({ ok: true, card });
    }

    if (action === 'add_files_to_card') {
      const agentId = sanitizeAgentId(String(payload.agentId || ''));
      const cardId = String(payload.cardId || '').trim();
      const bucket = ensureBucket(kb, agentId);
      const card = bucket.cards.find((c) => c.id === cardId);
      if (!card) {
        return NextResponse.json({ ok: false, error: 'Card não encontrado.' }, { status: 404 });
      }
      if (uploadedFiles.length === 0) {
        return NextResponse.json({ ok: false, error: 'Nenhum arquivo recebido.' }, { status: 400 });
      }
      const added = await saveAndExtractUploadedFiles(agentId, uploadedFiles, card.titulo);
      card.arquivos.push(...added);
      card.atualizado_em = nowIso;
      writeKb(kb);
      await triggerReindexRag(agentId);
      return NextResponse.json({ ok: true, card });
    }

    if (action === 'delete_card') {
      const agentId = sanitizeAgentId(String(payload.agentId || ''));
      const cardId = String(payload.cardId || '').trim();
      const bucket = ensureBucket(kb, agentId);
      const target = bucket.cards.find((c) => c.id === cardId);
      if (!target) {
        return NextResponse.json({ ok: false, error: 'Card não encontrado.' }, { status: 404 });
      }
      removePhysicalFiles(target.arquivos || []);
      bucket.cards = bucket.cards.filter((c) => c.id !== cardId);
      writeKb(kb);
      await triggerReindexRag(agentId);
      return NextResponse.json({ ok: true });
    }

    if (action === 'save_custom_agent') {
      const nome = String(payload.nome || '').trim();
      if (!nome) {
        return NextResponse.json({ ok: false, error: 'Informe um nome para o especialista.' }, { status: 400 });
      }
      const existingId = String(payload.agentId || '').trim().toLowerCase();
      const customList = readCustomAgents();
      let target = existingId ? customList.find((c) => c.id === existingId) : undefined;

      if (!target) {
        const baseSlug =
          nome
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 24) || 'especialista';
        let finalId = RESERVED_BUILTIN_IDS.has(baseSlug) ? `${baseSlug}_custom` : baseSlug;
        while (RESERVED_BUILTIN_IDS.has(finalId) || customList.some((c) => c.id === finalId)) {
          finalId = `${baseSlug}_${randomUUID().slice(0, 4)}`;
        }
        const modoRaw = String(payload.modo_padrao || 'auto').toLowerCase();
        target = {
          id: finalId,
          nome,
          descricao: String(payload.descricao || `Especialista personalizado em ${nome}.`).trim(),
          instrucoes: String(payload.instrucoes || '').trim(),
          voz: String(payload.voz || 'Orus').trim(),
          cor: String(payload.cor || 'cyan').trim(),
          modo_padrao: modoRaw === 'profundo' ? 'profundo' : modoRaw === 'rapido' ? 'rapido' : 'auto',
          saudacao_voz: `${nome} na escuta, chefe. Como posso ajudar?`,
          criado_em: nowIso,
          atualizado_em: nowIso,
        };
        customList.push(target);
      } else {
        target.nome = nome;
        target.descricao = String(payload.descricao || target.descricao).trim();
        target.instrucoes = String(payload.instrucoes ?? target.instrucoes).trim();
        target.voz = String(payload.voz || target.voz || 'Orus').trim();
        target.cor = String(payload.cor || target.cor || 'cyan').trim();
        const modoRaw = String(payload.modo_padrao || target.modo_padrao || 'auto').toLowerCase();
        target.modo_padrao = modoRaw === 'profundo' ? 'profundo' : modoRaw === 'rapido' ? 'rapido' : 'auto';
        target.atualizado_em = nowIso;
      }

      writeCustomAgents(customList);
      return NextResponse.json({ ok: true, agent: target, customAgents: customList });
    }

    if (action === 'delete_custom_agent') {
      const targetId = sanitizeAgentId(String(payload.agentId || ''));
      if (RESERVED_BUILTIN_IDS.has(targetId)) {
        return NextResponse.json(
          { ok: false, error: 'Especialistas nativos do JARVIS não podem ser excluídos.' },
          { status: 400 }
        );
      }
      const customList = readCustomAgents();
      const filtered = customList.filter((c) => c.id !== targetId);
      writeCustomAgents(filtered);
      const bucket = kb.agents[targetId];
      if (bucket?.cards) {
        for (const c of bucket.cards) removePhysicalFiles(c.arquivos || []);
      }
      delete kb.agents[targetId];
      writeKb(kb);
      await triggerReindexRag(targetId);
      return NextResponse.json({ ok: true, customAgents: filtered });
    }

    if (action === 'sync_drive') {
      const syncRes = await runKbPython<{ ok?: boolean; synced?: boolean; reason?: string; error?: string }>([
        'sync_drive',
      ]);
      if (syncRes.code !== 0 && !syncRes.parsed?.ok) {
        return NextResponse.json(
          { ok: false, error: syncRes.stderr || 'Falha ao sincronizar com o Google Drive.' },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, sync: syncRes.parsed || { ok: true } });
    }

    if (action === 'save_site') {
      const agentId = sanitizeAgentId(String(payload.agentId || ''));
      const siteId = String(payload.siteId || '').trim();
      const nome = String(payload.nome || '').trim();
      const rawUrl = String(payload.url || '').trim();
      const instrucoes = String(payload.instrucoes || '').trim();
      const usuario = String(payload.usuario || '').trim();
      const senha = String(payload.senha || '');
      const ativo =
        payload.ativo === undefined
          ? true
          : typeof payload.ativo === 'boolean'
            ? payload.ativo
            : String(payload.ativo).toLowerCase() !== 'false';

      const { url, domain } = normalizeUrlAndDomain(rawUrl);
      if (!url || !domain) {
        return NextResponse.json({ ok: false, error: 'Informe uma URL válida para o site.' }, { status: 400 });
      }

      const metodoLogin: 'senha' | 'google' | 'chrome' =
        payload.metodo === 'google' || payload.metodo === 'chrome' ? payload.metodo : 'senha';

      let vaultMessage = '';
      let temSenhaCofre = false;
      if (metodoLogin !== 'senha') {
        // Login sem senha guardada: botão do Google ou senhas salvas no Chrome
        const credRes = await runKbPython<{ ok?: boolean; mensagem?: string }>([
          'save_credential',
          '--url',
          url,
          '--user',
          usuario,
          '--name',
          nome || domain,
          '--metodo',
          metodoLogin,
        ]);
        if (!credRes.parsed?.ok) {
          return NextResponse.json(
            { ok: false, error: credRes.parsed?.mensagem || credRes.stderr || 'Falha ao cadastrar o login no Cofre.' },
            { status: 500 }
          );
        }
        vaultMessage = String(credRes.parsed.mensagem || 'Login cadastrado no Cofre.');
        temSenhaCofre = true;
      } else if (usuario && senha) {
        const credRes = await runKbPython<{ ok?: boolean; mensagem?: string }>(
          ['save_credential', '--url', url, '--user', usuario, '--name', nome || domain],
          senha
        );
        if (!credRes.parsed?.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: credRes.parsed?.mensagem || credRes.stderr || 'Falha ao salvar credencial no Cofre do Windows.',
            },
            { status: 500 }
          );
        }
        vaultMessage = String(credRes.parsed.mensagem || 'Credencial salva no Cofre do Windows.');
        temSenhaCofre = true;
      } else {
        const vaultDomains = readVaultIndexDomains();
        temSenhaCofre = domainHasVaultCredential(domain, vaultDomains);
      }

      const bucket = ensureBucket(kb, agentId);
      let savedSite: SpecialistSiteItem | undefined;
      if (siteId) {
        savedSite = bucket.sites.find((s) => s.id === siteId);
      }

      if (savedSite) {
        savedSite.nome = nome || domain;
        savedSite.url = url;
        savedSite.dominio = domain;
        savedSite.instrucoes = instrucoes;
        if (usuario) savedSite.usuario = usuario;
        savedSite.tem_senha_cofre = temSenhaCofre;
        savedSite.metodo_login = metodoLogin;
        savedSite.ativo = ativo;
        savedSite.atualizado_em = nowIso;
      } else {
        savedSite = {
          id: `site-${randomUUID().slice(0, 8)}`,
          nome: nome || domain,
          url,
          dominio: domain,
          instrucoes,
          usuario,
          tem_senha_cofre: temSenhaCofre,
          metodo_login: metodoLogin,
          ativo,
          criado_em: nowIso,
          atualizado_em: nowIso,
        };
        bucket.sites.unshift(savedSite);
      }

      writeKb(kb);
      return NextResponse.json({ ok: true, site: savedSite, vaultMessage });
    }

    if (action === 'delete_site') {
      const agentId = sanitizeAgentId(String(payload.agentId || ''));
      const siteId = String(payload.siteId || '').trim();
      const removeFromVault = Boolean(payload.removeFromVault);
      const bucket = ensureBucket(kb, agentId);
      const target = bucket.sites.find((s) => s.id === siteId);
      if (!target) {
        return NextResponse.json({ ok: false, error: 'Site não encontrado.' }, { status: 404 });
      }
      if (removeFromVault && target.url) {
        await runKbPython(['delete_credential', '--url', target.url]);
      }
      bucket.sites = bucket.sites.filter((s) => s.id !== siteId);
      writeKb(kb);
      return NextResponse.json({ ok: true });
    }

    if (action === 'open_site') {
      const rawUrl = String(payload.url || '').trim();
      const { url } = normalizeUrlAndDomain(rawUrl);
      if (!url) {
        return NextResponse.json({ ok: false, error: 'Informe uma URL válida para abrir.' }, { status: 400 });
      }
      const openRes = await runKbPython<{ ok?: boolean; mensagem?: string }>([
        'open_site',
        '--url',
        url,
      ]);
      if (openRes.code !== 0 && !openRes.parsed?.ok) {
        return NextResponse.json(
          { ok: false, error: openRes.parsed?.mensagem || openRes.stderr || 'Falha ao abrir Chrome do JARVIS.' },
          { status: 500 }
        );
      }
      return NextResponse.json({
        ok: true,
        mensagem: openRes.parsed?.mensagem || 'Site aberto no Chrome dedicado do JARVIS.',
      });
    }

    return NextResponse.json({ ok: false, error: `Ação inválida: ${action || '(vazia)'}` }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno na API de especialistas';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
