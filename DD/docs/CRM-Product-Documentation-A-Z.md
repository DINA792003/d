# DCT CRM
## Product Documentation: A–Z

**Product:** DCT CRM — multi-tenant real-estate sales and operations CRM  
**Document version:** 1.0  
**Implementation snapshot:** 19 November 2026  
**Audience:** Executives, administrators, sales, presales, site-visit, CRM, MIS, finance, channel partners, implementation teams  
**Status:** Source-grounded product reference; not a roadmap or a guarantee of configuration in every tenant

---

## Executive summary

DCT CRM is a browser-based, multi-tenant CRM for managing property enquiries and sales operations. Its principal business record is a tenant-owned Lead. The application links leads to Enquiries, owners and assignment history, Follow-ups and Activities, Site Visits, Projects and Units, Quotations, Bookings, Receipts, refunds, and audit history. Company administrators configure users, profiles, permissions, lead statuses, assignment queues, custom objects, fields, layouts, integrations, and data operations.

The CRM consists of a Next.js web application, an Express/TypeScript API, a PostgreSQL database accessed through Prisma, a separate Python FastAPI assistant service, and a separate channel-partner portal. The same canonical CRM database stores tenant data. Super Admin also has a separately defined platform-level reporting area.

This guide describes behavior verified in the repository as of the snapshot date. A screen or schema model is not, on its own, proof that every tenant has it enabled, that a workflow is deployed, or that a third-party integration is connected. Sections named **Known limits and verification points** call out incomplete, disabled, deployment-dependent, or non-automated behavior.

## 1. Scope, evidence, and terminology

### 1.1 What was reviewed

The product inventory was assembled from the web route/page tree, Express route and service inventory, shared validation helpers, Prisma schema, seeds, migrations, and integration/configuration code. The repository snapshot contains approximately 100 web page routes, 110 API route modules, 108 Prisma models, 22 Prisma enums, and separate portal and AI applications.

### 1.2 Evidence labels

| Label | Meaning |
|---|---|
| **Implemented** | A frontend/backend path or database behavior is present in the inspected source. Actual tenant configuration may still be required. |
| **Conditional** | Behavior depends on user permission, tenant data/configuration, profile, queue membership, environment, or external provider. |
| **Partial / not available** | A UI control, data model, route, or setting exists, but an end-to-end capability is absent, inactive, or explicitly untracked. |
| **Not established** | The source reviewed does not prove that the claimed behavior exists. Do not treat it as a product commitment. |

### 1.3 Terminology

- **Tenant / company:** the data and configuration boundary for a CRM customer. Tenant is the name used in the database; the UI often says Company.
- **Lead:** the customer/opportunity record and main sales-workflow anchor.
- **Enquiry:** a source/submission event connected to a lead. Multiple enquiries can relate to one lead.
- **Owner:** the CRM user currently responsible for the record. Assignment history can retain prior ownership.
- **Profile:** a job-function permission baseline such as Presales or Sales.
- **Role:** an organizational hierarchy used in sharing and access evaluation; it is not the same thing as a Profile.
- **MIS:** management-information review used for initial receipt and selected booking/refund workflows.
- **CRM Payment:** a subsequent payment/receipt path associated with an existing booked customer.
- **GRE:** a public, token-based visitor/registration workflow associated with leads and site visits.
- **SVC:** the site-visit coordination/assignment profile used in queue workflows.

## 2. Product architecture and access boundaries

```text
CRM browser (Next.js, port 3000)
  | authenticated API calls / same-origin proxy
  v
CRM API (Express, port 3001) ----> PostgreSQL (Prisma; canonical tenant data)
  |                                     |
  |---- AI proxy -----------------------+
  |       v
  |    AI service (FastAPI, port 8001)
  |
  |---- CP Portal API <---- separate portal UI (Next.js, port 3002)
  |
  |---- telephony / external API integrations
```

Tenant-owned records are generally queried using a tenant ID derived from the authenticated session. Additional record-level rules can constrain leads and related operations by owner, team, hierarchy, sharing, or “view all” permissions. Super Admin routes are separate where a cross-tenant capability is intended. API keys are a separate external-access mechanism with tenant scopes and lifecycle controls.

There are two distinct reporting areas:

1. **Tenant reports/dashboards:** tenant-configured and tenant-owned saved definitions.
2. **Super Admin platform reporting:** separate global report/dashboard definitions and API routes, backed by an allow-listed object registry and platform execution audit.

The platform reporting registry intentionally excludes unsafe/sensitive models and fields, JSON/binary values, and models without enforceable ownership. It is not a tenant dashboard extension.

## 3. End-to-end workflow: first enquiry to customer booking

### 3.1 Workflow at a glance

```text
Enquiry captured
  -> validate / normalize / duplicate match / idempotency check
  -> link to existing Lead or create a new Lead
  -> queue/round-robin assignment and owner history
  -> first contact, calls, activities, follow-ups, qualification
  -> schedule and conduct site visit; record feedback/location
  -> select project and available unit; prepare and confirm quotation
  -> create booking (unit becomes RESERVED)
  -> initial receipt submitted to MIS
  -> MIS approves: booking becomes BOOKED; CRM assignment is applied
  -> subsequent CRM payments go to Finance
  -> welcome call after required approved/issued receipts; booking becomes CONFIRMED
  -> complete booking-stage, document, activity and audit updates
```

The system has exceptions and configurable branches; this is the common path rather than a promise that every tenant uses every optional stage.

### 3.2 Lead/enquiry entry points

Leads can originate from manual CRM creation, imported data, configured external/API submissions, channel-partner submissions, and public GRE registration. Enquiry processing is a shared service used by several capture paths. It normalizes contact details, searches within the tenant, handles duplicate candidates, and records the source-specific Enquiry where appropriate.

**Duplicate and replay handling**

- Phone comparison removes formatting, considers country calling codes, compares the lead's phone slots, and also checks related Enquiry phone slots.
- Email comparison trims and case-normalizes primary/secondary email values.
- A unique submission ID supports idempotent replay. Replaying a processed submission returns the existing result rather than creating duplicate work.
- An exact match can link a new enquiry to the oldest matching lead.
- Ambiguous phone-country resolution or multiple email-only matches are returned as conflicts for review rather than silently attached.
- Re-engagement defaults to a 25-day interval, configurable per tenant. Outcomes distinguish new, active existing, re-engaged/re-opened, outside-window, duplicate conflict, and idempotent replay.

### 3.3 Lead lifecycle and transition rules

The schema lead statuses are:

| Status | Business interpretation |
|---|---|
| `NEW` | Newly captured and not yet meaningfully contacted/triaged. |
| `INCOMING` | Contact/initial handling has begun. |
| `PROSPECT` | Qualified enough to progress toward a visit. |
| `SITE_VISIT_SCHEDULED` | A visit is scheduled or being arranged. |
| `SITE_VISIT_HAPPENED` | Visit completion was recorded. |
| `BOOKED` | Lead has entered the booking outcome. |
| `LOST` | Closed as lost; a recovery path can re-open it. |

Tenant settings can provide display labels and enable/disable statuses; labels shown in a company need not be identical to these stored codes.

Transition checks are profile-aware. The principal configured flow is:

```text
NEW -> INCOMING -> PROSPECT -> SITE_VISIT_SCHEDULED -> SITE_VISIT_HAPPENED
  \         \            \               |                    |
   \         \            \              v                    +-> LOST
    +-------- +------------+----------> LOST
LOST -> INCOMING (Recovery / Manager / Admin path)
SITE_VISIT_SCHEDULED -> PROSPECT (eligible reschedule/reversal path)
SITE_VISIT_HAPPENED -> SITE_VISIT_SCHEDULED (eligible revisit path)
```

Important details:

- Presales can schedule a first visit from `NEW` or `INCOMING` through a special rule even though the usual transition table places scheduling after `PROSPECT`.
- Meaningful first activity and call logging can promote `NEW` to `INCOMING`; status rules avoid downgrading an already later-stage lead.
- `BOOKED` is a terminal-like sales outcome in the transition map; receipt and booking services make associated updates.
- `LOST` can return to `INCOMING` for Recovery, Manager, or Admin.
- The transition table is a backend rule; UI visibility and customized tenant labels do not replace server-side validation.

### 3.4 Assignment and round robin

There are more than one assignment mechanism; “round robin” does not mean one universal queue:

1. **Configured profile round robin:** members are selected from configured pools, balanced by tenant CRM-day assignment counts. A cursor and database locking resolve ties/concurrent assignments. If no configured member qualifies, active tenant Admins are a fallback.
2. **RRQueue workflow:** an active queue can match project, source/subsource, status, priority, country/category and other criteria. Queue scoring selects the matching queue. Eligible members must meet activity, availability, working-day/week-off and capacity conditions. Assignment advances queue state/counters and records queue history, lead-owner history, and audit details.
3. **Site Visit/SVC assignment:** site visits have an assignee/queue. Completed GRE/site visits can hand off to Sales. If no eligible Sales assignment exists, the handoff can remain pending with a reason and may be retried.
4. **Booked Bucket:** a tenant can configure a sequence of owners and fallback. When active, booking ownership can be redistributed; open follow-ups may move if configured. Cancellation can return the lead to the prior owner if that option is enabled. If no eligible configured owner exists, fallback behavior applies; an inactive bucket does not move ownership.

Queue settings, member availability, active status, schedules, week-offs, capacity and tenant local-time settings affect results. No guarantee of assignment exists if all candidates are ineligible.

### 3.5 Contact, calls, activities and follow-ups

- Activities can represent calls, meetings, WhatsApp, email, site visit, note, task, follow-up, system, schedule, or memo; they have status, priority, due/start/end/reminder time, location/meeting URL, owner and optional record links.
- Follow-ups link to a lead, enquiry, or booking and can have due date, owner/assignee, disposition, awaited-follow-up state, completion/missed state and cancellation reason.
- Overdue follow-ups are normalized to `MISSED` by a background API-process job that runs every minute. A follow-up may be system-cancelled when its associated workflow supersedes it.
- Call Details record direction, caller/callee, duration, dates, status, owner, notes, disposition, provider IDs, recording URL and optional lead link. Unlinked manual dialpad calls are supported.
- Telephony supports a REST click-to-call route and a Bizcall iframe postMessage dock, selected by settings; one click must follow the configured method rather than trigger both.
- Bizcall postMessage has typed `INIT_USER`, `DIAL`, `BIZCALL_HANGUP` commands and five accepted event types. Message checks require configured origin and iframe source. Tenant/user identity for persisted server events comes from authenticated CRM session, not browser-supplied tenant context. The optional DIAL tenant property is a setting only.
- Audit/monitor views mask phone values and redact notes/secrets in diagnostic storage. The current Setup monitor does not offer a live-call DIAL test until a safe Bizcall sandbox is established.

