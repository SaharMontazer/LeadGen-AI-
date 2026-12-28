import React, { useState } from 'react';
import {
  Users,
  MailCheck,
  Settings,
  LogOut,
  X,
  Target,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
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

  const initials = (userDisplayName || userEmail || 'AL')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const content = (
    <aside className="w-64 h-full bg-[#050505] text-zinc-200 flex flex-col justify-between border-r border-[#1f1f1f] select-none">
      <div>
        <div className="h-16 px-5 flex items-center justify-between border-b border-[#1f1f1f]">
          <button
            type="button"
            onClick={() => {
              onNavigate('leadgen-bot');
              onCloseMobile();
            }}
            className="flex items-center min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9EFF00] rounded-md"
            aria-label="AutoLeadGen Home"
          >
            <BrandLogo size="sm" />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1a1a1a] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="px-3 py-5 space-y-6" aria-label="Primary Navigation">
          <div>
            <div className="px-3 mb-2 text-[11px] font-medium tracking-wide text-zinc-500">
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
                        ? 'bg-[#9EFF00]/12 text-[#9EFF00] border border-[#9EFF00]/25'
                        : 'text-zinc-400 hover:text-white hover:bg-[#141414] border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#9EFF00]' : 'text-zinc-500'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {metric !== null && (
                      <span
                        className={`text-xs font-mono tabular-nums shrink-0 ${
                          isActive ? 'text-[#9EFF00]' : 'text-zinc-500'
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
            <div className="px-3 mb-2 text-[11px] font-medium tracking-wide text-zinc-500">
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
                  ? 'bg-[#9EFF00]/12 text-[#9EFF00] border border-[#9EFF00]/25'
                  : 'text-zinc-400 hover:text-white hover:bg-[#141414] border border-transparent'
              }`}
            >
              <Settings
                className={`w-4 h-4 shrink-0 ${
                  activeView === 'settings' ? 'text-[#9EFF00]' : 'text-zinc-500'
                }`}
              />
              <span className="truncate">Settings</span>
            </button>
          </div>
        </nav>
      </div>

      <div className="p-4 border-t border-[#1f1f1f]">
        <div className="flex items-center gap-3">
          {userPhotoUrl && !imgFailed ? (
            <img
              src={userPhotoUrl}
              alt={userDisplayName}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-9 h-9 rounded-full object-cover border border-[#2c2c2c] shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-[#171717] border border-[#2c2c2c] flex items-center justify-center text-xs font-semibold text-[#9EFF00] shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-white truncate">{userDisplayName}</div>
            <div className="text-xs text-zinc-500 truncate">{userEmail}</div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 rounded-lg text-zinc-400 hover:text-[#9EFF00] hover:bg-[#171717] transition-colors shrink-0"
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
          <div className="fixed inset-0 bg-black/80 backdrop-blur-xs" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};
