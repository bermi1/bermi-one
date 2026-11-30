---
name: bermi-client-module
description: Customise Bermi One for a client or add a business module (like the spare parts module) — new business type, client setup script from their stock sheet, staff/owner screens, website support, SQL, testing and shipping. Use when asked to onboard a client, build or change a module, add a business type, or tailor Bermi One for one business.
---

# Bermi One: client work and modules

Bermi One is one app for many business types. A client is a business row whose
`type` picks its module. Build every client feature so **any** business of that
type can use it; customise one client with data (a setup script, settings), not
with code forks.

## Map of the code
| What | Where |
|---|---|
| Business types (picker, live/coming) | `app/src/lib/types.ts` → `BUSINESS_TYPES`, `BusinessSettings` |
| Data per module | `app/src/state/DataContext.tsx` (bar), `SalonContext.tsx` (barber), `PartsContext.tsx` (parts) |
| Routes, owner/staff gating, app paths | `app/src/App.tsx` (`APP_PATHS` = words that are app pages, not shop links), `app/src/lib/routeChunks.ts` |
| Navigation | `app/src/components/BottomNav.tsx`, `Sidebar.tsx`, Manage groups in `app/src/routes/Manage.tsx` |
| Spare parts screens | `app/src/routes/parts/*` — `Sell` (POS), `StockIn`, `PartsClose` (weekly close), `WeekReport`, `Catalogue`, `Suppliers`, `Customers`, `PartsReports`, `PartPicker` (shared tiles/filters) |
| Shared parts maths | `app/src/lib/parts.ts` (`leftOf`, `partLabel`, `stockInCompare`, `partIcon`, `parsePartsSheet`) |
| Public website `bermione.com/<slug>` | `app/src/routes/site/ShopSite.tsx` + `site.css`; owner card `app/src/components/SiteCard.tsx`; orders `app/src/routes/Orders.tsx`; link previews `api/site.js` (+ copy in `app/api/`) |
| SQL the owner runs | `supabase/manual/*.sql`; everything pending is also appended to `supabase/manual/run_all_pending.sql` |

## Roles (spare parts, the pattern for new modules)
- **Staff**: sell (POS) and record stock that arrived. Nothing else — no prices, catalogue, close, reports, suppliers, credit admin.
- **Owner**: prices, categories and items, suppliers, credit, the weekly stock close, reports, website.
- Gate in three places: nav items, routes in `App.tsx` (`owner ? <X/> : <Navigate to="/home" />`), and the server (RPC checks `businesses.owner_id = auth.uid()`; staff = `can_work_in(business_id)`).
- `useSettings().owner` is the UI flag.

## Stock rules (do not break)
- Left = opening + added (+ incoming while a close is frozen) − counter_sold.
- Stock changes only through security-definer RPCs (`parts_sell`, `parts_stock_in_add`, `parts_receive`, `parts_close_week`), never direct table updates from the app.
- Staff "arrived" raises stock; owner "sent" does not — it is compared at the weekly close.
- `parts_close_week` keeps a permanent per-part snapshot in `stock_sessions.counter_totals.rows/week`. Reports read the snapshot, never recompute old weeks.
- **Costs come from the client's own columns** (sheet / owner entry). Never derive cost. Never show cost or quantities on public pages.

## Add a module / business type — checklist
1. **SQL** `supabase/manual/<module>.sql`: idempotent (`if not exists`, `create or replace`, `drop policy if exists`), RLS policy `<table>_rw` using `can_work_in(business_id)`, stock/money changes in security-definer RPCs with `revoke … from public, anon` + `grant … to authenticated`. Append it as a new section of `run_all_pending.sql`. Add any new app page word to the reserved list in `parts_set_slug` **and** to `APP_PATHS`.
2. **Type**: add to `BUSINESS_TYPES` (`live: true`), extend `BusinessSettings` for its settings.
3. **Context** `app/src/state/<Module>Context.tsx` (load, RPC wrappers returning error codes), mount it beside `PartsProvider` in `App.tsx`.
4. **Screens** under `app/src/routes/<module>/`, lazy-loaded via `routeChunks.ts`; routes + nav + Manage group, gated by role.
5. **Website**: extend `shop_public` (what customers may see) and `ShopSite` (how it lists); ordering goes through `shop_order` (prices from the server).
6. **Words**: every string in English and Swahili (`sw ? '…' : '…'`). Fonts: Inter; weights 400–700 (no 800).

## Onboard a client (no code)
1. Client signs up at bermione.com with their own email (we cannot create logins: no service key).
2. Generate `supabase/manual/<client>_setup.sql` from their stock sheet using the app's own parser (run `parsePartsSheet` from `app/src/lib/parts.ts` with esbuild + `read-excel-file/node`), like `wakwetu_setup.sql`: finds the user by email, creates/reuses the business, sets slug + website on, inserts items (skips existing), ends with a check select.
3. Keep `WAKWETU-EMAIL-HERE`-style placeholders in the committed file. Give the owner a filled copy as a file — **never commit a client's email**.
4. Owner pastes it in Supabase → SQL Editor and runs it.

## Rules
- Supabase MCP has no permission: hand the owner SQL files to run; never run destructive SQL without their confirmation.
- Secrets (Payme, Briq SMS, Resend, AI key) live only in Supabase Vault — never in the repo, frontend or logs.
- Branch `stock-money-print`; push `git -c push.negotiate=true push -u origin stock-money-print`; the owner promotes in Vercel.
- Commit trailer:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and the session's `Claude-Session:` line.

## Test before shipping
- **SQL**: local Postgres 16 (`/usr/lib/postgresql/16/bin`, cluster under `/var/tmp/pgtest`, port 55432, run as `postgres`) with stubs for `auth.users`, `auth.uid()` (read `current_setting('test.uid')` to switch owner/staff), `profiles`, `businesses`, `products`, `stock_sessions`, `can_work_in`, `storage.*`. Run each file twice; test refusals (staff vs owner) and the numbers.
- **App**: `npx tsc -b --noEmit` and `npm run build` in `app/`; then an esbuild harness that swaps `lib/supabase` for an in-memory fake and drives real screens with Playwright (owner run, then a staff run with `localStorage['bermi:role:<uid>'] = 'staff'`). Screenshot phone (390 px) and desktop (1366 px).
- Tell the owner exactly which SQL file to run and what the last row should show.
