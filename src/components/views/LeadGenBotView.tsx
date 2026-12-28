import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Mail,
  MailCheck,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { CountrySelector } from '../common/CountrySelector';
import {
  discoverProspects,
  generateOutreachPackage,
  lookupProspectContact,
  recommendIcpFromBusiness,
  type GeneratedOutreachPayload,
  type IcpRecommendation,
  type ProspectContactLookup,
  type ProspectDiscoveryResponse,
  type RecommendIcpResponse,
} from '../../lib/apiClient';
import {
  createLead,
  createOutreachDraft,
  sanitizeExternalUrl,
  setOutreachApproval,
} from '../../lib/firestoreService';
import {
  LIMITS,
  type AppView,
  type Campaign,
  type CampaignStrategy,
  type Client,
  type DiscoveredProspect,
  type Lead,
  type OnboardingSubmission,
  type OutreachLength,
  type OutreachTone,
} from '../../types/models';

interface LeadGenBotViewProps {
  uid: string;
  clients: Client[];
  campaigns: Campaign[];
  strategies: CampaignStrategy[];
  submissions: OnboardingSubmission[];
  selectedClientId: string;
  defaultTone: OutreachTone;
  defaultLength: OutreachLength;
  workspaceOrgName?: string;
  resetBotSignal: number;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onNavigate: (view: AppView) => void;
  onOpenLeadInOutreach: (lead: Lead) => void;
}

type WizardStep = 1 | 2 | 3 | 4;

interface BotTargetRow {
  rowKey: string;
  prospect: DiscoveredProspect;
  selectedForLookup: boolean;
  lookupStatus: 'idle' | 'scanning' | 'done' | 'error';
  lookupResult: ProspectContactLookup | null;
  includeInSave: boolean;
  savedLeadId: string;
  contactName: string;
  jobTitle: string;
  businessEmail: string;
  linkedInUrl: string;
  instagramUrl: string;
  tiktokUrl: string;
  contactPageUrl: string;
  telegramHandle: string;
}

interface TargetIntent {
  isCreatorTarget: boolean;
  wantsEmail: boolean;
  wantsLinkedIn: boolean;
  wantsInstagram: boolean;
  wantsTikTok: boolean;
  wantsWebsite: boolean;
  requestedChannels: string[];
  entityPlural: string;
  entitySingular: string;
  contactPersonLabel: string;
  roleLabel: string;
}

const PROMPT_TEMPLATES = [
  {
    label: 'Ecommerce Merchants',
    prompt:
      'Active DTC and Shopify ecommerce merchants in apparel, beauty, or home goods open to wholesale or partnerships, including official website, founder or partnerships email, and LinkedIn.',
    defaultCountries: 'United States',
  },
  {
    label: 'TikTok Shop Brands',
    prompt:
      'Active DTC brands selling on TikTok Shop and Instagram in skincare, supplements, or lifestyle with an official storefront website, affiliate or collab email, and LinkedIn.',
    defaultCountries: 'United States, United Kingdom',
  },
  {
    label: 'B2B SaaS',
    prompt:
      'Growing B2B SaaS companies (15 to 200 employees) scaling outbound revenue teams, reaching Founders or Heads of Growth with website, work email, and LinkedIn.',
    defaultCountries: 'United States, United Kingdom',
  },
  {
    label: 'UGC Creators',
    prompt:
      'Active skincare and lifestyle UGC creators on TikTok and Instagram open to brand collaborations, with profile URLs and collab email.',
    defaultCountries: 'United States',
  },
] as const;

const BUSINESS_EXAMPLES = [
  {
    label: 'Retention Email Agency',
    description:
      'We run a retention email & SMS marketing agency helping DTC ecommerce brands increase repeat customer revenue using Klaviyo flows and campaign optimization.',
    offer: '$2,500/mo retainer + performance bonus',
  },
  {
    label: 'TikTok Shop SaaS',
    description:
      'We built a SaaS platform that matches beauty, wellness, and consumer brands with vetted TikTok Shop affiliates, tracks GMV attribution, and automates commission payouts.',
    offer: '$199-$499/mo SaaS subscription',
  },
  {
    label: 'B2B Video Studio',
    description:
      'We produce short-form founder thought-leadership videos and product demo ads for B2B software companies looking to turn LinkedIn traffic into booked sales demos.',
    offer: '$3,500/mo creative production retainer',
  },
] as const;

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const raw = value === undefined || value === null ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | undefined | null>>
): void {
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function analyzeTargetDescription(description: string): TargetIntent {
  const desc = description.toLowerCase();
  const isCreatorTarget =
    /\b(creator|creators|influencer|influencers|ugc|tiktoker|tiktokers|instagrammer|instagrammers|youtuber|youtubers|blogger|bloggers|streamer|podcaster|talent|kol)\b/i.test(
      desc
    );
  const isCompanyTarget =
    /\b(compan|agenc|firm|studio|startup|brand|saas|software|business|clinic|store|shop|merchant|merchants|ecommerce|e-commerce|retail|retailer|seller|wholesale|dtc|d2c|enterprise|b2b)\b/i.test(
      desc
    );

  const mentionsEmail = /\b(e-?mail|emails|inbox|mailto)\b/i.test(desc);
  const mentionsLinkedIn = /\blinkedin\b/i.test(desc);
  const mentionsInstagram = /\b(instagram|insta|ig)\b/i.test(desc);
  const mentionsTikTok = /\b(tiktok|tik\s*tok)\b/i.test(desc);
  const mentionsWebsite = /\b(website|websites|web\s*site|domain|domains|homepage|url|urls|storefront)\b/i.test(
    desc
  );
  const hasExplicitChannel =
    mentionsEmail || mentionsLinkedIn || mentionsInstagram || mentionsTikTok || mentionsWebsite;

  const wantsEmail = hasExplicitChannel ? mentionsEmail : true;
  const wantsLinkedIn = hasExplicitChannel ? mentionsLinkedIn : !isCreatorTarget;
  const wantsInstagram = mentionsInstagram;
  const wantsTikTok = mentionsTikTok;
  const wantsWebsite =
    mentionsWebsite || isCompanyTarget || !isCreatorTarget || !hasExplicitChannel;

  const requestedChannels: string[] = [];
  if (wantsWebsite) requestedChannels.push('Website');
  if (wantsEmail) requestedChannels.push('Email');
  if (wantsLinkedIn) requestedChannels.push('LinkedIn');
  if (wantsInstagram) requestedChannels.push('Instagram');
  if (wantsTikTok) requestedChannels.push('TikTok');
  if (requestedChannels.length === 0) {
    requestedChannels.push('Website', 'Email', 'LinkedIn');
  }

  const isMerchantQuery = /\b(merchant|merchants|store|stores|retailer|retailers|seller|sellers)\b/i.test(
    desc
  );
  const entityPlural =
    isCreatorTarget && !isCompanyTarget
      ? 'Creators'
      : isMerchantQuery
        ? 'Merchants'
        : isCompanyTarget && !isCreatorTarget
          ? 'Companies'
          : 'Targets';
  const entitySingular =
    isCreatorTarget && !isCompanyTarget
      ? 'Creator'
      : isMerchantQuery
        ? 'Merchant'
        : isCompanyTarget && !isCreatorTarget
          ? 'Company'
          : 'Target';

  return {
    isCreatorTarget,
    wantsEmail,
    wantsLinkedIn,
    wantsInstagram,
    wantsTikTok,
    wantsWebsite,
    requestedChannels,
    entityPlural,
    entitySingular,
    contactPersonLabel: isCreatorTarget ? 'Creator Name' : 'Contact Name',
    roleLabel: isCreatorTarget ? 'Focus' : 'Role',
  };
}

function cleanDisplayTargetName(name: string, locationStr: string): string {
  let cleaned = name.trim();
  const locTokens = locationStr
    .split(/[,/|·]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  const suffixes = [
    'USA',
    'U.S.',
    'US',
    'UK',
    'U.K.',
    'UAE',
    'United States',
    'United Kingdom',
    'Canada',
    'Germany',
    'France',
    'Australia',
    'Netherlands',
    'Spain',
    'Italy',
    'India',
    'Singapore',
    'Brazil',
    'Mexico',
    'Japan',
    'Global',
    ...locTokens,
  ];
  for (const token of suffixes) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned
      .replace(new RegExp(`\\s*[\\(\\[]\\s*${escaped}\\s*[\\)\\]]\\s*$`, 'i'), '')
      .replace(new RegExp(`\\s*[-|,]\\s*${escaped}\\s*$`, 'i'), '');
  }
  return cleaned.trim() || name.trim();
}

function formatWebsiteDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function formatSocialLabel(url: string, label: 'LinkedIn' | 'Instagram' | 'TikTok'): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if ((label === 'TikTok' || label === 'Instagram') && segments[0]) {
      const handle = segments[0].startsWith('@') ? segments[0] : `@${segments[0]}`;
      return `${label} (${handle})`;
    }
    if (label === 'LinkedIn') {
      return parsed.pathname.toLowerCase().startsWith('/in/')
        ? 'LinkedIn Profile'
        : 'LinkedIn';
    }
    return label;
  } catch {
    return label;
  }
}

function isPersonalLinkedInUrl(url: string): boolean {
  return /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9._%\-]+/i.test(url.trim());
}

function isAnyLinkedInUrl(url: string): boolean {
  return /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/(in|company)\/[a-zA-Z0-9._%\-]+/i.test(
    url.trim()
  );
}

function deriveTargetLabel(description: string): string {
  const clean = description.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= 72) return clean;
  const cut = clean.slice(0, 72);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim();
}

