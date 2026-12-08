# Reports Platform — Shared Context

Internal business reporting platform for project managers. Node.js/Express apps deployed to Railway, pulling live data from Innergy (ERP) and ComputerEase (accounting). Navy/gold aesthetic throughout.

**GitHub repos:**
- github.com/stlbill/reports-platform — Monorepo root (shared config, ESLint)
- github.com/stlbill/JobStatusReport — Job Status Report
- github.com/stlbill/StepActivityReport — Step Activity Report

**ESLint:** Configured at the monorepo root (`eslint.config.mjs`). Run `npm run lint` from `reports-platform/` to lint all sub-projects. Node globals + `no-console: off` for server files; browser globals for `public/**/*.js`.

**Shared UI components** live in `shared/` and are served by each report's Express server at `/shared`:
- `shared/filter-builder.js` — `FilterBuilder` class: Innergy-style nested group filter dialog (draggable, resizable, session-persistent position/size)
- `shared/filter-builder.css` — Styles for the filter dialog

To add shared files to a new report, add one line to its `server.js`:
```js
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
```

---

## Platform Vision

Long-term goal: one hosted platform accessible to remote users, expanding to:
- Multiple report types (Job Status and Work Order History are live)
- Push data back to Innergy (not just read)
- Bidirectional ComputerEase integration (PO sync, material library sync)
- Single login shared across all reports

**Decided architecture:** Node.js + Express, deployed on Railway. Retool/Appsmith were evaluated and ruled out — report logic (resizable columns, notes, CE sync) is too custom for low-code platforms.

---

## Innergy API

- **Base URL:** `https://app.innergy.com`
- **Auth:** `Api-Key` header — sent by the Express server, never the browser
- **CORS:** All Innergy calls must be proxied through Express. The browser must call relative URLs (`/api/...`), never `https://app.innergy.com` directly.
- **API key storage (hosted/Railway):** Stored server-side in `data/apikeys.json` keyed by username. Users enter once after first login; key never leaves the server. Client shows "API key saved on server."
- **API key storage (.exe / dev):** Falls back to `x-api-key` request header and browser `localStorage`.

### Common Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/projects` | Full project list → `{ Items: [...] }` |
| `GET /api/projects/:id/workOrders` | Work orders for a project → `{ Items: [...] }` |
| `GET /api/dateManagement/:projectId` | WO list with step structure, milestone dates, labor |
| `GET /api/projectWorkOrders/:id/notes` | WO notes thread (array) |
| `POST /api/projectWorkOrders/:id/notes` | Append note `{ Body, ParentId }` |
| `POST /api/projects/workOrders/:workOrderId/edit` | Edit WO (`ProjectWorkOrderEditModel`) |
| `GET /api/v2-unstable/project-management/work-orders/:id/history?take=500` | Step transition history (primary source for durations) |

**Note:** The `{id}` in work order endpoints is the UUID (`wo.Id`), not the human-readable number (`wo.Number`).

### API Write Limitations (confirmed from docs.json, 2026-12-08)

| Resource | Custom field writes |
|---|---|
| Work Orders | ✅ `ProjectWorkOrderEditModel.CustomFields` — array of `CustomFieldUpsertModel` (`{ Name, Value }`). Also on WO create (`ProjectWorkOrderCreateApiModel`, `ProjectWorkOrderCreateEmptyApiModel`) |
| Projects | ❌ `ProjectEditModel` has `additionalProperties: false` — no `CustomFields` |
| Opportunities | ✅ Supported via `CustomFieldUpsertModel` (`{ Name, Value }`) |

**Work order `CustomFields` rules** (`POST /api/projects/workOrders/{workOrderId}/edit`):
- Omit or `null` → all existing values kept
- Empty list `[]` → **clears all** custom field values
- Values must match field type: number (Number/Money), date (Date), option name or id (Dictionary)
- Unknown field name → rejected
- `{ Name, Value }` items read from GET endpoints can be sent back unchanged
- Partial-list behavior is undocumented — to be safe, GET the WO's full `CustomFields`, modify, and send the complete list back
- On WO create, omitting `CustomFields` inherits values from the project

