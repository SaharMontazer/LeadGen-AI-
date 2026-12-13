# Security Specification & Threat Model — LeadGen AI

## 1. Data Invariants
1. **Strict Tenant Ownership**: Every document in `clients`, `onboardingSubmissions`, `strategies`, `campaigns`, `leads`, `outreachDrafts`, and `activities` must carry an `ownerId` matching `request.auth.uid`, verified and email-verified (`request.auth.token.email_verified == true`).
2. **Master Gate Relational Integrity**: No `onboardingSubmission`, `strategy`, `campaign`, `lead`, or `outreachDraft` can be created without an existing parent document in `clients/{clientId}` whose `ownerId == request.auth.uid`.
3. **Immutable Audit Fields**: `ownerId` and `createdAt` cannot be modified after creation. `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
4. **PII Isolation**: User email addresses are isolated in `users/{userId}/private/{docId}` and readable/writable only by the owning user. Lead contact details are restricted strictly to `existing().ownerId == request.auth.uid` on both `get` and `list`.
5. **Terminal State Locking & Human Approval Gate**:
   - Completed campaigns (`status == 'Completed'`) cannot be edited afterward.
   - Outreach drafts (`outreachDrafts`) cannot transition to `sent_externally` unless `existing().approvalStatus == 'approved'`, and once `sent_externally`, are permanently locked against mutation.
6. **Strict Schema Enforcement**: Every write passes a standalone `isValid[Entity]()` helper verifying exact required/allowed key sets, types, bounded string lengths, regex-validated IDs (`^[a-zA-Z0-9_\-]+$`), and bounded arrays.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Ownership Spoof**: Creating a `clients` doc with `ownerId: "other-user-uid"`. -> Denied by `data.ownerId == request.auth.uid`.
2. **Shadow / Ghost Field Injection**: Creating a `leads` doc with all valid fields plus `isVerified: true` or `adminOverride: true`. -> Denied by `data.keys().hasOnly(...)`.
3. **Orphaned Child Record**: Creating a `leads` or `campaigns` doc referencing a nonexistent `clientId: "nonexistent-client"` or another user's `clientId`. -> Denied by `get(/databases/$(database)/documents/clients/$(incoming().clientId)).data.ownerId == request.auth.uid`.
4. **Unverified Email Bypass**: Attempting any write with `request.auth.token.email_verified == false`. -> Denied by `isEmailVerified()`.
5. **Path ID Poisoning**: Creating `/clients/invalid$id!with/junk` or 1.5KB ID string. -> Denied by `isValidId(clientId)`.
6. **Client-Clock Timestamp Forgery**: Creating a client with `createdAt` set to a past or future client timestamp instead of `request.time`. -> Denied by `data.createdAt == request.time`.
7. **Immutable Owner Hijack on Update**: Updating a client with `ownerId` changed to a second user. -> Denied by `incoming().ownerId == existing().ownerId`.
8. **Outreach Approval Bypass**: Directly updating an `outreachDraft` from `pending_review` to `sent_externally` without passing through `approved`. -> Denied by `existing().approvalStatus == 'approved'` gate on send transition.
9. **Post-Terminal Mutation**: Updating an `outreachDraft` whose `approvalStatus == 'sent_externally'` or a `campaign` whose `status == 'Completed'`. -> Denied by terminal state lock.
10. **Value Poisoning on Update**: Updating `qualificationScore` on a lead to `"999"` (string) or `150` (out of range). -> Denied because `isValidLead(incoming())` wraps the entire `allow update` block.
11. **Unbounded Array Exhaustion**: Submitting 100 strings in `targetIndustries` on a strategy. -> Denied by `data.targetIndustries.size() <= 20`.
12. **Blanket List Query Scraping**: Listing `/leads` without filtering `where('ownerId', '==', auth.uid)`. -> Denied by `allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid`.
