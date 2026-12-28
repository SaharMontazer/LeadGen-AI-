import React, { useState } from 'react';
import { Megaphone, Pencil, Trash2, X, Lock, ArrowRight } from 'lucide-react';
import {
  createCampaign,
  deleteCampaign,
  updateCampaignDetails,
  updateCampaignStatus,
} from '../../lib/firestoreService';
import {
  LIMITS,
  type AppView,
  type Campaign,
  type CampaignStatus,
  type CampaignStrategy,
  type Client,
  type Lead,
} from '../../types/models';
import { ConfirmDialog } from '../ConfirmDialog';

interface CampaignsViewProps {
  uid: string;
  clients: Client[];
  campaigns: Campaign[];
  strategies: CampaignStrategy[];
  leads: Lead[];
  selectedClientId: string;
  preselectedStrategy: CampaignStrategy | null;
  openCreateModalSignal: number;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onNavigate: (view: AppView) => void;
}

const STATUS_FILTERS: Array<'All' | CampaignStatus> = ['All', 'Active', 'Draft', 'Paused', 'Completed'];

export const CampaignsView: React.FC<CampaignsViewProps> = ({
  uid,
  clients,
  campaigns,
  strategies,
  leads,
  selectedClientId,
  preselectedStrategy,
  openCreateModalSignal,
  onNotify,
  onNavigate,
}) => {
  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('All');
  const [activeCampaignId, setActiveCampaignId] = useState<string>(campaigns[0]?.id ?? '');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);
  const [saving, setSaving] = useState(false);
  const [completeTarget, setCompleteTarget] = useState<Campaign | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  const [clientId, setClientId] = useState(
    selectedClientId !== 'all' ? selectedClientId : clients[0]?.id ?? ''
  );
  const [strategyId, setStrategyId] = useState('');
  const [name, setName] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [objectives, setObjectives] = useState('');
  const [channelsText, setChannelsText] = useState('Cold Email, LinkedIn Outreach');
  const [status, setStatus] = useState<CampaignStatus>('Draft');
  const [notes, setNotes] = useState('');

  React.useEffect(() => {
    if (openCreateModalSignal > 0) {
      openAddModal();
    }
  }, [openCreateModalSignal]);

  React.useEffect(() => {
    if (preselectedStrategy) {
      setEditingCampaign(null);
      setClientId(preselectedStrategy.clientId);
      setStrategyId(preselectedStrategy.id);
      setName(`${preselectedStrategy.title.slice(0, 120)} — Campaign`);
      setTargetAudience(preselectedStrategy.idealCustomerProfile.slice(0, LIMITS.TARGET_AUDIENCE));
      setObjectives(
        preselectedStrategy.leadQualificationCriteria.slice(0, 3).join('; ') ||
          'Generate qualified B2B pipeline'
      );
      setChannelsText(preselectedStrategy.recommendedLeadChannels.join(', ') || 'Cold Email');
      setStatus('Draft');
      setNotes('');
      setModalOpen(true);
    }
  }, [preselectedStrategy]);

  const openAddModal = () => {
    setEditingCampaign(null);
    setClientId(selectedClientId !== 'all' ? selectedClientId : clients[0]?.id ?? '');
    setStrategyId('');
    setName('');
    setTargetAudience('');
    setObjectives('');
    setChannelsText('Cold Email, LinkedIn Outreach');
    setStatus('Draft');
    setNotes('');
    setModalOpen(true);
  };

  const openEditModal = (cmp: Campaign) => {
    setEditingCampaign(cmp);
    setClientId(cmp.clientId);
    setStrategyId(cmp.strategyId);
    setName(cmp.name);
    setTargetAudience(cmp.targetAudience);
    setObjectives(cmp.objectives);
    setChannelsText(cmp.channels.join(', '));
    setStatus(cmp.status);
    setNotes(cmp.notes);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId || !name.trim() || !targetAudience.trim() || !objectives.trim()) {
      onNotify('error', 'Client, campaign name, target audience, and objectives are required.');
      return;
    }

    const channels = channelsText
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      if (editingCampaign) {
        await updateCampaignDetails(uid, editingCampaign.id, editingCampaign.clientId, {
          strategyId,
          name,
          targetAudience,
          objectives,
          channels,
          notes,
        });
        onNotify('success', `Updated campaign "${name}".`);
      } else {
        const newId = await createCampaign(uid, {
          clientId,
          strategyId,
          name,
          targetAudience,
          objectives,
          channels,
          status,
          notes,
          dataOrigin: 'manual',
        });
        setActiveCampaignId(newId);
        onNotify('success', `Created campaign "${name}".`);
      }
      setModalOpen(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save campaign.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeStatus = async (cmp: Campaign, nextStatus: CampaignStatus) => {
    if (cmp.status === 'Completed') return;
    if (nextStatus === 'Completed') {
      setCompleteTarget(cmp);
      return;
    }
    setStatusUpdating(true);
    try {
      await updateCampaignStatus(uid, cmp.id, cmp.clientId, cmp.name, nextStatus);
      onNotify('success', `Updated "${cmp.name}" status to ${nextStatus}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to update status.');
    } finally {
      setStatusUpdating(false);
    }
  };

  const confirmCompleteCampaign = async () => {
    if (!completeTarget) return;
    setStatusUpdating(true);
    try {
      await updateCampaignStatus(
        uid,
        completeTarget.id,
        completeTarget.clientId,
        completeTarget.name,
        'Completed'
      );
      onNotify('success', `Marked "${completeTarget.name}" as Completed.`);
      setCompleteTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to complete campaign.');
    } finally {
      setStatusUpdating(false);
    }
  };

  const handleDelete = async (cmp: Campaign) => {
    try {
      await deleteCampaign(uid, cmp.id, cmp.name);
      if (activeCampaignId === cmp.id) setActiveCampaignId('');
      onNotify('success', `Deleted campaign "${cmp.name}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to delete campaign.');
    }
  };

  const filtered = campaigns.filter((cmp) => {
    if (selectedClientId !== 'all' && cmp.clientId !== selectedClientId) return false;
    if (statusFilter !== 'All' && cmp.status !== statusFilter) return false;
    return true;
  });

  const activeCampaign =
    filtered.find((c) => c.id === activeCampaignId) ?? filtered[0] ?? null;
  const linkedStrategy = activeCampaign?.strategyId
    ? strategies.find((s) => s.id === activeCampaign.strategyId) ?? null
    : null;
  const campaignLeads = activeCampaign
    ? leads.filter((l) => l.campaignId === activeCampaign.id)
    : [];
  const clientMap = new Map(clients.map((c) => [c.id, c.companyName]));

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#1a1a1a] rounded-lg">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-[#111111] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={clients.length === 0}
          onClick={openAddModal}
          className="px-4 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          New Campaign
        </button>
      </div>

      {clients.length === 0 ? (
        <div className="bg-[#111111] border border-[#232323] rounded-xl p-12 text-center">
          <Megaphone className="w-8 h-8 text-zinc-500 mx-auto" />
          <h2 className="mt-3 text-base font-semibold text-white">Create a client first</h2>
          <p className="mt-1 text-sm text-zinc-400 max-w-md mx-auto">
            Campaigns must be associated with a client account. Add a client or complete onboarding first.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('clients')}
            className="mt-5 px-4 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg whitespace-nowrap"
          >
            Go to Clients
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-[#111111] border border-[#232323] rounded-xl p-12 text-center">
          <Megaphone className="w-8 h-8 text-zinc-500 mx-auto" />
          <h2 className="mt-3 text-base font-semibold text-white">No campaigns found</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Create a new campaign or adjust your status/client filters.
          </p>
          <button
            type="button"
            onClick={openAddModal}
            className="mt-5 px-4 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg whitespace-nowrap"
          >
            Create Campaign
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Campaign List */}
          <div className="lg:col-span-5 bg-[#111111] border border-[#232323] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#232323] bg-[#151515] text-xs font-medium text-zinc-400">
              Campaigns ({filtered.length})
            </div>
            <ul className="divide-y divide-[#1e1e1e]">
              {filtered.map((cmp) => {
                const isSelected = activeCampaign?.id === cmp.id;
                const count = leads.filter((l) => l.campaignId === cmp.id).length;
                return (
                  <li key={cmp.id}>
                    <button
                      type="button"
                      onClick={() => setActiveCampaignId(cmp.id)}
                      className={`w-full text-left px-5 py-4 transition-colors ${
                        isSelected ? 'bg-[#9EFF00]/10' : 'hover:bg-[#1a1a1a]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">
                            {cmp.name}
                          </div>
                          <div className="mt-1 text-xs text-zinc-400 truncate">
                            {clientMap.get(cmp.clientId) ?? 'Client'} · {cmp.status}
                            {cmp.dataOrigin === 'sample' ? ' · Sample' : ''}
                          </div>
                        </div>
                        <span className="text-xs font-mono tabular-nums text-zinc-400 shrink-0">
                          {count} leads
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Campaign Detail */}
          <div className="lg:col-span-7 bg-[#111111] border border-[#232323] rounded-xl p-6 space-y-6">
            {activeCampaign && (
              <>
                <div className="pb-5 border-b border-[#232323] flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-xl font-semibold text-white">{activeCampaign.name}</h2>
                    <div className="mt-1 text-xs text-zinc-400">
                      {clientMap.get(activeCampaign.clientId) ?? 'Client'} · Status:{' '}
                      <span className="font-semibold text-zinc-100">{activeCampaign.status}</span>
                      {activeCampaign.channels.length > 0 && (
                        <> · {activeCampaign.channels.join(', ')}</>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {activeCampaign.status !== 'Completed' && (
                      <button
                        type="button"
                        onClick={() => openEditModal(activeCampaign)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-200 border border-[#303030] rounded-lg hover:bg-[#1a1a1a] whitespace-nowrap"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(activeCampaign)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-400 border border-red-500/25 rounded-lg hover:bg-red-500/15 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {/* Status Transition Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 bg-[#151515] border border-[#232323] rounded-lg">
                  <div className="text-xs font-medium text-zinc-200">
                    {activeCampaign.status === 'Completed' ? (
                      <span className="inline-flex items-center gap-1.5 text-zinc-400">
                        <Lock className="w-3.5 h-3.5" />
                        Completed campaigns are locked for historical reporting.
                      </span>
                    ) : (
                      'Campaign Lifecycle Status'
                    )}
                  </div>
                  {activeCampaign.status !== 'Completed' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['Draft', 'Active', 'Paused', 'Completed'] as CampaignStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={statusUpdating || activeCampaign.status === st}
                          onClick={() => handleChangeStatus(activeCampaign, st)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            activeCampaign.status === st
                              ? 'bg-[#9EFF00] text-black'
                              : 'bg-[#111111] text-zinc-200 border border-[#232323] hover:bg-[#222222]'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid sm:grid-cols-2 gap-6">
                  <div>
                    <h3 className="text-xs font-medium text-zinc-400">Target Audience</h3>
                    <p className="mt-1.5 text-sm text-zinc-100 leading-relaxed">
                      {activeCampaign.targetAudience}
                    </p>
                  </div>
                  <div>
                    <h3 className="text-xs font-medium text-zinc-400">Campaign Objectives</h3>
                    <p className="mt-1.5 text-sm text-zinc-100 leading-relaxed">
                      {activeCampaign.objectives}
                    </p>
                  </div>
                </div>

                {activeCampaign.notes && (
                  <div>
                    <h3 className="text-xs font-medium text-zinc-400">Operational Notes</h3>
                    <p className="mt-1.5 text-sm text-zinc-200 leading-relaxed">
                      {activeCampaign.notes}
                    </p>
                  </div>
                )}

                {/* Linked Strategy */}
                <div className="pt-5 border-t border-[#232323]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-medium text-zinc-400">
                      Linked AI Campaign Strategy
                    </h3>
                    <button
                      type="button"
                      onClick={() => onNavigate('strategist')}
                      className="text-xs font-medium text-[#9EFF00] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>Open Strategist</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                  {linkedStrategy ? (
                    <div className="mt-2.5 p-4 bg-[#151515] border border-[#232323] rounded-lg space-y-2">
                      <div className="text-sm font-semibold text-white">
                        {linkedStrategy.title}
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed line-clamp-3">
                        {linkedStrategy.idealCustomerProfile}
                      </p>
                      <div className="text-xs text-zinc-400">
                        Decision Makers: {linkedStrategy.decisionMakerJobTitles.slice(0, 4).join(', ')}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-zinc-400">
                      No strategy report attached yet. Edit this campaign to link a saved AI strategy.
                    </p>
                  )}
                </div>

                {/* Associated Leads Count */}
                <div className="pt-5 border-t border-[#232323] flex items-center justify-between">
                  <div>
                    <div className="text-xs font-medium text-zinc-400">Assigned Prospects</div>
                    <div className="mt-1 text-sm text-zinc-100 font-mono tabular-nums">
                      {campaignLeads.length} total ·{' '}
                      {
                        campaignLeads.filter(
                          (l) => l.status === 'Qualified' || l.status === 'Converted'
                        ).length
                      }{' '}
                      qualified
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('leads')}
                    className="px-3.5 py-2 text-xs font-medium text-zinc-200 border border-[#303030] rounded-lg hover:bg-[#1a1a1a] whitespace-nowrap"
                  >
                    Manage Leads
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-[#111111] border border-[#232323] rounded-xl shadow-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-[#232323] flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-white">
                {editingCampaign ? 'Edit Campaign' : 'Create Campaign'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded hover:bg-[#222222] text-zinc-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto">
              {!editingCampaign && (
                <div>
                  <label className="block text-xs font-medium text-zinc-200 mb-1">Client *</label>
                  <select
                    value={clientId}
                    onChange={(e) => {
                      setClientId(e.target.value);
                      setStrategyId('');
                    }}
                    className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
                  >
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.companyName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Link AI Strategy (Optional)
                </label>
                <select
                  value={strategyId}
                  onChange={(e) => setStrategyId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
                >
                  <option value="">None</option>
                  {strategies
                    .filter((s) => s.clientId === clientId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Campaign Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={LIMITS.CAMPAIGN_NAME}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Q4 Mid-Market FinTech Outbound"
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Target Audience *
                </label>
                <textarea
                  required
                  rows={2}
                  maxLength={LIMITS.TARGET_AUDIENCE}
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Campaign Objectives *
                </label>
                <textarea
                  required
                  rows={2}
                  maxLength={LIMITS.CAMPAIGN_OBJECTIVES}
                  value={objectives}
                  onChange={(e) => setObjectives(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-200 mb-1">
                    Channels (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={channelsText}
                    onChange={(e) => setChannelsText(e.target.value)}
                    placeholder="Cold Email, LinkedIn"
                    className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
                  />
                </div>
                {!editingCampaign && (
                  <div>
                    <label className="block text-xs font-medium text-zinc-200 mb-1">
                      Initial Status
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as CampaignStatus)}
                      className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
                    >
                      <option value="Draft">Draft</option>
                      <option value="Active">Active</option>
                      <option value="Paused">Paused</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">Notes</label>
                <textarea
                  rows={2}
                  maxLength={LIMITS.CAMPAIGN_NOTES}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-zinc-200 border border-[#303030] rounded-lg hover:bg-[#1a1a1a] whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-60 whitespace-nowrap"
                >
                  {saving ? 'Saving...' : editingCampaign ? 'Save Changes' : 'Create Campaign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(completeTarget)}
        title="Mark Campaign as Completed?"
        description={`Marking "${completeTarget?.name ?? ''}" as Completed locks its details for historical reporting. You will not be able to reopen or edit it afterward.`}
        confirmLabel="Mark Completed"
        loading={statusUpdating}
        onConfirm={confirmCompleteCampaign}
        onCancel={() => setCompleteTarget(null)}
      />
    </div>
  );
};
