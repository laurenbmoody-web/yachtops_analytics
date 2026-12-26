# Cargo — project guidance for Claude

## Workflow rule — always land work on `main`

After completing a task and pushing the feature branch, **always get the work
onto `main`** (don't leave it sitting on the branch). Merges here go through a
PR, so: push the branch, then open and merge a PR into `main` unless the user
says otherwise.

Once the PR is merged, **resync the feature branch so it shows 0 ahead / 0
behind `main`** — don't leave the branch diverged. After a squash merge:
`git fetch origin main && git reset --hard origin/main && git push
--force-with-lease`, then confirm with `git rev-list --left-right --count
origin/main...HEAD` (expect `0  0`).

## Inventory rule — one location model (folder paths)

Inventory is organised by a **free-form, infinitely-nested folder tree** stored as
**materialized path strings**: `inventory_locations` rows and the `location` +
`sub_location` columns on `inventory_items` (`sub_location` = path joined by `' > '`).
Items pin to a folder by matching those strings — there is no folder-id FK. Provisioning
and Pantry mode both reference inventory via the `inventory_item_id` FK and this same path
model. **Read `location` + `sub_location` for "where is this item".**

Two things you must NOT conflate with it:
- **`l1..l4` taxonomy columns** (+ `taxonomyStorage.js`) are **DEPRECATED** — do not read
  or write them in new code (their only live job is the item-card category label).
- **`vessel_locations`** is the **physical deck-plan tree** (adjacency list via
  `parent_id`) for the GA/vessel map — a *different* concern from stock organisation.

Full detail and the "which model for which question" table: `docs/inventory-location-model.md`.

## Native app rule — the web app also runs inside iOS / Android (Capacitor)

The same build ships as the Cargo app (`ios/`, `android/`, `src/lib/native/`). Inside
it, `window.location.origin` is `capacitor://localhost` / `https://localhost`, so:
- **Any URL that leaves the device** (share/invite links, QR codes, auth `redirectTo`,
  email links) must use `publicOrigin()` from `src/lib/native/platform.js` — never
  `window.location.origin`.
- Downloads, `window.open`, `window.print` and relative `/api/` fetches are already
  handled globally by `src/lib/native/` — keep using the normal web patterns.
- No purchase / billing UI in the app (`isNative()` hides it).
- **Offline reads are automatic** (`src/lib/offline/`): every Supabase read is saved
  on the device and served when the link is down. RPCs are treated as reads only if
  named `get_* / fetch_* / list_* / is_* / my_*` — **never give a writing RPC one of
  those prefixes** (or add it to `WRITE_RPC` in `readCache.js`), or offline it would
  "succeed" from a stale copy.
- **Offline writes go through the outbox** (`src/lib/offline/queue.js`): for a
  workflow crew record at sea, write with `outbox.submit({ key, table, type, … ,
  label })` instead of calling `supabase.from(...)` directly — online it runs
  immediately (real errors still throw), offline it queues, shows in every read of
  that table, and syncs later. Types: `insert` (`row` with a device id from
  `newId()` in `lib/offline/ids.js`), `upsert` (`row`, `onConflict`), `update`
  (`patch`, `match`), `delete` (`match`), `upload` (Storage: `bucket`, `path`,
  `dataUrl` — decide the path on the device and store it on the row; queue the
  upload first), `rpc` (`fn`, `args`, `match` — never folded; only for server
  functions that skip a replayed op id; register how it shows on reads in
  `RPC_VIEW` in `overlay.js`). `returning: true` hands back the saved row online. `key` = table +
  row identity; edits of one row fold together while nothing else is queued after
  it, otherwise they queue in order. `lib/offline/rowWrites.js` has `insertRow` /
  `updateRow` / `updateWhere` helpers with the `{ data, error }` shape. References:
  hours of rest (`horWorkEntries.js`), jobs (`team-jobs-management/utils/jobWrites.js`),
  defects (`defectsStorage.js`), laundry (`laundryStorage.js`, `laundryPhotos.js`),
  inventory (`inventoryStorage.js`), provisioning (`provisioningStorage.js`).
  **Stock changes by a delta, never a new total**: use `adjustItemStock(itemId,
  delta, { loc, index, create })` (→ `adjust_inventory_stock`, idempotent per op id)
  for +/- and received stock, so offline counts from several phones add up.

Full detail: `docs/native-app.md`.

## Migrations rule — no clashing version timestamps

Two migration files sharing the same 14-digit version prefix break `supabase db
push` (it keys migrations by version). This happens constantly when two branches
cut a migration at the same timestamp. **Before pushing any new migration**, run:

```
ls supabase/migrations | grep -E '^[0-9]{14}_' | sed -E 's/_.*//' | sort | uniq -d
```

If it prints anything, bump your migration's 14-digit timestamp so it is unique
**and later than every existing file**, then update its `schema_migrations`
ledger row to match. Re-run the check after every `git reset --hard origin/main`
resync — a concurrent branch may have taken your timestamp. The
`migration-version-guard` CI workflow enforces this on PRs, but catch it locally
first. When you apply a migration via the Supabase MCP, also insert its ledger
row (`insert into supabase_migrations.schema_migrations (version, name) …`) so CI
skips it instead of re-running.

## UI rule — always build in the editorial (Cargo) design system

Any new or rebuilt UI (page, modal, drawer, widget, card) MUST use the editorial
system below — never the old boxed tailwind look (`bg-card border border-border
rounded-lg`, grey chips, `bg-red-100` badges, `27 Jun 2026` dates). If you touch
an old-styled surface, bring it up to this system.

**Palette**
- Navy ink (text/headings): `#1C1B3A`
- Terracotta accent (primary actions, selected, emphasis): `#C65A1A` (hover `#B14E16`)
- Muted text: `#8B8478` / `#6B7280`; faint: `#AEB4C2`
- Soft borders / hairlines: `#E5E7EB`, `#EEF0F4`, `#F0F1F5` — on page surfaces
  and on portaled modals/panels alike. (`#ECEAE3` used to be allowed here; it is
  beige and is now banned, see below.)
- Soft field bg: `#F8FAFC`; soft hover / inset: `#F1F5F9`
- **Page canvas: `#F8FAFC`** ("clean maritime white", cool) — this is the ONLY
  page background. Cards on it are `#FFFFFF` with a `#E5E7EB` border.

**NO BEIGE. Not anywhere, not at any size.** This is absolute and it is not
limited to page fills: no beige or cream on a chip, a pill, an avatar, an icon
badge, a field, a row hover, a focus ring or a panel. Banned values include
`#FAFAF8`, `#FBEFE9`, `#FAECE7`, `#F5F1EA`, `#F7F6F3`, `#F4F1EA`, `#FAF8F4`,
`#FFFDF9`, `#E6E2D8` and anything else that reads warm — they make the product
look like a different app. Earlier guidance allowed `#FBEFE9` as a "small accent
tint"; that is withdrawn.

Reach for instead: `#FFFFFF`, the cool greys `#F8FAFC` / `#F1F5F9` / `#EEF2F7`,
hairlines `#E5E7EB` / `#EEF0F4` / `#F0F1F5`, navy `#1C1B3A`. Terracotta `#C65A1A`
stays the accent, but as **text, border, or a solid fill with white text** — never
as a pale wash. For a focus ring use `rgba(198,90,26,0.14)`, which is terracotta
at low opacity rather than a beige swatch.

The whole tree has been swept — there is no beige left in `src/`, including
`EditorialPageShell` (which used to ground the body in cream `#F5F1EA`) and the
date picker's old sand tokens. Each of the ~160 hand-rolled beiges was converted
to a cool value **at the same lightness**, so every contrast relationship those
pages were built on still holds.

What was deliberately NOT swept, because it is not beige: pale reds (`#FEF2F2`,
`#FECACA`) for errors, pale ambers (`#FEF3C7`, `#FBEFD9`) for warnings, and
terracotta `#C65A1A` itself. Those are semantic, not decoration. The dividing
line is saturation — beige sits around 0.42 and below, the nearest amber at
0.76 — so if you are unsure whether a warm colour is beige, check its hue is in
30–70° and its saturation is under ~0.55.

**Type**
- Headings: `'DM Serif Display', 'DM Serif Text', Georgia, serif`
- Body/UI: `'Inter', system-ui, sans-serif`
- Section labels: tracked caps — `9px`, `font-weight:700`, `letter-spacing:1px`,
  `text-transform:uppercase`, color `#8B8478`. Mark optional/required inline
  (`required` in terracotta, `optional` in faint).

**Page headers — ALWAYS the canonical editorial pair, never a bespoke title.**
Every top-level page AND every drill-in sub-view (a folder, a person's wardrobe,
a tab that owns the viewport) leads with the same two elements — do NOT invent
`*-h1` / `*-eyebrow` / `*-title` classes for a page heading:
- **Meta strip**: `<p className="editorial-meta">` — a terracotta `●` dot, the
  section word, then `<span className="bar" />` separators between `<span
  className="muted">` context/quick-stat segments. E.g. `● HOUSEKEEPING | TODAY |
  3 IN THE WASH`, `● WARDROBE | CREW | 6 ISSUED`. Put live quick info here, not
  a repeat of the title.
- **Big serif headline**: `<h1 className="editorial-greeting">` in the shape
  `SUBJECT<span className="period">,</span> <em>state</em><span
  className="period">.</span>` — the subject renders UPPERCASE navy (`#1C1B3A`,
  the class transforms it), the `<em>` accent is terracotta italic (`#C65A1A`),
  and the comma/period `.period` spans are navy. E.g. `LAUNDRY, in motion.`,
  `WARDROBE, managed.`, `CREW, in uniform.`. Both classes live in
  `src/styles/editorial.css` — import it, don't reimplement.

**Shape & layout**
- No heavy boxed cards. Separate items with hairline rules (`border-bottom:1px
  solid #F0F1F5`) and whitespace — editorial sections, not boxed widgets.
- Panels/modals: radius `12–16px`, border `1px solid #E5E7EB`, soft shadow
  (`0 24px 60px -16px rgba(28,27,58,0.32)`).
- Pills are fully rounded (`border-radius:999px`) — tags, chips, statuses.
  Selected pill = filled terracotta, white text.
- **NO PILL CHIPS FOR FILTERS. Absolute, existing and new.** Filter options
  (priority, status, assignment, source, department, any facet picker) are a
  **checkbox list** — one option per row: an 18px rounded-square checkbox
  (`border:1.5px #CfD4Dc`, filled terracotta + white tick when selected), an
  optional colour swatch, then the label; row hover `#F6F8FB`. Never render a
  filter option as a rounded pill/chip, selected or not. Reference
  implementation: `.tj-fp-opt` / `.tj-fp-check` in
  `src/pages/team-jobs-management/team-jobs.css`. Pills remain fine for tags,
  statuses and view toggles — this ban is filters only.
- Inputs: soft field card, focus halo = `border-color:#C65A1A; box-shadow:0 0 0
  3px rgba(198,90,26,0.14)`.
- Primary button: terracotta fill, radius `10px`. Ghost: white, soft border.

**Conventions**
- Dates render `dd/mm/yyyy` (zero-padded). Not `27 Jun 2026`.
- New top-level pages render the Cargo `<Header />`
  (`src/components/navigation/Header.jsx`) and clear the fixed 64px nav
  (`padding-top: ~92px` or `min-height: calc(100vh - 64px)`).
- **Top-level pages are full-width** — the content wrap is `max-width: none;
  width: 100%` with horizontal padding (`~40px`), NOT a narrow centered column.
  Mirror `.lm-page` / `.lm-wrap` in `src/pages/laundry-management-dashboard/
  laundry.css` (canvas `#F8FAFC`, `padding: 26px 40px 80px`).
- Icons: use a real lucide icon that matches the concept (e.g. wardrobe →
  `Shirt`, not a `DoorClosed`). Unknown names silently fall back to `HelpCircle`.
- Portaled modals: scope styles under a short prefix class (the panel is outside
  the page tree). Co-locate a small `*.css` next to the component.

**Reference implementations to copy from**
- Modal: `src/pages/crew-management/components/StatusChangeModal.css` (`scm-*`)
- Modal: `src/pages/crew-profile/components/breach-notes.css` (`bn-*`)
- Page: `src/pages/month-end/` (`me-*`, collapsible compliance packs)
- Broader locked design notes: `docs/design-decisions.md`
