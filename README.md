# Remote Jobs Tracker

A static, zero-build browser dashboard for the live `https://remote-jobs.huycan19991999.workers.dev/jobs` Cloudflare Worker. It fetches the latest listings on load (and on demand), then lets you filter, sort, track, and export them. No build step, no server code, no secrets.

`remote_jobs_tracker.html` is the untouched design reference for this app. `system-status-hub`'s untouched `pulseboard_web_worker_status_dashboard.html` follows the same convention.

## Features

- Live fetch from the `/jobs` worker on load and via the **Refresh** button
- Loading, error, and empty states with retry
- 6 KPI cards (total, Vietnam, APAC, Worldwide, tracked/active, needs verification)
- Clickable source pills, search, region/status/verification filters, remote-only toggle
- Sort by newest, region (VN > APAC > WW), or company A–Z
- Table, Cards, and Kanban views with drag-and-drop status changes
- Detail drawer with tracking status, eligibility note, metadata, tags, and personal notes
- CSV export and Paste / Load JSON modal for custom datasets
- localStorage persistence for tracking, view, and theme
- Dark default theme with light/dark toggle

## File structure

| File | Purpose |
| --- | --- |
| `index.html` | Production app markup (Tailwind CDN + inline `tailwind.config`) |
| `styles.css` | Custom scrollbar and `.kanban-drag-over` styles |
| `app.js` | All app logic, live fetch, normalization, rendering, persistence |
| `.github/workflows/deploy-pages.yml` | GitHub Actions workflow that deploys the static site to Cloudflare Pages |
| `remote_jobs_tracker.html` | Untouched design reference |
| `README.md` | This documentation |
| `LICENSE` | License |

## API

Endpoint: `https://remote-jobs.huycan19991999.workers.dev/jobs`

- CORS: `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, OPTIONS`
- Preflight returns `204`; GET returns JSON with `cache-control: no-store`
- No API key, env var, or secret is required by the browser app.

Top-level response fields: `crawledAt`, `count`, `countsBySource`, `countsByRegion`, `sources[]`, `sourceStats[]` (`{ id, name, jobs }`), and `jobs[]`.

Job fields: `id`, `title`, `company`, `location`, `region` (`vietnam` | `apac` | `worldwide`), `regionConfidence` (`high` | `medium` | `low`), `needsVerification` (bool), `eligibilityNote`, `remote` (bool), `tags[]`, `url`, `publishedAt` (ISO string or null), `sources[]`.

The app normalizes the payload into the shape the dashboard expects, so missing optional fields receive sensible defaults.

## localStorage keys

- `worker_jobs_tracker_state_v1` — tracking status and notes per job
- `worker_jobs_tracker_theme_v1` — `dark` or `light`
- `worker_jobs_tracker_view_v1` — active view (`table`, `cards`, `kanban`)

## Local preview

From the `jobs-tracker/` directory:

```bash
python3 -m http.server 8080
```

Open <http://localhost:8080>.

## Deployment (Cloudflare Pages)

Deployment is automated by GitHub Actions in `.github/workflows/deploy-pages.yml`, matching the `my-newsboard` Pages workflow. On pushes to `main` that touch `index.html`, `styles.css`, or `app.js`, the workflow:

1. Creates the `hwe-jobs-tracker` Cloudflare Pages project if it is missing (`--production-branch=main`, safe to re-run).
2. Deploys the static repo root with `npx wrangler@3 pages deploy . --project-name=hwe-jobs-tracker` (no build step, Node.js 22).

Required GitHub repository secrets (`Settings → Secrets and variables → Actions → New repository secret`):

| Secret | Value / permission |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Account API token with **Cloudflare Pages — Edit** permission |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |

Cloudflare Pages project name: `hwe-jobs-tracker` (production branch `main`; live at `https://hwe-jobs-tracker.pages.dev`). No `wrangler.toml`, `_headers`, `_redirects`, build command, or other env vars/secrets are needed — like `my-newsboard`, the workflow deploys the static files directly. Never commit token or account values; the workflow references them only via `${{ secrets.* }}`.

## Validation

```bash
node --check app.js
git diff --check
```
