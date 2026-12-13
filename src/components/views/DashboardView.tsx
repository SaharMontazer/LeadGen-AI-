import React from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import type {
  AppView,
  Campaign,
  CampaignStrategy,
  Client,
  Lead,
  OutreachDraft,
} from '../../types/models';

interface DashboardViewProps {
  clients: Client[];
  campaigns: Campaign[];
  leads: Lead[];
  strategies: CampaignStrategy[];
  outreachDrafts: OutreachDraft[];
  selectedClientId: string;
  loadingData: boolean;
  seedingSample: boolean;
  onSeedSample: () => void;
  onNavigate: (view: AppView) => void;
  onSelectClient: (clientId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  clients,
  campaigns,
  leads,
  strategies,
  outreachDrafts,
  selectedClientId,
  loadingData,
  seedingSample,
  onSeedSample,
  onNavigate,
  onSelectClient,
}) => {
  const filteredClients =
    selectedClientId === 'all' ? clients : clients.filter((c) => c.id === selectedClientId);
  const filteredCampaigns =
    selectedClientId === 'all'
      ? campaigns
      : campaigns.filter((c) => c.clientId === selectedClientId);
  const filteredLeads =
    selectedClientId === 'all' ? leads : leads.filter((l) => l.clientId === selectedClientId);

  const activeCampaignsCount = filteredCampaigns.filter((c) => c.status === 'Active').length;
  const qualifiedLeadsCount = filteredLeads.filter(
    (l) => l.status === 'Qualified' || l.status === 'Converted'
  ).length;
  const qualificationRate =
    filteredLeads.length > 0 ? Math.round((qualifiedLeadsCount / filteredLeads.length) * 100) : 0;

  const clientNameById = new Map(clients.map((c) => [c.id, c.companyName]));

  if (loadingData) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-28 bg-slate-50 border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-72 bg-slate-50 border border-slate-200 rounded-xl animate-pulse" />
          <div className="lg:col-span-5 h-72 bg-slate-50 border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* KPI Overview */}
      <section aria-label="Workspace Key Metrics">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Total Clients</div>
            <div className="mt-2 text-3xl font-semibold text-slate-950 font-mono tabular-nums">
              {filteredClients.length}
            </div>
            <div className="mt-2 text-xs text-slate-500">
              {strategies.length} saved AI strategies
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Active Campaigns</div>
            <div className="mt-2 text-3xl font-semibold text-slate-950 font-mono tabular-nums">
              {activeCampaignsCount}
            </div>
            <div className="mt-2 text-xs text-slate-500">
              {filteredCampaigns.length} total campaigns
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Total Leads</div>
            <div className="mt-2 text-3xl font-semibold text-slate-950 font-mono tabular-nums">
              {filteredLeads.length}
            </div>
            <div className="mt-2 text-xs text-slate-500">
              {outreachDrafts.filter((d) => d.approvalStatus === 'pending_review').length} drafts awaiting review
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Qualified Leads</div>
            <div className="mt-2 text-3xl font-semibold text-slate-950 font-mono tabular-nums">
              {qualifiedLeadsCount}
            </div>
            <div className="mt-2 text-xs text-slate-500 font-mono tabular-nums">
              {qualificationRate}% qualification rate
            </div>
          </div>
        </div>
      </section>

      {/* Empty Workspace Onboarding Prompt */}
      {clients.length === 0 && (
        <section className="bg-slate-50 border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-2xl">
            <h2 className="text-lg font-semibold text-slate-900">
              Set up your first B2B client workspace
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Start by completing a Client Onboarding brief to generate an AI Campaign Strategy with Gemini, or load clearly labeled sample data to explore connected clients, campaigns, leads, and outreach drafts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('leadgen-bot')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>Find Accurate Targets</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('onboarding')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>Start Client Onboarding</span>
            </button>
            <button
              type="button"
              disabled={seedingSample}
              onClick={onSeedSample}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4 text-violet-700" />
              <span>{seedingSample ? 'Loading Sample Data...' : 'Load Sample Workspace'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Campaign Performance Overview */}
      <div>
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Campaign Performance Overview
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live pipeline progress computed from Firestore campaign and lead records
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('campaigns')}
              className="text-xs font-medium text-violet-700 hover:text-violet-800 whitespace-nowrap shrink-0"
            >
              View All Campaigns
            </button>
          </div>

          {filteredCampaigns.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-slate-600">
                No campaigns created yet for the selected scope.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('campaigns')}
                className="mt-4 px-4 py-2 text-sm font-medium text-violet-700 border border-violet-200 hover:bg-violet-50 rounded-lg transition-colors whitespace-nowrap"
              >
                Create First Campaign
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Campaign</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Leads</th>
                    <th className="py-3 px-4 text-right">Qualified</th>
                    <th className="py-3 px-6 text-right">Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredCampaigns.slice(0, 6).map((cmp) => {
                    const cmpLeads = leads.filter((l) => l.campaignId === cmp.id);
                    const cmpQual = cmpLeads.filter(
                      (l) => l.status === 'Qualified' || l.status === 'Converted'
                    ).length;
                    const rate =
                      cmpLeads.length > 0 ? Math.round((cmpQual / cmpLeads.length) * 100) : 0;
                    const clientName = clientNameById.get(cmp.clientId) ?? 'Client';

                    return (
                      <tr
                        key={cmp.id}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                        onClick={() => {
                          onSelectClient(cmp.clientId);
                          onNavigate('campaigns');
                        }}
                      >
                        <td className="py-3.5 px-6">
                          <div className="font-medium text-slate-900 truncate max-w-[240px]">
                            {cmp.name}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate max-w-[240px]">
                            {clientName}
                            {cmp.channels.length > 0 ? ` · ${cmp.channels.join(', ')}` : ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              cmp.status === 'Active'
                                ? 'text-emerald-700'
                                : cmp.status === 'Paused'
                                  ? 'text-amber-700'
                                  : cmp.status === 'Completed'
                                    ? 'text-slate-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {cmp.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {cmpLeads.length}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 font-medium">
                          {cmpQual}
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono tabular-nums text-slate-600">
                          {rate}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
