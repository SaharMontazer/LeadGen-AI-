import React, { useState } from 'react';
import { ArrowRight, ShieldCheck, Layers, Target, Send } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';

export const AuthView: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-white">
      <div className="lg:col-span-5 flex flex-col justify-between p-8 sm:p-12 lg:p-14 border-b lg:border-b-0 lg:border-r border-slate-200">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-950 flex items-center justify-center shrink-0">
            <svg viewBox="0 0 24 24" className="w-5 h-5 text-violet-400" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 17l6-6 4 4 6-8" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="20" cy="7" r="1.5" fill="currentColor" stroke="none" />
            </svg>
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-950 font-display whitespace-nowrap">
            LeadGen AI
          </span>
        </div>

        <div className="my-12 max-w-md">
          <h1 className="text-3xl font-semibold tracking-tight text-slate-950 text-balance">
            B2B Lead Generation &amp; Campaign Intelligence
          </h1>
          <p className="mt-4 text-base text-slate-600 leading-relaxed">
            Onboard clients, synthesize Ideal Customer Profiles, qualify B2B prospects, and craft human-approved outreach sequences in one unified workspace.
          </p>

          {error && (
            <div className="mt-6 p-3.5 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800">
              {error}
            </div>
          )}

          <div className="mt-8">
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full flex items-center justify-center gap-3 px-5 py-3 text-sm font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 focus-visible:ring-offset-2 disabled:opacity-60 whitespace-nowrap"
            >
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-6 flex items-start gap-2.5 text-xs text-slate-500 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>
              Workspace records are isolated per verified account in Cloud Firestore. AI strategy and copy generation run strictly server-side with mandatory human review before sending.
            </span>
          </div>
        </div>

        <div className="text-xs text-slate-400">
          LeadGen AI · B2B Revenue Operations Workspace
        </div>
      </div>

      <div className="lg:col-span-7 bg-slate-950 text-slate-100 p-8 sm:p-12 lg:p-16 flex flex-col justify-center">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-violet-400 tracking-wide">
            Structured Outbound Workflow
          </p>
          <h2 className="mt-3 text-2xl sm:text-3xl font-semibold text-white text-balance">
            From client intake to verified prospect pipeline
          </h2>

          <div className="mt-10 grid sm:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl border border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-2.5 text-violet-300 text-sm font-semibold">
                <Layers className="w-4 h-4 shrink-0" />
                <span>01. Client Onboarding</span>
              </div>
              <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
                Capture product positioning, value propositions, decision-maker personas, and regional targets in structured Firestore records.
              </p>
            </div>

            <div className="p-5 rounded-xl border border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-2.5 text-violet-300 text-sm font-semibold">
                <Target className="w-4 h-4 shrink-0" />
                <span>02. AI Campaign Strategist</span>
              </div>
              <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
                Transform onboarding briefs into editable ICP reports covering industries, buyer titles, pain points, and messaging angles.
              </p>
            </div>

            <div className="p-5 rounded-xl border border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-2.5 text-violet-300 text-sm font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>03. Lead Qualification</span>
              </div>
              <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
                Manage verified, manual, or sample prospects with explicit origin labeling, ICP scoring, status tracking, and CSV export.
              </p>
            </div>

            <div className="p-5 rounded-xl border border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-2.5 text-violet-300 text-sm font-semibold">
                <Send className="w-4 h-4 shrink-0" />
                <span>04. Human-Approved Outreach</span>
              </div>
              <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
                Draft tailored cold emails, LinkedIn connection notes, and follow-ups with a strict approval gate prior to external dispatch.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