### 3.6 Site Visit and GRE

Site Visits can be scheduled, assigned, completed, cancelled, missed, or revisited. A visit can store scheduled/completed time, feedback, rating, completion/cancellation notes, visitor count, visit type, transport requirement, custom fields, GPS coordinates/accuracy, project coordinates at completion, distance, location verification, and Sales handoff status.

Completion logic validates current visit state/time, updates lead visit status, records completion/audit/custom-field data, and can trigger queue handoff. A scheduled visit from a prior CRM day can be marked missed by a scheduled job.

GRE supports both generated public links and public forms. A user opens a tokenized page, starts a time-limited session, enters/resumes draft information, and submits. The backend validates identity/duplicates and may require GPS/location checks against project coordinates/radius. Successful submissions can create/link a Lead and Enquiry and connect a Site Visit. Ambiguous duplicate matches are rejected for review; a form/link, project location, HTTPS, browser permission, and tenant timezone are deployment/configuration dependencies.

### 3.7 Project, inventory, quotation and booking

- Projects hold location, type, pricing range, possession date, brochure/map data, commission values and total inventory information.
- Units belong to projects and have number/code, type, block/floor, area, price, allowed discount, minimum booking amount, MSP/PLC/non-PLC fields, status, custom fields, owner and lead relationships. Unit states include `AVAILABLE`, `RESERVED`, `BOOKED`, `HOLD`, `SOLD`, `BLOCKED`.
- Project layouts support uploaded file metadata, pages, state and shape-to-unit mapping. Custom project-layout drafts can exist without mapped units.
- A Quotation links Lead, completed/scheduled Site Visit, Project, Unit and creator; contains customer contact, unit/project snapshots, area/pricing, base price, PLC, discount, total, payment plan/installments and terms. Its defined enum currently has only `CONFIRMED`.
- Booking creation requires a tenant-visible lead, a confirmed quotation attached to that lead, no existing booking for the quotation, an `AVAILABLE` unit in the tenant/project, and a booking amount not exceeding quotation total. Required applicant information is validated, including identity/contact/address and supported organization/industry fields; up to two additional applicants are supported.
- The creation transaction assigns a booking number, creates the booking and reserves the unit. Initial state is `RESERVED`. Audit records capture booking creation and unit state change.
- Booking stage values include `NEW_BOOKING`, `WELCOME_CALL`, `WELCOME_MAIL_RECEIPT_SENT`, `PARENT_DOCUMENT_SENT`, `QUERIES`, `CANCELLED`. The stage endpoint validates known values and rejects direct cancellation, but does **not** enforce a strict ordered progression between the other values.

### 3.8 Receipt, MIS, Finance and refunds

| Process | Initial state | Review/result |
|---|---|---|
| First receipt for a lead (`MIS_SUBMISSION`) | `PENDING_APPROVAL` / `MIS` | MIS approval advances to Finance; rejection completes the approval as rejected and can cancel a reserved booking/release its unit. |
| Later CRM payment (`CRM_PAYMENT`) | `PENDING_APPROVAL` / `FINANCE` | Finance approval or rejection completes the approval. |
| Customer receipt route | CRM payment | Requires CRM receipt permission, active booking in RESERVED/BOOKED, and the initial MIS receipt approved. |
| Welcome call | Booking RESERVED/BOOKED | Requires `CRM_WELCOME_CALL_COMPLETE`, no prior completion, and approved/issued receipts covering quotation total; success sets booking CONFIRMED/stage WELCOME_CALL, unit BOOKED and lead BOOKED. |
| Refund request | `PENDING_APPROVAL` | MIS can approve/reject after balance verification; approval does not itself cancel the booking. |
| Booking cancellation | Request `PENDING` | MIS/Admin review approves/rejects. Approval cancels booking, releases unit and may return lead ownership if configured. |

Receipt validation includes positive finite amount, dates, payer name, supported payment mode, optional transaction ID and optional nonnegative installment index. If provided, the transaction ID must be unique within the tenant. Remaining quotation/installment balance is checked. Receipt totals cannot exceed relevant balances. Finance approval also updates lead `totalLandAmount` subject to configured/quotation limits.

Refunds require an eligible `BOOKED` or `CONFIRMED` booking, CRM receipt permission, a positive amount and an idempotency request key. Available refund balance is based on approved/issued payments minus pending and approved refunds. MIS approval checks confirmed paid amount again to prevent overspend. Bank details in the separate booking-refund model are encrypted. The source distinguishes refund requests from booking cancellation.

MIS and Finance reviewer access has special profile/user gates as well as admin/superadmin paths. Some routes use exact reviewer profiles or a fixed reviewer ID; do not assume every company with a profile named “MIS” has identical access to every endpoint.

## 4. Modules and functionality

### 4.1 Home, navigation and global shell

The authenticated Next.js shell provides sidebar navigation, global search, notifications, user/session controls, impersonation notice, chatbot, and telephony dock. The sidebar is permission/profile/admin-dependent; Super Admin sees platform/company functions while tenant users see configured CRM modules. Profile-specific home pages and admin customization can show different home widgets.

Global search currently searches/filter-selects supported CRM results (not a universal search of every database model). Dashboard shell can run in embedded mode with reduced chrome.

### 4.2 Leads and Enquiries

Lead list and detail pages support listing/search, pagination, create/edit, status and owner information, project interest, lead history, related enquiries, activities/calls/follow-ups/site visits, quotations, bookings, receipts and notes where permitted. Actions are conditional on current status, profile and permissions.

Standard lead fields include identity and multiple contact slots, source/campaign/subsources, company, status/rating, project/interest, budget and land amount, property preferences, address, registration and custom fields. Complete schema names are in Appendix A.

Lead create/update validation covers required fields, phone/email normalization, tenant-local duplicate handling, enabled status/picklists, active project/users, custom field rules and assigned layout constraints. Lead import can set status-specific assignment-profile rules.

Enquiries retain source-specific history/attributes rather than replacing the lead. Tenant-level lead identity uniqueness/picklists and the enquiry-processing service make duplicate behavior company-local.

### 4.3 Follow-ups, Tasks and Calendar

Follow-ups and Tasks have list/detail/create/edit workflows; Calendar provides time navigation, activity filtering and create/update/complete/delete controls based on permissions. Tasks and follow-ups coexist in the code and have separate API/data routes; one migration indicates follow-ups replace certain task behavior, so they should not be described as the same record type.

Follow-up actions can complete, reopen, reschedule and track previous disposition. Missed state is maintained automatically by the API job. Activity reminders and due dates are stored; a general outbound email/SMS reminder delivery service was not established by the reviewed source.

Follow-up detail editing uses the profile's assigned Object Manager layout and field permissions. Editable custom values are saved separately from native fields. Custom lookup, relationship, and formula fields are currently read-only in this editor.

### 4.4 Site Visits

The Site Visit module handles calendar/list filters, schedule, assignee, completion, revisit, reschedule, cancellation and missed state. Completion captures feedback, rating, location and optional visit-specific fields; it can update lead stage and invoke Sales handoff assignment. Access is tenant- and record-aware.

The detail editor follows the assigned Site Visit layout and field permissions. Admins may edit permitted details on historical visits; status, schedule, and linked records remain protected by their workflow actions. Custom lookup, relationship, and formula fields are read-only in this editor.

The native Site Visit Status picklist shows Scheduled, Completed, Cancelled, Missed and Rescheduled. Rescheduled is a workflow-derived display status, not a separate stored status. Administrators can edit the field label, description, help text, visibility, choice labels and ordering in Object Manager; workflow values and record status remain protected.

Site Visit custom fields can be configured in Object Manager with a value source: visit notes, type, cancellation reason/date, linked Lead number, name, phone, company, source or email, or creator profile. Linked Lead values require Lead object, record, and field read access; the Lead name requires access to both name fields. Only notes can be edited through a mapping, subject to both fields' permissions; other mapped values are read-only. Existing independent field values are preserved and remain read-only while the mapping is active.

### 4.5 Projects, Units and layouts

Project management maintains active projects, address/map/coordinate data, brochures, pricing ranges, possession and commission configuration. Inventory tools manage units and status, custom fields, ownership/lead association and project layout mapping.

Layout management uploads supported image/PDF files, provides previews/drawing/shape mapping and stores units/shapes. Some draft layouts can be saved before unit mapping. Unit availability is checked by booking server logic; UI state alone does not reserve inventory.

### 4.6 Quotations and Booking

Quotations capture property and payment-plan pricing and link a Site Visit. Confirmed quotation is the required input to booking. Booking detail exposes applicant information, notes, stages, history, receipts and documents/PDF actions where implemented.

Booking-specific fields can be metadata-driven. Updates validate known writable fields; sensitive/private fields are redacted from booking audit values. The workflow-specific booking rules and cancellation path are described in Section 3.

### 4.7 MIS and Finance Approvals

MIS Approval displays receipt packets and refund requests; reviewers filter/search, inspect booking, applicant, receipt and history data, then approve/reject eligible packets. Finance Approval handles receipts at Finance stage and exposes reviewer notes/status/history. Access checks are on backend endpoints; UI labels alone do not authorize actions.

The first receipt and later payments take different approval routes. Initial MIS approval can assign the lead to CRM through a project/CRM round robin, move Booked Bucket ownership, and change booking from RESERVED to BOOKED. Finance approval is a separate subsequent step.

### 4.8 Calls and Telephony

Telephony settings include active state, encrypted credentials, click-to-call endpoint/header configuration, dialpad URL and mode, call method, theme/dock state, duplicate/rate guards, phone masking, optional DIAL tenant context, DNC list and agent permissions. The REST API click-to-call and Bizcall iframe message path are distinct configured methods.

Call history is tenant-scoped and linked calls are subject to lead access. Unlinked manual call records can be listed separately, with numbers masked in that list. Sensitive values are not returned as raw saved API keys; audit/request logs use masked numbers.

**Dependencies:** HTTPS/browser microphone policy, provider CORS/frame-ancestors allowlisting, valid key, tenant permission, API base URL, queue and agent configuration, and provider field compatibility. A local `localhost` iframe can be blocked by Bizcall even if the CRM works.

### 4.9 Channel Partner (CP) Portal

The portal is a separate Next.js application and uses dedicated CP Portal accounts/JWT cookie rather than CRM user accounts. Tenant administrators provision accounts. Portal features include login/logout/reset, dashboard metrics, project/date filters, lead search/stage filters, new lead submission, projects/brochures, lead details/notes and CSV export.

