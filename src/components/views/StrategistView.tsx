import React, { useState } from 'react';
import { Compass, Pencil, Save, Trash2, ArrowRight, Loader2 } from 'lucide-react';
import { generateCampaignStrategy } from '../../lib/apiClient';
import { createStrategy, deleteStrategy, updateStrategy } from '../../lib/firestoreService';
import {
  LIMITS,
  type CampaignStrategy,
  type Client,
  type MessagingAngle,
  type OnboardingSubmission,
  type OutreachTone,
} from '../../types/models';

interface StrategistViewProps {
  uid: string;
  clients: Client[];
  submissions: OnboardingSubmission[];
  strategies: CampaignStrategy[];
  selectedClientId: string;
  defaultTone: OutreachTone;
  preselectedSubmission: OnboardingSubmission | null;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onCreateCampaignFromStrategy: (strategy: CampaignStrategy) => void;
}

function linesToArray(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const StrategistView: React.FC<StrategistViewProps> = ({
  uid,
  clients,
  submissions,
  strategies,
  selectedClientId,
  defaultTone,
  preselectedSubmission,
  onNotify,
  onCreateCampaignFromStrategy,
}) => {
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string>(
    preselectedSubmission?.id ?? submissions[0]?.id ?? ''
  );
  const [activeStrategyId, setActiveStrategyId] = useState<string>(strategies[0]?.id ?? '');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  // Draft / Editable report state
  const [draftClientId, setDraftClientId] = useState('');
  const [draftOnboardingId, setDraftOnboardingId] = useState('');
  const [title, setTitle] = useState('');
  const [businessAnalysis, setBusinessAnalysis] = useState('');
  const [idealCustomerProfile, setIdealCustomerProfile] = useState('');
  const [targetIndustriesText, setTargetIndustriesText] = useState('');
  const [companySizeRecommendations, setCompanySizeRecommendations] = useState('');
  const [geographicTargetingText, setGeographicTargetingText] = useState('');
  const [decisionMakerJobTitlesText, setDecisionMakerJobTitlesText] = useState('');
  const [customerPainPointsText, setCustomerPainPointsText] = useState('');
  const [leadQualificationCriteriaText, setLeadQualificationCriteriaText] = useState('');
  const [recommendedLeadChannelsText, setRecommendedLeadChannelsText] = useState('');
  const [campaignMessagingAngles, setCampaignMessagingAngles] = useState<MessagingAngle[]>([]);
  const [unsavedGenerated, setUnsavedGenerated] = useState(false);

  const loadStrategyIntoState = (s: CampaignStrategy) => {
    setActiveStrategyId(s.id);
    setDraftClientId(s.clientId);
    setDraftOnboardingId(s.onboardingId);
    setTitle(s.title);
    setBusinessAnalysis(s.businessAnalysis);
    setIdealCustomerProfile(s.idealCustomerProfile);
    setTargetIndustriesText(s.targetIndustries.join('\n'));
    setCompanySizeRecommendations(s.companySizeRecommendations);
    setGeographicTargetingText(s.geographicTargeting.join('\n'));
    setDecisionMakerJobTitlesText(s.decisionMakerJobTitles.join('\n'));
    setCustomerPainPointsText(s.customerPainPoints.join('\n'));
    setLeadQualificationCriteriaText(s.leadQualificationCriteria.join('\n'));
    setRecommendedLeadChannelsText(s.recommendedLeadChannels.join('\n'));
    setCampaignMessagingAngles(s.campaignMessagingAngles);
    setUnsavedGenerated(false);
    setIsEditing(false);
  };

  React.useEffect(() => {
    if (preselectedSubmission) {
      setSelectedSubmissionId(preselectedSubmission.id);
    }
  }, [preselectedSubmission]);

  React.useEffect(() => {
    if (submissions.length > 0 && !submissions.some((s) => s.id === selectedSubmissionId)) {
      setSelectedSubmissionId(submissions[0].id);
    }
  }, [submissions, selectedSubmissionId]);

  React.useEffect(() => {
    if (!unsavedGenerated && !activeStrategyId && strategies.length > 0) {
      loadStrategyIntoState(strategies[0]);
    }
  }, [strategies, activeStrategyId, unsavedGenerated]);

  const activeSavedStrategy = strategies.find((s) => s.id === activeStrategyId) ?? null;

  const handleGenerate = async () => {
    const sub = submissions.find((s) => s.id === selectedSubmissionId);
    if (!sub) {
      onNotify('error', 'Select an onboarding submission before generating a strategy.');
      return;
    }

    setGenerating(true);
    try {
      const result = await generateCampaignStrategy({
        companyName: sub.companyName,
        companyWebsite: sub.companyWebsite,
        industry: sub.industry,
        productDescription: sub.productDescription,
        uniqueValueProposition: sub.uniqueValueProposition,
        targetAudience: sub.targetAudience,
        targetLocations: sub.targetLocations,
        idealCustomerDescription: sub.idealCustomerDescription,
        companySize: sub.companySize,
        targetDecisionMakers: sub.targetDecisionMakers,
        campaignObjectives: sub.campaignObjectives,
        additionalRequirements: sub.additionalRequirements,
        tone: defaultTone,
      });

      setActiveStrategyId('');
      setDraftClientId(sub.clientId);
      setDraftOnboardingId(sub.id);
      setTitle(result.title || `${sub.companyName} — Campaign Strategy`);
      setBusinessAnalysis(result.businessAnalysis || '');
      setIdealCustomerProfile(result.idealCustomerProfile || '');
      setTargetIndustriesText((result.targetIndustries ?? []).join('\n'));
      setCompanySizeRecommendations(result.companySizeRecommendations || '');
      setGeographicTargetingText((result.geographicTargeting ?? []).join('\n'));
      setDecisionMakerJobTitlesText((result.decisionMakerJobTitles ?? []).join('\n'));
      setCustomerPainPointsText((result.customerPainPoints ?? []).join('\n'));
      setLeadQualificationCriteriaText((result.leadQualificationCriteria ?? []).join('\n'));
      setRecommendedLeadChannelsText((result.recommendedLeadChannels ?? []).join('\n'));
      setCampaignMessagingAngles(result.campaignMessagingAngles ?? []);
      setUnsavedGenerated(true);
      setIsEditing(false);
      onNotify('success', 'AI Campaign Strategy generated. Review, edit if needed, and save to Firestore.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Strategy generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    if (!title.trim() || !businessAnalysis.trim() || !idealCustomerProfile.trim()) {
      onNotify('error', 'Strategy title, business analysis, and ICP are required.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title,
        businessAnalysis,
        idealCustomerProfile,
        targetIndustries: linesToArray(targetIndustriesText),
        companySizeRecommendations,
        geographicTargeting: linesToArray(geographicTargetingText),
        decisionMakerJobTitles: linesToArray(decisionMakerJobTitlesText),
        customerPainPoints: linesToArray(customerPainPointsText),
        leadQualificationCriteria: linesToArray(leadQualificationCriteriaText),
        recommendedLeadChannels: linesToArray(recommendedLeadChannelsText),
        campaignMessagingAngles,
      };

      if (activeSavedStrategy && !unsavedGenerated) {
        await updateStrategy(uid, activeSavedStrategy.id, activeSavedStrategy.clientId, payload);
        onNotify('success', 'Saved edits to campaign strategy.');
      } else {
        const newId = await createStrategy(uid, {
          clientId: draftClientId,
          onboardingId: draftOnboardingId,
          ...payload,
          dataOrigin: 'ai',
        });
        setActiveStrategyId(newId);
        setUnsavedGenerated(false);
        onNotify('success', 'Campaign strategy saved to Firestore.');
      }
      setIsEditing(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save strategy.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (s: CampaignStrategy) => {
    try {
      await deleteStrategy(uid, s.id, s.title);
      if (activeStrategyId === s.id) {
        setActiveStrategyId('');
        setTitle('');
      }
      onNotify('success', 'Deleted strategy report.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete strategy.');
    }
  };

  const visibleStrategies =
    selectedClientId === 'all'
      ? strategies
      : strategies.filter((s) => s.clientId === selectedClientId);

  const clientMap = new Map(clients.map((c) => [c.id, c.companyName]));
  const hasReport = Boolean(title.trim() || activeSavedStrategy);

  return (
    <div className="space-y-6">
      {/* Generation Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="flex-1 max-w-xl">
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            Select Client Onboarding Brief to Analyze with Gemini
          </label>
          <select
            value={selectedSubmissionId}
            onChange={(e) => setSelectedSubmissionId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-violet-600"
          >
            {submissions.length === 0 ? (
              <option value="">No onboarding briefs found — complete Onboarding first</option>
            ) : (
              submissions.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.companyName} — {sub.industry} ({sub.targetLocations})
                </option>
              ))
            )}
          </select>
        </div>

        <button
          type="button"
          disabled={generating || submissions.length === 0}
          onClick={handleGenerate}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Compass className="w-4 h-4" />}
          <span>{generating ? 'Analyzing with Gemini...' : 'Generate AI Strategy'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Saved Strategies Sidebar */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
            Saved Strategy Reports ({visibleStrategies.length})
          </div>
          {visibleStrategies.length === 0 ? (
            <div className="p-6 text-sm text-slate-500 text-center">
              Generated and saved strategies will appear here.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {visibleStrategies.map((s) => {
                const selected = !unsavedGenerated && activeStrategyId === s.id;
                return (
                  <li
                    key={s.id}
                    className={`px-5 py-3.5 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                      selected ? 'bg-violet-50/70' : 'hover:bg-slate-50'
                    }`}
                    onClick={() => loadStrategyIntoState(s)}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 line-clamp-2">
                        {s.title}
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        {clientMap.get(s.clientId) ?? 'Client'} · {s.dataOrigin.toUpperCase()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(s);
                      }}
                      aria-label="Delete strategy"
                      className="p-1 text-slate-400 hover:text-red-600 rounded shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Strategy Report Workspace */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          {!hasReport ? (
            <div className="py-12 text-center">
              <Compass className="w-8 h-8 text-slate-400 mx-auto" />
              <h3 className="mt-3 text-base font-semibold text-slate-900">
                No Strategy Selected
              </h3>
              <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
                Choose an onboarding brief above and click Generate AI Strategy to produce a structured ICP and campaign report.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Report Header */}
              <div className="pb-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  {isEditing || unsavedGenerated ? (
                    <input
                      type="text"
                      maxLength={LIMITS.STRATEGY_TITLE}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full text-lg font-semibold text-slate-950 px-3 py-1.5 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                    />
                  ) : (
                    <h2 className="text-xl font-semibold text-slate-950 text-balance">{title}</h2>
                  )}
                  <div className="mt-1.5 text-xs text-slate-500">
                    {clientMap.get(draftClientId) ?? 'Client'}
                    {unsavedGenerated ? ' · Draft (Unsaved)' : ' · Saved in Firestore'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!unsavedGenerated && (
                    <button
                      type="button"
                      onClick={() => setIsEditing((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{isEditing ? 'Cancel Edit' : 'Edit Strategy'}</span>
                    </button>
                  )}

                  {(isEditing || unsavedGenerated) && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSave}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? 'Saving...' : 'Save Strategy'}</span>
                    </button>
                  )}

                  {activeSavedStrategy && !unsavedGenerated && !isEditing && (
                    <button
                      type="button"
                      onClick={() => onCreateCampaignFromStrategy(activeSavedStrategy)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      <span>Create Campaign</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Section 1 & 2 */}
              <div className="space-y-5">
                <div>
                  <h3 className="text-xs font-semibold text-slate-500">01. Business Analysis</h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={4}
                      maxLength={LIMITS.BUSINESS_ANALYSIS}
                      value={businessAnalysis}
                      onChange={(e) => setBusinessAnalysis(e.target.value)}
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                    />
                  ) : (
                    <p className="mt-2 text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                      {businessAnalysis}
                    </p>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    02. Ideal Customer Profile (ICP)
                  </h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={3}
                      maxLength={LIMITS.ICP_NARRATIVE}
                      value={idealCustomerProfile}
                      onChange={(e) => setIdealCustomerProfile(e.target.value)}
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                    />
                  ) : (
                    <p className="mt-2 text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                      {idealCustomerProfile}
                    </p>
                  )}
                </div>
              </div>

              {/* Structured Grid */}
              <div className="grid sm:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
                <div>
                  <h3 className="text-xs font-semibold text-slate-500">03. Target Industries</h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={4}
                      value={targetIndustriesText}
                      onChange={(e) => setTargetIndustriesText(e.target.value)}
                      placeholder="One industry per line"
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-800 list-disc list-inside">
                      {linesToArray(targetIndustriesText).map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    04. Company Size Recommendations
                  </h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={4}
                      maxLength={LIMITS.COMPANY_SIZE_REC}
                      value={companySizeRecommendations}
                      onChange={(e) => setCompanySizeRecommendations(e.target.value)}
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <p className="mt-2 text-sm text-slate-800 leading-relaxed">
                      {companySizeRecommendations}
                    </p>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">05. Geographic Targeting</h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={4}
                      value={geographicTargetingText}
                      onChange={(e) => setGeographicTargetingText(e.target.value)}
                      placeholder="One region per line"
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-800 list-disc list-inside">
                      {linesToArray(geographicTargetingText).map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    06. Decision-Maker Job Titles
                  </h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={4}
                      value={decisionMakerJobTitlesText}
                      onChange={(e) => setDecisionMakerJobTitlesText(e.target.value)}
                      placeholder="One title per line"
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-800 list-disc list-inside">
                      {linesToArray(decisionMakerJobTitlesText).map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    07. Customer Pain Points
                  </h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={4}
                      value={customerPainPointsText}
                      onChange={(e) => setCustomerPainPointsText(e.target.value)}
                      placeholder="One pain point per line"
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-800 list-disc list-inside">
                      {linesToArray(customerPainPointsText).map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    08. Lead Qualification Criteria
                  </h3>
                  {isEditing || unsavedGenerated ? (
                    <textarea
                      rows={4}
                      value={leadQualificationCriteriaText}
                      onChange={(e) => setLeadQualificationCriteriaText(e.target.value)}
                      placeholder="One criterion per line"
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-800 list-disc list-inside">
                      {linesToArray(leadQualificationCriteriaText).map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold text-slate-500">
                  09. Recommended Lead Generation Channels
                </h3>
                {isEditing || unsavedGenerated ? (
                  <textarea
                    rows={3}
                    value={recommendedLeadChannelsText}
                    onChange={(e) => setRecommendedLeadChannelsText(e.target.value)}
                    placeholder="One channel per line"
                    className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                ) : (
                  <div className="mt-2 text-sm text-slate-800">
                    {linesToArray(recommendedLeadChannelsText).join(' · ')}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold text-slate-500">
                  10. Campaign Messaging Angles
                </h3>
                <div className="mt-3 divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {campaignMessagingAngles.map((angle, idx) => (
                    <div key={idx} className="p-4 space-y-2">
                      {isEditing || unsavedGenerated ? (
                        <div className="grid sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={angle.angleTitle}
                            onChange={(e) => {
                              const next = [...campaignMessagingAngles];
                              next[idx] = { ...angle, angleTitle: e.target.value };
                              setCampaignMessagingAngles(next);
                            }}
                            placeholder="Angle title"
                            className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                          />
                          <input
                            type="text"
                            value={angle.targetPersona}
                            onChange={(e) => {
                              const next = [...campaignMessagingAngles];
                              next[idx] = { ...angle, targetPersona: e.target.value };
                              setCampaignMessagingAngles(next);
                            }}
                            placeholder="Target persona"
                            className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                          />
                          <textarea
                            rows={2}
                            value={angle.valueHook}
                            onChange={(e) => {
                              const next = [...campaignMessagingAngles];
                              next[idx] = { ...angle, valueHook: e.target.value };
                              setCampaignMessagingAngles(next);
                            }}
                            placeholder="Value hook"
                            className="sm:col-span-2 px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900">
                              {angle.angleTitle}
                            </span>
                            <span className="text-xs text-slate-500">{angle.targetPersona}</span>
                          </div>
                          <p className="text-sm text-slate-700 leading-relaxed">{angle.valueHook}</p>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
