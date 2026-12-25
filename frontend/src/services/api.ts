import type {
  ActiveSessionSummary,
  AnalyticsLanguages,
  AnalyticsOverview,
  AnalyticsTrends,
  ApiErrorPayload,
  ConversationSessionResponse,
  GeneratedSurveyDraft,
  HealthResponse,
  PaginatedResult,
  SurveyAnalyticsSummary,
  SurveyCreatorMessage,
  SurveyDetail,
  SurveyDraftRecord,
  SurveyInsightsResponse,
  SurveyQuestionDef,
  SurveyQuestionsAnalytics,
  SurveyResponseRow,
  SurveySummary,
  TTSRequestPayload,
  TTSResponse,
  TranscriptionMode,
  TranscriptionResult,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId?: string | null;

  constructor(message: string, status: number, code = 'API_ERROR', requestId?: string | null) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function getExtensionFromMime(mimeType: string): string {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'audio/webm': 'webm',
    'video/webm': 'webm',
    'audio/mp4': 'm4a',
    'audio/m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/wave': 'wav',
    'audio/mpeg': 'mp3',
    'audio/aac': 'aac',
    'audio/flac': 'flac',
  };
  return map[base] ?? 'webm';
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE}/api/health`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    throw new ApiClientError(
      'Unable to reach backend health endpoint.',
      response.status,
      'HEALTH_CHECK_FAILED'
    );
  }

  return (await response.json()) as HealthResponse;
}

export interface TranscribeParams {
  audioBlob: Blob;
  mimeType: string;
  languageCode: string;
  mode: TranscriptionMode;
  timeoutMs?: number;
}

export async function transcribeAudio({
  audioBlob,
  mimeType,
  languageCode,
  mode,
  timeoutMs = 35_000,
}: TranscribeParams): Promise<TranscriptionResult> {
  if (!audioBlob || audioBlob.size === 0) {
    throw new ApiClientError(
      'The recorded audio clip is empty. Please record again and speak into your microphone.',
      400,
      'EMPTY_AUDIO'
    );
  }

  const effectiveMime = mimeType || audioBlob.type || 'audio/webm';
  const extension = getExtensionFromMime(effectiveMime);
  const filename = `voicesathi-recording-${Date.now()}.${extension}`;

  const formData = new FormData();
  formData.append('file', audioBlob, filename);
  formData.append('language_code', languageCode);
  formData.append('mode', mode);

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE}/api/transcribe`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });

    if (!response.ok) {
      let message = `Transcription failed (HTTP ${response.status}).`;
      let code = 'TRANSCRIPTION_FAILED';
      let requestId: string | null | undefined;

      try {
        const body = (await response.json()) as ApiErrorPayload;
        if (body.error?.message) message = body.error.message;
        if (body.error?.code) code = body.error.code;
        requestId = body.error?.request_id;
      } catch {
        // Keep generic message if response body is not JSON
      }

      throw new ApiClientError(message, response.status, code, requestId);
    }

    return (await response.json()) as TranscriptionResult;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError(
        'Transcription request timed out. Please try again with a shorter recording.',
        504,
        'CLIENT_TIMEOUT'
      );
    }
    throw new ApiClientError(
      'Could not connect to the VoiceSathi backend server. Ensure FastAPI is running on port 8000.',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export async function synthesizeSpeech(
  payload: TTSRequestPayload,
  timeoutMs = 35_000
): Promise<TTSResponse> {
  const cleanText = payload.text.trim();
  if (!cleanText) {
    throw new ApiClientError('Please enter text to generate speech.', 400, 'EMPTY_TEXT');
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE}/api/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        text: cleanText,
        language_code: payload.language_code,
        speaker: payload.speaker,
        output_format: payload.output_format ?? 'wav',
        pace: payload.pace ?? 1.0,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      let message = `Voice generation failed (HTTP ${response.status}).`;
      let code = 'TTS_FAILED';
      let requestId: string | null | undefined;

      try {
        const body = (await response.json()) as ApiErrorPayload;
        if (body.error?.message) message = body.error.message;
        if (body.error?.code) code = body.error.code;
        requestId = body.error?.request_id;
      } catch {
        // Keep generic message if response body is not JSON
      }

      throw new ApiClientError(message, response.status, code, requestId);
    }

    return (await response.json()) as TTSResponse;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError(
        'Voice generation request timed out. Please try again with shorter text.',
        504,
        'CLIENT_TIMEOUT'
      );
    }
    throw new ApiClientError(
      'Could not connect to the VoiceSathi backend server. Ensure FastAPI is running on port 8000.',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export function base64ToBlobUrl(base64Audio: string, mimeType: string): string {
  const binary = window.atob(base64Audio);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

// --- Phase 3: Surveys & AI Conversation Engine API client ---

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  timeoutMs = 30_000
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers ?? {}),
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      let message = `Request failed (HTTP ${response.status}).`;
      let code = 'API_ERROR';
      let requestId: string | null | undefined;
      try {
        const body = (await response.json()) as ApiErrorPayload;
        if (body.error?.message) message = body.error.message;
        if (body.error?.code) code = body.error.code;
        requestId = body.error?.request_id;
      } catch {
        // Leave fallback error message
      }
      throw new ApiClientError(message, response.status, code, requestId);
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError(
        'The request timed out. Please try again.',
        504,
        'CLIENT_TIMEOUT'
      );
    }
    throw new ApiClientError(
      'Could not connect to the VoiceSathi backend server. Ensure FastAPI is running on port 8000.',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export async function listSurveys(activeOnly = false): Promise<SurveySummary[]> {
  const qs = activeOnly ? '?active_only=true' : '';
  return requestJson<SurveySummary[]>(`/api/surveys${qs}`, { method: 'GET' });
}

export async function getSurveyDetail(surveyId: string): Promise<SurveyDetail> {
  return requestJson<SurveyDetail>(`/api/surveys/${encodeURIComponent(surveyId)}`, {
    method: 'GET',
  });
}

export interface SaveSurveyPayload {
  id?: string;
  title: string;
  description: string;
  supported_languages: string[];
  welcome_message?: string;
  completion_message?: string;
  questions: SurveyQuestionDef[];
}

export async function createSurvey(payload: SaveSurveyPayload): Promise<SurveyDetail> {
  return requestJson<SurveyDetail>('/api/surveys', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateSurvey(
  surveyId: string,
  payload: SaveSurveyPayload
): Promise<SurveyDetail> {
  return requestJson<SurveyDetail>(`/api/surveys/${encodeURIComponent(surveyId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function setSurveyActiveStatus(
  surveyId: string,
  isActive: boolean
): Promise<SurveyDetail> {
  return requestJson<SurveyDetail>(
    `/api/surveys/${encodeURIComponent(surveyId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    }
  );
}

export async function deleteSurvey(surveyId: string): Promise<{ status: string; survey_id: string }> {
  return requestJson<{ status: string; survey_id: string }>(
    `/api/surveys/${encodeURIComponent(surveyId)}`,
    { method: 'DELETE' }
  );
}

export async function listSurveyResponses(
  surveyId: string,
  limit = 50,
  offset = 0
): Promise<PaginatedResult<SurveyResponseRow> & { survey_id: string }> {
  return requestJson(
    `/api/surveys/${encodeURIComponent(surveyId)}/responses?limit=${limit}&offset=${offset}`,
    { method: 'GET' }
  );
}

export async function downloadSurveyCsv(surveyId: string): Promise<void> {
  const response = await fetch(
    `${API_BASE}/api/surveys/${encodeURIComponent(surveyId)}/export`,
    { method: 'GET' }
  );
  if (!response.ok) {
    throw new ApiClientError('Failed to export survey CSV.', response.status, 'EXPORT_FAILED');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `voicesathi-${surveyId}-responses.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function listActiveSessions(
  limit = 50,
  offset = 0
): Promise<PaginatedResult<ActiveSessionSummary>> {
  return requestJson(
    `/api/conversations/active?limit=${limit}&offset=${offset}`,
    { method: 'GET' }
  );
}

export async function resumeConversation(
  sessionId: string
): Promise<ConversationSessionResponse> {
  return requestJson<ConversationSessionResponse>(
    `/api/conversations/${encodeURIComponent(sessionId)}/resume`,
    { method: 'POST' }
  );
}

// --- Phase 6: Analytics Dashboard API client ---

export interface AnalyticsQuery {
  preset?: string;
  dateFrom?: string;
  dateTo?: string;
  languageCode?: string;
  surveyId?: string;
  enableAi?: boolean;
}

function buildAnalyticsQs(q: AnalyticsQuery): string {
  const params = new URLSearchParams();
  if (q.dateFrom) params.set('date_from', q.dateFrom);
  if (q.dateTo) params.set('date_to', q.dateTo);
  if (!q.dateFrom && !q.dateTo && q.preset) params.set('preset', q.preset);
  if (q.languageCode && q.languageCode !== 'all') params.set('language_code', q.languageCode);
  if (q.surveyId) params.set('survey_id', q.surveyId);
  if (q.enableAi) params.set('enable_ai', 'true');
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchAnalyticsOverview(q: AnalyticsQuery): Promise<AnalyticsOverview> {
  return requestJson<AnalyticsOverview>(`/api/analytics/overview${buildAnalyticsQs(q)}`);
}

export async function fetchAnalyticsTrends(q: AnalyticsQuery): Promise<AnalyticsTrends> {
  return requestJson<AnalyticsTrends>(`/api/analytics/trends${buildAnalyticsQs(q)}`);
}

export async function fetchAnalyticsLanguages(q: AnalyticsQuery): Promise<AnalyticsLanguages> {
  return requestJson<AnalyticsLanguages>(`/api/analytics/languages${buildAnalyticsQs(q)}`);
}

export async function fetchSurveyAnalyticsSummary(
  surveyId: string,
  q: AnalyticsQuery
): Promise<SurveyAnalyticsSummary> {
  return requestJson<SurveyAnalyticsSummary>(
    `/api/analytics/surveys/${encodeURIComponent(surveyId)}/summary${buildAnalyticsQs({ ...q, surveyId: undefined })}`
  );
}

export async function fetchSurveyQuestionsAnalytics(
  surveyId: string,
  q: AnalyticsQuery
): Promise<SurveyQuestionsAnalytics> {
  return requestJson<SurveyQuestionsAnalytics>(
    `/api/analytics/surveys/${encodeURIComponent(surveyId)}/questions${buildAnalyticsQs({ ...q, surveyId: undefined })}`
  );
}

export async function fetchSurveyInsights(
  surveyId: string,
  q: AnalyticsQuery
): Promise<SurveyInsightsResponse> {
  return requestJson<SurveyInsightsResponse>(
    `/api/analytics/surveys/${encodeURIComponent(surveyId)}/insights${buildAnalyticsQs({ ...q, surveyId: undefined })}`,
    {},
    40_000
  );
}

// --- AI Survey Creator API client ---

export async function generateSurveyDraft(
  prompt: string,
  preferredLanguages: string[]
): Promise<{ assistant_message: string; draft: GeneratedSurveyDraft; status: string }> {
  return requestJson(
    '/api/survey-creator/generate',
    {
      method: 'POST',
      body: JSON.stringify({ prompt, preferred_languages: preferredLanguages }),
    },
    45_000
  );
}

export async function refineSurveyDraft(
  currentDraft: GeneratedSurveyDraft,
  instruction: string
): Promise<{ assistant_message: string; draft: GeneratedSurveyDraft; status: string }> {
  return requestJson(
    '/api/survey-creator/refine',
    {
      method: 'POST',
      body: JSON.stringify({ current_draft: currentDraft, instruction }),
    },
    45_000
  );
}

export async function saveSurveyDraft(
  draft: GeneratedSurveyDraft,
  conversationHistory: SurveyCreatorMessage[],
  draftId?: string | null
): Promise<SurveyDraftRecord> {
  return requestJson('/api/survey-creator/save-draft', {
    method: 'POST',
    body: JSON.stringify({
      draft_id: draftId ?? null,
      draft,
      conversation_history: conversationHistory,
    }),
  });
}

export async function publishSurveyDraft(
  draft: GeneratedSurveyDraft,
  approved: boolean,
  draftId?: string | null
): Promise<{ status: string; survey: SurveyDetail }> {
  return requestJson('/api/survey-creator/publish', {
    method: 'POST',
    body: JSON.stringify({
      draft_id: draftId ?? null,
      draft,
      approved,
    }),
  });
}

export async function listSurveyDrafts(): Promise<SurveyDraftRecord[]> {
  return requestJson<SurveyDraftRecord[]>('/api/survey-creator/drafts', { method: 'GET' });
}

export async function startConversation(
  surveyId: string,
  languageCode: string,
  participantName?: string | null
): Promise<ConversationSessionResponse> {
  return requestJson<ConversationSessionResponse>('/api/conversations/start', {
    method: 'POST',
    body: JSON.stringify({
      survey_id: surveyId,
      language_code: languageCode,
      participant_name: participantName?.trim() || null,
    }),
  });
}

export async function respondToConversation(
  sessionId: string,
  responseText: string,
  detectedLanguage?: string | null,
  detectedLanguageConfidence?: number | null
): Promise<ConversationSessionResponse> {
  return requestJson<ConversationSessionResponse>(
    `/api/conversations/${encodeURIComponent(sessionId)}/respond`,
    {
      method: 'POST',
      body: JSON.stringify({
        response_text: responseText,
        detected_language: detectedLanguage ?? null,
        detected_language_confidence: detectedLanguageConfidence ?? null,
      }),
    },
    35_000
  );
}

export async function switchConversationLanguage(
  sessionId: string,
  languageCode: string
): Promise<ConversationSessionResponse> {
  return requestJson<ConversationSessionResponse>(
    `/api/conversations/${encodeURIComponent(sessionId)}/language`,
    {
      method: 'POST',
      body: JSON.stringify({ language_code: languageCode }),
    }
  );
}

export async function repeatConversationQuestion(
  sessionId: string
): Promise<ConversationSessionResponse> {
  return requestJson<ConversationSessionResponse>(
    `/api/conversations/${encodeURIComponent(sessionId)}/repeat`,
    { method: 'POST' }
  );
}

export async function skipConversationQuestion(
  sessionId: string
): Promise<ConversationSessionResponse> {
  return requestJson<ConversationSessionResponse>(
    `/api/conversations/${encodeURIComponent(sessionId)}/skip`,
    { method: 'POST' }
  );
}

export async function completeConversation(
  sessionId: string
): Promise<ConversationSessionResponse> {
  return requestJson<ConversationSessionResponse>(
    `/api/conversations/${encodeURIComponent(sessionId)}/complete`,
    { method: 'POST' }
  );
}
