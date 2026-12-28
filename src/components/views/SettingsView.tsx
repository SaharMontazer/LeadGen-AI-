import React, { useState } from 'react';
import { Download, LogOut, Sparkles, Trash2 } from 'lucide-react';
import {
  clearWorkspaceData,
  seedSampleWorkspace,
  updateUserSettings,
} from '../../lib/firestoreService';
import {
  LIMITS,
  type Campaign,
  type CampaignStrategy,
  type Client,
  type Lead,
  type OnboardingSubmission,
  type OutreachDraft,
  type OutreachLength,
  type OutreachTone,
  type UserPrivateProfile,
  type UserWorkspace,
} from '../../types/models';
import { ConfirmDialog } from '../ConfirmDialog';

interface SettingsViewProps {
  uid: string;
  userEmail: string;
  workspace: UserWorkspace | null;
  privateProfile: UserPrivateProfile | null;
  clients: Client[];
  submissions: OnboardingSubmission[];
  strategies: CampaignStrategy[];
  campaigns: Campaign[];
  leads: Lead[];
  outreachDrafts: OutreachDraft[];
  onSignOut: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  uid,
  userEmail,
  workspace,
  privateProfile,
  clients,
  submissions,
  strategies,
  campaigns,
  leads,
  outreachDrafts,
  onSignOut,
  onNotify,
}) => {
  const [displayName, setDisplayName] = useState(workspace?.displayName ?? '');
  const [organizationName, setOrganizationName] = useState(workspace?.organizationName ?? '');
  const [roleTitle, setRoleTitle] = useState(privateProfile?.roleTitle ?? '');
  const [defaultTone, setDefaultTone] = useState<OutreachTone>(
    workspace?.defaultTone ?? 'Consultative'
  );
  const [defaultOutreachLength, setDefaultOutreachLength] = useState<OutreachLength>(
    workspace?.defaultOutreachLength ?? 'Medium'
  );
  const [qualificationThreshold, setQualificationThreshold] = useState<number>(
    workspace?.qualificationThreshold ?? 70
  );

  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [confirmMode, setConfirmMode] = useState<'sample' | 'all' | null>(null);
  const [clearing, setClearing] = useState(false);

  React.useEffect(() => {
    if (workspace) {
      setDisplayName(workspace.displayName);
      setOrganizationName(workspace.organizationName);
      setDefaultTone(workspace.defaultTone);
      setDefaultOutreachLength(workspace.defaultOutreachLength);
      setQualificationThreshold(workspace.qualificationThreshold);
    }
    if (privateProfile) {
      setRoleTitle(privateProfile.roleTitle);
    }
  }, [workspace, privateProfile]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateUserSettings(
        uid,
        {
          displayName,
          organizationName,
          defaultTone,
          defaultOutreachLength,
          qualificationThreshold,
        },
        {
          email: userEmail,
          roleTitle,
        }
      );
      onNotify('success', 'Saved profile and AI configuration settings.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportWorkspace = () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      workspace,
      clients,
      onboardingSubmissions: submissions,
      strategies,
      campaigns,
      leads,
      outreachDrafts,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leadgen-ai-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('success', 'Exported complete workspace JSON backup.');
  };

  const handleLoadSample = async () => {
    setSeeding(true);
    try {
      await seedSampleWorkspace(uid);
      onNotify('success', 'Loaded clearly labeled sample workspace data.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load sample data.');
    } finally {
      setSeeding(false);
    }
  };

  const handleConfirmClear = async () => {
    if (!confirmMode) return;
    setClearing(true);
    try {
      await clearWorkspaceData(uid, confirmMode === 'sample');
      onNotify(
        'success',
        confirmMode === 'sample'
          ? 'Removed all sample records from workspace.'
          : 'Cleared all workspace records.'
      );
      setConfirmMode(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to clear workspace data.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white font-display tracking-tight">
          Workspace Settings
        </h2>
        <p className="text-xs text-zinc-400 mt-0.5">
          Manage your profile, default outreach preferences, and workspace data.
        </p>
      </div>

      {/* User Profile & AI Config Form */}
      <form onSubmit={handleSaveSettings} className="space-y-6">
        <section className="bg-[#111111] border border-[#232323] rounded-xl p-6 space-y-4">
          <div className="pb-3 border-b border-[#232323]">
            <h3 className="text-base font-semibold text-white font-display">User Profile</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Personalize your workspace identity and organization details.
            </p>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Display Name *
              </label>
              <input
                type="text"
                required
                maxLength={LIMITS.DISPLAY_NAME}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Organization / Agency
              </label>
              <input
                type="text"
                maxLength={LIMITS.ORG_NAME}
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                placeholder="Your company or consultancy"
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Role Title
              </label>
              <input
                type="text"
                maxLength={LIMITS.ROLE_TITLE}
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                placeholder="e.g., Growth Strategist"
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
              />
            </div>
          </div>
        </section>

        <section className="bg-[#111111] border border-[#232323] rounded-xl p-6 space-y-4">
          <div className="pb-3 border-b border-[#232323]">
            <h3 className="text-base font-semibold text-white font-display">
              Outreach &amp; Qualification Defaults
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Configure default tone, message length, and qualification fit threshold.
            </p>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Default Strategy &amp; Outreach Tone
              </label>
              <select
                value={defaultTone}
                onChange={(e) => setDefaultTone(e.target.value as OutreachTone)}
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
              >
                <option value="Consultative">Consultative</option>
                <option value="Direct">Direct</option>
                <option value="Executive">Executive</option>
                <option value="Friendly">Friendly</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Default Outreach Length
              </label>
              <select
                value={defaultOutreachLength}
                onChange={(e) => setDefaultOutreachLength(e.target.value as OutreachLength)}
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
              >
                <option value="Short">Short</option>
                <option value="Medium">Medium</option>
                <option value="Detailed">Detailed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Qualification Score Threshold (0-100)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={qualificationThreshold}
                onChange={(e) => setQualificationThreshold(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg font-mono tabular-nums"
              />
            </div>
          </div>
          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-60 whitespace-nowrap"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </section>
      </form>

      {/* Account Settings */}
      <section className="bg-[#111111] border border-[#232323] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-white font-display">Account</h3>
          <div className="mt-1 text-sm text-zinc-400">
            Signed in as <span className="font-medium text-white">{userEmail}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-zinc-200 border border-[#303030] hover:bg-[#1a1a1a] rounded-lg whitespace-nowrap shrink-0"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </section>

      {/* Data Management */}
      <section className="bg-[#111111] border border-[#232323] rounded-xl p-6 space-y-4">
        <div className="pb-3 border-b border-[#232323]">
          <h3 className="text-base font-semibold text-white font-display">Data Management</h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Export workspace backups, load sample data, or reset records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExportWorkspace}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-zinc-200 border border-[#303030] hover:bg-[#1a1a1a] rounded-lg whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Export JSON Backup</span>
          </button>

          <button
            type="button"
            disabled={seeding}
            onClick={handleLoadSample}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#9EFF00] bg-[#9EFF00]/10 hover:bg-[#9EFF00]/20 rounded-lg disabled:opacity-60 whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            <span>{seeding ? 'Loading Sample Data...' : 'Load Sample Data'}</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmMode('sample')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-amber-300 border border-amber-500/25 hover:bg-amber-50 rounded-lg whitespace-nowrap"
          >
            <Trash2 className="w-4 h-4" />
            <span>Clear Sample Data</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmMode('all')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-red-400 border border-red-500/25 hover:bg-red-500/15 rounded-lg whitespace-nowrap"
          >
            <Trash2 className="w-4 h-4" />
            <span>Reset Entire Workspace</span>
          </button>
        </div>
      </section>

      <ConfirmDialog
        open={confirmMode !== null}
        title={confirmMode === 'sample' ? 'Clear Sample Data?' : 'Reset Entire Workspace?'}
        description={
          confirmMode === 'sample'
            ? 'This will remove all records labeled as sample data while preserving your real clients, campaigns, and leads.'
            : 'This will permanently delete all clients, onboarding submissions, strategies, campaigns, leads, and outreach drafts.'
        }
        confirmLabel={confirmMode === 'sample' ? 'Clear Sample Data' : 'Delete All Workspace Data'}
        destructive
        loading={clearing}
        onConfirm={handleConfirmClear}
        onCancel={() => setConfirmMode(null)}
      />
    </div>
  );
};