Submission validates an active CRM assignment target, normalizes phone, uses idempotency, and calls shared enquiry processing. The dashboard aggregates CRM lead counts/status-based measures.

**Unavailable/untracked:** Commission Paid, Commission Pending and Invoices Raised are explicitly marked untracked and return no report data. Brochure links require a project URL. Portal access depends on valid tenant state and database schema.

### 4.10 Reports and Dashboards

Tenant reports support report-type/object metadata, columns, grouping, filters and filter logic, cross-filters, saved reports, folders, sharing/favorites, cloning, execution and CSV export. Engine validation limits filter trees (depth 5, up to 30 conditions) and validates report fields/relationships. Visibility levels include PRIVATE, PUBLIC, SHARED; shares have access levels.

Tenant dashboards support widgets and report-backed configurations, layout/filters/refresh settings, visibility, favorites, shares, subscriptions and profile home customization. Dashboard CRUD and saved configurations are tenant-scoped.

**UI limitation:** report page exposes CSV; Excel/PDF menu items are suppressed. Do not promise those exports as available from this screen.

### 4.11 Super Admin Platform Reporting

Super Admin platform reporting has separate dashboard/report definitions, object explorer, tenant analytics, metric detail pages, report execution and export APIs. The object/field registry is derived from generated Prisma metadata but is restricted to allowed models/fields and safe tenant relationships. Scope can be all tenants, selected tenant(s), or global platform objects where the object itself is global.

Platform saved definitions are independent from tenant reports/dashboards. Execution/export auditing records actor, target, scope/tenant IDs, filters, result count, duration and outcome. Sensitive/authentication data and unsafe JSON/binary/unowned models are not eligible. It is not permission for Company Admins to query all tenant data.

### 4.12 Import, Update and Export

Setup Data Operations supports CSV import, update and export in dedicated screens. UI supports object selection, column mapping, preview, running operations, result status, row-level errors, result filters and result CSV download. UI limits imports to 25 MB/100,000 rows. API processes standard records in batches, with per-row reporting/retry behavior; lead imports also track job status and counts. Specialized lead, unit and user handling exists.

**UI limitation:** generic dynamic-object list Import and Export buttons are rendered without handlers; use the supported Setup Data Operations flow instead. Duplicate Management and Recycle Bin setup cards currently have no destination links.

### 4.13 Object Manager, fields, layouts and list views

Tenant admins can configure object definitions and fields, picklist values, page layouts, profile/layout assignments, navigation and report visibility. Runtime custom records store JSON data attached to object metadata. Fields carry required/unique/search/sort/filter/visible/editable flags, type, defaults, validation ranges, lookup references, precision/scale and validationRules.

For a new picklist option, the value is generated from the full label until the administrator edits the value manually. Changing an existing option's label does not change its stored value.

Record forms/lists use object/field metadata. Layout assignment can depend on object, profile and record type. Saved list views store module filters and shareable/personal preferences, pins and recents.

The metadata model proves configurability exists; it does not mean all possible data types/relationships are exposed in every screen or report.

### 4.14 Users, Profiles, Roles, Permission Sets and Security Setup

Setup/admin screens manage company users, profiles, roles, permission sets, user assignment, direct permissions and active sessions. Access is composed from profile grants, profile and permission-set object/field rules, profile/permission-set assignments, user permission-set assignments, permission-set groups, direct grants and role-linked legacy grants. Effective permissions are cached and merged; inactive users receive none, Super Admin receives all active permissions, and `FULL_SYSTEM_ACCESS` expands to all active codes. Telephony-agent overrides can remove call permission.

Object privileges include create/read/update/delete and viewAll/modifyAll where configured. Field privileges include canRead/canEdit. Record visibility can also depend on owner/team/hierarchy, sharing settings/rules, explicit record shares and team members. The final API authorization is authoritative; hidden navigation alone is not a security boundary.

### 4.15 Company and Super Admin Administration

Super Admin can manage tenant/company lifecycle and related API key/telephony access. Tenant records include contact, address, currency, timezone, subscription/package and user-limit information. Tenant Admin manages users and company settings inside its tenant, subject to authorization.

Company API keys support scopes, custom header rules, hash/encryption metadata, rate limit/IP allowlist, expiry/grace/revocation and request logs. Keys should be treated as secrets; only one-time reveal or masked metadata is appropriate.

### 4.16 Notifications, Audit, Sessions and Impersonation

In-app notifications are user/tenant scoped with unread count, list, mark-read, delete and clear-read operations. Code creates notifications in selected flows (including assignment/impersonation); this does not establish a general notification for every event.

Audit records tenant, actor, action, object/record, old/new JSON, IP/user agent and impersonator. Specialized pages expose audit and booking/lead histories. Sensitive booking fields are redacted in audit output; telephony logs mask phone numbers and avoid raw notes/secrets.

Auth includes login, logout, refresh/session acceptance, heartbeat/presence and active-session administration. Super Admin impersonation has explicit session, expiry, view-only/inactive controls, return path and notification settings. Impersonation should be audited and clearly indicated; tenant access still follows server rules.

### 4.17 AI Assistant

The CRM API proxies conversation/chat requests to a separate FastAPI service, stores conversations/messages and provides conversation list/detail/delete. The Python service classifies questions into supported CRM entity intents and uses authenticated CRM API reads to formulate responses.

**Important limit:** current intent handling is rule-based. Although an OpenAI key is present in config, the inspected code does not invoke an OpenAI SDK/API. When the AI service is unavailable, the Express proxy returns a stored fallback assistant message. Do not market this source snapshot as a generative AI model.

### 4.18 Integrations and developer access

- Telephony inbound integrations use hashed provider keys, allowlists/rate limits, duplicate-receipt protection and call receipt linkage.
- External Company API access has scopes, key lifecycle and request audit.
- AI is a separate service dependency; geocoding calls an external provider.
- Salesforce-style lead event tagging maps fields; a Salesforce connector/synchronizer was not established in the inspected repository.
- GRE is a public form/link workflow, not evidence of third-party synchronization.
- No checked-in Docker/Compose/Kubernetes/deployment manifest was found in the repository inventory. Production infrastructure/environment is operator-provided.

## 5. Roles and responsibilities

Profiles are seeded role templates, but profile assignments are tenant-specific. Admin/Super Admin behavior is not equivalent to the Sales profile. Exact permission assignments/codes appear in Appendix B.

| Profile/persona | Typical responsibilities reflected in source | Important access notes |
|---|---|---|
| Super Admin | Cross-tenant company administration, platform reports, support/impersonation | Special global active-permission resolution; platform routes separately require Super Admin. |
| Admin | Tenant user/configuration, broad operations and setup | Seed profile has `FULL_SYSTEM_ACCESS`; effective system access depends on assignment and active user. |
| Sales Manager / Manager | Team lead visibility, assignment, visits, reports and dashboards | Separate profile names; do not assume they have identical seed permissions. |
| Sales Executive | Work owned leads, units/projects, visits, tasks, reports/dashboard | Seed grants listed in Appendix B. |
| Sales | Lead handling, project/unit read, site visit/activity/follow-up, audit/notifications | Sales/SVC assignment and lead status access are distinct. |
| Presales | Create/qualify leads, enquiries, visits, activities and follow-ups | Special initial visit scheduling rule exists. |
| SVC | Site-visit coordination, assignment/completion and associated work | Eligible queue membership/availability affects assignment. |
| CRM | Booking/receipt/welcome-call handling, read access to assigned operational records | Specific `CRM_RECEIPT_CREATE` and `CRM_WELCOME_CALL_COMPLETE` permission gates. |
| Recovery | Work lost leads and move eligible leads back into an active lifecycle | Recovery transition is server-checked. |
| MIS reviewer | Review initial receipts, booking cancellations and refund requests where permitted | Some endpoints use exact profile match or designated reviewer ID; gates differ by route. |
| Finance reviewer | Review receipts in Finance approval stage | Finance profile/user checks are endpoint-specific. |
| Channel Partner | Submit/view own partner-associated leads and related portal records | Separate portal identity/JWT; not a CRM user. |

Permission assignment differs from record scope. A user can have an object permission and still fail tenant/record access. Setup/profile seed entries are defaults/definitions, not proof of actual production tenant grants.

## 6. Permissions, validation and security

### 6.1 Permission architecture

Active permission codes are stored in the Permission catalog and resolved server-side. Sources of grants include:

1. Profile permission grants and profile object/field permissions.
2. Profile-assigned permission sets.
3. Direct user permission-set assignments.
4. Permission-set groups and group items.
5. Direct user permission assignments.
6. Legacy role-linked permission-set flags.
7. Super Admin global active permissions or `FULL_SYSTEM_ACCESS` expansion.

The resulting set is deduplicated/cached. Route middleware can require named permissions; some routes add profile/admin/superadmin checks and record-level `canAccess` constraints. This layered model explains why menu visibility and a profile name alone do not prove API access.

### 6.2 Validation controls

- Zod request schemas validate API inputs and reject unsupported enum/field values.
- Shared schemas cover common Lead, Site Visit, Quotation, Booking, Payment/receipt, Project, Unit, Task, Follow-up and Activity structures.
- Custom field validation checks object metadata, read-only/unknown keys, value types and picklist options.
- Tenant-scoped uniqueness is used for selected identifiers, including normalized lead identity, transaction IDs and booking/receipt/refund references.
- API endpoints check record ownership/access and tenant relation before mutating.
- Server query limits/pagination apply to reporting/import/export operations.
- Telephony messages have strict event/field validation, E.164 checks, length caps and event rate limiting.

### 6.3 Data protection and audit

Passwords and API/telephony/session tokens are hashed and/or encrypted as appropriate; session token hashes are persisted rather than the presented token. Sensitive applicant/refund fields are masked/redacted in relevant audit/output paths. Phone masking is configurable in some tenant call views; diagnostic/platform reporting masks sensitive data by policy.

Audit is not necessarily a full event stream of every view or every field. The system writes audit rows in specified operations; platform report execution has a dedicated audit model. Use source behavior per operation rather than promising universal audit coverage.

## 7. Data model and field inventory

Appendix A is the source-aligned field catalog. It lists schema fields, including relations, grouped by function. It is a schema inventory, **not** a promise that every field is shown, editable, reportable, or permissioned for every profile. Some flexible JSON fields (custom fields, details, payloads, layout/configuration) have runtime shape validation and are not represented as a fixed scalar field list.

## 8. Reporting, dashboards and measures

Tenant reports can use supported object metadata/fields and validated report-engine filters, grouping, sorting and cross-filters. Reports can be private/public/shared; dashboard/report access is additionally permission-checked. CSV is the verified visible report export.

