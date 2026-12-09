# DCT-CRM

Enterprise Multi-Tenant CRM with dynamic object management, role-based access control, and permission-based authorization.

## Tech Stack

- **Frontend:** Next.js 14 (App Router), shadcn/ui, TypeScript
- **Backend:** Express.js, TypeScript
- **Database:** PostgreSQL, Prisma ORM
- **Auth:** JWT (HTTP-only cookies)

## Features

- Multi-tenant architecture with Super Admin
- Dynamic Object Manager (create custom objects/fields at runtime)
- Role-based access control (RBAC) with profiles, permission sets, and direct permissions
- 100 granular permissions across 20 modules
- Standard Lead fields (27 fields with picklists)
- Dynamic forms, tables, and detail views
- CRM workflow engine with status transitions
- Audit logging and activity tracking

Lead deletion requires an effective Lead Delete grant and record access (super administrators retain full access). The profile's Lead object setting supersedes duplicate legacy grants from that profile; separately assigned permission sets, roles, and direct grants can still grant Delete.

Existing audit entries created during impersonation retain the acting user's
identity and also record the initiating user's ID and available request IP.
Lead audit history displays the initiating user as the performer. Record creator
and ownership fields are not changed, so existing record access is preserved.
This attribution applies only where an audit entry is already written; it does
not guarantee complete or tamper-resistant auditing across all operations.

## Report folder sharing

Folder owners and tenant administrators have Manage access. User, role, and
role-with-subordinates shares grant View, Edit, or Manage access; the highest
grant applies to the folder and its descendants. Existing public folder
visibility and individual report shares remain effective. Report object and
underlying record permissions still apply. Public Groups are not yet available.
Create a subfolder from a folder's action menu; a folder with active subfolders
cannot be deleted until those subfolders are removed.

The sharing API uses `/api/report-folders/:id/shares` (also available under
`/api/folders/:id/shares`) for listing, bulk creation, updates, and removal.
Bulk creation accepts `principalType`, `principalIds`, and `accessLevel`; it
only upgrades existing grants. PATCH can explicitly reduce a grant. Principal
search uses `/api/principals/search?folderId=...&type=USER|ROLE&q=...` and
requires Manage access to the selected folder. Share mutations and their audit
entries are committed together.

The report-folder migration must be reviewed and applied before running this
version against an existing database. It preserves valid legacy user/role
shares, but deliberately stops if old shares have ambiguous principals,
unknown access levels, tenant mismatches, or duplicate principals. Investigate
those records and the migration history with a verified backup before making
any changes; do not delete or silently merge shares. Follow the migration-history
precautions below. The previous singular share endpoints remain available.

Focused checks: run `npm run test --workspace=apps/api -- src/reports/folder-access.test.ts src/routes/reportFolderSharing.test.ts src/routes/reports.move.test.ts` and `npm run test --workspace=apps/web -- src/components/crm/report-folder-sharing.test.tsx`, followed by API and web type-checks. The PostgreSQL integration test is opt-in and requires its guarded disposable local test database; never point it at business data.

## Super Admin platform reporting

The independent platform reporting area is available at `/platform-reporting`
for authenticated Super Admin users. It uses dedicated `/api/super-admin/reporting`
endpoints and saved platform definitions; tenant dashboard and report settings
do not control or grant access to this data.

The registry is derived from the generated Prisma model metadata. It exposes
platform-wide `Tenant` and `Permission` data plus eligible models with a direct
`tenantId` ownership field. Sensitive/authentication models and fields, JSON and
binary fields, and models without a safely enforceable tenant owner are omitted.
Supported to-one relationships can be used as validated report filters; report
selection uses fields on the selected object, and grouping also supports the
validated tenant-name dimension for tenant-owned records.

Reports support all-tenant or selected-tenant scope, filters, AND/OR filter
groups, grouping, count/sum/average/min/max aggregates, sorting, pagination,
saved CRUD operations, and CSV export for raw-record reports. Dashboard
definitions are separate from tenant dashboards and contain reusable report
widgets with saved query definitions, scope, ordering, and size settings.
Tenant analytics currently compares per-company lead counts. Platform overview
booking values and approved CRM payment collections are shown separately and by
tenant currency; they are not combined into a single revenue figure.

Use the Prisma schema to create an empty development database. The repository's
existing migration history contains incomplete and failed entries; do not use
`prisma migrate deploy` as a fresh-clone setup or as a recovery shortcut. A
reviewed production migration/reconciliation path is still required before
deploying schema changes to an existing database.

For an existing database, first take a verified backup and inspect migration
state with `npx prisma migrate status --schema packages/db/prisma/schema.prisma`.
If Prisma reports applied migrations missing from this checkout, pending
migrations after a failed migration, or a history mismatch, stop: do not run
`migrate deploy`, `migrate resolve`, or `db push` until the physical schema and
migration ledger have been reconciled for that database.

