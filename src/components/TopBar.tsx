import React from 'react';
import { FolderPlus, Menu, RotateCcw, Upload } from 'lucide-react';
import type { AppView } from '../types/models';

interface TopBarProps {
  activeView: AppView;
  onOpenMobileNav: () => void;
  onPrimaryAction: () => void;
  primaryActionLabel: string | null;
}

const VIEW_TITLES: Record<AppView, string> = {
  dashboard: 'Dashboard',
  'leadgen-bot': 'Target Finder',
  discover: 'Find Potential Clients',
  clients: 'Clients',
  onboarding: 'Onboarding',
  strategist: 'Campaign Strategist',
  campaigns: 'Campaigns',
  leads: 'Leads',
  outreach: 'Outreach',
  settings: 'Settings',
};

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  onOpenMobileNav,
  onPrimaryAction,
  primaryActionLabel,
}) => {
  const ActionIcon =
    activeView === 'leads'
      ? Upload
      : activeView === 'outreach'
        ? FolderPlus
        : RotateCcw;

  return (
    <header className="h-16 bg-[#070707]/95 backdrop-blur-md border-b border-[#1f1f1f] px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-[#171717] transition-colors shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-zinc-500 hidden sm:inline whitespace-nowrap">AutoLeadGen</span>
          <span className="text-zinc-700 hidden sm:inline" aria-hidden="true">
            /
          </span>
          <h1 className="font-semibold text-white truncate font-display text-base">
            {VIEW_TITLES[activeView]}
          </h1>
        </div>
      </div>

      {primaryActionLabel && (
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onPrimaryAction}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9EFF00] focus-visible:ring-offset-2 focus-visible:ring-offset-[#070707]"
          >
            <ActionIcon className="w-4 h-4 shrink-0" />
            <span>{primaryActionLabel}</span>
          </button>
        </div>
      )}
    </header>
  );
};
