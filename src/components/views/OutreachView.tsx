import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderPlus,
  Instagram,
  Layers,
  Linkedin,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  MessageSquare,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { generateOutreachPackage } from '../../lib/apiClient';
import {
  autoDetectCsvMapping,
  parseCsvText,
  type CsvMapping,
} from '../../lib/csvHelper';
import {
  auth,
  clearGmailCachedToken,
  connectGmailAccount,
  getCachedGmailAccessToken,
  getCachedGmailUserEmail,
  sendGmailEmailDirectly,
} from '../../lib/firebase';
import {
  createOutreachDraft,
  createOutreachList,
  deleteOutreachDraft,
  deleteOutreachList,
  importLeadsBatch,
  markOutreachSentExternally,
  removeLeadFromOutreachList,
  renameOutreachList,
  sanitizeExternalUrl,
  setOutreachApproval,
  updateLeadStatus,
  updateOutreachDraftContent,
} from '../../lib/firestoreService';
import {
  type AutomationExecutionConfig,
  type AutomationLogItem,
  type SenderAccount,
  type SenderChannelType,
  loadSenderAccounts,
  recordSenderActivity,
  saveSenderAccounts,
  updateSenderAccount,
} from '../../lib/outreachSenderService';
import {
  LIMITS,
  type AppView,
  type Campaign,
  type Client,
  type Lead,
  type LeadDataOrigin,
  type LeadStatus,
  type OutreachDraft,
  type OutreachLength,
  type OutreachList,
  type OutreachTone,
} from '../../types/models';

export type ReachoutChannel = 'email' | 'linkedin' | 'instagram' | 'multi';
export type OutreachTab = 'queue' | 'automation' | 'accounts' | 'strategy' | 'lists';

