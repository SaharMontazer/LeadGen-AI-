import React, { useState } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import {
  createClient,
  createOnboardingSubmission,
  deleteOnboardingSubmission,
} from '../../lib/firestoreService';
import { LIMITS, type Client, type OnboardingSubmission } from '../../types/models';

interface OnboardingViewProps {
  uid: string;
  clients: Client[];
  submissions: OnboardingSubmission[];
  selectedClientId: string;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onLaunchStrategist: (submission: OnboardingSubmission) => void;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  uid,
  clients,
  submissions,
  selectedClientId,
  onNotify,
  onLaunchStrategist,
}) => {
  const [clientMode, setClientMode] = useState<'new' | 'existing'>(
    clients.length > 0 && selectedClientId !== 'all' ? 'existing' : clients.length > 0 ? 'existing' : 'new'
  );
  const [targetClientId, setTargetClientId] = useState<string>(
    selectedClientId !== 'all' ? selectedClientId : clients[0]?.id ?? ''
  );

  const [companyName, setCompanyName] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [industry, setIndustry] = useState('');
  const [productDescription, setProductDescription] = useState('');
  const [uniqueValueProposition, setUniqueValueProposition] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [targetLocations, setTargetLocations] = useState('');
  const [idealCustomerDescription, setIdealCustomerDescription] = useState('');
  const [companySize, setCompanySize] = useState('50-250 employees');
  const [targetDecisionMakers, setTargetDecisionMakers] = useState('');
  const [campaignObjectives, setCampaignObjectives] = useState('');
  const [additionalRequirements, setAdditionalRequirements] = useState('');
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (clientMode === 'existing' && clients.length > 0 && !clients.some((c) => c.id === targetClientId)) {
      setTargetClientId(selectedClientId !== 'all' ? selectedClientId : clients[0].id);
      return;
    }
    if (clientMode === 'existing' && targetClientId) {
      const found = clients.find((c) => c.id === targetClientId);
      if (found && !companyName) {
        setCompanyName(found.companyName);
        setCompanyWebsite(found.website);
        setIndustry(found.industry);
        setProductDescription(found.productService);
        setTargetAudience(found.targetMarket);
      }
    }
  }, [clientMode, targetClientId, clients, selectedClientId]);

  const handleSelectExistingClient = (id: string) => {
    setTargetClientId(id);
    const found = clients.find((c) => c.id === id);
    if (found) {
      setCompanyName(found.companyName);
      setCompanyWebsite(found.website);
      setIndustry(found.industry);
      setProductDescription(found.productService);
      setTargetAudience(found.targetMarket);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      let resolvedClientId = targetClientId;
      if (clientMode === 'new' || !resolvedClientId) {
        resolvedClientId = await createClient(uid, {
          companyName,
          website: companyWebsite,
          industry,
          productService: productDescription,
          targetMarket: targetAudience,
        });
        setTargetClientId(resolvedClientId);
        setClientMode('existing');
      }

      await createOnboardingSubmission(uid, {
        clientId: resolvedClientId,
        companyName,
        companyWebsite,
        industry,
        productDescription,
        uniqueValueProposition,
        targetAudience,
        targetLocations,
        idealCustomerDescription,
        companySize,
        targetDecisionMakers,
        campaignObjectives,
        additionalRequirements,
        dataOrigin: 'manual',
      });

      onNotify('success', `Saved onboarding intake for ${companyName} to Firestore.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save onboarding form.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteOnboardingSubmission(uid, id);
      onNotify('success', 'Removed onboarding submission.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to delete submission.');
    }
  };

  const visibleSubmissions =
    selectedClientId === 'all'
      ? submissions
      : submissions.filter((s) => s.clientId === selectedClientId);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Form */}
      <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="pb-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-950">Client Onboarding Intake</h2>
            <p className="text-xs text-slate-500 mt-1">
              Capture positioning, ICP details, and campaign goals to power AI strategy generation.
            </p>
          </div>
          {clients.length > 0 && (
            <div className="inline-flex p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => {
                  setClientMode('existing');
                  if (clients[0]) handleSelectExistingClient(clients[0].id);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  clientMode === 'existing'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Existing Client
              </button>
              <button
                type="button"
                onClick={() => {
                  setClientMode('new');
                  setCompanyName('');
                  setCompanyWebsite('');
                  setIndustry('');
                  setProductDescription('');
                  setTargetAudience('');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  clientMode === 'new'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                New Client
              </button>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          {clientMode === 'existing' && clients.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Associate with Client Account
              </label>
              <select
                value={targetClientId}
                onChange={(e) => handleSelectExistingClient(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-violet-600"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.companyName} ({c.industry})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Company Name *
              </label>
              <input
                type="text"
                required
                maxLength={LIMITS.COMPANY_NAME}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Company legal or brand name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Company Website
              </label>
              <input
                type="text"
                maxLength={LIMITS.WEBSITE}
                value={companyWebsite}
                onChange={(e) => setCompanyWebsite(e.target.value)}
                placeholder="https://example.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Industry *
              </label>
              <input
                type="text"
                required
                maxLength={LIMITS.INDUSTRY}
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="e.g., Enterprise SaaS, Logistics, Healthcare"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Target Company Size *
              </label>
              <select
                value={companySize}
                onChange={(e) => setCompanySize(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-violet-600"
              >
                <option value="1-50 employees (Startup / SMB)">1-50 employees (Startup / SMB)</option>
                <option value="50-250 employees">50-250 employees (Lower Mid-Market)</option>
                <option value="250-1,000 employees">250-1,000 employees (Mid-Market)</option>
                <option value="1,000+ employees (Enterprise)">1,000+ employees (Enterprise)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Product or Service Description *
            </label>
            <textarea
              required
              rows={3}
              maxLength={LIMITS.PRODUCT_DESCRIPTION}
              value={productDescription}
              onChange={(e) => setProductDescription(e.target.value)}
              placeholder="What problem does the product solve, and how is it delivered?"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Unique Value Proposition *
            </label>
            <textarea
              required
              rows={2}
              maxLength={LIMITS.UVP}
              value={uniqueValueProposition}
              onChange={(e) => setUniqueValueProposition(e.target.value)}
              placeholder="What differentiates this offering from incumbent alternatives?"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Target Audience *
              </label>
              <textarea
                required
                rows={2}
                maxLength={LIMITS.TARGET_AUDIENCE}
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                placeholder="Primary vertical segments and organization types"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Target Countries and Locations *
              </label>
              <textarea
                required
                rows={2}
                maxLength={LIMITS.TARGET_LOCATIONS}
                value={targetLocations}
                onChange={(e) => setTargetLocations(e.target.value)}
                placeholder="e.g., United States, UK, DACH region"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Ideal Customer Description *
            </label>
            <textarea
              required
              rows={2}
              maxLength={LIMITS.ICP_DESCRIPTION}
              value={idealCustomerDescription}
              onChange={(e) => setIdealCustomerDescription(e.target.value)}
              placeholder="Operational triggers, tech stack, or growth stage of best-fit buyers"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Target Decision-Makers *
            </label>
            <input
              type="text"
              required
              maxLength={LIMITS.DECISION_MAKERS}
              value={targetDecisionMakers}
              onChange={(e) => setTargetDecisionMakers(e.target.value)}
              placeholder="e.g., VP of Revenue Operations, CFO, Head of Procurement"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Campaign Objectives *
            </label>
            <textarea
              required
              rows={2}
              maxLength={LIMITS.CAMPAIGN_OBJECTIVES}
              value={campaignObjectives}
              onChange={(e) => setCampaignObjectives(e.target.value)}
              placeholder="e.g., Book 20 qualified enterprise discovery calls per quarter"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Additional Requirements
            </label>
            <textarea
              rows={2}
              maxLength={LIMITS.ADDITIONAL_REQ}
              value={additionalRequirements}
              onChange={(e) => setAdditionalRequirements(e.target.value)}
              placeholder="Compliance notes, exclusions, or tone preferences (optional)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
            />
          </div>

          <div className="pt-2 flex items-center justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {submitting ? 'Saving to Firestore...' : 'Save Onboarding Submission'}
            </button>
          </div>
        </form>
      </div>

      {/* Saved Submissions */}
      <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">
            Saved Submissions ({visibleSubmissions.length})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Select any submission to generate an AI Campaign Strategy
          </p>
        </div>
        {visibleSubmissions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Completed onboarding briefs will appear here.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visibleSubmissions.map((sub) => (
              <li key={sub.id} className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {sub.companyName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {sub.industry} · {sub.companySize}
                      {sub.dataOrigin === 'sample' ? ' · Sample' : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(sub.id)}
                    aria-label="Delete submission"
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                  {sub.campaignObjectives}
                </p>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-slate-400 truncate max-w-[180px]">
                    {sub.targetLocations}
                  </span>
                  <button
                    type="button"
                    onClick={() => onLaunchStrategist(sub)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Generate AI Strategy</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