`wo.MasterNote` is read-only. Innergy added work order custom field writes after our support request; project custom field writes are still unsupported.

### v2-unstable History Endpoint Notes

- Marked unstable — could change without notice
- Returns `{ "data": [...] }` (lowercase `data`, not `Data` as docs imply)
- Return 404 for WOs with no history → server converts to `{ data: [] }` (200 OK) to keep browser network tab clean

---

## ComputerEase Integration

- **Product:** Deltek ComputerEase v2026.1.0.0 (released 3/20/2026)
- **Role:** Construction accounting — job costing, AP/AR, PO management
- **Auth:** API key via emailed verification link
- **API Import Service** (added 24.3, expanded 25.1): GET/POST/PUT/DEL on import files
  - Supported types: purchase orders, vendors, AP/AR invoices, job transactions, jobs with budgets, units complete
- Vendor read endpoint returns 3-digit vendor codes (e.g. `CDI`, `HAF`, `WEI`)
- Write: expenses and timesheets supported; subcontract read added in 25.2

### PO Sync — Planned Feature

Replaces manual Excel-based process at `Y:\share\Innergy to Computer Ease\Latest\PO\`.

**Current manual steps:**
1. Open `PO sync.xlsx`, enter API key, refresh Power Query (pulls from Innergy)
2. Match 3-digit CE vendor codes; fill missing ones manually
3. Save as tab-delimited .txt
4. In CE: PO imports → layout "innergy po to ce" → import

**Planned single-button flow:**
1. Pull open POs from Innergy
2. Pull vendor list from CE → auto-match 3-digit codes
3. Review screen for unmatched vendors
4. POST import file to CE API Import Service
5. Log imported PO numbers (CE is NOT idempotent — duplicate runs stack line items)

**Tab-delimited PO column order:**
`Number | vennum | Vendor | ShipTo | City/State | Country | (blank) | OrderedBy | CreatedDate | InnergySKU | QuantityReceived | ExpectedUnitCost | VendorNotes | location`

### Material Library Sync — Planned Feature

Run **before** PO sync so CE has the SKUs the POs reference. Same pattern as PO sync.
Manual process at `Y:\share\Innergy to Computer Ease\Latest\Material\` → `material library sync.xlsx`.

### Vendor Code Matching

CE uses 3-digit codes; Innergy stores full names. Matching is case-sensitive.
Reference: `Y:\share\Innergy to Computer Ease\Latest\ce vend.xlsx`

---

## Express Server Pattern (all reports follow this)

```js
// server.js skeleton for any new report
const express = require('express');
const session = require('express-session');
const app = express();
const PORT = process.env.PORT || 3000;

// Auth (only when AUTH_USERS env var is set and not running as .exe)
// Login/logout routes registered BEFORE auth middleware
// Sessions last 8 hours, signed by SESSION_SECRET

// Innergy proxy — all /api/* calls forwarded with Api-Key header
// Key source: data/apikeys.json (hosted) or x-api-key header (dev/.exe)

// Static files from public/
app.use(express.static('public'));
app.listen(PORT);
```

- HTML calls `/api/...` (relative) — never `https://app.innergy.com`
- `data/` folder holds runtime JSON files (notes, apikeys, etc.) — not in git
- On Railway, mount a Volume at `/app/data` so data survives redeploys

---

## Auth (shared pattern)

- `express-session` login/logout
- Credentials from `AUTH_USERS` env var: `"user1:pass1,user2:pass2"`
- Auth enforced only when `AUTH_USERS` is set AND app is not running as packaged .exe
- `npm start` in dev works without login
- Sessions: 8 hours, signed by `SESSION_SECRET`
- Sign Out button shown only when auth is active (detected via `/api/auth-status`)
- Login/logout routes registered before auth middleware

---

## Railway Deployment

**Deploy manually** (GitHub auto-deploy requires Hobby plan — $5/month enables it):
```
railway up --service <service-name>
```

