export type VoiceGender = 'masculina' | 'feminina';
export type JarvisVoiceStyle = 'descolado' | 'executivo';
export type JarvisLiveModel =
  | 'gemini-3.8-live'
  | 'gemini-2.5-flash-native-audio-preview-12-2025';

export interface GeminiVoicePreset {
  name: string;
  gender: VoiceGender;
  subtitle: string;
}

export interface JarvisVoiceConfig {
  voice: string;
  style: JarvisVoiceStyle;
  model: JarvisLiveModel;
}

export const MASCULINE_VOICES: GeminiVoicePreset[] = [
  { name: 'Achird', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Algenib', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Algieba', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Alnilam', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Charon', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Enceladus', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Fenrir', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Iapetus', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Orus', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Puck', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Rasalgethi', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Sadachbia', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Sadaltager', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Schedar', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Umbriel', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
  { name: 'Zubenelgenubi', gender: 'masculina', subtitle: 'Masculina · preset Gemini' },
];

export const FEMININE_VOICES: GeminiVoicePreset[] = [
  { name: 'Achernar', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Aoede', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Autonoe', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Callirrhoe', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Despina', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Erinome', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Gacrux', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Kore', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Laomedeia', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Leda', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Pulcherrima', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Sulafat', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Vindemiatrix', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
  { name: 'Zephyr', gender: 'feminina', subtitle: 'Feminina · preset Gemini' },
];

export const ALL_GEMINI_VOICES: GeminiVoicePreset[] = [
  ...MASCULINE_VOICES,
  ...FEMININE_VOICES,
];

export const VALID_VOICE_NAMES = new Set(ALL_GEMINI_VOICES.map((v) => v.name));

export function getVoicePreset(name: string): GeminiVoicePreset {
  const found = ALL_GEMINI_VOICES.find(
    (v) => v.name.toLowerCase() === String(name || '').trim().toLowerCase()
  );
  return found ?? MASCULINE_VOICES.find((v) => v.name === 'Charon')!;
}
