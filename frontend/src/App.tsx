import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { ArrowRight, LayoutDashboard, Mic } from 'lucide-react';
import { AdminLayout } from './layouts/AdminLayout';
import { ParticipantLayout } from './layouts/ParticipantLayout';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminSurveysPage } from './pages/admin/AdminSurveysPage';
import { AdminSurveyCreatorPage } from './pages/admin/AdminSurveyCreatorPage';
import { AdminResponsesPage } from './pages/admin/AdminResponsesPage';
import { AdminAnalyticsPage } from './pages/admin/AdminAnalyticsPage';
import { AdminSpeechLabPage } from './pages/admin/AdminSpeechLabPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';
import { ParticipantCatalogPage } from './pages/participant/ParticipantCatalogPage';
import { ParticipantWelcomePage } from './pages/participant/ParticipantWelcomePage';
import { ParticipantInterviewPage } from './pages/participant/ParticipantInterviewPage';
import { ParticipantCompletedPage } from './pages/participant/ParticipantCompletedPage';
import { BrandMark } from './components/BrandMark';
import { AIVoiceOrb } from './components/AIVoiceOrb';
import { useSystemStatus } from './hooks/useHealth';

function ExperienceChooser() {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#080B18] px-4 py-12 text-[#F1F5F9]">
      <div className="aurora-layer" aria-hidden="true" />
      <div className="relative z-10 w-full max-w-3xl space-y-10 text-center">
        <div className="flex flex-col items-center gap-4">
          <BrandMark showAiBadge />
          <AIVoiceOrb state="idle" size="md" hideLabel centerIcon="waveform" />
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
            Conversations That Capture Every Voice.
          </h1>
          <p className="max-w-lg text-sm text-slate-300 sm:text-base">
            Choose an experience to continue.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <Link
            to="/survey"
            className="neon-panel group flex flex-col items-start gap-4 rounded-3xl p-7 text-left transition hover:border-cyan-400/55"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-300">
              <Mic className="h-6 w-6" />
            </span>
            <div className="space-y-1">
              <h2 className="font-display text-xl font-bold text-white">Participant App</h2>
              <p className="text-xs leading-relaxed text-slate-400">
                Friendly, distraction-free voice interface for taking surveys in 11 Indian languages.
              </p>
            </div>
            <span className="mt-auto inline-flex items-center gap-1.5 text-sm font-semibold text-cyan-300">
              Take a Survey
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
            </span>
          </Link>

          <Link
            to="/admin/dashboard"
            className="neon-panel group flex flex-col items-start gap-4 rounded-3xl p-7 text-left transition hover:border-violet-400/55"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-400/35 bg-violet-500/15 text-violet-300">
              <LayoutDashboard className="h-6 w-6" />
            </span>
            <div className="space-y-1">
              <h2 className="font-display text-xl font-bold text-white">Admin Console</h2>
              <p className="text-xs leading-relaxed text-slate-400">
                Real-time analytics, AI survey creator, response management, and CSV exports.
              </p>
            </div>
            <span className="mt-auto inline-flex items-center gap-1.5 text-sm font-semibold text-violet-300">
              Open Console
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
            </span>
          </Link>
        </div>

        <p className="text-[11px] text-slate-500">
          Local development mode &bull; Admin authentication &amp; RBAC planned for Phase 8.
        </p>
      </div>
    </div>
  );
}

export function App() {
  const { health, healthError, micPermission, setMicPermission } = useSystemStatus();

  return (
    <BrowserRouter>
      <Routes>
        {/* Minimal root gateway */}
        <Route path="/" element={<ExperienceChooser />} />

        {/* INTERFACE A: ADMIN CONSOLE */}
        <Route
          path="/admin"
          element={
            <AdminLayout
              health={health}
              healthError={healthError}
              micPermission={micPermission}
            />
          }
        >
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<AdminDashboardPage />} />
          <Route path="surveys" element={<AdminSurveysPage />} />
          <Route
            path="survey-creator"
            element={
              <AdminSurveyCreatorPage
                micPermission={micPermission}
                onPermissionChange={setMicPermission}
              />
            }
          />
          <Route path="responses" element={<AdminResponsesPage />} />
          <Route path="analytics" element={<AdminAnalyticsPage />} />
          <Route
            path="speech-lab"
            element={
              <AdminSpeechLabPage
                health={health}
                micPermission={micPermission}
                onPermissionChange={setMicPermission}
              />
            }
          />
          <Route
            path="settings"
            element={<AdminSettingsPage health={health} healthError={healthError} />}
          />
        </Route>

        {/* INTERFACE B: PARTICIPANT APP (Completely separate layout & routes) */}
        <Route path="/survey" element={<ParticipantLayout />}>
          <Route index element={<ParticipantCatalogPage />} />
          <Route path="completed" element={<ParticipantCompletedPage />} />
          <Route
            path=":surveyId"
            element={
              <ParticipantWelcomePage
                micPermission={micPermission}
                onPermissionChange={setMicPermission}
              />
            }
          />
          <Route
            path=":surveyId/session/:sessionId"
            element={
              <ParticipantInterviewPage
                defaultSpeaker={health?.tts_default_speaker}
                maxRecordingSeconds={health?.max_recording_seconds ?? 29}
                micPermission={micPermission}
                onPermissionChange={setMicPermission}
              />
            }
          />
        </Route>

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
