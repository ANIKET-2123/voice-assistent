# VoiceSathi — Multilingual AI Voice Survey Agent

**Current Scope: Phases 1–6 (STT, TTS, AI Survey, Multilingual, SQLite & Analytics Dashboard)**

VoiceSathi is a modern, multilingual voice survey MVP built with **React + TypeScript + Tailwind CSS + Vite** on the frontend and **Python + FastAPI + HTTPX** on the backend, integrated with the official **Sarvam AI Saaras v4 Speech-to-Text REST API**.

---

## Architecture

```text
voicesathi/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, validation, routes & error handlers
│   │   ├── config.py            # Environment config, supported languages & MIME rules
│   │   ├── schemas.py           # Pydantic request/response contracts
│   │   └── services/
│   │       ├── __init__.py      # SpeechToTextProvider protocol & future phase boundaries
│   │       └── sarvam_stt.py    # Sarvam Saaras v4 REST client (multipart/form-data)
│   ├── tests/
│   │   ├── test_api.py          # Endpoint tests (mocked STT, zero API credits consumed)
│   │   └── test_sarvam_stt.py   # Sarvam client unit tests
│   ├── .env.example
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── LanguageSelector.tsx
│   │   │   ├── VoiceRecorder.tsx
│   │   │   ├── TranscriptCard.tsx
│   │   │   └── ConversationPreview.tsx
│   │   ├── constants/
│   │   │   └── languages.ts
│   │   ├── services/
│   │   │   └── api.ts
│   │   ├── types.ts
│   │   ├── App.tsx
│   │   └── index.css
│   ├── package.json
│   └── vite.config.ts
└── README.md
```

### API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/` | Lightweight liveness health check |
| `GET` | `/api/health` | Backend readiness & Sarvam configuration status (never exposes API keys) |
| `POST` | `/api/transcribe` | Multipart audio upload (`file`, `language_code`, `mode`) forwarded to Sarvam Saaras v4 |
| `POST` | `/api/tts` | JSON request (`text`, `language_code`, `speaker`, `output_format`, `pace`) synthesized via Sarvam Bulbul v4 Flash |
| `POST` | `/api/surveys` | Create a configurable survey |
| `GET` | `/api/surveys` | List available surveys (pre-seeded with Public Transportation Satisfaction Survey) |
| `GET` | `/api/languages` | Centralized language matrix (STT, TTS, script, survey localization status) |
| `POST` | `/api/conversations/{session_id}/language` | Switch session language mid-interview while preserving answers & history |
| `PUT` | `/api/surveys/{survey_id}` | Update survey (bumps version; active sessions retain snapshot) |
| `PATCH` | `/api/surveys/{survey_id}/status` | Activate/deactivate survey |
| `DELETE` | `/api/surveys/{survey_id}` | Delete survey if no sessions reference it |
| `GET` | `/api/surveys/{survey_id}/responses` | Paginated structured survey responses |
| `GET` | `/api/surveys/{survey_id}/export` | UTF-8 with BOM CSV export preserving Indian-language Unicode |
| `GET` | `/api/conversations/active` | Paginated list of incomplete sessions to resume |
| `POST` | `/api/conversations/{session_id}/resume` | Resume an interrupted/incomplete survey session |
| `GET` | `/api/conversations/{session_id}/history` | Paginated ordered conversation message history |
| `GET` | `/api/conversations/{session_id}/answers` | Structured answers for a session |
| `GET` | `/api/analytics/overview` | Platform KPIs computed from SQLite |
| `GET` | `/api/analytics/trends` | Daily UTC participation & completion trends |
| `GET` | `/api/analytics/languages` | Preferred vs. detected language & code-mix analytics |
| `GET` | `/api/analytics/surveys/{survey_id}/summary` | Survey-specific summary metrics |
| `GET` | `/api/analytics/surveys/{survey_id}/questions` | Snapshot-aware question distributions & skip rates |
| `GET` | `/api/analytics/surveys/{survey_id}/responses` | Paginated anonymized responses |
| `GET` | `/api/analytics/surveys/{survey_id}/insights` | Optional cached AI qualitative insights (`ENABLE_AI_INSIGHTS`) |
| `GET` | `/api/surveys/{survey_id}` | Retrieve full survey definition |
| `POST` | `/api/conversations/start` | Start a survey conversation session |
| `POST` | `/api/conversations/{session_id}/respond` | Submit a transcribed or typed participant response |
| `GET` | `/api/conversations/{session_id}` | Retrieve current session state and structured answers |
| `POST` | `/api/conversations/{session_id}/repeat` | Repeat the current survey question |
| `POST` | `/api/conversations/{session_id}/skip` | Skip the current optional question |
| `POST` | `/api/conversations/{session_id}/complete` | Complete the survey session once required questions are answered |