Platform reports have independent saved definitions and execution audit. Platform object/field eligibility is intentionally constrained to safe ownership and field rules. Cross-tenant platform access is Super Admin only. A selected tenant is a filter, not an authorization credential.

Dashboard/homepage cards are configurable or report-backed; metric definitions are only meaningful with their implemented source filters and aggregations. Financial dashboards must keep booking amount, approved/collected receipt amounts and any recognized revenue separate. The repository does not establish a universally recognized-revenue accounting calculation.

## 9. Import, export, and operational data handling

CSV import/update/export are distinct Setup Data Operations. Import uses mapping/preview and gives row-level outcomes. Supported bounds are 25 MB and 100,000 input rows. Lead import jobs store total, created, linked and failed counts and can complete, partially complete or fail. Specialized user/unit imports may have different fields/rules. Export is server-generated and may have module/permission-specific field restrictions.

The dynamic-object Import/Export buttons are not wired in the inspected list page. Reports currently expose CSV only. Portal lead export is a separate CSV operation. These should not be conflated into one universal export capability.

## 10. Exceptions and business rules

| Scenario | Implemented result |
|---|---|
| Duplicate enquiry is exact and resolvable | Attach to a matching lead and record source-specific enquiry; do not duplicate lead. |
| Duplicate match is ambiguous | Return conflict/review instead of silently choosing. |
| Submission replay | Idempotent result; avoid duplicate lead/enquiry work. |
| No eligible RR member/queue | Assignment can fail, use configured fallback, or create a pending handoff depending on workflow. |
| Site visit is cancelled/not eligible | Completion rejected; schedule/revisit requires allowed state/profile. |
| Past visit remains scheduled | Background job may mark MISSED and audit it. |
| Unit is not AVAILABLE | Booking rejected; reservation is server-side transaction. |
| Booking stage is CANCELLED | Direct stage update is rejected; cancellation requires review request. |
| MIS rejects initial receipt | Receipt rejected/completed; reserved booking can be cancelled and unit restored. |
| Finance rejects later payment | Receipt rejected/completed; booking state is not automatically equivalent to a cancellation. |
| Receipt exceeds balance | Reject to preserve quotation/installment balance. |
| Welcome call already completed or payment coverage insufficient | Reject welcome-call completion. |
| Refund exceeds remaining balance | Reject at request/review; approved refund does not itself cancel booking. |
| External telephony blocks iframe | Dialpad embed unavailable; configure provider frame policy or use supported new-tab mode. |
| AI service unavailable | API can return the fallback assistant message. |
| CP commission/invoice data absent | Portal reports explicitly state data is not tracked. |
| Missing deployment schema/config | Endpoint may return 4xx/5xx; features require matching migrations/secrets/provider configuration. |

## 11. Known limits, partial features and non-promises

1. Database models `Workflow` and `Automation` contain trigger/condition/action JSON, but the inspected source does not establish a complete, general-purpose workflow execution engine. Document concrete services/jobs only.
2. Duplicate Management and Recycle Bin Setup cards have no destination links in the inspected UI.
3. Dynamic custom-object list Import/Export buttons have no event handlers; the separate data operations pages are the functioning UI.
4. Tenant report UI exposes CSV; Excel/PDF menu options are suppressed.
5. CP commissions and invoices are explicitly untracked.
6. AI uses rule-based intent handling; no OpenAI API client invocation was found.
7. Salesforce-style field tagging is present, but a full Salesforce connector/sync was not established.
8. Booking stage API accepts non-cancel stages without enforcing a mandatory ordered progression.
9. MIS/Finance reviewer checks vary by endpoint; an MIS or Finance label alone is not universal proof of reviewer access.
10. Schema fields and seed permission entries do not prove tenant rollout, data population, migration state, or an assigned user's effective access.
11. Third-party telephony, API access, geolocation, maps, HTTPS, audio permissions, provider keys, callback URLs and production origins require external configuration.
12. Production migration history requires environment-specific reconciliation. The repository README warns against treating migration deploy/resolve or `db push` as a recovery shortcut on a mismatched existing database.
13. No roadmap/planned feature list is represented here because a source repository is not proof of approved roadmap scope.

## 12. Practical operating scenario

**Example:** A prospective customer submits a project enquiry through a partner.

1. CP user signs into the separate portal and submits a lead with a project and phone. The portal validates input, sends idempotency context, and calls the CRM API.
2. Enquiry processing normalizes the phone and searches within the partner's tenant. If a single matching lead exists, the enquiry is linked; if no lead exists, a new lead is created; ambiguous matches are escalated as conflicts.
3. The assignment service selects a matching queue/pool and eligible user. Owner and queue histories/audit record the transition.
4. Presales contacts the customer, records call/activity/follow-up and qualifies the lead. A first meaningful contact can move NEW to INCOMING; the next allowed profile action advances to PROSPECT.
5. Presales/SVC schedules a site visit. The visit gets an assignee and due time. Completion records customer feedback/location and can hand off to Sales.
6. Sales selects an available unit, prepares a quotation with pricing/discount/payment plan, and confirms it.
7. A permitted user creates a booking. Server checks the confirmed quotation, tenant, unit availability, applicant fields and price limits in a transaction; it assigns a booking number and reserves the unit.
8. First receipt is a MIS submission. MIS approval can route the lead to CRM and set the booking to BOOKED. Later CRM payments enter Finance review.
9. After approved/issued payment coverage satisfies the quotation total, an authorized CRM user records the welcome call. Booking becomes CONFIRMED, unit BOOKED, lead BOOKED and the call activity/audit are created.
10. A subsequent cancellation is not a direct stage edit: it is requested with notes and reviewed by MIS/Admin. Approved cancellation releases the unit and may return the lead to a prior owner if configured.

## Appendix A. Prisma model field catalog

The following inventory is extracted from the Prisma schema; relation fields are included. It is deliberately explicit so implementation teams can compare product language to storage. Relation fields do not necessarily represent standalone UI controls.

### A1. Tenant, identity, security and sharing

- **Tenant:** id, name, slug, companyCode, domain, logo, email, phone, website, address, city, state, country, postalCode, timezone, currency, description, settings, isActive, companyStartDate, companyExpiryDate, maxTotalUsers, maxAdminUsers, packageName, packageStatus, packageStartDate, packageExpiryDate, packageNotes, createdBy, updatedBy, createdAt, updatedAt, users, roles, profiles, permissionSets, newPermissionSets, queues, auditLogs, reports, reportFolders, reportShares, reportFavorites, reportFolderShares, reportFolderFavorites, dashboardFolders, dashboardFolderFavorites, dashboards, dashboardShares, dashboardFavorites, dashboardSubscriptions, workflows, automations, notifications, leads, leadStatusSettings, companies, enquiries, siteVisits, quotations, bookings, bookingRefundRequests, receipts, refundRequests, projects, projectLayouts, units, followUps, activities, callDetails, aiConversations, objectDefinitions, customRecords, permissionSetGroups, objectSharingSettings, sharingRules, recordShares, recordTeamMembers, leadOwnerHistories, sequences, rrQueues, rrQueueMembers, rrQueueHistory, cpPortalAccounts, greAuditEvents, greLinks, greSessions, greForms, greRegistrationSessions, roundRobinConfigs, roundRobinMembers, leadImportJobs, leadImportStatusProfiles, bookedBucketSetting
- **User:** id, tenantId, tenant, email, passwordHash, firstName, lastName, phone, avatar, isActive, isSuperAdmin, profileId, profile, lastLoginAt, lastSeenAt, lastLogoutAt, isLoggedIn, passwordResetToken, passwordResetExpires, createdAt, updatedAt, roles, ownedDashboards, dashboardShares, dashboardFavorites, dashboardFolderFavorites, dashboardSubscriptions, roleId, role, assignedLeads, ownedEnquiries, createdLeads, bookedLeads, leadImportJobs, bookedBucketFallbacks, bookedBucketMemberships, assignedSiteVisits, createdSiteVisits, completedSiteVisits, cancelledSiteVisits, createdQuotations, createdBookings, ownedBookings, completedWelcomeCalls, createdReceipts, reviewedReceipts, misReviewedReceipts, financeReviewedReceipts, createdRefundRequests, reviewedRefundRequests, followUps, assignedFollowUps, activities, createdCallDetails, modifiedCallDetails, ownedCallDetails, assignedActivities, aiConversations, notifications, auditLogs, ownedCustomRecords, permissionSetAssignments, directPermissions, permissionSetGroups, recordShares, teamMemberships, prevLeadOwnerHistory, newLeadOwnerHistory, leadHistoryChanges, ownedRRQueues, createdRRQueues, updatedRRQueues, rrQueueMembers, createdRRQueueMembers, ownedRRQueueMembers, updatedRRQueueMembers, rrQueueHistoryEntries, cpPortalNotes, greLinks, createdGreForms, roundRobinMembers, ownedUnits, createdUnits, modifiedUnits
- **Role:** id, tenantId, tenant, name, description, isSystem, createdAt, updatedAt, users, dashboardShares, primaryUsers, parentRoleId, parentRole, childRoles, permissionSets, objectPerms, fieldPerms, sharingRulesFrom, sharingRulesTo
- **UserRole:** id, userId, user, roleId, role, createdAt
- **Profile:** id, tenantId, tenant, name, description, isDefault, isAdmin, isGlobal, leadStatusAccess, createdAt, updatedAt, users, permissionSets, assignedPermissionSets, profilePermissions, objectPermissions, fieldPermissions, dashboardShares
- **PermissionSet:** id, tenantId, tenant, profileId, profile, name, description, objectName, permissions, createdAt, updatedAt, roles
- **PermissionSetRole:** id, permissionSetId, permissionSet, roleId, role, createdAt
- **Permission:** id, name, label, module, action, description, isActive, createdAt, updatedAt, profilePermissions, permSetItems, directUserPermissions
- **NewPermissionSet:** id, tenantId, tenant, name, description, isActive, expiresAt, createdAt, updatedAt, items, userAssignments, profileAssignments, objectPermissions, fieldPermissions, groupItems
- **ProfilePermissionSetAssignment:** id, profileId, profile, permissionSetId, permissionSet, createdAt
- **NewPermissionSetItem:** id, permissionSetId, permissionSet, permissionId, permission, createdAt
- **UserProfilePermission:** id, profileId, profile, permissionId, permission, createdAt
- **UserPermissionAssignment:** id, userId, user, permissionSetId, permissionSet, createdAt
- **UserDirectPermission:** id, userId, user, permissionId, permission, createdAt
- **ProfileObjectPermission:** id, tenantId, profileId, profile, objectId, object, canCreate, canRead, canUpdate, canDelete, viewAll, modifyAll, createdAt, updatedAt
- **ProfileFieldPermission:** id, tenantId, profileId, profile, fieldId, field, canRead, canEdit, createdAt, updatedAt
- **PermissionSetObjectPermission:** id, permissionSetId, permissionSet, objectId, object, canCreate, canRead, canUpdate, canDelete, viewAll, modifyAll, canViewAll, canEditAll, createdAt, updatedAt
- **PermissionSetFieldPermission:** id, permissionSetId, permissionSet, fieldId, field, canRead, canEdit, createdAt, updatedAt
- **PermissionSetGroup:** id, tenantId, tenant, name, description, isActive, assignments, users, createdAt, updatedAt
- **PermissionSetGroupItem:** id, groupId, group, permissionSetId, permissionSet, createdAt
- **UserPermissionSetGroup:** id, userId, user, groupId, group, createdAt
- **Queue:** id, tenantId, tenant, name, description, type, isActive, createdAt, updatedAt, leads, siteVisits
- **ObjectSharingSetting:** id, tenantId, tenant, objectId, object, sharingModel, createdAt, updatedAt
- **SharingRule:** id, tenantId, tenant, name, objectName, fromRoleId, fromRole, toRoleId, toRole, accessLevel, isActive, createdAt, updatedAt
- **RecordShare:** id, tenantId, tenant, userId, user, objectName, recordId, accessLevel, reason, createdAt, updatedAt
- **RecordTeamMember:** id, tenantId, tenant, userId, user, objectName, recordId, role, accessLevel, createdAt
- **LeadStatusSetting:** id, tenantId, tenant, statusId, label, enabled, createdAt, updatedAt

