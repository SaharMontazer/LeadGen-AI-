import type { Timestamp } from 'firebase/firestore';

export type AppView =
  | 'dashboard'
  | 'leadgen-bot'
  | 'discover'
  | 'clients'
  | 'onboarding'
  | 'strategist'
  | 'campaigns'
  | 'leads'
  | 'outreach'
  | 'settings';

export type DataOrigin = 'manual' | 'sample';
export type LeadDataOrigin = 'verified' | 'manual' | 'sample';
export type StrategyDataOrigin = 'ai' | 'manual' | 'sample';

export type CampaignStatus = 'Draft' | 'Active' | 'Paused' | 'Completed';
export type LeadStatus = 'New' | 'Contacted' | 'Qualified' | 'Disqualified' | 'Converted';
export type ApprovalStatus = 'pending_review' | 'approved' | 'rejected' | 'sent_externally';
export type OutreachTone = 'Consultative' | 'Direct' | 'Executive' | 'Friendly';
export type OutreachLength = 'Short' | 'Medium' | 'Detailed';
export type BotScheduleFrequency = 'none' | 'daily' | 'every_3_days' | 'weekly' | 'biweekly';
export type BotOutreachChannel = 'email' | 'linkedin' | 'telegram' | 'multi';
export type BotOutreachStartMode = 'immediate' | 'scheduled';
export type BotStatus = 'active' | 'paused' | 'completed';

export const LIMITS = {
  COMPANY_NAME: 160,
  WEBSITE: 300,
  INDUSTRY: 120,
  BOT_NAME: 160,
  BOT_INDUSTRY: 160,
  BOT_KEYWORDS: 1000,
  PRODUCT_SERVICE: 2000,
  PRODUCT_DESCRIPTION: 3000,
  TARGET_MARKET: 1000,
  UVP: 2000,
  TARGET_AUDIENCE: 2000,
  TARGET_LOCATIONS: 1000,
  ICP_DESCRIPTION: 2000,
  COMPANY_SIZE: 120,
  DECISION_MAKERS: 1000,
  CAMPAIGN_OBJECTIVES: 2000,
  ADDITIONAL_REQ: 2000,
  STRATEGY_TITLE: 200,
  BUSINESS_ANALYSIS: 5000,
  ICP_NARRATIVE: 4000,
  COMPANY_SIZE_REC: 1500,
  CAMPAIGN_NAME: 200,
  CAMPAIGN_NOTES: 3000,
  CONTACT_NAME: 140,
  JOB_TITLE: 140,
  EMAIL: 254,
  TELEGRAM_HANDLE: 100,
  LOCATION: 160,
  LEAD_NOTES: 2000,
  SUBJECT: 300,
  EMAIL_BODY: 6000,
  LINKEDIN_MSG: 1500,
  DISPLAY_NAME: 100,
  ORG_NAME: 120,
  ROLE_TITLE: 100,
  OUTREACH_LIST_NAME: 120,
} as const;

export interface MessagingAngle {
  angleTitle: string;
  valueHook: string;
  targetPersona: string;
}

export interface UserWorkspace {
  id: string;
  ownerId: string;
  displayName: string;
  organizationName: string;
  defaultTone: OutreachTone;
  defaultOutreachLength: OutreachLength;
  qualificationThreshold: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserPrivateProfile {
  id: string;
  ownerId: string;
  email: string;
  roleTitle: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Client {
  id: string;
  ownerId: string;
  companyName: string;
  website: string;
  industry: string;
  productService: string;
  targetMarket: string;
  dataOrigin: DataOrigin;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OnboardingSubmission {
  id: string;
  ownerId: string;
  clientId: string;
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
  dataOrigin: DataOrigin;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CampaignStrategy {
  id: string;
  ownerId: string;
  clientId: string;
  onboardingId: string;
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
  dataOrigin: StrategyDataOrigin;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Campaign {
  id: string;
  ownerId: string;
  clientId: string;
  strategyId: string;
  name: string;
  targetAudience: string;
  objectives: string;
  channels: string[];
  status: CampaignStatus;
  notes: string;
  dataOrigin: DataOrigin;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Lead {
  id: string;
  ownerId: string;
  clientId: string;
  campaignId: string;
  companyName: string;
  website: string;
  contactName: string;
  jobTitle: string;
  businessEmail: string;
  linkedInUrl: string;
  telegramHandle?: string;
  industry: string;
  location: string;
  qualificationScore: number;
  status: LeadStatus;
  dataOrigin: LeadDataOrigin;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OutreachDraft {
  id: string;
  ownerId: string;
  clientId: string;
  campaignId: string;
  leadId: string;
  recipientSummary: string;
  tone: string;
  subjectLines: string[];
  selectedSubject: string;
  coldEmail: string;
  linkedInMessage: string;
  followUpEmail: string;
  approvalStatus: ApprovalStatus;
  approvedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OutreachList {
  id: string;
  ownerId: string;
  name: string;
  leadIds: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Activity {
  id: string;
  ownerId: string;
  clientId: string;
  entityType: 'client' | 'onboarding' | 'strategy' | 'campaign' | 'lead' | 'outreach' | 'system';
  action: string;
  description: string;
  createdAt?: Timestamp;
}

export type EmailMxStatus = 'valid' | 'no_mx' | 'unknown' | 'not_checked';
export type FieldSource =
  | 'live_site'
  | 'website'
  | 'github'
  | 'wikidata'
  | 'wikipedia'
  | 'hackernews'
  | 'npm'
  | 'search_grounding'
  | 'manual'
  | 'none';

export interface DiscoveredProspect {
  companyName: string;
  website: string;
  websiteVerified?: boolean;
  industry: string;
  location: string;
  description: string;
  fitReason: string;
  suggestedTitle: string;
  contactName?: string;
  contactNameVerified?: boolean;
  businessEmail?: string;
  emailSource?: FieldSource;
  emailReliability?: 'personal' | 'business_desk' | 'not_listed';
  emailMxStatus?: EmailMxStatus;
  linkedInUrl?: string;
  linkedInSource?: FieldSource;
  instagramUrl?: string;
  tiktokUrl?: string;
  socialVerified?: boolean;
  contactPageUrl?: string;
  platform?: string;
  shopifyStoreUrl?: string;
  signals?: string[];
  fitScore: number;
  audited?: boolean;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ProspectSearch {
  id: string;
  ownerId: string;
  clientId: string;
  industry: string;
  locations: string;
  companySize: string;
  keywords: string;
  decisionMakerTitles: string;
  resultsCount: number;
  results: DiscoveredProspect[];
  sources: GroundingSource[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BotConfig {
  id: string;
  ownerId: string;
  clientId: string;
  campaignId: string;
  name: string;
  industry: string;
  locations: string;
  companySize: string;
  decisionMakerTitles: string;
  idealCustomerCriteria: string;
  prospectCount: number;
  scheduleEnabled: boolean;
  scheduleFrequency: BotScheduleFrequency;
  scheduleTime: string;
  outreachChannel: BotOutreachChannel;
  outreachStartMode: BotOutreachStartMode;
  outreachScheduledFor: string;
  botStatus: BotStatus;
  nextRunAt: string;
  lastRunAt: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}
