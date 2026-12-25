# VoiceSathi — Multilingual AI Voice Survey Agent
**Current Scope: Phases 1–6 (STT, TTS, AI Survey, Multilingual, SQLite & Analytics Dashboard)**
VoiceSathi is a modern, multilingual voice survey MVP built with **React + TypeScript + Tailwind CSS + Vite** on the frontend and **Python + FastAPI + HTTPX** on the backend, integrated with the official **Sarvam AI Saaras v4 Speech-to-Text REST API**.
# Setup & Execution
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


