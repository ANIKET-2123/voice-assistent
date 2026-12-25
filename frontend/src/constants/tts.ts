import { LANGUAGES } from './languages';
import type { LanguageItem, TTSSpeakerOption } from '../types';

export const DEFAULT_TTS_MAX_TEXT_LENGTH = 2500;
export const DEFAULT_TTS_SPEAKER_ID = 'shubh_enhi_ads';

/** Languages accepted by Sarvam Bulbul v4 Flash (excludes Auto-Detect). */
export const TTS_LANGUAGES: LanguageItem[] = LANGUAGES.filter((lang) => lang.code !== 'unknown');

/**
 * Fallback curated catalog matching verified Bulbul v4 Flash persona IDs
 * documented at docs.sarvam.ai. Live health response overrides this when available.
 */
export const DEFAULT_TTS_SPEAKERS: TTSSpeakerOption[] = [
  {
    id: 'shubh_enhi_ads',
    name: 'Shubh',
    style: 'Ads / Energetic',
    recommended_language: 'en-IN',
    description: 'Official Bulbul v4 Flash default voice — clear and engaging.',
  },
  {
    id: 'simran_en_customer',
    name: 'Simran',
    style: 'Customer Service',
    recommended_language: 'en-IN',
    description: 'Warm, articulate English persona ideal for survey prompts.',
  },
  {
    id: 'kavya_hi_conversational',
    name: 'Kavya',
    style: 'Conversational',
    recommended_language: 'hi-IN',
    description: 'Natural, friendly conversational tone well-suited for Hindi & Indic surveys.',
  },
  {
    id: 'ritu_hi_customer',
    name: 'Ritu',
    style: 'Customer Care',
    recommended_language: 'hi-IN',
    description: 'Polite, crisp support-agent cadence for guided questions.',
  },
  {
    id: 'ishita_hi_devotional',
    name: 'Ishita',
    style: 'Calm / Narrative',
    recommended_language: 'hi-IN',
    description: 'Gentle, measured narration style for relaxed listening.',
  },
];

export const SAMPLE_SURVEY_PROMPTS: Array<{
  label: string;
  language_code: string;
  text: string;
}> = [
  {
    label: 'English',
    language_code: 'en-IN',
    text: 'Namaste! Welcome to our community feedback survey. On a scale of one to five, how satisfied are you with our local digital services?',
  },
  {
    label: 'हिन्दी',
    language_code: 'hi-IN',
    text: 'नमस्ते! हमारे सर्वे में आपका स्वागत है। कृपया बताएं कि आप हमारी सेवाओं से कितने संतुष्ट हैं?',
  },
  {
    label: 'ಕನ್ನಡ',
    language_code: 'kn-IN',
    text: 'ನಮಸ್ಕಾರ! ನಮ್ಮ ಸಮೀಕ್ಷೆಗೆ ಸ್ವಾಗತ. ನಮ್ಮ ಸೇವೆಗಳ ಬಗ್ಗೆ ನಿಮ್ಮ ಅಭಿಪ್ರಾಯವನ್ನು ದಯವಿಟ್ಟು ಹಂಚಿಕೊಳ್ಳಿ.',
  },
  {
    label: 'தமிழ்',
    language_code: 'ta-IN',
    text: 'வணக்கம்! எங்கள் கருத்துக்கணிப்புக்கு வரவேற்கிறோம். எங்கள் சேவைகள் குறித்து உங்கள் அனுபவத்தை பகிரவும்.',
  },
];
