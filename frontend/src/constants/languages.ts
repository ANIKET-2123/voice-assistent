import type { LanguageItem } from '../types';

export const DEFAULT_MAX_RECORDING_SECONDS = 29;

/**
 * Languages supported by VoiceSathi Phase 1 mapped to Sarvam Saaras v4 BCP-47 codes.
 * Odia uses `od-IN` per Sarvam Speech-to-Text REST documentation.
 */
export const LANGUAGES: LanguageItem[] = [
  {
    code: 'unknown',
    name: 'Auto-Detect',
    nativeLabel: 'Automatic',
    hint: 'Let Saaras v4 detect your spoken language',
  },
  { code: 'en-IN', name: 'English', nativeLabel: 'English', hint: 'Indian & global English' },
  { code: 'hi-IN', name: 'Hindi', nativeLabel: 'हिन्दी', hint: 'Devanagari script' },
  { code: 'kn-IN', name: 'Kannada', nativeLabel: 'ಕನ್ನಡ', hint: 'Kannada script' },
  { code: 'ta-IN', name: 'Tamil', nativeLabel: 'தமிழ்', hint: 'Tamil script' },
  { code: 'te-IN', name: 'Telugu', nativeLabel: 'తెలుగు', hint: 'Telugu script' },
  { code: 'bn-IN', name: 'Bengali', nativeLabel: 'বাংলা', hint: 'Bengali script' },
  { code: 'mr-IN', name: 'Marathi', nativeLabel: 'मराठी', hint: 'Devanagari script' },
  { code: 'ml-IN', name: 'Malayalam', nativeLabel: 'മലയാളം', hint: 'Malayalam script' },
  { code: 'gu-IN', name: 'Gujarati', nativeLabel: 'ગુજરાતી', hint: 'Gujarati script' },
  { code: 'pa-IN', name: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', hint: 'Gurmukhi script' },
  { code: 'od-IN', name: 'Odia', nativeLabel: 'ଓଡ଼ିଆ', hint: 'Odia script' },
];

export function getLanguageByCode(code: string | null | undefined): LanguageItem | undefined {
  if (!code) return undefined;
  return LANGUAGES.find((lang) => lang.code === code);
}
