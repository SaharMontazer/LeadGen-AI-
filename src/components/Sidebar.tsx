import React, { useState } from 'react';
import {
  Users,
  MailCheck,
  Settings,
  LogOut,
  X,
  Target,
} from 'lucide-react';
import type { AppView } from '../types/models';

interface SidebarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  userDisplayName: string;
  userEmail: string;
  userPhotoUrl: string | null;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  leadsCount: number;
  pendingOutreachCount: number;
}

const WORKFLOW_ITEMS: Array<{
  id: AppView;
  stepNum: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'leadgen-bot', stepNum: '1', label: 'Target Finder', icon: Target },
  { id: 'leads', stepNum: '2', label: 'Leads', icon: Users },
  { id: 'outreach', stepNum: '3', label: 'Outreach', icon: MailCheck },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onNavigate,
  userDisplayName,
  userEmail,
  userPhotoUrl,
  onSignOut,
  mobileOpen,
  onCloseMobile,
  leadsCount,
  pendingOutreachCount,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const initials = (userDisplayName || userEmail || 'LG')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const content = (
    <aside className="w-64 h-full bg-slate-950 text-slate-200 flex flex-col justify-between border-r border-slate-800/80 select-none">
      <div>
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800/80">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-violet-600/20 border border-violet-500/30 flex items-center justify-center shrink-0">
              <svg
                viewBox="0 0 24 24"
                className="w-4 h-4 text-violet-400"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
              >
                <path d="M4 17l6-6 4 4 6-8" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="20" cy="7" r="1.5" fill="currentColor" stroke="none" />
              </svg>
            </div>
            <span className="text-base font-bold tracking-tight text-white font-display whitespace-nowrap truncate">
              LeadGen AI
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="px-3 py-5 space-y-6" aria-label="Primary Navigation">
          <div>
            <div className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Pipeline
            </div>
            <div className="space-y-1">
              {WORKFLOW_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeView === item.id;
                const metric =
                  item.id === 'leads' && leadsCount > 0
                    ? leadsCount
                    : item.id === 'outreach' && pendingOutreachCount > 0
                      ? pendingOutreachCount
                      : null;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-violet-600/20 text-white'
                        : 'text-slate-300 hover:text-white hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-violet-400' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {metric !== null && (
                      <span
                        className={`text-xs font-mono tabular-nums shrink-0 ${
                          isActive ? 'text-violet-200' : 'text-slate-400'
                        }`}
                      >
                        {metric}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Workspace
            </div>
            <button
              type="button"
              onClick={() => {
                onNavigate('settings');
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                activeView === 'settings'
                  ? 'bg-violet-600/20 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900'
              }`}
            >
              <Settings
                className={`w-4 h-4 shrink-0 ${
                  activeView === 'settings' ? 'text-violet-400' : 'text-slate-400'
                }`}
              />
              <span className="truncate">Settings</span>
            </button>
          </div>
        </nav>
      </div>

      <div className="p-4 border-t border-slate-800/80">
        <div className="flex items-center gap-3">
          {userPhotoUrl && !imgFailed ? (
            <img
              src={userPhotoUrl}
              alt={userDisplayName}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-9 h-9 rounded-full object-cover border border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-semibold text-violet-300 shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-white truncate">{userDisplayName}</div>
            <div className="text-xs text-slate-400 truncate">{userEmail}</div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};
