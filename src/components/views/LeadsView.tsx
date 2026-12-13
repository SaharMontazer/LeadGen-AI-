import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderPlus,
  Globe,
  ListPlus,
  Loader2,
  Mail,
  MailCheck,
  MoreVertical,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { lookupProspectContact, scoreLeadWithAI } from '../../lib/apiClient';
import {
  addLeadsToOutreachList,
  createOutreachList,
  deleteLead,
  deleteLeadsBatch,
  importLeadsBatch,
  sanitizeExternalUrl,
  transferLeadToClient,
  updateLead,
  updateLeadScore,
  updateLeadStatus,
} from '../../lib/firestoreService';
import {
  LIMITS,
  type AppView,
  type Campaign,
  type CampaignStrategy,
  type Client,
  type Lead,
  type LeadDataOrigin,
  type LeadStatus,
  type OutreachList,
} from '../../types/models';

interface LeadsViewProps {
  uid: string;
  clients: Client[];
  campaigns: Campaign[];
  strategies: CampaignStrategy[];
  leads: Lead[];
  outreachLists: OutreachList[];
  selectedClientId: string;
  qualificationThreshold: number;
  openCreateModalSignal: number;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onNavigate: (view: AppView) => void;
  onDraftOutreachForLead: (lead: Lead) => void;
  onOpenOutreachList: (listId: string) => void;
  onTransferredToClient?: (clientId: string) => void;
}

const LEAD_STATUSES: LeadStatus[] = ['New', 'Contacted', 'Qualified', 'Disqualified', 'Converted'];

function isPersonalLinkedInUrl(url: string): boolean {
  return /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9._%\-]+/i.test(url.trim());
}

function isCompanyLinkedInUrl(url: string): boolean {
  return /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/(company|school|showcase)\//i.test(url.trim());
}

interface CsvMapping {
  companyName: number;
  contactName: number;
  firstName: number;
  lastName: number;
  jobTitle: number;
  businessEmail: number;
  website: number;
  linkedInUrl: number;
  industry: number;
  location: number;
  qualificationScore: number;
  notes: number;
}

function detectDelimiter(sampleLine: string): ',' | ';' | '\t' {
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let inQuotes = false;
  for (let i = 0; i < sampleLine.length; i += 1) {
    const ch = sampleLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semis += 1;
      else if (ch === '\t') tabs += 1;
    }
  }
  if (tabs > commas && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

function parseCsvText(raw: string): { headers: string[]; rows: string[][] } {
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) return { headers: [], rows: [] };

  const firstNewline = text.search(/\r?\n/);
  const headerSample = firstNewline >= 0 ? text.slice(0, firstNewline) : text;
  const delimiter = detectDelimiter(headerSample);

  const parsedRows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell.length > 0)) {
        parsedRows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      parsedRows.push(row);
    }
  }

  if (parsedRows.length === 0) return { headers: [], rows: [] };
  const headers = parsedRows[0].map((h, idx) => h || `Column ${idx + 1}`);
  const rows = parsedRows.slice(1).map((r) => headers.map((_, idx) => r[idx] ?? ''));
  return { headers, rows };
}

function findHeaderIndex(headers: string[], candidates: string[]): number {
  const normalized = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  for (const cand of candidates) {
    const exact = normalized.findIndex((h) => h === cand);
    if (exact >= 0) return exact;
  }
  for (const cand of candidates) {
    const partial = normalized.findIndex((h) => h.includes(cand));
    if (partial >= 0) return partial;
  }
  return -1;
}

function autoDetectCsvMapping(headers: string[]): CsvMapping {
  const contactName = findHeaderIndex(headers, [
    'contact name',
    'full name',
    'lead name',
    'prospect name',
    'person name',
    'name',
  ]);
  return {
    companyName: findHeaderIndex(headers, [
      'company name',
      'company',
      'organization',
      'account name',
      'account',
      'business',
      'brand',
    ]),
    contactName,
    firstName: findHeaderIndex(headers, ['first name', 'firstname', 'given name']),
    lastName: findHeaderIndex(headers, ['last name', 'lastname', 'surname', 'family name']),
    jobTitle: findHeaderIndex(headers, [
      'job title',
      'title',
      'role',
      'position',
      'headline',
      'designation',
    ]),
    businessEmail: findHeaderIndex(headers, [
      'business email',
      'work email',
      'email address',
      'email',
      'e mail',
    ]),
    website: findHeaderIndex(headers, [
      'company website',
      'website',
      'domain',
      'web',
      'site',
      'url',
    ]),
    linkedInUrl: findHeaderIndex(headers, [
      'personal linkedin url',
      'linkedin url',
      'linkedin profile',
      'linkedin',
    ]),
    industry: findHeaderIndex(headers, ['industry', 'sector', 'vertical', 'category', 'niche']),
    location: findHeaderIndex(headers, ['location', 'city', 'country', 'region', 'state']),
    qualificationScore: findHeaderIndex(headers, [
      'qualification score',
      'fit score',
      'score',
      'fit',
    ]),
    notes: findHeaderIndex(headers, ['notes', 'note', 'summary', 'description', 'comments']),
  };
}

