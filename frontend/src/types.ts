export type TranscriptionMode = 'transcribe' | 'codemix';

export type MicPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

export type RecorderStatus =
  | 'idle'
  | 'requesting_mic'
  | 'recording'
  | 'finalizing'
  | 'processing'
  | 'error';

export interface LanguageItem {
  code: string;
  name: string;
  nativeLabel: string;
  hint: string;
}

export type TTSAudioFormat = 'wav' | 'mp3' | 'flac' | 'aac' | 'opus';

export interface TTSSpeakerOption {
  id: string;
  name: string;
  style: string;
  recommended_language: string;
  description: string;
}

export interface TTSRequestPayload {
  text: string;
  language_code: string;
  speaker: string;
  output_format?: TTSAudioFormat;
  pace?: number;
}

export interface TTSResponse {
  request_id: string;
  audio_base64: string;
  audio_format: TTSAudioFormat;
  mime_type: string;
  sample_rate: number;
  audio_size_bytes: number;
  model: string;
  speaker: string;
  language_code: string;
  language_name: string;
  text_length: number;
  pace: number;
  processing_time_ms: number;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  phase: number;
  environment: string;
  sarvam_configured: boolean;
  stt_model: string;
  max_audio_size_bytes: number;
  max_recording_seconds: number;
  supported_languages: Array<{ code: string; name: string }>;
  supported_modes: TranscriptionMode[];
  // Phase 2 TTS metadata
  tts_model?: string;
  tts_default_speaker?: string;
  tts_default_format?: TTSAudioFormat;
  tts_max_text_length?: number;
  tts_supported_languages?: Array<{ code: string; name: string }>;
  tts_speakers?: TTSSpeakerOption[];
  tts_supported_formats?: TTSAudioFormat[];
  // Phase 3 LLM metadata
  llm_configured?: boolean;
  llm_model?: string;
  // Phase 5 Database metadata
  database_ok?: boolean;
  database_engine?: string;
}

export interface TranscriptionResult {
  request_id: string;
  transcript: string;
  language_code: string | null;
  language_name: string | null;
  language_probability: number | null;
  mode: TranscriptionMode;
  model: string;
  audio_format: string;
  audio_size_bytes: number;
  processing_time_ms: number;
}

export interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    request_id?: string | null;
  };
}

// --- Phase 3: Surveys & AI Conversation Engine ---

export interface SurveySummary {
  id: string;
  title: string;
  description: string;
  supported_languages: string[];
  question_count: number;
  version?: number;
  is_active?: boolean;
  session_count?: number;
  created_at: string;
  updated_at?: string;
}

export interface SurveyQuestionDef {
  id: string;
  text: string;
  type: 'open_ended' | 'yes_no' | 'multiple_choice' | 'rating';
  required: boolean;
  options: string[];
  max_follow_ups: number;
  follow_up_hint?: string | null;
}

