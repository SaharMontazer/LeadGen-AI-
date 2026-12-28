import React, { useState } from 'react';
import { ArrowRight, ShieldCheck, Layers, Target, Send } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';
import { BrandLogo } from './BrandLogo';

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
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#050505] text-zinc-100">
      <div className="lg:col-span-5 flex flex-col justify-between p-8 sm:p-12 lg:p-14 border-b lg:border-b-0 lg:border-r border-[#1f1f1f] bg-[#070707]">
        <div className="flex items-center">
          <BrandLogo size="lg" />
        </div>

        <div className="my-12 max-w-md">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white text-balance leading-[1.15]">
            B2B Lead Generation &amp; Campaign Intelligence
          </h1>
          <p className="mt-4 text-base text-zinc-400 leading-relaxed">
            Discover Ideal Customer Profiles, verify live business contacts, and run human-approved outreach sequences from one high-speed workspace.
          </p>

          {error && (
            <div className="mt-6 p-3.5 rounded-lg border border-red-500/30 bg-red-500/10 text-sm text-red-200">
              {error}
            </div>
          )}

          <div className="mt-8">
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full flex items-center justify-center gap-3 px-5 py-3.5 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9EFF00] focus-visible:ring-offset-2 focus-visible:ring-offset-[#070707] disabled:opacity-60 whitespace-nowrap"
            >
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-6 flex items-start gap-2.5 text-xs text-zinc-500 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#9EFF00] shrink-0 mt-0.5" />
            <span>
              Workspace records are isolated per verified account. Research and outreach generation run server-side with mandatory review before sending.
            </span>
          </div>
        </div>

        <div className="text-xs text-zinc-500">
          AutoLeadGen · Revenue Operations Workspace
        </div>
      </div>

      <div className="lg:col-span-7 bg-[#0c0c0c] text-zinc-100 p-8 sm:p-12 lg:p-16 flex flex-col justify-center">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#9EFF00] tracking-wide">
            Structured Outbound Workflow
          </p>
          <h2 className="mt-3 text-2xl sm:text-3xl font-semibold text-white text-balance">
            From business website to verified prospect pipeline
          </h2>

          <div className="mt-10 grid sm:grid-cols-2 gap-5">
            <div className="p-5 rounded-xl border border-[#232323] bg-[#111111]">
              <div className="flex items-center gap-2.5 text-[#9EFF00] text-sm font-semibold">
                <Layers className="w-4 h-4 shrink-0" />
                <span>01. ICP Intelligence</span>
              </div>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                Analyze your offer and website to rank highest-converting customer segments, target roles, and buying signals.
              </p>
            </div>

            <div className="p-5 rounded-xl border border-[#232323] bg-[#111111]">
              <div className="flex items-center gap-2.5 text-[#9EFF00] text-sm font-semibold">
                <Target className="w-4 h-4 shrink-0" />
                <span>02. Live Target Finder</span>
              </div>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                Cross-check company sites, MX deliverability, and public profiles with honest confidence markers on every result.
              </p>
            </div>

            <div className="p-5 rounded-xl border border-[#232323] bg-[#111111]">
              <div className="flex items-center gap-2.5 text-[#9EFF00] text-sm font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>03. Organized Lead Lists</span>
              </div>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                Group prospects into named lists, inspect rich single-card lead dossiers, and track outreach readiness.
              </p>
            </div>

            <div className="p-5 rounded-xl border border-[#232323] bg-[#111111]">
              <div className="flex items-center gap-2.5 text-[#9EFF00] text-sm font-semibold">
                <Send className="w-4 h-4 shrink-0" />
                <span>04. Approved Outreach</span>
              </div>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                Draft tailored cold emails, LinkedIn notes, and follow-ups with explicit human review before sending.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