### Supported Languages (Saaras v4)

Auto-Detect (`unknown`), English (`en-IN`), Hindi (`hi-IN`), Kannada (`kn-IN`), Tamil (`ta-IN`), Telugu (`te-IN`), Bengali (`bn-IN`), Marathi (`mr-IN`), Malayalam (`ml-IN`), Gujarati (`gu-IN`), Punjabi (`pa-IN`), and Odia (`od-IN`).

### Supported Transcription Modes (Phase 1)

- `transcribe` *(default)* — Original spoken language in native script (no automatic translation).
- `codemix` — Natural code-mixed speech (e.g., Hinglish).

---

## Setup & Execution

### 1. Backend Setup (FastAPI)

```powershell
cd "voicesathi\backend"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `voicesathi\backend\.env` and add your real Sarvam AI API key:

```env
SARVAM_API_KEY=your_real_sarvam_api_key
```

Start the backend server:

```powershell
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### 2. Frontend Setup (React + Vite)

Open a second terminal:

```powershell
cd "voicesathi\frontend"
npm install
npm run dev
```

Open `http://localhost:5173` in a modern browser (Chrome, Edge, Firefox, or Safari). Vite proxies `/api/*` requests directly to `http://127.0.0.1:8000`.

To point the frontend at a different backend URL in production, set `VITE_API_BASE_URL` before building:

```powershell
$env:VITE_API_BASE_URL="https://api.yourdomain.com"
npm run build
```

---

## Running Automated Tests & Production Build

### Backend tests (mocked Sarvam API — consumes zero credits)

```powershell
cd "voicesathi\backend"
pytest -v
```

### Frontend production build

```powershell
cd "voicesathi\frontend"
npm run build
```

---

## Security Notes

- `SARVAM_API_KEY` lives exclusively in `backend/.env` and is never exposed to the browser, health endpoints, error payloads, or logs.
- Uploaded audio bytes are processed strictly in memory and never written to disk or logged in Phase 1.
- File size limits (`10 MB` default), MIME type normalization, timeout handling (`30s` default), and recording duration cap (`29s`) are enforced.
- Microphone access is requested only when the user explicitly clicks **Start Survey** or the microphone button, and all media tracks are stopped immediately after recording ends.

---

## Future Phases (Not Yet Implemented)

- **Phase 2:** ✅ Implemented — Bulbul v4 Flash voice generation (`services/sarvam_tts.py`, `POST /api/tts`)
- **Phase 3:** ✅ Implemented — AI survey conversation engine (`services/conversation/`) with controlled state machine, interchangeable `LLMProvider` (defaulting to Sarvam V2 `sarvam-105b-conversations`), prompt-injection-hardened analyzer, and in-memory session storage ready for SQLite in Phase 5
- **Phase 4:** ✅ Implemented — Multilingual registry (`language_manager.py`), STT/LLM language detection, mid-session language switching, code-mixed understanding, and complete `en-IN`/`hi-IN`/`kn-IN` localization for the sample survey
- **Phase 5:** ✅ Implemented — Persistent SQLite/SQLAlchemy 2.x storage (`app/database/`), versioned migrations, immutable survey snapshots, restart-safe session recovery, Survey Management UI, and UTF-8 BOM CSV export
- **Phase 6:** ✅ Implemented — Real-time SQLite analytics dashboard (`app/services/analytics/`), pure-SVG charts, UTC trend aggregation, snapshot-aware question metrics, multilingual breakdown, and gated/cached AI insights

See [TESTING.md](TESTING.md) for the complete test strategy, execution commands, verification matrix, and manual end-to-end checklist.
- **Phase 7:** Telephony / phone call integration
- **Phase 8:** Production deployment, authentication, monitoring, and security hardening