export interface SurveyDetail {
  id: string;
  title: string;
  description: string;
  supported_languages: string[];
  welcome_message?: string;
  completion_message?: string;
  questions: SurveyQuestionDef[];
  version: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ActiveSessionSummary {
  session_id: string;
  survey_id: string;
  survey_title: string;
  survey_version: number;
  preferred_language: string;
  participant_name?: string;
  state: string;
  current_question_id: string | null;
  current_question_index: number;
  total_questions: number;
  answered_count: number;
  follow_up_count: number;
  created_at: string;
  last_activity_at: string;
}

export interface SurveyResponseRow {
  participant_name?: string;
  session_id: string;
  survey_id: string;
  session_status: string;
  question_id: string;
  question_text: string;
  question_type: string;
  raw_response: string;
  normalized_interpretation: string;
  structured_value: unknown;
  original_language: string | null;
  preferred_language: string;
  is_code_mixed: boolean;
  confidence: number;
  skipped: boolean;
  timestamp: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

// --- Phase 6: Analytics Dashboard ---

export interface AnalyticsLangLabel {
  code: string;
  english_name: string;
  native_name: string;
}

export interface AnalyticsOverview {
  total_surveys: number;
  active_surveys: number;
  total_sessions: number;
  completed_sessions: number;
  incomplete_sessions: number;
  abandoned_sessions: number;
  failed_sessions: number;
  abandoned_threshold_hours: number;
  completion_rate_percent: number;
  total_recorded_answers: number;
  non_skipped_answers: number;
  avg_questions_answered_per_session: number;
  avg_session_duration_seconds: number | null;
  code_mixed_response_count: number;
  code_mixed_percentage: number;
  language_distribution: Array<AnalyticsLangLabel & { count: number; percentage: number }>;
  metric_definitions: Record<string, string>;
}

export interface TrendPoint {
  date: string;
  sessions_started: number;
  sessions_completed: number;
  response_count: number;
  completion_rate_percent: number;
}

export interface AnalyticsTrends {
  timezone: string;
  survey_id: string | null;
  points: TrendPoint[];
}

export interface AnalyticsLanguages {
  total_sessions: number;
  total_responses: number;
  total_code_mixed_responses: number;
  code_mixed_percentage: number;
  total_language_switches: number;
  preferred_language_distribution: Array<
    AnalyticsLangLabel & {
      session_count: number;
      completed_count: number;
      response_count: number;
      session_percentage: number;
      completion_rate_percent: number;
    }
  >;
  original_response_language_distribution: Array<
    AnalyticsLangLabel & {
      response_count: number;
      code_mixed_count: number;
      percentage: number;
      code_mixed_percentage: number;
    }
  >;
  language_switch_transitions: Array<{
    from_language: AnalyticsLangLabel;
    to_language: AnalyticsLangLabel;
    count: number;
  }>;
}

export interface SurveyAnalyticsSummary {
  survey_id: string;
  title: string;
  description: string;
  current_version: number;
  is_active: boolean;
  total_sessions: number;
  completed_sessions: number;
  incomplete_sessions: number;
  abandoned_sessions: number;
  failed_sessions: number;
  completion_rate_percent: number;
  total_recorded_answers: number;
  non_skipped_answers: number;
  code_mixed_response_count: number;
  code_mixed_percentage: number;
  avg_session_duration_seconds: number | null;
  version_breakdown: Array<{ version: number; session_count: number }>;
  language_distribution: Array<AnalyticsLangLabel & { count: number; percentage: number }>;
}

export interface QuestionBucket {
  label: string;
  count: number;
  percentage: number;
}

export interface QuestionAnalyticsItem {
  survey_version: number;
  question_id: string;
  question_text: string;
  question_type: string;
  required: boolean;
  reached_count: number;
  answered_count: number;
  skipped_count: number;
  completion_rate_percent: number;
  skip_rate_percent: number;
  distribution: {
    average_rating?: number | null;
    median_rating?: number | null;
    valid_rating_count?: number;
    buckets?: QuestionBucket[];
    yes_count?: number;
    no_count?: number;
    other_count?: number;
    response_count?: number;
    sample_responses?: Array<{
      text: string;
      original_language: string | null;
      is_code_mixed: boolean;
    }>;
  };
}

export interface SurveyQuestionsAnalytics {
  survey_id: string;
  questions: QuestionAnalyticsItem[];
}

export interface SurveyInsightsResponse {
  status: 'ok' | 'disabled' | 'insufficient_data';
  message: string;
  cached: boolean;
  scope: {
    survey_id: string;
    survey_version: number;
    sample_size: number;
    total_open_ended_responses: number;
    ai_generated: boolean;
    model?: string;
  };
  insights: {
    summary: string;
    common_themes: string[];
    positive_feedback: string[];
    complaints: string[];
    suggestions: string[];
    emerging_issues: string[];
    representative_quotes: string[];
  } | null;
}

// --- AI Survey Creator types ---

export interface GeneratedQuestion {
  question_id: string;
  question_text: string;
  question_type: 'open_ended' | 'yes_no' | 'multiple_choice' | 'rating';
  required: boolean;
  localized_question_text: Record<string, string>;
  answer_options: string[];
  localized_options: Record<string, string[]>;
  validation_rules: Record<string, unknown>;
  maximum_follow_ups: number;
}

export interface GeneratedSurveyDraft {
  survey_id: string;
  title: string;
  localized_title: Record<string, string>;
  description: string;
  localized_description: Record<string, string>;
  target_audience: string;
  supported_languages: string[];
  estimated_completion_time: string;
  welcome_message: string;
  completion_message: string;
  maximum_follow_ups: number;
  questions: GeneratedQuestion[];
}

export interface SurveyCreatorMessage {
  role: 'admin' | 'assistant';
  text: string;
  timestamp: string;
}

export interface SurveyDraftRecord {
  draft_id: string;
  title: string;
  description: string;
  status: 'draft' | 'published';
  published_survey_id: string | null;
  draft: GeneratedSurveyDraft;
  conversation_history: SurveyCreatorMessage[];
  created_at: string;
  updated_at: string;
}

export interface ActiveQuestion {
  id: string;
  text: string;
  type: 'open_ended' | 'yes_no' | 'multiple_choice' | 'rating';
  required: boolean;
  options: string[];
  canonical_options?: string[];
  localized_fallback?: boolean;
  max_follow_ups: number;
  index: number;
  total: number;
}

export interface ConversationMessage {
  role: 'assistant' | 'participant';
  text: string;
  state: string;
  question_id: string | null;
  timestamp: string;
}

export interface StructuredAnswer {
  question_id: string;
  question_text: string;
  question_type: string;
  raw_response: string;
  structured_value: unknown;
  interpretation: string;
  normalized_interpretation?: string;
  original_language?: string | null;
  is_code_mixed?: boolean;
  confidence: number;
  skipped: boolean;
  follow_ups_asked: number;
  answered_at: string;
}

export interface ResponseAnalysisSummary {
  answer_interpretation: string;
  normalized_interpretation?: string | null;
  is_relevant: boolean;
  is_sufficient: boolean;
  needs_clarification: boolean;
  wants_to_skip: boolean;
  structured_answer: unknown;
  suggested_follow_up: string | null;
  next_action: string;
  confidence: number;
  detected_language?: string | null;
  is_code_mixed?: boolean;
  requested_language_switch?: string | null;
}

export interface ConversationProgress {
  answered_count: number;
  total_questions: number;
  current_index: number;
  percent: number;
}

export interface ConversationSessionResponse {
  session_id: string;
  survey_id: string;
  survey_title: string;
  language_code: string;
  preferred_language?: string;
  participant_name?: string | null;
  detected_language?: string | null;
  detected_language_confidence?: number | null;
  is_code_mixed?: boolean;
  language_fallback_used?: boolean;
  language_switch_message?: string | null;
  language_switch_history?: Array<Record<string, string>>;
  recommended_speaker?: string;
  state: string;
  assistant_message: string;
  current_question_id: string | null;
  current_question: ActiveQuestion | null;
  follow_up_count: number;
  max_follow_ups: number;
  next_action: string;
  answers: Record<string, StructuredAnswer>;
  messages: ConversationMessage[];
  is_complete: boolean;
  progress: ConversationProgress;
  last_analysis: ResponseAnalysisSummary | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}