export const LeadsView: React.FC<LeadsViewProps> = ({
  uid,
  clients,
  campaigns,
  strategies,
  leads,
  outreachLists,
  selectedClientId,
  qualificationThreshold,
  openCreateModalSignal,
  onNotify,
  onNavigate,
  onDraftOutreachForLead,
  onOpenOutreachList,
  onTransferredToClient,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | LeadStatus>('All');
  const [onlyWithEmail, setOnlyWithEmail] = useState(false);
  const [campaignFilter, setCampaignFilter] = useState<string>('all');

  // Interactive selection & inspector state
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [inspectedLeadId, setInspectedLeadId] = useState<string>('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingLeads, setClearingLeads] = useState(false);
  const [bulkScanning, setBulkScanning] = useState<{ done: number; total: number } | null>(null);
  const [copiedEmailId, setCopiedEmailId] = useState<string>('');

  // 3-dots dropdown menus state
  const [toolbarMenuOpen, setToolbarMenuOpen] = useState(false);
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [rowMenuState, setRowMenuState] = useState<{
    leadId: string;
    top: number;
    right: number;
  } | null>(null);

  // Add to Outreach List modal state
  const [outreachModalLeads, setOutreachModalLeads] = useState<Lead[] | null>(null);
  const [outreachModalMode, setOutreachModalMode] = useState<'existing' | 'create'>('create');
  const [targetOutreachListId, setTargetOutreachListId] = useState('');
  const [newOutreachListName, setNewOutreachListName] = useState('');
  const [savingOutreachList, setSavingOutreachList] = useState(false);

  // CSV Import Leads modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [csvMapping, setCsvMapping] = useState<CsvMapping | null>(null);
  const [importClientId, setImportClientId] = useState('');
  const [importOutreachChoice, setImportOutreachChoice] = useState<string>('none');
  const [importNewListName, setImportNewListName] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [isDraggingCsv, setIsDraggingCsv] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [saving, setSaving] = useState(false);
  const [scoringLeadId, setScoringLeadId] = useState<string | null>(null);
  const [lookingUpLeadId, setLookingUpLeadId] = useState<string | null>(null);
  const [modalLookupLoading, setModalLookupLoading] = useState(false);
  const [aiRationale, setAiRationale] = useState<{
    leadId: string;
    score: number;
    recommendedStatus: 'New' | 'Qualified' | 'Disqualified';
    rationale: string;
  } | null>(null);

  // Transfer to Client modal state
  const [transferLead, setTransferLead] = useState<Lead | null>(null);
  const [transferCompany, setTransferCompany] = useState('');
  const [transferWebsite, setTransferWebsite] = useState('');
  const [transferIndustry, setTransferIndustry] = useState('');
  const [transferProductService, setTransferProductService] = useState('');
  const [transferTargetMarket, setTransferTargetMarket] = useState('');
  const [transferring, setTransferring] = useState(false);

  // Edit form state
  const [clientId, setClientId] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [website, setWebsite] = useState('');
  const [contactName, setContactName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [businessEmail, setBusinessEmail] = useState('');
  const [linkedInUrl, setLinkedInUrl] = useState('');
  const [industry, setIndustry] = useState('');
  const [location, setLocation] = useState('');
  const [qualificationScore, setQualificationScore] = useState(70);
  const [status, setStatus] = useState<LeadStatus>('New');
  const [dataOrigin, setDataOrigin] = useState<LeadDataOrigin>('manual');
  const [notes, setNotes] = useState('');

  React.useEffect(() => {
    if (openCreateModalSignal > 0) {
      openImportModal();
    }
  }, [openCreateModalSignal]);

  useEffect(() => {
    const validIds = new Set(leads.map((l) => l.id));
    setSelectedLeadIds((prev) => prev.filter((id) => validIds.has(id)));
    if (inspectedLeadId && !validIds.has(inspectedLeadId)) {
      setInspectedLeadId('');
    }
  }, [leads, inspectedLeadId]);

  useEffect(() => {
    if (!toolbarMenuOpen && !bulkMenuOpen && !rowMenuState) return;
    const handleWindowClick = () => {
      setToolbarMenuOpen(false);
      setBulkMenuOpen(false);
      setRowMenuState(null);
    };
    window.addEventListener('click', handleWindowClick);
    return () => window.removeEventListener('click', handleWindowClick);
  }, [toolbarMenuOpen, bulkMenuOpen, rowMenuState]);

  const openOutreachModal = (targetLeads: Lead[]) => {
    if (targetLeads.length === 0) return;
    setToolbarMenuOpen(false);
    setBulkMenuOpen(false);
    setRowMenuState(null);
    setOutreachModalLeads(targetLeads);
    if (outreachLists.length === 0) {
      setOutreachModalMode('create');
      setTargetOutreachListId('');
      setNewOutreachListName('');
    } else {
      setOutreachModalMode('existing');
      setTargetOutreachListId(outreachLists[0].id);
      setNewOutreachListName('');
    }
  };

  const handleSaveToOutreachList = async (openAfter: boolean) => {
    if (!outreachModalLeads || outreachModalLeads.length === 0) return;
    const leadIdsToAdd = outreachModalLeads.map((l) => l.id);

    if (outreachModalMode === 'create' || outreachLists.length === 0) {
      const trimmed = newOutreachListName.trim();
      if (!trimmed) {
        onNotify('error', 'Enter a name for your outreach list.');
        return;
      }
      setSavingOutreachList(true);
      try {
        const listId = await createOutreachList(uid, trimmed, leadIdsToAdd);
        onNotify(
          'success',
          `Created "${trimmed}" with ${leadIdsToAdd.length} contact${leadIdsToAdd.length === 1 ? '' : 's'}.`
        );
        setOutreachModalLeads(null);
        if (leadIdsToAdd.length > 1) setSelectedLeadIds([]);
        if (openAfter) onOpenOutreachList(listId);
      } catch (err) {
        onNotify('error', err instanceof Error ? err.message : 'Unable to create outreach list.');
      } finally {
        setSavingOutreachList(false);
      }
      return;
    }

    const chosen = outreachLists.find((l) => l.id === targetOutreachListId);
    if (!chosen) {
      onNotify('error', 'Select an outreach list first.');
      return;
    }
    setSavingOutreachList(true);
    try {
      await addLeadsToOutreachList(chosen.id, chosen.leadIds, leadIdsToAdd);
      onNotify(
        'success',
        `Added ${leadIdsToAdd.length} contact${leadIdsToAdd.length === 1 ? '' : 's'} to "${chosen.name}".`
      );
      setOutreachModalLeads(null);
      if (leadIdsToAdd.length > 1) setSelectedLeadIds([]);
      if (openAfter) onOpenOutreachList(chosen.id);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to update outreach list.');
    } finally {
      setSavingOutreachList(false);
    }
  };

  const openImportModal = () => {
    const validClientId =
      selectedClientId !== 'all' && clients.some((c) => c.id === selectedClientId)
        ? selectedClientId
        : '';
    setImportClientId(validClientId);
    setCsvFileName('');
    setCsvHeaders([]);
    setCsvRows([]);
    setCsvMapping(null);
    setImportOutreachChoice('none');
    setImportNewListName('');
    setImportModalOpen(true);
  };

  const loadCsvFile = async (file: File) => {
    if (!file) return;
    try {
      const content = await file.text();
      const { headers, rows } = parseCsvText(content);
      if (headers.length === 0 || rows.length === 0) {
        onNotify('error', 'No data rows found in that CSV file.');
        return;
      }
      setCsvFileName(file.name);
      setCsvHeaders(headers);
      setCsvRows(rows);
      setCsvMapping(autoDetectCsvMapping(headers));
    } catch {
      onNotify('error', 'Unable to read CSV file.');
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
      'Qualification Score',
      'Notes',
    ];
    const sample = [
      'Northstar Commerce',
      'https://northstarcommerce.com',
      'Jordan Patel',
      'Head of Growth',
      'jordan@northstarcommerce.com',
      'https://www.linkedin.com/in/jordan-patel',
      'E-Commerce',
      'Austin, US',
      '82',
      'Scaling paid acquisition and retention',
    ];
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = [headers.map(esc).join(','), sample.map(esc).join(',')].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'leads-import-template.csv';
    link.click();
    URL.revokeObjectURL(url);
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
        const score = Number.isFinite(rawScore) && getCol(row, csvMapping.qualificationScore) !== ''
          ? Math.max(0, Math.min(100, Math.round(rawScore)))
          : 70;

        return {
          clientId: validClientId,
          campaignId: '',
          companyName: company || (email.includes('@') ? email.split('@')[1] : 'Unnamed Company'),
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
          notes: getCol(row, csvMapping.notes),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [csvMapping, csvRows, clients, importClientId]);

  const handleConfirmCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mappedCsvLeads.length === 0) {
      onNotify('error', 'No valid contact rows to import. Check your column mapping.');
      return;
    }
    if (importOutreachChoice === '__create__' && !importNewListName.trim()) {
      onNotify('error', 'Enter a name for the new outreach list.');
      return;
    }

    setImportingCsv(true);
    try {
      const createdIds = await importLeadsBatch(uid, mappedCsvLeads);
      if (importOutreachChoice === '__create__') {
        const listName = importNewListName.trim();
        await createOutreachList(uid, listName, createdIds.slice(0, 500));
        onNotify(
          'success',
          `Imported ${createdIds.length} lead${createdIds.length === 1 ? '' : 's'} into "${listName}".`
        );
      } else if (importOutreachChoice !== 'none') {
        const existingList = outreachLists.find((l) => l.id === importOutreachChoice);
        if (existingList) {
          await addLeadsToOutreachList(
            existingList.id,
            existingList.leadIds,
            createdIds
          );
          onNotify(
            'success',
            `Imported ${createdIds.length} lead${createdIds.length === 1 ? '' : 's'} and added to "${existingList.name}".`
          );
        } else {
          onNotify('success', `Imported ${createdIds.length} leads from CSV.`);
        }
      } else {
        onNotify('success', `Imported ${createdIds.length} leads from CSV.`);
      }
      setImportModalOpen(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to import CSV leads.');
    } finally {
      setImportingCsv(false);
    }
  };

  const openEditModal = (lead: Lead) => {
    setEditingLead(lead);
    setClientId(lead.clientId);
    setCampaignId(lead.campaignId);
    setCompanyName(lead.companyName);
    setWebsite(lead.website);
    setContactName(lead.contactName);
    setJobTitle(lead.jobTitle);
    setBusinessEmail(lead.businessEmail);
    setLinkedInUrl(lead.linkedInUrl);
    setIndustry(lead.industry);
    setLocation(lead.location);
    setQualificationScore(lead.qualificationScore);
    setStatus(lead.status);
    setDataOrigin(lead.dataOrigin);
    setNotes(lead.notes);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLead) return;
    if (
      !companyName.trim() ||
      !contactName.trim() ||
      !jobTitle.trim() ||
      !industry.trim() ||
      !location.trim()
    ) {
      onNotify('error', 'Please fill in all required prospect fields.');
      return;
    }

    setSaving(true);
    try {
      await updateLead(uid, editingLead.id, editingLead.clientId, {
        campaignId,
        companyName,
        website,
        contactName,
        jobTitle,
        businessEmail,
        linkedInUrl,
        telegramHandle: '',
        industry,
        location,
        qualificationScore,
        status,
        dataOrigin,
        notes,
      });
      onNotify('success', `Updated lead ${contactName}.`);
      setModalOpen(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save lead.');
    } finally {
      setSaving(false);
    }
  };

  const handleModalLookupContact = async () => {
    if (!website.trim() && !companyName.trim()) {
      onNotify('error', 'Enter a company name or website first to scan for public contact info.');
      return;
    }
    setModalLookupLoading(true);
    try {
      const result = await lookupProspectContact({
        companyName: companyName.trim() || website.trim(),
        website: website.trim(),
        industry: industry.trim(),
        location: location.trim(),
        suggestedTitle: jobTitle.trim(),
      });
      if (result.contactName && (!contactName.trim() || contactName.includes('(') || contactName.startsWith('Target:'))) {
        setContactName(result.contactName);
      }
      if (result.jobTitle && (!jobTitle.trim() || jobTitle === 'Decision Maker')) {
        setJobTitle(result.jobTitle);
      }
      if (result.businessEmail) {
        setBusinessEmail(result.businessEmail);
      }
      const foundPersonalLi =
        result.linkedInUrl && isPersonalLinkedInUrl(result.linkedInUrl) ? result.linkedInUrl : '';
      if (foundPersonalLi) {
        setLinkedInUrl(foundPersonalLi);
      } else if (isCompanyLinkedInUrl(linkedInUrl) || /linkedin\.com\/search\//i.test(linkedInUrl)) {
        setLinkedInUrl('');
      }
      if (result.businessEmail || foundPersonalLi) {
        setDataOrigin('verified');
      }
      const extraInfo = [
        result.summary,
        !foundPersonalLi && result.companyLinkedInUrl
          ? `Company LinkedIn: ${result.companyLinkedInUrl}`
          : '',
        !result.businessEmail && result.contactPageUrl
          ? `Contact: ${result.contactPageUrl}`
          : '',
        result.phone ? `Phone: ${result.phone}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      if (extraInfo) {
        setNotes((prev) =>
          prev.trim() && !prev.includes(extraInfo) ? `${extraInfo}\n${prev.trim()}` : extraInfo
        );
      }
      const foundBits = [
        foundPersonalLi ? 'personal LinkedIn (/in/)' : '',
        result.businessEmail ? `email ${result.businessEmail}` : '',
      ].filter(Boolean);
      onNotify(
        'success',
        foundBits.length > 0
          ? `Found ${foundBits.join(', ')}.`
          : result.contactPageUrl || result.companyLinkedInUrl
            ? 'Found LinkedIn People & company contact links.'
            : 'Scanned public sources. Use Find People in the table if needed.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Contact lookup failed.');
    } finally {
      setModalLookupLoading(false);
    }
  };

  const handleRowLookupContact = async (lead: Lead) => {
    setLookingUpLeadId(lead.id);
    try {
      const result = await lookupProspectContact({
        companyName: lead.companyName,
        website: lead.website,
        industry: lead.industry,
        location: lead.location,
        suggestedTitle: lead.jobTitle,
      });

      const nextEmail = result.businessEmail || lead.businessEmail;
      const foundPersonalLi =
        result.linkedInUrl && isPersonalLinkedInUrl(result.linkedInUrl) ? result.linkedInUrl : '';
      const existingPersonalLi = isPersonalLinkedInUrl(lead.linkedInUrl) ? lead.linkedInUrl : '';
      const nextLinkedIn = foundPersonalLi || existingPersonalLi;

      const legacyCompanyLi =
        !result.companyLinkedInUrl && isCompanyLinkedInUrl(lead.linkedInUrl)
          ? lead.linkedInUrl
          : result.companyLinkedInUrl || '';

      const nextContactName =
        result.contactName &&
        (!lead.contactName ||
          lead.contactName.includes('To Identify') ||
          lead.contactName.includes('Verify Contact') ||
          lead.contactName.startsWith('Target:'))
          ? result.contactName
          : lead.contactName;
      const nextTitle =
        result.jobTitle && (!lead.jobTitle || lead.jobTitle === 'Decision Maker')
          ? result.jobTitle
          : lead.jobTitle;

      const extraInfo = [
        result.summary,
        !nextLinkedIn && legacyCompanyLi ? `Company LinkedIn: ${legacyCompanyLi}` : '',
        !nextEmail && result.contactPageUrl ? `Contact: ${result.contactPageUrl}` : '',
        result.phone ? `Phone: ${result.phone}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const mergedNotes = extraInfo
        ? lead.notes.includes(extraInfo)
          ? lead.notes
          : [extraInfo, lead.notes].filter(Boolean).join('\n')
        : lead.notes;

      await updateLead(uid, lead.id, lead.clientId, {
        campaignId: lead.campaignId,
        companyName: lead.companyName,
        website: lead.website,
        contactName: nextContactName,
        jobTitle: nextTitle,
        businessEmail: nextEmail,
        linkedInUrl: nextLinkedIn,
        telegramHandle: '',
        industry: lead.industry,
        location: lead.location,
        qualificationScore: lead.qualificationScore,
        status: lead.status,
        dataOrigin: nextEmail || nextLinkedIn ? 'verified' : lead.dataOrigin,
        notes: mergedNotes,
      });

      const foundBits = [
        foundPersonalLi ? 'personal LinkedIn (/in/)' : '',
        result.businessEmail ? `email ${result.businessEmail}` : '',
      ].filter(Boolean);
      onNotify(
        'success',
        foundBits.length > 0
          ? `Updated ${lead.companyName} with ${foundBits.join(', ')}.`
          : `Updated ${lead.companyName} with LinkedIn People & web search links.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to look up contact info.');
    } finally {
      setLookingUpLeadId(null);
    }
  };

  const openTransferModal = (lead: Lead) => {
    setTransferLead(lead);
    setTransferCompany(lead.companyName);
    setTransferWebsite(lead.website);
    setTransferIndustry(lead.industry || 'B2B');
    setTransferProductService(
      lead.notes
        ? lead.notes.split('\n').slice(-1)[0].slice(0, 600)
        : `${lead.industry || 'B2B'} organization converted from outbound lead pipeline.`
    );
    setTransferTargetMarket(
      `${lead.location} · Primary Contact: ${lead.contactName} (${lead.jobTitle})${
        lead.businessEmail ? ` · ${lead.businessEmail}` : ''
      }`
    );
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferLead) return;
    if (
      !transferCompany.trim() ||
      !transferIndustry.trim() ||
      !transferProductService.trim() ||
      !transferTargetMarket.trim()
    ) {
      onNotify('error', 'Please fill in all required Client profile fields.');
      return;
    }
    setTransferring(true);
    try {
      const newClientId = await transferLeadToClient(uid, transferLead, {
        companyName: transferCompany.trim(),
        website: transferWebsite.trim(),
        industry: transferIndustry.trim(),
        productService: transferProductService.trim(),
        targetMarket: transferTargetMarket.trim(),
      });
      setTransferLead(null);
      onNotify(
        'success',
        `Transferred ${transferCompany.trim()} to Clients and marked lead as Converted.`
      );
      onTransferredToClient?.(newClientId);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Unable to transfer lead to Client.'
      );
    } finally {
      setTransferring(false);
    }
  };

  const handleAIScore = async (lead: Lead) => {
    const client = clients.find((c) => c.id === lead.clientId);
    const strat = strategies.find((s) => s.clientId === lead.clientId);
    const clientContext = client
      ? `${client.companyName} (${client.industry}): ${client.productService}. Target: ${client.targetMarket}`
      : `Direct B2B agency prospecting for prospective client ${lead.companyName} (${lead.industry} in ${lead.location}).`;

    setScoringLeadId(lead.id);
    try {
      const res = await scoreLeadWithAI({
        clientContext,
        strategyCriteria: strat
          ? `${strat.idealCustomerProfile}\nCriteria: ${strat.leadQualificationCriteria.join('; ')}`
          : '',
        leadCompany: lead.companyName,
        leadTitle: lead.jobTitle,
        leadIndustry: lead.industry,
        leadLocation: lead.location,
        leadNotes: lead.notes,
      });
      setAiRationale({
        leadId: lead.id,
        score: res.score,
        recommendedStatus: res.recommendedStatus,
        rationale: res.rationale,
      });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'AI qualification check failed.');
    } finally {
      setScoringLeadId(null);
    }
  };

  const applyAIScore = async () => {
    if (!aiRationale) return;
    const lead = leads.find((l) => l.id === aiRationale.leadId);
    if (!lead) return;
    try {
      await updateLeadScore(uid, lead.id, lead.clientId, lead.contactName, aiRationale.score);
      if (aiRationale.score >= qualificationThreshold && lead.status === 'New') {
        await updateLeadStatus(uid, lead.id, lead.clientId, lead.contactName, 'Qualified');
      }
      onNotify('success', `Applied AI score ${aiRationale.score}/100 to ${lead.contactName}.`);
      setAiRationale(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to apply score.');
    }
  };

  const handleExportCSV = () => {
    const headers = [
      'Company Name',
      'Website',
      'Contact Name',
      'Job Title',
      'Business Email',
      'Personal LinkedIn URL',
      'Industry',
      'Location',
      'Qualification Score',
      'Status',
      'Data Origin',
      'Client',
      'Campaign',
    ];
    const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
    const rows = filtered.map((l) => [
      l.companyName,
      l.website,
      l.contactName,
      l.jobTitle,
      l.businessEmail,
      l.linkedInUrl,
      l.industry,
      l.location,
      l.qualificationScore,
      l.status,
      l.dataOrigin,
      clientMap.get(l.clientId) ?? '',
      campaignMap.get(l.campaignId) ?? '',
    ]);
    const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join(
      '\n'
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `leadgen-ai-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    onNotify('success', `Exported ${filtered.length} leads to CSV.`);
  };

  const filtered = useMemo(() => {
    return leads.filter((l) => {
      if (selectedClientId !== 'all' && l.clientId !== selectedClientId) return false;
      if (statusFilter !== 'All' && l.status !== statusFilter) return false;
      if (onlyWithEmail && !l.businessEmail.trim()) return false;
      if (campaignFilter !== 'all' && l.campaignId !== campaignFilter) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        l.companyName.toLowerCase().includes(q) ||
        l.contactName.toLowerCase().includes(q) ||
        l.jobTitle.toLowerCase().includes(q) ||
        l.industry.toLowerCase().includes(q) ||
        l.location.toLowerCase().includes(q) ||
        l.businessEmail.toLowerCase().includes(q)
      );
    });
  }, [leads, selectedClientId, statusFilter, onlyWithEmail, campaignFilter, search]);

  const clientMap = new Map(clients.map((c) => [c.id, c.companyName]));
  const campaignMap = new Map(campaigns.map((c) => [c.id, c.name]));

  const selectedSet = useMemo(() => new Set(selectedLeadIds), [selectedLeadIds]);
  const selectedLeads = useMemo(
    () => leads.filter((l) => selectedSet.has(l.id)),
    [leads, selectedSet]
  );
  const selectedWithEmailCount = selectedLeads.filter((l) => Boolean(l.businessEmail.trim())).length;
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((l) => selectedSet.has(l.id));
  const inspectedLead = useMemo(
    () => leads.find((l) => l.id === inspectedLeadId) ?? null,
    [leads, inspectedLeadId]
  );

  const toggleLeadSelection = (leadId: string) => {
    setSelectedLeadIds((prev) =>
      prev.includes(leadId) ? prev.filter((id) => id !== leadId) : [...prev, leadId]
    );
  };

  const handleToggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredIds = new Set(filtered.map((l) => l.id));
      setSelectedLeadIds((prev) => prev.filter((id) => !filteredIds.has(id)));
    } else {
      setSelectedLeadIds((prev) => {
        const merged = new Set(prev);
        filtered.forEach((l) => merged.add(l.id));
        return Array.from(merged);
      });
    }
  };

  const handleSelectWithEmail = () => {
    const withEmailIds = filtered.filter((l) => Boolean(l.businessEmail.trim())).map((l) => l.id);
    if (withEmailIds.length === 0) {
      onNotify('error', 'No contacts in the current view have an email address yet. Run Scan Contacts first.');
      return;
    }
    setSelectedLeadIds(withEmailIds);
    onNotify('success', `Selected ${withEmailIds.length} contact(s) with email addresses.`);
  };

  const handleBulkScanContacts = async () => {
    if (selectedLeads.length === 0) return;
    setBulkScanning({ done: 0, total: selectedLeads.length });
    let updatedCount = 0;
    try {
      for (let idx = 0; idx < selectedLeads.length; idx += 1) {
        const lead = selectedLeads[idx];
        try {
          await handleRowLookupContact(lead);
          updatedCount += 1;
        } catch {
          // Continue scanning remaining selected leads
        }
        setBulkScanning({ done: idx + 1, total: selectedLeads.length });
      }
      onNotify('success', `Completed contact scan for ${updatedCount} selected contact(s).`);
    } finally {
      setBulkScanning(null);
    }
  };

  const handleBulkMarkQualified = async () => {
    if (selectedLeads.length === 0) return;
    setClearingLeads(true);
    try {
      for (const lead of selectedLeads) {
        if (lead.status !== 'Qualified' && lead.status !== 'Converted') {
          await updateLeadStatus(uid, lead.id, lead.clientId, lead.contactName, 'Qualified');
        }
      }
      onNotify('success', `Marked ${selectedLeads.length} contact(s) as Qualified.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to update selected contacts.');
    } finally {
      setClearingLeads(false);
    }
  };

  const handleDeleteSelectedLeads = async () => {
    if (selectedLeadIds.length === 0) return;
    setClearingLeads(true);
    try {
      const count = selectedLeadIds.length;
      await deleteLeadsBatch(uid, selectedLeadIds);
      setSelectedLeadIds([]);
      setInspectedLeadId('');
      onNotify('success', `Removed ${count} selected contact(s).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to delete selected contacts.');
    } finally {
      setClearingLeads(false);
    }
  };

  const handleClearAllLeads = async () => {
    const visibleOrAllIds = (selectedClientId === 'all' ? leads : filtered).map((l) => l.id);
    if (visibleOrAllIds.length === 0) return;
    setClearingLeads(true);
    try {
      await deleteLeadsBatch(uid, visibleOrAllIds);
      setSelectedLeadIds([]);
      setInspectedLeadId('');
      setConfirmClearAll(false);
      onNotify('success', `Cleared ${visibleOrAllIds.length} lead(s) from the list.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to clear leads.');
    } finally {
      setClearingLeads(false);
    }
  };

  const handleCopyEmail = async (leadId: string, email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      setCopiedEmailId(leadId);
      setTimeout(() => setCopiedEmailId(''), 1600);
    } catch {
      onNotify('error', 'Clipboard copy failed.');
    }
  };

  const totalWithEmailCount = useMemo(
    () => leads.filter((l) => Boolean(l.businessEmail.trim())).length,
    [leads]
  );

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-950 font-display tracking-tight">
            Saved Leads
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            {leads.length} total contact{leads.length === 1 ? '' : 's'} · {totalWithEmailCount} with email
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {confirmClearAll && (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={clearingLeads}
                onClick={() => void handleClearAllLeads()}
                className="px-3 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                {clearingLeads ? 'Clearing...' : 'Confirm Clear All'}
              </button>
              <button
                type="button"
                disabled={clearingLeads}
                onClick={() => setConfirmClearAll(false)}
                className="px-2.5 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          )}

          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setBulkMenuOpen(false);
                setRowMenuState(null);
                setToolbarMenuOpen((v) => !v);
              }}
              aria-label="Lead options"
              title="More options"
              className="p-2 text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {toolbarMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30 text-sm">
                <button
                  type="button"
                  disabled={filtered.length === 0}
                  onClick={() => {
                    setToolbarMenuOpen(false);
                    handleSelectWithEmail();
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-40"
                >
                  <Check className="w-3.5 h-3.5 text-violet-700" />
                  <span>Select Contacts With Email</span>
                </button>
                <button
                  type="button"
                  disabled={filtered.length === 0}
                  onClick={() => {
                    setToolbarMenuOpen(false);
                    handleExportCSV();
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                {leads.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolbarMenuOpen(false);
                      setConfirmClearAll(true);
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear All Leads</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={openImportModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>Import Leads</span>
          </button>
        </div>
      </div>

      {/* Unified Filter Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search contact, company, role, email..."
                className="w-full pl-10 pr-4 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyWithEmail((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                onlyWithEmail
                  ? 'border-violet-600 bg-violet-50 text-violet-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Has Email</span>
            </button>

            {campaigns.some((c) => selectedClientId === 'all' || c.clientId === selectedClientId) && (
              <select
                value={campaignFilter}
                onChange={(e) => setCampaignFilter(e.target.value)}
                aria-label="Filter by campaign"
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700"
              >
                <option value="all">All Campaigns</option>
                {campaigns
                  .filter((c) => selectedClientId === 'all' || c.clientId === selectedClientId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            )}
          </div>

          <div className="text-xs text-slate-500 font-mono tabular-nums shrink-0">
            {filtered.length} contact{filtered.length === 1 ? '' : 's'} shown
            {selectedLeadIds.length > 0 ? ` · ${selectedLeadIds.length} selected` : ''}
          </div>
        </div>

        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['All', ...LEAD_STATUSES] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {filtered.length > 0 && (
            <button
              type="button"
              onClick={handleToggleSelectAllFiltered}
              className="text-xs font-medium text-violet-700 hover:underline whitespace-nowrap"
            >
              {allFilteredSelected ? 'Deselect visible' : `Select all ${filtered.length}`}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Selection Bar -> Add to Outreach List + 3-dots options */}
      {selectedLeadIds.length > 0 && (
        <div className="bg-violet-50/80 border border-violet-200 rounded-xl px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-semibold text-violet-950 font-mono tabular-nums">
              {selectedLeadIds.length} selected
            </span>
            <span className="text-xs text-violet-800 font-mono tabular-nums">
              {selectedWithEmailCount} with email ·{' '}
              {selectedLeads.filter((l) => Boolean(l.linkedInUrl)).length} with LinkedIn
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  setToolbarMenuOpen(false);
                  setRowMenuState(null);
                  setBulkMenuOpen((v) => !v);
                }}
                aria-label="Selection options"
                title="Selection options"
                className="p-2 text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {bulkMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30">
                  <button
                    type="button"
                    onClick={() => openOutreachModal(selectedLeads)}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-violet-800 hover:bg-violet-50 flex items-center gap-2"
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    <span>Add to Outreach List</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(bulkScanning) || clearingLeads}
                    onClick={() => {
                      setBulkMenuOpen(false);
                      void handleBulkScanContacts();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>
                      {bulkScanning
                        ? `Scanning ${bulkScanning.done}/${bulkScanning.total}...`
                        : 'Scan Selected Contacts'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(bulkScanning) || clearingLeads}
                    onClick={() => {
                      setBulkMenuOpen(false);
                      void handleBulkMarkQualified();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Mark Qualified</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(bulkScanning) || clearingLeads}
                    onClick={() => {
                      setBulkMenuOpen(false);
                      void handleDeleteSelectedLeads();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Selected</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setBulkMenuOpen(false);
                      setSelectedLeadIds([]);
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-500 hover:bg-slate-50 flex items-center gap-2"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Clear Selection</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => openOutreachModal(selectedLeads)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg whitespace-nowrap"
            >
              <ListPlus className="w-3.5 h-3.5" />
              <span>Add to Outreach ({selectedLeads.length})</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* AI Qualification Result Callout */}
      {aiRationale && (
        <div className="p-4 bg-violet-50/70 border border-violet-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-violet-900">
              AI Qualification Analysis — Suggested Score:{' '}
              <span className="font-mono tabular-nums">{aiRationale.score}/100</span> (
              {aiRationale.recommendedStatus})
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">{aiRationale.rationale}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={applyAIScore}
              className="px-3.5 py-2 text-xs font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg whitespace-nowrap"
            >
              Apply Score
            </button>
            <button
              type="button"
              onClick={() => setAiRationale(null)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Interactive Contacts Table + Optional Contact Inspector Split */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <Users className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            {leads.length === 0 ? 'No contacts saved yet' : 'No contacts match current filters'}
          </h2>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            {leads.length === 0
              ? 'Find verified targets in Target Finder or upload a CSV file of contacts, then select the contacts to add to Outreach.'
              : 'Clear your filters or import a CSV file to build your outreach list.'}
          </p>
          {leads.length === 0 && (
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('leadgen-bot')}
                className="px-4 py-2 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg"
              >
                Find Targets
              </button>
              <button
                type="button"
                onClick={openImportModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Upload className="w-4 h-4" />
                <span>Import Leads (CSV)</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div
            className={`${
              inspectedLead ? 'xl:col-span-8' : 'xl:col-span-12'
            } bg-white border border-slate-200 rounded-xl overflow-hidden`}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 pl-4 pr-2 w-10">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        onChange={handleToggleSelectAllFiltered}
                        aria-label="Select all contacts"
                        className="h-4 w-4 rounded border-slate-300 text-violet-700 focus:ring-violet-600 cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-4">Contact &amp; Company</th>
                    <th className="py-3 px-4">Email &amp; Links</th>
                    <th className="py-3 px-4">Market</th>
                    <th className="py-3 px-4 text-right">Fit</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((lead) => {
                    const isChecked = selectedSet.has(lead.id);
                    const isInspected = inspectedLeadId === lead.id;
                    const safeWeb = sanitizeExternalUrl(lead.website);
                    const safeLi = sanitizeExternalUrl(lead.linkedInUrl);
                    const hasPersonalLi = Boolean(safeLi && isPersonalLinkedInUrl(safeLi));
                    const hasLegacyCompanyLi = Boolean(safeLi && isCompanyLinkedInUrl(safeLi));

                    const liPeopleMatch = lead.notes.match(/LinkedIn People:\s*(https?:\/\/\S+)/i);
                    const liSearchMatch = lead.notes.match(/LinkedIn search:\s*(https?:\/\/\S+)/i);
                    const companyLiMatch = lead.notes.match(/Company LinkedIn:\s*(https?:\/\/\S+)/i);
                    const safeCompanyLi = sanitizeExternalUrl(
                      companyLiMatch?.[1] ?? (hasLegacyCompanyLi ? safeLi : '')
                    );

                    const cleanTargetName =
                      lead.contactName &&
                      !lead.contactName.startsWith('Target:') &&
                      !lead.contactName.includes('Verify Contact') &&
                      !lead.contactName.includes('To Identify')
                        ? lead.contactName
                        : '';

                    const safeLiPeople = sanitizeExternalUrl(
                      liPeopleMatch?.[1] ??
                        liSearchMatch?.[1] ??
                        (safeCompanyLi
                          ? `${safeCompanyLi.replace(/\/+$/, '')}/people/${
                              lead.jobTitle ? `?keywords=${encodeURIComponent(lead.jobTitle)}` : ''
                            }`
                          : `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(
                              cleanTargetName
                                ? `${cleanTargetName} ${lead.companyName}`
                                : `${lead.companyName} ${lead.jobTitle}`
                            )}`)
                    );

                    return (
                      <tr
                        key={lead.id}
                        onClick={() =>
                          setInspectedLeadId((prev) => (prev === lead.id ? '' : lead.id))
                        }
                        className={`cursor-pointer transition-colors ${
                          isInspected
                            ? 'bg-violet-50/70'
                            : isChecked
                              ? 'bg-violet-50/30 hover:bg-violet-50/50'
                              : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td
                          className="py-3.5 pl-4 pr-2 align-top"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleLeadSelection(lead.id)}
                            aria-label={`Select ${lead.contactName}`}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-violet-700 focus:ring-violet-600 cursor-pointer"
                          />
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          <div className="font-semibold text-slate-900">{lead.contactName}</div>
                          <div className="text-xs text-slate-600 mt-0.5">{lead.jobTitle}</div>
                          <div
                            className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span>{lead.companyName}</span>
                            {safeWeb && (
                              <a
                                href={safeWeb}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open ${lead.companyName} website`}
                                className="text-violet-700 hover:text-violet-800"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </td>

                        <td
                          className="py-3.5 px-4 align-top text-xs space-y-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1.5 max-w-[220px]">
                            {lead.businessEmail ? (
                              <>
                                <a
                                  href={`mailto:${lead.businessEmail}`}
                                  className="text-violet-700 font-mono truncate hover:underline"
                                >
                                  {lead.businessEmail}
                                </a>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyEmail(lead.id, lead.businessEmail)}
                                  title="Copy email"
                                  className="text-slate-400 hover:text-slate-700 shrink-0"
                                >
                                  {copiedEmailId === lead.id ? (
                                    <Check className="w-3 h-3 text-emerald-700" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </>
                            ) : (
                              <span className="text-slate-400">No direct email</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            {hasPersonalLi && (
                              <a
                                href={safeLi}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-violet-700 hover:underline"
                              >
                                <span>LinkedIn</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {safeLiPeople && safeLiPeople !== safeLi && (
                              <a
                                href={safeLiPeople}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-slate-600 hover:text-violet-700 hover:underline"
                              >
                                <span>Find People</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top text-xs">
                          <div className="text-slate-800">{lead.industry}</div>
                          <div className="text-slate-500 mt-0.5">{lead.location}</div>
                        </td>

                        <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums">
                          <span
                            className={`font-semibold ${
                              lead.qualificationScore >= qualificationThreshold
                                ? 'text-emerald-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {lead.qualificationScore}
                          </span>
                        </td>

                        <td
                          className="py-3.5 px-4 align-top"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <select
                            aria-label={`Status for ${lead.contactName}`}
                            value={lead.status}
                            onChange={(e) => {
                              const nextStatus = e.target.value as LeadStatus;
                              if (nextStatus === 'Converted' && lead.status !== 'Converted') {
                                openTransferModal(lead);
                                return;
                              }
                              void updateLeadStatus(
                                uid,
                                lead.id,
                                lead.clientId,
                                lead.contactName,
                                nextStatus
                              );
                            }}
                            className="text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-violet-600"
                          >
                            {LEAD_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td
                          className="py-3.5 px-5 align-top text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setToolbarMenuOpen(false);
                                setBulkMenuOpen(false);
                                setRowMenuState((prev) =>
                                  prev?.leadId === lead.id
                                    ? null
                                    : {
                                        leadId: lead.id,
                                        top: Math.min(rect.bottom + 6, window.innerHeight - 280),
                                        right: Math.max(12, window.innerWidth - rect.right),
                                      }
                                );
                              }}
                              aria-label={`Options for ${lead.contactName}`}
                              title="More options"
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                            >
                              {lookingUpLeadId === lead.id || scoringLeadId === lead.id ? (
                                <Loader2 className="w-4 h-4 animate-spin text-violet-700" />
                              ) : (
                                <MoreVertical className="w-4 h-4" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => openOutreachModal([lead])}
                              title="Add to Outreach List"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-lg transition-colors"
                            >
                              <ListPlus className="w-3.5 h-3.5" />
                              <span>Outreach</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {inspectedLead && (
            <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-950 truncate">
                    {inspectedLead.contactName}
                  </h3>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {inspectedLead.jobTitle} · {inspectedLead.companyName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedLeadId('')}
                  aria-label="Close contact inspector"
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Email</span>
                  {inspectedLead.businessEmail ? (
                    <a
                      href={`mailto:${inspectedLead.businessEmail}`}
                      className="font-mono text-violet-700 hover:underline truncate"
                    >
                      {inspectedLead.businessEmail}
                    </a>
                  ) : (
                    <span className="text-slate-400">Not listed</span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Market</span>
                  <span className="text-slate-900 font-medium text-right">
                    {inspectedLead.industry} · {inspectedLead.location}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Qualification Fit</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {inspectedLead.qualificationScore}/100
                  </span>
                </div>
                {sanitizeExternalUrl(inspectedLead.website) && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Website</span>
                    <a
                      href={sanitizeExternalUrl(inspectedLead.website)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-violet-700 hover:underline truncate"
                    >
                      <span className="truncate">{inspectedLead.website}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>
                )}
              </div>

              {inspectedLead.notes && (
                <div className="pt-3 border-t border-slate-100">
                  <div className="text-xs font-medium text-slate-500 mb-1">Contact Notes</div>
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                    {inspectedLead.notes}
                  </p>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => toggleLeadSelection(inspectedLead.id)}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      selectedSet.has(inspectedLead.id)
                        ? 'border-violet-600 bg-violet-50 text-violet-900'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {selectedSet.has(inspectedLead.id) ? 'Selected' : 'Select Contact'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openOutreachModal([inspectedLead])}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg whitespace-nowrap"
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    <span>Add to Outreach</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(inspectedLead)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit Details</span>
                  </button>
                  {inspectedLead.status !== 'Converted' && (
                    <button
                      type="button"
                      onClick={() => openTransferModal(inspectedLead)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg whitespace-nowrap"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>To Client</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Edit Lead Modal */}
      {modalOpen && editingLead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900">Edit Lead</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid sm:grid-cols-2 gap-4">
                {!editingLead && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Client Assignment
                    </label>
                    <select
                      value={clientId}
                      onChange={(e) => {
                        setClientId(e.target.value);
                        setCampaignId('');
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Direct Prospect (No Client Yet)</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.companyName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Campaign (Optional)
                  </label>
                  <select
                    value={campaignId}
                    onChange={(e) => setCampaignId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Unassigned</option>
                    {campaigns
                      .filter((c) => clientId && c.clientId === clientId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={LIMITS.COMPANY_NAME}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company Website
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={LIMITS.WEBSITE}
                      value={website}
                      onChange={(e) => setWebsite(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={modalLookupLoading || (!website.trim() && !companyName.trim())}
                      onClick={handleModalLookupContact}
                      title="Scan website & public sources for individual/role email & LinkedIn People"
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-lg disabled:opacity-50 shrink-0 whitespace-nowrap"
                    >
                      {modalLookupLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Globe className="w-3.5 h-3.5" />
                      )}
                      <span>Find Info</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={LIMITS.CONTACT_NAME}
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Job Title *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={LIMITS.JOB_TITLE}
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Individual or Role Company Email
                  </label>
                  <input
                    type="email"
                    maxLength={LIMITS.EMAIL}
                    value={businessEmail}
                    onChange={(e) => setBusinessEmail(e.target.value)}
                    placeholder="name@company.com or founders@company.com"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Personal LinkedIn URL (/in/...)
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.WEBSITE}
                    value={linkedInUrl}
                    onChange={(e) => setLinkedInUrl(e.target.value)}
                    placeholder="https://www.linkedin.com/in/username"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Industry *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={LIMITS.INDUSTRY}
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Location *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={LIMITS.LOCATION}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="City, Country"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Qualification Score (0-100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={qualificationScore}
                    onChange={(e) => setQualificationScore(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as LeadStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {LEAD_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Data Origin
                  </label>
                  <select
                    value={dataOrigin}
                    onChange={(e) => setDataOrigin(e.target.value as LeadDataOrigin)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="manual">Manual Entry</option>
                    <option value="verified">Verified Prospect</option>
                    <option value="sample">Sample Data</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  maxLength={LIMITS.LEAD_NOTES}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                >
                  {saving ? 'Saving...' : editingLead ? 'Save Changes' : 'Add Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Positive Lead to Client Modal */}
      {transferLead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Transfer Positive Lead to Client
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Creates a new Client account from {transferLead.companyName} and marks this lead as Converted.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferLead(null)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmTransfer} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Client Company Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={LIMITS.COMPANY_NAME}
                  value={transferCompany}
                  onChange={(e) => setTransferCompany(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Website
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.WEBSITE}
                    value={transferWebsite}
                    onChange={(e) => setTransferWebsite(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Industry *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={LIMITS.INDUSTRY}
                    value={transferIndustry}
                    onChange={(e) => setTransferIndustry(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product / Service Overview *
                </label>
                <textarea
                  rows={2}
                  required
                  maxLength={LIMITS.PRODUCT_SERVICE}
                  value={transferProductService}
                  onChange={(e) => setTransferProductService(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Market &amp; Primary Contact *
                </label>
                <textarea
                  rows={2}
                  required
                  maxLength={LIMITS.TARGET_MARKET}
                  value={transferTargetMarket}
                  onChange={(e) => setTransferTargetMarket(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setTransferLead(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transferring}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                >
                  {transferring && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{transferring ? 'Transferring...' : 'Transfer to Client Page'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Floating Row 3-Dots Menu */}
      {rowMenuState &&
        (() => {
          const targetLead = leads.find((l) => l.id === rowMenuState.leadId);
          if (!targetLead) return null;
          return (
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ top: rowMenuState.top, right: rowMenuState.right }}
              className="fixed z-50 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5"
            >
              <button
                type="button"
                onClick={() => openOutreachModal([targetLead])}
                className="w-full px-3.5 py-2 text-left text-xs font-medium text-violet-800 hover:bg-violet-50 flex items-center gap-2"
              >
                <ListPlus className="w-3.5 h-3.5" />
                <span>Add to Outreach List</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRowMenuState(null);
                  onDraftOutreachForLead(targetLead);
                }}
                className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
              >
                <MailCheck className="w-3.5 h-3.5" />
                <span>Quick Outreach Draft</span>
              </button>
              <button
                type="button"
                disabled={lookingUpLeadId === targetLead.id}
                onClick={() => {
                  setRowMenuState(null);
                  void handleRowLookupContact(targetLead);
                }}
                className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Scan Contact Info</span>
              </button>
              <button
                type="button"
                disabled={scoringLeadId === targetLead.id}
                onClick={() => {
                  setRowMenuState(null);
                  void handleAIScore(targetLead);
                }}
                className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-violet-700" />
                <span>AI Score Fit</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRowMenuState(null);
                  openEditModal(targetLead);
                }}
                className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit Contact</span>
              </button>
              {targetLead.status !== 'Converted' && (
                <button
                  type="button"
                  onClick={() => {
                    setRowMenuState(null);
                    openTransferModal(targetLead);
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-emerald-700 hover:bg-emerald-50 flex items-center gap-2"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Transfer to Client</span>
                </button>
              )}
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={async () => {
                  setRowMenuState(null);
                  try {
                    await deleteLead(uid, targetLead.id, targetLead.contactName);
                    onNotify('success', `Removed ${targetLead.contactName}.`);
                  } catch (err) {
                    onNotify(
                      'error',
                      err instanceof Error ? err.message : 'Unable to delete lead.'
                    );
                  }
                }}
                className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Contact</span>
              </button>
            </div>
          );
        })()}

      {/* Add to Outreach List Modal */}
      {outreachModalLeads && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Add to Outreach List
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  {outreachModalLeads.length} contact
                  {outreachModalLeads.length === 1 ? '' : 's'} selected
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOutreachModalLeads(null)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {outreachLists.length === 0 ? (
                <div className="space-y-3">
                  <p className="text-sm text-slate-600">
                    No outreach lists yet. Create your first list with a name to save these contacts for outreach.
                  </p>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      List Name *
                    </label>
                    <input
                      type="text"
                      autoFocus
                      maxLength={LIMITS.OUTREACH_LIST_NAME}
                      value={newOutreachListName}
                      onChange={(e) => setNewOutreachListName(e.target.value)}
                      placeholder="e.g., Q1 E-Commerce Founders"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-xs font-medium text-slate-700">
                    Choose a list or create a new one
                  </div>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                    {outreachLists.map((list) => {
                      const existingSet = new Set(list.leadIds);
                      const newAdditions = outreachModalLeads.filter(
                        (l) => !existingSet.has(l.id)
                      ).length;
                      const isPicked =
                        outreachModalMode === 'existing' && targetOutreachListId === list.id;
                      return (
                        <button
                          key={list.id}
                          type="button"
                          onClick={() => {
                            setOutreachModalMode('existing');
                            setTargetOutreachListId(list.id);
                          }}
                          className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors flex items-center justify-between gap-3 ${
                            isPicked
                              ? 'border-violet-600 bg-violet-50/70'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 truncate">
                              {list.name}
                            </div>
                            <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                              {list.leadIds.length} contact{list.leadIds.length === 1 ? '' : 's'}
                              {newAdditions < outreachModalLeads.length
                                ? ` · ${outreachModalLeads.length - newAdditions} already added`
                                : ''}
                            </div>
                          </div>
                          <div
                            className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                              isPicked
                                ? 'border-violet-700 bg-violet-700 text-white'
                                : 'border-slate-300'
                            }`}
                          >
                            {isPicked && <Check className="w-2.5 h-2.5" />}
                          </div>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => setOutreachModalMode('create')}
                      className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors flex items-center justify-between gap-3 ${
                        outreachModalMode === 'create'
                          ? 'border-violet-600 bg-violet-50/70'
                          : 'border-dashed border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-medium text-violet-800">
                        <FolderPlus className="w-4 h-4" />
                        <span>Create New Outreach List</span>
                      </div>
                      <div
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          outreachModalMode === 'create'
                            ? 'border-violet-700 bg-violet-700 text-white'
                            : 'border-slate-300'
                        }`}
                      >
                        {outreachModalMode === 'create' && <Check className="w-2.5 h-2.5" />}
                      </div>
                    </button>
                  </div>

                  {outreachModalMode === 'create' && (
                    <div className="pt-1">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        New List Name *
                      </label>
                      <input
                        type="text"
                        autoFocus
                        maxLength={LIMITS.OUTREACH_LIST_NAME}
                        value={newOutreachListName}
                        onChange={(e) => setNewOutreachListName(e.target.value)}
                        placeholder="e.g., SaaS Operations Leaders"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingOutreachList}
                  onClick={() => setOutreachModalLeads(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingOutreachList}
                  onClick={() => void handleSaveToOutreachList(false)}
                  className="px-3.5 py-2 text-xs font-medium text-violet-800 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  {savingOutreachList ? 'Saving...' : 'Add & Stay'}
                </button>
                <button
                  type="button"
                  disabled={savingOutreachList}
                  onClick={() => void handleSaveToOutreachList(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  <span>{savingOutreachList ? 'Saving...' : 'Add & Open Outreach'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Import Leads (CSV) Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Import Leads from CSV</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload a CSV file, verify column mapping, and batch-import contacts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCsvImport} className="p-6 space-y-5 overflow-y-auto">
              {csvHeaders.length === 0 || !csvMapping ? (
                <div className="space-y-4">
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingCsv(true);
                    }}
                    onDragLeave={() => setIsDraggingCsv(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingCsv(false);
                      const droppedFile = e.dataTransfer.files?.[0];
                      if (droppedFile) void loadCsvFile(droppedFile);
                    }}
                    className={`block border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${
                      isDraggingCsv
                        ? 'border-violet-600 bg-violet-50/70'
                        : 'border-slate-300 hover:border-violet-400 hover:bg-slate-50/60'
                    }`}
                  >
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(e) => {
                        const picked = e.target.files?.[0];
                        if (picked) void loadCsvFile(picked);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <FileSpreadsheet className="w-9 h-9 text-violet-700 mx-auto" />
                    <div className="mt-3 text-sm font-semibold text-slate-900">
                      Drop your CSV file here, or click to browse
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Supports comma, semicolon, or tab-separated CSV exports.
                    </div>
                  </label>

                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Need a starting format?</span>
                    <button
                      type="button"
                      onClick={handleDownloadCsvTemplate}
                      className="inline-flex items-center gap-1.5 font-medium text-violet-700 hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download CSV Template</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileSpreadsheet className="w-4 h-4 text-violet-700 shrink-0" />
                      <div className="text-xs truncate">
                        <span className="font-semibold text-slate-900">{csvFileName}</span>
                        <span className="text-slate-500 font-mono tabular-nums">
                          {' '}
                          · {mappedCsvLeads.length} valid contact
                          {mappedCsvLeads.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>
                    <label className="text-xs font-medium text-violet-700 hover:underline cursor-pointer shrink-0">
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={(e) => {
                          const picked = e.target.files?.[0];
                          if (picked) void loadCsvFile(picked);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                      Choose Another File
                    </label>
                  </div>

                  {/* Column Mapping */}
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-700">Column Mapping</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {(
                        [
                          ['companyName', 'Company Name'],
                          ['contactName', 'Contact Name'],
                          ['jobTitle', 'Job Title'],
                          ['businessEmail', 'Email'],
                          ['website', 'Website'],
                          ['linkedInUrl', 'LinkedIn URL'],
                          ['industry', 'Industry'],
                          ['location', 'Location'],
                          ['qualificationScore', 'Fit Score'],
                          ['notes', 'Notes'],
                        ] as Array<[keyof CsvMapping, string]>
                      ).map(([fieldKey, label]) => (
                        <div key={fieldKey}>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {label}
                          </label>
                          <select
                            value={csvMapping[fieldKey]}
                            onChange={(e) =>
                              setCsvMapping((prev) =>
                                prev ? { ...prev, [fieldKey]: Number(e.target.value) } : prev
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          >
                            <option value={-1}>Skip / Not in CSV</option>
                            {csvHeaders.map((header, idx) => (
                              <option key={idx} value={idx}>
                                {header}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Optional Client & Outreach List Assignment */}
                  <div className="grid sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Client Assignment (Optional)
                      </label>
                      <select
                        value={importClientId}
                        onChange={(e) => setImportClientId(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Direct Prospect</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.companyName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Add to Outreach List (Optional)
                      </label>
                      <select
                        value={importOutreachChoice}
                        onChange={(e) => setImportOutreachChoice(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="none">Save to Leads only</option>
                        {outreachLists.map((list) => (
                          <option key={list.id} value={list.id}>
                            {list.name} ({list.leadIds.length})
                          </option>
                        ))}
                        <option value="__create__">+ Create New Outreach List</option>
                      </select>
                    </div>
                  </div>

                  {importOutreachChoice === '__create__' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        New Outreach List Name *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={LIMITS.OUTREACH_LIST_NAME}
                        value={importNewListName}
                        onChange={(e) => setImportNewListName(e.target.value)}
                        placeholder="e.g., Imported Q1 Prospects"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600"
                      />
                    </div>
                  )}

                  {/* Preview Table */}
                  {mappedCsvLeads.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-medium text-slate-500">
                        Preview (first {Math.min(5, mappedCsvLeads.length)} of{' '}
                        {mappedCsvLeads.length} rows)
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-100 text-slate-500">
                            <tr>
                              <th className="py-2 px-3">Contact</th>
                              <th className="py-2 px-3">Company</th>
                              <th className="py-2 px-3">Email</th>
                              <th className="py-2 px-3">Market</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {mappedCsvLeads.slice(0, 5).map((item, idx) => (
                              <tr key={idx}>
                                <td className="py-2 px-3">
                                  <div className="font-medium text-slate-900">
                                    {item.contactName}
                                  </div>
                                  <div className="text-[11px] text-slate-500">{item.jobTitle}</div>
                                </td>
                                <td className="py-2 px-3 text-slate-700">{item.companyName}</td>
                                <td className="py-2 px-3 font-mono text-slate-600">
                                  {item.businessEmail || '—'}
                                </td>
                                <td className="py-2 px-3 text-slate-500">
                                  {item.industry} · {item.location}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={importingCsv}
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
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
                      <span>
                        Import {mappedCsvLeads.length} Lead
                        {mappedCsvLeads.length === 1 ? '' : 's'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
