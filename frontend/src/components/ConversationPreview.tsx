import React from 'react';
import { Bot, User, Lock, PhoneCall, Database, BarChart3, Volume2 } from 'lucide-react';

const PREVIEW_MESSAGES = [
  {
    sender: 'agent' as const,
    tag: 'Bulbul v4 Voice (Phase 2)',
    text: 'Namaste! Welcome to our community feedback survey. How satisfied are you with local digital services?',
  },
  {
    sender: 'user' as const,
    tag: 'Hindi • Auto-Detected',
    text: 'सेवाएँ काफी अच्छी हैं, लेकिन मोबाइल पर जानकारी और जल्दी मिलनी चाहिए।',
  },
  {
    sender: 'agent' as const,
    tag: 'Dynamic Follow-Up (Phase 3)',
    text: 'Thank you for sharing that. Which specific information takes the longest to find on mobile?',
  },
];

const UPCOMING_PHASES = [
  { phase: 'Phase 2 ✓', label: 'Bulbul v4 Voice Active', icon: Volume2 },
  { phase: 'Phase 3–4', label: 'Multilingual AI Dialog', icon: Bot },
  { phase: 'Phase 5', label: 'SQLite & CSV Exports', icon: Database },
  { phase: 'Phase 6–7', label: 'Analytics & Phone Calls', icon: PhoneCall },
];

export const ConversationPreview: React.FC = () => {
  return (
    <section id="conversation-preview" className="mx-auto max-w-4xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-200">
            <Lock className="h-3 w-3" />
            Static Preview &bull; Not Yet Active
          </div>
          <h2 className="font-display text-2xl font-bold text-white">
            Future Voice Conversation Flow
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Illustrative mockup of how two-way AI voice surveys will appear once Phases 3–4 are built.
            Phase 1 (Speech Recognition) and Phase 2 (Voice Generation) are active above.
          </p>
        </div>
        <div className="hidden items-center gap-1.5 rounded-xl border border-slate-700/60 bg-midnight-900/60 px-3 py-2 text-xs text-slate-400 sm:flex">
          <BarChart3 className="h-4 w-4 text-violet-400" />
          Roadmap Preview
        </div>
      </div>

      <div className="glass-card relative overflow-hidden rounded-2xl p-6">
        <div className="pointer-events-none absolute -right-24 -top-24 h-60 w-60 rounded-full bg-violet-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-60 w-60 rounded-full bg-cyan-500/10 blur-3xl" />

        <div className="relative space-y-4">
          {PREVIEW_MESSAGES.map((msg, idx) => {
            const isAgent = msg.sender === 'agent';
            return (
              <div
                key={idx}
                className={`flex items-start gap-3 ${isAgent ? '' : 'flex-row-reverse'}`}
              >
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    isAgent
                      ? 'bg-gradient-to-br from-violet-600/80 to-indigo-600/80 text-white'
                      : 'bg-gradient-to-br from-cyan-500/80 to-sky-600/80 text-white'
                  }`}
                >
                  {isAgent ? <Bot className="h-4 w-4" /> : <User className="h-4 w-4" />}
                </div>
                <div
                  className={`max-w-[82%] rounded-2xl border px-4 py-3 ${
                    isAgent
                      ? 'border-violet-400/20 bg-midnight-900/80 text-slate-200'
                      : 'border-cyan-400/25 bg-cyan-950/35 text-cyan-50'
                  }`}
                >
                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {isAgent ? 'VoiceSathi Agent' : 'Participant'} &bull; {msg.tag}
                  </p>
                  <p className="text-sm leading-relaxed">{msg.text}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="relative mt-6 grid grid-cols-2 gap-2.5 border-t border-slate-700/50 pt-5 sm:grid-cols-4">
          {UPCOMING_PHASES.map(({ phase, label, icon: Icon }) => (
            <div
              key={phase}
              className="rounded-xl border border-slate-700/45 bg-midnight-950/55 px-3 py-2.5"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-violet-300">
                <Icon className="h-3.5 w-3.5 text-cyan-400" />
                {phase}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">{label}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
