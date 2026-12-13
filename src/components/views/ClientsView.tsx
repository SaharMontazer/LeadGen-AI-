import React, { useState } from 'react';
import { ExternalLink, Pencil, Trash2, Search, Building2, X } from 'lucide-react';
import {
  createClient,
  deleteClientCascade,
  sanitizeExternalUrl,
  updateClient,
} from '../../lib/firestoreService';
import {
  LIMITS,
  type AppView,
  type Campaign,
  type CampaignStrategy,
  type Client,
  type Lead,
  type OnboardingSubmission,
} from '../../types/models';
import { ConfirmDialog } from '../ConfirmDialog';

interface ClientsViewProps {
  uid: string;
  clients: Client[];
  campaigns: Campaign[];
  leads: Lead[];
  strategies: CampaignStrategy[];
  submissions: OnboardingSubmission[];
  openCreateModalSignal: number;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onSelectClientAndNavigate: (clientId: string, view: AppView) => void;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  uid,
  clients,
  campaigns,
  leads,
  strategies,
  submissions,
  openCreateModalSignal,
  onNotify,
  onSelectClientAndNavigate,
}) => {
  const [search, setSearch] = useState('');
  const [activeClientId, setActiveClientId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [companyName, setCompanyName] = useState('');
  const [website, setWebsite] = useState('');
  const [industry, setIndustry] = useState('');
  const [productService, setProductService] = useState('');
  const [targetMarket, setTargetMarket] = useState('');

  React.useEffect(() => {
    if (openCreateModalSignal > 0) {
      openAddModal();
    }
  }, [openCreateModalSignal]);

  const openAddModal = () => {
    setEditingClient(null);
    setCompanyName('');
    setWebsite('');
    setIndustry('');
    setProductService('');
    setTargetMarket('');
    setModalOpen(true);
  };

  const openEditModal = (client: Client) => {
    setEditingClient(client);
    setCompanyName(client.companyName);
    setWebsite(client.website);
    setIndustry(client.industry);
    setProductService(client.productService);
    setTargetMarket(client.targetMarket);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !industry.trim() || !productService.trim() || !targetMarket.trim()) {
      onNotify('error', 'Please fill in all required client fields.');
      return;
    }
    setSaving(true);
    try {
      if (editingClient) {
        await updateClient(uid, editingClient.id, {
          companyName,
          website,
          industry,
          productService,
          targetMarket,
        });
        onNotify('success', `Updated ${companyName}.`);
      } else {
        const newId = await createClient(uid, {
          companyName,
          website,
          industry,
          productService,
          targetMarket,
        });
        setActiveClientId(newId);
        onNotify('success', `Added client ${companyName}.`);
      }
      setModalOpen(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save client.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteClientCascade(uid, deleteTarget.id, deleteTarget.companyName);
      if (activeClientId === deleteTarget.id) {
        setActiveClientId(null);
      }
      onNotify('success', `Removed client ${deleteTarget.companyName}.`);
      setDeleteTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete client.');
    } finally {
      setDeleting(false);
    }
  };

  const filtered = clients.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.companyName.toLowerCase().includes(q) ||
      c.industry.toLowerCase().includes(q) ||
      c.targetMarket.toLowerCase().includes(q)
    );
  });

  const selectedClient =
    clients.find((c) => c.id === activeClientId) ?? filtered[0] ?? null;

  const clientCampaigns = selectedClient
    ? campaigns.filter((cmp) => cmp.clientId === selectedClient.id)
    : [];
  const clientLeads = selectedClient
    ? leads.filter((l) => l.clientId === selectedClient.id)
    : [];
  const clientStrategies = selectedClient
    ? strategies.filter((s) => s.clientId === selectedClient.id)
    : [];
  const clientSubmissions = selectedClient
    ? submissions.filter((sub) => sub.clientId === selectedClient.id)
    : [];

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search clients by company, industry, or target market..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
          />
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="px-4 py-2 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          Add Client
        </button>
      </div>

      {clients.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No clients yet</h2>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            Add your first B2B client account to associate onboarding briefs, AI strategies, campaigns, and prospect leads.
          </p>
          <button
            type="button"
            onClick={openAddModal}
            className="mt-5 px-4 py-2 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors whitespace-nowrap"
          >
            Add First Client
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Client List */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
              Client Accounts ({filtered.length})
            </div>
            {filtered.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 text-center">
                No clients match &ldquo;{search}&rdquo;.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {filtered.map((client) => {
                  const isSelected = selectedClient?.id === client.id;
                  const cLeadsCount = leads.filter((l) => l.clientId === client.id).length;
                  const cCampCount = campaigns.filter((cmp) => cmp.clientId === client.id).length;
                  return (
                    <li key={client.id}>
                      <button
                        type="button"
                        onClick={() => setActiveClientId(client.id)}
                        className={`w-full text-left px-5 py-4 transition-colors ${
                          isSelected ? 'bg-violet-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 truncate">
                              {client.companyName}
                            </div>
                            <div className="mt-1 text-xs text-slate-500 truncate">
                              {client.industry}
                              {client.dataOrigin === 'sample' ? ' · Sample Data' : ''}
                            </div>
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                            {cCampCount} cmp · {cLeadsCount} leads
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Client Profile Detail */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            {selectedClient ? (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200">
                  <div className="min-w-0">
                    <h2 className="text-xl font-semibold text-slate-950 truncate">
                      {selectedClient.companyName}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>{selectedClient.industry}</span>
                      {selectedClient.website && sanitizeExternalUrl(selectedClient.website) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <a
                            href={sanitizeExternalUrl(selectedClient.website)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-violet-700 hover:underline"
                          >
                            <span>{selectedClient.website}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </>
                      )}
                      {selectedClient.dataOrigin === 'sample' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Sample Record</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(selectedClient)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(selectedClient)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-6">
                  <div>
                    <h3 className="text-xs font-medium text-slate-500">Product / Service</h3>
                    <p className="mt-1.5 text-sm text-slate-800 leading-relaxed">
                      {selectedClient.productService}
                    </p>
                  </div>
                  <div>
                    <h3 className="text-xs font-medium text-slate-500">Target Market</h3>
                    <p className="mt-1.5 text-sm text-slate-800 leading-relaxed">
                      {selectedClient.targetMarket}
                    </p>
                  </div>
                </div>

                {/* Associated Records Summary */}
                <div className="pt-5 border-t border-slate-200">
                  <h3 className="text-xs font-medium text-slate-500">
                    Associated Workspace Records
                  </h3>
                  <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectClientAndNavigate(selectedClient.id, 'onboarding')}
                      className="p-3.5 text-left rounded-lg border border-slate-200 hover:border-violet-300 hover:bg-violet-50/40 transition-colors"
                    >
                      <div className="text-xs text-slate-500">Onboarding</div>
                      <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                        {clientSubmissions.length}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectClientAndNavigate(selectedClient.id, 'strategist')}
                      className="p-3.5 text-left rounded-lg border border-slate-200 hover:border-violet-300 hover:bg-violet-50/40 transition-colors"
                    >
                      <div className="text-xs text-slate-500">AI Strategies</div>
                      <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                        {clientStrategies.length}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectClientAndNavigate(selectedClient.id, 'campaigns')}
                      className="p-3.5 text-left rounded-lg border border-slate-200 hover:border-violet-300 hover:bg-violet-50/40 transition-colors"
                    >
                      <div className="text-xs text-slate-500">Campaigns</div>
                      <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                        {clientCampaigns.length}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectClientAndNavigate(selectedClient.id, 'leads')}
                      className="p-3.5 text-left rounded-lg border border-slate-200 hover:border-violet-300 hover:bg-violet-50/40 transition-colors"
                    >
                      <div className="text-xs text-slate-500">Leads</div>
                      <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                        {clientLeads.length}
                      </div>
                    </button>
                  </div>
                </div>

                {/* Quick Associated Campaigns List */}
                <div className="pt-5 border-t border-slate-200">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-medium text-slate-500">Client Campaigns</h3>
                    <button
                      type="button"
                      onClick={() => onSelectClientAndNavigate(selectedClient.id, 'campaigns')}
                      className="text-xs font-medium text-violet-700 hover:underline whitespace-nowrap"
                    >
                      Manage Campaigns
                    </button>
                  </div>
                  {clientCampaigns.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-500">
                      No campaigns associated with this client yet.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {clientCampaigns.map((cmp) => (
                        <li
                          key={cmp.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-4 text-sm"
                        >
                          <span className="font-medium text-slate-900 truncate">{cmp.name}</span>
                          <span className="text-xs text-slate-500 shrink-0">{cmp.status}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-8 text-center text-sm text-slate-500">
                Select a client on the left to inspect its profile and linked campaigns.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Client Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingClient ? 'Edit Client' : 'Add New Client'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Company Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={LIMITS.COMPANY_NAME}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g., Horizon Logistics Software"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Website
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.WEBSITE}
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://company.com"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Industry *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={LIMITS.INDUSTRY}
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    placeholder="e.g., B2B FinTech"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product / Service *
                </label>
                <textarea
                  required
                  rows={3}
                  maxLength={LIMITS.PRODUCT_SERVICE}
                  value={productService}
                  onChange={(e) => setProductService(e.target.value)}
                  placeholder="Describe the core B2B offering..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Market *
                </label>
                <textarea
                  required
                  rows={2}
                  maxLength={LIMITS.TARGET_MARKET}
                  value={targetMarket}
                  onChange={(e) => setTargetMarket(e.target.value)}
                  placeholder="e.g., Mid-market SaaS finance leaders in North America"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                />
              </div>
              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                >
                  {saving ? 'Saving...' : editingClient ? 'Save Changes' : 'Create Client'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Client & Linked Records?"
        description={`Deleting "${deleteTarget?.companyName ?? ''}" will permanently remove this client along with its onboarding briefs, strategies, campaigns, leads, and outreach drafts.`}
        confirmLabel="Delete Client"
        destructive
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
