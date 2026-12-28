/**
 * Outreach Sender Accounts & Automation Service
 * Handles sender profiles (Gmail, LinkedIn, Instagram, Webhooks), rate limiting, and automation logs.
 */

export type SenderChannelType = 'gmail' | 'linkedin' | 'instagram' | 'webhook';

export interface SenderAccount {
  id: string;
  channel: SenderChannelType;
  name: string;
  identifier: string; // Email address, LinkedIn profile/vanity URL, or Instagram @handle
  status: 'connected' | 'needs_auth' | 'rate_limited';
  dailyLimit: number;
  sentToday: number;
  lastResetDate: string; // Format: YYYY-MM-DD
  connectedAt: string;
  notes?: string;
  details?: {
    webhookUrl?: string;
    profileUrl?: string;
    authType?: string;
    customNote?: string;
  };
}

export interface AutomationExecutionConfig {
  listId: string;
  channel: SenderChannelType | 'multi';
  targetFilter: 'all' | 'ready_only' | 'undrafted';
  delaySeconds: number; // Interval between outreach steps
  maxBatchCount: number; // Cap of leads to process in current run
  stopOnError: boolean;
  senderAccountId: string;
}

export interface AutomationLogItem {
  id: string;
  timestamp: string;
  leadId: string;
  leadName: string;
  companyName: string;
  channel: string;
  recipient: string;
  status: 'success' | 'failed' | 'skipped';
  details: string;
  messagePreview?: string;
}

function getTodayString(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getDefaultSenderAccounts(userEmail?: string): SenderAccount[] {
  const today = getTodayString();
  return [
    {
      id: 'sender-gmail-primary',
      channel: 'gmail',
      name: 'Gmail Workspace Account',
      identifier: userEmail || 'Not connected',
      status: 'needs_auth',
      dailyLimit: 150,
      sentToday: 0,
      lastResetDate: today,
      connectedAt: '',
      notes: 'Direct delivery through Google Workspace REST API with OAuth token authorization.',
      details: {},
    },
    {
      id: 'sender-linkedin-primary',
      channel: 'linkedin',
      name: 'LinkedIn Sales Navigator / InMail',
      identifier: 'linkedin.com/in/profile',
      status: 'connected',
      dailyLimit: 25,
      sentToday: 0,
      lastResetDate: today,
      connectedAt: new Date().toISOString(),
      notes: 'Automated outreach launcher for 1st-degree DMs, connection requests with notes, and InMails.',
      details: {
        profileUrl: 'https://linkedin.com',
      },
    },
    {
      id: 'sender-instagram-primary',
      channel: 'instagram',
      name: 'Instagram Direct Message Hub',
      identifier: '@founder.growth',
      status: 'connected',
      dailyLimit: 30,
      sentToday: 0,
      lastResetDate: today,
      connectedAt: new Date().toISOString(),
      notes: 'Direct DM outreach dispatcher with deep-link support and auto-message drafting.',
      details: {
        customNote: 'Direct message automation',
      },
    },
    {
      id: 'sender-webhook-primary',
      channel: 'webhook',
      name: 'CRM / Webhook Dispatcher',
      identifier: 'https://api.crm.io/webhook/outreach',
      status: 'needs_auth',
      dailyLimit: 500,
      sentToday: 0,
      lastResetDate: today,
      connectedAt: '',
      notes: 'Syncs outreach jobs directly with Zapier, Make, Telegram bots, or custom internal CRMs.',
      details: {
        webhookUrl: '',
      },
    },
  ];
}

const STORAGE_KEY_PREFIX = 'outreach_senders_v1_';

export function loadSenderAccounts(uid: string, defaultEmail?: string): SenderAccount[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${uid}`);
    if (!raw) {
      const defaults = getDefaultSenderAccounts(defaultEmail);
      saveSenderAccounts(uid, defaults);
      return defaults;
    }
    const parsed: SenderAccount[] = JSON.parse(raw);
    const today = getTodayString();
    // Daily quota reset if new calendar day
    const updated = parsed.map((acc) => {
      if (acc.lastResetDate !== today) {
        return {
          ...acc,
          sentToday: 0,
          lastResetDate: today,
        };
      }
      return acc;
    });
    return updated;
  } catch (e) {
    console.error('Failed to load sender accounts from storage:', e);
    return getDefaultSenderAccounts(defaultEmail);
  }
}

export function saveSenderAccounts(uid: string, accounts: SenderAccount[]): void {
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${uid}`, JSON.stringify(accounts));
  } catch (e) {
    console.error('Failed to save sender accounts to storage:', e);
  }
}

export function updateSenderAccount(
  uid: string,
  updated: SenderAccount,
  accounts: SenderAccount[]
): SenderAccount[] {
  const next = accounts.map((acc) => (acc.id === updated.id ? updated : acc));
  saveSenderAccounts(uid, next);
  return next;
}

export function recordSenderActivity(
  uid: string,
  accountId: string,
  accounts: SenderAccount[]
): SenderAccount[] {
  const today = getTodayString();
  const next = accounts.map((acc) => {
    if (acc.id === accountId) {
      const isToday = acc.lastResetDate === today;
      const count = isToday ? acc.sentToday + 1 : 1;
      return {
        ...acc,
        sentToday: count,
        lastResetDate: today,
        status: count >= acc.dailyLimit ? ('rate_limited' as const) : acc.status,
      };
    }
    return acc;
  });
  saveSenderAccounts(uid, next);
  return next;
}
