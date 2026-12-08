# ohmlot.com — web

Next.js (App Router) + TypeScript + Tailwind. Every page is statically generated at build time from the
collector's output in `../data`, read by `lib/data.ts`:

| File | Used for |
| --- | --- |
| `models.json` | The catalog: every robot, tracked or not |
| `model-id-changes.json` | Old → new model ids, so renamed robots keep their history |
| `prices/*.jsonl` | Daily snapshots: prices, stock, price-history charts, collection status, missing days |
| `events.jsonl` | The change feed (price, stock, discount, variant events) |
| `fcc/conditional-approvals.json` | FCC Covered List Conditional Approvals |

Price rows whose `flags` include `placeholder_price` are dropped in `lib/data.ts` and never rendered.

## Pages

| Route | What |
| --- | --- |
| `/` | Collection status card, recent changes, and the robot explorer (search, filters, sorting) across the whole catalog |
| `/robots/[id]` | Specs, latest price per seller/variant, price-history chart (+ table view), US regulatory status, sources, "Track this robot" signup |
| `/changes` | The full change feed, with observation-only events kept apart from real-world changes, plus the collector health check |
| `/fcc` | Client-side search over FCC IDs by model name, manufacturer, grantee code, or FCC ID, with Covered List status |
| `/unsubscribe` | One-click unsubscribe by token |

## Email signup (Supabase)

"Track this robot" and the footer alert form call `lib/subscribe.ts`, which goes only through the `subscribe()`
Postgres function in `../supabase/migrations/0001_subscribers.sql` (rate limiting lives there). `/unsubscribe`
calls `unsubscribe(token)`. The browser uses the public anon key, which can do nothing except execute those two
functions. See that migration file for the full reasoning.

The site needs `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Locally they go in `.env.local`
(see `.env.example`); on Vercel they go in the project's Environment Variables. Without them the forms answer
`not_configured`. If the project at that URL is gone, they answer "Something went wrong" to every visitor. The
daily workflow's keep-awake step probes the same URL and turns the run red when it can't reach it.

## Run locally

```bash
cd web
npm install
npm run dev        # http://localhost:3000
npm test           # also run daily by CI (daily.yml → site-data-check), against the real ../data
npm run build && npm start
```

`OHMLOT_DATA_DIR` overrides the data folder (default `../data`).

## Deploy to Vercel

The app lives in a subfolder and reads `../data`, so Vercel must build from the repo root with `web` as the
project's **Root Directory** (keep "Include files outside the root directory" on, which is the default).

Option A — Git integration (recommended): Vercel dashboard → Add New Project → import
`ohmlot-collector` → Root Directory `web` → Deploy. Every push to `main` (including the daily `snapshot` commits
from the collector) redeploys with fresh data.

Option B — CLI from the repo root:

```bash
vercel login
vercel link                     # create/select the project
vercel project ls               # then set Root Directory = web in the dashboard (Settings → General)
vercel --prod
```

Add both `www.ohmlot.com` and `ohmlot.com` under Settings → Domains, with **www as the primary** and the apex
redirecting to it (308). `SITE_URL` in `lib/site.ts` must match the primary domain: the sitemap, `robots.txt`
and every page's canonical tag are built from it.
