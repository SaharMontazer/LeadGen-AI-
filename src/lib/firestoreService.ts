import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  LIMITS,
  type Activity,
  type ApprovalStatus,
  type BotConfig,
  type BotOutreachChannel,
  type BotOutreachStartMode,
  type BotScheduleFrequency,
  type BotStatus,
  type Campaign,
  type CampaignStatus,
  type CampaignStrategy,
  type Client,
  type DataOrigin,
  type DiscoveredProspect,
  type GroundingSource,
  type Lead,
  type LeadDataOrigin,
  type LeadStatus,
  type MessagingAngle,
  type OnboardingSubmission,
  type OutreachDraft,
  type OutreachLength,
  type OutreachList,
  type OutreachTone,
  type ProspectSearch,
  type StrategyDataOrigin,
  type UserPrivateProfile,
  type UserWorkspace,
} from '../types/models';

function clip(val: string | undefined | null, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function clipList(list: string[] | undefined, maxItems: number, maxItemLen = 300): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => clip(String(item), maxItemLen))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

export function makeDocId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function sanitizeExternalUrl(url: string): string {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export async function logActivity(
  _uid: string,
  _entry: {
    clientId?: string;
    entityType: Activity['entityType'];
    action: string;
    description: string;
  }
): Promise<void> {
  // History logging disabled
}

export async function ensureUserWorkspace(
  uid: string,
  email: string,
  displayName: string
): Promise<void> {
  const workspaceRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'profile');

  try {
    const [wsSnap, privSnap] = await Promise.all([getDoc(workspaceRef), getDoc(privateRef)]);

    if (!wsSnap.exists()) {
      await setDoc(workspaceRef, {
        ownerId: uid,
        displayName: clip(displayName, LIMITS.DISPLAY_NAME) || 'Workspace Owner',
        organizationName: '',
        defaultTone: 'Consultative',
        defaultOutreachLength: 'Medium',
        qualificationThreshold: 70,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        ownerId: uid,
        email: clip(email, LIMITS.EMAIL) || 'user@example.com',
        roleTitle: 'Growth Strategist',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function updateUserSettings(
  uid: string,
  workspaceInput: {
    displayName: string;
    organizationName: string;
    defaultTone: OutreachTone;
    defaultOutreachLength: OutreachLength;
    qualificationThreshold: number;
  },
  privateInput: {
    email: string;
    roleTitle: string;
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clip(workspaceInput.displayName, LIMITS.DISPLAY_NAME) || 'Workspace Owner',
      organizationName: clip(workspaceInput.organizationName, LIMITS.ORG_NAME),
      defaultTone: workspaceInput.defaultTone,
      defaultOutreachLength: workspaceInput.defaultOutreachLength,
      qualificationThreshold: Math.max(
        0,
        Math.min(100, Math.round(Number(workspaceInput.qualificationThreshold || 70)))
      ),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'users', uid, 'private', 'profile'), {
      email: clip(privateInput.email, LIMITS.EMAIL) || 'user@example.com',
      roleTitle: clip(privateInput.roleTitle, LIMITS.ROLE_TITLE),
      updatedAt: serverTimestamp(),
    });

    await logActivity(uid, {
      entityType: 'system',
      action: 'Settings Updated',
      description: 'Updated workspace profile and AI outreach defaults.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export function subscribeUserWorkspace(
  uid: string,
  onData: (ws: UserWorkspace | null) => void
): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      onData(snap.exists() ? ({ id: snap.id, ...snap.data() } as UserWorkspace) : null);
    },
    (error) => handleFirestoreError(error, OperationType.GET, path)
  );
}

export function subscribeUserPrivateProfile(
  uid: string,
  onData: (profile: UserPrivateProfile | null) => void
): Unsubscribe {
  const path = `users/${uid}/private/profile`;
  return onSnapshot(
    doc(db, 'users', uid, 'private', 'profile'),
    (snap) => {
      onData(snap.exists() ? ({ id: snap.id, ...snap.data() } as UserPrivateProfile) : null);
    },
    (error) => handleFirestoreError(error, OperationType.GET, path)
  );
}

function subscribeOwnedCollection<T>(
  uid: string,
  collectionName: string,
  onData: (items: T[]) => void
): Unsubscribe {
  const q = query(collection(db, collectionName), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
      items.sort((a, b) => {
        const ta = (a as { createdAt?: { toMillis?: () => number } }).createdAt?.toMillis?.() ?? 0;
        const tb = (b as { createdAt?: { toMillis?: () => number } }).createdAt?.toMillis?.() ?? 0;
        return tb - ta;
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, collectionName)
  );
}

export function subscribeClients(uid: string, onData: (items: Client[]) => void): Unsubscribe {
  return subscribeOwnedCollection<Client>(uid, 'clients', onData);
}

export function subscribeOnboarding(
  uid: string,
  onData: (items: OnboardingSubmission[]) => void
): Unsubscribe {
  return subscribeOwnedCollection<OnboardingSubmission>(uid, 'onboardingSubmissions', onData);
}

export function subscribeStrategies(
  uid: string,
  onData: (items: CampaignStrategy[]) => void
): Unsubscribe {
  return subscribeOwnedCollection<CampaignStrategy>(uid, 'strategies', onData);
}

export function subscribeCampaigns(uid: string, onData: (items: Campaign[]) => void): Unsubscribe {
  return subscribeOwnedCollection<Campaign>(uid, 'campaigns', onData);
}

export function subscribeLeads(uid: string, onData: (items: Lead[]) => void): Unsubscribe {
  return subscribeOwnedCollection<Lead>(uid, 'leads', onData);
}

export function subscribeOutreachDrafts(
  uid: string,
  onData: (items: OutreachDraft[]) => void
): Unsubscribe {
  return subscribeOwnedCollection<OutreachDraft>(uid, 'outreachDrafts', onData);
}

export function subscribeOutreachLists(
  uid: string,
  onData: (items: OutreachList[]) => void
): Unsubscribe {
  return subscribeOwnedCollection<OutreachList>(uid, 'outreachLists', onData);
}

export function subscribeActivities(uid: string, onData: (items: Activity[]) => void): Unsubscribe {
  return subscribeOwnedCollection<Activity>(uid, 'activities', onData);
}

export function subscribeProspectSearches(
  uid: string,
  onData: (items: ProspectSearch[]) => void
): Unsubscribe {
  return subscribeOwnedCollection<ProspectSearch>(uid, 'prospectSearches', onData);
}

export function subscribeBotConfigs(
  uid: string,
  onData: (items: BotConfig[]) => void
): Unsubscribe {
  return subscribeOwnedCollection<BotConfig>(uid, 'botConfigs', onData);
}

// --- Client CRUD ---

export async function createClient(
  uid: string,
  input: {
    companyName: string;
    website: string;
    industry: string;
    productService: string;
    targetMarket: string;
    dataOrigin?: DataOrigin;
  }
): Promise<string> {
  const id = makeDocId('cli');
  const path = `clients/${id}`;
  try {
    const companyName = clip(input.companyName, LIMITS.COMPANY_NAME);
    await setDoc(doc(db, 'clients', id), {
      ownerId: uid,
      companyName,
      website: clip(input.website, LIMITS.WEBSITE),
      industry: clip(input.industry, LIMITS.INDUSTRY),
      productService: clip(input.productService, LIMITS.PRODUCT_SERVICE),
      targetMarket: clip(input.targetMarket, LIMITS.TARGET_MARKET),
      dataOrigin: input.dataOrigin ?? 'manual',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: id,
      entityType: 'client',
      action: 'Client Created',
      description: `Added client account ${companyName}.`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateClient(
  uid: string,
  clientId: string,
  input: {
    companyName: string;
    website: string;
    industry: string;
    productService: string;
    targetMarket: string;
  }
): Promise<void> {
  const path = `clients/${clientId}`;
  try {
    const companyName = clip(input.companyName, LIMITS.COMPANY_NAME) || 'Unnamed Client';
    await updateDoc(doc(db, 'clients', clientId), {
      companyName,
      website: clip(input.website, LIMITS.WEBSITE),
      industry: clip(input.industry, LIMITS.INDUSTRY) || 'B2B',
      productService: clip(input.productService, LIMITS.PRODUCT_SERVICE) || 'B2B Product / Service',
      targetMarket: clip(input.targetMarket, LIMITS.TARGET_MARKET) || 'B2B Organizations',
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'client',
      action: 'Client Updated',
      description: `Updated profile details for ${companyName}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteClientCascade(uid: string, clientId: string, companyName: string): Promise<void> {
  try {
    const childCollections = [
      'outreachDrafts',
      'leads',
      'campaigns',
      'strategies',
      'onboardingSubmissions',
    ];
    for (const colName of childCollections) {
      const snap = await getDocs(
        query(collection(db, colName), where('ownerId', '==', uid), where('clientId', '==', clientId))
      );
      if (!snap.empty) {
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
    await deleteDoc(doc(db, 'clients', clientId));
    await logActivity(uid, {
      entityType: 'client',
      action: 'Client Removed',
      description: `Removed client ${companyName} and associated workspace records.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `clients/${clientId}`);
  }
}

// --- Onboarding CRUD ---

export async function createOnboardingSubmission(
  uid: string,
  input: Omit<OnboardingSubmission, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('onb');
  const path = `onboardingSubmissions/${id}`;
  try {
    const companyName = clip(input.companyName, LIMITS.COMPANY_NAME);
    await setDoc(doc(db, 'onboardingSubmissions', id), {
      ownerId: uid,
      clientId: input.clientId,
      companyName,
      companyWebsite: clip(input.companyWebsite, LIMITS.WEBSITE),
      industry: clip(input.industry, LIMITS.INDUSTRY),
      productDescription: clip(input.productDescription, LIMITS.PRODUCT_DESCRIPTION),
      uniqueValueProposition: clip(input.uniqueValueProposition, LIMITS.UVP),
      targetAudience: clip(input.targetAudience, LIMITS.TARGET_AUDIENCE),
      targetLocations: clip(input.targetLocations, LIMITS.TARGET_LOCATIONS),
      idealCustomerDescription: clip(input.idealCustomerDescription, LIMITS.ICP_DESCRIPTION),
      companySize: clip(input.companySize, LIMITS.COMPANY_SIZE),
      targetDecisionMakers: clip(input.targetDecisionMakers, LIMITS.DECISION_MAKERS),
      campaignObjectives: clip(input.campaignObjectives, LIMITS.CAMPAIGN_OBJECTIVES),
      additionalRequirements: clip(input.additionalRequirements, LIMITS.ADDITIONAL_REQ),
      dataOrigin: input.dataOrigin ?? 'manual',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: input.clientId,
      entityType: 'onboarding',
      action: 'Onboarding Submitted',
      description: `Saved onboarding brief for ${companyName}.`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteOnboardingSubmission(uid: string, submissionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'onboardingSubmissions', submissionId));
    await logActivity(uid, {
      entityType: 'onboarding',
      action: 'Onboarding Deleted',
      description: 'Removed onboarding submission record.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `onboardingSubmissions/${submissionId}`);
  }
}

// --- Strategy CRUD ---

function sanitizeMessagingAngles(angles: MessagingAngle[] | undefined): MessagingAngle[] {
  if (!Array.isArray(angles)) return [];
  return angles.slice(0, 10).map((a) => ({
    angleTitle: clip(a.angleTitle, 160) || 'Core Value Angle',
    valueHook: clip(a.valueHook, 600) || '',
    targetPersona: clip(a.targetPersona, 160) || 'Decision Maker',
  }));
}

export async function createStrategy(
  uid: string,
  input: Omit<CampaignStrategy, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('str');
  const path = `strategies/${id}`;
  try {
    const title = clip(input.title, LIMITS.STRATEGY_TITLE);
    await setDoc(doc(db, 'strategies', id), {
      ownerId: uid,
      clientId: input.clientId,
      onboardingId: clip(input.onboardingId, 128),
      title,
      businessAnalysis: clip(input.businessAnalysis, LIMITS.BUSINESS_ANALYSIS),
      idealCustomerProfile: clip(input.idealCustomerProfile, LIMITS.ICP_NARRATIVE),
      targetIndustries: clipList(input.targetIndustries, 20),
      companySizeRecommendations: clip(input.companySizeRecommendations, LIMITS.COMPANY_SIZE_REC),
      geographicTargeting: clipList(input.geographicTargeting, 25),
      decisionMakerJobTitles: clipList(input.decisionMakerJobTitles, 25),
      customerPainPoints: clipList(input.customerPainPoints, 25),
      leadQualificationCriteria: clipList(input.leadQualificationCriteria, 25),
      recommendedLeadChannels: clipList(input.recommendedLeadChannels, 20),
      campaignMessagingAngles: sanitizeMessagingAngles(input.campaignMessagingAngles),
      dataOrigin: (input.dataOrigin ?? 'ai') as StrategyDataOrigin,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: input.clientId,
      entityType: 'strategy',
      action: 'Strategy Saved',
      description: `Saved campaign strategy "${title}".`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStrategy(
  uid: string,
  strategyId: string,
  clientId: string,
  input: Omit<CampaignStrategy, 'id' | 'ownerId' | 'clientId' | 'onboardingId' | 'dataOrigin' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `strategies/${strategyId}`;
  try {
    const title = clip(input.title, LIMITS.STRATEGY_TITLE);
    await updateDoc(doc(db, 'strategies', strategyId), {
      title,
      businessAnalysis: clip(input.businessAnalysis, LIMITS.BUSINESS_ANALYSIS),
      idealCustomerProfile: clip(input.idealCustomerProfile, LIMITS.ICP_NARRATIVE),
      targetIndustries: clipList(input.targetIndustries, 20),
      companySizeRecommendations: clip(input.companySizeRecommendations, LIMITS.COMPANY_SIZE_REC),
      geographicTargeting: clipList(input.geographicTargeting, 25),
      decisionMakerJobTitles: clipList(input.decisionMakerJobTitles, 25),
      customerPainPoints: clipList(input.customerPainPoints, 25),
      leadQualificationCriteria: clipList(input.leadQualificationCriteria, 25),
      recommendedLeadChannels: clipList(input.recommendedLeadChannels, 20),
      campaignMessagingAngles: sanitizeMessagingAngles(input.campaignMessagingAngles),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'strategy',
      action: 'Strategy Edited',
      description: `Updated strategy report "${title}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStrategy(uid: string, strategyId: string, title: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'strategies', strategyId));
    await logActivity(uid, {
      entityType: 'strategy',
      action: 'Strategy Deleted',
      description: `Deleted strategy "${title}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `strategies/${strategyId}`);
  }
}

// --- Campaign CRUD ---

export async function createCampaign(
  uid: string,
  input: Omit<Campaign, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('cmp');
  const path = `campaigns/${id}`;
  try {
    const name = clip(input.name, LIMITS.CAMPAIGN_NAME);
    await setDoc(doc(db, 'campaigns', id), {
      ownerId: uid,
      clientId: input.clientId,
      strategyId: clip(input.strategyId, 128),
      name,
      targetAudience: clip(input.targetAudience, LIMITS.TARGET_AUDIENCE),
      objectives: clip(input.objectives, LIMITS.CAMPAIGN_OBJECTIVES),
      channels: clipList(input.channels, 15),
      status: input.status,
      notes: clip(input.notes, LIMITS.CAMPAIGN_NOTES),
      dataOrigin: input.dataOrigin ?? 'manual',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: input.clientId,
      entityType: 'campaign',
      action: 'Campaign Created',
      description: `Created campaign "${name}" (${input.status}).`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCampaignDetails(
  uid: string,
  campaignId: string,
  clientId: string,
  input: {
    strategyId: string;
    name: string;
    targetAudience: string;
    objectives: string;
    channels: string[];
    notes: string;
  }
): Promise<void> {
  const path = `campaigns/${campaignId}`;
  try {
    const name = clip(input.name, LIMITS.CAMPAIGN_NAME);
    await updateDoc(doc(db, 'campaigns', campaignId), {
      strategyId: clip(input.strategyId, 128),
      name,
      targetAudience: clip(input.targetAudience, LIMITS.TARGET_AUDIENCE),
      objectives: clip(input.objectives, LIMITS.CAMPAIGN_OBJECTIVES),
      channels: clipList(input.channels, 15),
      notes: clip(input.notes, LIMITS.CAMPAIGN_NOTES),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'campaign',
      action: 'Campaign Updated',
      description: `Updated campaign "${name}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCampaignStatus(
  uid: string,
  campaignId: string,
  clientId: string,
  name: string,
  status: CampaignStatus
): Promise<void> {
  const path = `campaigns/${campaignId}`;
  try {
    await updateDoc(doc(db, 'campaigns', campaignId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'campaign',
      action: 'Campaign Status Changed',
      description: `Set "${name}" status to ${status}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCampaign(uid: string, campaignId: string, name: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'campaigns', campaignId));
    await logActivity(uid, {
      entityType: 'campaign',
      action: 'Campaign Deleted',
      description: `Deleted campaign "${name}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `campaigns/${campaignId}`);
  }
}

// --- Lead CRUD ---

export async function createLead(
  uid: string,
  input: Omit<Lead, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('ld2');
  const path = `leads/${id}`;
  try {
    const companyName = clip(input.companyName, LIMITS.COMPANY_NAME) || 'Unnamed Company';
    const contactName = clip(input.contactName, LIMITS.CONTACT_NAME) || 'Decision Maker';
    const rawScore = Number(input.qualificationScore);
    const safeScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;
    await setDoc(doc(db, 'leads', id), {
      ownerId: uid,
      clientId: input.clientId,
      campaignId: clip(input.campaignId, 128),
      companyName,
      website: clip(input.website, LIMITS.WEBSITE),
      contactName,
      jobTitle: clip(input.jobTitle, LIMITS.JOB_TITLE) || 'Decision Maker',
      businessEmail: clip(input.businessEmail, LIMITS.EMAIL),
      linkedInUrl: clip(input.linkedInUrl, LIMITS.WEBSITE),
      telegramHandle: clip(input.telegramHandle ?? '', LIMITS.TELEGRAM_HANDLE),
      industry: clip(input.industry, LIMITS.INDUSTRY) || 'B2B',
      location: clip(input.location, LIMITS.LOCATION) || 'Global',
      qualificationScore: safeScore,
      status: input.status,
      dataOrigin: (input.dataOrigin ?? 'manual') as LeadDataOrigin,
      notes: clip(input.notes, LIMITS.LEAD_NOTES),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: input.clientId,
      entityType: 'lead',
      action: 'Lead Added',
      description: `Added prospect ${contactName} at ${companyName}.`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function importLeadsBatch(
  uid: string,
  items: Array<Omit<Lead, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
): Promise<string[]> {
  if (items.length === 0) return [];
  const createdIds: string[] = [];
  const allowedStatuses: LeadStatus[] = [
    'New',
    'Contacted',
    'Qualified',
    'Disqualified',
    'Converted',
  ];
  try {
    for (let i = 0; i < items.length; i += 400) {
      const chunk = items.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const input of chunk) {
        const id = makeDocId('ld2');
        createdIds.push(id);
        const companyName = clip(input.companyName, LIMITS.COMPANY_NAME) || 'Unnamed Company';
        const contactName = clip(input.contactName, LIMITS.CONTACT_NAME) || 'Decision Maker';
        const jobTitle = clip(input.jobTitle, LIMITS.JOB_TITLE) || 'Decision Maker';
        const industry = clip(input.industry, LIMITS.INDUSTRY) || 'B2B';
        const location = clip(input.location, LIMITS.LOCATION) || 'Global';
        const rawScore = Number(input.qualificationScore);
        const safeScore = Number.isFinite(rawScore)
          ? Math.max(0, Math.min(100, Math.round(rawScore)))
          : 70;
        const safeStatus: LeadStatus = allowedStatuses.includes(input.status) ? input.status : 'New';
        const safeOrigin: LeadDataOrigin =
          input.dataOrigin === 'verified' || input.dataOrigin === 'sample'
            ? input.dataOrigin
            : 'manual';

        batch.set(doc(db, 'leads', id), {
          ownerId: uid,
          clientId: clip(input.clientId, 128),
          campaignId: clip(input.campaignId, 128),
          companyName,
          website: clip(input.website, LIMITS.WEBSITE),
          contactName,
          jobTitle,
          businessEmail: clip(input.businessEmail, LIMITS.EMAIL),
          linkedInUrl: clip(input.linkedInUrl, LIMITS.WEBSITE),
          telegramHandle: clip(input.telegramHandle ?? '', LIMITS.TELEGRAM_HANDLE),
          industry,
          location,
          qualificationScore: safeScore,
          status: safeStatus,
          dataOrigin: safeOrigin,
          notes: clip(input.notes, LIMITS.LEAD_NOTES),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return createdIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'leads');
  }
}

export async function updateLead(
  uid: string,
  leadId: string,
  clientId: string,
  input: Omit<Lead, 'id' | 'ownerId' | 'clientId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `leads/${leadId}`;
  try {
    const companyName = clip(input.companyName, LIMITS.COMPANY_NAME) || 'Unnamed Company';
    const contactName = clip(input.contactName, LIMITS.CONTACT_NAME) || 'Decision Maker';
    const rawScore = Number(input.qualificationScore);
    const safeScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;
    await updateDoc(doc(db, 'leads', leadId), {
      campaignId: clip(input.campaignId, 128),
      companyName,
      website: clip(input.website, LIMITS.WEBSITE),
      contactName,
      jobTitle: clip(input.jobTitle, LIMITS.JOB_TITLE) || 'Decision Maker',
      businessEmail: clip(input.businessEmail, LIMITS.EMAIL),
      linkedInUrl: clip(input.linkedInUrl, LIMITS.WEBSITE),
      telegramHandle: clip(input.telegramHandle ?? '', LIMITS.TELEGRAM_HANDLE),
      industry: clip(input.industry, LIMITS.INDUSTRY) || 'B2B',
      location: clip(input.location, LIMITS.LOCATION) || 'Global',
      qualificationScore: safeScore,
      status: input.status,
      dataOrigin: input.dataOrigin,
      notes: clip(input.notes, LIMITS.LEAD_NOTES),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'lead',
      action: 'Lead Updated',
      description: `Updated prospect ${contactName} (${companyName}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLeadStatus(
  uid: string,
  leadId: string,
  clientId: string,
  contactName: string,
  status: LeadStatus
): Promise<void> {
  const path = `leads/${leadId}`;
  try {
    await updateDoc(doc(db, 'leads', leadId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'lead',
      action: 'Lead Status Updated',
      description: `Moved ${contactName} to ${status}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLeadScore(
  uid: string,
  leadId: string,
  clientId: string,
  contactName: string,
  score: number
): Promise<void> {
  const path = `leads/${leadId}`;
  const cleanScore = Math.max(0, Math.min(100, Math.round(score)));
  try {
    await updateDoc(doc(db, 'leads', leadId), {
      qualificationScore: cleanScore,
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'lead',
      action: 'Lead Scored',
      description: `Applied qualification score ${cleanScore}/100 to ${contactName}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function transferLeadToClient(
  uid: string,
  lead: {
    id: string;
    clientId: string;
    companyName: string;
    website: string;
    industry: string;
    contactName: string;
  },
  clientInput: {
    companyName: string;
    website: string;
    industry: string;
    productService: string;
    targetMarket: string;
  }
): Promise<string> {
  try {
    const newClientId = await createClient(uid, {
      companyName: clientInput.companyName,
      website: clientInput.website,
      industry: clientInput.industry,
      productService: clientInput.productService,
      targetMarket: clientInput.targetMarket,
      dataOrigin: 'manual',
    });

    if (lead.clientId === '') {
      await updateDoc(doc(db, 'leads', lead.id), {
        clientId: newClientId,
        status: 'Converted',
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'leads', lead.id), {
        status: 'Converted',
        updatedAt: serverTimestamp(),
      });
    }

    await logActivity(uid, {
      clientId: newClientId,
      entityType: 'client',
      action: 'Lead Transferred to Client',
      description: `Transferred positive lead ${lead.contactName} (${clientInput.companyName}) to Client accounts.`,
    });

    return newClientId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `leads/${lead.id}`);
  }
}

export async function deleteLead(uid: string, leadId: string, contactName: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'leads', leadId));
    await logActivity(uid, {
      entityType: 'lead',
      action: 'Lead Removed',
      description: `Removed lead ${contactName}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `leads/${leadId}`);
  }
}

export async function deleteLeadsBatch(_uid: string, leadIds: string[]): Promise<void> {
  const cleanIds = Array.from(new Set(leadIds.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length === 0) return;
  try {
    for (let i = 0; i < cleanIds.length; i += 400) {
      const chunk = cleanIds.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((id) => batch.delete(doc(db, 'leads', id)));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'leads');
  }
}

// --- Outreach Draft CRUD (Human-in-the-loop) ---

export async function createOutreachDraft(
  uid: string,
  input: Omit<OutreachDraft, 'id' | 'ownerId' | 'approvalStatus' | 'approvedBy' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeDocId('out');
  const path = `outreachDrafts/${id}`;
  try {
    await setDoc(doc(db, 'outreachDrafts', id), {
      ownerId: uid,
      clientId: input.clientId,
      campaignId: clip(input.campaignId, 128),
      leadId: clip(input.leadId, 128),
      recipientSummary: clip(input.recipientSummary, 240) || 'Prospect Outreach',
      tone: clip(input.tone, 60) || 'Consultative',
      subjectLines: clipList(input.subjectLines, 10),
      selectedSubject: clip(input.selectedSubject, LIMITS.SUBJECT) || 'Introduction & Quick Question',
      coldEmail: clip(input.coldEmail, LIMITS.EMAIL_BODY) || 'Hello, reaching out regarding a potential collaboration.',
      linkedInMessage: clip(input.linkedInMessage, LIMITS.LINKEDIN_MSG) || 'Hi, would love to connect here on LinkedIn.',
      followUpEmail: clip(input.followUpEmail, LIMITS.EMAIL_BODY) || 'Following up briefly on my previous note.',
      approvalStatus: 'pending_review',
      approvedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: input.clientId,
      entityType: 'outreach',
      action: 'Outreach Drafted',
      description: `Generated outreach draft for ${input.recipientSummary} (pending human review).`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOutreachDraftContent(
  uid: string,
  draftId: string,
  clientId: string,
  input: {
    selectedSubject: string;
    coldEmail: string;
    linkedInMessage: string;
    followUpEmail: string;
  }
): Promise<void> {
  const path = `outreachDrafts/${draftId}`;
  try {
    await updateDoc(doc(db, 'outreachDrafts', draftId), {
      selectedSubject: clip(input.selectedSubject, LIMITS.SUBJECT) || 'Introduction & Quick Question',
      coldEmail: clip(input.coldEmail, LIMITS.EMAIL_BODY) || 'Hello, reaching out regarding a potential collaboration.',
      linkedInMessage: clip(input.linkedInMessage, LIMITS.LINKEDIN_MSG) || 'Hi, would love to connect here on LinkedIn.',
      followUpEmail: clip(input.followUpEmail, LIMITS.EMAIL_BODY) || 'Following up briefly on my previous note.',
      approvalStatus: 'pending_review',
      approvedBy: '',
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'outreach',
      action: 'Outreach Edited',
      description: 'Edited outreach copy; reset status to pending human review.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setOutreachApproval(
  uid: string,
  draftId: string,
  clientId: string,
  recipientSummary: string,
  status: Extract<ApprovalStatus, 'approved' | 'rejected' | 'pending_review'>
): Promise<void> {
  const path = `outreachDrafts/${draftId}`;
  try {
    await updateDoc(doc(db, 'outreachDrafts', draftId), {
      approvalStatus: status,
      approvedBy: status === 'approved' ? uid : '',
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'outreach',
      action:
        status === 'approved'
          ? 'Outreach Approved'
          : status === 'rejected'
            ? 'Outreach Rejected'
            : 'Outreach Reopened',
      description: `Marked outreach for ${recipientSummary} as ${status.replace('_', ' ')}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markOutreachSentExternally(
  uid: string,
  draftId: string,
  clientId: string,
  recipientSummary: string
): Promise<void> {
  const path = `outreachDrafts/${draftId}`;
  try {
    await updateDoc(doc(db, 'outreachDrafts', draftId), {
      approvalStatus: 'sent_externally',
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId,
      entityType: 'outreach',
      action: 'Outreach Sent Externally',
      description: `Logged approved outreach to ${recipientSummary} as sent via external mail client.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOutreachDraft(uid: string, draftId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'outreachDrafts', draftId));
    await logActivity(uid, {
      entityType: 'outreach',
      action: 'Outreach Deleted',
      description: 'Removed outreach draft.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `outreachDrafts/${draftId}`);
  }
}

// --- Named Outreach Lists CRUD ---

function sanitizeLeadIdList(ids: string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    const clean = clip(raw, 128);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
    if (unique.length >= 500) break;
  }
  return unique;
}

export async function createOutreachList(
  uid: string,
  name: string,
  leadIds: string[]
): Promise<string> {
  const id = makeDocId('olist');
  const path = `outreachLists/${id}`;
  try {
    const safeName = clip(name, LIMITS.OUTREACH_LIST_NAME) || 'Outreach List';
    const cleanLeadIds = sanitizeLeadIdList(leadIds);
    await setDoc(doc(db, 'outreachLists', id), {
      ownerId: uid,
      name: safeName,
      leadIds: cleanLeadIds,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function addLeadsToOutreachList(
  listId: string,
  currentLeadIds: string[],
  leadIdsToAdd: string[]
): Promise<string[]> {
  const path = `outreachLists/${listId}`;
  try {
    const merged = sanitizeLeadIdList([...currentLeadIds, ...leadIdsToAdd]);
    await updateDoc(doc(db, 'outreachLists', listId), {
      leadIds: merged,
      updatedAt: serverTimestamp(),
    });
    return merged;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeLeadFromOutreachList(
  listId: string,
  currentLeadIds: string[],
  leadIdToRemove: string
): Promise<void> {
  const path = `outreachLists/${listId}`;
  try {
    const nextLeadIds = sanitizeLeadIdList(
      currentLeadIds.filter((id) => id !== leadIdToRemove)
    );
    await updateDoc(doc(db, 'outreachLists', listId), {
      leadIds: nextLeadIds,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameOutreachList(listId: string, newName: string): Promise<void> {
  const path = `outreachLists/${listId}`;
  try {
    const safeName = clip(newName, LIMITS.OUTREACH_LIST_NAME);
    if (!safeName) return;
    await updateDoc(doc(db, 'outreachLists', listId), {
      name: safeName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOutreachList(listId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'outreachLists', listId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `outreachLists/${listId}`);
  }
}

// --- Sample Workspace Seeding & Data Management ---

export async function seedSampleWorkspace(uid: string): Promise<void> {
  const client1Id = makeDocId('cli_sample');
  const client2Id = makeDocId('cli_sample');
  const onb1Id = makeDocId('onb_sample');
  const str1Id = makeDocId('str_sample');
  const cmp1Id = makeDocId('cmp_sample');
  const cmp2Id = makeDocId('cmp_sample');

  try {
    // Step 1: Commit parent clients first so relational Master Gate checks succeed
    const clientBatch = writeBatch(db);
    clientBatch.set(doc(db, 'clients', client1Id), {
      ownerId: uid,
      companyName: 'Northstar Freight Tech (Sample)',
      website: 'https://northstar-freight.example',
      industry: 'Supply Chain & Logistics SaaS',
      productService:
        'Predictive dock scheduling and carrier visibility software for regional 3PL warehouses.',
      targetMarket: 'Mid-market 3PL operators and cold-chain distributors in North America',
      dataOrigin: 'sample',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    clientBatch.set(doc(db, 'clients', client2Id), {
      ownerId: uid,
      companyName: 'Meridian Clinical Ops (Sample)',
      website: 'https://meridian-clinical.example',
      industry: 'Healthcare Operations Software',
      productService:
        'Automated prior-authorization workflow automation for multi-site specialty clinics.',
      targetMarket: 'Independent outpatient medical groups (15-150 providers) across the US',
      dataOrigin: 'sample',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await clientBatch.commit();

    // Step 2: Commit onboarding, strategies, and campaigns referencing existing clients
    const midBatch = writeBatch(db);
    midBatch.set(doc(db, 'onboardingSubmissions', onb1Id), {
      ownerId: uid,
      clientId: client1Id,
      companyName: 'Northstar Freight Tech (Sample)',
      companyWebsite: 'https://northstar-freight.example',
      industry: 'Supply Chain & Logistics SaaS',
      productDescription:
        'Cloud dock-scheduling and yard-gate telemetry platform that reduces detention fees and improves warehouse turn times.',
      uniqueValueProposition:
        'Deploys in 14 days without replacing existing WMS systems and provides real-time carrier ETA alerts.',
      targetAudience: 'Regional 3PL warehouse networks and temperature-controlled freight hubs',
      targetLocations: 'United States (Midwest & Southeast corridors), Canada (Ontario)',
      idealCustomerDescription:
        '3PL operators managing 3-25 distribution facilities with high daily inbound pallet volume.',
      companySize: '50-500 employees',
      targetDecisionMakers: 'VP of Supply Chain, Director of Warehouse Operations, Head of Logistics',
      campaignObjectives: 'Generate 25 qualified discovery meetings per quarter with 3PL operations leaders.',
      additionalRequirements: 'Exclude enterprise Fortune 100 retailers locked into multi-year SAP contracts.',
      dataOrigin: 'sample',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    midBatch.set(doc(db, 'strategies', str1Id), {
      ownerId: uid,
      clientId: client1Id,
      onboardingId: onb1Id,
      title: 'Northstar Freight Tech — Mid-Market 3PL Outbound Strategy (Sample)',
      businessAnalysis:
        'Northstar Freight Tech addresses an acute operational bottleneck for mid-market 3PL facilities: unscheduled carrier arrivals causing dock congestion and costly detention fees. Positioning around 14-day deployment alongside existing WMS stacks removes the top enterprise IT objection.',
      idealCustomerProfile:
        'Multi-site regional 3PL and cold-chain logistics operators (50-500 employees) running 3 to 25 warehouses across high-volume freight corridors, experiencing measurable detention penalties and manual spreadsheet scheduling.',
      targetIndustries: [
        'Third-Party Logistics (3PL)',
        'Cold-Chain Warehousing',
        'Food & Beverage Distribution',
        'Regional Freight Brokerage',
      ],
      companySizeRecommendations:
        '50–500 employees ($15M–$250M annual revenue) where operational pain is urgent and VP Operations holds software budget authority.',
      geographicTargeting: ['US Midwest (Chicago, Columbus, Indianapolis)', 'US Southeast (Atlanta, Dallas)', 'Ontario, Canada'],
      decisionMakerJobTitles: [
        'VP of Supply Chain',
        'Director of Warehouse Operations',
        'Chief Operating Officer',
        'Logistics Systems Manager',
      ],
      customerPainPoints: [
        'Rising carrier detention penalties due to uncoordinated arrival windows',
        'Manual email and spreadsheet dock scheduling across multiple shifts',
        'Lack of real-time yard visibility for floor supervisors',
      ],
      leadQualificationCriteria: [
        'Operates 3+ active warehouse or cross-dock facilities',
        'Handles 40+ inbound/outbound truckloads daily',
        'Uses legacy WMS or manual spreadsheet scheduling',
        'Decision-maker holds Operations or Supply Chain budget',
      ],
      recommendedLeadChannels: [
        'Targeted Cold Email Sequences',
        'LinkedIn Executive Outreach',
        'Supply Chain Regional Events Follow-up',
      ],
      campaignMessagingAngles: [
        {
          angleTitle: 'Detention Fee Reduction',
          valueHook: 'Eliminate manual dock spreadsheets and cut carrier wait times within 14 days of rollout.',
          targetPersona: 'Director of Warehouse Operations',
        },
        {
          angleTitle: 'Zero-Rip-and-Replace Integration',
          valueHook: 'Layer predictive arrival windows on top of your existing WMS without a six-month IT project.',
          targetPersona: 'VP of Supply Chain',
        },
      ],
      dataOrigin: 'sample',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    midBatch.set(doc(db, 'campaigns', cmp1Id), {
      ownerId: uid,
      clientId: client1Id,
      strategyId: str1Id,
      name: 'Midwest 3PL Dock Efficiency Q4 (Sample)',
      targetAudience: 'VP of Supply Chain & Warehouse Ops Directors at 50-500 employee 3PLs',
      objectives: 'Book 25 qualified demos focused on reducing carrier detention fees.',
      channels: ['Cold Email', 'LinkedIn Outreach'],
      status: 'Active',
      notes: 'Sample campaign demonstrating client-strategy-lead association.',
      dataOrigin: 'sample',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    midBatch.set(doc(db, 'campaigns', cmp2Id), {
      ownerId: uid,
      clientId: client2Id,
      strategyId: '',
      name: 'Specialty Clinic Prior-Auth Automation (Sample)',
      targetAudience: 'Practice Administrators & COOs at 15-150 provider medical groups',
      objectives: 'Identify clinics experiencing prior-authorization denial backlogs.',
      channels: ['Cold Email', 'Executive Briefing'],
      status: 'Draft',
      notes: 'Sample draft campaign awaiting AI strategy generation.',
      dataOrigin: 'sample',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await midBatch.commit();

    // Step 3: Commit sample leads (explicitly .example domains) and sample outreach draft
    const leafBatch = writeBatch(db);
    const sampleLeads = [
      {
        id: makeDocId('ld2_sample'),
        clientId: client1Id,
        campaignId: cmp1Id,
        companyName: 'Great Lakes Cold Storage (Sample)',
        website: 'https://greatlakes-cold.example',
        contactName: 'Elena Vance (Sample)',
        jobTitle: 'VP of Warehouse Operations',
        businessEmail: 'elena.vance@greatlakes-cold.example',
        linkedInUrl: 'https://linkedin.example/in/elena-vance-sample',
        industry: 'Cold-Chain Warehousing',
        location: 'Chicago, IL',
        qualificationScore: 88,
        status: 'Qualified',
        notes: 'Sample record: Operates 6 refrigerated hubs in the Midwest corridor.',
      },
      {
        id: makeDocId('ld2_sample'),
        clientId: client1Id,
        campaignId: cmp1Id,
        companyName: 'Heartland CrossDock Partners (Sample)',
        website: 'https://heartland-crossdock.example',
        contactName: 'Marcus Mercer (Sample)',
        jobTitle: 'Director of Supply Chain',
        businessEmail: 'marcus.mercer@heartland-crossdock.example',
        linkedInUrl: 'https://linkedin.example/in/marcus-mercer-sample',
        industry: 'Third-Party Logistics (3PL)',
        location: 'Columbus, OH',
        qualificationScore: 76,
        status: 'Contacted',
        notes: 'Sample record: Expanding regional pallet throughput.',
      },
      {
        id: makeDocId('ld2_sample'),
        clientId: client2Id,
        campaignId: cmp2Id,
        companyName: 'Summit Ortho & Spine Group (Sample)',
        website: 'https://summit-ortho.example',
        contactName: 'Priya Nair (Sample)',
        jobTitle: 'Chief Operating Officer',
        businessEmail: 'priya.nair@summit-ortho.example',
        linkedInUrl: 'https://linkedin.example/in/priya-nair-sample',
        industry: 'Healthcare Operations',
        location: 'Austin, TX',
        qualificationScore: 64,
        status: 'New',
        notes: 'Sample record: Multi-clinic outpatient group.',
      },
    ];

    for (const lead of sampleLeads) {
      leafBatch.set(doc(db, 'leads', lead.id), {
        ownerId: uid,
        clientId: lead.clientId,
        campaignId: lead.campaignId,
        companyName: lead.companyName,
        website: lead.website,
        contactName: lead.contactName,
        jobTitle: lead.jobTitle,
        businessEmail: lead.businessEmail,
        linkedInUrl: lead.linkedInUrl,
        telegramHandle: '',
        industry: lead.industry,
        location: lead.location,
        qualificationScore: lead.qualificationScore,
        status: lead.status,
        dataOrigin: 'sample',
        notes: lead.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    leafBatch.set(doc(db, 'outreachDrafts', makeDocId('out_sample')), {
      ownerId: uid,
      clientId: client1Id,
      campaignId: cmp1Id,
      leadId: sampleLeads[0].id,
      recipientSummary: 'Elena Vance (Sample) — Great Lakes Cold Storage (Sample)',
      tone: 'Consultative',
      subjectLines: [
        'Reducing carrier detention across your 6 Midwest docks',
        'Quick question on dock scheduling at Great Lakes Cold Storage',
        '14-day dock visibility layer for existing WMS stacks',
      ],
      selectedSubject: 'Reducing carrier detention across your 6 Midwest docks',
      coldEmail:
        'Hi Elena,\n\nManaging inbound carrier windows across multiple cold-chain hubs often leaves dock supervisors reconciling spreadsheets while trucks wait at the gate.\n\nNorthstar Freight Tech layers onto your existing WMS in 14 days to automate carrier appointment slots and cut detention delays without an IT overhaul.\n\nWould you be open to a brief 15-minute walkthrough next week?\n\nBest regards,\n[Your Name]',
      linkedInMessage:
        'Hi Elena — noticed your work leading warehouse operations across Great Lakes Cold Storage. Connecting with regional 3PL leaders focused on cutting dock congestion and carrier wait times.',
      followUpEmail:
        'Hi Elena,\n\nFollowing up briefly on my note regarding dock scheduling and carrier ETA visibility. Happy to share how regional 3PL teams deploy this alongside legacy WMS tools in under two weeks.\n\nOpen to a quick chat Thursday?\n\nBest,\n[Your Name]',
      approvalStatus: 'pending_review',
      approvedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await leafBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'sample_workspace');
  }
}

export async function purgeAllSearchAndActivityHistory(uid: string): Promise<void> {
  const historyCollections = ['prospectSearches', 'botConfigs', 'activities'] as const;
  for (const colName of historyCollections) {
    try {
      const snap = await getDocs(query(collection(db, colName), where('ownerId', '==', uid)));
      if (snap.empty) continue;
      for (let i = 0; i < snap.docs.length; i += 400) {
        const chunk = snap.docs.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch {
      // Non-fatal background cleanup
    }
  }

  try {
    const leadsSnap = await getDocs(query(collection(db, 'leads'), where('ownerId', '==', uid)));
    const legacyLeadDocs = leadsSnap.docs.filter((d) => d.id.startsWith('led_'));
    if (legacyLeadDocs.length > 0) {
      for (let i = 0; i < legacyLeadDocs.length; i += 400) {
        const chunk = legacyLeadDocs.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
  } catch {
    // Non-fatal background cleanup
  }
}

export async function clearWorkspaceData(uid: string, onlySample: boolean): Promise<void> {
  try {
    if (onlySample) {
      const sampleClientsSnap = await getDocs(
        query(collection(db, 'clients'), where('ownerId', '==', uid), where('dataOrigin', '==', 'sample'))
      );
      const sampleClientIds = sampleClientsSnap.docs.map((d) => d.id);
      if (sampleClientIds.length > 0) {
        const draftsSnap = await getDocs(
          query(collection(db, 'outreachDrafts'), where('ownerId', '==', uid))
        );
        const sampleDrafts = draftsSnap.docs.filter((d) =>
          sampleClientIds.includes(String(d.data().clientId ?? ''))
        );
        if (sampleDrafts.length > 0) {
          const batch = writeBatch(db);
          sampleDrafts.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      }
      for (const colName of ['leads', 'campaigns', 'strategies', 'onboardingSubmissions', 'clients']) {
        const snap = await getDocs(
          query(collection(db, colName), where('ownerId', '==', uid), where('dataOrigin', '==', 'sample'))
        );
        if (!snap.empty) {
          const batch = writeBatch(db);
          snap.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      }
    } else {
      const collections = [
        'outreachLists',
        'outreachDrafts',
        'leads',
        'campaigns',
        'strategies',
        'onboardingSubmissions',
        'prospectSearches',
        'botConfigs',
        'clients',
        'activities',
      ];
      for (const colName of collections) {
        const snap = await getDocs(query(collection(db, colName), where('ownerId', '==', uid)));
        if (!snap.empty) {
          const batch = writeBatch(db);
          snap.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      }
    }

    await logActivity(uid, {
      entityType: 'system',
      action: onlySample ? 'Sample Data Cleared' : 'Workspace Reset',
      description: onlySample
        ? 'Removed all sample workspace records.'
        : 'Cleared all clients, strategies, campaigns, leads, and drafts.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'workspace_cleanup');
  }
}

// --- Prospect Discovery Search CRUD ---

export async function createProspectSearch(
  uid: string,
  input: {
    clientId: string;
    industry: string;
    locations: string;
    companySize: string;
    keywords: string;
    decisionMakerTitles: string;
    results: DiscoveredProspect[];
    sources: GroundingSource[];
  }
): Promise<string> {
  const id = makeDocId('src');
  const path = `prospectSearches/${id}`;
  try {
    const cleanResults = input.results.slice(0, 25).map((r) => {
      const n = Number(r.fitScore);
      return {
        companyName: clip(r.companyName, 160) || 'Unnamed Organization',
        website: clip(r.website, 300),
        websiteVerified: Boolean(r.websiteVerified),
        industry: clip(r.industry, 120) || 'B2B',
        location: clip(r.location, 160) || 'Global',
        description: clip(r.description, 600),
        fitReason: clip(r.fitReason, 600),
        suggestedTitle: clip(r.suggestedTitle, 140) || 'Decision Maker',
        contactName: clip(r.contactName ?? '', 140),
        contactNameVerified: Boolean(r.contactNameVerified),
        businessEmail: clip(r.businessEmail ?? '', 254),
        emailSource: r.emailSource ?? 'none',
        emailReliability: r.emailReliability ?? 'not_listed',
        emailMxStatus: r.emailMxStatus ?? 'not_checked',
        linkedInUrl: clip(r.linkedInUrl ?? '', 300),
        linkedInSource: r.linkedInSource ?? 'none',
        instagramUrl: clip(r.instagramUrl ?? '', 300),
        tiktokUrl: clip(r.tiktokUrl ?? '', 300),
        socialVerified: Boolean(r.socialVerified),
        contactPageUrl: clip(r.contactPageUrl ?? '', 300),
        platform: clip(r.platform ?? '', 60),
        signals: clipList(r.signals, 8, 40),
        fitScore: Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 75,
        audited: Boolean(r.audited),
      };
    });
    const cleanSources = input.sources.slice(0, 30).map((s) => ({
      title: clip(s.title, 180) || 'Source',
      uri: clip(s.uri, 400),
    }));

    const safeIndustry = clip(input.industry, 160) || 'B2B';
    const safeLocations = clip(input.locations, 300) || 'Global';

    await setDoc(doc(db, 'prospectSearches', id), {
      ownerId: uid,
      clientId: clip(input.clientId, 128),
      industry: safeIndustry,
      locations: safeLocations,
      companySize: clip(input.companySize, 120) || 'Any B2B company size',
      keywords: clip(input.keywords, 1000) || 'B2B prospects',
      decisionMakerTitles: clip(input.decisionMakerTitles, 500),
      resultsCount: cleanResults.length,
      results: cleanResults,
      sources: cleanSources,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await logActivity(uid, {
      clientId: clip(input.clientId, 128),
      entityType: 'lead',
      action: 'Potential Clients Searched',
      description: `Generated ${cleanResults.length} AI-suggested organizations in ${safeIndustry} (${safeLocations}).`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteProspectSearch(uid: string, searchId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'prospectSearches', searchId));
    await logActivity(uid, {
      entityType: 'lead',
      action: 'Search Removed',
      description: 'Removed saved prospect discovery search.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `prospectSearches/${searchId}`);
  }
}

// --- LeadGen Agent Configuration & Schedule CRUD ---

export async function createBotConfig(
  uid: string,
  input: {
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
  }
): Promise<string> {
  const id = makeDocId('bot');
  const path = `botConfigs/${id}`;
  try {
    const safeName = clip(input.name, LIMITS.BOT_NAME) || 'LeadGen Agent Workflow';
    const rawCount = Number(input.prospectCount);
    const safeCount = Number.isFinite(rawCount) ? Math.max(1, Math.min(25, Math.round(rawCount))) : 6;
    await setDoc(doc(db, 'botConfigs', id), {
      ownerId: uid,
      clientId: clip(input.clientId, 128),
      campaignId: clip(input.campaignId, 128),
      name: safeName,
      industry: clip(input.industry, LIMITS.BOT_INDUSTRY) || 'General',
      locations: clip(input.locations, 300) || 'Global',
      companySize: clip(input.companySize, LIMITS.COMPANY_SIZE) || 'Any size',
      decisionMakerTitles: clip(input.decisionMakerTitles, 500) || 'Decision Maker / Creator',
      idealCustomerCriteria: clip(input.idealCustomerCriteria, LIMITS.BOT_KEYWORDS) || 'Target accounts and creators',
      prospectCount: safeCount,
      scheduleEnabled: Boolean(input.scheduleEnabled),
      scheduleFrequency: input.scheduleFrequency,
      scheduleTime: clip(input.scheduleTime, 10) || '09:00',
      outreachChannel: input.outreachChannel,
      outreachStartMode: input.outreachStartMode,
      outreachScheduledFor: clip(input.outreachScheduledFor, 40),
      botStatus: input.botStatus,
      nextRunAt: clip(input.nextRunAt, 40),
      lastRunAt: clip(input.lastRunAt, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: clip(input.clientId, 128),
      entityType: 'system',
      action: input.scheduleEnabled ? 'LeadGen Agent Scheduled' : 'LeadGen Agent Configured',
      description: `Configured LeadGen Agent "${safeName}"${
        input.scheduleEnabled ? ` (${input.scheduleFrequency.replace('_', ' ')})` : ''
      }.`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBotConfig(
  uid: string,
  botId: string,
  input: {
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
  },
  activityAction = 'LeadGen Agent Updated'
): Promise<void> {
  const path = `botConfigs/${botId}`;
  try {
    const safeName = clip(input.name, LIMITS.BOT_NAME) || 'LeadGen Agent Workflow';
    const rawCount = Number(input.prospectCount);
    const safeCount = Number.isFinite(rawCount) ? Math.max(1, Math.min(25, Math.round(rawCount))) : 6;
    await updateDoc(doc(db, 'botConfigs', botId), {
      clientId: clip(input.clientId, 128),
      campaignId: clip(input.campaignId, 128),
      name: safeName,
      industry: clip(input.industry, LIMITS.BOT_INDUSTRY) || 'General',
      locations: clip(input.locations, 300) || 'Global',
      companySize: clip(input.companySize, LIMITS.COMPANY_SIZE) || 'Any size',
      decisionMakerTitles: clip(input.decisionMakerTitles, 500) || 'Decision Maker / Creator',
      idealCustomerCriteria: clip(input.idealCustomerCriteria, LIMITS.BOT_KEYWORDS) || 'Target accounts and creators',
      prospectCount: safeCount,
      scheduleEnabled: Boolean(input.scheduleEnabled),
      scheduleFrequency: input.scheduleFrequency,
      scheduleTime: clip(input.scheduleTime, 10) || '09:00',
      outreachChannel: input.outreachChannel,
      outreachStartMode: input.outreachStartMode,
      outreachScheduledFor: clip(input.outreachScheduledFor, 40),
      botStatus: input.botStatus,
      nextRunAt: clip(input.nextRunAt, 40),
      lastRunAt: clip(input.lastRunAt, 40),
      updatedAt: serverTimestamp(),
    });
    await logActivity(uid, {
      clientId: clip(input.clientId, 128),
      entityType: 'system',
      action: activityAction,
      description: `Updated LeadGen Agent "${safeName}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBotConfig(uid: string, botId: string, name: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'botConfigs', botId));
    await logActivity(uid, {
      entityType: 'system',
      action: 'LeadGen Agent Deleted',
      description: `Removed LeadGen Agent workflow "${name}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `botConfigs/${botId}`);
  }
}
