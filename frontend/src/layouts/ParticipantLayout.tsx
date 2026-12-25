import React from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { AuroraWaves } from '../components/AuroraWaves';

/**
 * Mobile-first, distraction-free shell strictly for Survey Participants.
 * Zero sidebar, zero admin controls, zero analytics, zero internal session IDs.
 */
export const ParticipantLayout: React.FC = () => {
  const location = useLocation();
  const isInterviewScreen = location.pathname.includes('/session/');

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-[#080B18] text-[#F1F5F9]">
      <div className="aurora-layer" aria-hidden="true" />
      <AuroraWaves
        variant="stage"
        className="pointer-events-none fixed inset-x-0 bottom-0 h-52 w-full opacity-45"
      />

      {!isInterviewScreen && (
        <header className="relative z-20 flex h-16 items-center justify-center px-4">
          <Link to="/survey" className="transition hover:opacity-90">
            <BrandMark />
          </Link>
        </header>
      )}

      <main className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 py-6 sm:px-6">
        <Outlet />
      </main>

      {!isInterviewScreen && (
        <footer className="relative z-10 py-5 text-center text-xs text-slate-500">
          VoiceSathi &bull; Multilingual Voice Surveys
        </footer>
      )}
    </div>
  );
};
