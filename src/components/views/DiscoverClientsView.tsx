import React, { useState } from 'react';
import {
  Building2,
  ExternalLink,
  Globe,
  Loader2,
  Search,
  UserPlus,
  Check,
} from 'lucide-react';
import {
  discoverProspects,
  lookupProspectContact,
  type ProspectDiscoveryResponse,
} from '../../lib/apiClient';
import {
  createClient,
  createLead,
  sanitizeExternalUrl,
} from '../../lib/firestoreService';
import type {
  AppView,
  Campaign,
  CampaignStrategy,
  Client,
  DiscoveredProspect,
  GroundingSource,
  OnboardingSubmission,
} from '../../types/models';

interface LocalSearchResult {
  id: string;
  industry: string;
  locations: string;
  companySize: string;
  results: DiscoveredProspect[];
  sources: GroundingSource[];
  verificationSummary?: ProspectDiscoveryResponse['verificationSummary'];
}

interface DiscoverClientsViewProps {
  uid: string;
  clients: Client[];
  campaigns: Campaign[];
  strategies: CampaignStrategy[];
  submissions: OnboardingSubmission[];
  selectedClientId: string;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onNavigate?: (view: AppView) => void;
}

export const DiscoverClientsView: React.FC<DiscoverClientsViewProps> = ({
  uid,
  clients,
  campaigns,
  strategies,
  submissions,
  selectedClientId,
  onNotify,
  onNavigate,
}) => {
  const [targetClientId, setTargetClientId] = useState<string>(
    selectedClientId !== 'all' ? selectedClientId : ''
  );
  const [targetCampaignId, setTargetCampaignId] = useState<string>('');
  const [industry, setIndustry] = useState('');
  const [locations, setLocations] = useState('');
  const [companySize, setCompanySize] = useState('50-500 employees');
  const [keywords, setKeywords] = useState('');
  const [decisionMakerTitles, setDecisionMakerTitles] = useState('');
  const [resultCount, setResultCount] = useState<number>(6);

  const [searching, setSearching] = useState(false);
  const [activeSearch, setActiveSearch] = useState<LocalSearchResult | null>(null);
  const [savingKeys, setSavingKeys] = useState<Record<string, 'lead' | 'client'>>({});
  const [savedKeys, setSavedKeys] = useState<Record<string, 'lead' | 'client'>>({});

  const handleAutoFillFromStrategy = (strategyId: string) => {
    const strat = strategies.find((s) => s.id === strategyId);
    if (!strat) return;
    setTargetClientId(strat.clientId);
    setTargetCampaignId('');
    setIndustry(strat.targetIndustries.slice(0, 3).join(', ') || 'B2B Services');
    setLocations(strat.geographicTargeting.slice(0, 3).join(', ') || 'United States');
    setCompanySize(strat.companySizeRecommendations.slice(0, 100) || '50-500 employees');
    setKeywords(
      `${strat.idealCustomerProfile.slice(0, 300)} Pain points: ${strat.customerPainPoints
        .slice(0, 2)
        .join('; ')}`
    );
    setDecisionMakerTitles(strat.decisionMakerJobTitles.slice(0, 5).join(', '));
  };

  const handleAutoFillFromClient = (cId: string) => {
    setTargetClientId(cId);
    setTargetCampaignId('');
    const client = clients.find((c) => c.id === cId);
    const sub = submissions.find((s) => s.clientId === cId);
    if (sub) {
      setIndustry(sub.industry);
      setLocations(sub.targetLocations);
      setCompanySize(sub.companySize || '50-500 employees');
      setKeywords(`${sub.targetAudience}. ${sub.idealCustomerDescription}`.slice(0, 800));
      setDecisionMakerTitles(sub.targetDecisionMakers);
    } else if (client) {
      setIndustry(client.industry);
      setKeywords(client.targetMarket);
    }
  };

  const validTargetClientId = clients.some((c) => c.id === targetClientId) ? targetClientId : '';

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!industry.trim() || !locations.trim()) {
      onNotify(
        'error',
        'Please provide a target industry and target locations.'
      );
      return;
    }

    const effectiveKeywords =
      keywords.trim() || `Active B2B ${industry.trim()} organizations in ${locations.trim()}`;

    setSearching(true);
    try {
      const response = await discoverProspects({
        industry,
        locations,
        companySize,
        keywords: effectiveKeywords,
        decisionMakerTitles,
        count: resultCount,
      });

      setActiveSearch({
        id: `live_${Date.now()}`,
        industry,
        locations,
        companySize,
        results: response.prospects,
        sources: response.sources,
        verificationSummary: response.verificationSummary,
      });
      onNotify(
        'success',
        `Found ${response.prospects.length} live-verified target match(es).`
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Unable to search for potential clients.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSaveAsLead = async (prospect: DiscoveredProspect, idx: number) => {
    const effectiveClientId = validTargetClientId;
    const validCampaignId =
      effectiveClientId &&
      campaigns.some((c) => c.id === targetCampaignId && c.clientId === effectiveClientId)
        ? targetCampaignId
        : '';

    const key = `${activeSearch?.id ?? 'cur'}_${idx}`;
    setSavingKeys((prev) => ({ ...prev, [key]: 'lead' }));
    try {
      const industryValue = prospect.industry || activeSearch?.industry || industry || 'B2B';
      const locationValue = prospect.location || activeSearch?.locations || locations || 'Global';

      let contactLookup: Awaited<ReturnType<typeof lookupProspectContact>> | null = null;
      try {
        contactLookup = await lookupProspectContact({
          companyName: prospect.companyName,
          website: prospect.website || '',
          industry: industryValue,
          location: locationValue,
          suggestedTitle: prospect.suggestedTitle,
        });
      } catch {
        contactLookup = null;
      }

      const resolvedContactName =
        contactLookup?.contactName ||
        `${prospect.suggestedTitle || 'Decision Maker'} (Verify Contact)`;
      const resolvedTitle = contactLookup?.jobTitle || prospect.suggestedTitle || 'Decision Maker';
      const resolvedEmail = contactLookup?.businessEmail || '';
      const resolvedPersonalLinkedIn =
        contactLookup?.linkedInUrl && /linkedin\.com\/in\//i.test(contactLookup.linkedInUrl)
          ? contactLookup.linkedInUrl
          : '';

      const extraContactParts = [
        contactLookup?.summary,
        contactLookup?.companyLinkedInUrl
          ? `Company LinkedIn: ${contactLookup.companyLinkedInUrl}`
          : '',
        contactLookup?.linkedInPeopleUrl ? `LinkedIn People: ${contactLookup.linkedInPeopleUrl}` : '',
        contactLookup?.webSearchUrl ? `Web Search: ${contactLookup.webSearchUrl}` : '',
        contactLookup?.contactPageUrl ? `Contact page: ${contactLookup.contactPageUrl}` : '',
        contactLookup?.phone ? `Phone: ${contactLookup.phone}` : '',
      ].filter(Boolean);

      const combinedNotes = [
        extraContactParts.join(' | '),
        `${prospect.description} Fit: ${prospect.fitReason}`,
      ]
        .filter(Boolean)
        .join('\n');

      const hasVerifiedPublicContact = Boolean(
        (resolvedEmail && contactLookup?.emailMxStatus !== 'no_mx') ||
          resolvedPersonalLinkedIn ||
          prospect.websiteVerified
      );

      await createLead(uid, {
        clientId: effectiveClientId,
        campaignId: validCampaignId,
        companyName: prospect.companyName,
        website: prospect.website,
        contactName: resolvedContactName,
        jobTitle: resolvedTitle,
        businessEmail: resolvedEmail,
        linkedInUrl: resolvedPersonalLinkedIn,
        telegramHandle: '',
        industry: industryValue,
        location: locationValue,
        qualificationScore: prospect.fitScore,
        status: prospect.fitScore >= 75 ? 'Qualified' : 'New',
        dataOrigin: hasVerifiedPublicContact ? 'verified' : 'manual',
        notes: combinedNotes,
      });

      setSavedKeys((prev) => ({ ...prev, [key]: 'lead' }));

      const foundParts = [
        resolvedPersonalLinkedIn ? 'personal LinkedIn (/in/)' : '',
        resolvedEmail ? `email ${resolvedEmail}` : '',
      ].filter(Boolean);

      if (foundParts.length > 0) {
        onNotify(
          'success',
          `Added ${prospect.companyName} to Leads with ${foundParts.join(', ')}.`
        );
      } else if (contactLookup?.contactPageUrl || contactLookup?.companyLinkedInUrl) {
        onNotify(
          'success',
          `Added ${prospect.companyName} to Leads with LinkedIn People & contact links.`
        );
      } else {
        onNotify(
          'success',
          `Added ${prospect.companyName} to Leads with LinkedIn People & web search links.`
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save prospect to Leads.');
    } finally {
      setSavingKeys((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleSaveAsClient = async (prospect: DiscoveredProspect, idx: number) => {
    const key = `${activeSearch?.id ?? 'cur'}_${idx}`;
    setSavingKeys((prev) => ({ ...prev, [key]: 'client' }));
    try {
      await createClient(uid, {
        companyName: prospect.companyName,
        website: prospect.website,
        industry: prospect.industry,
        productService: prospect.description || 'B2B prospective client discovered via web search.',
        targetMarket: `${prospect.location} · ${prospect.fitReason}`.slice(0, 900),
        dataOrigin: 'manual',
      });
      setSavedKeys((prev) => ({ ...prev, [key]: 'client' }));
      onNotify('success', `Added ${prospect.companyName} as a Client account.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to add company as Client.');
    } finally {
      setSavingKeys((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const availableCampaigns = campaigns.filter((c) => c.clientId === targetClientId);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Search Criteria Intake & Saved Searches */}
      <div className="xl:col-span-5 space-y-6">
        <div className="bg-[#111111] border border-[#232323] rounded-xl p-6 space-y-5">
          <div className="pb-4 border-b border-[#232323]">
            <h2 className="text-base font-semibold text-white">
              Search Criteria for Potential Clients
            </h2>
            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
              Submit your target vertical, geography, and customer signals. LeadGen AI uses free-tier Gemini to recommend matching B2B organizations and ready-to-run search links. Verify company details manually before outreach.
            </p>
          </div>

          {/* Optional Prefill Helpers */}
          {(clients.length > 0 || strategies.length > 0) && (
            <div className="grid sm:grid-cols-2 gap-3 p-3.5 bg-[#151515] border border-[#232323] rounded-lg">
              {clients.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Prefill from Client Brief
                  </label>
                  <select
                    value={targetClientId}
                    onChange={(e) => handleAutoFillFromClient(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#111111] border border-[#303030] rounded-md"
                  >
                    <option value="">Independent Search (No Client)</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.companyName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {strategies.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Prefill from AI Strategy
                  </label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) handleAutoFillFromStrategy(e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#111111] border border-[#303030] rounded-md"
                  >
                    <option value="">Choose strategy...</option>
                    {strategies.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSearch} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Target Industry / Sector *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="e.g., Cold-chain 3PL logistics, Outpatient dental groups"
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#9EFF00]"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Target Countries / Cities *
                </label>
                <input
                  type="text"
                  required
                  maxLength={300}
                  value={locations}
                  onChange={(e) => setLocations(e.target.value)}
                  placeholder="e.g., Chicago, IL & Midwest US"
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#9EFF00]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Company Size
                </label>
                <select
                  value={companySize}
                  onChange={(e) => setCompanySize(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
                >
                  {![
                    '1-50 employees (Startup / SMB)',
                    '50-250 employees',
                    '50-500 employees',
                    '250-1,000 employees',
                    '500-2,500 employees',
                    '1,000+ employees (Enterprise)',
                    '2,500+ employees (Enterprise)',
                    'Any B2B company size',
                  ].includes(companySize) &&
                    companySize.trim() && (
                      <option value={companySize}>{companySize}</option>
                    )}
                  <option value="1-50 employees (Startup / SMB)">1-50 employees (Startup / SMB)</option>
                  <option value="50-250 employees">50-250 employees (Lower Mid-Market)</option>
                  <option value="50-500 employees">50-500 employees (Mid-Market)</option>
                  <option value="250-1,000 employees">250-1,000 employees (Mid-Market)</option>
                  <option value="500-2,500 employees">500-2,500 employees (Upper Mid-Market)</option>
                  <option value="1,000+ employees (Enterprise)">1,000+ employees (Enterprise)</option>
                  <option value="2,500+ employees (Enterprise)">2,500+ employees (Enterprise)</option>
                  <option value="Any B2B company size">Any B2B company size</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-200 mb-1">
                Ideal Customer Criteria &amp; Keywords
              </label>
              <textarea
                rows={3}
                maxLength={1000}
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                placeholder="Optional: describe what makes a company a strong potential client (e.g., multi-warehouse fulfillment, recently raised funding, hiring supply chain leads)"
                className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#9EFF00]"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Target Decision-Maker Titles
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={decisionMakerTitles}
                  onChange={(e) => setDecisionMakerTitles(e.target.value)}
                  placeholder="e.g., VP Operations, COO"
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Number of Companies
                </label>
                <select
                  value={resultCount}
                  onChange={(e) => setResultCount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111] font-mono tabular-nums"
                >
                  <option value={4}>4 companies</option>
                  <option value={6}>6 companies</option>
                  <option value={8}>8 companies</option>
                  <option value={10}>10 companies</option>
                </select>
              </div>
            </div>

            {availableCampaigns.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  Assign Saved Leads to Campaign (Optional)
                </label>
                <select
                  value={targetCampaignId}
                  onChange={(e) => setTargetCampaignId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
                >
                  <option value="">Unassigned</option>
                  {availableCampaigns.map((cmp) => (
                    <option key={cmp.id} value={cmp.id}>
                      {cmp.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="submit"
              disabled={searching}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg transition-colors disabled:opacity-60"
            >
              {searching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              <span>
                {searching ? 'Generating Prospect Matches...' : 'Search for Potential Clients'}
              </span>
            </button>
          </form>
        </div>

      </div>

      {/* Right: Discovery Results */}
      <div className="xl:col-span-7 bg-[#111111] border border-[#232323] rounded-xl p-6 sm:p-8">
        {!activeSearch ? (
          <div className="py-16 text-center">
            <Globe className="w-8 h-8 text-zinc-500 mx-auto" />
            <h3 className="mt-3 text-base font-semibold text-white">
              Discover Potential Clients
            </h3>
            <p className="mt-1.5 text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
              Submit your target industry, location, and customer criteria on the left to generate AI-suggested target organizations and direct prospecting search links without fabricating personal emails.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="pb-5 border-b border-[#232323] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  {activeSearch.industry} · {activeSearch.locations}
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  {activeSearch.companySize} ·{' '}
                  <span className="font-mono tabular-nums">
                    {activeSearch.results.length}
                  </span>{' '}
                  AI-suggested accounts · Clicking Add to Lead scans the website for public contact info
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                {clients.length > 0 && (
                  <div className="text-xs text-zinc-400">
                    Save Leads to:{' '}
                    <select
                      value={validTargetClientId}
                      onChange={(e) => setTargetClientId(e.target.value)}
                      className="ml-1 px-2.5 py-1 border border-[#303030] rounded-md bg-[#111111] text-white font-medium"
                    >
                      <option value="">Direct Pipeline (No Client Yet)</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.companyName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {onNavigate && Object.values(savedKeys).includes('lead') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('leads')}
                    className="text-xs font-medium text-[#9EFF00] hover:text-[#b4ff38] underline whitespace-nowrap"
                  >
                    Open Leads Page
                  </button>
                )}
              </div>
            </div>

            {activeSearch.verificationSummary &&
              (activeSearch.verificationSummary.searchGroundingDegraded ||
                activeSearch.verificationSummary.usedUngroundedFallback ||
                activeSearch.verificationSummary.auditStatus === 'skipped_timeout' ||
                activeSearch.verificationSummary.auditStatus === 'failed' ||
                activeSearch.verificationSummary.modelFallback) && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-lg text-xs text-amber-200 leading-relaxed">
                  {[
                    activeSearch.verificationSummary.searchGroundingDegraded
                      ? 'Live web search was temporarily unavailable.'
                      : '',
                    activeSearch.verificationSummary.usedUngroundedFallback
                      ? 'Some candidates came from AI recall and were checked against live websites.'
                      : '',
                    activeSearch.verificationSummary.auditStatus === 'skipped_timeout' ||
                    activeSearch.verificationSummary.auditStatus === 'failed'
                      ? 'The secondary fit audit did not finish — review match scores carefully.'
                      : '',
                    activeSearch.verificationSummary.modelFallback
                      ? 'Used the backup model for part of this run.'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </div>
              )}

            {activeSearch.results.length === 0 ? (
              <div className="p-8 text-center text-sm text-zinc-400">
                No companies matched this query. Try broadening the keywords or location.
              </div>
            ) : (
              <div className="divide-y divide-[#232323] border border-[#232323] rounded-xl">
                {activeSearch.results.map((prospect, idx) => {
                  const key = `${activeSearch.id}_${idx}`;
                  const safeUrl = sanitizeExternalUrl(prospect.website);
                  const isSaving = savingKeys[key];
                  const savedAs = savedKeys[key];

                  return (
                    <div key={idx} className="p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            {safeUrl ? (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-base font-semibold text-[#9EFF00] hover:text-[#d8ff8a] hover:underline"
                              >
                                <span>{prospect.companyName}</span>
                                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                              </a>
                            ) : (
                              <h3 className="text-base font-semibold text-white">
                                {prospect.companyName}
                              </h3>
                            )}
                            <span className="text-xs font-mono tabular-nums font-semibold text-emerald-400">
                              Fit {prospect.fitScore}/100
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                            <span>{prospect.location}</span>
                            {prospect.businessEmail && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-zinc-200">
                                  {prospect.businessEmail}
                                </span>
                                {(prospect.emailMxStatus === 'valid' ||
                                  prospect.emailMxStatus === 'unknown' ||
                                  prospect.emailReliability === 'personal' ||
                                  prospect.emailReliability === 'business_desk') && (
                                  <span className="text-[10px] text-zinc-500">
                                    {[
                                      prospect.emailReliability === 'personal'
                                        ? 'Personal'
                                        : prospect.emailReliability === 'business_desk'
                                          ? 'Role inbox'
                                          : '',
                                      prospect.emailMxStatus === 'valid'
                                        ? 'MX ok'
                                        : prospect.emailMxStatus === 'unknown'
                                          ? 'MX unchecked'
                                          : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                )}
                              </>
                            )}
                            {prospect.linkedInUrl && sanitizeExternalUrl(prospect.linkedInUrl) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <a
                                  href={sanitizeExternalUrl(prospect.linkedInUrl)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#9EFF00] hover:underline"
                                >
                                  <span>LinkedIn</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={Boolean(isSaving)}
                            onClick={() => handleSaveAsClient(prospect, idx)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-200 border border-[#303030] hover:bg-[#1a1a1a] rounded-lg disabled:opacity-50 whitespace-nowrap"
                          >
                            {savedAs === 'client' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Building2 className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isSaving === 'client'
                                ? 'Saving...'
                                : savedAs === 'client'
                                  ? 'Added Client'
                                  : 'Add as Client'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(isSaving)}
                            onClick={() => handleSaveAsLead(prospect, idx)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-50 whitespace-nowrap"
                          >
                            {isSaving === 'lead' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : savedAs === 'lead' ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <UserPlus className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isSaving === 'lead'
                                ? 'Finding Contact...'
                                : savedAs === 'lead'
                                  ? 'Added to Leads'
                                  : 'Add to Lead'}
                            </span>
                          </button>
                        </div>
                      </div>

                      <p className="text-sm text-zinc-200 leading-relaxed">
                        {prospect.description}
                      </p>

                      <div className="text-xs text-zinc-400 leading-relaxed">
                        <span className="font-semibold text-zinc-100">Why it fits:</span>{' '}
                        {prospect.fitReason}{' '}
                        <span className="text-zinc-500 mx-1">·</span>{' '}
                        <span className="font-semibold text-zinc-100">Suggested Role:</span>{' '}
                        {prospect.suggestedTitle}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Direct Prospecting Search Links */}
            {activeSearch.sources.length > 0 && (
              <div className="pt-4 border-t border-[#232323]">
                <h4 className="text-xs font-semibold text-zinc-400">
                  Direct Prospecting Search Links ({activeSearch.sources.length})
                </h4>
                <ul className="mt-2.5 grid sm:grid-cols-2 gap-2">
                  {activeSearch.sources.map((src, i) => {
                    const safeUri = sanitizeExternalUrl(src.uri);
                    if (!safeUri) return null;
                    return (
                      <li key={i} className="min-w-0">
                        <a
                          href={safeUri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs text-[#9EFF00] hover:underline max-w-full"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{src.title || safeUri}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