function formatConciseTargetSummary(
  description: string,
  fitReason: string,
  companyName: string
): string {
  const cleanPart = (raw: string): string => {
    let txt = raw.replace(/\s+/g, ' ').trim();
    if (!txt) return '';
    const escaped = companyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (escaped.length >= 2) {
      txt = txt.replace(
        new RegExp(`^${escaped}\\s+(is\\s+(an?|the)\\s+|offers\\s+|provides\\s+|sells\\s+)`, 'i'),
        ''
      );
    }
    txt = txt
      .replace(
        /^(this\s+(company|brand|business|store|agency|platform)\s+(is\s+(an?|the)\s+|offers\s+|sells\s+)|they\s+(are\s+(an?|the)\s+|sell\s+|offer\s+))/i,
        ''
      )
      .replace(/^(great|strong|ideal|good|excellent)\s+(fit|match)\s+(because|since|as)\s+/i, '')
      .replace(/\.+$/, '')
      .trim();
    return txt ? txt.charAt(0).toUpperCase() + txt.slice(1) : '';
  };

  const primary = cleanPart(description);
  const secondary = cleanPart(fitReason);
  let combined = primary || secondary;
  if (
    primary &&
    secondary &&
    primary.toLowerCase() !== secondary.toLowerCase() &&
    !primary.toLowerCase().includes(secondary.toLowerCase().slice(0, 18))
  ) {
    combined = `${primary} · ${secondary}`;
  }
  if (combined.length <= 120) return combined;
  const cut = combined.slice(0, 119);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

export const LeadGenBotView: React.FC<LeadGenBotViewProps> = ({
  uid,
  clients,
  campaigns,
  strategies: _strategies,
  submissions: _submissions,
  selectedClientId,
  defaultTone,
  defaultLength,
  workspaceOrgName,
  resetBotSignal,
  onNotify,
  onNavigate,
  onOpenLeadInOutreach,
}) => {
  void _strategies;
  void _submissions;

  const targetNameInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<WizardStep>(1);
  const [setupMode, setSetupMode] = useState<'target' | 'icp-finder'>('icp-finder');

  // Describe-your-business ICP finder state
  const [businessDescription, setBusinessDescription] = useState('');
  const [offerAndPricing, setOfferAndPricing] = useState('');
  const [businessWebsite, setBusinessWebsite] = useState('');
  const [findingIcps, setFindingIcps] = useState(false);
  const [icpError, setIcpError] = useState('');
  const [icpResult, setIcpResult] = useState<RecommendIcpResponse | null>(null);
  const [runningIcpIdx, setRunningIcpIdx] = useState<number | null>(null);

  // Step 1 state
  const [clientId, setClientId] = useState<string>(
    selectedClientId !== 'all' ? selectedClientId : ''
  );
  const [campaignId] = useState<string>('');
  const [botName, setBotName] = useState('');
  const [industry, setIndustry] = useState('');
  const [locations, setLocations] = useState('');
  const [companySize, setCompanySize] = useState('');
  const [decisionMakerTitles, setDecisionMakerTitles] = useState('');
  const [idealCustomerCriteria, setIdealCustomerCriteria] = useState('');
  const [excludeCriteria, setExcludeCriteria] = useState('');
  const [prospectCount, setProspectCount] = useState<number>(10);
  const [customCountInput, setCustomCountInput] = useState<string>('10');

  const [runningStep1, setRunningStep1] = useState(false);
  const [discoveryProgress, setDiscoveryProgress] = useState<{
    found: number;
    target: number;
  } | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string>('');
  const [verificationSummary, setVerificationSummary] = useState<
    ProspectDiscoveryResponse['verificationSummary'] | null
  >(null);

  // Step 2 & Step 3: Targets & Contacts
  const [targetRows, setTargetRows] = useState<BotTargetRow[]>([]);
  const [customCompanyName, setCustomCompanyName] = useState('');
  const [customCompanyWebsite, setCustomCompanyWebsite] = useState('');
  const [customCompanyRole, setCustomCompanyRole] = useState('Founder / Partnerships');
  const [showAddCustomTarget, setShowAddCustomTarget] = useState(false);

  const [findingContacts, setFindingContacts] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [savingLeads, setSavingLeads] = useState(false);

  // Step 4: Draft Outreach
  const [lastSavedFromStep, setLastSavedFromStep] = useState<2 | 3>(2);
  const [savedLeadsForStep4, setSavedLeadsForStep4] = useState<Lead[]>([]);
  const [step4ChoiceMade, setStep4ChoiceMade] = useState<boolean>(false);
  const [activeLeadIdStep4, setActiveLeadIdStep4] = useState<string>('');
  const [outreachTone, setOutreachTone] = useState<OutreachTone>(defaultTone);
  const [outreachLength, setOutreachLength] = useState<OutreachLength>(defaultLength);
  const [senderOffering, setSenderOffering] = useState(
    'B2B services, partnerships, and strategic growth solutions'
  );
  const [masterTemplate, setMasterTemplate] = useState<string>(
    'Hi {contactName},\n\nI noticed your work at {companyName} in {industry}. We help companies like yours scale through {offering}.\n\nWould you be open to a quick 10-minute chat next week?'
  );
  const [generatingOutreach, setGeneratingOutreach] = useState(false);
  const [generatedDraftsByLead, setGeneratedDraftsByLead] = useState<
    Record<
      string,
      {
        draftId: string;
        payload: GeneratedOutreachPayload;
        approved: boolean;
      }
    >
  >({});
  const [bulkDraftProgress, setBulkDraftProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [approvingAllDrafts, setApprovingAllDrafts] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string>('');

  const validClientId = clients.some((c) => c.id === clientId) ? clientId : '';
  const targetIntent = useMemo(
    () => analyzeTargetDescription(idealCustomerCriteria),
    [idealCustomerCriteria]
  );

  const resetWizard = () => {
    setStep(1);
    setSetupMode('icp-finder');
    setBusinessDescription('');
    setOfferAndPricing('');
    setBusinessWebsite('');
    setIcpResult(null);
    setIcpError('');
    setRunningIcpIdx(null);
    setBotName('');
    setIndustry('');
    setLocations('');
    setCompanySize('');
    setDecisionMakerTitles('');
    setIdealCustomerCriteria('');
    setExcludeCriteria('');
    setProspectCount(10);
    setCustomCountInput('10');
    setDiscoveryProgress(null);
    setTargetRows([]);
    setShowAddCustomTarget(false);
    setVerificationSummary(null);
    setSavedLeadsForStep4([]);
    setStep4ChoiceMade(false);
    setGeneratedDraftsByLead({});
    setActiveLeadIdStep4('');
    setDiscoveryError('');
    setTimeout(() => targetNameInputRef.current?.focus(), 60);
  };

  useEffect(() => {
    if (resetBotSignal > 0) {
      resetWizard();
    }
  }, [resetBotSignal]);

  const buildTargetRowsFromProspects = (prospects: DiscoveredProspect[]): BotTargetRow[] =>
    prospects.map((p, idx) => {
      const safeWeb = sanitizeExternalUrl(p.website);
      const webLower = safeWeb.toLowerCase();
      const safeLi = sanitizeExternalUrl(p.linkedInUrl || '');
      const safeIg = sanitizeExternalUrl(p.instagramUrl || '');
      const safeTt = sanitizeExternalUrl(p.tiktokUrl || '');
      const cleanName = cleanDisplayTargetName(p.companyName, p.location || '');
      return {
        rowKey: `tgt_${Date.now()}_${idx}`,
        prospect: {
          ...p,
          companyName: cleanName,
          website: safeWeb,
        },
        selectedForLookup: true,
        lookupStatus: 'idle',
        lookupResult: null,
        includeInSave: true,
        savedLeadId: '',
        contactName: p.contactName?.trim() || '',
        jobTitle: p.suggestedTitle || 'Decision Maker',
        businessEmail: p.businessEmail?.trim() || '',
        linkedInUrl:
          safeLi || (webLower.includes('linkedin.com/') ? safeWeb : ''),
        instagramUrl:
          safeIg || (webLower.includes('instagram.com/') ? safeWeb : ''),
        tiktokUrl:
          safeTt || (webLower.includes('tiktok.com/') ? safeWeb : ''),
        contactPageUrl: sanitizeExternalUrl(p.contactPageUrl || ''),
        telegramHandle: '',
      };
    });

  const executeTargetDiscovery = async (discoveryOverrides?: {
    name?: string;
    industry?: string;
    locations?: string;
    companySize?: string;
    decisionMakerTitles?: string;
    idealCustomerCriteria?: string;
    excludeCriteria?: string;
  }) => {
    const effectiveCriteria = (discoveryOverrides?.idealCustomerCriteria ?? idealCustomerCriteria).trim();
    const effectiveIndustry =
      (discoveryOverrides?.industry ?? industry).trim() || deriveTargetLabel(effectiveCriteria);
    const effectiveLocations = (discoveryOverrides?.locations ?? locations).trim();
    const effectiveCompanySize = (discoveryOverrides?.companySize ?? companySize).trim();
    const effectiveTitles = (discoveryOverrides?.decisionMakerTitles ?? decisionMakerTitles).trim();
    const effectiveExclude = (discoveryOverrides?.excludeCriteria ?? excludeCriteria).trim();

    if (!effectiveCriteria || !effectiveLocations) {
      onNotify('error', 'Describe who you want to reach and pick at least one location.');
      return;
    }

    const parsedCustom = Number(customCountInput);
    const requestedCount =
      customCountInput.trim() !== '' && Number.isFinite(parsedCustom) && parsedCustom >= 1
        ? Math.round(parsedCustom)
        : Math.max(1, prospectCount);

    setRunningStep1(true);
    setDiscoveryProgress({ found: 0, target: requestedCount });
    setDiscoveryError('');
    setVerificationSummary(null);
    try {
      const BATCH_SIZE = 15;
      const collected: DiscoveredProspect[] = [];
      const seenNames = new Set<string>();
      const seenDomains = new Set<string>();
      const excludedCompanyNames: string[] = [];
      const excludedDomains: string[] = [];
      let totalCandidatesChecked = 0;
      let totalLiveVerified = 0;
      let totalAccurateMatches = 0;
      let totalAuditedCount = 0;
      let anySearchGroundingUsed = false;
      let anySearchGroundingDegraded = false;
      let anyUngroundedFallback = false;
      let anyModelFallback = false;
      let worstAuditStatus: 'completed' | 'skipped_timeout' | 'failed' = 'completed';
      let stalledBatches = 0;
      let lastBatchError: unknown = null;

      while (collected.length < requestedCount && stalledBatches < 2) {
        const remaining = requestedCount - collected.length;
        const batchCount = Math.min(BATCH_SIZE, remaining);

        try {
          const response = await discoverProspects({
            industry: effectiveIndustry,
            locations: effectiveLocations,
            companySize: effectiveCompanySize,
            keywords: effectiveCriteria,
            decisionMakerTitles: effectiveTitles,
            excludeCriteria: effectiveExclude,
            excludeCompanyNames: excludedCompanyNames,
            excludeDomains: excludedDomains,
            count: batchCount,
          });

          if (response.verificationSummary) {
            const vs = response.verificationSummary;
            totalCandidatesChecked += vs.candidatesChecked;
            totalLiveVerified += vs.liveVerifiedCount;
            totalAccurateMatches += vs.accurateMatchCount;
            totalAuditedCount += vs.auditedCount ?? 0;
            if (vs.searchGroundingUsed) anySearchGroundingUsed = true;
            if (vs.searchGroundingDegraded) anySearchGroundingDegraded = true;
            if (vs.usedUngroundedFallback) anyUngroundedFallback = true;
            if (vs.modelFallback) anyModelFallback = true;
            if (vs.auditStatus === 'failed') worstAuditStatus = 'failed';
            else if (vs.auditStatus === 'skipped_timeout' && worstAuditStatus === 'completed') {
              worstAuditStatus = 'skipped_timeout';
            }
          }

          let addedThisBatch = 0;
          for (const item of response.prospects ?? []) {
            if (collected.length >= requestedCount) break;
            const normName = item.companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
            let domain = '';
            if (item.website) {
              try {
                domain = new URL(item.website).hostname.toLowerCase().replace(/^www\./, '');
              } catch {
                domain = '';
              }
            }
            if ((normName && seenNames.has(normName)) || (domain && seenDomains.has(domain))) {
              continue;
            }
            if (normName) seenNames.add(normName);
            if (domain) {
              seenDomains.add(domain);
              excludedDomains.push(domain);
            }
            excludedCompanyNames.push(item.companyName);
            collected.push(item);
            addedThisBatch += 1;
          }

          setDiscoveryProgress({ found: collected.length, target: requestedCount });
          if (addedThisBatch === 0) {
            stalledBatches += 1;
          } else {
            stalledBatches = 0;
          }
        } catch (batchErr) {
          lastBatchError = batchErr;
          break;
        }
      }

      if (collected.length === 0) {
        if (lastBatchError) throw lastBatchError;
        throw new Error(
          'No live verified targets matched every criterion. Try broadening your location or removing strict exclusions.'
        );
      }

      const rows = buildTargetRowsFromProspects(collected.slice(0, requestedCount));
      setVerificationSummary({
        candidatesChecked: totalCandidatesChecked || rows.length,
        liveVerifiedCount: totalLiveVerified || rows.filter((r) => r.prospect.websiteVerified).length,
        accurateMatchCount: totalAccurateMatches,
        auditedCount: totalAuditedCount,
        auditStatus: worstAuditStatus,
        searchGroundingUsed: anySearchGroundingUsed,
        searchGroundingDegraded: anySearchGroundingDegraded,
        usedUngroundedFallback: anyUngroundedFallback,
        modelFallback: anyModelFallback,
      });
      setTargetRows(rows);
      setSavedLeadsForStep4([]);
      setStep4ChoiceMade(false);
      setGeneratedDraftsByLead({});
      setStep(2);

      if (rows.length < requestedCount) {
        onNotify(
          'success',
          `Found ${rows.length} of ${requestedCount} matching targets.`
        );
      } else {
        onNotify('success', `Found ${rows.length} matching target${rows.length === 1 ? '' : 's'}.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run target search right now.';
      setDiscoveryError(msg);
      onNotify('error', msg);
    } finally {
      setRunningStep1(false);
      setDiscoveryProgress(null);
    }
  };

  const handleFindBestFitIcps = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const web = businessWebsite.trim();
    const desc = businessDescription.trim();
    if (!web && !desc) {
      onNotify('error', 'Enter your website or briefly describe what you offer.');
      return;
    }

    setFindingIcps(true);
    setIcpError('');
    try {
      const result = await recommendIcpFromBusiness({
        businessDescription: desc,
        businessWebsite: web,
      });
      setIcpResult(result);
      onNotify(
        'success',
        `Found ${result.recommendedIcps.length} best-fit ICP segment${result.recommendedIcps.length === 1 ? '' : 's'}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to analyze your business right now.';
      setIcpError(msg);
      onNotify('error', msg);
    } finally {
      setFindingIcps(false);
    }
  };

  const buildAppliedIcpFields = (icp: IcpRecommendation) => {
    const resolvedLocations = locations.trim() || icp.recommendedLocations || 'United States';
    const combinedRoles = [icp.bestRoleToPitch, ...(icp.secondaryRoles ?? [])]
      .map((r) => r.trim())
      .filter(Boolean);
    const resolvedTitles =
      combinedRoles.length > 0 ? combinedRoles.join(', ') : icp.decisionMakerTitles;
    const resolvedPrompt =
      icp.targetPrompt ||
      `${icp.icpName} (${icp.companySize}) in ${icp.industry}, pitching ${icp.bestRoleToPitch || resolvedTitles} with official website, work email, and LinkedIn.`;
    return {
      name: icp.icpName.slice(0, LIMITS.BOT_NAME),
      industry: icp.industry.slice(0, LIMITS.BOT_INDUSTRY),
      locations: resolvedLocations,
      companySize: icp.companySize,
      decisionMakerTitles: resolvedTitles,
      idealCustomerCriteria: resolvedPrompt.slice(0, LIMITS.BOT_KEYWORDS),
    };
  };

  const applyIcpToState = (icp: IcpRecommendation) => {
    const fields = buildAppliedIcpFields(icp);
    setBotName(fields.name);
    setIndustry(fields.industry);
    setLocations(fields.locations);
    setCompanySize(fields.companySize);
    setDecisionMakerTitles(fields.decisionMakerTitles);
    setIdealCustomerCriteria(fields.idealCustomerCriteria);
    setDiscoveryError('');
    if (businessDescription.trim()) {
      const offerSuffix = offerAndPricing.trim() ? ` (${offerAndPricing.trim()})` : '';
      setSenderOffering(`${businessDescription.trim()}${offerSuffix}`.slice(0, 600));
    }
    return fields;
  };

  const handleLoadIcpIntoEditor = (icp: IcpRecommendation) => {
    applyIcpToState(icp);
    setSetupMode('target');
    onNotify('success', `Loaded "${icp.icpName}" — adjust any details and run your search.`);
  };

  const handleRunIcpDiscovery = async (icp: IcpRecommendation, idx: number) => {
    const fields = applyIcpToState(icp);
    setRunningIcpIdx(idx);
    try {
      await executeTargetDiscovery(fields);
    } finally {
      setRunningIcpIdx(null);
    }
  };

  const handleAddCustomTarget = () => {
    if (!customCompanyName.trim()) {
      onNotify('error', 'Enter a target name.');
      return;
    }
    const cleanUrl = sanitizeExternalUrl(customCompanyWebsite.trim());
    const newRow: BotTargetRow = {
      rowKey: `tgt_custom_${Date.now()}`,
      prospect: {
        companyName: customCompanyName.trim().slice(0, LIMITS.COMPANY_NAME),
        website: cleanUrl,
        websiteVerified: false,
        industry: industry.trim() || 'Target',
        location: locations.trim() || 'Global',
        description: 'Manually added target.',
        fitReason: 'Added to target queue.',
        suggestedTitle: customCompanyRole.trim() || 'Decision Maker',
        fitScore: 90,
      },
      selectedForLookup: true,
      lookupStatus: 'idle',
      lookupResult: null,
      includeInSave: true,
      savedLeadId: '',
      contactName: '',
      jobTitle: customCompanyRole.trim() || 'Decision Maker',
      businessEmail: '',
      linkedInUrl: isAnyLinkedInUrl(cleanUrl) ? cleanUrl : '',
      instagramUrl: cleanUrl.toLowerCase().includes('instagram.com') ? cleanUrl : '',
      tiktokUrl: cleanUrl.toLowerCase().includes('tiktok.com') ? cleanUrl : '',
      contactPageUrl: '',
      telegramHandle: '',
    };
    setTargetRows((prev) => [newRow, ...prev]);
    setCustomCompanyName('');
    setCustomCompanyWebsite('');
    setShowAddCustomTarget(false);
  };

  const selectedTargetsCount = targetRows.filter((r) => r.selectedForLookup).length;

  const lookupSingleRow = async (row: BotTargetRow): Promise<BotTargetRow> => {
    try {
      const res = await lookupProspectContact({
        companyName: row.prospect.companyName,
        website: row.prospect.website || '',
        industry: row.prospect.industry || industry,
        location: row.prospect.location || locations,
        suggestedTitle: row.prospect.suggestedTitle,
      });
      const resolvedLi =
        res.linkedInUrl && isPersonalLinkedInUrl(res.linkedInUrl)
          ? res.linkedInUrl
          : res.companyLinkedInUrl || row.linkedInUrl;
      return {
        ...row,
        prospect: {
          ...row.prospect,
          contactNameVerified: res.contactNameVerified ?? row.prospect.contactNameVerified,
          emailSource: res.emailSource ?? row.prospect.emailSource,
          emailReliability: res.emailReliability ?? row.prospect.emailReliability,
          emailMxStatus: res.emailMxStatus ?? row.prospect.emailMxStatus,
        },
        lookupStatus: 'done',
        lookupResult: res,
        contactName:
          res.contactName && !res.contactName.startsWith('Target:')
            ? res.contactName
            : row.contactName,
        jobTitle: res.jobTitle || row.jobTitle,
        businessEmail: res.businessEmail || row.businessEmail,
        linkedInUrl: resolvedLi || '',
        instagramUrl: res.instagramUrl || row.instagramUrl,
        tiktokUrl: res.tiktokUrl || row.tiktokUrl,
        contactPageUrl: res.contactPageUrl || row.contactPageUrl,
        telegramHandle: '',
      };
    } catch {
      return {
        ...row,
        lookupStatus: 'error',
      };
    }
  };

  const handleFindSelectedContacts = async () => {
    const selectedIndices = targetRows
      .map((row, idx) => (row.selectedForLookup ? idx : -1))
      .filter((idx) => idx >= 0);

    if (selectedIndices.length === 0) {
      onNotify('error', 'Select at least one target first.');
      return;
    }

    setStep(3);
    setFindingContacts(true);
    setScanProgress({ done: 0, total: selectedIndices.length });

    setTargetRows((prev) =>
      prev.map((row) =>
        row.selectedForLookup ? { ...row, lookupStatus: 'scanning' } : row
      )
    );

    let completed = 0;
    const concurrency = 2;
    for (let i = 0; i < selectedIndices.length; i += concurrency) {
      const batch = selectedIndices.slice(i, i + concurrency);
      const updatedBatch = await Promise.all(
        batch.map(async (rowIdx) => {
          const updated = await lookupSingleRow(targetRows[rowIdx]);
          completed += 1;
          setScanProgress({ done: completed, total: selectedIndices.length });
          return { rowIdx, updated };
        })
      );
      setTargetRows((prev) => {
        const next = [...prev];
        for (const item of updatedBatch) {
          if (next[item.rowIdx]) {
            next[item.rowIdx] = item.updated;
          }
        }
        return next;
      });
    }

    setFindingContacts(false);
    onNotify('success', `Scanned ${selectedIndices.length} target(s).`);
  };

  const handleRescanSingleTarget = async (rowKey: string) => {
    const target = targetRows.find((r) => r.rowKey === rowKey);
    if (!target) return;
    setTargetRows((prev) =>
      prev.map((r) => (r.rowKey === rowKey ? { ...r, lookupStatus: 'scanning' } : r))
    );
    const updated = await lookupSingleRow(target);
    setTargetRows((prev) => prev.map((r) => (r.rowKey === rowKey ? updated : r)));
  };

  const enrichedSelectedRows = targetRows.filter((r) => r.selectedForLookup);
  const rowsToSaveCount = enrichedSelectedRows.filter((r) => r.includeInSave).length;

  const saveTargetRowsToLeads = async (
    rowsToSave: BotTargetRow[],
    fromStep: 2 | 3,
    openOutreachDirectly = false
  ) => {
    if (rowsToSave.length === 0) {
      onNotify('error', 'Select at least one target.');
      return;
    }

    const effectiveCampaignId =
      validClientId &&
      campaigns.some((c) => c.id === campaignId && c.clientId === validClientId)
        ? campaignId
        : '';

    setSavingLeads(true);
    try {
      const savedLeads: Lead[] = [];
      const rowToLeadId = new Map<string, string>();

      for (const row of rowsToSave) {
        const safeRawWeb = sanitizeExternalUrl(row.prospect.website);
        const cleanLi = sanitizeExternalUrl(row.linkedInUrl);
        const cleanIg = sanitizeExternalUrl(row.instagramUrl);
        const cleanTt = sanitizeExternalUrl(row.tiktokUrl);
        const storedLeadWebsite = safeRawWeb || cleanIg || cleanTt || cleanLi;
        const resolvedContact =
          row.contactName.trim() || `${row.jobTitle || 'Decision Maker'} Team`;

        if (row.savedLeadId) {
          savedLeads.push({
            id: row.savedLeadId,
            ownerId: uid,
            clientId: validClientId,
            campaignId: effectiveCampaignId,
            companyName: row.prospect.companyName,
            website: storedLeadWebsite,
            contactName: resolvedContact,
            jobTitle: row.jobTitle.trim() || 'Decision Maker',
            businessEmail: row.businessEmail.trim(),
            linkedInUrl: cleanLi,
            telegramHandle: '',
            industry: row.prospect.industry || industry || 'B2B',
            location: row.prospect.location || locations || 'Global',
            qualificationScore: row.prospect.fitScore,
            status: row.prospect.fitScore >= 75 ? 'Qualified' : 'New',
            dataOrigin:
              row.businessEmail.trim() || cleanLi || cleanIg || cleanTt || safeRawWeb
                ? 'verified'
                : 'manual',
            notes: row.lookupResult?.summary || row.prospect.fitReason,
          });
          rowToLeadId.set(row.rowKey, row.savedLeadId);
          continue;
        }

        const cleanEmail = row.businessEmail.trim();
        const lookup = row.lookupResult;
        const contactPage = sanitizeExternalUrl(row.contactPageUrl || lookup?.contactPageUrl || '');
        const conciseTargetLine = formatConciseTargetSummary(
          row.prospect.description,
          row.prospect.fitReason,
          row.prospect.companyName
        );

        const extraNotes = [
          lookup?.summary || conciseTargetLine,
          cleanIg ? `Instagram: ${cleanIg}` : '',
          cleanTt ? `TikTok: ${cleanTt}` : '',
          !cleanLi && lookup?.companyLinkedInUrl ? `Company LinkedIn: ${lookup.companyLinkedInUrl}` : '',
          !cleanEmail && contactPage ? `Contact: ${contactPage}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const hasVerifiedEmail =
          Boolean(cleanEmail) &&
          (lookup?.emailMxStatus ?? row.prospect.emailMxStatus) !== 'no_mx' &&
          (lookup?.emailSource ?? row.prospect.emailSource ?? 'none') !== 'none';
        const hasVerified = Boolean(
          hasVerifiedEmail || isPersonalLinkedInUrl(cleanLi) || row.prospect.websiteVerified
        );
        const leadPayload = {
          clientId: validClientId,
          campaignId: effectiveCampaignId,
          companyName: row.prospect.companyName,
          website: storedLeadWebsite,
          contactName: resolvedContact,
          jobTitle: row.jobTitle.trim() || 'Decision Maker',
          businessEmail: cleanEmail,
          linkedInUrl: cleanLi,
          telegramHandle: '',
          industry: row.prospect.industry || industry || 'B2B',
          location: row.prospect.location || locations || 'Global',
          qualificationScore: row.prospect.fitScore,
          status: (row.prospect.fitScore >= 75 ? 'Qualified' : 'New') as Lead['status'],
          dataOrigin: (hasVerified ? 'verified' : 'manual') as Lead['dataOrigin'],
          notes: extraNotes,
        };

        const leadId = await createLead(uid, leadPayload);
        rowToLeadId.set(row.rowKey, leadId);
        savedLeads.push({
          id: leadId,
          ownerId: uid,
          ...leadPayload,
        });
      }

      setTargetRows((prev) =>
        prev.map((r) =>
          rowToLeadId.has(r.rowKey) ? { ...r, savedLeadId: rowToLeadId.get(r.rowKey)! } : r
        )
      );
      setLastSavedFromStep(fromStep);
      setSavedLeadsForStep4(savedLeads);
      if (savedLeads.length > 0) {
        setActiveLeadIdStep4(savedLeads[0].id);
      }

      setStep4ChoiceMade(openOutreachDirectly);
      setStep(4);
      onNotify('success', `Saved ${savedLeads.length} lead(s) to your Lead List.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save selected leads.');
    } finally {
      setSavingLeads(false);
    }
  };

  const handleDraftOutreachFromStep = async (fromStep: 2 | 3) => {
    const rowsToSave =
      fromStep === 2
        ? targetRows.filter((r) => r.selectedForLookup)
        : enrichedSelectedRows.filter((r) => r.includeInSave);
    if (rowsToSave.length === 0) {
      onNotify('error', 'Select at least one target to draft outreach.');
      return;
    }
    await saveTargetRowsToLeads(rowsToSave, fromStep, true);
  };

  const handleAddStage2TargetsToLeads = async () => {
    await saveTargetRowsToLeads(
      targetRows.filter((r) => r.selectedForLookup),
      2,
      false
    );
  };

  const handleSaveLeadsAndContinue = async () => {
    await saveTargetRowsToLeads(
      enrichedSelectedRows.filter((r) => r.includeInSave),
      3,
      false
    );
  };

  const activeStep4Lead =
    savedLeadsForStep4.find((l) => l.id === activeLeadIdStep4) ?? savedLeadsForStep4[0] ?? null;

  const handleGenerateOutreachForLead = async (lead: Lead) => {
    const client = clients.find((c) => c.id === lead.clientId) ?? null;
    const cmp = campaigns.find((c) => c.id === lead.campaignId) ?? null;
    setGeneratingOutreach(true);
    try {
      const payload = await generateOutreachPackage({
        clientName: client?.companyName || workspaceOrgName?.trim() || 'Our Team',
        productService:
          client?.productService ||
          senderOffering.trim() ||
          'B2B services and partnerships',
        campaignName: cmp?.name,
        campaignObjectives: cmp?.objectives,
        recipientName: lead.contactName,
        recipientTitle: lead.jobTitle,
        recipientCompany: lead.companyName,
        recipientIndustry: lead.industry,
        recipientLocation: lead.location,
        tone: outreachTone,
        outreachLength,
        customInstructions: `Master template structure & messaging guide to follow and adapt:\n${masterTemplate}\n\nTailor specifically to recipient: ${lead.contactName} (${lead.jobTitle}) at ${lead.companyName} (${lead.industry}, ${lead.location}).`,
      });

      const recipientSummary = `${lead.contactName} · ${lead.companyName}`;
      const draftId = await createOutreachDraft(uid, {
        clientId: lead.clientId,
        campaignId: lead.campaignId,
        leadId: lead.id,
        recipientSummary,
        tone: outreachTone,
        subjectLines: payload.subjectLines,
        selectedSubject: payload.subjectLines[0] || `Partnership with ${lead.companyName}`,
        coldEmail: payload.coldEmail,
        linkedInMessage: payload.linkedInMessage,
        followUpEmail: payload.followUpEmail,
      });

      setGeneratedDraftsByLead((prev) => ({
        ...prev,
        [lead.id]: { draftId, payload, approved: false },
      }));
      onNotify('success', `Generated outreach draft for ${lead.companyName}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to generate outreach copy.');
    } finally {
      setGeneratingOutreach(false);
    }
  };

  const handleApproveDraftStep4 = async (lead: Lead) => {
    const rec = generatedDraftsByLead[lead.id];
    if (!rec) return;
    try {
      await setOutreachApproval(
        uid,
        rec.draftId,
        lead.clientId,
        `${lead.contactName} · ${lead.companyName}`,
        'approved'
      );
      setGeneratedDraftsByLead((prev) => ({
        ...prev,
        [lead.id]: { ...rec, approved: true },
      }));
      onNotify('success', `Approved outreach for ${lead.companyName}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to approve outreach draft.');
    }
  };

  const handleDraftOutreachForAllLeads = async () => {
    const pendingLeads = savedLeadsForStep4.filter((lead) => !generatedDraftsByLead[lead.id]);
    if (pendingLeads.length === 0) {
      onNotify('success', 'All saved leads already have outreach drafts.');
      return;
    }

    setGeneratingOutreach(true);
    setBulkDraftProgress({ done: 0, total: pendingLeads.length });
    let draftedCount = 0;

    try {
      for (let idx = 0; idx < pendingLeads.length; idx += 1) {
        const lead = pendingLeads[idx];
        const client = clients.find((c) => c.id === lead.clientId) ?? null;
        const cmp = campaigns.find((c) => c.id === lead.campaignId) ?? null;
        try {
          const payload = await generateOutreachPackage({
            clientName: client?.companyName || workspaceOrgName?.trim() || 'Our Team',
            productService:
              client?.productService ||
              senderOffering.trim() ||
              'B2B services and partnerships',
            campaignName: cmp?.name,
            campaignObjectives: cmp?.objectives,
            recipientName: lead.contactName,
            recipientTitle: lead.jobTitle,
            recipientCompany: lead.companyName,
            recipientIndustry: lead.industry,
            recipientLocation: lead.location,
            tone: outreachTone,
            outreachLength,
            customInstructions: `Master template structure & messaging guide to follow and adapt:\n${masterTemplate}\n\nTailor specifically to recipient: ${lead.contactName} (${lead.jobTitle}) at ${lead.companyName} (${lead.industry}, ${lead.location}).`,
          });

          const recipientSummary = `${lead.contactName} · ${lead.companyName}`;
          const draftId = await createOutreachDraft(uid, {
            clientId: lead.clientId,
            campaignId: lead.campaignId,
            leadId: lead.id,
            recipientSummary,
            tone: outreachTone,
            subjectLines: payload.subjectLines,
            selectedSubject: payload.subjectLines[0] || `Partnership with ${lead.companyName}`,
            coldEmail: payload.coldEmail,
            linkedInMessage: payload.linkedInMessage,
            followUpEmail: payload.followUpEmail,
          });

          setGeneratedDraftsByLead((prev) => ({
            ...prev,
            [lead.id]: { draftId, payload, approved: false },
          }));
          draftedCount += 1;
        } catch {
          // Continue drafting remaining leads if one lead fails
        }
        setBulkDraftProgress({ done: idx + 1, total: pendingLeads.length });
      }

      if (draftedCount > 0) {
        onNotify('success', `Generated outreach drafts for ${draftedCount} lead(s).`);
      } else {
        onNotify('error', 'Unable to generate outreach drafts right now.');
      }
    } finally {
      setGeneratingOutreach(false);
      setBulkDraftProgress(null);
    }
  };

  const handleApproveAllDraftsStep4 = async () => {
    const unapprovedEntries = savedLeadsForStep4
      .map((lead) => ({ lead, rec: generatedDraftsByLead[lead.id] }))
      .filter((item): item is { lead: Lead; rec: NonNullable<typeof item.rec> } =>
        Boolean(item.rec && !item.rec.approved)
      );

    if (unapprovedEntries.length === 0) return;
    setApprovingAllDrafts(true);
    let approvedCount = 0;

    try {
      for (const { lead, rec } of unapprovedEntries) {
        await setOutreachApproval(
          uid,
          rec.draftId,
          lead.clientId,
          `${lead.contactName} · ${lead.companyName}`,
          'approved'
        );
        setGeneratedDraftsByLead((prev) => ({
          ...prev,
          [lead.id]: { ...rec, approved: true },
        }));
        approvedCount += 1;
      }
      onNotify('success', `Approved ${approvedCount} outreach draft(s).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to approve all drafts.');
    } finally {
      setApprovingAllDrafts(false);
    }
  };

  const handleExportTargetsCsv = () => {
    const selected = targetRows.filter((r) => r.selectedForLookup);
    const rowsToExport = selected.length > 0 ? selected : targetRows;
    if (rowsToExport.length === 0) {
      onNotify('error', 'No targets available to export.');
      return;
    }

    const headers = [
      'Target Name',
      'Website',
      'Shopify Store',
      'Signals',
      'Contact Name',
      'Role',
      'Email',
      'LinkedIn',
      'Instagram',
      'TikTok',
      'Contact Page',
      'Location',
      'Fit Score',
      'Summary',
    ];

    const rows = rowsToExport.map((row) => [
      cleanDisplayTargetName(row.prospect.companyName, row.prospect.location),
      row.prospect.website,
      row.prospect.platform === 'Shopify'
        ? row.prospect.shopifyStoreUrl || row.prospect.website || ''
        : '',
      (row.prospect.signals || []).join('; '),
      row.contactName,
      row.jobTitle,
      row.businessEmail,
      row.linkedInUrl,
      row.instagramUrl,
      row.tiktokUrl,
      row.contactPageUrl,
      row.prospect.location,
      row.prospect.fitScore,
      formatConciseTargetSummary(
        row.prospect.description,
        row.prospect.fitReason,
        row.prospect.companyName
      ),
    ]);

    const slug = (botName.trim() || 'leadgen_targets')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    downloadCsvFile(`${slug || 'leadgen_targets'}_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
    onNotify('success', `Exported ${rowsToExport.length} target(s) to CSV.`);
  };

  const handleExportDraftsCsv = () => {
    const draftedEntries = savedLeadsForStep4
      .map((lead) => ({ lead, rec: generatedDraftsByLead[lead.id] }))
      .filter((item): item is { lead: Lead; rec: NonNullable<typeof item.rec> } => Boolean(item.rec));

    if (draftedEntries.length === 0) {
      onNotify('error', 'Generate at least one outreach draft before exporting.');
      return;
    }

    const headers = [
      'Target Name',
      'Website',
      'Contact Name',
      'Role',
      'Email',
      'LinkedIn',
      'Status',
      'Subject',
      'Cold Email',
      'LinkedIn Message',
      'Follow-up Email',
    ];

    const rows = draftedEntries.map(({ lead, rec }) => [
      lead.companyName,
      lead.website,
      lead.contactName,
      lead.jobTitle,
      lead.businessEmail,
      lead.linkedInUrl,
      rec.approved ? 'Approved' : 'Pending Review',
      rec.payload.subjectLines[0] || '',
      rec.payload.coldEmail,
      rec.payload.linkedInMessage,
      rec.payload.followUpEmail,
    ]);

    downloadCsvFile(`outreach_drafts_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
    onNotify('success', `Exported ${draftedEntries.length} outreach draft(s) to CSV.`);
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      onNotify('error', 'Clipboard copy failed.');
    }
  };

  const canOpenStep2 = targetRows.length > 0;
  const canOpenStep3 = enrichedSelectedRows.length > 0;
  const canOpenStep4 = savedLeadsForStep4.length > 0;

  const workflowSteps: Array<{
    num: WizardStep;
    label: string;
    enabled: boolean;
  }> = [
    { num: 1, label: 'Define Target', enabled: true },
    { num: 2, label: 'Review Targets', enabled: canOpenStep2 },
    { num: 3, label: 'Contact Details', enabled: canOpenStep3 },
    { num: 4, label: 'Outreach', enabled: canOpenStep4 },
  ];

  return (
    <div className="space-y-6">
      {/* STAGE 1: TARGET SETUP & ICP FINDER */}
      {step === 1 && (
        <div className="space-y-6">
          <div className="bg-[#111111] border border-[#232323] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#232323] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white tracking-tight font-display">
                  Who do you want to reach?
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Let us suggest your best audience from your business, or search directly if you already know.
                </p>
              </div>
              <button
                type="button"
                onClick={resetWizard}
                className="self-start sm:self-auto px-3 py-1.5 text-xs font-medium text-zinc-400 hover:text-white border border-[#232323] hover:bg-[#1a1a1a] rounded-lg whitespace-nowrap shrink-0"
              >
                Start Over
              </button>
            </div>

            <div className="p-6 sm:p-8 max-w-4xl mx-auto space-y-6">
              {/* Segmented Discovery Mode Switch */}
              <div className="space-y-2.5">
                <div
                  className="grid sm:grid-cols-2 gap-1 p-1 bg-[#1a1a1a] rounded-xl"
                  role="tablist"
                  aria-label="Target discovery mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={setupMode === 'icp-finder'}
                    onClick={() => setSetupMode('icp-finder')}
                    className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all whitespace-nowrap shrink-0 ${
                      setupMode === 'icp-finder'
                        ? 'bg-[#111111] text-white shadow-sm'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Compass
                      className={`w-4 h-4 shrink-0 ${
                        setupMode === 'icp-finder' ? 'text-[#9EFF00]' : 'text-zinc-500'
                      }`}
                    />
                    <span>Find best fit ICP for my business</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={setupMode === 'target'}
                    onClick={() => setSetupMode('target')}
                    className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all whitespace-nowrap shrink-0 ${
                      setupMode === 'target'
                        ? 'bg-[#111111] text-white shadow-sm'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Search
                      className={`w-4 h-4 shrink-0 ${
                        setupMode === 'target' ? 'text-[#9EFF00]' : 'text-zinc-500'
                      }`}
                    />
                    <span>Find my targets</span>
                  </button>
                </div>

                <p className="text-xs text-zinc-400 text-center">
                  {setupMode === 'icp-finder'
                    ? "Share your website or describe what you offer, and we'll suggest your best-fit ICP segments."
                    : 'Tell us who you want to reach and we will build a checked list ready for outreach.'}
                </p>
              </div>

              {setupMode === 'icp-finder' && (
                <div className="space-y-6">
                  <form onSubmit={handleFindBestFitIcps} className="space-y-4">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="business-website-input"
                          className="block text-sm font-medium text-white"
                        >
                          Your website
                        </label>
                        <span className="text-xs text-zinc-500">Fastest option</span>
                      </div>
                      <input
                        id="business-website-input"
                        type="text"
                        maxLength={300}
                        value={businessWebsite}
                        onChange={(e) => setBusinessWebsite(e.target.value)}
                        placeholder="https://yourcompany.com"
                        className="w-full px-4 py-2.5 text-sm bg-[#111111] border border-[#303030] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00]"
                      />
                    </div>

                    <div className="relative flex py-1 items-center">
                      <div className="flex-grow border-t border-[#232323]" />
                      <span className="flex-shrink mx-3 text-xs font-medium text-zinc-500">
                        or
                      </span>
                      <div className="flex-grow border-t border-[#232323]" />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="business-icp-description"
                          className="block text-sm font-medium text-white"
                        >
                          What does your business do?
                        </label>
                        <span className="text-xs text-zinc-500">No website needed</span>
                      </div>
                      <textarea
                        id="business-icp-description"
                        rows={3}
                        maxLength={3000}
                        value={businessDescription}
                        onChange={(e) => setBusinessDescription(e.target.value)}
                        placeholder="e.g. We help Shopify skincare and fashion brands increase repeat orders with email & SMS automation."
                        className="w-full px-4 py-2.5 text-sm bg-[#111111] border border-[#303030] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00] leading-relaxed resize-y"
                      />
                    </div>

                    <div className="pt-2 flex items-center justify-end gap-3">
                      <button
                        type="submit"
                        disabled={(!businessWebsite.trim() && !businessDescription.trim()) || findingIcps || runningStep1}
                        className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-xl disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        {findingIcps ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Analyzing...</span>
                          </>
                        ) : (
                          <>
                            <Compass className="w-4 h-4" />
                            <span>Find ICPs</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>

                  {icpError && !findingIcps && (
                    <div className="p-3.5 bg-red-500/10 border border-red-500/25 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-red-200">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <span className="break-words">{icpError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleFindBestFitIcps()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg shrink-0 whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry</span>
                      </button>
                    </div>
                  )}

                  {icpResult && icpResult.recommendedIcps.length > 0 && (
                    <div className="space-y-3.5 pt-2">
                      {(icpResult.siteCrawlStatus === 'failed' || icpResult.modelFallback) && (
                        <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-xl flex items-start gap-2.5 text-xs text-amber-200">
                          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            {icpResult.siteCrawlStatus === 'failed' && (
                              <p>
                                {icpResult.siteCrawlNote ||
                                  'Could not read your live website directly, so these recommendations were estimated from your inputs.'}
                              </p>
                            )}
                            {icpResult.modelFallback && (
                              <p className="text-amber-300">
                                Generated with the backup model due to temporary high demand.
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                      {icpResult.recommendedIcps.map((icp, idx) => {
                        const isLaunchingThis = runningStep1 && runningIcpIdx === idx;
                        const rankLabel =
                          idx === 0
                            ? 'Top Fit'
                            : idx === 1
                              ? 'Strong Fit'
                              : `Option ${idx + 1}`;

                        return (
                          <div
                            key={`${icp.icpName}-${idx}`}
                            className={`p-5 rounded-xl border bg-[#111111] space-y-3.5 ${
                              idx === 0 ? 'border-[#9EFF00]/40' : 'border-[#232323]'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                                  <span
                                    className={`font-semibold ${
                                      idx === 0 ? 'text-[#9EFF00]' : 'text-zinc-400'
                                    }`}
                                  >
                                    #{idx + 1} {rankLabel}
                                  </span>
                                  <span className="text-zinc-600">·</span>
                                  <span className="font-semibold text-emerald-400">
                                    {icp.fitScore}% Fit
                                  </span>
                                  <span className="text-zinc-600">·</span>
                                  <span className="font-sans text-zinc-400">
                                    {icp.industry} · {icp.companySize}
                                  </span>
                                </div>
                                <h4 className="mt-1 text-base font-semibold text-white font-display">
                                  {icp.icpName}
                                </h4>
                                {icp.summary && (
                                  <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                                    {icp.summary}
                                  </p>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={runningStep1}
                                  onClick={() => handleLoadIcpIntoEditor(icp)}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-200 bg-[#111111] border border-[#303030] hover:bg-[#1a1a1a] rounded-lg disabled:opacity-50 whitespace-nowrap"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Customize</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={runningStep1}
                                  onClick={() => void handleRunIcpDiscovery(icp, idx)}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-50 whitespace-nowrap"
                                >
                                  {isLaunchingThis ? (
                                    <>
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      <span>Finding leads...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Play className="w-3.5 h-3.5" />
                                      <span>Find these leads</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>

                            {/* Compact 2-column hairline key-value spec grid */}
                            <div className="pt-3 border-t border-[#1f1f1f] grid sm:grid-cols-2 gap-4 text-xs">
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[11px] text-zinc-400">
                                  Who to contact
                                </div>
                                <div className="font-semibold text-[#d8ff8a]">
                                  {icp.bestRoleToPitch || icp.decisionMakerTitles}
                                  {icp.secondaryRoles && icp.secondaryRoles.length > 0 && (
                                    <span className="font-normal text-zinc-400">
                                      {' '}
                                      · Backup: {icp.secondaryRoles.join(', ')}
                                    </span>
                                  )}
                                </div>
                                {icp.bestRoleReason && (
                                  <p className="text-zinc-400">{icp.bestRoleReason}</p>
                                )}
                              </div>

                              <div className="space-y-0.5">
                                <div className="font-semibold text-[11px] text-zinc-400">
                                  Where to look &amp; buying signs
                                </div>
                                <div className="text-zinc-100 font-medium">
                                  {icp.recommendedLocations} · {icp.recommendedChannels.join(', ')}
                                </div>
                                {icp.buyingSignals.length > 0 && (
                                  <div className="text-zinc-400">
                                    {icp.buyingSignals.slice(0, 3).join(' · ')}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Suggested outreach angle */}
                            {icp.outreachAngle && (
                              <div className="pt-3 border-t border-[#1f1f1f] bg-[#9EFF00]/8 -mx-5 -mb-5 p-4 rounded-b-xl flex items-start gap-2.5">
                                <div className="p-1 rounded bg-[#9EFF00]/15 text-[#9EFF00] shrink-0 mt-0.5">
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
                                  </svg>
                                </div>
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-[#d8ff8a]">
                                    How to reach out
                                  </div>
                                  <p className="text-xs text-[#e5ffad] font-medium mt-0.5 leading-relaxed">
                                    {icp.outreachAngle}
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {setupMode === 'target' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (
                      !idealCustomerCriteria.trim() ||
                      !locations.trim() ||
                      runningStep1
                    ) {
                      return;
                    }
                    if (!industry.trim()) {
                      setIndustry(deriveTargetLabel(idealCustomerCriteria));
                    }
                    void executeTargetDiscovery();
                  }}
                  className="space-y-6"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="agent-target-description"
                        className="block text-sm font-medium text-white"
                      >
                        Describe your targets *
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-zinc-500 mr-0.5">Examples:</span>
                        {PROMPT_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.label}
                            type="button"
                            onClick={() => {
                              setIdealCustomerCriteria(tpl.prompt);
                              setIndustry(deriveTargetLabel(tpl.prompt));
                              setDiscoveryError('');
                              if (!locations.trim()) {
                                setLocations(tpl.defaultCountries);
                              }
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium text-zinc-200 bg-[#1a1a1a] hover:bg-[#9EFF00]/12 hover:text-[#b4ff38] rounded-md transition-colors whitespace-nowrap"
                          >
                            {tpl.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      id="agent-target-description"
                      rows={4}
                      required
                      maxLength={LIMITS.BOT_KEYWORDS}
                      value={idealCustomerCriteria}
                      onChange={(e) => {
                        const val = e.target.value;
                        setIdealCustomerCriteria(val);
                        setIndustry(deriveTargetLabel(val));
                      }}
                      placeholder="e.g. Active Shopify skincare or fashion brands open to wholesale or partnerships — include website, founder email, and LinkedIn."
                      className="w-full px-4 py-3 text-sm bg-[#111111] border border-[#303030] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00] leading-relaxed resize-y"
                    />
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4 items-start">
                    <div>
                      <label
                        htmlFor="agent-location-target"
                        className="block text-sm font-medium text-white mb-1.5"
                      >
                        Where are they located? *
                      </label>
                      <CountrySelector
                        id="agent-location-target"
                        value={locations}
                        onChange={setLocations}
                        placeholder="Pick countries or choose Global..."
                        maxLength={300}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="agent-custom-lead-count"
                        className="block text-sm font-medium text-white mb-1.5"
                      >
                        How many targets?
                      </label>
                      <input
                        id="agent-custom-lead-count"
                        type="number"
                        min={1}
                        step={1}
                        value={customCountInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setCustomCountInput(raw);
                          const parsed = Number(raw);
                          if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 1) {
                            setProspectCount(Math.round(parsed));
                          }
                        }}
                        onBlur={() => {
                          const parsed = Number(customCountInput);
                          const normalized =
                            customCountInput.trim() === '' ||
                            !Number.isFinite(parsed) ||
                            parsed < 1
                              ? 1
                              : Math.round(parsed);
                          setProspectCount(normalized);
                          setCustomCountInput(String(normalized));
                        }}
                        placeholder="e.g. 10, 25, 50"
                        className="w-full px-4 py-2.5 text-sm font-mono tabular-nums bg-[#111111] border border-[#303030] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00]"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-[#1f1f1f] space-y-3">
                    <div className="text-xs font-semibold text-zinc-400">
                      Refine your search (optional)
                    </div>
                    <div className="grid sm:grid-cols-3 gap-4 items-start">
                      <div>
                        <label
                          htmlFor="agent-best-role-input"
                          className="block text-xs font-medium text-zinc-200 mb-1.5"
                        >
                          Who to contact
                        </label>
                        <input
                          id="agent-best-role-input"
                          type="text"
                          maxLength={LIMITS.DECISION_MAKERS}
                          value={decisionMakerTitles}
                          onChange={(e) => setDecisionMakerTitles(e.target.value)}
                          placeholder="e.g. Founder, Head of Growth"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#111111] border border-[#303030] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="agent-exclude-input"
                          className="block text-xs font-medium text-zinc-200 mb-1.5"
                        >
                          Leave out
                        </label>
                        <input
                          id="agent-exclude-input"
                          type="text"
                          maxLength={300}
                          value={excludeCriteria}
                          onChange={(e) => setExcludeCriteria(e.target.value)}
                          placeholder="e.g. agencies, marketplaces"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#111111] border border-[#303030] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="agent-name-input"
                          className="block text-xs font-medium text-zinc-200 mb-1.5"
                        >
                          Search name
                        </label>
                        <input
                          ref={targetNameInputRef}
                          id="agent-name-input"
                          type="text"
                          maxLength={LIMITS.BOT_NAME}
                          value={botName}
                          onChange={(e) => setBotName(e.target.value)}
                          placeholder="e.g. US Skincare Brands"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#111111] border border-[#303030] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00]"
                        />
                      </div>
                    </div>
                  </div>

                  {runningStep1 && (
                    <div className="p-3.5 bg-[#9EFF00]/10 border border-[#9EFF00]/25 rounded-xl flex items-center gap-3 text-sm text-[#d8ff8a]">
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>
                        {discoveryProgress && discoveryProgress.target > 15
                          ? `Finding matching targets in ${locations}: ${discoveryProgress.found} of ${discoveryProgress.target} ready...`
                          : `Finding targets and checking live websites in ${locations}...`}
                      </span>
                    </div>
                  )}

                  {discoveryError && !runningStep1 && (
                    <div className="p-3.5 bg-red-500/10 border border-red-500/25 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-red-200">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <span className="break-words">{discoveryError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void executeTargetDiscovery()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg shrink-0 whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Try again</span>
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#232323]">
                    <div className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Every result is checked for an active website and match quality</span>
                    </div>
                    <button
                      type="submit"
                      disabled={
                        !idealCustomerCriteria.trim() ||
                        !locations.trim() ||
                        runningStep1
                      }
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      {runningStep1 ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Finding targets...</span>
                        </>
                      ) : (
                        <>
                          <Search className="w-4 h-4" />
                          <span>Find my targets</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STAGE 2: RESULTS */}
      {step === 2 && (
        <div className="bg-[#111111] border border-[#232323] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#232323] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white font-display">
                Verified Targets
              </h3>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-400 font-mono tabular-nums">
                <span>
                  {targetRows.length} {targetIntent.entityPlural}
                </span>
                <span>·</span>
                <span>{selectedTargetsCount} selected</span>
                {verificationSummary && verificationSummary.candidatesChecked > 0 && (
                  <>
                    <span>·</span>
                    {verificationSummary.auditStatus === 'completed' ? (
                      <span className="text-emerald-400 font-medium">
                        {verificationSummary.accurateMatchCount} audited
                      </span>
                    ) : (
                      <span className="text-amber-300 font-medium">
                        {verificationSummary.liveVerifiedCount} live checked (audit incomplete)
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex items-center p-0.5 bg-[#1a1a1a] rounded-lg">
                <button
                  type="button"
                  onClick={() =>
                    setTargetRows((prev) => prev.map((r) => ({ ...r, selectedForLookup: true })))
                  }
                  className="px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-[#1f1f1f] rounded-md transition-colors"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setTargetRows((prev) =>
                      prev.map((r) => ({ ...r, selectedForLookup: r.prospect.fitScore >= 75 }))
                    )
                  }
                  className="px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-[#1f1f1f] rounded-md transition-colors"
                >
                  Fit ≥75
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setTargetRows((prev) => prev.map((r) => ({ ...r, selectedForLookup: false })))
                  }
                  className="px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-[#1f1f1f] rounded-md transition-colors"
                >
                  None
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowAddCustomTarget((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#9EFF00] bg-[#9EFF00]/10 hover:bg-[#9EFF00]/20 border border-[#9EFF00]/25 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Custom</span>
              </button>
              <button
                type="button"
                disabled={targetRows.length === 0}
                onClick={handleExportTargetsCsv}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-200 bg-[#111111] hover:bg-[#1a1a1a] border border-[#303030] rounded-lg disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-2.5 py-1.5 text-xs font-medium text-zinc-200 bg-[#111111] hover:bg-[#1a1a1a] border border-[#303030] rounded-lg"
              >
                Edit Search
              </button>
            </div>
          </div>

          {verificationSummary &&
            (verificationSummary.searchGroundingDegraded ||
              verificationSummary.usedUngroundedFallback ||
              verificationSummary.auditStatus === 'skipped_timeout' ||
              verificationSummary.auditStatus === 'failed' ||
              verificationSummary.modelFallback) && (
              <div className="px-6 py-2.5 bg-amber-500/10 border-b border-amber-500/25 flex items-start gap-2 text-xs text-amber-200">
                <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  {[
                    verificationSummary.searchGroundingDegraded
                      ? 'Live web search was temporarily unavailable.'
                      : '',
                    verificationSummary.usedUngroundedFallback
                      ? 'Some candidates came from AI recall and were then checked against live websites.'
                      : '',
                    verificationSummary.auditStatus === 'skipped_timeout' ||
                    verificationSummary.auditStatus === 'failed'
                      ? 'The secondary fit audit did not finish — review match scores carefully.'
                      : '',
                    verificationSummary.modelFallback
                      ? 'Used the backup model for part of this run.'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </span>
              </div>
            )}

          {showAddCustomTarget && (
            <div className="px-6 py-4 bg-[#151515] border-b border-[#232323] grid sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  {targetIntent.entitySingular} *
                </label>
                <input
                  type="text"
                  value={customCompanyName}
                  onChange={(e) => setCustomCompanyName(e.target.value)}
                  placeholder="Name"
                  className="w-full px-3 py-1.5 text-sm bg-[#111111] border border-[#303030] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">URL</label>
                <input
                  type="text"
                  value={customCompanyWebsite}
                  onChange={(e) => setCustomCompanyWebsite(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-1.5 text-sm bg-[#111111] border border-[#303030] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-200 mb-1">
                  {targetIntent.roleLabel}
                </label>
                <input
                  type="text"
                  value={customCompanyRole}
                  onChange={(e) => setCustomCompanyRole(e.target.value)}
                  placeholder="Founder"
                  className="w-full px-3 py-1.5 text-sm bg-[#111111] border border-[#303030] rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={handleAddCustomTarget}
                className="px-3.5 py-1.5 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg"
              >
                Add
              </button>
            </div>
          )}

          {targetRows.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-zinc-400">No targets found.</p>
              <button
                type="button"
                onClick={() => void executeTargetDiscovery()}
                disabled={runningStep1}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#1e1e1e]">
              {targetRows.map((row) => {
                const safeWeb = sanitizeExternalUrl(row.prospect.website);
                const safeLi = sanitizeExternalUrl(row.linkedInUrl);
                const safeIg = sanitizeExternalUrl(row.instagramUrl);
                const safeTt = sanitizeExternalUrl(row.tiktokUrl);
                const safeContact = sanitizeExternalUrl(row.contactPageUrl);
                const primaryNameLink = safeWeb || safeLi || safeIg || safeTt;
                const displayName = cleanDisplayTargetName(
                  row.prospect.companyName,
                  row.prospect.location
                );
                const oneLineSummary = formatConciseTargetSummary(
                  row.prospect.description,
                  row.prospect.fitReason,
                  displayName
                );
                const safeShopifyUrl =
                  row.prospect.platform === 'Shopify'
                    ? sanitizeExternalUrl(row.prospect.shopifyStoreUrl || row.prospect.website)
                    : '';

                return (
                  <div
                    key={row.rowKey}
                    className={`px-6 py-4 transition-colors ${
                      row.selectedForLookup ? 'bg-[#9EFF00]/6' : 'hover:bg-[#1a1a1a]'
                    }`}
                  >
                    <div className="flex items-start gap-3.5">
                      <input
                        id={`select_${row.rowKey}`}
                        type="checkbox"
                        checked={row.selectedForLookup}
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey
                                ? { ...r, selectedForLookup: e.target.checked }
                                : r
                            )
                          )
                        }
                        className="mt-1 h-4 w-4 rounded border-[#303030] text-[#9EFF00] focus:ring-[#9EFF00] cursor-pointer"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            {primaryNameLink ? (
                              <a
                                href={primaryNameLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-sm font-semibold text-[#9EFF00] hover:text-[#d8ff8a] hover:underline truncate"
                              >
                                <span className="truncate">{displayName}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <label
                                htmlFor={`select_${row.rowKey}`}
                                className="text-sm font-semibold text-white cursor-pointer truncate"
                              >
                                {displayName}
                              </label>
                            )}
                            {safeWeb && (
                              <span className="text-xs text-zinc-500 font-mono truncate">
                                {formatWebsiteDomain(safeWeb)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0 text-xs font-mono tabular-nums">
                            {row.savedLeadId && (
                              <span className="text-[#9EFF00] font-sans font-medium">Saved</span>
                            )}
                            <span
                              className={`font-semibold ${
                                row.prospect.fitScore >= 75 ? 'text-emerald-400' : 'text-zinc-400'
                              }`}
                            >
                              {row.prospect.fitScore}%
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400">
                          <span className="font-medium text-zinc-100">
                            {row.contactName ? `${row.contactName} (${row.jobTitle})` : row.jobTitle}
                          </span>
                          <span className="text-zinc-600">·</span>
                          <span>{row.prospect.location}</span>
                          {safeShopifyUrl && (
                            <>
                              <span className="text-zinc-600">·</span>
                              <a
                                href={safeShopifyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[#9EFF00] hover:underline font-medium"
                              >
                                <span>Shopify Store</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </>
                          )}
                          {row.prospect.websiteVerified === false && (
                            <>
                              <span className="text-zinc-600">·</span>
                              <span className="text-[11px] font-medium text-amber-300">
                                Unverified URL
                              </span>
                            </>
                          )}
                          {row.businessEmail && (
                            <>
                              <span className="text-zinc-600">·</span>
                              <span className="inline-flex items-center gap-1">
                                <a
                                  href={`mailto:${row.businessEmail}`}
                                  className="font-mono text-[#9EFF00] hover:underline"
                                >
                                  {row.businessEmail}
                                </a>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopy(row.businessEmail, `em_${row.rowKey}`)
                                  }
                                  className="text-zinc-500 hover:text-zinc-100"
                                  aria-label="Copy email"
                                >
                                  <Copy className="w-3 h-3" />
                                </button>
                                {(row.prospect.emailMxStatus === 'valid' ||
                                  row.prospect.emailMxStatus === 'unknown' ||
                                  row.prospect.emailReliability === 'personal' ||
                                  row.prospect.emailReliability === 'business_desk') && (
                                  <span className="text-[10px] text-zinc-500 font-sans">
                                    {[
                                      row.prospect.emailReliability === 'personal'
                                        ? 'Personal'
                                        : row.prospect.emailReliability === 'business_desk'
                                          ? 'Role inbox'
                                          : '',
                                      row.prospect.emailMxStatus === 'valid'
                                        ? 'MX ok'
                                        : row.prospect.emailMxStatus === 'unknown'
                                          ? 'MX unchecked'
                                          : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                )}
                              </span>
                            </>
                          )}
                          {safeLi && (
                            <>
                              <span className="text-zinc-600">·</span>
                              <a
                                href={safeLi}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[#9EFF00] hover:underline"
                              >
                                <span>{formatSocialLabel(safeLi, 'LinkedIn')}</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </>
                          )}
                          {safeIg && (
                            <>
                              <span className="text-zinc-600">·</span>
                              <a
                                href={safeIg}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[#9EFF00] hover:underline"
                              >
                                <span>{formatSocialLabel(safeIg, 'Instagram')}</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </>
                          )}
                          {safeTt && (
                            <>
                              <span className="text-zinc-600">·</span>
                              <a
                                href={safeTt}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[#9EFF00] hover:underline"
                              >
                                <span>{formatSocialLabel(safeTt, 'TikTok')}</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </>
                          )}
                          {safeContact && (
                            <>
                              <span className="text-zinc-600">·</span>
                              <a
                                href={safeContact}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-zinc-400 hover:underline"
                              >
                                <span>Contact</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </>
                          )}
                        </div>

                        {oneLineSummary && (
                          <p className="text-xs text-zinc-400 line-clamp-1">{oneLineSummary}</p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="px-6 py-4 bg-[#151515] border-t border-[#232323] flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-200 bg-[#111111] border border-[#303030] hover:bg-[#1a1a1a] rounded-lg whitespace-nowrap"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedTargetsCount === 0 || savingLeads}
                onClick={handleFindSelectedContacts}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-200 bg-[#111111] border border-[#303030] hover:bg-[#222222] rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Scan Contacts ({selectedTargetsCount})</span>
              </button>
              <button
                type="button"
                disabled={selectedTargetsCount === 0 || savingLeads}
                onClick={handleAddStage2TargetsToLeads}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-200 bg-[#111111] border border-[#303030] hover:bg-[#222222] rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Save Leads</span>
              </button>
              <button
                type="button"
                disabled={selectedTargetsCount === 0 || savingLeads}
                onClick={() => void handleDraftOutreachFromStep(2)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Draft Outreach</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 3: DEEP CONTACT ENRICHMENT */}
      {step === 3 && (
        <div className="bg-[#111111] border border-[#232323] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#232323] flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-white font-display">
                Contact Details ({enrichedSelectedRows.length})
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Review or edit decision-maker details before saving to Leads or drafting outreach.
              </p>
            </div>
            {findingContacts && (
              <div className="inline-flex items-center gap-2 text-xs font-medium text-[#9EFF00] bg-[#9EFF00]/10 border border-[#9EFF00]/25 px-3 py-1.5 rounded-lg font-mono tabular-nums shrink-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  Scanning {scanProgress.done}/{scanProgress.total}
                </span>
              </div>
            )}
          </div>

          <div className="divide-y divide-[#232323]">
            {enrichedSelectedRows.map((row) => {
              const safeWeb = sanitizeExternalUrl(row.prospect.website);
              const safeLi = sanitizeExternalUrl(row.linkedInUrl);
              const safeIg = sanitizeExternalUrl(row.instagramUrl);
              const safeTt = sanitizeExternalUrl(row.tiktokUrl);
              const primaryNameLink = safeWeb || safeLi || safeIg || safeTt;
              const safePeopleLink = sanitizeExternalUrl(
                row.lookupResult?.linkedInPeopleUrl ||
                  `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(
                    `${row.prospect.companyName} ${row.jobTitle}`
                  )}`
              );
              const safeWebSearch = sanitizeExternalUrl(
                row.lookupResult?.webSearchUrl ||
                  `https://www.google.com/search?q=${encodeURIComponent(
                    `"${row.prospect.companyName}" email ${row.jobTitle} -support -help`
                  )}`
              );

              return (
                <div key={row.rowKey} className="p-5 sm:px-6 space-y-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={row.includeInSave}
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey
                                ? { ...r, includeInSave: e.target.checked }
                                : r
                            )
                          )
                        }
                        className="h-4 w-4 rounded border-[#303030] text-[#9EFF00]"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          {primaryNameLink ? (
                            <a
                              href={primaryNameLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sm font-semibold text-[#9EFF00] hover:underline"
                            >
                              <span>{row.prospect.companyName}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-sm font-semibold text-white">
                              {row.prospect.companyName}
                            </span>
                          )}
                          <span className="text-xs text-zinc-500">{row.prospect.location}</span>
                        </div>
                      </div>
                    </div>

                    {row.lookupStatus === 'scanning' ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-[#9EFF00] font-medium shrink-0">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Scanning...</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleRescanSingleTarget(row.rowKey)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-400 hover:text-[#b4ff38] border border-[#232323] rounded-lg hover:bg-[#1a1a1a] shrink-0"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Re-scan</span>
                      </button>
                    )}
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 pl-7">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        {targetIntent.contactPersonLabel}
                      </label>
                      <input
                        type="text"
                        maxLength={LIMITS.CONTACT_NAME}
                        value={row.contactName}
                        placeholder="Decision maker name"
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, contactName: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-[#303030] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        {targetIntent.roleLabel}
                      </label>
                      <input
                        type="text"
                        maxLength={LIMITS.JOB_TITLE}
                        value={row.jobTitle}
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, jobTitle: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-[#303030] rounded-lg"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-[11px] font-medium text-zinc-400">
                          Email
                        </label>
                        {row.businessEmail && (
                          <span className="text-[10px] font-medium text-zinc-500 truncate">
                            {[
                              row.lookupResult?.emailSource &&
                              row.lookupResult.emailSource !== 'none'
                                ? row.lookupResult.emailSource === 'website'
                                  ? 'Website'
                                  : row.lookupResult.emailSource
                                : row.prospect.emailSource === 'live_site'
                                  ? 'Website'
                                  : '',
                              (row.lookupResult?.emailReliability ??
                                row.prospect.emailReliability) === 'personal'
                                ? 'Personal'
                                : (row.lookupResult?.emailReliability ??
                                      row.prospect.emailReliability) === 'business_desk'
                                  ? 'Role inbox'
                                  : '',
                              (row.lookupResult?.emailMxStatus ?? row.prospect.emailMxStatus) ===
                              'valid'
                                ? 'MX ok'
                                : (row.lookupResult?.emailMxStatus ??
                                      row.prospect.emailMxStatus) === 'unknown'
                                  ? 'MX unchecked'
                                  : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                      </div>
                      <input
                        type="email"
                        maxLength={LIMITS.EMAIL}
                        value={row.businessEmail}
                        placeholder="Not listed"
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey
                                ? { ...r, businessEmail: e.target.value }
                                : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#303030] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        LinkedIn
                      </label>
                      <input
                        type="text"
                        maxLength={LIMITS.WEBSITE}
                        value={row.linkedInUrl}
                        placeholder="https://www.linkedin.com/..."
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, linkedInUrl: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-[#303030] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        Instagram
                      </label>
                      <input
                        type="text"
                        maxLength={LIMITS.WEBSITE}
                        value={row.instagramUrl}
                        placeholder="https://www.instagram.com/..."
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, instagramUrl: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-[#303030] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        TikTok
                      </label>
                      <input
                        type="text"
                        maxLength={LIMITS.WEBSITE}
                        value={row.tiktokUrl}
                        placeholder="https://www.tiktok.com/@..."
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, tiktokUrl: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-[#303030] rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="pl-7 flex flex-wrap items-center gap-3 text-xs">
                    {safeLi && (
                      <a
                        href={safeLi}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[#9EFF00] hover:underline"
                      >
                        <span>LinkedIn</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {safePeopleLink && (
                      <a
                        href={safePeopleLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-zinc-400 hover:text-[#b4ff38] hover:underline"
                      >
                        <span>Find People on LinkedIn</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {safeWebSearch && !row.businessEmail && (
                      <a
                        href={safeWebSearch}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-zinc-400 hover:text-[#b4ff38] hover:underline"
                      >
                        <span>Find Email</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="px-6 py-4 bg-[#151515] border-t border-[#232323] flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-200 bg-[#111111] border border-[#303030] hover:bg-[#1a1a1a] rounded-lg"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back to Results</span>
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={findingContacts || savingLeads || rowsToSaveCount === 0}
                onClick={handleSaveLeadsAndContinue}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-200 bg-[#111111] border border-[#303030] hover:bg-[#222222] rounded-lg disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Add to Lead List ({rowsToSaveCount})</span>
              </button>
              <button
                type="button"
                disabled={findingContacts || savingLeads || rowsToSaveCount === 0}
                onClick={() => void handleDraftOutreachFromStep(3)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-50"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Draft Outreach</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 4: DRAFT OUTREACH */}
      {step === 4 && (
        <div className="space-y-6">
          {!step4ChoiceMade ? (
            <div className="bg-[#111111] border border-[#232323] rounded-xl p-6 sm:p-8 max-w-2xl mx-auto space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{savedLeadsForStep4.length} Leads Saved</span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1">
                    Choose whether to draft outreach messages right here or organize lists in Leads.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetWizard}
                  className="text-xs font-medium text-zinc-400 hover:text-white underline shrink-0"
                >
                  New Search
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setStep4ChoiceMade(true)}
                  className="group text-left p-4 rounded-xl border border-[#232323] hover:border-[#9EFF00]/70 hover:bg-[#9EFF00]/10 transition-colors flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">Draft Outreach Here</div>
                    <div className="text-xs text-zinc-400 mt-0.5">Generate emails &amp; LinkedIn notes</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-zinc-500 group-hover:text-[#9EFF00] shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('leads')}
                  className="group text-left p-4 rounded-xl border border-[#232323] hover:border-[#9EFF00]/70 hover:bg-[#9EFF00]/10 transition-colors flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">Open Leads</div>
                    <div className="text-xs text-zinc-400 mt-0.5">Select &amp; organize outreach lists</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-zinc-500 group-hover:text-[#9EFF00] shrink-0" />
                </button>
              </div>

              <div className="pt-2 border-t border-[#1f1f1f]">
                <button
                  type="button"
                  onClick={() => setStep(lastSavedFromStep)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-white"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <div className="xl:col-span-4 bg-[#111111] border border-[#232323] rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#232323] bg-[#151515] flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">
                    Saved Leads ({savedLeadsForStep4.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('leads')}
                    className="text-xs font-medium text-[#9EFF00] hover:underline whitespace-nowrap"
                  >
                    Open Leads
                  </button>
                </div>
                <ul className="divide-y divide-[#1e1e1e]">
                  {savedLeadsForStep4.map((lead) => {
                    const isSelected = activeStep4Lead?.id === lead.id;
                    const draftInfo = generatedDraftsByLead[lead.id];
                    const safeLeadWeb = sanitizeExternalUrl(lead.website);
                    return (
                      <li
                        key={lead.id}
                        onClick={() => setActiveLeadIdStep4(lead.id)}
                        className={`p-4 cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#9EFF00]/10' : 'hover:bg-[#1a1a1a]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {safeLeadWeb ? (
                              <a
                                href={safeLeadWeb}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 text-sm font-semibold text-[#9EFF00] hover:underline truncate"
                              >
                                <span className="truncate">{lead.companyName}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <div className="text-sm font-semibold text-white truncate">
                                {lead.companyName}
                              </div>
                            )}
                            <div className="text-xs text-zinc-400 truncate">
                              {lead.contactName} · {lead.jobTitle}
                            </div>
                          </div>
                          {draftInfo && (
                            <span
                              className={`text-[11px] font-medium shrink-0 ${
                                draftInfo.approved ? 'text-emerald-400' : 'text-[#9EFF00]'
                              }`}
                            >
                              {draftInfo.approved ? 'Approved' : 'Drafted'}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-[11px] text-zinc-400 truncate">
                          {lead.businessEmail || 'No email'}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="xl:col-span-8 bg-[#111111] border border-[#232323] rounded-xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#232323]">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setStep(lastSavedFromStep)}
                      className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-[#222222]"
                      aria-label="Back to results"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <h3 className="text-base font-semibold text-white font-display">
                      Draft Outreach
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={resetWizard}
                    className="text-xs font-medium text-[#9EFF00] hover:underline whitespace-nowrap"
                  >
                    New Search
                  </button>
                </div>

                {!activeStep4Lead ? (
                  <div className="py-10 text-center text-sm text-zinc-400">
                    Select a lead on the left.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="p-3.5 bg-[#151515] border border-[#232323] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="text-xs space-y-0.5">
                        <div className="text-sm font-semibold text-white">
                          {activeStep4Lead.contactName} · {activeStep4Lead.companyName}
                        </div>
                        <div className="text-zinc-400 flex flex-wrap items-center gap-2">
                          <span>{activeStep4Lead.businessEmail || 'No email'}</span>
                          {activeStep4Lead.linkedInUrl && <span>· LinkedIn available</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenLeadInOutreach(activeStep4Lead)}
                        className="text-xs font-medium text-[#9EFF00] hover:underline whitespace-nowrap shrink-0"
                      >
                        Open in Outreach
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-zinc-100">
                        Master Offer Template (AI customizes for each target)
                      </label>
                      <textarea
                        rows={3}
                        value={masterTemplate}
                        onChange={(e) => setMasterTemplate(e.target.value)}
                        placeholder="Enter master template structure..."
                        className="w-full px-3.5 py-2 text-xs font-mono bg-[#111111] border border-[#303030] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#9EFF00] focus:border-[#9EFF00] leading-relaxed"
                      />
                    </div>

                    <div className="grid sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-zinc-200 mb-1">
                          Offering
                        </label>
                        <input
                          type="text"
                          value={senderOffering}
                          onChange={(e) => setSenderOffering(e.target.value)}
                          className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-200 mb-1">
                          Tone
                        </label>
                        <select
                          value={outreachTone}
                          onChange={(e) => setOutreachTone(e.target.value as OutreachTone)}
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
                          Length
                        </label>
                        <select
                          value={outreachLength}
                          onChange={(e) => setOutreachLength(e.target.value as OutreachLength)}
                          className="w-full px-3 py-2 text-sm border border-[#303030] rounded-lg bg-[#111111]"
                        >
                          <option value="Short">Short</option>
                          <option value="Medium">Medium</option>
                          <option value="Detailed">Detailed</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={generatingOutreach}
                        onClick={() => handleGenerateOutreachForLead(activeStep4Lead)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-60"
                      >
                        {generatingOutreach && !bulkDraftProgress ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <MailCheck className="w-4 h-4" />
                        )}
                        <span>
                          {generatingOutreach && !bulkDraftProgress
                            ? 'Generating...'
                            : 'Draft Selected'}
                        </span>
                      </button>

                      {savedLeadsForStep4.some((l) => !generatedDraftsByLead[l.id]) && (
                        <button
                          type="button"
                          disabled={generatingOutreach}
                          onClick={() => void handleDraftOutreachForAllLeads()}
                          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#9EFF00] bg-[#9EFF00]/10 hover:bg-[#9EFF00]/20 border border-[#9EFF00]/25 rounded-lg disabled:opacity-60"
                        >
                          {bulkDraftProgress ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>
                                Drafting {bulkDraftProgress.done}/{bulkDraftProgress.total}...
                              </span>
                            </>
                          ) : (
                            <>
                              <Mail className="w-4 h-4" />
                              <span>
                                Draft All (
                                {
                                  savedLeadsForStep4.filter((l) => !generatedDraftsByLead[l.id])
                                    .length
                                }
                                )
                              </span>
                            </>
                          )}
                        </button>
                      )}

                      {savedLeadsForStep4.some(
                        (l) => generatedDraftsByLead[l.id] && !generatedDraftsByLead[l.id].approved
                      ) && (
                        <button
                          type="button"
                          disabled={approvingAllDrafts || generatingOutreach}
                          onClick={() => void handleApproveAllDraftsStep4()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg disabled:opacity-60"
                        >
                          {approvingAllDrafts ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Check className="w-4 h-4" />
                          )}
                          <span>Approve All</span>
                        </button>
                      )}

                      {Object.keys(generatedDraftsByLead).length > 0 && (
                        <button
                          type="button"
                          onClick={handleExportDraftsCsv}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-zinc-200 bg-[#111111] border border-[#303030] hover:bg-[#1a1a1a] rounded-lg"
                        >
                          <Download className="w-4 h-4" />
                          <span>Export Drafts CSV</span>
                        </button>
                      )}
                    </div>

                    {generatedDraftsByLead[activeStep4Lead.id] && (
                      <div className="pt-4 border-t border-[#232323] space-y-4">
                        {(() => {
                          const draft = generatedDraftsByLead[activeStep4Lead.id];
                          const subject = draft.payload.subjectLines[0] || 'Quick question';
                          const mailtoHref = activeStep4Lead.businessEmail
                            ? `mailto:${encodeURIComponent(
                                activeStep4Lead.businessEmail
                              )}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
                                draft.payload.coldEmail
                              )}`
                            : '';

                          return (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <span
                                  className={`text-xs font-semibold ${
                                    draft.approved ? 'text-emerald-400' : 'text-amber-300'
                                  }`}
                                >
                                  {draft.approved ? 'Approved' : 'Pending Approval'}
                                </span>
                                {!draft.approved ? (
                                  <button
                                    type="button"
                                    onClick={() => handleApproveDraftStep4(activeStep4Lead)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Approve</span>
                                  </button>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-2">
                                    {mailtoHref && (
                                      <a
                                        href={mailtoHref}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-black bg-[#9EFF00] hover:bg-[#b4ff38] rounded-lg"
                                      >
                                        <Mail className="w-3.5 h-3.5" />
                                        <span>Send Email</span>
                                      </a>
                                    )}
                                    {activeStep4Lead.linkedInUrl && (
                                      <a
                                        href={sanitizeExternalUrl(activeStep4Lead.linkedInUrl)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-200 border border-[#303030] hover:bg-[#1a1a1a] rounded-lg"
                                      >
                                        <span>Open LinkedIn</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="space-y-3">
                                <div className="p-4 bg-[#151515] border border-[#232323] rounded-lg">
                                  <div className="flex items-center justify-between gap-2 mb-1.5">
                                    <span className="text-xs font-semibold text-zinc-200">
                                      Email ({subject})
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleCopy(
                                          `Subject: ${subject}\n\n${draft.payload.coldEmail}`,
                                          'email'
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-[#b4ff38]"
                                    >
                                      <Copy className="w-3 h-3" />
                                      <span>{copiedKey === 'email' ? 'Copied' : 'Copy'}</span>
                                    </button>
                                  </div>
                                  <pre className="text-xs text-zinc-100 whitespace-pre-wrap font-sans leading-relaxed">
                                    {draft.payload.coldEmail}
                                  </pre>
                                </div>

                                <div className="p-4 bg-[#151515] border border-[#232323] rounded-lg">
                                  <div className="flex items-center justify-between gap-2 mb-1.5">
                                    <span className="text-xs font-semibold text-zinc-200">
                                      LinkedIn Message
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleCopy(draft.payload.linkedInMessage, 'li')
                                      }
                                      className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-[#b4ff38]"
                                    >
                                      <Copy className="w-3 h-3" />
                                      <span>{copiedKey === 'li' ? 'Copied' : 'Copy'}</span>
                                    </button>
                                  </div>
                                  <p className="text-xs text-zinc-100 leading-relaxed">
                                    {draft.payload.linkedInMessage}
                                  </p>
                                </div>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