### A2. Leads, enquiries, partner, GRE and assignment

- **Lead:** id, tenantId, tenant, ownerId, owner, bookedById, bookedBy, creatorId, creator, leadNumber, firstSubSource, firstCampaign, lastSource, lastSubSource, lastCampaign, lastEnquiryAt, enquiryCount, leadType, lastReEngagedAt, lostAt, rrQueueId, rrQueue, queueId, queue, projectId, project, cpPortalAccountId, cpPortalAccount, importJobId, importJob, salutation, firstName, lastName, title, email, normalizedEmail, phone, normalizedPhone, countryCode, mobile, tertiaryPhone, alternateEmail, website, company, companyId, companyAccount, industry, annualRevenue, numberOfEmployees, source, status, rating, leadInterest, description, score, budget, totalLandAmount, requirements, notes, customFields, leadSubSource, campaign, preferredLocation, occupation, dateOfBirth, gender, companyType, companyEmail, companyPhone, designation, department, gstNumber, companyComments, secondaryEmail, tertiaryEmail, secondaryPhone, secondaryCountryCode, tertiaryCountryCode, secondarySource, tertiarySource, sqftRange, bhkSize, propertyType, validity, isRegistered, street, city, stateProvince, country, postalCode, duplicateOfId, duplicateOf, duplicates, createdAt, updatedAt, siteVisits, quotations, bookings, receipts, refundRequests, enquiries, followUps, activities, callDetails, callDetailsAsCase, cpPortalNotes, greSessions, greRegistrationSessions, auditLogs, ownerHistory, rrAssignmentHistory, customerUnits, bookingDateUnits, opportunityUnits
- **LeadImportJob:** id, tenantId, tenant, createdById, createdBy, status, totalRows, createdCount, linkedCount, failedCount, startedAt, completedAt, createdAt, updatedAt, leads
- **LeadImportStatusProfile:** id, tenantId, tenant, status, profileNames, updatedById, createdAt, updatedAt
- **BookedBucketSetting:** id, tenantId, tenant, isActive, fallbackUserId, moveOpenFollowUps, returnToPreviousOwnerOnCancel, fallbackUser, members, createdAt, updatedAt
- **BookedBucketMember:** id, tenantId, setting, userId, user, sortOrder, isActive, pointer, createdAt, updatedAt
- **Company:** id, tenantId, tenant, name, normalizedName, companyType, industry, email, phone, website, address, city, state, country, postalCode, designation, department, numberOfEmployees, gstNumber, normalizedGst, comments, createdAt, updatedAt, leads, greRegistrationSessions
- **Enquiry:** id, enquiryNumber, tenantId, tenant, leadId, lead, leadType, enquiryType, source, subSource, campaignId, campaign, subCampaignId, subCampaign, projectId, project, phone, secondaryPhone, tertiaryPhone, countryCode, secondaryCountryCode, tertiaryCountryCode, email, secondaryEmail, tertiaryEmail, originalSubmissionId, medium, description, channelPartner, ownerId, owner, details, attributes, enquiryDate, createdById, updatedById, createdAt, updatedAt, followUps
- **CPPortalAccount:** id, tenantId, name, username, email, passwordHash, category, isActive, createdAt, updatedAt, tenant, leads, notes
- **CPPortalNote:** id, tenantId, leadId, userId, cpPortalAccountId, category, text, createdAt, lead, user, cpPortalAccount
- **GREAuditEvent:** id, tenantId, sessionId, action, details, createdAt, GRESession, Tenant
- **GRELink:** id, tenantId, tokenHash, createdById, expiresAt, isActive, createdAt, User, Tenant, GRESession
- **GRESession:** id, tenantId, linkId, sessionTokenHash, phone, countryCode, normalizedPhone, hadExistingLead, leadId, siteVisitId, referenceNumber, currentStep, status, payload, expiresAt, createdAt, updatedAt, completedAt, GREAuditEvent, Lead, GRELink, SiteVisit, Tenant
- **GreForm:** id, tenantId, tenant, name, publicToken, isActive, expiresAt, defaultProjectId, createdById, createdBy, createdAt, updatedAt, sessions
- **GreSession:** id, tenantId, tenant, formId, form, sessionTokenHash, phoneCountryCode, phone, normalizedPhone, leadId, lead, siteVisitId, siteVisit, companyId, company, currentStep, status, draft, referenceNumber, leadWasExisting, expiresAt, completedAt, createdAt, updatedAt
- **RoundRobinConfig:** id, tenantId, poolType, name, description, profileName, isActive, createdAt, updatedAt, Tenant
- **RoundRobinMember:** id, tenantId, userId, poolType, isActive, createdAt, updatedAt, Tenant, user

### A3. Sales, visits, bookings and inventory

- **Quotation:** id, tenantId, tenant, leadId, lead, siteVisitId, siteVisit, projectId, project, unitId, unit, createdById, createdBy, quotationNumber, status, customerName, customerPhone, customerEmail, customerAddress, projectName, unitNumber, unitType, area, pricePerSqFt, basePrice, plcAmount, discountAmount, totalPrice, paymentPlanName, paymentPlan, booking, terms, confirmedAt, createdAt, updatedAt
- **Booking:** id, tenantId, tenant, leadId, lead, quotationId, quotation, projectId, project, unitId, unit, createdById, createdBy, ownerId, owner, bookingNumber, status, bookingStage, cancellationStatus, cancellationReason, cancellationRequestedById, cancellationRequestedAt, cancellationReviewedById, cancellationReviewedAt, cancellationReviewNote, welcomeCallCompletedAt, welcomeCallCompletedById, welcomeCallCompletedBy, welcomeCallNotes, details, plotDetails, bookingAmount, notes, firstApplicant, secondApplicant, profession, referredBy, receipts, refundRequests, refundApprovalRequests, followUps, activities, createdAt, updatedAt
- **Receipt:** id, tenantId, tenant, leadId, lead, bookingId, booking, createdById, createdBy, reviewedById, reviewedBy, kind, receiptNumber, approvalStatus, approvalStage, misApprovalStatus, misReviewedById, misReviewedBy, misReviewedAt, misApprovalNote, financeApprovalStatus, financeReviewedById, financeReviewedBy, financeReviewedAt, financeApprovalNote, approvalSubmittedAt, approvalReviewedAt, approvalNote, receiptDate, receivedFrom, amount, installmentIndex, paymentMode, transactionId, receivedDate, createdAt, updatedAt
- **RefundRequest:** id, tenantId, tenant, leadId, lead, bookingId, booking, createdById, createdBy, reviewedById, reviewedBy, requestKey, customerName, customerPhone, customerEmail, amount, reason, refundReference, status, submittedAt, reviewedAt, reviewNote, createdAt, updatedAt
- **BookingRefundRequest:** id, tenantId, tenant, bookingId, booking, requestNumber, amount, reason, accountHolderName, encryptedAccountNumber, accountNumberIv, accountNumberTag, encryptionKeyVersion, ifscCode, bankName, status, approvalNote, createdById, reviewedById, reviewedAt, createdAt, updatedAt
- **SiteVisit:** id, tenantId, tenant, leadId, lead, projectId, project, assigneeId, assignee, creatorId, creator, queueId, queue, siteVisitNumber, previousSiteVisitId, previousSiteVisit, revisits, scheduledAt, completedAt, completedById, completedBy, salespersonLatitude, salespersonLongitude, gpsAccuracyMeters, gpsTimestamp, projectLatitudeAtCompletion, projectLongitudeAtCompletion, distanceFromProjectMeters, locationVerified, locationVerifiedAt, status, missedAt, feedback, customerFeedback, completionNotes, cancellationReason, cancelledAt, cancelledById, cancelledBy, rating, notes, customFields, visitorCount, visitType, transportRequired, salesHandoffAt, salesHandoffQueueId, salesHandoffPendingReason, createdAt, updatedAt, activities, quotations, greSessions, greRegistrationSessions
- **Project:** id, tenantId, tenant, name, description, address, city, state, zipCode, latitude, longitude, mapUrl, allowedRadiusMeters, totalUnits, projectType, priceRange, possessionDate, cpCommission, commissionAmount, brochureUrl, isActive, createdAt, updatedAt, units, layouts, quotations, bookings, leads, siteVisits, enquiries, rrQueues
- **Unit:** id, tenantId, tenant, projectId, project, unitCode, number, type, block, floor, area, buildupArea, price, allowedDiscount, minimumBookingAmount, msp, plc, nonPlc, registrationDate, status, ownerId, owner, createdById, createdBy, updatedById, updatedBy, customerLeadId, customerLead, bookingLeadId, bookingLead, opportunityLeadId, opportunityLead, customFields, createdAt, updatedAt, layoutShapes, quotations, bookings
- **ProjectLayout:** id, tenantId, tenant, projectId, project, name, originalFilename, storageKey, mimeType, fileSize, selectedPage, status, createdById, updatedById, createdAt, updatedAt, shapes
- **ProjectLayoutShape:** id, layoutId, layout, unitId, unit, kind, geometry, createdAt, updatedAt
- **FollowUp:** id, followUpNumber, tenantId, tenant, leadId, lead, enquiryId, enquiry, bookingId, booking, ownerId, owner, assignedToId, assignedTo, title, subject, description, comments, previousDisposition, cancelledReason, dueDate, completedAt, isCompleted, isMissed, missedAt, status, awaitedFollowUp, isSystemCancelled, testCheckbox, sourceTaskId, createdAt, updatedAt
- **Activity:** id, tenantId, tenant, bookingId, booking, leadId, lead, siteVisitId, siteVisit, userId, user, assignedToId, assignedTo, type, subject, description, dueDate, completedAt, startAt, endAt, status, priority, location, meetingUrl, reminderAt, notes, createdAt, updatedAt
- **CallDetail:** id, name, tenantId, tenant, callFrom, callId, callTo, callType, caseId, case, createdById, createdBy, duration, endAt, executiveContactNo, landingNumber, lastModifiedById, lastModifiedBy, leadId, lead, ownerId, owner, parentId, parentUrl, recordingFile, startAt, answeredAt, status, notes, disposition, source, providerCallId, providerResponse, createdAt, updatedAt