## Getting Started

```bash
# Install dependencies
npm install

# Set up an empty local/development database
npm run db:generate
npm run db:push
npm run db:seed-super-admin
npm run db:seed
npm run db:seed:standard-metadata

# Start API server
cd apps/api
npm run dev

# Start Web server
cd apps/web
npm run dev
```

Lead imports over 5,000 rows use durable background jobs automatically. The
worker must be running to process them; `npm run dev:all` from the repository
root starts the API, web app, and Lead import worker together. If starting
services individually, also run `npm run dev:lead-import-worker`. Lead job Batch
size and Threads settings are persisted with each job and apply after a worker
restart. Deploy the new `LeadImportJob` progress/settings migration before
restarting the API and worker.
The import page checks a background job until it finishes while the page remains
open. Leaving or reloading the page does not stop the job, but the page cannot
automatically reconnect to a previous job.

The import worker automatically uses indexed duplicate checks when the
`20261203100000`–`20261203100005` contact-search database objects are present
and valid. It otherwise uses the existing search. Set
`LEAD_IMPORT_INDEXED_DUPLICATE_SEARCH=0` to disable the indexed search, or `1`
to require it at startup. The indexes do not change duplicate matching rules.

MIS and Finance approval access uses effective permissions. In Setup > Security >
Profiles, grant `MIS_APPROVAL_REVIEW` for MIS receipts and refunds,
`MIS_CANCELLATION_REVIEW` for booking cancellations, or
`FINANCE_APPROVAL_REVIEW` for Finance receipts, then assign the profile to users.
The approval permission migration preserves existing reviewer access; profile
names alone do not grant these permissions to newly created profiles.

MIS and Finance objects can be linked to live receipt approval data. Linked
records are read-only and require both object read and the corresponding approval
review permission; decisions remain in the existing approval workflows.
Reports for linked approval objects are not yet supported.

For PM2 deployments, build the workspaces and start both managed processes with
`pm2 start ecosystem.config.cjs`. The configuration enables automatic restarts
and restarts either process if it exceeds 1 GB of memory.

`db:push` is for an empty local/development database, not for production
upgrades. `db:seed:standard-metadata` additively fills missing standard Lead,
Salesforce, and Unit metadata for active tenants. It preserves existing field
definitions, picklist choices, layout sections, and tenant data.

## Login Credentials

| Email                   | Password    | Role        |
| ----------------------- | ----------- | ----------- |
| superadmin@dctcrm.com   | password123 | Super Admin |
| admin@dctcrm.com        | password123 | Admin       |
| salesmanager@dctcrm.com | password123 | Manager     |
| priya@dctcrm.com        | password123 | Sales       |
| amit@dctcrm.com         | password123 | Sales       |
| neha@dctcrm.com         | password123 | Presales    |
| finance@dctcrm.com      | password123 | Finance     |

## Test Users

The profile seed command creates or reuses these local test users in the
`dct-re` tenant. The password is hashed in the database and is intended only
for local testing.

| Profile | Username | Password |
|---|---|---|
| Admin | admin.test1@dctcrm.com | DctTest@123 |
| Admin | admin.test2@dctcrm.com | DctTest@123 |
| Admin | admin.test3@dctcrm.com | DctTest@123 |
| Presales | presales.test1@dctcrm.com | DctTest@123 |
| Presales | presales.test2@dctcrm.com | DctTest@123 |
| Presales | presales.test3@dctcrm.com | DctTest@123 |
| SVC | svc.test1@dctcrm.com | DctTest@123 |
| SVC | svc.test2@dctcrm.com | DctTest@123 |
| SVC | svc.test3@dctcrm.com | DctTest@123 |
| Sales | sales.test1@dctcrm.com | DctTest@123 |
| Sales | sales.test2@dctcrm.com | DctTest@123 |
| Sales | sales.test3@dctcrm.com | DctTest@123 |
| CRM | crm.test1@dctcrm.com | DctTest@123 |
| CRM | crm.test2@dctcrm.com | DctTest@123 |
| CRM | crm.test3@dctcrm.com | DctTest@123 |
| Finance | finance.test1@dctcrm.com | DctTest@123 |
| Finance | finance.test2@dctcrm.com | DctTest@123 |
| Finance | finance.test3@dctcrm.com | DctTest@123 |
| Manager | manager.test1@dctcrm.com | DctTest@123 |
| Manager | manager.test2@dctcrm.com | DctTest@123 |
| Manager | manager.test3@dctcrm.com | DctTest@123 |
| Recovery | recovery.test1@dctcrm.com | DctTest@123 |
| Recovery | recovery.test2@dctcrm.com | DctTest@123 |
| Recovery | recovery.test3@dctcrm.com | DctTest@123 |

## Test Login