**New project setup:**
```
railway init --name <project-name>   # creates and links project
railway up --service <service-name>
railway variables set NODE_ENV=production SESSION_SECRET=<random> AUTH_USERS="bill:pass,..."
railway volume add -m "/app/data"    # run via PowerShell, not bash
```

**Environment variables (set in Railway → Variables):**

| Variable | Value |
|---|---|
| `AUTH_USERS` | `bill:password,jane:password` |
| `SESSION_SECRET` | Any long random string |
| `NODE_ENV` | `production` (enables HTTPS-only session cookies) |
| `PORT` | Set automatically by Railway |

**Volume:** Mount at `/app/data` for notes, hidden rows, API keys to survive redeploys.

**GitHub push workflow:** SSH is the preferred protocol. Claude Code handles all file work and commits; pushes run from your PowerShell terminal.

**One-time SSH setup (already done):**
- Key pair: `%USERPROFILE%\.ssh\id_ed25519` (Ed25519, no passphrase)
- Git configured to use Windows OpenSSH: `git config --global core.sshCommand "C:/Windows/System32/OpenSSH/ssh.exe"`
- Windows SSH agent service set to start automatically
- Public key added to github.com/settings/keys

**If `git push` asks for a passphrase after a reboot**, reload the key (no prompt — key has no passphrase):
```powershell
& "C:\Windows\System32\OpenSSH\ssh-add.exe" "$env:USERPROFILE\.ssh\id_ed25519"
```

**For each new repo** (run in your PowerShell):
```powershell
gh repo create stlbill/RepoName --public --source=. --remote=origin --push
# or if repo already exists on GitHub:
git remote add origin git@github.com:stlbill/RepoName.git
git push -u origin master
```

**Existing remote URLs (SSH):**
- `git@github.com:stlbill/reports-platform.git`
- `git@github.com:stlbill/JobStatusReport.git`
- `git@github.com:stlbill/StepActivityReport.git`

**If Claude Code needs to create a GitHub repo itself:** provide a temporary classic PAT (github.com/settings/tokens, `repo` scope) inline — `GH_TOKEN="ghp_..." gh repo create ...` — and revoke it after.

**Custom domain:** Registered at Network Solutions.
1. Railway → Settings → Custom Domain → add `report.company.com`
2. Network Solutions DNS → CNAME: Name `report`, Points To Railway domain
3. Railway auto-provisions SSL

---

## UI / Styling Conventions

- **Color scheme:** Navy (`#1a2744` or similar) headers, gold (`#c9a84c` or similar) accents
- **Table implementation:** Real `<table>` with `table-layout: fixed`, pixel-based column widths on screen, separate hardcoded `%` widths in `@media print`
- **Column hiding:** `visibility: hidden` on `<td>` (never `display: none`) — Chrome removes `display:none` cells from column count, shifting colgroup slot mappings
- **Print:** `@page { size: letter landscape; margin: 0.4in; }` — use Chrome's built-in print dialog (System dialog ignores CSS page size)
- **Page numbers in print:** `@bottom-right { content: 'Sheet ' counter(page) ' of ' counter(pages); }` — works in Chrome/Edge, not Firefox
- **Sticky headers:** `thead th { position: sticky; top: 0; }` within the scroll container

---

## Folder Structure (target)

```
reports-platform\
├── CLAUDE.md                  ← this file (shared context, read this first)
├── shared\                    ← common middleware, CSS variables, auth boilerplate
├── job-status\                ← Job Status Report
│   ├── CLAUDE.md
│   ├── server.js
│   └── public\
├── work-order-history\        ← Work Order History
│   ├── CLAUDE.md
│   ├── server.js
│   └── public\
├── step-activity\             ← Step Activity Report (live on Railway)
│   ├── CLAUDE.md
│   ├── server.js
│   └── public\
└── [future-report]\
    ├── CLAUDE.md
    ├── server.js
    └── public\
```

When starting any new report, open this folder in Claude Code. The shared context above is automatically loaded. Each sub-project CLAUDE.md covers only what's unique to that report.