### A4. Workflow, notifications, reports, dashboards, audit and AI

- **Notification:** id, tenantId, tenant, userId, user, title, message, type, referenceId, referenceType, isRead, createdAt
- **Workflow:** id, tenantId, tenant, name, description, triggerType, triggerObject, conditions, actions, isActive, createdAt, updatedAt
- **Automation:** id, tenantId, tenant, name, description, triggerEvent, conditions, actions, isActive, createdAt, updatedAt
- **ReportFolder:** id, tenantId, tenant, name, description, visibility, isShared, deletedAt, modifiedBy, createdBy, createdAt, updatedAt, reports, favorites, shares
- **Report:** id, tenantId, tenant, folderId, folder, name, description, type, objectName, columns, config, filters, groupBy, sortBy, isShared, deletedAt, modifiedBy, createdBy, createdAt, updatedAt, favorites, shares
- **ReportShare:** id, tenantId, tenant, reportId, report, userId, roleId, accessLevel, createdBy, createdAt
- **ReportFavorite:** id, tenantId, tenant, reportId, report, userId, createdAt
- **ReportFolderShare:** id, tenantId, tenant, folderId, folder, userId, roleId, accessLevel, createdBy, createdAt
- **ReportFolderFavorite:** id, tenantId, tenant, folderId, folder, userId, createdAt
- **Dashboard:** id, tenantId, tenant, folderId, folder, ownerId, owner, name, description, filters, layout, layoutConfig, visibility, refreshInterval, autoRefreshWhileEditing, isDefault, isActive, createdBy, lastRefreshedAt, createdAt, updatedAt, sharedProfiles, shares, favorites, subscriptions
- **DashboardProfileShare:** id, dashboardId, dashboard, profileId, profile
- **DashboardFolder:** id, tenantId, tenant, name, description, createdBy, createdAt, updatedAt, dashboards, favorites
- **DashboardFolderFavorite:** id, tenantId, tenant, folderId, folder, userId, user, createdAt
- **DashboardShare:** id, tenantId, tenant, dashboardId, dashboard, userId, user, roleId, role, teamId, accessLevel, createdBy, createdAt
- **DashboardFavorite:** id, tenantId, tenant, dashboardId, dashboard, userId, user, createdAt
- **DashboardSubscription:** id, tenantId, tenant, dashboardId, dashboard, userId, user, createdAt
- **AuditLog:** id, tenantId, tenant, userId, user, leadId, lead, action, objectType, objectId, oldValues, newValues, ipAddress, userAgent, impersonatedById, createdAt
- **AIConversation:** id, tenantId, tenant, userId, user, title, createdAt, updatedAt, messages
- **AIMessage:** id, conversationId, conversation, role, content, toolCalls, toolResults, createdAt

### A5. Customization, dynamic records, queues, list views and integrations

- **ObjectDefinition:** id, tenantId, tenant, name, label, pluralLabel, description, icon, objectType, isActive, isAvailableInNavigation, isAvailableInReports, createdBy, createdAt, updatedBy, updatedAt, fields, layouts, objectPerms, profileObjectPermissions, permissionSetObjectPermissions, sharingSettings, records
- **FieldDefinition:** id, tenantId, objectId, object, name, label, fieldType, description, helpText, required, unique, defaultValue, searchable, sortable, filterable, visible, editable, isActive, isSystemField, isCustomField, isStandardField, displayOrder, minLength, maxLength, minValue, maxValue, precision, scale, lookupObject, lookupField, validationRules, createdBy, createdAt, updatedBy, updatedAt, picklistValues, fieldPerms, profileFieldPermissions, permissionSetFieldPermissions
- **PicklistValue:** id, tenantId, fieldId, field, label, value, isActive, isDefault, displayOrder, createdAt
- **PageLayout:** id, tenantId, objectId, object, name, isDefault, sections, createdBy, createdAt, updatedBy, updatedAt
- **LayoutAssignment:** id, tenantId, objectName, profileId, recordTypeKey, layoutId, createdAt, updatedAt
- **ObjectPermission:** id, tenantId, roleId, role, objectId, object, canCreate, canRead, canUpdate, canDelete, viewAll, modifyAll, createdAt, updatedAt
- **FieldPermission:** id, tenantId, roleId, role, fieldId, field, canRead, canEdit, createdAt, updatedAt
- **CustomRecord:** id, tenantId, tenant, objectId, object, recordNumber, ownerId, owner, data, isActive, createdBy, createdAt, updatedBy, updatedAt
- **Sequence:** id, tenantId, tenant, type, nextValue
- **RRQueue:** id, tenantId, tenant, name, leadStatus, leadSource, secondarySource, tertiarySource, leadPriority, category, projectInterested, projectId, project, country, presalesQueue, excludeFromNoSource, active, startTime, endTime, ownerId, defaultOwnerId, owner, leadCount, previousId, noOfUsers, type, createdById, createdBy, createdAt, updatedById, updatedBy, updatedAt, members, history, leads
- **RRQueueMember:** id, tenantId, tenant, name, rrQueueId, rrQueue, userId, user, userIdNumber, sequenceId, activeMember, maxLeadCapacity, currentLeadCount, userType, isAvailable, isWorking, weekOff, lastAssignedAt, activeDurationMinutes, activeSince, createdById, createdBy, deactivatedAt, deactivatedByProfile, lastAssignedTime, lastAssignedTimeUser, lastSiteVisitAssignedTime, lastUnqualifiedLeadAssignedTime, lastModifiedByUser, ownerId, owner, updatedById, updatedBy, createdAt, updatedAt
- **RRQueueHistory:** id, tenantId, tenant, rrQueueId, rrQueue, leadId, lead, field, userId, user, userName, originalValue, newValue, createdAt
- **LeadOwnerHistory:** id, tenantId, tenant, leadId, lead, previousOwnerId, previousOwner, newOwnerId, newOwner, previousProfile, newProfile, previousStatus, newStatus, handoffReason, source, changedById, changedBy, startDate, endDate, createdAt
- **SavedListView:** id, tenantId, module, name, apiName, visibility, filters, createdById, createdAt, updatedAt, shares
- **SavedListViewShare:** id, listViewId, userId, listView
- **ListViewPreference:** id, tenantId, userId, module, viewKey, updatedAt
- **ListViewPin:** id, tenantId, userId, module, viewKey, createdAt
- **ListViewRecent:** id, tenantId, userId, module, viewKey, usedAt
- **CrmRecordView:** id, tenantId, userId, module, recordId, viewedAt
- **ApiKey:** id, tenantId, name, keyPrefix, publicId, keyHash, encryptedKey, keyIv, keyTag, encryptionKeyVersion, needsRegenerate, revealedToCompanyAdminAt, scopes, customHeaderName, acceptOnlyCustomHeader, status, rateLimitPerMinute, ipAllowlist, lastUsedAt, expiresAt, graceUntil, revokedAt, createdById, createdAt
- **ApiKeyRequestLog:** id, apiKeyId, tenantId, method, path, status, durationMs, ipAddress, createdAt
- **UserSession:** id, tenantId, userId, sessionTokenHash, refreshTokenHash, refreshTokenExpiresAt, browser, os, deviceType, ipAddress, createdAt, lastSeenAt, endedAt, endReason, isImpersonation
- **PresenceSetting:** tenantId, idleTimeoutSeconds, heartbeatIntervalSeconds, updatedAt, updatedById
- **ImpersonationSession:** id, superadminId, tenantId, actingAsUserId, startedAt, endedAt, endReason, ip, userAgent, viewOnly, allowInactive, hardExpiresAt, lastActivityAt, returnPath, notifySentAt, superadminLoginAt, createdAt
- **TenantImpersonationSetting:** tenantId, notifyOnAccess
- **TelephonyIntegration:** id, tenantId, name, keyPrefix, keyHash, ipAllowlist, rateLimitPerMinute, lastUsedAt, revokedAt, createdById, createdAt
- **TelephonyCallReceipt:** id, tenantId, integrationId, providerCallId, leadId, callDetailId, createdAt
- **TelephonySetting:** id, tenantId, clickToCallUrl, authHeaderName, useBearerPrefix, noAuthRequired, allowTestUrl, callIdFieldPath, callerId, encryptedCredentials, keyLast4, encryptedExtraHeaders, isActive, updatedById, dialpadUrl, dialpadMode, callMethod, defaultDockState, theme, productionOrigin, duplicateGuardSeconds, callsPerMinute, maskNumbers, sendTenantIdInDial, autoDialOnClick, blockDnc, dncNumbers, createdAt, updatedAt
- **TelephonyAgentPermission:** id, tenantId, userId, canUse, updatedById, updatedAt
- **TelephonyRequestLog:** id, tenantId, userId, leadId, maskedNumber, step, code, httpStatus, durationMs, reason, createdAt
- **PlatformReportDefinition:** id, name, description, definition, isSystem, createdBy, updatedBy, createdAt, updatedAt
- **PlatformDashboardDefinition:** id, name, description, definition, isSystem, createdBy, updatedBy, createdAt, updatedAt
- **PlatformReportExecutionAudit:** id, actorId, operation, targetType, targetId, tenantIds, resultCount, filters, durationMs, succeeded, errorCode, createdAt

### A6. Schema enums

These are schema-defined values, not permission codes:

