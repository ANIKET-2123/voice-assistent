# VoiceSathi — Test Suite Documentation

**Project:** VoiceSathi — Multilingual AI Voice Survey Platform  
**Documentation:** Test Strategy and Test Execution Report  
**Current Version:** 0.6.0  
**Current Phase:** Phase 6 — Analytics Dashboard and Survey Intelligence

---

## 1. Overview

VoiceSathi is a multilingual AI-powered conversational survey platform that enables participants to complete surveys through natural voice or text interactions.

The testing strategy validates all six implementation phases, including speech recognition, voice generation, conversational intelligence, multilingual processing, persistent storage, and analytics.

The test suite prioritizes:
- Functional correctness.
- API validation.
- Provider integration boundaries.
- Database integrity.
- Conversation-state consistency.
- Multilingual correctness.
- Analytics accuracy.
- Security and error handling.
- Frontend build stability.
- Regression prevention.

## 2. Current Test Summary

| Phase | Module | File(s) | Tests |
|---|---|---|---:|
| Phase 1 | Speech-to-Text | `test_api.py` (12), `test_sarvam_stt.py` (2) | 14 |
| Phase 2 | Text-to-Speech | `test_tts.py` | 11 |
| Phase 3 | Conversation Engine | `test_conversation.py` | 9 |
| Phase 4 | Multilingual Intelligence | `test_multilingual.py` | 9 |
| Phase 5 | Persistent Storage | `test_database.py` | 7 |
| Phase 6 | Analytics | `test_analytics.py` | 3 suites |
| **Total** | **Complete backend suite** | **6 test files** | **53 passed** |

**Latest verified execution:**
- 53/53 tests passed.
- Execution time: 25.31 seconds.
- Zero test failures.
- Zero real Sarvam API credits consumed.
- SQLite tests use isolated temporary or `:memory:` databases.

Note: Phase 6's three test functions exercise multiple assertions and scenarios (empty database, seeded overview/trend/language/question math, anonymized pagination, AI gating, caching, and error handling).

---

## 3. Testing Architecture

### 3.1 Unit Testing
Validates individual services and business logic independently (language detection, response analysis, survey completion rules, TTS speaker validation, analytics aggregation, CSV generation).

### 3.2 Integration Testing
Validates interactions between components (FastAPI routes and DI services, conversation engine and LLM provider, STT metadata and multilingual processing, SQLite repositories and session reconstruction, analytics services and database models).

### 3.3 Regression Testing
The complete backend suite runs after every phase to ensure new functionality does not break earlier phases.

### 3.4 Build Testing
Validates frontend TypeScript compilation (`tsc -b`) and Vite production bundling (`vite build`).

### 3.5 Manual End-to-End Testing
Validates real browser microphone access, live Sarvam API calls, audio playback, language switching, session recovery, and dashboard rendering. Automated mocked tests do not replace these checks.

---

## 4. Phase-wise Test Coverage

### Phase 1 — Speech-to-Text (`Saaras v4`)
Health & configuration, API key confidentiality, English/Hindi/Kannada transcription, MIME type normalization, unsupported audio format (`415`), empty audio (`400`), oversized audio (`413`), translation mode rejection (`400`), invalid upstream credentials (`502`), missing API key (`503`), upstream timeout (`504`), repeated recording sessions & correlation IDs.

### Phase 2 — Text-to-Speech (`Bulbul v4 Flash`)
TTS health metadata, credential confidentiality, successful audio synthesis, unsupported language (`400`), auto-detect rejection (`400`), invalid speaker (`400`), empty & oversized text (`400`), missing API key (`503`), upstream timeout (`504`), upstream auth & server errors (`502`).

### Phase 3 — AI Survey Conversation Engine
Survey creation/retrieval, conversation initialization, question sequencing, answer interpretation, contextual follow-ups, required/optional rules, repeat/skip operations, follow-up limits & anti-duplicate guardrails, silence handling without LLM calls, malformed LLM output & timeout recovery, Sarvam V2 chat payload & missing key (`503`).

### Phase 4 — Multilingual Conversational Intelligence
Eleven-language registry, explicit language-switch detection, low-confidence detection safety (no silent auto-switch), multi-script code-mixing heuristic, TTS speaker compatibility, answer preservation after switching, localized answer options, code-mixed raw + normalized preservation, honest English fallback flag, unsupported language switch (`400`).

### Phase 5 — Persistent Storage (`SQLAlchemy 2.x` + `SQLite`)
Database initialization, idempotent migrations, foreign-key constraints, transaction rollback, session recovery across simulated app restart, survey v1→v2 snapshot isolation & deactivation, Unicode Devanagari/Kannada UTF-8 BOM CSV export & pagination, concurrent session inserts, temp-file database health ping.

**Additional OS-level verification:** A real two-process Uvicorn restart test created session `conv-09a53f4295a8` on Process 1, switched language to `hi-IN`, terminated Process 1, started a fresh Process 2 against the same SQLite file, and verified `/resume` returned `preferred_language=hi-IN`, `current_question_id=q_frequency`, `language_switch_history=1`, and `/history` returned `total=3`.

### Phase 6 — Analytics Dashboard & Survey Intelligence
Empty database handling, exact KPI calculations, completed/incomplete/abandoned classification, completion rate, daily UTC participation trends with zero-filled dates, preferred & detected language distributions (with native scripts), language-switch counts, code-mixed stats, rating average & median, multiple-choice & yes/no distributions, question skip rates, anonymized response pagination (`session_ref` hash instead of raw `session_id`), AI insights disabled by default (`ENABLE_AI_INSIGHTS=false`), AI insights caching, and AI provider failure handling.

