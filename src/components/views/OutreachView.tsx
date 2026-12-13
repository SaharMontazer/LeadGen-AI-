import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  FolderPlus,
  Loader2,
  Lock,
  MailCheck,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { generateOutreachPackage } from '../../lib/apiClient';
import {
  createOutreachDraft,
  createOutreachList,
  deleteOutreachDraft,
  deleteOutreachList,
  markOutreachSentExternally,
  removeLeadFromOutreachList,
  renameOutreachList,
  setOutreachApproval,
  updateOutreachDraftContent,
} from '../../lib/firestoreService';
import {
  LIMITS,
  type AppView,
  type Campaign,
  type Client,
  type Lead,
  type OutreachDraft,
  type OutreachLength,
  type OutreachList,
  type OutreachTone,
} from '../../types/models';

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
  const [clientId, setClientId] = useState(
    preselectedLead !== null
      ? preselectedLead.clientId
      : selectedClientId !== 'all'
        ? selectedClientId
        : ''
  );
  const [senderOffering, setSenderOffering] = useState(
    'B2B services, consulting, and growth partnership'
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

  const [generating, setGenerating] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [activeDraftId, setActiveDraftId] = useState<string>(drafts[0]?.id ?? '');

  // Organized workspace UI state
  const [queueTab, setQueueTab] = useState<'list' | 'drafts'>(
    outreachLists.length > 0 || preselectedLeads.length > 0 ? 'list' : 'drafts'
  );
  const [showRegeneratePanel, setShowRegeneratePanel] = useState(false);
  const [customModalOpen, setCustomModalOpen] = useState(false);

  // Outreach list management & 3-dots menu state
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const [contactMenuId, setContactMenuId] = useState<string | null>(null);
  const [listNameModal, setListNameModal] = useState<{
    mode: 'create' | 'rename';
    listId?: string;
    name: string;
  } | null>(null);
  const [savingListName, setSavingListName] = useState(false);

  // Editable draft copy
  const [selectedSubject, setSelectedSubject] = useState('');
  const [coldEmail, setColdEmail] = useState('');
  const [linkedInMessage, setLinkedInMessage] = useState('');
  const [followUpEmail, setFollowUpEmail] = useState('');
  const [savingEdits, setSavingEdits] = useState(false);
  const [updatingApproval, setUpdatingApproval] = useState(false);

  useEffect(() => {
    if (openCreateListSignal > 0) {
      setListNameModal({ mode: 'create', name: '' });
    }
  }, [openCreateListSignal]);

  useEffect(() => {
    if (!listMenuOpen && !contactMenuId) return;
    const closeMenus = () => {
      setListMenuOpen(false);
      setContactMenuId(null);
    };
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, [listMenuOpen, contactMenuId]);

  const loadDraftIntoEditor = (draft: OutreachDraft) => {
    setActiveDraftId(draft.id);
    setSelectedSubject(draft.selectedSubject);
    setColdEmail(draft.coldEmail);
    setLinkedInMessage(draft.linkedInMessage);
    setFollowUpEmail(draft.followUpEmail);
    setShowRegeneratePanel(false);
  };

  React.useEffect(() => {
    if (preselectedLead) {
      setClientId(preselectedLead.clientId);
      setCampaignId(preselectedLead.campaignId);
      setLeadId(preselectedLead.id);
      setRecipientName(preselectedLead.contactName);
      setRecipientTitle(preselectedLead.jobTitle);
      setRecipientCompany(preselectedLead.companyName);
      setRecipientIndustry(preselectedLead.industry);
      setRecipientLocation(preselectedLead.location);
      const existingDraft = drafts.find((d) => d.leadId === preselectedLead.id);
      if (existingDraft) {
        setActiveDraftId(existingDraft.id);
      } else {
        setActiveDraftId('');
      }
    }
  }, [preselectedLead, drafts]);

  React.useEffect(() => {
    if (!preselectedLead && !leadId && selectedClientId !== 'all' && !clientId) {
      setClientId(selectedClientId);
    }
  }, [clientId, leadId, preselectedLead, selectedClientId]);

  React.useEffect(() => {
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

  const activeList = React.useMemo(() => {
    if (outreachLists.length === 0) return null;
    return outreachLists.find((l) => l.id === activeOutreachListId) ?? outreachLists[0];
  }, [outreachLists, activeOutreachListId]);

  const activeListContacts = React.useMemo(() => {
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
    setShowRegeneratePanel(false);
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

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = clients.find((c) => c.id === clientId) ?? null;
    const effectiveSenderName = client?.companyName || workspaceOrgName?.trim() || 'Our Team';
    const effectiveOffering =
      client?.productService || senderOffering.trim() || 'B2B services and strategic growth';

    if (!recipientCompany.trim()) {
      onNotify('error', 'Enter a target company or select a lead.');
      return;
    }

    const cmp = campaigns.find((c) => c.id === campaignId);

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
        customInstructions,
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
      setShowRegeneratePanel(false);
      onNotify(
        'success',
        'Generated outreach package. Human approval is required before sending.'
      );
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
      onNotify(
        'success',
        'Saved edits. Draft status reset to Pending Review for final human approval.'
      );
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

  const handleCopyApproved = async () => {
    if (!activeDraft || activeDraft.approvalStatus !== 'approved') return;
    const bundle = `Subject: ${selectedSubject}\n\n${coldEmail}\n\n--- LinkedIn ---\n${linkedInMessage}\n\n--- Follow-up ---\n${followUpEmail}`;
    try {
      await navigator.clipboard.writeText(bundle);
      onNotify('success', 'Copied approved outreach sequence to clipboard.');
    } catch {
      onNotify('error', 'Clipboard access was blocked by the browser. Please copy manually.');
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
      onNotify('success', 'Logged approved outreach as sent via external mail client.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to mark as sent.');
    } finally {
      setUpdatingApproval(false);
    }
  };

  const draftByLeadId = React.useMemo(() => {
    const map = new Map<string, OutreachDraft>();
    for (const d of drafts) {
      if (d.leadId && !map.has(d.leadId)) {
        map.set(d.leadId, d);
      }
    }
    return map;
  }, [drafts]);

  const undraftedListLeads = React.useMemo(
    () => activeListContacts.filter((l) => !draftByLeadId.has(l.id)),
    [activeListContacts, draftByLeadId]
  );

  const listPendingReviewDrafts = React.useMemo(
    () =>
      activeListContacts
        .map((l) => draftByLeadId.get(l.id))
        .filter((d): d is OutreachDraft => Boolean(d && d.approvalStatus === 'pending_review')),
    [activeListContacts, draftByLeadId]
  );

  const listEmailCount = React.useMemo(
    () => activeListContacts.filter((l) => Boolean(l.businessEmail?.trim())).length,
    [activeListContacts]
  );

  const listApprovedCount = React.useMemo(
    () =>
      activeListContacts.filter((l) => {
        const status = draftByLeadId.get(l.id)?.approvalStatus;
        return status === 'approved' || status === 'sent_externally';
      }).length,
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
        setQueueTab('list');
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

  const handleRemoveContactFromActiveList = async (contact: Lead) => {
    if (!activeList) return;
    try {
      await removeLeadFromOutreachList(activeList.id, activeList.leadIds, contact.id);
      if (leadId === contact.id) {
        setLeadId('');
      }
      onNotify('success', `Removed ${contact.contactName} from "${activeList.name}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to remove contact.');
    }
  };

  const handleDeleteActiveList = async () => {
    if (!activeList) return;
    const listName = activeList.name;
    try {
      await deleteOutreachList(activeList.id);
      const remaining = outreachLists.filter((l) => l.id !== activeList.id);
      onSelectOutreachList(remaining[0]?.id ?? '');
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
          resolvedClient?.productService ||
          senderOffering.trim() ||
          'B2B services and strategic growth';
        const cmp = campaigns.find((c) => c.id === target.campaignId);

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
            customInstructions,
          });

          const newId = await createOutreachDraft(uid, {
            clientId: resolvedClient?.id ?? '',
            campaignId: cmp?.id ?? '',
            leadId: target.id,
            recipientSummary: `${target.contactName || 'Prospect'} — ${target.companyName}`,
            tone,
            subjectLines: result.subjectLines ?? [],
            selectedSubject:
              result.subjectLines?.[0] ?? `Intro from ${effectiveSenderName}`,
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
          // Continue drafting remaining contacts so partial batches succeed
        }
        setBulkProgress({ done: i + 1, total });
      }

      if (createdCount === total) {
        onNotify('success', `Generated outreach packages for all ${createdCount} contacts.`);
      } else if (createdCount > 0) {
        onNotify(
          'success',
          `Generated outreach for ${createdCount} of ${total} contacts. Review and retry any remaining items.`
        );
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
      onNotify(
        'success',
        `Approved ${approvedCount} outreach ${approvedCount === 1 ? 'draft' : 'drafts'} in your list.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to approve all drafts.');
    } finally {
      setBulkApproving(false);
    }
  };

  const handleExportOutreachCsv = () => {
    if (activeListContacts.length === 0) return;
    const headers = [
      'Contact Name',
      'Job Title',
      'Company',
      'Business Email',
      'Industry',
      'Location',
      'Draft Status',
      'Subject Line',
      'Cold Email',
      'LinkedIn Note',
      'Follow-Up Email',
    ];
    const rows = activeListContacts.map((target) => {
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
      return [
        target.contactName,
        target.jobTitle,
        target.companyName,
        target.businessEmail,
        target.industry,
        target.location,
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
    const slug = (activeList?.name || 'outreach-list')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    link.download = `${slug || 'outreach-list'}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify('success', `Exported ${activeListContacts.length} contacts to CSV.`);
  };

  const visibleDrafts =
    selectedClientId === 'all'
      ? drafts
      : drafts.filter((d) => d.clientId === selectedClientId);

  const isApproved = activeDraft?.approvalStatus === 'approved';
  const isSent = activeDraft?.approvalStatus === 'sent_externally';

  const openCustomProspectModal = () => {
    setLeadId('');
    setRecipientName('');
    setRecipientTitle('');
    setRecipientCompany('');
    setRecipientIndustry('');
    setRecipientLocation('');
    setCustomInstructions('');
    setCustomModalOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Lists Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-950 font-display tracking-tight">
            Outreach Campaigns
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Organize contacts into named outreach lists, draft tailored sequences, and approve before sending.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openCustomProspectModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Custom Draft</span>
          </button>
          <button
            type="button"
            onClick={() => setListNameModal({ mode: 'create', name: '' })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>New List</span>
          </button>
        </div>
      </div>

      {/* Outreach List Bar */}
      {!activeList && activeListContacts.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Users className="w-4 h-4 text-slate-400 shrink-0" />
            <div className="text-sm text-slate-600">
              No outreach lists yet. Create a named list or select contacts on{' '}
              <span className="font-medium text-slate-900">Leads</span>.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('leads')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-violet-700 border border-violet-200 hover:bg-violet-50 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Select Contacts on Leads</span>
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl">
          {outreachLists.length > 0 && (
            <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50/70 rounded-t-xl flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {outreachLists.map((list) => {
                  const isActive = activeList?.id === list.id;
                  return (
                    <button
                      key={list.id}
                      type="button"
                      onClick={() => {
                        onSelectOutreachList(list.id);
                        setQueueTab('list');
                        setLeadId('');
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        isActive
                          ? 'border-violet-600 bg-violet-700 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{list.name}</span>
                      <span
                        className={`ml-1.5 font-mono tabular-nums ${
                          isActive ? 'text-violet-200' : 'text-slate-400'
                        }`}
                      >
                        {list.leadIds.length}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-slate-950 font-display">
                  {activeList ? activeList.name : 'Selected Contacts'}
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  · {activeListContacts.length}{' '}
                  {activeListContacts.length === 1 ? 'contact' : 'contacts'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                {listEmailCount} with email ·{' '}
                {activeListContacts.length - undraftedListLeads.length} drafted ·{' '}
                {listApprovedCount} approved
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="relative" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => {
                    setContactMenuId(null);
                    setListMenuOpen((v) => !v);
                  }}
                  aria-label="List options"
                  title="List options"
                  className="p-2 text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {listMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30">
                    <button
                      type="button"
                      onClick={() => {
                        setListMenuOpen(false);
                        onNavigate('leads');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                    >
                      <Plus className="w-3.5 h-3.5 text-violet-700" />
                      <span>Add Contacts from Leads</span>
                    </button>
                    <button
                      type="button"
                      disabled={activeListContacts.length === 0}
                      onClick={() => {
                        setListMenuOpen(false);
                        handleExportOutreachCsv();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-40"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export List CSV</span>
                    </button>
                    {activeList ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setListMenuOpen(false);
                            setListNameModal({
                              mode: 'rename',
                              listId: activeList.id,
                              name: activeList.name,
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
                            setListMenuOpen(false);
                            void handleDeleteActiveList();
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete List</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setListMenuOpen(false);
                          onClearPreselectedLeads();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear Selection</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={undraftedListLeads.length === 0 || bulkProgress !== null}
                onClick={handleBulkDraftAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {bulkProgress !== null ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      Drafting {bulkProgress.done}/{bulkProgress.total}...
                    </span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {undraftedListLeads.length > 0
                        ? `Draft All (${undraftedListLeads.length})`
                        : 'All Drafted'}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={listPendingReviewDrafts.length === 0 || bulkApproving}
                onClick={handleBulkApproveAll}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-lg disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {bulkApproving
                    ? 'Approving...'
                    : `Approve All (${listPendingReviewDrafts.length})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Split Workspace: Left Queue + Right Editor */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Unified Contact / Draft Queue */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-lg">
              <button
                type="button"
                onClick={() => setQueueTab('list')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  queueTab === 'list'
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                List Contacts ({activeListContacts.length})
              </button>
              <button
                type="button"
                onClick={() => setQueueTab('drafts')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  queueTab === 'drafts'
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Drafts ({visibleDrafts.length})
              </button>
            </div>
          </div>

          {queueTab === 'list' ? (
            activeListContacts.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-xs text-slate-500">
                  {activeList
                    ? `"${activeList.name}" has no contacts yet.`
                    : 'Select contacts from Leads or create a custom draft.'}
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('leads')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-700 border border-violet-200 hover:bg-violet-50 rounded-lg"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Go to Leads</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
                {activeListContacts.map((contact) => {
                  const matchedDraft = draftByLeadId.get(contact.id);
                  const isSelectedRow = leadId === contact.id;
                  const isRowMenuOpen = contactMenuId === contact.id;
                  return (
                    <div
                      key={contact.id}
                      onClick={() => handleSelectLead(contact.id)}
                      className={`px-4 py-3 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                        isSelectedRow ? 'bg-violet-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          {contact.contactName}
                        </div>
                        <div className="text-xs text-slate-500 truncate mt-0.5">
                          {contact.companyName}
                          {contact.jobTitle ? ` · ${contact.jobTitle}` : ''}
                        </div>
                        <div className="text-[11px] mt-1">
                          {!matchedDraft ? (
                            <span className="text-slate-400">Not Drafted</span>
                          ) : matchedDraft.approvalStatus === 'approved' ? (
                            <span className="text-emerald-700 font-medium">Approved</span>
                          ) : matchedDraft.approvalStatus === 'sent_externally' ? (
                            <span className="text-slate-700 font-medium">Sent Externally</span>
                          ) : matchedDraft.approvalStatus === 'rejected' ? (
                            <span className="text-red-700 font-medium">Needs Revision</span>
                          ) : (
                            <span className="text-amber-700 font-medium">Pending Approval</span>
                          )}
                        </div>
                      </div>

                      <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            setListMenuOpen(false);
                            setContactMenuId((prev) => (prev === contact.id ? null : contact.id));
                          }}
                          aria-label={`Options for ${contact.contactName}`}
                          className="p-1 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {isRowMenuOpen && (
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
            )
          ) : visibleDrafts.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">
              Generated outreach drafts will appear here for review.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
              {visibleDrafts.map((d) => (
                <li
                  key={d.id}
                  onClick={() => {
                    if (d.leadId) setLeadId(d.leadId);
                    loadDraftIntoEditor(d);
                  }}
                  className={`px-4 py-3 flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                    activeDraftId === d.id ? 'bg-violet-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {d.recipientSummary}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {d.tone} ·{' '}
                      <span
                        className={
                          d.approvalStatus === 'approved'
                            ? 'text-emerald-700 font-medium'
                            : d.approvalStatus === 'sent_externally'
                              ? 'text-slate-700 font-medium'
                              : d.approvalStatus === 'rejected'
                                ? 'text-red-700 font-medium'
                                : 'text-amber-700 font-medium'
                        }
                      >
                        {d.approvalStatus === 'pending_review'
                          ? 'Pending Approval'
                          : d.approvalStatus === 'approved'
                            ? 'Approved'
                            : d.approvalStatus === 'rejected'
                              ? 'Needs Revision'
                              : 'Sent Externally'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      try {
                        await deleteOutreachDraft(uid, d.id);
                        if (activeDraftId === d.id) setActiveDraftId('');
                        onNotify('success', 'Removed outreach draft.');
                      } catch (err) {
                        onNotify(
                          'error',
                          err instanceof Error ? err.message : 'Unable to delete outreach draft.'
                        );
                      }
                    }}
                    aria-label="Delete draft"
                    className="p-1 text-slate-400 hover:text-red-600 rounded shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Right: Focused Message Workbench */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          {activeDraft ? (
            <div className="space-y-6">
              {/* Human Approval Bar */}
              <div className="pb-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-950 font-display">
                    {activeDraft.recipientSummary}
                  </h2>
                  <div className="mt-1 text-xs text-slate-500">
                    Status:{' '}
                    <span className="font-semibold text-slate-900">
                      {activeDraft.approvalStatus === 'pending_review'
                        ? 'Pending Human Approval'
                        : activeDraft.approvalStatus === 'approved'
                          ? 'Approved for Sending'
                          : activeDraft.approvalStatus === 'rejected'
                            ? 'Needs Revision'
                            : 'Sent Externally (Locked)'}
                    </span>
                  </div>
                </div>

                {!isSent && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowRegeneratePanel((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Regenerate</span>
                    </button>
                    <button
                      type="button"
                      disabled={updatingApproval || isApproved}
                      onClick={() => handleApprovalChange('approved')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{isApproved ? 'Approved' : 'Approve Message'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={updatingApproval || activeDraft.approvalStatus === 'rejected'}
                      onClick={() => handleApprovalChange('rejected')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg disabled:opacity-50 whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Optional Regenerate Settings Drawer */}
              {showRegeneratePanel && !isSent && (
                <form
                  onSubmit={handleGenerate}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      Regenerate with Custom Tone or Angle
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowRegeneratePanel(false)}
                      className="text-xs text-slate-500 hover:text-slate-900"
                    >
                      Close
                    </button>
                  </div>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Tone
                      </label>
                      <select
                        value={tone}
                        onChange={(e) => setTone(e.target.value as OutreachTone)}
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="Consultative">Consultative</option>
                        <option value="Direct">Direct</option>
                        <option value="Executive">Executive</option>
                        <option value="Friendly">Friendly</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Length
                      </label>
                      <select
                        value={length}
                        onChange={(e) => setLength(e.target.value as OutreachLength)}
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="Short">Short</option>
                        <option value="Medium">Medium</option>
                        <option value="Detailed">Detailed</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Your Offering
                      </label>
                      <input
                        type="text"
                        value={senderOffering}
                        onChange={(e) => setSenderOffering(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={customInstructions}
                      onChange={(e) => setCustomInstructions(e.target.value)}
                      placeholder="Optional angle, hook, or pain point..."
                      className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                    <button
                      type="submit"
                      disabled={generating}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
                    >
                      {generating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{generating ? 'Drafting...' : 'Generate New Version'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Subject Lines */}
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-2">
                  Subject Line Options
                </label>
                {activeDraft.subjectLines.length > 0 && (
                  <div className="mb-2.5 space-y-1.5">
                    {activeDraft.subjectLines.map((subj, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={isSent}
                        onClick={() => setSelectedSubject(subj)}
                        className={`w-full text-left px-3 py-2 text-xs rounded-lg border transition-colors ${
                          selectedSubject === subj
                            ? 'border-violet-600 bg-violet-50/70 text-slate-900 font-medium'
                            : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        Option {idx + 1}: {subj}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  disabled={isSent}
                  maxLength={LIMITS.SUBJECT}
                  value={selectedSubject}
                  onChange={(e) => setSelectedSubject(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50"
                />
              </div>

              {/* Cold Email */}
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1.5">
                  Cold Email
                </label>
                <textarea
                  rows={7}
                  disabled={isSent}
                  maxLength={LIMITS.EMAIL_BODY}
                  value={coldEmail}
                  onChange={(e) => setColdEmail(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg leading-relaxed disabled:bg-slate-50"
                />
              </div>

              {/* LinkedIn Connection Note */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-500">
                    LinkedIn Connection Message
                  </label>
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {linkedInMessage.length} chars
                  </span>
                </div>
                <textarea
                  rows={3}
                  disabled={isSent}
                  maxLength={LIMITS.LINKEDIN_MSG}
                  value={linkedInMessage}
                  onChange={(e) => setLinkedInMessage(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg leading-relaxed disabled:bg-slate-50"
                />
              </div>

              {/* Follow-Up Email */}
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1.5">
                  Follow-Up Email
                </label>
                <textarea
                  rows={5}
                  disabled={isSent}
                  maxLength={LIMITS.EMAIL_BODY}
                  value={followUpEmail}
                  onChange={(e) => setFollowUpEmail(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg leading-relaxed disabled:bg-slate-50"
                />
              </div>

              {/* Dispatch & Save Actions */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  {!isApproved && !isSent && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                  <span>
                    {isSent
                      ? 'Logged as sent externally.'
                      : isApproved
                        ? 'Approved. Copy sequence to your mail client or log as sent.'
                        : 'Human approval required before copying or dispatching.'}
                  </span>
                </div>

                {!isSent && (
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={savingEdits}
                      onClick={handleSaveCopyEdits}
                      className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      {savingEdits ? 'Saving...' : 'Save Copy Edits'}
                    </button>
                    <button
                      type="button"
                      disabled={!isApproved}
                      onClick={handleCopyApproved}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Approved</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isApproved || updatingApproval}
                      onClick={handleMarkSent}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Mark Sent Externally</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : selectedContact ? (
            <form onSubmit={handleGenerate} className="space-y-5">
              <div className="pb-4 border-b border-slate-200">
                <h2 className="text-lg font-semibold text-slate-950 font-display">
                  Draft Outreach for {selectedContact.contactName}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {selectedContact.jobTitle} at {selectedContact.companyName}
                  {selectedContact.businessEmail ? ` · ${selectedContact.businessEmail}` : ''}
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sender Context
                  </label>
                  <select
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">
                      Direct Outreach ({workspaceOrgName?.trim() || 'Your Business'})
                    </option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.companyName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Tone</label>
                    <select
                      value={tone}
                      onChange={(e) => setTone(e.target.value as OutreachTone)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Consultative">Consultative</option>
                      <option value="Direct">Direct</option>
                      <option value="Executive">Executive</option>
                      <option value="Friendly">Friendly</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Length</label>
                    <select
                      value={length}
                      onChange={(e) => setLength(e.target.value as OutreachLength)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Short">Short</option>
                      <option value="Medium">Medium</option>
                      <option value="Detailed">Detailed</option>
                    </select>
                  </div>
                </div>
              </div>

              {!clientId && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Your Offering / Value Proposition *
                  </label>
                  <input
                    type="text"
                    required
                    value={senderOffering}
                    onChange={(e) => setSenderOffering(e.target.value)}
                    placeholder="What service or product are you pitching to this lead?"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Additional Angle or Context (Optional)
                </label>
                <textarea
                  rows={3}
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Optional hook, trigger event, or specific pain point to emphasize"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={generating}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-60"
                >
                  {generating ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <MailCheck className="w-4 h-4" />
                  )}
                  <span>{generating ? 'Drafting Sequence...' : 'Generate Outreach Draft'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="py-16 text-center space-y-3">
              <MailCheck className="w-8 h-8 text-slate-400 mx-auto" />
              <h3 className="text-base font-semibold text-slate-900 font-display">
                Select a Contact or Draft
              </h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                Click any contact in the list on the left to write or review their sequence, or create a custom draft.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={openCustomProspectModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Custom Draft</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Custom Prospect Draft Modal */}
      {customModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Draft for Custom Prospect
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Generate subject lines, cold email, LinkedIn note, and follow-up.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleGenerate} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sender Context
                </label>
                <select
                  value={clientId}
                  onChange={(e) => {
                    setClientId(e.target.value);
                    setCampaignId('');
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">
                    Direct Outreach ({workspaceOrgName?.trim() || 'Your Business'})
                  </option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.companyName}
                    </option>
                  ))}
                </select>
              </div>

              {!clientId && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Your Offering / Value Proposition *
                  </label>
                  <input
                    type="text"
                    required
                    value={senderOffering}
                    onChange={(e) => setSenderOffering(e.target.value)}
                    placeholder="What service or product are you pitching?"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Prospect Name
                  </label>
                  <input
                    type="text"
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    placeholder="e.g., Jordan Lee"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Job Title
                  </label>
                  <input
                    type="text"
                    value={recipientTitle}
                    onChange={(e) => setRecipientTitle(e.target.value)}
                    placeholder="e.g., VP Operations"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Prospect Company *
                  </label>
                  <input
                    type="text"
                    required
                    value={recipientCompany}
                    onChange={(e) => setRecipientCompany(e.target.value)}
                    placeholder="Target organization"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Industry
                  </label>
                  <input
                    type="text"
                    value={recipientIndustry}
                    onChange={(e) => setRecipientIndustry(e.target.value)}
                    placeholder="Prospect vertical"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tone</label>
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value as OutreachTone)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Consultative">Consultative</option>
                    <option value="Direct">Direct</option>
                    <option value="Executive">Executive</option>
                    <option value="Friendly">Friendly</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Length</label>
                  <select
                    value={length}
                    onChange={(e) => setLength(e.target.value as OutreachLength)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Short">Short</option>
                    <option value="Medium">Medium</option>
                    <option value="Detailed">Detailed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Additional Angle or Context
                </label>
                <textarea
                  rows={2}
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Optional hook, trigger event, or specific pain point"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCustomModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-60"
                >
                  {generating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <MailCheck className="w-3.5 h-3.5" />
                  )}
                  <span>{generating ? 'Drafting...' : 'Generate Outreach Draft'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Rename Outreach List Modal */}
      {listNameModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {listNameModal.mode === 'create' ? 'Create Outreach List' : 'Rename Outreach List'}
              </h2>
              <button
                type="button"
                onClick={() => setListNameModal(null)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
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
    </div>
  );
};