- **SharingModel:** PRIVATE, PUBLIC_READ_ONLY, PUBLIC_READ_WRITE
- **SharingAccessLevel:** READ, EDIT
- **LeadStatus:** NEW, INCOMING, PROSPECT, SITE_VISIT_SCHEDULED, SITE_VISIT_HAPPENED, BOOKED, LOST
- **LeadSource:** WEBSITE, FACEBOOK, REFERRAL, COLD_CALL, ADVERTISEMENT, WALK_IN, PORTAL, CHANNEL_PARTNER, INSTAGRAM, TWITTER, WHATSAPP, YOUTUBE, OTHER
- **Salutation:** MR, MS, MRS, DR, PROF
- **Industry:** TECHNOLOGY, HEALTHCARE, FINANCE, EDUCATION, MANUFACTURING, RETAIL, REAL_ESTATE, CONSTRUCTION, HOSPITALITY, AUTOMOTIVE, ENERGY, TELECOMMUNICATIONS, MEDIA, GOVERNMENT, OTHER
- **Rating:** HOT, WARM, COLD
- **GreSessionStatus:** STARTED, IN_PROGRESS, COMPLETED, EXPIRED, CANCELLED
- **SiteVisitStatus:** SCHEDULED, COMPLETED, CANCELLED, MISSED
- **QuotationStatus:** CONFIRMED
- **BookingStage:** NEW_BOOKING, WELCOME_CALL, WELCOME_MAIL_RECEIPT_SENT, PARENT_DOCUMENT_SENT, QUERIES, CANCELLED
- **BookingStatus:** RESERVED, BOOKED, CONFIRMED, CANCELLED
- **ReceiptKind:** MIS_SUBMISSION, CRM_PAYMENT
- **ReceiptApprovalStatus:** PENDING_APPROVAL, APPROVED, REJECTED, ISSUED
- **ReceiptApprovalStage:** MIS, FINANCE, COMPLETED
- **RefundRequestStatus:** PENDING_APPROVAL, APPROVED, REJECTED
- **UnitStatus:** AVAILABLE, RESERVED, BOOKED, HOLD, SOLD, BLOCKED
- **ActivityType:** CALL, MEETING, WHATSAPP, EMAIL, SITE_VISIT, NOTE, TASK, FOLLOW_UP, SYSTEM, SCHEDULE, MEMO
- **ActivityStatus:** PLANNED, IN_PROGRESS, COMPLETED, CANCELLED
- **ActivityPriority:** LOW, MEDIUM, HIGH
- **ReportVisibility:** PRIVATE, PUBLIC, SHARED
- **DashboardVisibility:** PRIVATE, SHARED, PUBLIC

## Appendix B. Seed permission catalog and profiles

Permission codes are database records, not Prisma enums. The API permission catalog reads active database rows. Seed profiles are not automatically proof of effective permissions for a particular user or production tenant.

### B1. Seeded/default profile mappings

- **Admin:** `FULL_SYSTEM_ACCESS`
- **Sales Manager:** `LEAD_READ`, `LEAD_UPDATE`, `LEAD_ASSIGN`, `LEAD_CONVERT`, `SITE_VISIT_READ`, `SITE_VISIT_UPDATE`, `REPORT_VIEW`, `DASHBOARD_READ`, `TASK_READ`, `TASK_CREATE`, `TASK_UPDATE`
- **Sales Executive:** `LEAD_READ`, `LEAD_UPDATE`, `PROJECT_READ`, `UNIT_READ`, `SITE_VISIT_READ`, `SITE_VISIT_UPDATE`, `TASK_READ`, `TASK_CREATE`, `TASK_UPDATE`, `REPORT_VIEW`, `DASHBOARD_READ`
- **Sales:** `LEAD_READ`, `LEAD_UPDATE`, `ENQUIRY_READ`, `PROJECT_READ`, `UNIT_READ`, `SITE_VISIT_READ`, `SITE_VISIT_CREATE`, `SITE_VISIT_UPDATE`, `ACTIVITY_READ`, `ACTIVITY_CREATE`, `ACTIVITY_UPDATE`, `FOLLOW_UP_READ`, `FOLLOW_UP_CREATE`, `FOLLOW_UP_UPDATE`, `AUDIT_READ`, `AUDIT_CREATE`, `AUDIT_UPDATE`, `DASHBOARD_READ`, `NOTIFICATION_READ`, `NOTIFICATION_CREATE`, `NOTIFICATION_UPDATE`
- **Presales:** `LEAD_READ`, `LEAD_CREATE`, `LEAD_UPDATE`, `ENQUIRY_READ`, `SITE_VISIT_READ`, `SITE_VISIT_CREATE`, `SITE_VISIT_UPDATE`, `ACTIVITY_READ`, `ACTIVITY_CREATE`, `ACTIVITY_UPDATE`, `FOLLOW_UP_READ`, `FOLLOW_UP_CREATE`, `FOLLOW_UP_UPDATE`, `AUDIT_READ`, `AUDIT_CREATE`, `AUDIT_UPDATE`, `DASHBOARD_READ`, `NOTIFICATION_READ`, `NOTIFICATION_CREATE`, `NOTIFICATION_UPDATE`
- **SVC:** `LEAD_READ`, `LEAD_UPDATE`, `ENQUIRY_READ`, `PROJECT_READ`, `SITE_VISIT_READ`, `SITE_VISIT_CREATE`, `SITE_VISIT_UPDATE`, `ACTIVITY_READ`, `ACTIVITY_CREATE`, `ACTIVITY_UPDATE`, `FOLLOW_UP_READ`, `FOLLOW_UP_CREATE`, `FOLLOW_UP_UPDATE`, `AUDIT_READ`, `AUDIT_CREATE`, `AUDIT_UPDATE`, `DASHBOARD_READ`, `NOTIFICATION_READ`, `NOTIFICATION_CREATE`, `NOTIFICATION_UPDATE`
- **CRM:** `LEAD_READ`, `ENQUIRY_READ`, `SITE_VISIT_READ`, `PROJECT_READ`, `TASK_READ`, `DASHBOARD_READ`, `CRM_RECEIPT_CREATE`, `CRM_WELCOME_CALL_COMPLETE`
- **Manager:** `LEAD_READ`, `LEAD_UPDATE`, `LEAD_ASSIGN`, `PROJECT_READ`, `UNIT_READ`, `SITE_VISIT_READ`, `SITE_VISIT_UPDATE`, `REPORT_VIEW`, `DASHBOARD_READ`
- **Recovery:** `LEAD_READ`, `LEAD_UPDATE`, `ENQUIRY_READ`, `REPORT_VIEW`, `DASHBOARD_READ`

The seed creates named roles for selected profiles using `Test <profile>`; profiles and roles are distinct. The seed object-permission map is also narrower than global `FULL_SYSTEM_ACCESS`; see source for exact object-level grants. Most seeded profiles have `isDefault: false`.

### B2. Permission codes defined across seed and required/repair catalogs

The core seed lists 71 permission entries; additional required/admin-repair entries add codes. Catalog contents can vary with applied migrations and database state. Codes below are grouped by module.

| Module | Codes |
|---|---|
| SYSTEM | `FULL_SYSTEM_ACCESS` |
| LEAD | `LEAD_READ`, `LEAD_CREATE`, `LEAD_UPDATE`, `LEAD_DELETE`, `LEAD_ASSIGN`, `LEAD_CHANGE_STATUS`, `LEAD_MOVE_TO_RECOVERY`, `LEAD_EXPORT`, `LEAD_CONVERT` |
| REQUIREMENT | `REQUIREMENT_READ`, `REQUIREMENT_CREATE`, `REQUIREMENT_UPDATE`, `REQUIREMENT_DELETE` |
| ENQUIRY | `ENQUIRY_READ`, `ENQUIRY_CREATE`, `ENQUIRY_UPDATE`, `ENQUIRY_DELETE` |
| SITE_VISIT | `SITE_VISIT_READ`, `SITE_VISIT_CREATE`, `SITE_VISIT_UPDATE`, `SITE_VISIT_ASSIGN`, `SITE_VISIT_COMPLETE`, `SITE_VISIT_DELETE` |
| PROPOSAL | `PROPOSAL_READ`, `PROPOSAL_CREATE`, `PROPOSAL_UPDATE`, `PROPOSAL_DELETE` |
| PROJECT | `PROJECT_READ`, `PROJECT_CREATE`, `PROJECT_UPDATE`, `PROJECT_DELETE` |
| UNIT | `UNIT_READ`, `UNIT_CREATE`, `UNIT_UPDATE`, `UNIT_DELETE` |
| TASK | `TASK_READ`, `TASK_CREATE`, `TASK_UPDATE`, `TASK_DELETE` |
| FOLLOW_UP | `FOLLOW_UP_READ`, `FOLLOW_UP_CREATE`, `FOLLOW_UP_UPDATE`, `FOLLOW_UP_DELETE` |
| ACTIVITY | `ACTIVITY_READ`, `ACTIVITY_CREATE`, `ACTIVITY_UPDATE`, `ACTIVITY_DELETE` |
| REPORT | `REPORT_VIEW`, `REPORT_EXPORT`, `REPORT_READ`, `REPORT_CREATE`, `REPORT_UPDATE`, `REPORT_DELETE` |
| DASHBOARD | `DASHBOARD_READ`, `DASHBOARD_CREATE`, `DASHBOARD_UPDATE`, `DASHBOARD_DELETE` |
| USER | `USER_READ`, `USER_CREATE`, `USER_UPDATE`, `USER_DELETE`, `USER_ACTIVATE`, `USER_DEACTIVATE`, `USER_PASSWORD_RESET` |
| ROLE | `ROLE_READ`, `ROLE_CREATE`, `ROLE_UPDATE`, `ROLE_DELETE` |
| PROFILE | `PROFILE_READ`, `PROFILE_CREATE`, `PROFILE_UPDATE`, `PROFILE_DELETE`, `PROFILE_PERMISSION_MANAGE` |
| PERMISSION_SET | `PERMISSION_SET_READ`, `PERMISSION_SET_CREATE`, `PERMISSION_SET_UPDATE`, `PERMISSION_SET_DELETE`, `PERMISSION_SET_ASSIGN` |
| USER_PERMISSION | `USER_PERMISSION_READ`, `USER_PERMISSION_ADD`, `USER_PERMISSION_REMOVE` |
| WORKFLOW | `WORKFLOW_READ`, `WORKFLOW_CREATE`, `WORKFLOW_UPDATE`, `WORKFLOW_DELETE` |
| AUDIT | `AUDIT_READ`, `AUDIT_CREATE`, `AUDIT_UPDATE` |
| NOTIFICATION | `NOTIFICATION_READ`, `NOTIFICATION_CREATE`, `NOTIFICATION_UPDATE` |
| CRM | `CRM_RECEIPT_CREATE`, `CRM_WELCOME_CALL_COMPLETE` |
| DATA | `DATA_IMPORT`, `DATA_UPDATE`, `DATA_EXPORT`, `DUPLICATE_MANAGEMENT`, `RECYCLE_BIN` |
| TELEPHONY | `TELEPHONY_CALL` |

