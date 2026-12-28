import { auth } from './firebase';
import type {
  DiscoveredProspect,
  EmailMxStatus,
  FieldSource,
  GroundingSource,
  MessagingAngle,
} from '../types/models';

export interface GeneratedStrategyPayload {
  title: string;
  businessAnalysis: string;
  idealCustomerProfile: string;
  targetIndustries: string[];
  companySizeRecommendations: string;
  geographicTargeting: string[];
  decisionMakerJobTitles: string[];
  customerPainPoints: string[];
  leadQualificationCriteria: string[];
  recommendedLeadChannels: string[];
  campaignMessagingAngles: MessagingAngle[];
}

export interface GeneratedOutreachPayload {
  subjectLines: string[];
  coldEmail: string;
  linkedInMessage: string;
  followUpEmail: string;
}

export interface LeadQualificationResult {
  score: number;
  recommendedStatus: 'New' | 'Qualified' | 'Disqualified';
  rationale: string;
}

export interface ProspectDiscoveryResponse {
  prospects: DiscoveredProspect[];
  sources: GroundingSource[];
  verificationSummary?: {
    candidatesChecked: number;
    liveVerifiedCount: number;
    accurateMatchCount: number;
    auditedCount?: number;
    auditStatus?: 'completed' | 'skipped_timeout' | 'failed';
    searchGroundingUsed?: boolean;
    searchGroundingDegraded?: boolean;
    usedUngroundedFallback?: boolean;
    modelFallback?: boolean;
  };
}

async function postAuthedJson<T>(
  url: string,
  body: unknown,
  options?: { retryOnTransient?: boolean; timeoutMs?: number }
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to run AI workflows.');
  }
  const token = await user.getIdToken();
  const maxAttempts = options?.retryOnTransient ? 2 : 1;
  const timeoutMs = options?.timeoutMs ?? 70000;

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawText = await res.text();
      let data: (T & { error?: string }) | null = null;
      try {
        data = rawText ? (JSON.parse(rawText) as T & { error?: string }) : ({} as T & { error?: string });
      } catch {
        data = null;
      }

      if (!res.ok) {
        const isTransientStatus = res.status === 503;
        const serverMessage =
          data?.error ||
          (res.status === 503
            ? 'AI service is temporarily busy (503). Please try again in a few seconds.'
            : `Request failed with status ${res.status}`);
        const err = new Error(serverMessage);
        if (isTransientStatus && attempt < maxAttempts - 1) {
          lastError = err;
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        throw err;
      }

      return (data ?? {}) as T;
    } catch (err) {
      const normalized =
        err instanceof Error && err.name === 'TimeoutError'
          ? new Error('The AI request timed out while waiting for a response. Try requesting fewer leads or click Run again.')
          : err instanceof Error
            ? err
            : new Error('Network error while contacting the server.');
      lastError = normalized;
      if (attempt < maxAttempts - 1 && err instanceof Error && err.name !== 'TimeoutError') {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      throw normalized;
    }
  }

  throw lastError ?? new Error('Unable to complete AI request.');
}

export async function generateCampaignStrategy(input: {
  companyName: string;
  companyWebsite: string;
  industry: string;
  productDescription: string;
  uniqueValueProposition: string;
  targetAudience: string;
  targetLocations: string;
  idealCustomerDescription: string;
  companySize: string;
  targetDecisionMakers: string;
  campaignObjectives: string;
  additionalRequirements: string;
  tone?: string;
}): Promise<GeneratedStrategyPayload> {
  const res = await postAuthedJson<{ strategy: GeneratedStrategyPayload }>(
    '/api/ai/strategy',
    input,
    { retryOnTransient: true }
  );
  return res.strategy;
}

export async function generateOutreachPackage(input: {
  clientName: string;
  productService: string;
  campaignName?: string;
  campaignObjectives?: string;
  recipientName: string;
  recipientTitle: string;
  recipientCompany: string;
  recipientIndustry: string;
  recipientLocation: string;
  tone: string;
  outreachLength: string;
  customInstructions?: string;
}): Promise<GeneratedOutreachPayload> {
  const res = await postAuthedJson<{ outreach: GeneratedOutreachPayload }>(
    '/api/ai/outreach',
    input,
    { retryOnTransient: true }
  );
  return res.outreach;
}

export async function scoreLeadWithAI(input: {
  clientContext: string;
  strategyCriteria: string;
  leadCompany: string;
  leadTitle: string;
  leadIndustry: string;
  leadLocation: string;
  leadNotes: string;
}): Promise<LeadQualificationResult> {
  const res = await postAuthedJson<{ qualification: LeadQualificationResult }>(
    '/api/ai/qualify-lead',
    input,
    { retryOnTransient: true }
  );
  return res.qualification;
}

export interface ProspectContactLookup {
  contactName: string;
  contactNameVerified?: boolean;
  jobTitle: string;
  businessEmail: string;
  emailReliability: 'personal' | 'business_desk' | 'not_listed';
  emailSource?: FieldSource;
  emailMxStatus?: EmailMxStatus;
  linkedInUrl: string;
  companyLinkedInUrl?: string;
  linkedInPeopleUrl: string;
  instagramUrl?: string;
  tiktokUrl?: string;
  instagramSearchUrl?: string;
  tiktokSearchUrl?: string;
  telegramHandle: string;
  contactPageUrl: string;
  phone: string;
  phoneVerified?: boolean;
  webSearchUrl: string;
  lookupStatus: 'found_on_website' | 'found_public_sources' | 'partial_website' | 'not_listed';
  sourcesChecked?: string[];
  modelFallback?: boolean;
  summary: string;
  linkedInPeopleSearch: string;
}

export async function discoverProspects(input: {
  industry: string;
  locations: string;
  companySize: string;
  keywords: string;
  decisionMakerTitles: string;
  excludeCriteria?: string;
  excludeCompanyNames?: string[];
  excludeDomains?: string[];
  count?: number;
}): Promise<ProspectDiscoveryResponse> {
  return postAuthedJson<ProspectDiscoveryResponse>('/api/ai/discover-prospects', input, {
    retryOnTransient: true,
    timeoutMs: 90000,
  });
}

export async function lookupProspectContact(input: {
  companyName: string;
  website: string;
  industry?: string;
  location?: string;
  suggestedTitle?: string;
}): Promise<ProspectContactLookup> {
  const res = await postAuthedJson<{ contact: ProspectContactLookup }>(
    '/api/prospects/lookup-contact',
    input,
    { retryOnTransient: true, timeoutMs: 45000 }
  );
  return res.contact;
}

export interface IcpRecommendation {
  icpName: string;
  fitScore: number;
  summary: string;
  industry: string;
  companySize: string;
  bestRoleToPitch: string;
  bestRoleReason: string;
  secondaryRoles: string[];
  decisionMakerTitles: string;
  recommendedLocations: string;
  whyBestFit: string;
  buyingSignals: string[];
  recommendedChannels: string[];
  outreachAngle: string;
  targetPrompt: string;
}

export interface RecommendIcpResponse {
  businessSummary: string;
  recommendedIcps: IcpRecommendation[];
  siteCrawlStatus?: 'ok' | 'failed' | 'skipped';
  siteCrawlNote?: string;
  modelFallback?: boolean;
}

export async function recommendIcpFromBusiness(input: {
  businessDescription?: string;
  offerAndPricing?: string;
  businessWebsite?: string;
  preferredLocations?: string;
}): Promise<RecommendIcpResponse> {
  return postAuthedJson<RecommendIcpResponse>('/api/ai/recommend-icp', input, {
    retryOnTransient: true,
    timeoutMs: 55000,
  });
}
