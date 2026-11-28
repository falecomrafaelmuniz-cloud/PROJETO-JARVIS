import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  getVoicePreset,
  type JarvisLiveModel,
  type JarvisVoiceConfig,
  type JarvisVoiceStyle,
  VALID_VOICE_NAMES,
} from '@/lib/jarvis-voices';

export const revalidate = 0;

function getConfigPath(): string {
  return path.resolve(process.cwd(), '..', 'backend', 'jarvis_voz_config.json');
}

function normalizeStyle(raw: unknown): JarvisVoiceStyle {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'executivo' || s.includes('serio') || s.includes('sério')) {
    return 'executivo';
  }
  return 'descolado';
}

function normalizeModel(raw: unknown, rawStyle?: unknown): JarvisLiveModel {
  const m = String(raw || '').trim();
  if (m === 'gemini-2.5-flash-native-audio-preview-12-2025') {
    return 'gemini-2.5-flash-native-audio-preview-12-2025';
  }
  if (String(rawStyle || '').trim().toLowerCase() === 'classico') {
    return 'gemini-2.5-flash-native-audio-preview-12-2025';
  }
  return 'gemini-3.8-live';
}

function normalizeVoice(rawVoice: unknown, style: JarvisVoiceStyle): string {
  const candidate = String(rawVoice || '').trim();
  if (candidate) {
    const preset = getVoicePreset(candidate);
    if (VALID_VOICE_NAMES.has(preset.name)) {
      return preset.name;
    }
  }
  return style === 'executivo' ? 'Charon' : 'Puck';
}

function readSavedConfig(): JarvisVoiceConfig {
  try {
    const cfgPath = getConfigPath();
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const style = normalizeStyle(parsed?.style);
      const model = normalizeModel(parsed?.model, parsed?.style);
      const voice = normalizeVoice(parsed?.voice, style);
      return { voice, style, model };
    }
  } catch {
    // fallback
  }
  return {
    voice: 'Puck',
    style: 'descolado',
    model: 'gemini-3.8-live',
  };
}

export async function GET() {
  const config = readSavedConfig();
  return NextResponse.json({
    status: 'ok',
    ...config,
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const current = readSavedConfig();
    const style = body?.style !== undefined ? normalizeStyle(body.style) : current.style;
    const model =
      body?.model !== undefined ? normalizeModel(body.model, body?.style) : current.model;
    const voice =
      body?.voice !== undefined ? normalizeVoice(body.voice, style) : current.voice;

    const nextConfig: JarvisVoiceConfig = { voice, style, model };
    const cfgPath = getConfigPath();
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ ...nextConfig, updated_at: new Date().toISOString() }, null, 2),
      'utf8'
    );
    return NextResponse.json({ status: 'ok', ...nextConfig });
  } catch (error) {
    return NextResponse.json(
      {
        status: 'error',
        message: error instanceof Error ? error.message : 'Erro ao salvar configuração de voz.',
      },
      { status: 500 }
    );
  }
}