Codes listed but absent from the `PROFILE_PERMISSIONS` mapping include `DATA_IMPORT`, `DATA_UPDATE`, `DATA_EXPORT`, `DUPLICATE_MANAGEMENT`, `RECYCLE_BIN`, `ACTIVITY_DELETE`, `ENQUIRY_CREATE`, `ENQUIRY_UPDATE`, `ENQUIRY_DELETE`, `REPORT_READ`, `REPORT_CREATE`, `REPORT_UPDATE`, `REPORT_DELETE`, `UNIT_CREATE`, `UNIT_UPDATE`, `UNIT_DELETE`, and `TELEPHONY_CALL`. Runtime permission-set/direct grants can still assign them.

## Appendix C. Frontend route map

Routes are in the Next.js App Router. `[id]`, `[objectName]`, `[token]`, `[profileName]`, `[tenantName]` and `[userId]` denote route parameters.

### C1. CRM and operating routes

```text
/login
/home
/dashboard
/dashboard/[id]
/dashboards
/leads
/leads/new
/leads/[id]
/leads/[id]/quotations/[quotationId]
/enquiries/[id]
/follow-ups
/follow-ups/[id]
/tasks
/tasks/new
/tasks/[id]
/tasks/[id]/edit
/calendar
/site-visits
/site-visits/[id]
/projects
/projects/[id]
/projects/sample-layout
/units
/units/[id]
/call-details
/call-details/[id]
/bookings
/bookings/[id]
/mis-approvals
/finance-approvals
/objects/[objectName]
/objects/[objectName]/new
/objects/[objectName]/[id]
/objects/[objectName]/[id]/edit
/reports
/reports/new
/reports/[id]
/profile/sessions
/profiles/[profileName]
/[tenantName]/[userId]
```

### C2. Admin and Setup routes

```text
/admin/companies
/admin/companies/new
/admin/companies/[id]
/admin/companies/[id]/edit
/admin/users
/admin/profiles
/admin/permission-sets
/admin/object-manager
/admin/object-manager/[objectName]
/admin/custom-project-layouts
/admin/customize-home
/admin/customize-home/[profileName]
/cp-portal-accounts
/setup
/setup/general
/setup/general/company-settings
/setup/general/personal-settings
/setup/general/users
/setup/general/users/active-sessions
/setup/security
/setup/security/[item]
/setup/security/profiles
/setup/security/roles
/setup/security/permission-sets
/setup/roles
/setup/customization
/setup/customization/[item]
/setup/customization/booked-bucket
/setup/customization/fields
/setup/customization/layouts
/setup/customization/modules
/setup/customization/rrqueues
/setup/customization/rrqueues/[id]
/setup/customization/rrqueues/[id]/history
/setup/customization/rrqueues/[id]/members
/setup/customization/rrqueues/[id]/members/[memberId]
/setup/data
/setup/data/[item]
/setup/developer
/setup/developer/[item]
/setup/developer/gre
/setup/integrations/api-access
/setup/integrations/telephony
```

### C3. Platform reporting and public workflows

```text
/platform-reporting
/platform-reporting/dashboards
/platform-reporting/dashboards/[id]
/platform-reporting/reports
/platform-reporting/reports/new
/platform-reporting/reports/[id]
/platform-reporting/report/[metricId]
/platform-reporting/objects
/platform-reporting/tenants
/gre/[token]
```

### C4. Separate CP Portal

```text
/login
/ (partner dashboard)
/leads
/leads/new
/leads/[id]
/projects
/reset-password
```

The portal has its own Next.js app and cookie/auth context.

## Appendix D. API surface map

API route families are mounted in `apps/api/src/index.ts`; exact operations/HTTP methods are maintained in their route modules. The main mounted families are:

```text
/api/health
/api/auth
/api/users
/api/roles
/api/profiles
/api/profile-permissions
/api/profile-security
/api/permission-catalog
/api/effective-permissions
/api/permission-sets
/api/new-permission-sets
/api/user-permissions
/api/permission-set-groups
/api/object-permissions
/api/field-permissions
/api/layouts and /api/page-layouts
/api/layout-assignments
/api/objects and /api/fields
/api/picklist-values
/api/records
/api/leads and /api/enquiries
/api/follow-ups and /api/activities
/api/site-visits and /api/call-details
/api/projects and /api/units
/api/quotations and /api/bookings and /api/receipts
/api/rrqueues
/api/reports and /api/report-folders and /api/report-metadata
/api/dashboards and /api/homepages and /api/analytics
/api/list-views and /api/search and /api/metadata
/api/audit and /api/notifications
/api/setup/users
/api/setup/company-settings
/api/setup/lead-statuses
/api/setup/booked-bucket
/api/setup/personal-settings
/api/setup/telephony
/api/setup/company-api-keys
/api/data-administration
/api/impersonation
/api/super-admin/companies
/api/super-admin/reporting and /api/platform
/api/super-admin/project-layouts
/api/super-admin/companies/:tenantId/telephony
/api/telephony and /api/integrations/telephony
/api/cp-portal and /api/cp-portal-accounts
/api/gre
/api/ai
/api/project-layouts
/api/company API catalog / API reference routes
```

API key protected business routes exist alongside session-authenticated browser routes. Key scopes, tenant ownership and effective permissions apply; exact route middleware may differ by family.

## Appendix E. Source references

Repository-relative paths are used so this guide can travel with a checkout. Line numbers may shift as code changes.

| Ref | Source area | Primary paths |
|---|---|---|
| S01 | Product, scripts and environment | `README.md`; `package.json`; `.env.example`; `apps/web/next.config.js` |
| S02 | Web shell and navigation | `apps/web/src/app/(dashboard)/layout.tsx`; `apps/web/src/components/layout/sidebar.tsx`; `header.tsx`; `global-search.tsx` |
| S03 | Leads and duplicate/enquiry workflows | `apps/api/src/services/enquiryProcessing.ts`; `leadDuplicateDetection.ts`; `leadWorkflowExtras.ts`; `apps/api/src/routes/leads.ts`; `enquiries.ts`; `apps/web/src/app/(dashboard)/leads/**` |
| S04 | Lifecycle and status | `apps/api/src/services/workflow.ts`; `leadWorkflowExtras.ts`; `callLogStatus.ts`; `packages/db/prisma/schema.prisma` |
| S05 | RR queues and booked bucket | `apps/api/src/services/rrQueue.ts`; `roundRobin.ts`; `bookedBucket.ts`; `apps/api/src/routes/rrQueues.ts`; `apps/web/src/app/(dashboard)/setup/customization/rrqueues/**` |
| S06 | Follow-ups, activities, jobs | `apps/api/src/routes/followUps.ts`; `activities.ts`; `apps/api/src/services/siteVisitMissedJob.ts`; `apps/api/src/index.ts` |
| S07 | Site visits and GRE | `apps/api/src/routes/siteVisits.ts`; `apps/api/src/services/completeSiteVisit.ts`; `gre.ts`; `apps/web/src/components/gre/gre-ui.tsx` |
| S08 | Project, units, quotation, booking | `apps/api/src/routes/projects.ts`; `units.ts`; `quotations.ts`; `bookings.ts`; `apps/web/src/app/(dashboard)/projects/**`; `units/**`; `bookings/**` |
| S09 | Receipt, finance and refund | `apps/api/src/routes/receipts.ts`; `apps/web/src/app/(dashboard)/mis-approvals/page.tsx`; `finance-approvals/page.tsx`; `lead-receipts.tsx` |
| S10 | Auth, permissions, isolation | `apps/api/src/middleware/auth.ts`; `authorization.ts`; `permissions.ts`; `requireApiKey.ts`; `apps/api/src/services/effectivePermissions.ts`; `recordAccess.ts` |
| S11 | Roles, profile and permission seeds | `apps/api/src/routes/permissionCatalog.ts`; `apps/api/src/services/requiredPermissionCatalog.ts`; `packages/db/src/seed-profiles.ts`; `packages/db/migrations/seed-permissions.ts` |
| S12 | Telephony | `apps/api/src/routes/telephonyClickToCall.ts`; `telephonyWebhook.ts`; `callDetails.ts`; `apps/api/src/services/telephonyIntegration.ts`; `telephonySettings.ts`; `apps/web/src/components/crm/bizcall-dialpad-dock.tsx` |
| S13 | Tenant reports and dashboards | `apps/api/src/routes/reports.ts`; `apps/api/src/reports/report-engine.ts`; `dashboards.ts`; `homepages.ts`; `apps/web/src/app/(dashboard)/reports/**`; `dashboard/**` |
| S14 | Platform reporting | `apps/api/src/routes/superAdminReporting.ts`; `apps/web/src/app/(dashboard)/platform-reporting/**`; `packages/db/prisma/migrations/20261102113000_platform_reporting/migration.sql` |
| S15 | Data administration | `apps/api/src/routes/dataAdministration.ts`; `apps/web/src/app/(dashboard)/setup/data/data-operation-page.tsx` |
| S16 | Dynamic objects and layouts | `apps/api/src/routes/dynamicCrud.ts`; `objectDefinitions.ts`; `fieldDefinitions.ts`; `pageLayouts.ts`; `layoutAssignments.ts`; `packages/shared/src/page-layout.ts` |
| S17 | CP Portal | `apps/portal/src/app/portal-app.tsx`; `apps/api/src/routes/cpPortal.ts`; `apps/api/src/routes/cpPortalAccounts.ts`; `apps/portal/src/app/cp-portal-reports.ts` |
| S18 | AI | `apps/api/src/routes/ai.ts`; `apps/ai/main.py`; `apps/ai/config.py`; `apps/ai/requirements.txt` |
| S19 | Notifications, audit and sessions | `apps/api/src/routes/notifications.ts`; `audit.ts`; `auth.ts`; `impersonation.ts`; `apps/api/src/services/userPresence.ts`; `packages/db/prisma/schema.prisma` |
| S20 | Shared request schemas | `packages/shared/src/index.ts`; `packages/shared/src/booking-object.ts`; `list-view-logic.ts`; `quote-unit-facets.ts` |
| S21 | Database source of truth | `packages/db/prisma/schema.prisma`; `packages/db/prisma/migrations/**`; `packages/db/src/seed.ts`; `seed-profiles.ts` |

---

**Change control:** This documentation does not modify application source code. Re-check the implementation snapshot before relying on it for contracts, onboarding, audit, regulatory, or client commitments.