1. Start the application with `npm run dev`.
2. Open `http://localhost:3000/login`.
3. Use a profile-specific test user above.
4. Verify the displayed profile and test its effective permissions.

### Channel Partner Portal

The CP portal runs separately at `http://localhost:3002/login`. Its accounts
are separate from CRM users and are not created by the CRM test-user seed.
Sign in to the CRM as an administrator, open **Setup → CP Portal Accounts**,
and create a portal account before signing in with its username or email and
password.

Local service URLs:

- Web: `http://localhost:3000`
- API: `http://localhost:3001`
- AI: `http://localhost:8001`
- CP Portal: `http://localhost:3002`

### Lead API test users

Lead creation is allowed for:

- `admin.test1@dctcrm.com`
- `admin.test2@dctcrm.com`
- `admin.test3@dctcrm.com`
- `presales.test1@dctcrm.com`
- `presales.test2@dctcrm.com`
- `presales.test3@dctcrm.com`

Lead creation is denied for negative API tests using:

- `sales.test1@dctcrm.com`
- `svc.test1@dctcrm.com`
- `crm.test1@dctcrm.com`
- `finance.test1@dctcrm.com`
- `manager.test1@dctcrm.com`
- `recovery.test1@dctcrm.com`

## Project Structure

```
dct-crm/
├── apps/
│   ├── api/          # Express.js backend
│   └── web/          # Next.js frontend
├── packages/
│   ├── db/           # Prisma schema & migrations
│   └── shared/       # Shared Zod schemas
```

## Lead duplicate handling

Manual Lead creation is processed by the backend `processLeadEnquiry` service.
It validates contact data, checks for duplicates inside the create transaction,
and only sends a genuinely new Lead through the existing assignment workflow.
An exact phone match is linked to the oldest matching Lead and receives a
source-specific `Enquiry` record; unresolved country-code ambiguity and
multiple email-only matches are returned as conflicts for review. This repository does not
contain Salesforce `SLeadTrigger` or `RelatedSourceHandler.duplicateCheck2()`
source code; the equivalent source-history model here is `Enquiry`.

Phone matching compares all three submitted phone slots with stored Lead phone
slots and phone slots on related `Enquiry` records. Formatting is removed and
country calling codes are included in normalized identities. Email matching
trims whitespace and ignores case across primary and secondary email slots.
Manual creation, GRE, Channel Partner Portal, and CSV Lead imports use the
backend matcher. CSV Lead rows are normalized and matched in one batched lookup,
then processed under one transaction with sorted contact locks; a conflict or
invalid row rolls back the entire import. Enquiries for a different project
are attached to the existing Lead without replacing its primary project
association.

Apply the additive country-code columns and normalized lookup indexes before
starting an API built with this change:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f packages/db/migrations/20261011_lead_duplicate_detection.sql
```

Lead detail queries also load related Opportunities. Ensure the database has
the nullable `Opportunity.notes` column expected by the Prisma schema:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f packages/db/migrations/20261011_opportunity_notes.sql
```

Run focused backend checks with:

```bash
node node_modules/typescript/bin/tsc --noEmit -p apps/api/tsconfig.json
node node_modules/vitest/vitest.mjs run apps/api/src
```

The database-backed concurrency test is opt-in. Run it against a local seeded
database with:

```bash
LEAD_DUPLICATE_INTEGRATION=1 node node_modules/vitest/vitest.mjs run \
  apps/api/src/services/enquiryProcessing.integration.test.ts
```

## Lead ownership and round robin

The usual lead handoffs are:

| Event | Assignment |
| --- | --- |
| New lead created | Pre Sales project round robin, unless a Sales owner was explicitly selected. If no eligible member is available, the current owner remains and a warning is returned. |
| New → Incoming through lead edit | Keep the current Pre Sales owner; otherwise assign through Pre Sales project round robin. If assignment is unavailable, the edit is rejected. |
| Incoming → Prospect using Push to SVC | SVC project round robin. |
| Site visit scheduled by Pre Sales | SVC project round robin; visits scheduled by other eligible users use the scheduler. |
| Site visit completed | Sales project round robin; a previously assigned Sales owner may be reused for a revisit. A missing eligible Sales assignment is recorded as pending. |
| Lead marked Lost | Recovery project round robin. |
| Receipt approved by MIS | CRM project round robin, followed by the booked-bucket policy if enabled. |

Booked-bucket members and the administrator fallback are configured separately.
Imports and reopened leads have their own assignment rules, and manual owner
changes can override the usual path. Generic lead edits involving status or
source can also trigger a matching queue outside the specific handoffs above;
status alone does not guarantee a profile for every operation.

Project round robin chooses a matching active project queue and advances through
eligible members in sequence. Members must have the appropriate user type and
profile, be active, available and working, not be on week off, and have
capacity. Queue matching also uses configured source and other criteria; these
project handoffs ignore queue status criteria.
# crm
