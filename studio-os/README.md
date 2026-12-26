# Zeno Studio OS

Studio OS provides the Studio Dashboard, Client Management, Lead Management, Project Management, Task Management, Team Management, Calendar & Scheduling, Content Studio, and role-based sign-in. Use Node.js 22 or later and a running MongoDB instance.

```sh
npm ci
npm run build
npm run bootstrap:super-admin
npm start
```

Run the bootstrap command once in an interactive terminal to set the first super admin's name, email, and password. Open [Studio OS](http://127.0.0.1:4174) and sign in. An owner account created by the earlier preview retains its credentials and becomes a super admin automatically.

Super admins create Admin, Manager, Team Member and Super Admin accounts under **Users & permissions**. Admins see studio operational records. Managers see their assigned clients and projects, leads assigned to them, and workload from the projects and clients in their scope. Team Members see their own open tasks and assigned content. Account management and finance snapshots require the Super Admin role. The app listens on localhost.

The app connects to `mongodb://127.0.0.1:27017` and uses the `zeno_studio_os` database by default. To change those values, set `ZENO_MONGODB_URI` or `ZENO_MONGODB_DB` before starting the app. See [MongoDB Community installation on macOS](https://www.mongodb.com/docs/manual/administration/install-community-macos/) for local server setup.

## Invoices

Super Admins create invoices under **Invoices**: choose a client, add line items and an optional tax rate, then use **Download PDF** (the browser print dialog, "Save as PDF"). Use **Record payment** for an advance, part or full payment; the invoice shows what was received and the balance due, and the last payment can be undone. Invoices with a balance can be edited; only those with no payments can be cancelled. Unpaid totals appear in the dashboard finance snapshot.

## Quotations

Super Admins create quotations under **Quotations**, for a client or someone not yet a client, with confirmed items, optional add-ons, a note and terms. New quotations reuse the previous one's From, note and terms. Status is Open, Accepted, Rejected or Expired. Invoices and quotations print in the same Zeno Media layout.

## First-release scope

Zeno Studio OS supports social media retainers and one-off creative projects. Track scoped SEO engagements through CRM, projects, and tasks. Keep the existing Super Admin, Admin, Manager, and Team Member roles, Super Admin account provisioning, and local MongoDB during development.

| Workspace | Release requirements |
| --- | --- |
| Overview and CRM | Show actionable deadlines, review queues, workload, and balances. Capture enquiries and follow-ups, convert a won lead into a single client, and record onboarding, service packages, accepted proposals, and signed agreements. Keep proposal and agreement records in Leads and Clients with links to the documents. |
| Projects, Tasks, and Team | Manage monthly service periods and one-off projects. Assign owners and due dates, track milestones and deliverables, and review team availability and workload. |
| Calendar and Content Studio | Provide one studio calendar and a separate calendar view in each client workspace. Use the same content records for both. Plan by date, platform, status, and campaign. Link production tasks, record client sign-off when required, and record publishing status and the published URL after manual publishing. |
| Creative and brand files | Open creative work from the content item or client workspace. Upload draft versions, request review, record approval or revisions against a specific version, and find the approved final file. Keep client logos, brand guidance, and creative assets in the client workspace. Record approvals received through existing client channels. |
| Finance | Record agreed retainer amounts and track invoices, due dates, payments, and open balances when billing moves into Studio OS. Use the existing invoicing and accounting process for launch if it already covers these needs. |
| Reminders and reporting | Use the existing dashboard for lead follow-ups, task deadlines, and reviews. Use published content records for client updates. Add dedicated reporting when recurring client reports are needed. |
| Access and history | Keep Super Admin account provisioning and server-side record permissions. Record who changed approvals, payment status, and account access. Keep studio time zone and currency in Settings. |

### Build order

1. Audit and close **Module 08**, including the filters, source links, and role restrictions used by Content Studio.
2. Build **Module 09** inside the CRM. Each client calendar uses only that client’s content and shares the master calendar’s publishing dates.
3. Complete a basic creative workflow across **Modules 10–13**. Upload a draft, request changes, approve a later version, and find the final file. Use Content Studio to record manual publishing.
4. Verify one enquiry through conversion and onboarding and one content item through approval and publishing. Verify that each role can open its records and that restricted records stay private.
5. Add basic retainer, invoice, and payment tracking from **Modules 17–18** when billing moves into Studio OS.

### Later scope

- Revisit standalone Campaign Management, advanced analytics, workflow automation, and a full SOP library when the team needs more than the existing campaign field, summaries, and checklists.
- Keep payroll, messaging, meetings, and client approvals in the current tools for this release. The Client Portal, direct publishing, automated billing, and external integrations can follow once the internal workflows are in use.
- Defer full accounting, direct expense tracking, and the AI assistant.

## Dashboard records

The dashboard reads these MongoDB collections. Each record should have a `title` and a MongoDB `_id`. Calendar dates use `YYYY-MM-DD` in the studio time zone. The app starts with empty collections and adds no sample business records.

| Collection | Dashboard fields |
| --- | --- |
| `clients` | `status: "active"` for the active roster |
| `leads` | `createdOn` for the reporting period and optional `status` |
| `projects` | `status` of `planning`, `not-started`, `in-progress` or `under-review` for open projects |
| `tasks` | `status`, `dueOn`, optional `assigneeId` matching a person's `_id` |
| `content` | `status` of `internal-review`, `client-approval`, `ready-to-publish` or `scheduled`, and `publishOn` for the schedule |
| `invoices` | Open statuses `issued`, `sent`, `partially-paid` or `overdue`, with `dueOn`, `totalMinor` and `paidMinor` |
| `retainers` | `status: "active"`, `monthlyMinor` for the recurring total |
| `people` | `status: "active"` for the workload list |
| `alerts` | `status: "unread"`, recipient `userId`, and optional `recordType` (`invoice`, `task` or `content`) plus `recordId`. Unaddressed alerts go to Super Admins. |

Task statuses `completed`, `archived` and `cancelled` are excluded from open queues. Records can include a `description` and a client display label in `client`. The optional `settings` document with `_id: "studio"` sets `timeZone` and `currency`. They default to `Asia/Kolkata` and `INR`. Store amounts as integers in hundredths of the configured currency.

### Assignment fields

- Client assignment is an array of user IDs in `clients.managerIds`.
- Projects use `managerId` and `clientId`. A manager can see an individually assigned project and its work, or projects belonging to a client assigned to them.
- Tasks and content use `projectId` and `assigneeId`. Work outside a project uses `clientId` for manager visibility. Leads use `assigneeId`.
- Assignments refer to MongoDB `users._id` values. Existing `people._id` records can supply workload display names. Client names are display labels and never resolve access.

## Module 01 completion checklist

- [x] Studio metrics, deadlines, approval queues, publishing, workload, and alerts are calculated from MongoDB records.
- [x] Studio, Manager, and Team Member views respect server-side access rules.
- [x] The lead period selector filters the lead count and its list. The publishing calendar supports week navigation and day filtering.
- [x] Dashboard queues open filtered record lists and individual task, content, and invoice details. Linked alerts resolve only to records visible to the viewer.
- [x] The Users link opens Users & permissions for Super Admins.

Module 01 is complete with the dashboard’s filtered views. Add and verify navigation to the full destination screens as part of each module below. Preserve the dashboard filter and the viewer’s access scope when opening the destination.

### Module 02 — Client Management (CRM)

- [x] **Active clients** opens the client list filtered to Active.
- [x] The directory supports search, status filters, and pagination. It displays the business, industry, status, start date, primary contact email and phone, website, social profiles, services, manager assignment, and authorized package pricing by billing frequency.
- [x] Admins can create, edit, archive, and restore clients. They can designate a primary contact independently of entry order.
- [x] A client workspace holds business details, contacts, service packages and scope, branding and content requirements, an editable onboarding checklist, and activity history. Creating a client completes the workspace-creation step automatically. Pre-existing checklists keep their saved items and progress.
- [x] Managers can view and maintain the profile and onboarding of their assigned clients. Admins manage assignments and agreements. Super Admins alone can view or change service pricing. Team Members do not have CRM access.
- [x] Client IDs stay stable through archival and restoration. Normalized business names prevent duplicate records, including collisions with earlier dashboard records.

Module 02 is complete for the CRM itself. The destination checklists below own the remaining client-workspace links. Use the stable client ID as the filter and retain the destination’s role and record permissions.

### Module 03 — Lead Management

- [x] **New leads** opens the lead list with the same creation-date range selected on the dashboard.
- [x] Admins capture leads and assign owners. Managers see and update their assigned leads. The directory includes contact details, website and social profiles, interested services, estimate, notes, and both contact and follow-up dates.
- [x] Admins can rename and reorder pipeline stages and add, archive, or restore custom stages. Archived stages keep their previous leads. The standard stages retain their workflow roles.
- [x] Enquiry details and internal notes have separate fields. The UI shows possible same-name or same-contact-email leads within the viewer's scope and allows separate enquiries to be recorded deliberately.
- [x] Follow-up filters, contact logs, and owner dashboard reminders use actual lead dates.
- [x] Convert a won lead by matching or creating the canonical client, then open that workspace. Name, website, and contact email surface possible matches, including archived clients. A saved conversion and a unique client-to-lead link make retries safe. A link to a matching client preserves its existing profile and status. New clients start in Onboarding with agreed services and any authorized price copied over. The source lead retains its activity and is linked from the client workspace.

Module 03 is complete for manual lead capture and management. Proposal creation, communication integrations, reporting, and connected intake belong to the destination checklists below.

### Module 04 — Project Management

- [x] **Active projects** opens the project list with the dashboard’s active statuses selected.
- [x] The **Projects** link in a client workspace opens that client’s project list, with a return link to the workspace.
- [x] Project list, board, and calendar views support searching and filtering. Admins and managers can move cards between board columns within their role scope. Team Members can view and comment on assigned projects.
- [x] Projects hold scope, type, status, priority, dates, team, milestones, deliverables, file links, comments, and activity. Admins can edit or create templates, and the project form can use scope recorded in a client’s service packages.
- [x] Admins can create, rename, archive, and restore reusable custom project types. Existing projects keep their type after archival.
- [x] Monthly projects generate an independent next period. Retrying opens the same period, previous projects retain their work history, and dates return to their intended day after shorter months where possible.
- [x] Super Admins can enter agreed revenue and direct staff, production, and other costs. Contribution subtracts recorded direct costs from revenue before overhead and tax. Record the allocation method with the budget, for example actual assigned hours at an internal cost rate.

Module 04 is complete for its current-phase project workflows. The PRD schedules the timeline/Gantt view for a later phase. Task, creative, file-upload, client portal, and automation links belong to their destination checklists below.

### Module 05 — Task Management

- [x] **Tasks due today** opens the open-task list for the current date in the studio time zone.
- [x] **Overdue tasks** opens the overdue open-task list.
- [x] **My open tasks** opens the signed-in user’s assigned and collaborated open tasks. The My Tasks view can also include completed work.
- [x] A task selected from a dashboard queue, workload list, or linked alert opens that task’s detail.
- [x] Client and project workspaces open their filtered task lists. Client lists include tasks linked through the client’s projects.
- [x] The module supports task creation, status, priority, owners and collaborators, due dates, archiving and restoration, and list/board/calendar views. Workload counts include in-scope team members with zero assignments.
- [x] Task workspaces support subtasks, prerequisite checks, file links, comments, mentions, activity, and assignee reminders. Admins and scoped managers plan tasks. Assigned Team Members can update status and subtask progress, and comment. Prerequisite changes and task status transitions are checked together to prevent concurrent updates from bypassing dependencies.
- [x] Weekly or monthly tasks can generate a separate next task. Retrying opens the same occurrence.

Module 05 is complete for its current-phase task workflows. Estimated and actual time are optional later in the PRD. Content links, uploaded assets, the full notification centre, and automatic schedule execution remain on their destination checklists below.

### Module 06 — Team Management

- [x] **Team workload** opens the scoped workload directory. A dashboard row opens the member’s workload directly, and each member’s workload links to their assigned tasks.
- [x] The Team directory shows contact details, engagement, start date, skills, availability, and account status. Members can update their own contact phone, skills, and availability.
- [x] Admins can maintain profiles and assign members to clients and projects. Project manager assignments grant project access and removing them revokes access granted by that assignment. Managers see teammates and tasks in their scope. Team Members see their own profile and workload.
- [x] Super Admins manage roles, private notes, invitations, and account status. They generate single-use links to share with invitees. Deactivating an account ends its existing sessions.

### Module 07 — Calendar & Scheduling

- [x] The studio calendar shows task deadlines, project milestones, and dated availability from Team profiles. Entries open their authorized source records.
- [x] Month, Week, Day, and Agenda views support event type, client, project, and team member filters.

- [x] Open lead follow-ups appear on their saved dates and link to Leads. Managers see follow-ups they own, and converted or lost leads leave the follow-up calendar.
- [x] Admins can create, reschedule, and cancel all-day or timed internal events for the whole studio or selected team members. Event times use the studio time zone.

Module 07 is complete for the calendar’s current data sources. Scheduled content, client content calendars, and meetings are tracked under Modules 08, 09, and 25.

### Module 08 — Content Studio

- [x] A content item selected in the dashboard publishing schedule or a linked content alert opens that item’s detail.
- [x] Dated content, including scheduled posts, appears on the studio calendar with platform and content-status filters.
- [x] Content and linked production tasks open one another within the viewer’s record permissions.
- [x] Content Studio records campaign, format, creator, captions, hashtags, references, approval state, and publishing details. Admins configure stage labels and additional formats.
- [x] The content record keeps a client sign-off note and records who changed approval and when. It tracks the planned date and actual publishing date separately and stores the public URL when available.

Module 08 covers content planning and manual publishing records for the first release.

### Module 09 — Client Content Calendars

- [x] Open the client-specific content calendar from its CRM workspace. Super Admins and Admins can open any client calendar, and Managers can open calendars for their assigned clients.
- [x] Month, Week, and List views show only that client’s dated content. Platform and status filters use the same Content Studio data as the studio calendar, and each post opens its content record.

### Module 10 — Creative Production

- [ ] Open the client’s creative items from its CRM workspace.
- [ ] Open creative items linked to a project from its project workspace.

### Module 11 — Approval & Revision Management

- [ ] **Awaiting internal review** opens the internal review queue. Selecting a row opens the relevant creative item and review version.
- [ ] **Awaiting client approval** opens the client approval queue. Selecting a row opens the relevant creative item and review version.
- [ ] Open the client’s approvals and revisions from its CRM workspace.

### Module 12 — Asset Library

- [ ] Open the client’s asset library and support uploading logos and other brand assets from the client workspace.
- [ ] Attach uploaded files from the asset library to projects. Project Management already supports file links.
- [ ] Attach uploaded files from the asset library to tasks. Task Management already supports file links.
- [ ] Attach creative assets to Content Studio items and show authorized asset previews.

### Module 13 — Brand Kit Management

- [ ] Open the client’s full brand kit from its CRM workspace and reuse the recorded brand information.

### Module 14 — Publishing Management

- [ ] Connect supported publishing platforms when the studio needs direct publishing.

### Module 17 — Invoicing & Payments

- [ ] **Invoices due** opens unpaid issued invoices due today or later.
- [ ] **Overdue invoices** opens unpaid issued invoices past their due date.
- [ ] **Pending payments** opens issued invoices with an outstanding balance, including partial payments.
- [ ] An invoice selected from a dashboard list or linked payment alert opens the matching invoice or payment record.
- [ ] Open the client’s authorized invoices and payments from its CRM workspace.

### Module 18 — Subscription / Retainer Management

- [ ] **Monthly recurring revenue** opens the active retainers included in the dashboard total.

### Module 19 — Proposal & Quotation Builder

- [ ] Start a proposal from the authorized lead workspace and associate the proposal with the lead ID. Preserve that history after lead conversion.

### Module 20 — Contract Management

- [ ] Open the client’s signed agreements from its CRM workspace and connect them to the relevant service package.

### Module 23 — Client Portal

- [ ] Expose only the projects explicitly shared with the signed-in external client. The current Projects links are for internal workspace roles.

### Module 24 — Communication Centre

- [ ] Open the client’s communication history from its CRM workspace.
- [ ] Associate connected conversations with their lead and retain access to that history from the lead workspace after conversion.

### Module 25 — Meeting Management

- [ ] Open the client’s meetings and meeting notes from its CRM workspace.
- [ ] Show authorized meetings on the studio calendar.

### Module 26 — Notifications

- [ ] The dashboard bell opens the notification centre with the unread filter. Task, content, and invoice alerts open their authorized destination records once those routes are available.
- [ ] Include lead follow-up reminders in the notification centre and link them to the authorized lead. The dashboard already shows due reminders to the lead owner.
- [ ] Include task reminders and mentions in the notification centre. The dashboard already links these alerts to authorized tasks.

### Module 27 — Reports & Analytics

- [ ] Open the client’s reports from its CRM workspace.
- [ ] Report lead sources and conversion rates from stored lead records.

### Module 28 — Workflow Automation

- [ ] Connect approved website intake and external source integrations to lead capture. Lead Management currently supports manual entry with source attribution.
- [ ] Schedule new project periods using the same idempotent monthly generation used by the project workspace.
- [ ] Schedule recurring task creation using the same idempotent weekly or monthly generation used by the task workspace.

Run `npm run build` then `npm test` to verify date, balance, and permissions behavior against local MongoDB. The integration test creates and removes a uniquely named test database. Set `ZENO_TEST_MONGODB_URI` or `ZENO_TEST_PORT` to override its local defaults.