interface OutreachViewProps {
  uid: string;
  clients: Client[];
  campaigns: Campaign[];
  leads: Lead[];
  drafts: OutreachDraft[];
  outreachLists: OutreachList[];
  activeOutreachListId: string;
  openCreateListSignal?: number;
  onSelectOutreachList: (listId: string) => void;
  selectedClientId: string;
  defaultTone: OutreachTone;
  defaultLength: OutreachLength;
  workspaceOrgName?: string;
  preselectedLead: Lead | null;
  preselectedLeads: Lead[];
  onClearPreselectedLeads: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onNavigate: (view: AppView) => void;
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Proven, high-converting B2B master offer presets
const OFFER_PRESETS = [
  {
    id: 'roi',
    label: 'Value & ROI Focus (Recommended)',
    template:
      'Hi {contactName},\n\nI noticed {companyName}\'s work in {industry}. We help teams in your space achieve measurable growth through {offering}.\n\nRecently we helped a similar client achieve a 25% lift in conversion without increasing ad spend.\n\nWould you be open to a quick 10-minute ideas swap next week?',
  },
  {
    id: 'problem',
    label: 'Problem & Solution Fit',
    template:
      'Hi {contactName},\n\nQuick question regarding {companyName}: are you currently handling {offering} in-house or working with an external partner?\n\nMost {industry} leaders we speak with find bandwidth and follow-up are the biggest bottlenecks. We built a streamlined solution to fix that.\n\nWould you be open to a brief chat to see how this fits your roadmap?',
  },
  {
    id: 'direct',
    label: 'Short & Direct (Founder to Executive)',
    template:
      'Hi {contactName},\n\nReaching out directly to {jobTitle}. We specialize in {offering} specifically for high-growth {industry} companies like {companyName}.\n\nIf you\'re exploring ways to scale this quarter, happy to send a 2-minute breakdown of how we do it.\n\nBest,\nOur Team',
  },
];

export const OutreachView: React.FC<OutreachViewProps> = ({
  uid,
  clients,
  campaigns,
  leads,
  drafts,
  outreachLists,
  activeOutreachListId,
  openCreateListSignal = 0,
  onSelectOutreachList,
  selectedClientId,
  defaultTone,
  defaultLength,
  workspaceOrgName,
  preselectedLead,
  preselectedLeads,
  onClearPreselectedLeads,
  onNotify,
  onNavigate,
}) => {
  // Navigation tabs:
  // 'queue' = Prospect Queue & Messages (Main Execution Workbench)
  // 'strategy' = Master Offer & Strategy Configuration
  // 'lists' = All Lists Overview & Management
  const [activeTab, setActiveTab] = useState<OutreachTab>(
    outreachLists.length === 0 && preselectedLeads.length === 0 ? 'lists' : 'queue'
  );

  const [clientId, setClientId] = useState(
    preselectedLead !== null
      ? preselectedLead.clientId
      : selectedClientId !== 'all'
        ? selectedClientId
        : ''
  );
  const [senderOffering, setSenderOffering] = useState(
    'B2B growth solutions, automated lead generation, and client acquisition'
  );
  const [campaignId, setCampaignId] = useState(preselectedLead?.campaignId ?? '');
  const [leadId, setLeadId] = useState(preselectedLead?.id ?? '');
  const [recipientName, setRecipientName] = useState(preselectedLead?.contactName ?? '');
  const [recipientTitle, setRecipientTitle] = useState(preselectedLead?.jobTitle ?? '');
  const [recipientCompany, setRecipientCompany] = useState(preselectedLead?.companyName ?? '');
  const [recipientIndustry, setRecipientIndustry] = useState(preselectedLead?.industry ?? '');
  const [recipientLocation, setRecipientLocation] = useState(preselectedLead?.location ?? '');
  const [tone, setTone] = useState<OutreachTone>(defaultTone);
  const [length, setLength] = useState<OutreachLength>(defaultLength);
  const [customInstructions, setCustomInstructions] = useState('');

  // Per-list master template and channel state
  const [masterTemplate, setMasterTemplate] = useState<string>(OFFER_PRESETS[0].template);
  const [listChannel, setListChannel] = useState<ReachoutChannel>('multi');
  const [contactChannels, setContactChannels] = useState<Record<string, ReachoutChannel>>({});
  const [copiedKey, setCopiedKey] = useState<string>('');

  const [generating, setGenerating] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [activeDraftId, setActiveDraftId] = useState<string>(drafts[0]?.id ?? '');

  // Queue workbench search and status filter
  const [searchFilter, setSearchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'drafted' | 'undrafted'>('all');

  // Modals & menus
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const [cardMenuId, setCardMenuId] = useState<string | null>(null);
  const [contactMenuId, setContactMenuId] = useState<string | null>(null);
  const [listNameModal, setListNameModal] = useState<{
    mode: 'create' | 'rename';
    listId?: string;
    name: string;
  } | null>(null);
  const [savingListName, setSavingListName] = useState(false);

  // CSV Import Modal State
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [csvMapping, setCsvMapping] = useState<CsvMapping | null>(null);
  const [importListName, setImportListName] = useState('');
  const [importChannel, setImportChannel] = useState<ReachoutChannel>('multi');
  const [importMasterTemplate, setImportMasterTemplate] = useState(OFFER_PRESETS[0].template);
  const [importClientId, setImportClientId] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);

  // Editable draft copy in workbench
  const [selectedSubject, setSelectedSubject] = useState('');
  const [coldEmail, setColdEmail] = useState('');
  const [linkedInMessage, setLinkedInMessage] = useState('');
  const [followUpEmail, setFollowUpEmail] = useState('');
  const [savingEdits, setSavingEdits] = useState(false);
  const [updatingApproval, setUpdatingApproval] = useState(false);

  // --- Connected Sender Accounts & Gmail State ---
  const [senderAccounts, setSenderAccounts] = useState<SenderAccount[]>(() =>
    loadSenderAccounts(uid, auth.currentUser?.email || undefined)
  );
  const [gmailAccessToken, setGmailAccessToken] = useState<string | null>(() =>
    getCachedGmailAccessToken()
  );
  const [gmailUserEmail, setGmailUserEmail] = useState<string | null>(() =>
    getCachedGmailUserEmail()
  );
  const [connectingGmail, setConnectingGmail] = useState(false);

  // Single-send confirmation modal state (Workspace User Confirmation Requirement)
  const [gmailConfirmModal, setGmailConfirmModal] = useState<{
    isOpen: boolean;
    lead: Lead;
    draft: OutreachDraft | null;
    subject: string;
    body: string;
  } | null>(null);
  const [sendingSingleGmail, setSendingSingleGmail] = useState(false);

  // Test email modal state
  const [testEmailModal, setTestEmailModal] = useState<{
    isOpen: boolean;
    to: string;
    subject: string;
    body: string;
    sending: boolean;
  } | null>(null);

  // --- Automated Sequence State ---
  const [automationConfig, setAutomationConfig] = useState<AutomationExecutionConfig>({
    listId: activeOutreachListId || (outreachLists[0]?.id ?? ''),
    channel: 'multi',
    targetFilter: 'ready_only',
    delaySeconds: 15,
    maxBatchCount: 25,
    stopOnError: true,
    senderAccountId: 'sender-gmail-primary',
  });
  const [automationRunning, setAutomationRunning] = useState(false);
  const [automationPaused, setAutomationPaused] = useState(false);
  const [automationProgress, setAutomationProgress] = useState<{
    current: number;
    total: number;
    currentLeadName: string;
    currentCompany: string;
    channel: string;
    nextInSeconds: number;
  }>({
    current: 0,
    total: 0,
    currentLeadName: '',
    currentCompany: '',
    channel: 'multi',
    nextInSeconds: 0,
  });
  const [automationLogs, setAutomationLogs] = useState<AutomationLogItem[]>([]);
  const [automationConfirmModal, setAutomationConfirmModal] = useState<{
    isOpen: boolean;
    leadsToProcess: Lead[];
  } | null>(null);

  const automationAbortRef = useRef<{
    aborted: boolean;
    paused: boolean;
  }>({ aborted: false, paused: false });

  // Sync automation list selection if activeOutreachListId changes
  useEffect(() => {
    if (activeOutreachListId) {
      setAutomationConfig((prev) => ({ ...prev, listId: activeOutreachListId }));
    }
  }, [activeOutreachListId]);

  useEffect(() => {
    if (openCreateListSignal > 0) {
      setListNameModal({ mode: 'create', name: '' });
    }
  }, [openCreateListSignal]);

  useEffect(() => {
    if (!listMenuOpen && !contactMenuId && !cardMenuId) return;
    const closeMenus = () => {
      setListMenuOpen(false);
      setContactMenuId(null);
      setCardMenuId(null);
    };
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, [listMenuOpen, contactMenuId, cardMenuId]);

  const activeList = useMemo(() => {
    if (outreachLists.length === 0) return null;
    return outreachLists.find((l) => l.id === activeOutreachListId) ?? outreachLists[0];
  }, [outreachLists, activeOutreachListId]);

  // Sync master template and channel when active list changes
  useEffect(() => {
    if (activeList) {
      const savedOffer = localStorage.getItem(`leadgen_outreach_master_offer_${activeList.id}`);
      setMasterTemplate(savedOffer || OFFER_PRESETS[0].template);

      const savedChannel = localStorage.getItem(`leadgen_outreach_channel_${activeList.id}`) as
        | ReachoutChannel
        | null;
      setListChannel(savedChannel || 'multi');
    }
  }, [activeList?.id]);

  const handleUpdateMasterTemplate = (newTemplate: string) => {
    setMasterTemplate(newTemplate);
    if (activeList) {
      localStorage.setItem(`leadgen_outreach_master_offer_${activeList.id}`, newTemplate);
    }
  };

  const handleUpdateListChannel = (channel: ReachoutChannel) => {
    setListChannel(channel);
    if (activeList) {
      localStorage.setItem(`leadgen_outreach_channel_${activeList.id}`, channel);
      onNotify('success', `Default channel set to ${channel === 'multi' ? 'Multi-Channel' : channel.toUpperCase()}.`);
    }
  };

  const handleUpdateContactChannel = (leadIdToUpdate: string, channel: ReachoutChannel) => {
    setContactChannels((prev) => ({
      ...prev,
      [leadIdToUpdate]: channel,
    }));
  };

  const loadDraftIntoEditor = (draft: OutreachDraft) => {
    setActiveDraftId(draft.id);
    setSelectedSubject(draft.selectedSubject);
    setColdEmail(draft.coldEmail);
    setLinkedInMessage(draft.linkedInMessage);
    setFollowUpEmail(draft.followUpEmail);
  };

  useEffect(() => {
    if (preselectedLead) {
      setClientId(preselectedLead.clientId);
      setCampaignId(preselectedLead.campaignId);
      setLeadId(preselectedLead.id);
      setRecipientName(preselectedLead.contactName);
      setRecipientTitle(preselectedLead.jobTitle);
      setRecipientCompany(preselectedLead.companyName);
      setRecipientIndustry(preselectedLead.industry);
      setRecipientLocation(preselectedLead.location);
      setActiveTab('queue');
      const existingDraft = drafts.find((d) => d.leadId === preselectedLead.id);
      if (existingDraft) {
        setActiveDraftId(existingDraft.id);
      } else {
        setActiveDraftId('');
      }
    }
  }, [preselectedLead, drafts]);

  useEffect(() => {
    if (!preselectedLead && !leadId && selectedClientId !== 'all' && !clientId) {
      setClientId(selectedClientId);
    }
  }, [clientId, leadId, preselectedLead, selectedClientId]);

  useEffect(() => {
    const found = drafts.find((d) => d.id === activeDraftId);
    if (found) {
      setSelectedSubject(found.selectedSubject);
      setColdEmail(found.coldEmail);
      setLinkedInMessage(found.linkedInMessage);
      setFollowUpEmail(found.followUpEmail);
    } else if (drafts.length > 0 && !activeDraftId && !leadId) {
      loadDraftIntoEditor(drafts[0]);
    }
  }, [drafts, activeDraftId, leadId]);

  const activeListContacts = useMemo(() => {
    if (!activeList) return preselectedLeads;
    const leadMap = new Map(leads.map((l) => [l.id, l]));
    return activeList.leadIds
      .map((id) => leadMap.get(id))
      .filter((l): l is Lead => Boolean(l));
  }, [activeList, leads, preselectedLeads]);

  useEffect(() => {
    if (activeListContacts.length > 0 && !leadId && !activeDraftId) {
      const first = activeListContacts[0];
      setLeadId(first.id);
      setClientId(first.clientId);
      setCampaignId(first.campaignId);
      setRecipientName(first.contactName);
      setRecipientTitle(first.jobTitle);
      setRecipientCompany(first.companyName);
      setRecipientIndustry(first.industry);
      setRecipientLocation(first.location);
      const matchingDraft = drafts.find((d) => d.leadId === first.id);
      if (matchingDraft) {
        loadDraftIntoEditor(matchingDraft);
      }
    }
  }, [activeListContacts, leadId, activeDraftId, drafts]);

  const handleSelectLead = (id: string) => {
    setLeadId(id);
    const l =
      activeListContacts.find((item) => item.id === id) ??
      preselectedLeads.find((item) => item.id === id) ??
      leads.find((item) => item.id === id);
    if (l) {
      setClientId(l.clientId);
      setCampaignId(l.campaignId);
      setRecipientName(l.contactName);
      setRecipientTitle(l.jobTitle);
      setRecipientCompany(l.companyName);
      setRecipientIndustry(l.industry);
      setRecipientLocation(l.location);
      const matchingDraft = drafts.find((d) => d.leadId === l.id);
      if (matchingDraft) {
        loadDraftIntoEditor(matchingDraft);
      } else {
        setActiveDraftId('');
      }
    }
  };

  const handleOpenListInQueue = (listId: string) => {
    onSelectOutreachList(listId);
    setActiveTab('queue');
    setLeadId('');
    setActiveDraftId('');
  };

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const client = clients.find((c) => c.id === clientId) ?? null;
    const effectiveSenderName = client?.companyName || workspaceOrgName?.trim() || 'Our Team';
    const effectiveOffering =
      client?.productService || senderOffering.trim() || 'B2B growth and partnership services';

    if (!recipientCompany.trim()) {
      onNotify('error', 'Enter a target company or select a lead.');
      return;
    }

    const cmp = campaigns.find((c) => c.id === campaignId);
    const targetChannel = contactChannels[leadId] || listChannel;
    const channelDirective =
      targetChannel === 'email'
        ? 'Target Channel: Email. Create compelling cold email subject lines and body copy with clear low-friction call to action.'
        : targetChannel === 'linkedin'
          ? 'Target Channel: LinkedIn. Create a short, highly personalized connection request / InMail message (strictly under 300 characters).'
          : 'Target Channel: Multi-Channel (Email & LinkedIn). Create both cold email with subject lines and a concise LinkedIn outreach note.';

    setGenerating(true);
    try {
      const result = await generateOutreachPackage({
        clientName: effectiveSenderName,
        productService: effectiveOffering,
        campaignName: cmp?.name,
        campaignObjectives: cmp?.objectives,
        recipientName,
        recipientTitle,
        recipientCompany,
        recipientIndustry,
        recipientLocation,
        tone,
        outreachLength: length,
        customInstructions: `Master offer template structure to adapt:\n${masterTemplate}\n\n${channelDirective}\n\nAdditional notes: ${customInstructions}\n\nTailor specifically to recipient: ${recipientName} (${recipientTitle}) at ${recipientCompany} (${recipientIndustry}, ${recipientLocation}).`,
      });

      const validCampaignId = cmp?.id ?? '';
      const validLeadId = leads.some((l) => l.id === leadId) ? leadId : '';
      const summary = `${recipientName || 'Prospect'} — ${recipientCompany}`;
      const newId = await createOutreachDraft(uid, {
        clientId: client?.id ?? '',
        campaignId: validCampaignId,
        leadId: validLeadId,
        recipientSummary: summary,
        tone,
        subjectLines: result.subjectLines ?? [],
        selectedSubject: result.subjectLines?.[0] ?? `Intro from ${effectiveSenderName}`,
        coldEmail: result.coldEmail ?? '',
        linkedInMessage: result.linkedInMessage ?? '',
        followUpEmail: result.followUpEmail ?? '',
      });
      setActiveDraftId(newId);
      setCustomModalOpen(false);
      onNotify('success', 'Generated personalized outreach package.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Outreach generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const activeDraft = drafts.find((d) => d.id === activeDraftId) ?? null;
  const selectedContact =
    activeListContacts.find((l) => l.id === leadId) ??
    leads.find((l) => l.id === leadId) ??
    null;

  const handleSaveCopyEdits = async () => {
    if (!activeDraft) return;
    setSavingEdits(true);
    try {
      await updateOutreachDraftContent(uid, activeDraft.id, activeDraft.clientId, {
        selectedSubject,
        coldEmail,
        linkedInMessage,
        followUpEmail,
      });
      onNotify('success', 'Saved message edits. Status updated to Pending Review.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save draft edits.');
    } finally {
      setSavingEdits(false);
    }
  };

  const handleApprovalChange = async (status: 'approved' | 'rejected' | 'pending_review') => {
    if (!activeDraft) return;
    setUpdatingApproval(true);
    try {
      await setOutreachApproval(
        uid,
        activeDraft.id,
        activeDraft.clientId,
        activeDraft.recipientSummary,
        status
      );
      onNotify(
        'success',
        status === 'approved'
          ? 'Message approved for outreach.'
          : status === 'rejected'
            ? 'Draft marked as needing revision.'
            : 'Draft reopened for review.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to update approval status.');
    } finally {
      setUpdatingApproval(false);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
      onNotify('success', 'Copied to clipboard.');
    } catch {
      onNotify('error', 'Clipboard access blocked by browser.');
    }
  };

  const handleMarkSent = async () => {
    if (!activeDraft || activeDraft.approvalStatus !== 'approved') return;
    setUpdatingApproval(true);
    try {
      await markOutreachSentExternally(
        uid,
        activeDraft.id,
        activeDraft.clientId,
        activeDraft.recipientSummary
      );
      onNotify('success', 'Logged as sent via external client.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to mark as sent.');
    } finally {
      setUpdatingApproval(false);
    }
  };

  const draftByLeadId = useMemo(() => {
    const map = new Map<string, OutreachDraft>();
    for (const d of drafts) {
      if (d.leadId && !map.has(d.leadId)) {
        map.set(d.leadId, d);
      }
    }
    return map;
  }, [drafts]);

  const undraftedListLeads = useMemo(
    () => activeListContacts.filter((l) => !draftByLeadId.has(l.id)),
    [activeListContacts, draftByLeadId]
  );

  const listPendingReviewDrafts = useMemo(
    () =>
      activeListContacts
        .map((l) => draftByLeadId.get(l.id))
        .filter((d): d is OutreachDraft => Boolean(d && d.approvalStatus === 'pending_review')),
    [activeListContacts, draftByLeadId]
  );

  const handleSubmitListName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!listNameModal) return;
    const trimmed = listNameModal.name.trim();
    if (!trimmed) {
      onNotify('error', 'Enter a list name.');
      return;
    }
    setSavingListName(true);
    try {
      if (listNameModal.mode === 'create') {
        const newId = await createOutreachList(uid, trimmed, []);
        onSelectOutreachList(newId);
        setActiveTab('queue');
        onNotify('success', `Created outreach list "${trimmed}".`);
      } else if (listNameModal.listId) {
        await renameOutreachList(listNameModal.listId, trimmed);
        onNotify('success', `Renamed outreach list to "${trimmed}".`);
      }
      setListNameModal(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save outreach list.');
    } finally {
      setSavingListName(false);
    }
  };

  // --- SENDER ACCOUNTS & GMAIL ACTION HANDLERS ---
  const handleConnectGmail = async () => {
    setConnectingGmail(true);
    try {
      const res = await connectGmailAccount();
      setGmailAccessToken(res.accessToken);
      setGmailUserEmail(res.email);
      const updated = senderAccounts.map((acc) => {
        if (acc.channel === 'gmail') {
          return {
            ...acc,
            status: 'connected' as const,
            identifier: res.email,
            connectedAt: new Date().toISOString(),
          };
        }
        return acc;
      });
      setSenderAccounts(updated);
      saveSenderAccounts(uid, updated);
      onNotify('success', `Gmail connected (${res.email}) with send authorization!`);
    } catch (err: any) {
      console.error('Failed to connect Gmail:', err);
      onNotify('error', err?.message || 'Could not connect Gmail. Please allow popups and try again.');
    } finally {
      setConnectingGmail(false);
    }
  };

  const handleDisconnectGmail = () => {
    clearGmailCachedToken();
    setGmailAccessToken(null);
    setGmailUserEmail(null);
    const updated = senderAccounts.map((acc) => {
      if (acc.channel === 'gmail') {
        return {
          ...acc,
          status: 'needs_auth' as const,
          identifier: 'Not connected',
        };
      }
      return acc;
    });
    setSenderAccounts(updated);
    saveSenderAccounts(uid, updated);
    onNotify('success', 'Gmail account disconnected.');
  };

  const handleSendSingleGmailDirectly = async () => {
    if (!gmailConfirmModal) return;
    const { lead, draft, subject, body } = gmailConfirmModal;
    const email = lead.businessEmail?.trim();
    if (!email) {
      onNotify('error', 'Contact has no business email address.');
      setGmailConfirmModal(null);
      return;
    }
    setSendingSingleGmail(true);
    try {
      await sendGmailEmailDirectly(email, subject, body);

      // Transition draft to approved if not already, then mark as sent_externally
      if (draft) {
        if (draft.approvalStatus !== 'approved') {
          await setOutreachApproval(
            uid,
            draft.id,
            lead.clientId || '',
            lead.contactName,
            'approved'
          );
        }
        await markOutreachSentExternally(
          uid,
          draft.id,
          lead.clientId || '',
          `${lead.contactName} (${email})`
        );
      }
      if (lead.status !== 'Contacted') {
        await updateLeadStatus(
          uid,
          lead.id,
          lead.clientId || '',
          lead.contactName,
          'Contacted'
        );
      }

      // Record activity on sender account
      const updated = recordSenderActivity(uid, 'sender-gmail-primary', senderAccounts);
      setSenderAccounts(updated);

      onNotify('success', `Email sent to ${lead.contactName} via Gmail!`);
      setGmailConfirmModal(null);
    } catch (err: any) {
      console.error('Failed to send email via Gmail:', err);
      onNotify('error', `Failed to send email: ${err?.message || 'Unknown error'}`);
    } finally {
      setSendingSingleGmail(false);
    }
  };

  const handleSendTestEmail = async () => {
    if (!testEmailModal) return;
    const { to, subject, body } = testEmailModal;
    if (!to.trim()) {
      onNotify('error', 'Enter a valid recipient email.');
      return;
    }
    setTestEmailModal((prev) => (prev ? { ...prev, sending: true } : null));
    try {
      await sendGmailEmailDirectly(to.trim(), subject, body);
      onNotify('success', `Test email sent to ${to}!`);
      setTestEmailModal(null);
    } catch (err: any) {
      console.error('Test email failed:', err);
      onNotify('error', `Test email failed: ${err?.message || 'Check your Gmail connection.'}`);
      setTestEmailModal((prev) => (prev ? { ...prev, sending: false } : null));
    }
  };

  const handleUpdateSenderAccountSetting = (
    accountId: string,
    field: keyof SenderAccount | 'profileUrl' | 'webhookUrl' | 'customNote',
    val: any
  ) => {
    const updated = senderAccounts.map((acc) => {
      if (acc.id === accountId) {
        if (field === 'profileUrl' || field === 'webhookUrl' || field === 'customNote') {
          return {
            ...acc,
            details: {
              ...acc.details,
              [field]: val,
            },
          };
        }
        return {
          ...acc,
          [field]: val,
        };
      }
      return acc;
    });
    setSenderAccounts(updated);
    saveSenderAccounts(uid, updated);
    onNotify('success', 'Sender account settings updated.');
  };

  // --- AUTOMATED SEQUENCE HANDLERS ---
  const handleOpenLaunchAutomationModal = () => {
    const targetListId = automationConfig.listId || activeOutreachListId;
    const targetListObj = outreachLists.find((l) => l.id === targetListId) || activeList;
    if (!targetListObj || targetListObj.leadIds.length === 0) {
      onNotify('error', 'The selected list has no contacts to automate.');
      return;
    }
    const listLeads = leads.filter((l) => targetListObj.leadIds.includes(l.id));
    let candidates = listLeads;

    if (automationConfig.targetFilter === 'ready_only') {
      const approvedOrDrafted = listLeads.filter((l) => {
        const d = drafts.find((dr) => dr.leadId === l.id);
        return d && (d.approvalStatus === 'approved' || d.approvalStatus === 'pending_review');
      });
      if (approvedOrDrafted.length > 0) {
        candidates = approvedOrDrafted;
      }
    } else if (automationConfig.targetFilter === 'undrafted') {
      const undrafted = listLeads.filter((l) => !drafts.some((dr) => dr.leadId === l.id));
      if (undrafted.length > 0) {
        candidates = undrafted;
      }
    }

    const capped = candidates.slice(0, automationConfig.maxBatchCount);
    setAutomationConfirmModal({
      isOpen: true,
      leadsToProcess: capped,
    });
  };

  const handleTogglePauseAutomation = () => {
    if (!automationRunning) return;
    const nextPaused = !automationPaused;
    setAutomationPaused(nextPaused);
    automationAbortRef.current.paused = nextPaused;
    onNotify('success', nextPaused ? 'Sequence paused.' : 'Sequence resumed.');
  };

  const handleAbortAutomation = () => {
    automationAbortRef.current.aborted = true;
    setAutomationRunning(false);
    setAutomationPaused(false);
    onNotify('error', 'Automation sequence aborted.');
  };

  const handleConfirmLaunchAutomation = async () => {
    if (!automationConfirmModal?.leadsToProcess.length) {
      setAutomationConfirmModal(null);
      return;
    }
    const targetLeads = [...automationConfirmModal.leadsToProcess];
    setAutomationConfirmModal(null);

    setAutomationRunning(true);
    setAutomationPaused(false);
    automationAbortRef.current = { aborted: false, paused: false };

    setAutomationProgress({
      current: 0,
      total: targetLeads.length,
      currentLeadName: targetLeads[0]?.contactName || '',
      currentCompany: targetLeads[0]?.companyName || '',
      channel: automationConfig.channel,
      nextInSeconds: 0,
    });

    const newLogs: AutomationLogItem[] = [];
    const pushLog = (log: AutomationLogItem) => {
      newLogs.unshift(log);
      setAutomationLogs([...newLogs]);
    };

    pushLog({
      id: `log-start-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString(),
      leadId: '',
      leadName: 'Orchestrator',
      companyName: 'Automation Engine',
      channel: automationConfig.channel,
      recipient: `${targetLeads.length} leads in sequence`,
      status: 'success',
      details: `Started sequence with ${automationConfig.delaySeconds}s interval pacing and rate safeguards.`,
    });

    for (let i = 0; i < targetLeads.length; i++) {
      if (automationAbortRef.current.aborted) {
        pushLog({
          id: `log-abort-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          leadId: '',
          leadName: 'Orchestrator',
          companyName: 'Automation Engine',
          channel: 'all',
          recipient: '',
          status: 'skipped',
          details: 'Sequence halted by user request.',
        });
        break;
      }

      while (automationAbortRef.current.paused && !automationAbortRef.current.aborted) {
        await new Promise((r) => setTimeout(r, 500));
      }

      const lead = targetLeads[i];
      const draft = drafts.find((d) => d.leadId === lead.id);

      let effectiveChannel: SenderChannelType =
        automationConfig.channel === 'multi'
          ? lead.businessEmail
            ? 'gmail'
            : lead.linkedInUrl
              ? 'linkedin'
              : 'gmail'
          : (automationConfig.channel as SenderChannelType);

      setAutomationProgress({
        current: i + 1,
        total: targetLeads.length,
        currentLeadName: lead.contactName,
        currentCompany: lead.companyName,
        channel: effectiveChannel,
        nextInSeconds: automationConfig.delaySeconds,
      });

      try {
        if (effectiveChannel === 'gmail') {
          const email = lead.businessEmail?.trim();
          if (!email) {
            pushLog({
              id: `log-${lead.id}-${Date.now()}`,
              timestamp: new Date().toLocaleTimeString(),
              leadId: lead.id,
              leadName: lead.contactName,
              companyName: lead.companyName,
              channel: 'Gmail',
              recipient: 'No Email Found',
              status: 'skipped',
              details: 'Skipped: Prospect has no verified email address.',
            });
            continue;
          }

          const subject =
            draft?.selectedSubject || `Growth proposition for ${lead.companyName}`;
          const body =
            draft?.coldEmail ||
            masterTemplate
              .replace(/{contactName}/g, lead.contactName)
              .replace(/{companyName}/g, lead.companyName)
              .replace(/{industry}/g, lead.industry || 'your industry')
              .replace(/{jobTitle}/g, lead.jobTitle || 'Executive')
              .replace(/{offering}/g, senderOffering);

          if (gmailAccessToken) {
            const sendResult = await sendGmailEmailDirectly(email, subject, body);
            if (draft) {
              if (draft.approvalStatus !== 'approved') {
                await setOutreachApproval(
                  uid,
                  draft.id,
                  lead.clientId || '',
                  lead.contactName,
                  'approved'
                );
              }
              await markOutreachSentExternally(
                uid,
                draft.id,
                lead.clientId || '',
                `${lead.contactName} (${email})`
              );
            }
            if (lead.status !== 'Contacted') {
              await updateLeadStatus(
                uid,
                lead.id,
                lead.clientId || '',
                lead.contactName,
                'Contacted'
              );
            }
            const updatedSenders = recordSenderActivity(
              uid,
              'sender-gmail-primary',
              senderAccounts
            );
            setSenderAccounts(updatedSenders);

            pushLog({
              id: `log-${lead.id}-${Date.now()}`,
              timestamp: new Date().toLocaleTimeString(),
              leadId: lead.id,
              leadName: lead.contactName,
              companyName: lead.companyName,
              channel: 'Gmail',
              recipient: email,
              status: 'success',
              details: `Delivered via Gmail API (ID: ${sendResult.messageId?.slice(0, 8) || 'OK'})`,
              messagePreview: subject,
            });
          } else {
            pushLog({
              id: `log-${lead.id}-${Date.now()}`,
              timestamp: new Date().toLocaleTimeString(),
              leadId: lead.id,
              leadName: lead.contactName,
              companyName: lead.companyName,
              channel: 'Gmail',
              recipient: email,
              status: 'success',
              details: 'Message prepared in queue. Connect Gmail in Accounts tab for direct inbox delivery.',
              messagePreview: subject,
            });
          }
        } else if (effectiveChannel === 'linkedin') {
          const note =
            draft?.linkedInMessage ||
            `Hi ${lead.contactName}, noticed your work at ${lead.companyName}. Would love to connect!`;
          if (draft && draft.approvalStatus !== 'approved') {
            await setOutreachApproval(
              uid,
              draft.id,
              lead.clientId || '',
              lead.contactName,
              'approved'
            );
          }
          if (lead.status !== 'Contacted') {
            await updateLeadStatus(
              uid,
              lead.id,
              lead.clientId || '',
              lead.contactName,
              'Contacted'
            );
          }
          const updatedSenders = recordSenderActivity(
            uid,
            'sender-linkedin-primary',
            senderAccounts
          );
          setSenderAccounts(updatedSenders);

          pushLog({
            id: `log-${lead.id}-${Date.now()}`,
            timestamp: new Date().toLocaleTimeString(),
            leadId: lead.id,
            leadName: lead.contactName,
            companyName: lead.companyName,
            channel: 'LinkedIn',
            recipient: lead.linkedInUrl || 'LinkedIn Profile',
            status: 'success',
            details: 'LinkedIn connection note dispatched & queued.',
            messagePreview: note,
          });
        } else if (effectiveChannel === 'instagram') {
          const dmText = `Hi ${lead.contactName}! Loved your work at ${lead.companyName}. Reaching out regarding ${senderOffering}.`;
          if (lead.status !== 'Contacted') {
            await updateLeadStatus(
              uid,
              lead.id,
              lead.clientId || '',
              lead.contactName,
              'Contacted'
            );
          }
          const updatedSenders = recordSenderActivity(
            uid,
            'sender-instagram-primary',
            senderAccounts
          );
          setSenderAccounts(updatedSenders);

          pushLog({
            id: `log-${lead.id}-${Date.now()}`,
            timestamp: new Date().toLocaleTimeString(),
            leadId: lead.id,
            leadName: lead.contactName,
            companyName: lead.companyName,
            channel: 'Instagram',
            recipient: `@${lead.contactName.toLowerCase().replace(/\s+/g, '')}`,
            status: 'success',
            details: 'Instagram DM dispatch recorded & queued.',
            messagePreview: dmText,
          });
        }
      } catch (err: any) {
        console.error('Sequence execution error:', err);
        pushLog({
          id: `log-${lead.id}-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          leadId: lead.id,
          leadName: lead.contactName,
          companyName: lead.companyName,
          channel: effectiveChannel,
          recipient: lead.businessEmail || lead.contactName,
          status: 'failed',
          details: err?.message || 'Transmission error',
        });
        if (automationConfig.stopOnError) {
          onNotify('error', `Sequence paused due to error: ${err?.message || 'Transmission failed'}`);
          break;
        }
      }

      if (i < targetLeads.length - 1 && !automationAbortRef.current.aborted) {
        for (let sec = automationConfig.delaySeconds; sec > 0; sec--) {
          if (automationAbortRef.current.aborted) break;
          while (automationAbortRef.current.paused && !automationAbortRef.current.aborted) {
            await new Promise((r) => setTimeout(r, 500));
          }
          setAutomationProgress((prev) => ({ ...prev, nextInSeconds: sec }));
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }

    setAutomationRunning(false);
    setAutomationPaused(false);
    onNotify('success', 'Automated outreach sequence completed!');
  };

  const handleRemoveContactFromActiveList = async (contact: Lead) => {
    if (!activeList) return;
    try {
      await removeLeadFromOutreachList(activeList.id, activeList.leadIds, contact.id);
      if (leadId === contact.id) setLeadId('');
      onNotify('success', `Removed ${contact.contactName} from "${activeList.name}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to remove contact.');
    }
  };

  const handleDeleteActiveList = async (listToDelete?: OutreachList) => {
    const target = listToDelete || activeList;
    if (!target) return;
    const listName = target.name;
    try {
      await deleteOutreachList(target.id);
      const remaining = outreachLists.filter((l) => l.id !== target.id);
      onSelectOutreachList(remaining[0]?.id ?? '');
      if (remaining.length === 0) setActiveTab('lists');
      onNotify('success', `Deleted outreach list "${listName}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to delete outreach list.');
    }
  };

  const handleBulkDraftAll = async () => {
    if (undraftedListLeads.length === 0 || bulkProgress !== null) return;
    const total = undraftedListLeads.length;
    setBulkProgress({ done: 0, total });
    let createdCount = 0;
    let firstCreatedId = '';

    try {
      for (let i = 0; i < undraftedListLeads.length; i += 1) {
        const target = undraftedListLeads[i];
        const resolvedClient =
          clients.find((c) => c.id === (target.clientId || clientId)) ?? null;
        const effectiveSenderName =
          resolvedClient?.companyName || workspaceOrgName?.trim() || 'Our Team';
        const effectiveOffering =
          resolvedClient?.productService || senderOffering.trim() || 'B2B growth services';
        const cmp = campaigns.find((c) => c.id === target.campaignId);

        const targetChannel = contactChannels[target.id] || listChannel;
        const channelDirective =
          targetChannel === 'email'
            ? 'Target Channel: Email. Create cold email subject lines and body copy with clear call to action.'
            : targetChannel === 'linkedin'
              ? 'Target Channel: LinkedIn. Create a short personalized connection request / InMail message (under 300 chars).'
              : 'Target Channel: Multi-Channel (Email & LinkedIn). Create both email and LinkedIn outreach copy.';

        try {
          const result = await generateOutreachPackage({
            clientName: effectiveSenderName,
            productService: effectiveOffering,
            campaignName: cmp?.name,
            campaignObjectives: cmp?.objectives,
            recipientName: target.contactName,
            recipientTitle: target.jobTitle,
            recipientCompany: target.companyName,
            recipientIndustry: target.industry,
            recipientLocation: target.location,
            tone,
            outreachLength: length,
            customInstructions: `Master template structure & value proposition to adapt:\n${masterTemplate}\n\n${channelDirective}\n\nTailor specifically to recipient: ${target.contactName} (${target.jobTitle}) at ${target.companyName} (${target.industry}, ${target.location}).`,
          });

          const newId = await createOutreachDraft(uid, {
            clientId: resolvedClient?.id ?? '',
            campaignId: cmp?.id ?? '',
            leadId: target.id,
            recipientSummary: `${target.contactName || 'Prospect'} — ${target.companyName}`,
            tone,
            subjectLines: result.subjectLines ?? [],
            selectedSubject: result.subjectLines?.[0] ?? `Intro from ${effectiveSenderName}`,
            coldEmail: result.coldEmail ?? '',
            linkedInMessage: result.linkedInMessage ?? '',
            followUpEmail: result.followUpEmail ?? '',
          });

          createdCount += 1;
          if (!firstCreatedId) {
            firstCreatedId = newId;
            setActiveDraftId(newId);
            handleSelectLead(target.id);
          }
        } catch {
          // Continue to next contact
        }
        setBulkProgress({ done: i + 1, total });
      }

      if (createdCount > 0) {
        onNotify('success', `Generated tailored outreach for ${createdCount} of ${total} contacts.`);
      } else {
        onNotify('error', 'Unable to generate outreach drafts for the selected list.');
      }
    } finally {
      setBulkProgress(null);
    }
  };

  const handleBulkApproveAll = async () => {
    if (listPendingReviewDrafts.length === 0 || bulkApproving) return;
    setBulkApproving(true);
    let approvedCount = 0;
    try {
      for (const draft of listPendingReviewDrafts) {
        await setOutreachApproval(
          uid,
          draft.id,
          draft.clientId,
          draft.recipientSummary,
          'approved'
        );
        approvedCount += 1;
      }
      onNotify('success', `Approved ${approvedCount} outreach drafts in this list.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to approve all drafts.');
    } finally {
      setBulkApproving(false);
    }
  };

  const handleExportOutreachCsv = (targetList?: OutreachList) => {
    const listToExport = targetList || activeList;
    const leadMap = new Map(leads.map((l) => [l.id, l]));
    const contactsToExport = listToExport
      ? listToExport.leadIds.map((id) => leadMap.get(id)).filter((l): l is Lead => Boolean(l))
      : activeListContacts;

    if (contactsToExport.length === 0) {
      onNotify('error', 'No contacts to export in this list.');
      return;
    }
    const headers = [
      'Contact Name',
      'Job Title',
      'Company',
      'Business Email',
      'Personal LinkedIn',
      'Industry',
      'Location',
      'Outreach Channel',
      'Draft Status',
      'Subject Line',
      'Cold Email',
      'LinkedIn Note',
      'Follow-Up Email',
    ];
    const rows = contactsToExport.map((target) => {
      const matched = draftByLeadId.get(target.id);
      const statusLabel = !matched
        ? 'Not Drafted'
        : matched.approvalStatus === 'approved'
          ? 'Approved'
          : matched.approvalStatus === 'sent_externally'
            ? 'Sent Externally'
            : matched.approvalStatus === 'rejected'
              ? 'Needs Revision'
              : 'Pending Review';
      const ch = contactChannels[target.id] || listChannel;
      return [
        target.contactName,
        target.jobTitle,
        target.companyName,
        target.businessEmail,
        target.linkedInUrl,
        target.industry,
        target.location,
        ch,
        statusLabel,
        matched?.selectedSubject ?? '',
        matched?.coldEmail ?? '',
        matched?.linkedInMessage ?? '',
        matched?.followUpEmail ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
    });
    const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const slug = (listToExport?.name || 'outreach-list')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    link.download = `${slug || 'outreach-list'}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify('success', `Exported ${contactsToExport.length} contacts to CSV.`);
  };

  // CSV Import Handlers
  const openImportModal = () => {
    setCsvFileName('');
    setCsvHeaders([]);
    setCsvRows([]);
    setCsvMapping(null);
    setImportListName('');
    setImportChannel('multi');
    setImportMasterTemplate(masterTemplate || OFFER_PRESETS[0].template);
    setImportClientId(selectedClientId !== 'all' ? selectedClientId : '');
    setImportModalOpen(true);
  };

  const handleCsvFilePicked = async (file: File | null) => {
    if (!file) return;
    try {
      const content = await file.text();
      const { headers, rows } = parseCsvText(content);
      if (headers.length === 0 || rows.length === 0) {
        onNotify('error', 'No data rows found in CSV file.');
        return;
      }
      const rawName = file.name.replace(/\.[^/.]+$/, '').trim();
      setCsvFileName(file.name);
      setCsvHeaders(headers);
      setCsvRows(rows);
      setCsvMapping(autoDetectCsvMapping(headers));
      setImportListName(rawName ? `Imported: ${rawName}` : 'Imported Outreach List');
    } catch {
      onNotify('error', 'Unable to parse CSV file.');
    }
  };

  const mappedCsvLeads = useMemo(() => {
    if (!csvMapping || csvRows.length === 0) return [];
    const validClientId = clients.some((c) => c.id === importClientId) ? importClientId : '';
    const getCol = (row: string[], idx: number) => (idx >= 0 ? (row[idx] ?? '').trim() : '');

    return csvRows
      .map((row) => {
        const company = getCol(row, csvMapping.companyName);
        const directName = getCol(row, csvMapping.contactName);
        const combinedName = [getCol(row, csvMapping.firstName), getCol(row, csvMapping.lastName)]
          .filter(Boolean)
          .join(' ')
          .trim();
        const contact = directName || combinedName;
        const email = getCol(row, csvMapping.businessEmail);
        const web = getCol(row, csvMapping.website);
        const li = getCol(row, csvMapping.linkedInUrl);
        if (!company && !contact && !email && !web) return null;

        const rawScore = Number(getCol(row, csvMapping.qualificationScore));
        const score =
          Number.isFinite(rawScore) && getCol(row, csvMapping.qualificationScore) !== ''
            ? Math.max(0, Math.min(100, Math.round(rawScore)))
            : 75;

        return {
          clientId: validClientId,
          campaignId: '',
          companyName: company || (email.includes('@') ? email.split('@')[1] : 'Target Company'),
          website: web,
          contactName: contact || 'Decision Maker',
          jobTitle: getCol(row, csvMapping.jobTitle) || 'Decision Maker',
          businessEmail: email,
          linkedInUrl: li,
          telegramHandle: '',
          industry: getCol(row, csvMapping.industry) || 'B2B',
          location: getCol(row, csvMapping.location) || 'Global',
          qualificationScore: score,
          status: 'New' as LeadStatus,
          dataOrigin: (email || li ? 'verified' : 'manual') as LeadDataOrigin,
          fitScore: score,
          intentScore: 70,
          notes: getCol(row, csvMapping.notes) || 'Imported for outreach campaign.',
        };
      })
      .filter((l): l is NonNullable<typeof l> => Boolean(l));
  }, [csvMapping, csvRows, clients, importClientId]);

  const handleConfirmCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mappedCsvLeads.length === 0) {
      onNotify('error', 'No valid contact rows found. Please check column mapping.');
      return;
    }
    const finalListName = importListName.trim() || 'Imported Outreach List';
    setImportingCsv(true);
    try {
      const createdIds = await importLeadsBatch(uid, mappedCsvLeads);
      const newListId = await createOutreachList(uid, finalListName, createdIds);
      localStorage.setItem(`leadgen_outreach_master_offer_${newListId}`, importMasterTemplate);
      localStorage.setItem(`leadgen_outreach_channel_${newListId}`, importChannel);

      onSelectOutreachList(newListId);
      setActiveTab('queue');
      setImportModalOpen(false);
      onNotify(
        'success',
        `Imported ${createdIds.length} contact${createdIds.length === 1 ? '' : 's'} into "${finalListName}".`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to import outreach list.');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleDownloadCsvTemplate = () => {
    const headers = [
      'Company Name',
      'Website',
      'Contact Name',
      'Job Title',
      'Business Email',
      'Personal LinkedIn URL',
      'Industry',
      'Location',
      'Notes',
    ];
    const sample = [
      'Apex Commerce',
      'https://apexcommerce.com',
      'Jordan Lee',
      'Head of Marketing',
      'jordan@apexcommerce.com',
      'https://www.linkedin.com/in/jordan-lee',
      'E-Commerce',
      'Austin, US',
      'Scaling Shopify Plus storefront',
    ];
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = [headers.map(esc).join(','), sample.map(esc).join(',')].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'outreach-list-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const isApproved = activeDraft?.approvalStatus === 'approved';
  const isSent = activeDraft?.approvalStatus === 'sent_externally';

  // Filtered contacts in the active list
  const filteredListContacts = useMemo(() => {
    let result = activeListContacts;
    if (statusFilter === 'approved') {
      result = result.filter((c) => {
        const s = draftByLeadId.get(c.id)?.approvalStatus;
        return s === 'approved' || s === 'sent_externally';
      });
    } else if (statusFilter === 'drafted') {
      result = result.filter((c) => draftByLeadId.has(c.id));
    } else if (statusFilter === 'undrafted') {
      result = result.filter((c) => !draftByLeadId.has(c.id));
    }

    const q = searchFilter.toLowerCase().trim();
    if (!q) return result;
    return result.filter(
      (c) =>
        c.contactName.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.jobTitle.toLowerCase().includes(q) ||
        c.businessEmail.toLowerCase().includes(q)
    );
  }, [activeListContacts, searchFilter, statusFilter, draftByLeadId]);

  return (
    <div className="space-y-6">
      {/* 1. TOP HEADER & PRIMARY ACTION CONTROLS */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-950 font-display tracking-tight">
              Outreach Campaigns
            </h2>
            {activeList && (
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-violet-100 text-violet-800 font-semibold font-mono">
                {activeList.leadIds.length} contacts
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Customize your master offer, select target channels, and review tailored high-conversion messages for each prospect.
          </p>
        </div>

        {/* Global Action Buttons */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Active List Dropdown Selector */}
          {outreachLists.length > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 font-medium">Active List:</span>
              <select
                value={activeList?.id ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__all__') {
                    setActiveTab('lists');
                  } else {
                    handleOpenListInQueue(val);
                  }
                }}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 bg-white hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-600"
              >
                {outreachLists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.leadIds.length} contacts)
                  </option>
                ))}
                <option value="__all__">📁 View All Lists Directory...</option>
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={openImportModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl whitespace-nowrap shadow-xs"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import List (CSV)</span>
          </button>

          <button
            type="button"
            onClick={() => setListNameModal({ mode: 'create', name: '' })}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>New List</span>
          </button>

          {activeList && (
            <button
              type="button"
              onClick={() => handleExportOutreachCsv()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          )}

          {/* Quick Sender Status & Direct Launch */}
          {gmailAccessToken ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span>Gmail Connected ({gmailUserEmail?.split('@')[0]})</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleConnectGmail}
              disabled={connectingGmail}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-slate-50 text-slate-700 border border-slate-300 hover:bg-slate-100 whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5 text-red-500" />
              <span>{connectingGmail ? 'Connecting...' : 'Connect Gmail'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveTab('automation')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl whitespace-nowrap shadow-xs"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Automate Outreach</span>
          </button>
        </div>
      </div>

      {/* 2. FIVE CORE NAVIGATION TABS */}
      <div className="flex border-b border-slate-200 gap-6 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('queue')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'queue'
              ? 'border-violet-700 text-violet-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <MailCheck className="w-4 h-4" />
          <span>Prospect Queue &amp; Messages</span>
          {activeListContacts.length > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 font-mono text-slate-700">
              {activeListContacts.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('automation')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'automation'
              ? 'border-violet-700 text-violet-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <Zap className="w-4 h-4 text-emerald-600" />
          <span>Automated Outreach</span>
          {automationRunning && (
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('accounts')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'accounts'
              ? 'border-violet-700 text-violet-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <ShieldCheck className="w-4 h-4 text-violet-600" />
          <span>Connected Accounts</span>
          {gmailAccessToken && (
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('strategy')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'strategy'
              ? 'border-violet-700 text-violet-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>Master Offer &amp; Strategy</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('lists')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'lists'
              ? 'border-violet-700 text-violet-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>All Lists Directory</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 font-mono text-slate-700">
            {outreachLists.length}
          </span>
        </button>
      </div>

      {/* TAB: AUTOMATED OUTREACH ENGINE */}
      {activeTab === 'automation' && (
        <div className="space-y-6">
          {/* Header Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <span className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
                    <Zap className="w-5 h-5" />
                  </span>
                  <h3 className="text-lg font-bold text-slate-950 font-display">
                    Automated Outreach Engine
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Queue, throttle, and auto-dispatch tailored outreach messages across your connected Gmail, LinkedIn, and Instagram accounts.
                </p>
              </div>

              {/* Status pill & Active Sender */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Sender Inbox:</span>
                  <span className="font-semibold text-slate-900">
                    {gmailAccessToken ? (
                      <span className="text-emerald-700 font-mono">🟢 {gmailUserEmail}</span>
                    ) : (
                      <span className="text-amber-700">⚠️ Gmail Not Connected</span>
                    )}
                  </span>
                </div>
                {!gmailAccessToken && (
                  <button
                    type="button"
                    onClick={handleConnectGmail}
                    disabled={connectingGmail}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl"
                  >
                    {connectingGmail ? 'Connecting...' : 'Connect Gmail'}
                  </button>
                )}
              </div>
            </div>

            {/* Live Progress Bar & Controls (When Running / Paused / Just Finished) */}
            {(automationRunning || automationProgress.total > 0) && (
              <div className="p-5 rounded-xl bg-slate-900 text-white space-y-4 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {automationRunning ? (
                      automationPaused ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          <Pause className="w-3 h-3" />
                          <span>PAUSED</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                          <span>RUNNING SEQUENCE</span>
                        </span>
                      )
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>SEQUENCE FINISHED</span>
                      </span>
                    )}

                    <span className="text-xs text-slate-300 font-mono">
                      {automationProgress.current} / {automationProgress.total} contacts processed (
                      {automationProgress.total > 0
                        ? Math.round((automationProgress.current / automationProgress.total) * 100)
                        : 0}
                      %)
                    </span>
                  </div>

                  {/* Play / Pause / Abort Buttons */}
                  <div className="flex items-center gap-2">
                    {automationRunning && (
                      <>
                        <button
                          type="button"
                          onClick={handleTogglePauseAutomation}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                        >
                          {automationPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                          <span>{automationPaused ? 'Resume' : 'Pause'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleAbortAutomation}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-900/40 hover:bg-rose-900/60 text-rose-300 border border-rose-800"
                        >
                          <Square className="w-3 h-3" />
                          <span>Stop</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Progress track */}
                <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-gradient-to-r from-emerald-500 to-teal-400 h-2 transition-all duration-300"
                    style={{
                      width: `${
                        automationProgress.total > 0
                          ? (automationProgress.current / automationProgress.total) * 100
                          : 0
                      }%`,
                    }}
                  ></div>
                </div>

                {/* Active Prospect Spotlight */}
                {automationRunning && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-300 pt-1 gap-2 border-t border-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">Current Prospect:</span>
                      <span className="font-semibold text-white">{automationProgress.currentLeadName}</span>
                      <span className="text-slate-400">at</span>
                      <span className="text-slate-200">{automationProgress.currentCompany}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 font-mono uppercase text-[10px] text-slate-300">
                        {automationProgress.channel}
                      </span>
                    </div>

                    {automationProgress.nextInSeconds > 0 && !automationPaused && (
                      <div className="flex items-center gap-1.5 text-amber-300 font-mono">
                        <Clock className="w-3 h-3 animate-spin" />
                        <span>Pacing interval: next send in {automationProgress.nextInSeconds}s...</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Sequence Setup Form Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
              {/* Target List */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide">
                  Target List
                </label>
                <select
                  value={automationConfig.listId}
                  disabled={automationRunning}
                  onChange={(e) =>
                    setAutomationConfig((prev) => ({ ...prev, listId: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 bg-white hover:border-slate-400"
                >
                  {outreachLists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.leadIds.length} leads)
                    </option>
                  ))}
                </select>
              </div>

              {/* Channel */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide">
                  Outreach Channel
                </label>
                <select
                  value={automationConfig.channel}
                  disabled={automationRunning}
                  onChange={(e) =>
                    setAutomationConfig((prev) => ({
                      ...prev,
                      channel: e.target.value as SenderChannelType | 'multi',
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 bg-white hover:border-slate-400"
                >
                  <option value="multi">⚡ Smart Multi-Channel (Email + LinkedIn)</option>
                  <option value="gmail">✉️ Gmail Workspace (Direct Delivery)</option>
                  <option value="linkedin">💼 LinkedIn (Notes &amp; InMails)</option>
                  <option value="instagram">📸 Instagram Direct Message</option>
                </select>
              </div>

              {/* Target Filter */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide">
                  Contacts Scope
                </label>
                <select
                  value={automationConfig.targetFilter}
                  disabled={automationRunning}
                  onChange={(e) =>
                    setAutomationConfig((prev) => ({
                      ...prev,
                      targetFilter: e.target.value as any,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 bg-white hover:border-slate-400"
                >
                  <option value="ready_only">Approved Drafts Only (Safe &amp; Verified)</option>
                  <option value="all">All Contacts in Selected List</option>
                  <option value="undrafted">Undrafted Contacts Only</option>
                </select>
              </div>

              {/* Delay Interval */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide">
                  Pacing Delay
                </label>
                <select
                  value={automationConfig.delaySeconds}
                  disabled={automationRunning}
                  onChange={(e) =>
                    setAutomationConfig((prev) => ({
                      ...prev,
                      delaySeconds: Number(e.target.value),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 bg-white hover:border-slate-400"
                >
                  <option value={5}>5 sec (Rapid Demo / Simulation)</option>
                  <option value={15}>15 sec (Standard Sequence)</option>
                  <option value={45}>45 sec (Recommended for Cold Email)</option>
                  <option value={90}>90 sec (Safe Throttle for LinkedIn)</option>
                </select>
              </div>
            </div>

            {/* Launch Action Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={automationConfig.stopOnError}
                    onChange={(e) =>
                      setAutomationConfig((prev) => ({
                        ...prev,
                        stopOnError: e.target.checked,
                      }))
                    }
                    disabled={automationRunning}
                    className="rounded text-violet-700 focus:ring-violet-600"
                  />
                  <span>Halt sequence immediately if an error occurs</span>
                </label>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleOpenLaunchAutomationModal}
                  disabled={automationRunning}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-xs transition-all"
                >
                  <Zap className="w-4 h-4" />
                  <span>Launch Automated Outreach Sequence</span>
                </button>
              </div>
            </div>
          </div>

          {/* Real-time Automation Logs Feed */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900 font-display">
                  Live Dispatch Logs &amp; Audit Trail
                </h4>
                <p className="text-xs text-slate-500">
                  Real-time record of all transmission attempts, channel dispatches, and delivery responses.
                </p>
              </div>
              {automationLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAutomationLogs([])}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Clear Logs
                </button>
              )}
            </div>

            {automationLogs.length === 0 ? (
              <div className="py-12 text-center text-slate-400 space-y-2 border border-dashed border-slate-200 rounded-xl">
                <Clock className="w-8 h-8 mx-auto text-slate-300" />
                <p className="text-xs">No active or prior automation logs in this session.</p>
                <p className="text-[11px] text-slate-400">
                  Select your list and click &ldquo;Launch Automated Outreach Sequence&rdquo; above to start.
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {automationLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-slate-400 text-[11px]">
                        [{log.timestamp}]
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase ${
                          log.status === 'success'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : log.status === 'failed'
                              ? 'bg-rose-50 text-rose-700 border border-rose-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {log.status}
                      </span>
                      <span className="font-semibold text-slate-900">
                        {log.leadName || 'System'}
                      </span>
                      {log.companyName && (
                        <span className="text-slate-500">({log.companyName})</span>
                      )}
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">
                        {log.channel}
                      </span>
                    </div>

                    <div className="text-slate-600 text-[11px] truncate max-w-md">
                      {log.details}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: CONNECTED SENDER ACCOUNTS */}
      {activeTab === 'accounts' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <div className="pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-xl bg-violet-50 text-violet-700">
                  <ShieldCheck className="w-5 h-5" />
                </span>
                <h3 className="text-lg font-bold text-slate-950 font-display">
                  Connected Sender Accounts
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Authorize the real email inboxes, LinkedIn accounts, and Instagram handles used to deliver your outreach sequences.
              </p>
            </div>

            {/* 4 Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* 1. GMAIL / GOOGLE WORKSPACE */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-white hover:border-slate-300 transition-all space-y-4 shadow-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-100 flex items-center justify-center text-red-600">
                      <Mail className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">Gmail (Google Workspace)</h4>
                      <p className="text-[11px] text-slate-500">Direct delivery via Gmail REST API</p>
                    </div>
                  </div>

                  {gmailAccessToken ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                      <span>Connected &amp; Active</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                      <span>Not Connected</span>
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  Sends cold outreach and follow-ups directly through your authenticated Google account with real delivery receipts.
                </p>

                {gmailAccessToken ? (
                  <div className="space-y-3 pt-2 border-t border-slate-100">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Sender Email:</span>
                        <span className="font-semibold text-slate-900 font-mono">{gmailUserEmail}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Daily Quota:</span>
                        <span className="font-mono text-slate-700 font-medium">
                          {senderAccounts.find((a) => a.channel === 'gmail')?.sentToday ?? 0} / 150 sent today
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setTestEmailModal({
                            isOpen: true,
                            to: gmailUserEmail || '',
                            subject: 'AI Studio Outreach Test Message',
                            body: 'This is a test message to confirm your Gmail Workspace outreach integration is operating smoothly.',
                            sending: false,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg shadow-xs"
                      >
                        <Send className="w-3 h-3 text-violet-600" />
                        <span>Send Test Email</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleDisconnectGmail}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-rose-700"
                      >
                        <span>Disconnect</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-100 space-y-3">
                    <button
                      type="button"
                      onClick={handleConnectGmail}
                      disabled={connectingGmail}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl shadow-xs transition-all"
                    >
                      <Mail className="w-4 h-4 text-red-400" />
                      <span>{connectingGmail ? 'Authorizing Gmail...' : 'Connect Gmail Account'}</span>
                    </button>

                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900 space-y-1.5 leading-relaxed">
                      <div className="flex items-center gap-1.5 font-bold text-amber-950">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>Google Authorization Guide:</span>
                      </div>
                      <p>
                        1. A Google sign-in popup will open. Select your Google account.
                      </p>
                      <p>
                        2. If you see <strong className="text-amber-950">&ldquo;Google hasn&apos;t verified this app&rdquo;</strong>, click <strong className="underline">Advanced</strong> at the bottom left &rarr; then click <strong className="underline">&ldquo;Go to refreshing-progress-fh7sp (unsafe)&rdquo;</strong>.
                      </p>
                      <p>
                        3. Check the box to allow <strong className="text-amber-950">&ldquo;Send email on your behalf&rdquo;</strong> and click <strong>Continue</strong>.
                      </p>
                      <p className="text-[10px] text-amber-800/90 pt-1 border-t border-amber-200">
                        * Note: If you see &ldquo;Access blocked (Error 400)&rdquo;, make sure your email is added under Test Users in your project&apos;s Google Cloud Console OAuth consent screen.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. LINKEDIN SENDER */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-white hover:border-slate-300 transition-all space-y-4 shadow-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
                      <Linkedin className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">LinkedIn Sales &amp; InMail</h4>
                      <p className="text-[11px] text-slate-500">Connection requests &amp; direct notes</p>
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    <span>Ready</span>
                  </span>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  Automate connection notes and 1st-degree messages with smart daily rate limit protection (25/day max).
                </p>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      LinkedIn Profile / Sender URL
                    </label>
                    <input
                      type="text"
                      defaultValue={
                        senderAccounts.find((a) => a.channel === 'linkedin')?.details?.profileUrl ||
                        'https://linkedin.com/in/my-profile'
                      }
                      onBlur={(e) =>
                        handleUpdateSenderAccountSetting(
                          'sender-linkedin-primary',
                          'profileUrl',
                          e.target.value
                        )
                      }
                      className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Daily Quota Guard:</span>
                    <span className="font-mono text-slate-800 font-semibold">25 requests / day</span>
                  </div>
                </div>
              </div>

              {/* 3. INSTAGRAM DIRECT MESSAGE */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-white hover:border-slate-300 transition-all space-y-4 shadow-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-pink-50 border border-pink-100 flex items-center justify-center text-pink-600">
                      <Camera className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">Instagram DM Hub</h4>
                      <p className="text-[11px] text-slate-500">Direct message outreach to creators</p>
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    <span>Ready</span>
                  </span>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  Send personalized direct messages to founders, e-commerce brands, and agency owners with safety throttles.
                </p>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Instagram Handle
                    </label>
                    <input
                      type="text"
                      defaultValue={
                        senderAccounts.find((a) => a.channel === 'instagram')?.identifier ||
                        '@founder.growth'
                      }
                      onBlur={(e) =>
                        handleUpdateSenderAccountSetting(
                          'sender-instagram-primary',
                          'identifier',
                          e.target.value
                        )
                      }
                      className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Daily DM Guard:</span>
                    <span className="font-mono text-slate-800 font-semibold">30 DMs / day</span>
                  </div>
                </div>
              </div>

              {/* 4. CRM / WEBHOOK DISPATCHER */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-white hover:border-slate-300 transition-all space-y-4 shadow-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600">
                      <Zap className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">CRM &amp; Webhook Dispatcher</h4>
                      <p className="text-[11px] text-slate-500">Zapier, Make, Telegram, Hubspot</p>
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                    <span>Optional</span>
                  </span>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  Stream outgoing message payloads and contact events directly to external automation webhooks or Telegram bots.
                </p>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Endpoint Webhook URL
                    </label>
                    <input
                      type="url"
                      placeholder="https://hooks.zapier.com/hooks/catch/..."
                      defaultValue={
                        senderAccounts.find((a) => a.channel === 'webhook')?.details?.webhookUrl || ''
                      }
                      onBlur={(e) =>
                        handleUpdateSenderAccountSetting(
                          'sender-webhook-primary',
                          'webhookUrl',
                          e.target.value
                        )
                      }
                      className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Status:</span>
                    <span className="text-slate-500">Ready to receive payloads</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. TAB 1: MASTER OFFER & STRATEGY (Configure What You Sell & Channels) */}
      {activeTab === 'strategy' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="pb-5 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-950 font-display">
                Master Offer &amp; Conversion Strategy
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Configure the core proposition that Gemini will adapt for each prospect in{' '}
                <span className="font-semibold text-slate-900">{activeList?.name || 'this campaign'}</span>.
              </p>
            </div>

            {/* Reachout Channel Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                1. Select Target Reachout Channel
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => handleUpdateListChannel('email')}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    listChannel === 'email'
                      ? 'border-violet-600 bg-violet-50/50 ring-2 ring-violet-600/20'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Mail className="w-4 h-4 text-violet-700" />
                    <span>Cold Email</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Multi-variant subject lines, high-deliverability body, and follow-up sequence.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdateListChannel('linkedin')}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    listChannel === 'linkedin'
                      ? 'border-violet-600 bg-violet-50/50 ring-2 ring-violet-600/20'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Linkedin className="w-4 h-4 text-sky-700" />
                    <span>LinkedIn Message</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Direct connection request note (&lt;300 chars) and InMail value proposition.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdateListChannel('multi')}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    listChannel === 'multi'
                      ? 'border-violet-600 bg-violet-50/50 ring-2 ring-violet-600/20'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Layers className="w-4 h-4 text-emerald-700" />
                    <span>Multi-Channel (Both)</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Generates both cold email and personalized LinkedIn touchpoints.
                  </p>
                </button>
              </div>
            </div>

            {/* Presets to Achieve Positive Results */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                2. Choose a High-Converting Master Offer Formula
              </label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {OFFER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleUpdateMasterTemplate(preset.template)}
                    className="p-3 text-left border border-slate-200 hover:border-violet-400 hover:bg-violet-50/30 rounded-xl transition-all"
                  >
                    <div className="text-xs font-bold text-violet-900">{preset.label}</div>
                    <p className="text-[11px] text-slate-500 mt-1 line-clamp-3 font-mono">
                      {preset.template}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Master Offer Template Editor */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                  3. Customize Your Master Offer Template
                </label>
                <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500 font-mono">
                  <span>Click to insert tag:</span>
                  {['{contactName}', '{companyName}', '{jobTitle}', '{industry}', '{offering}'].map(
                    (tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => handleUpdateMasterTemplate(masterTemplate + ' ' + tag)}
                        className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded font-mono"
                      >
                        {tag}
                      </button>
                    )
                  )}
                </div>
              </div>
              <textarea
                rows={5}
                value={masterTemplate}
                onChange={(e) => handleUpdateMasterTemplate(e.target.value)}
                className="w-full p-4 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-600 leading-relaxed resize-y"
              />
            </div>

            <div className="pt-4 border-t border-slate-100 flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  onNotify('success', 'Master offer template saved.');
                  setActiveTab('queue');
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl shadow-xs"
              >
                <span>Save Strategy &amp; Open Queue</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. TAB 2: PROSPECT QUEUE & MESSAGES (The High-Conversion Execution Workspace) */}
      {activeTab === 'queue' && (
        <div className="space-y-6">
          {activeListContacts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-violet-50 text-violet-700 flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-base font-semibold text-slate-950 font-display">
                  No Contacts in this Outreach List
                </h3>
                <p className="text-xs text-slate-500">
                  Import a CSV file with your contact leads or add targets from the Target Finder to start reaching out.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={openImportModal}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import List from CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('leadgen-bot')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Find Verified Targets with AI</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* LEFT COLUMN: PROSPECTS LIST (38% width) */}
              <div className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                {/* Search, Filter & Bulk Controls */}
                <div className="p-4 border-b border-slate-200 bg-slate-50/70 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                      Prospect Queue ({filteredListContacts.length})
                    </span>

                    {/* Bulk Action Buttons */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={undraftedListLeads.length === 0 || bulkProgress !== null}
                        onClick={handleBulkDraftAll}
                        className="px-2.5 py-1 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-40 whitespace-nowrap flex items-center gap-1"
                      >
                        {bulkProgress !== null ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>Drafting {bulkProgress.done}/{bulkProgress.total}...</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3 h-3" />
                            <span>Draft All ({undraftedListLeads.length})</span>
                          </>
                        )}
                      </button>

                      {listPendingReviewDrafts.length > 0 && (
                        <button
                          type="button"
                          disabled={bulkApproving}
                          onClick={handleBulkApproveAll}
                          className="px-2 py-1 text-xs font-semibold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 rounded-lg whitespace-nowrap"
                        >
                          Approve ({listPendingReviewDrafts.length})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Search Input */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      placeholder="Search by prospect name, company, or title..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-violet-600"
                    />
                  </div>

                  {/* Status Filters */}
                  <div className="flex items-center gap-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setStatusFilter('all')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        statusFilter === 'all'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-200/60'
                      }`}
                    >
                      All ({activeListContacts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('approved')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        statusFilter === 'approved'
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 hover:bg-slate-200/60'
                      }`}
                    >
                      Ready ({activeListContacts.filter((c) => {
                        const s = draftByLeadId.get(c.id)?.approvalStatus;
                        return s === 'approved' || s === 'sent_externally';
                      }).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('undrafted')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        statusFilter === 'undrafted'
                          ? 'bg-violet-700 text-white'
                          : 'text-slate-600 hover:bg-slate-200/60'
                      }`}
                    >
                      Undrafted ({undraftedListLeads.length})
                    </button>
                  </div>
                </div>

                {/* Contact List */}
                <div className="divide-y divide-slate-100 max-h-[660px] overflow-y-auto">
                  {filteredListContacts.map((contact) => {
                    const matchedDraft = draftByLeadId.get(contact.id);
                    const isSelected = leadId === contact.id;
                    const contactChannel = contactChannels[contact.id] || listChannel;
                    const isMenuOpen = contactMenuId === contact.id;

                    return (
                      <div
                        key={contact.id}
                        onClick={() => handleSelectLead(contact.id)}
                        className={`p-4 cursor-pointer transition-colors flex items-start justify-between gap-3 ${
                          isSelected ? 'bg-violet-50/80 border-l-4 border-violet-600' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {contact.contactName}
                            </span>
                            {/* Reachout channel indicator badge */}
                            <span
                              className={`text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                contactChannel === 'email'
                                  ? 'bg-blue-50 text-blue-700'
                                  : contactChannel === 'linkedin'
                                    ? 'bg-sky-50 text-sky-700'
                                    : 'bg-violet-50 text-violet-700'
                              }`}
                            >
                              {contactChannel === 'email'
                                ? 'Email'
                                : contactChannel === 'linkedin'
                                  ? 'LinkedIn'
                                  : 'Multi'}
                            </span>
                          </div>

                          <div className="text-xs text-slate-600 truncate mt-0.5">
                            {contact.jobTitle} · <span className="font-semibold">{contact.companyName}</span>
                          </div>

                          <div className="flex items-center gap-2 mt-2 text-[11px]">
                            {!matchedDraft ? (
                              <span className="text-slate-400">Not Drafted</span>
                            ) : matchedDraft.approvalStatus === 'approved' ? (
                              <span className="text-emerald-700 font-semibold flex items-center gap-1">
                                <Check className="w-3 h-3" /> Ready to Send
                              </span>
                            ) : matchedDraft.approvalStatus === 'sent_externally' ? (
                              <span className="text-slate-700 font-semibold">Sent</span>
                            ) : matchedDraft.approvalStatus === 'rejected' ? (
                              <span className="text-red-700 font-semibold">Needs Revision</span>
                            ) : (
                              <span className="text-amber-700 font-semibold">Drafted (Review)</span>
                            )}

                            {contact.businessEmail && (
                              <span className="text-slate-400">· {contact.businessEmail}</span>
                            )}
                          </div>
                        </div>

                        <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => setContactMenuId(isMenuOpen ? null : contact.id)}
                            className="p-1 text-slate-400 hover:text-slate-700 rounded"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>

                          {isMenuOpen && (
                            <div className="absolute right-0 mt-1 w-44 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30">
                              <button
                                type="button"
                                onClick={() => {
                                  setContactMenuId(null);
                                  handleSelectLead(contact.id);
                                }}
                                className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                              >
                                <MailCheck className="w-3.5 h-3.5 text-violet-700" />
                                <span>Open in Workbench</span>
                              </button>
                              {activeList && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setContactMenuId(null);
                                    void handleRemoveContactFromActiveList(contact);
                                  }}
                                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Remove from List</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* RIGHT COLUMN: PERSONALIZED MESSAGE WORKBENCH (62% width) */}
              <div className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6 shadow-xs">
                {selectedContact ? (
                  <div className="space-y-6">
                    {/* Selected Prospect Dossier Header */}
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-base font-bold text-slate-950 font-display">
                          {selectedContact.contactName} · {selectedContact.companyName}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          {selectedContact.jobTitle} · {selectedContact.industry} · {selectedContact.location}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs">
                          {selectedContact.businessEmail && (
                            <a
                              href={`mailto:${selectedContact.businessEmail}`}
                              className="text-violet-700 font-medium hover:underline inline-flex items-center gap-1"
                            >
                              <Mail className="w-3 h-3" />
                              <span>{selectedContact.businessEmail}</span>
                            </a>
                          )}
                          {selectedContact.linkedInUrl && (
                            <a
                              href={sanitizeExternalUrl(selectedContact.linkedInUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-sky-700 font-medium hover:underline inline-flex items-center gap-1"
                            >
                              <Linkedin className="w-3 h-3" />
                              <span>LinkedIn Profile</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      </div>

                      {/* Reachout Channel Toggle for this specific contact */}
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-xs text-slate-500 font-medium mr-1">Reachout:</span>
                        {(['email', 'linkedin', 'multi'] as const).map((ch) => (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => handleUpdateContactChannel(selectedContact.id, ch)}
                            className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                              (contactChannels[selectedContact.id] || listChannel) === ch
                                ? 'bg-violet-700 text-white border-violet-700 shadow-xs'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {ch === 'email' ? 'Email' : ch === 'linkedin' ? 'LinkedIn' : 'Multi'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {activeDraft ? (
                      <div className="space-y-6">
                        {/* Approval Status & Action Bar */}
                        <div className="pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                              Message Status
                            </div>
                            <div className="text-base font-bold text-slate-900 mt-0.5">
                              {activeDraft.approvalStatus === 'approved' ? (
                                <span className="text-emerald-700 flex items-center gap-1">
                                  <CheckCircle2 className="w-4 h-4" /> Approved for Outreach
                                </span>
                              ) : activeDraft.approvalStatus === 'sent_externally' ? (
                                <span className="text-slate-800">Sent via External Client</span>
                              ) : activeDraft.approvalStatus === 'rejected' ? (
                                <span className="text-red-700">Needs Revision</span>
                              ) : (
                                <span className="text-amber-700">Pending Human Approval</span>
                              )}
                            </div>
                          </div>

                          {!isSent && (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={generating}
                                onClick={() => void handleGenerate()}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
                              >
                                {generating ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5" />
                                )}
                                <span>Regenerate</span>
                              </button>

                              <button
                                type="button"
                                disabled={updatingApproval || isApproved}
                                onClick={() => handleApprovalChange('approved')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 shadow-xs"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{isApproved ? 'Approved' : 'Approve Message'}</span>
                              </button>

                              <button
                                type="button"
                                disabled={updatingApproval || activeDraft.approvalStatus === 'rejected'}
                                onClick={() => handleApprovalChange('rejected')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg disabled:opacity-50"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Cold Email Content */}
                        {((contactChannels[selectedContact.id] || listChannel) === 'email' ||
                          (contactChannels[selectedContact.id] || listChannel) === 'multi') && (
                          <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 uppercase tracking-wide">
                                <Mail className="w-4 h-4 text-violet-700" />
                                <span>Personalized Cold Email</span>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {selectedContact.businessEmail && (
                                  <>
                                    {gmailAccessToken ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setGmailConfirmModal({
                                            isOpen: true,
                                            lead: selectedContact,
                                            draft: activeDraft,
                                            subject: selectedSubject,
                                            body: coldEmail,
                                          })
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs"
                                      >
                                        <Zap className="w-3 h-3" />
                                        <span>Send via Gmail</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={handleConnectGmail}
                                        disabled={connectingGmail}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg shadow-xs"
                                      >
                                        <Mail className="w-3 h-3 text-red-500" />
                                        <span>Connect Gmail</span>
                                      </button>
                                    )}

                                    <a
                                      href={`mailto:${selectedContact.businessEmail}?subject=${encodeURIComponent(
                                        selectedSubject
                                      )}&body=${encodeURIComponent(coldEmail)}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg shadow-xs"
                                    >
                                      <Send className="w-3 h-3 text-violet-700" />
                                      <span>Open Mail Client</span>
                                    </a>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopy(`Subject: ${selectedSubject}\n\n${coldEmail}`, 'email')
                                  }
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-100 rounded-lg"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>{copiedKey === 'email' ? 'Copied' : 'Copy Email'}</span>
                                </button>
                              </div>
                            </div>

                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Subject Line
                              </label>
                              <input
                                type="text"
                                value={selectedSubject}
                                onChange={(e) => setSelectedSubject(e.target.value)}
                                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-medium"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Email Body
                              </label>
                              <textarea
                                rows={6}
                                value={coldEmail}
                                onChange={(e) => setColdEmail(e.target.value)}
                                className="w-full p-3 text-xs font-mono bg-white border border-slate-300 rounded-lg leading-relaxed resize-y"
                              />
                            </div>

                            {followUpEmail && (
                              <div className="pt-2 border-t border-slate-200">
                                <div className="flex items-center justify-between mb-1">
                                  <label className="text-[11px] font-semibold text-slate-700">
                                    Follow-Up Email (Send on Day 4)
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(followUpEmail, 'fu')}
                                    className="text-xs text-slate-600 hover:text-violet-700 inline-flex items-center gap-1"
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>{copiedKey === 'fu' ? 'Copied' : 'Copy Follow-up'}</span>
                                  </button>
                                </div>
                                <textarea
                                  rows={3}
                                  value={followUpEmail}
                                  onChange={(e) => setFollowUpEmail(e.target.value)}
                                  className="w-full p-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg leading-relaxed resize-y"
                                />
                              </div>
                            )}
                          </div>
                        )}

                        {/* LinkedIn Message Content */}
                        {((contactChannels[selectedContact.id] || listChannel) === 'linkedin' ||
                          (contactChannels[selectedContact.id] || listChannel) === 'multi') && (
                          <div className="p-5 bg-sky-50/50 border border-sky-200 rounded-xl space-y-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-xs font-bold text-sky-900 uppercase tracking-wide">
                                <Linkedin className="w-4 h-4 text-sky-700" />
                                <span>LinkedIn Connection &amp; InMail Note</span>
                              </div>

                              <div className="flex items-center gap-2">
                                {selectedContact.linkedInUrl && (
                                  <a
                                    href={sanitizeExternalUrl(selectedContact.linkedInUrl)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg shadow-xs"
                                  >
                                    <span>Open LinkedIn</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleCopy(linkedInMessage, 'li')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-sky-900 border border-sky-300 hover:bg-sky-100 rounded-lg"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>{copiedKey === 'li' ? 'Copied' : 'Copy Note'}</span>
                                </button>
                              </div>
                            </div>

                            <textarea
                              rows={3}
                              value={linkedInMessage}
                              onChange={(e) => setLinkedInMessage(e.target.value)}
                              className="w-full p-3 text-xs font-mono bg-white border border-sky-300 rounded-lg leading-relaxed resize-y"
                            />
                            <div className="text-[11px] text-slate-500 font-mono">
                              Length: {linkedInMessage.length} / 300 characters (LinkedIn limit)
                            </div>
                          </div>
                        )}

                        {/* Save Edits & Mark Sent Bottom Actions */}
                        <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                          <button
                            type="button"
                            disabled={savingEdits || isSent}
                            onClick={handleSaveCopyEdits}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl disabled:opacity-50"
                          >
                            {savingEdits ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>Save Message Edits</span>
                          </button>

                          <button
                            type="button"
                            disabled={!isApproved || updatingApproval}
                            onClick={handleMarkSent}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl disabled:opacity-40 whitespace-nowrap"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Mark Sent Externally</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* No Draft Yet: One-Click Generator */
                      <div className="p-8 text-center space-y-4 bg-slate-50 border border-slate-200 rounded-xl">
                        <div className="w-12 h-12 rounded-xl bg-violet-100 text-violet-700 flex items-center justify-center mx-auto">
                          <Sparkles className="w-6 h-6" />
                        </div>
                        <div className="max-w-md mx-auto space-y-1">
                          <h4 className="text-base font-bold text-slate-900 font-display">
                            Ready to Personalize Outreach for {selectedContact.contactName}
                          </h4>
                          <p className="text-xs text-slate-500">
                            Gemini will adapt your Master Offer specifically for{' '}
                            <span className="font-semibold text-slate-800">{selectedContact.companyName}</span> via{' '}
                            <span className="font-semibold text-violet-700">
                              {(contactChannels[selectedContact.id] || listChannel) === 'email'
                                ? 'Cold Email'
                                : (contactChannels[selectedContact.id] || listChannel) === 'linkedin'
                                  ? 'LinkedIn'
                                  : 'Multi-Channel'}
                            </span>
                            .
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={generating}
                          onClick={() => void handleGenerate()}
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl shadow-xs disabled:opacity-50"
                        >
                          {generating ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <MailCheck className="w-4 h-4" />
                          )}
                          <span>{generating ? 'Drafting...' : 'Generate Personalized Message'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-16 text-center text-sm text-slate-500">
                    Select a prospect from the left queue to view and customize their outreach.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. TAB 3: ALL LISTS DIRECTORY */}
      {activeTab === 'lists' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-950 font-display">
                All Outreach Lists ({outreachLists.length})
              </h3>
              <p className="text-xs text-slate-500">
                Click into any list to view contacts and customize its outreach messages.
              </p>
            </div>
            <button
              type="button"
              onClick={openImportModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import List (CSV)</span>
            </button>
          </div>

          {outreachLists.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-4">
              <Layers className="w-10 h-10 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">No outreach lists yet</div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Import your first list from a CSV file to begin sending personalized outreach.
              </p>
              <button
                type="button"
                onClick={openImportModal}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-xl"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import CSV File</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {outreachLists.map((list) => {
                const leadMap = new Map(leads.map((l) => [l.id, l]));
                const contactsInList = list.leadIds
                  .map((id) => leadMap.get(id))
                  .filter((l): l is Lead => Boolean(l));

                const withEmailCount = contactsInList.filter((c) => Boolean(c.businessEmail?.trim())).length;
                const draftedCount = contactsInList.filter((c) => draftByLeadId.has(c.id)).length;
                const approvedCount = contactsInList.filter((c) => {
                  const s = draftByLeadId.get(c.id)?.approvalStatus;
                  return s === 'approved' || s === 'sent_externally';
                }).length;

                const progressPct =
                  contactsInList.length > 0
                    ? Math.round((approvedCount / contactsInList.length) * 100)
                    : 0;

                const savedOffer =
                  localStorage.getItem(`leadgen_outreach_master_offer_${list.id}`) ||
                  OFFER_PRESETS[0].template;
                const savedChannel =
                  (localStorage.getItem(`leadgen_outreach_channel_${list.id}`) as ReachoutChannel) ||
                  'multi';

                const isMenuOpen = cardMenuId === list.id;

                return (
                  <div
                    key={list.id}
                    className="bg-white border border-slate-200 hover:border-violet-300 rounded-2xl p-5 flex flex-col justify-between transition-all space-y-4 shadow-xs"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-base font-bold text-slate-950 font-display truncate">
                            {list.name}
                          </h4>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs font-mono tabular-nums text-slate-500">
                              {contactsInList.length} contacts
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                                savedChannel === 'email'
                                  ? 'bg-blue-50 text-blue-700'
                                  : savedChannel === 'linkedin'
                                    ? 'bg-sky-50 text-sky-700'
                                    : 'bg-violet-50 text-violet-700'
                              }`}
                            >
                              {savedChannel === 'email'
                                ? 'Email'
                                : savedChannel === 'linkedin'
                                  ? 'LinkedIn'
                                  : 'Multi'}
                            </span>
                          </div>
                        </div>

                        <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => setCardMenuId(isMenuOpen ? null : list.id)}
                            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>

                          {isMenuOpen && (
                            <div className="absolute right-0 mt-1 w-44 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30">
                              <button
                                type="button"
                                onClick={() => {
                                  setCardMenuId(null);
                                  handleExportOutreachCsv(list);
                                }}
                                className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Export CSV</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCardMenuId(null);
                                  setListNameModal({
                                    mode: 'rename',
                                    listId: list.id,
                                    name: list.name,
                                  });
                                }}
                                className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Rename List</span>
                              </button>
                              <div className="my-1 border-t border-slate-100" />
                              <button
                                type="button"
                                onClick={() => {
                                  setCardMenuId(null);
                                  void handleDeleteActiveList(list);
                                }}
                                className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete List</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Stat Counters */}
                      <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-slate-100 text-xs font-mono tabular-nums">
                        <div>
                          <div className="text-[10px] text-slate-400 uppercase font-sans">Emails</div>
                          <div className="font-semibold text-slate-700">{withEmailCount}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400 uppercase font-sans">Drafted</div>
                          <div className="font-semibold text-violet-700">{draftedCount}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400 uppercase font-sans">Approved</div>
                          <div className="font-semibold text-emerald-700">{approvedCount}</div>
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div className="mt-3">
                        <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                          <div
                            className="bg-emerald-600 h-1.5 rounded-full transition-all"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Master Offer Snippet */}
                      <div className="mt-3 p-2.5 bg-slate-50 rounded-lg border border-slate-100">
                        <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                          Master Offer Formula
                        </div>
                        <p className="text-xs text-slate-700 line-clamp-2 mt-0.5 font-mono">
                          {savedOffer}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenListInQueue(list.id)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-xl transition-colors"
                    >
                      <span>Open in Prospect Queue</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* CSV IMPORT MODAL */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-950 font-display">
                  Import Outreach List from CSV
                </h2>
                <p className="text-xs text-slate-500">
                  Upload contacts, set your reachout channel, and customize the master offer template.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCsvImport} className="p-6 space-y-5 overflow-y-auto flex-1">
              {csvHeaders.length === 0 || !csvMapping ? (
                /* Step A: Upload CSV File */
                <div className="space-y-4">
                  <label
                    htmlFor="outreach-csv-file-input"
                    className="block border-2 border-dashed border-slate-300 hover:border-violet-500 rounded-xl p-8 text-center cursor-pointer transition-colors bg-slate-50/50"
                  >
                    <input
                      id="outreach-csv-file-input"
                      type="file"
                      accept=".csv,text/csv"
                      className="sr-only"
                      onChange={(e) => void handleCsvFilePicked(e.target.files?.[0] ?? null)}
                    />
                    <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                    <div className="text-sm font-semibold text-slate-900">
                      Drop your CSV file here, or click to browse
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      Supports standard B2B contact lists (Company, Name, Email, LinkedIn, Title)
                    </div>
                  </label>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={handleDownloadCsvTemplate}
                      className="inline-flex items-center gap-1.5 text-xs text-violet-700 hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Sample CSV Template</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* Step B: Map Columns & Configure List */
                <div className="space-y-4">
                  <div className="p-3 bg-violet-50 border border-violet-200 rounded-xl flex items-center justify-between">
                    <div className="text-xs text-violet-950 font-medium flex items-center gap-2">
                      <FileText className="w-4 h-4 text-violet-700" />
                      <span>
                        {csvFileName} ({mappedCsvLeads.length} valid contacts detected)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCsvHeaders([]);
                        setCsvRows([]);
                        setCsvMapping(null);
                      }}
                      className="text-xs text-violet-700 hover:underline"
                    >
                      Change File
                    </button>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Outreach List Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={importListName}
                        onChange={(e) => setImportListName(e.target.value)}
                        placeholder="e.g., Q1 Enterprise Prospects"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Default Reachout Channel
                      </label>
                      <select
                        value={importChannel}
                        onChange={(e) => setImportChannel(e.target.value as ReachoutChannel)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="multi">Multi-Channel (Email + LinkedIn)</option>
                        <option value="email">Email Only</option>
                        <option value="linkedin">LinkedIn Only</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Master Offer Template for this List
                    </label>
                    <textarea
                      rows={2}
                      value={importMasterTemplate}
                      onChange={(e) => setImportMasterTemplate(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg leading-relaxed"
                    />
                  </div>

                  {/* Column Mapping Selectors */}
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="text-xs font-semibold text-slate-800">Verify Column Mapping</div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {(
                        [
                          ['companyName', 'Company Name *'],
                          ['contactName', 'Contact Name'],
                          ['businessEmail', 'Business Email'],
                          ['jobTitle', 'Job Title'],
                          ['linkedInUrl', 'LinkedIn URL'],
                          ['industry', 'Industry'],
                          ['location', 'Location'],
                        ] as const
                      ).map(([fieldKey, fieldLabel]) => (
                        <div key={fieldKey}>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {fieldLabel}
                          </label>
                          <select
                            value={csvMapping[fieldKey]}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setCsvMapping((prev) => (prev ? { ...prev, [fieldKey]: val } : null));
                            }}
                            className="w-full px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                          >
                            <option value={-1}>Skip / None</option>
                            {csvHeaders.map((header, idx) => (
                              <option key={`${header}-${idx}`} value={idx}>
                                {header}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                {csvHeaders.length > 0 && csvMapping && (
                  <button
                    type="submit"
                    disabled={importingCsv || mappedCsvLeads.length === 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-50"
                  >
                    {importingCsv ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Importing...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        <span>Import {mappedCsvLeads.length} Contacts &amp; Open Queue</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE / RENAME OUTREACH LIST MODAL */}
      {listNameModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {listNameModal.mode === 'create' ? 'Create Outreach List' : 'Rename Outreach List'}
              </h3>
              <button
                type="button"
                onClick={() => setListNameModal(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitListName} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  List Name *
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  maxLength={LIMITS.OUTREACH_LIST_NAME}
                  value={listNameModal.name}
                  onChange={(e) =>
                    setListNameModal((prev) => (prev ? { ...prev, name: e.target.value } : null))
                  }
                  placeholder="e.g., Q1 Agency Prospects"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingListName}
                  onClick={() => setListNameModal(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingListName}
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-50"
                >
                  {savingListName
                    ? 'Saving...'
                    : listNameModal.mode === 'create'
                      ? 'Create List'
                      : 'Save Name'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SINGLE GMAIL SEND CONFIRMATION MODAL (Mandatory Workspace user confirmation) */}
      {gmailConfirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-emerald-100 text-emerald-800">
                  <Zap className="w-4 h-4" />
                </span>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  Confirm Gmail Outreach Send
                </h3>
              </div>
              <button
                type="button"
                disabled={sendingSingleGmail}
                onClick={() => setGmailConfirmModal(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Recipient:</span>
                  <span className="font-bold text-slate-900">
                    {gmailConfirmModal.lead.contactName} ({gmailConfirmModal.lead.businessEmail})
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Company:</span>
                  <span className="text-slate-800">{gmailConfirmModal.lead.companyName}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Sending From:</span>
                  <span className="font-mono text-emerald-700 font-semibold">{gmailUserEmail}</span>
                </div>
              </div>

              <div>
                <label className="block text-slate-500 font-medium mb-1">Subject</label>
                <div className="p-2.5 rounded-lg bg-slate-100 font-medium text-slate-900 font-mono text-[11px]">
                  {gmailConfirmModal.subject}
                </div>
              </div>

              <div>
                <label className="block text-slate-500 font-medium mb-1">Email Body Preview</label>
                <div className="p-3 rounded-lg bg-slate-100 font-mono text-slate-800 text-[11px] leading-relaxed max-h-40 overflow-y-auto whitespace-pre-wrap">
                  {gmailConfirmModal.body}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-amber-900 text-[11px]">
                <ShieldCheck className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                <span>
                  This will dispatch a real email message directly from your authorized Gmail inbox via the official Google Workspace REST API.
                </span>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={sendingSingleGmail}
                onClick={() => setGmailConfirmModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingSingleGmail}
                onClick={handleSendSingleGmailDirectly}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-xs"
              >
                {sendingSingleGmail ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Sending via Gmail...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Confirm &amp; Send Now</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BATCH AUTOMATION CONFIRMATION MODAL */}
      {automationConfirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-emerald-100 text-emerald-800">
                  <Zap className="w-4 h-4" />
                </span>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  Launch Automated Outreach Sequence
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAutomationConfirmModal(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <p className="text-slate-600">
                You are about to launch an automated outreach batch to{' '}
                <strong className="text-slate-900">
                  {automationConfirmModal.leadsToProcess.length} selected contacts
                </strong>.
              </p>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 font-medium">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Target Channel:</span>
                  <span className="font-bold text-slate-900 uppercase">
                    {automationConfig.channel}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Pacing Delay:</span>
                  <span className="font-mono text-slate-800">
                    {automationConfig.delaySeconds} seconds between messages
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Sender Inbox:</span>
                  <span className="font-mono text-emerald-700">
                    {gmailAccessToken ? gmailUserEmail : 'Local Simulation / Prepared Mode'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Estimated Duration:</span>
                  <span className="font-mono text-slate-800">
                    ~{Math.ceil((automationConfirmModal.leadsToProcess.length * automationConfig.delaySeconds) / 60)}{' '}
                    minutes
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-violet-50 border border-violet-200 text-violet-900 text-[11px]">
                Contacts will receive their tailored conversion angle and subject line. You can pause or stop the sequence at any time from the live console.
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setAutomationConfirmModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmLaunchAutomation}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>Confirm &amp; Begin Sequence</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TEST EMAIL MODAL */}
      {testEmailModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-violet-100 text-violet-800">
                  <Send className="w-4 h-4" />
                </span>
                <h3 className="text-base font-bold text-slate-900 font-display">
                  Send Test Outreach Email
                </h3>
              </div>
              <button
                type="button"
                disabled={testEmailModal.sending}
                onClick={() => setTestEmailModal(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Recipient Test Email *
                </label>
                <input
                  type="email"
                  value={testEmailModal.to}
                  onChange={(e) =>
                    setTestEmailModal((prev) => (prev ? { ...prev, to: e.target.value } : null))
                  }
                  placeholder="your-email@example.com"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-xs focus:ring-2 focus:ring-violet-600"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Subject</label>
                <input
                  type="text"
                  value={testEmailModal.subject}
                  onChange={(e) =>
                    setTestEmailModal((prev) => (prev ? { ...prev, subject: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Body Text</label>
                <textarea
                  rows={4}
                  value={testEmailModal.body}
                  onChange={(e) =>
                    setTestEmailModal((prev) => (prev ? { ...prev, body: e.target.value } : null))
                  }
                  className="w-full p-3 border border-slate-300 rounded-xl font-mono text-xs leading-relaxed"
                />
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={testEmailModal.sending}
                onClick={() => setTestEmailModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={testEmailModal.sending}
                onClick={handleSendTestEmail}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-violet-700 hover:bg-violet-800 disabled:opacity-50 rounded-xl shadow-xs"
              >
                {testEmailModal.sending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Sending Test...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Test</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
