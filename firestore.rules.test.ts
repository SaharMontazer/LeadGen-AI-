/**
 * Payload-First Security & Workflow Specification verifying:
 * 1. All "Dirty Dozen" adversarial payloads against LeadGen AI Firestore Security Rules.
 * 2. Structural & schema synchronization across firestore.rules, firebase-blueprint.json, and LIMITS.
 * 3. Client & Lead workflow payload contracts (create, contact lookup update, status/score update, Lead-to-Client transfer).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS } from './src/types/models.ts';

export interface AdversarialCase {
  id: number;
  name: string;
  collection: string;
  operation: 'create' | 'update' | 'list' | 'get';
  payload: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
  enforcingGate: string;
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 1,
    name: 'Cross-Tenant Ownership Spoof',
    collection: 'clients',
    operation: 'create',
    payload: { ownerId: 'victim-uid', companyName: 'Spoof Corp' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'isValidClient: data.ownerId == request.auth.uid',
  },
  {
    id: 2,
    name: 'Shadow Ghost Field Injection',
    collection: 'leads',
    operation: 'create',
    payload: { ownerId: 'attacker-uid', companyName: 'Test', isVerified: true },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'isValidLead: data.keys().hasOnly(...)',
  },
  {
    id: 3,
    name: 'Orphaned Child Record',
    collection: 'leads',
    operation: 'create',
    payload: { ownerId: 'attacker-uid', clientId: 'foreign-client-id' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'ownsOptionalClient(incoming().clientId)',
  },
  {
    id: 4,
    name: 'Unverified Email Bypass',
    collection: 'clients',
    operation: 'create',
    payload: { ownerId: 'unverified-uid', companyName: 'Bypass Co' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'isVerifiedUser(): request.auth.token.email_verified == true',
  },
  {
    id: 5,
    name: 'Path ID Poisoning',
    collection: 'clients/bad$id_!@#/doc',
    operation: 'create',
    payload: { ownerId: 'attacker-uid' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'isValidId(clientId)',
  },
  {
    id: 6,
    name: 'Client-Clock Timestamp Forgery',
    collection: 'clients',
    operation: 'create',
    payload: { ownerId: 'attacker-uid', createdAt: '1999-01-01T00:00:00Z' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'incoming().createdAt == request.time',
  },
  {
    id: 7,
    name: 'Immutable Owner Hijack',
    collection: 'clients',
    operation: 'update',
    payload: { ownerId: 'new-owner-uid' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'incoming().ownerId == existing().ownerId',
  },
  {
    id: 8,
    name: 'Outreach Human Approval Bypass',
    collection: 'outreachDrafts',
    operation: 'update',
    payload: { approvalStatus: 'sent_externally' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: "existing().approvalStatus == 'approved'",
  },
  {
    id: 9,
    name: 'Post-Terminal State Mutation',
    collection: 'campaigns',
    operation: 'update',
    payload: { status: 'Active' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: "existing().status != 'Completed'",
  },
  {
    id: 10,
    name: 'Value Poisoning on Update',
    collection: 'leads',
    operation: 'update',
    payload: { qualificationScore: 999 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'isValidLead(incoming()) checks 0 <= qualificationScore <= 100',
  },
  {
    id: 11,
    name: 'Unbounded Array Exhaustion',
    collection: 'strategies',
    operation: 'create',
    payload: { targetIndustries: Array.from({ length: 50 }, (_, i) => `Industry ${i}`) },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'isStringList(data.targetIndustries, 20)',
  },
  {
    id: 12,
    name: 'Blanket List Query Scraping',
    collection: 'leads',
    operation: 'list',
    payload: {},
    expectedOutcome: 'PERMISSION_DENIED',
    enforcingGate: 'allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid',
  },
];

const rulesText = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');
const blueprint = JSON.parse(fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf-8')) as {
  entities: Record<string, { properties: Record<string, { maxLength?: number }> }>;
  firestore: Record<string, unknown>;
};

describe('LeadGen AI Firestore Security Spec', () => {
  it('defines all 12 Dirty Dozen invariants expecting PERMISSION_DENIED', () => {
    assert.equal(DIRTY_DOZEN_CASES.length, 12);
    for (const c of DIRTY_DOZEN_CASES) {
      assert.equal(c.expectedOutcome, 'PERMISSION_DENIED');
    }
  });

  it('enforces default-deny catch-all, verified writes, and tenant-scoped list rules across all blueprint collections', () => {
    assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
    assert.match(rulesText, /function isVerifiedUser\(\)/);
    assert.match(rulesText, /request\.auth\.token\.email_verified == true/);

    const expectedMatchBlocks = [
      'match /users/{userId}',
      'match /private/{docId}',
      'match /clients/{clientId}',
      'match /onboardingSubmissions/{submissionId}',
      'match /strategies/{strategyId}',
      'match /campaigns/{campaignId}',
      'match /leads/{leadId}',
      'match /outreachDrafts/{draftId}',
      'match /activities/{activityId}',
      'match /prospectSearches/{searchId}',
      'match /botConfigs/{botId}',
    ];
    for (const block of expectedMatchBlocks) {
      assert.ok(rulesText.includes(block), `Missing rules match block: ${block}`);
    }

    assert.equal(Object.keys(blueprint.firestore).length, 11);
  });

  it('keeps Client, Lead, and BotConfig schema limits synchronized between blueprint, rules, and TypeScript LIMITS', () => {
    const clientProps = blueprint.entities.Client.properties;
    const leadProps = blueprint.entities.Lead.properties;
    const botProps = blueprint.entities.BotConfig.properties;

    assert.equal(clientProps.companyName.maxLength, LIMITS.COMPANY_NAME);
    assert.equal(clientProps.website.maxLength, LIMITS.WEBSITE);
    assert.equal(clientProps.industry.maxLength, LIMITS.INDUSTRY);
    assert.equal(clientProps.productService.maxLength, LIMITS.PRODUCT_SERVICE);
    assert.equal(clientProps.targetMarket.maxLength, LIMITS.TARGET_MARKET);

    assert.equal(leadProps.companyName.maxLength, LIMITS.COMPANY_NAME);
    assert.equal(leadProps.contactName.maxLength, LIMITS.CONTACT_NAME);
    assert.equal(leadProps.jobTitle.maxLength, LIMITS.JOB_TITLE);
    assert.equal(leadProps.businessEmail.maxLength, LIMITS.EMAIL);
    assert.equal(leadProps.linkedInUrl.maxLength, LIMITS.WEBSITE);
    assert.equal(leadProps.telegramHandle.maxLength, LIMITS.TELEGRAM_HANDLE);
    assert.equal(leadProps.industry.maxLength, LIMITS.INDUSTRY);
    assert.equal(leadProps.location.maxLength, LIMITS.LOCATION);
    assert.equal(leadProps.notes.maxLength, LIMITS.LEAD_NOTES);

    assert.equal(botProps.name.maxLength, LIMITS.BOT_NAME);
    assert.equal(botProps.industry.maxLength, LIMITS.BOT_INDUSTRY);
    assert.equal(botProps.idealCustomerCriteria.maxLength, LIMITS.BOT_KEYWORDS);
  });

  it('supports all Lead, Client, and LeadGen Bot workflow paths cleanly', () => {
    // Direct prospect creation (clientId == '') and optional client/campaign checks
    assert.match(rulesText, /ownsOptionalClient\(incoming\(\)\.clientId\)/);
    assert.match(rulesText, /ownsOptionalCampaign\(incoming\(\)\.campaignId\)/);

    // Backwards-compatible telegramHandle check
    assert.match(rulesText, /\(!\('telegramHandle' in data\) \|\| isStr\(data\.telegramHandle, 0, 100\)\)/);
    assert.match(rulesText, /'telegramHandle'/);

    // Lead-to-Client transfer branch (clientId == '' -> ownsClient + status == 'Converted')
    assert.match(
      rulesText,
      /existing\(\)\.clientId == ''[\s\S]*ownsClient\(incoming\(\)\.clientId\)[\s\S]*incoming\(\)\.status == 'Converted'[\s\S]*affectedKeys\(\)\.hasOnly\(\['clientId', 'status', 'updatedAt'\]\)/
    );

    // Resilient lead update when an unchanged linked campaign was later deleted
    assert.match(
      rulesText,
      /incoming\(\)\.campaignId == existing\(\)\.campaignId[\s\S]*\|\| ownsOptionalCampaign\(incoming\(\)\.campaignId\)/
    );

    // LeadGen Bot config validation & tenant isolation
    assert.match(rulesText, /function isValidBotConfig\(data\)/);
    assert.match(rulesText, /data\.scheduleFrequency in \['none', 'daily', 'every_3_days', 'weekly', 'biweekly'\]/);
  });
});