---

## 5. Analytics Validation Fixture

Seeded fixture values in `tests/test_analytics.py` (test assertions only, not real participant data):

| Metric | Expected value |
|---|---:|
| Total sessions | 4 |
| Completed sessions | 2 |
| Incomplete sessions (within 24h) | 1 |
| Abandoned sessions (>24h inactive) | 1 |
| Completion rate | 50.0% |
| Average completed-session duration | 240.0 seconds |
| Rating average | 3.0 |
| Rating median | 3.0 |
| Open-ended question skip rate | 50.0% |

---

## 6. Test Execution Instructions

```powershell
cd "voicesathi\backend"
.\.venv\Scripts\Activate.ps1

# Complete backend suite
pytest -v

# Individual phase files
pytest tests/test_api.py tests/test_sarvam_stt.py -v
pytest tests/test_tts.py -v
pytest tests/test_conversation.py -v
pytest tests/test_multilingual.py -v
pytest tests/test_database.py -v
pytest tests/test_analytics.py -v

# Optional coverage (requires pytest-cov)
pytest --cov=app --cov-report=term-missing
```

---

## 7. Frontend Build Verification

```powershell
cd "voicesathi\frontend"
npm install
npm run build
```

Latest verified build (`tsc -b && vite build`):
- `dist/index.html` — 0.86 kB (gzip 0.50 kB)
- `dist/assets/index-B5Pzm_uM.css` — 38.17 kB (gzip 7.27 kB)
- `dist/assets/index-mTumE6oC.js` — 270.45 kB (gzip 76.12 kB)

---

## 8. Manual End-to-End Verification Checklist

### Speech-to-Text
- [ ] Microphone permission works.
- [ ] English, Hindi, and Kannada speech are transcribed.
- [ ] Unsupported audio produces a clear error.

### Text-to-Speech
- [ ] English, Hindi, and Kannada audio generation work.
- [ ] Speaker selection, WAV/MP3 playback, and audio download work.

### Conversation Engine
- [ ] Survey starts with greeting and follows question order.
- [ ] Contextual follow-ups, Repeat, required Skip blocking, and completion summary work.

### Multilingual Intelligence
- [ ] Mid-session language switching works with localized Hindi/Kannada prompts & options.
- [ ] Code-mixed answers preserve both original transcript and normalized interpretation.
- [ ] Untranslated languages show the base-prompt fallback indicator.

### Persistent Storage
- [ ] Backend restart preserves sessions, messages, answers, and language switches.
- [ ] Interrupted sessions resume cleanly.
- [ ] UTF-8 BOM CSV export preserves Indian-language characters in Excel/Sheets.

### Analytics
- [ ] Dashboard loads real SQLite metrics and respects date, survey, and language filters.
- [ ] Charts render cleanly with accessible labels and empty states.
- [ ] AI insights stay disabled by default and run only when `ENABLE_AI_INSIGHTS=true`.

---

## 9. Security and Reliability Checks

- [x] No API credentials appear in frontend code (verified: `SARVAM_API_KEY` and `LLM_API_KEY` live exclusively in `backend/.env`).
- [x] No API credentials appear in health checks, error responses, or logs (asserted in `test_api.py`, `test_tts.py`, `test_conversation.py`, `test_database.py`).
- [x] No raw audio is persisted to disk (processed strictly in memory).
- [x] Analytics aggregate/response endpoints expose hashed `session_ref` instead of raw `session_id`.
- [x] SQLite foreign keys (`PRAGMA foreign_keys=ON`) and transaction rollbacks verified.
- [x] Invalid language codes rejected (`400 UNSUPPORTED_LANGUAGE`).
- [x] Recoverable LLM failures leave session state in `LISTENING`.
- [x] CSV export emits only structured survey fields.
- [ ] **Phase 8 pending:** Authentication and RBAC before any public deployment.

---

## 10. Current Verification Status

| Verification | Status | Evidence |
|---|---|---|
| Backend automated suite (Phases 1–6) | **Passed (53/53)** | `pytest -v` in 25.31s (mocked providers, isolated SQLite DBs) |
| Frontend TypeScript & Vite build | **Passed** | `tsc -b && vite build` — zero errors |
| Live FastAPI health & validation smoke tests | **Passed** | Probed `/api/health`, `/api/languages`, `/api/analytics/*`, invalid input `400` |
| Two-process OS restart session recovery | **Passed** | Session `conv-09a53f4295a8` survived Process 1 termination and resumed on Process 2 |
| Live Sarvam STT / TTS / LLM calls | **Pending manual check** | Automated suite uses mocks to avoid consuming API credits |
| Interactive browser mic, playback & UI visuals | **Pending manual check** | Requires manual pass in browser at `http://localhost:5173` |
| Code coverage percentage | **Not run** | `pytest-cov` is not installed in `.venv` |

---

## 11. Known Limitations

- **No authentication / RBAC:** Dashboard, survey management, and CSV export endpoints are strictly for local development until Phase 8.
- **SQLite scale target:** WAL-enabled SQLite is suited for single-node MVP/pilot usage; multi-instance production deployments should migrate `DATABASE_URL` to PostgreSQL.
- **Translation coverage:** Built-in `public-transit-2026` survey is natively localized in `en-IN`, `hi-IN`, and `kn-IN`; the remaining 8 languages honestly report `language_fallback_used=true` while instructing the LLM to reply in the participant's preferred language.
- **Sequential turns:** Voice interviews use reliable turn-by-turn HTTP calls rather than full-duplex WebSocket streaming.
