# People App — Specification

Personal app for keeping track of people you've met. It is built around a timeline and tags, so it can show how a relationship and a person's life change over time ("I met this person here but forgot their name", "it was their anniversary when we talked").

Owner: Adam Rollin. Target: Chrome / Edge on desktop (full feature set); works on phones and tablets in any modern browser (sync by export/import there).

---

## 1. Platform & architecture

- Vite + TypeScript + React, no backend. It is an installable PWA that works offline (`public/sw.js`, `manifest.webmanifest`).
- One in-memory `Database` (see `src/types.ts`) with immutable updates (`src/store.ts`), undo/redo (Ctrl+Z / Ctrl+Shift+Z, 100 steps; typing in one field is grouped into one step).
- Dates are stored as `YYYY-MM-DD` strings (day resolution). A birthday with an unknown year is stored as `--MM-DD`. A timeline item's `end` is `''` (single day), `'present'` or a date.

## 2. Data ownership, storage & sync — decision

The developer must never see or host the data. Chosen approach (**local-first + your own cloud drive**):

1. **Always:** saved automatically to this browser's IndexedDB (and `navigator.storage.persist()` is requested).
2. **Optional linked data file** (`*.people.json`, File System Access API, Chrome/Edge desktop). Every change is written to it about a second later. If the file sits in a OneDrive / Dropbox / iCloud Drive / Google Drive / Syncthing folder, each computer that opens the same file stays in sync. Before each write and whenever the app regains focus, the file is read and **merged**:
   - people merge per record by `updatedAt` (newest wins);
   - other records merge by id, and the copy saved most recently wins;
   - deletions are kept as tombstones (`deleted` map), so a deleted record never comes back.
3. **Export / import** a full JSON backup (merge or replace), plus a CSV of people. This is the path for phones, where browsers can't keep a linked file.

Why not a hosted cloud database? It would put the data on a server the developer runs, which goes against the brief. A personal cloud-drive file covers backup and multiple devices with zero infrastructure. Possible later step: wrap the same app with Capacitor/Tauri for native phone and desktop file access.

### Google Drive sync (round 5)

Works on phones and computers, unlike the linked file (Chrome/Edge on computers only).
- One JSON file, *People App data.json*, in the user's own Google Drive (found by an `appProperties` marker, so it can be renamed or moved). Scope `drive.file`: the app sees only files it created.
- Sign-in is Google's **redirect** flow (`response_type=token`), not a pop-up, so it works in an iPhone home-screen app. The token (1 hour) is kept in localStorage; when it has run out, the app renews it on start-up or when coming back after 5+ minutes away with a silent `prompt=none` round trip; if Google needs the user, the top bar shows **Sign in to sync**.
- Sync = read the file's `version`; if it changed, download and merge (same merge as the linked file), then upload if this device has anything Drive lacks (resumable upload, so photos/attachments are fine). Runs 3 s after edits, on returning to the app, when going to the background, when back online, and every 90 s while visible.
- A device with nothing but its own "you" entry takes the Drive copy as is (no duplicate "you" on a new phone). The welcome screen offers **Sync with Google Drive** for this.
- Only offered when the app is built with `VITE_GOOGLE_CLIENT_ID` (GitHub Actions variable `GOOGLE_CLIENT_ID`). Setup steps: SETUP.md.

## 3. Person entry

**You** — the first, mandatory entry at startup is the user's own (`Database.selfId`), since many relationships point to them. Older data without one gets a "Which entry is you?" prompt. Your entry can't be deleted, shows a "This is you" badge, is pinned to the top of the people list, and other entries linked to it show "Your Friend" etc.

**Entries are people or pets** (`kind`). A pet has a name, a kind of animal (`species`) and the same timeline, photo, birthday, links and files as a person.

**Header holds the contact info.** The page heading shows the name, then phones, emails, addresses (map links), birthday with age, place met and the **Met** checkbox. **✎ Edit** (or the E key, or right-click → Edit in the list) turns only the header into fields: names, title, birthday, place met, phones, emails and addresses, the things that rarely change. **✓ Done** returns to view mode. Everything below the header (tags and their dates, linked people, favorites, details, notes, files) is always editable, with no Edit needed.

**New entries take only a name.** Quick add and the first-run "who are you?" step ask for a first name (last name optional), then open the new contact in edit mode to fill in the rest.

Can be saved with only a first name. Fields:
- Title (Mr., Mrs., Dr., Professor… with suggestions), first / middle / last name, suffix (Jr., III…), nickname, maiden / former name
- **Met / not met** checkbox (an entry created from someone else's page starts as "not met"; Quick add has the choice)
- Photo (downscaled to a 480 px JPEG)
- Phones, emails, addresses (labelled, many of each; tel:/mailto: links)
- Birthday (with a "year unknown" option); the age is shown next to the birth date. A "birthday in N days" badge appears near the name
- Place met
- Favorites (label + value: food, color …)
- Custom fields (label + value)
- File attachments (stored inline as data URLs; warning above 15 MB)
- Notes
- Flag (⚑, a quick "follow up" marker)
- `createdAt` and `updatedAt` are tracked automatically and shown at the bottom. `updatedAt` also changes when the person's timeline or links change.
- Quick actions: Flag, "Contacted today" (moves or creates the *Last contacted* event). **Delete** is only offered in edit mode ("Delete this contact…", with confirmation) and in the sidebar's right-click menu. Family view is reached from the Linked people section.

## 4. Relationships

- Link to any other entry (or create a new one by typing a name), then choose a relationship: "Jane is John's **Daughter**". The reverse ("John is Jane's **Parent**") is filled in from the relationship type and can be edited or left blank for a one-way link. Both directions share a `pairId` and are deleted together.
- Typing a name that isn't found offers to create it on the spot. A first name alone also offers the current person's last name ("Mark" on Linda Duba's page → **Mark Duba**), plus an "It's a pet" option, and lists possible duplicates. A **Me** button links to your own entry.
- New relationship words are remembered, with a "family relationship?" checkbox. Defaults include Husband ↔ Wife, Fiancé(e), Grandmother/Grandfather and **Pet ↔ Owner**.
- **Dates on a link** ("since" / "through", same typed-date rules as tags, shared by both directions): click the relationship word on a linked person to set them, open the other person, or remove the link. The add-link form has optional dates too.
- Relationship types can be edited in Settings: name, what the other side is called, whether it's a family link, and the generation offset (−2…+2) used to lay out families.

## 5. Tags, locations, life events, flag, lanes

- A user-managed list of **tags** (with colours), **locations** and **life event types**. You can create them in Settings, or on the fly by typing a new name in the timeline editor or Quick add.
- Defaults: event types *First met, Last contacted, Engagement, Wedding, Child's birth, Adoption, Graduation, Divorce, Moved, New job, Retirement, Passed away*.
- **Tags on a person**: the contact's Tags section lists every tag on that person, each with **From / through** date fields (the end date is included, so "through" matches how the bar is drawn). A tag with a date is on the timeline; a tag without one isn't (there is no separate "show on timeline" switch any more). **+ another period** adds a second date range for the same tag (roommate in 2005, again in 2012). A blank "through" means still true. "+ another period" sits under the dates.
- **Typed dates**: date fields take what you know, nothing more specific than a year is required: `2007`, `06/2007`, `06/15/2007`, two-digit years (`6/15/07`), `Jun 2007` or `2007-06-15`. A leading `~` marks it approximate. Month or year dates fill to the start or end of that period. A 📅 button opens the browser's date picker. (Stored as tags-lane timeline items with start/end precision; an empty `start` = no dates yet.)
- **Lists were removed** (round 4) — tags do the same job. Only the **⚑ Flag** toggle remains. Any older custom lists are turned into (undated) tags on load. Search can **tag all results** at once.
- **Lanes**: defaults are *Life events*, *Tags* and *Location*. **+ Lane** on a timeline adds a custom lane (ideas: Jobs, Schools, Homes…) either to **that contact only** or to **every contact** (`Lane.personId`). Click a custom lane's name to rename it, change its scope or delete it; a • marks lanes that belong to one contact. A shared lane (custom, Location or Relationships) can be **removed from one contact** without affecting anyone else (`Lane.hiddenFor`); their entries on it are kept and come back if the lane is added again (+ Lane offers it). Life events and Tags can't be removed. Settings lists all lanes with their scope ("everyone but 2"); lanes can be reordered there.

## 6. Timeline (per person)

- Multi-lane, horizontal, day resolution. Each entry has a start date, then either a single day, "through present", or an end date. Each entry also has a tag, location, event type or free text, depending on its lane, plus a note.
- **Life events are always single days** (no end option; older ranged events were converted).
- **Approximate dates**: any date can be exact, month-only or year-only, and an entry can be marked approximate (shown with "~", dashed and faded).
- Zoom: Decades / Years / Months / Weeks / Days presets, +/−, **Fit** (the default when a person opens), and Ctrl + scroll around the cursor. **You can't zoom out past Fit** (the whole timeline filling the width); presets that would go further are disabled. Only visible ticks are rendered.
- **Relationships lane** (built in, drawn from links rather than stored entries): one bar per linked person or pet — "Mary Smith · Spouse · 2007–now", "🐾 Biscuit · Pet · 2019–now". A link shows when it has a "since" date; without one, children and pets start at their birthday and spouses at a Wedding date both share. A bar ends at the link's "through" date or when the other person / pet passed away. Pets are orange, family purple, others grey. Click a bar to change its dates; click empty space in the lane to link someone starting that year.
- **Two-row header**: the top row always shows the larger unit (decade / year / "Month Year"), and the label of the span at the left edge stays pinned in view, so the year and month are always visible when zoomed in.
- **Age row** (when the birthday is known): a ruler along the bar with a tick at each birthday and the age written at the tick (every 5 or 10 years when zoomed out). When zoomed in past a year, "age N" stays pinned at the left edge.
- **The timeline starts at the birthday** (marked with a cake with candles) — you can't scroll earlier. Exception: an entry dated before the birthday is still shown, so a typo can be found and fixed.
- **Tags lane**: one row per dated tag, labelled with the tag; each bar repeats the tag name and its dates ("Neighbor · 2005–2011"; years only when zoomed out). Clicking an empty spot in a tag row adds another period of that tag.
- Overlapping entries in a lane stack into extra rows. A long bar keeps its label in view while scrolling. Ongoing bars have a dashed end. Today is a red line.
- Switching Lanes → List → Lanes keeps the zoom and scroll position.
- Click an empty spot in a lane to add an entry on that date; click an entry to edit or delete it. A **List** toggle shows the same entries chronologically.

## 7. Search & totals

- Free text (all name parts, place met, notes, contact info, favorites, custom fields, attachment names, timeline text).
- Filters: tags, locations, life events, relationship types, flagged only, birthday month, photo yes/no, met / not met, people / pets.
- Date range applied to **timeline entries overlapping the range** (e.g. Tag = Neighbor, From 2007, To 2007 → "who did I tag as a neighbor in 2007?"), or to date added, date last edited, or date of birth. Accepts `2007`, `2007-06` or `2007-06-15`.
- Shows a **total count**, "count by" tag / location / last name, the timeline entries that made each person match, export of the results as CSV, and **Tag all results** (pick or type a tag).
- The people sidebar has a **search box** (🔍, matches names and any text, like Search): **Sort by** last name, first name, date added or last edited, with a direction toggle (A→Z / Z→A, Newest / Oldest first); both are remembered. Show everyone, people only, pets only, not met yet, or flagged. **Right-click** an entry for Open / Edit / Flag / Family view / Delete.

### Duplicate check
While adding (Quick add, and creating someone from Linked people), the app checks names in the background. It flags the same name, a one-letter typo, a nickname match or a maiden-name match, and links to the existing entry. Edit mode also warns when a name is changed to match someone else's.

## 8. Families

- Built by walking family-type relationships from a person, with generations assigned from each type's offset. Two people are enough for a family (e.g. a married couple).
- **Pets** linked to anyone in the family appear in a "Pets" row ("Golden retriever of Mary & John"). The family list shows "5 + 1 🐾".
- The tree shows generation rows. Partners sit side by side with a dashed line, and children hang from the middle of their parents' line. Other family links (siblings, cousins) are listed underneath.
- An index lists every family group (the most common last names, and the number of people). Click a card to centre on that person; double-click to open their page.

## 9. Home & shortcuts

- Home: upcoming birthdays (21 days), flagged people, recently edited.
- Upcoming wedding/engagement anniversaries (30 days) are shown as a badge on the person's page.
- Shortcuts: **N** quick add, **/** search, Ctrl+Z / Ctrl+Shift+Z undo / redo.
- Shortcut **E** toggles edit mode on a contact.
- Quick add: person or pet, first name (required), last name optional. Possible duplicates are shown as you type. **Add & open** creates the entry and opens it in edit mode.

## 10. Calendar

- A **Calendar** page shows recurring dates with **full names**: birthdays ("John Smith turns 49"), wedding and engagement anniversaries ("John & Mary Smith — 20th wedding anniversary", one entry for both spouses) and memorials (*Passed away*). Other life events with an exact day can be switched on.
- An anniversary first shows **one year after** the event (no "0th anniversary"); a birthday from the year of birth. The .ics export starts the yearly repeat at the first anniversary.
- **Navigation**: « » a year, ‹ › a month, month and year pickers, Today, ← / → keys (Shift for a year), and a **Year** view listing every month's occasions (click a month to open it).
- Filters per kind, a **Coming up** list for the next 60 days, and **Export to calendar (.ics)**: yearly repeating all-day events for a phone or desktop calendar (a one-time copy; export again after changes).
- Only exact-day dates appear (a year-only wedding has no day to repeat on).

---

## Phase status

### Phase 1 — done (Nov 2026)
- [x] Data model, IndexedDB autosave, undo/redo
- [x] Person page with every field in §3, photo, attachments
- [x] Relationships with automatic reverse links
- [x] Multi-lane timeline with zoom, add/edit/delete, list view
- [x] Tags, locations, event types, lists, custom lanes (Settings)
- [x] Quick add, sidebar filter and sort
- [x] Search with date ranges, totals, count-by, CSV export, bulk add to list
- [x] Families index and tree
- [x] Linked sync file with merge, JSON backup import/export, CSV export
- [x] PWA (installable, offline), responsive phone layout, dark mode
- [x] Sample data loader

### Round 2 — done (Dec 2026)
- [x] Contact view mode / edit mode (✎ Edit, E key, right-click → Edit)
- [x] Per-tag "show on timeline" checkbox with exact or approximate date ranges; one timeline row per tag
- [x] Create a new linked entry from Linked people, with the last name suggested ("Mark Duba")
- [x] Pets as entries (people ↔ pets links; Pets row in Families)
- [x] Duplicate-name check while adding
- [x] Your own entry: mandatory at first start, "which entry is you?" for existing data
- [x] Families with only two people (Husband/Wife etc. are now family types; existing data migrated)
- [x] Met / not met checkbox
- [x] Sidebar: right-click menu (Open / Edit / Flag / Family / Delete), sort by first or last name
- [x] Age shown next to the birth date; title (and suffix) fields
- [x] Life events are single-day only
- [x] Age row on the timeline; header keeps year and month in view; timeline starts at the birthday; cake marker; header no longer disappears after List → Lanes

### Round 3 — done (Dec 2026)
- [x] Quick add and the first "you" entry ask only for a name, then open the contact for editing
- [x] Tags: no "show on timeline" checkbox; a dated tag is on the timeline. Typed dates (a year is enough), "+ another period"
- [x] Contact info, birthday, place met and Met in the header; Edit only covers the header; tags, links, files etc. always editable; Family button removed from the header
- [x] Sidebar: "Sort by" label, date-added / last-edited sorts, direction toggle
- [x] Age shown as a ruler along the age row (no corner readout)
- [x] Tag name repeated on timeline bars
- [x] Calendar page for birthdays / anniversaries / memorials with .ics export
- [x] Lanes for one contact or for everyone
- [x] Fix: link-dialog placeholder no longer cut off ("Find or add someone…")
- [x] Fix: grammar "They are … / …and Linda is their …"

### Round 4 — done (Dec 2026)
- [x] Calendar: full names; anniversaries start one year after the date; year/month jumps, pickers, Year view, arrow keys; chips never spill out of their day
- [x] "People App" in the top bar, tab title and installed-app name
- [x] Timeline can't zoom out past the full width (ages stay readable)
- [x] Header edit fields reflow to the header's width (no running off the page when the window is narrow)
- [x] Sidebar "Filter people" → search box with a magnifying glass
- [x] Delete only in edit mode (and right-click menu)
- [x] "+ another period" under the dates; "to" → "through"
- [x] Remove a shared lane from one contact (kept for everyone else)
- [x] Relationships lane: links with dates, children and pets from birth, pets through passing; add links from the timeline
- [x] Lists removed (Flag stays; Search "Tag all results"; old lists become tags)

### Round 5 — done (Dec 2026)
- [x] Phone icons (PNG, maskable, iPhone home-screen icon) and install meta tags
- [x] GitHub Pages publishing workflow (needs Pages switched on — SETUP.md)
- [x] Google Drive sync for phones and computers (needs a Google client ID — SETUP.md)

### Round 6 — done (Dec 2026)
- [x] Phone layout: person header uses the full width (fields were squeezed to a few pixels when editing)
- [x] Timeline on phones: two-finger pinch to zoom (anchored under the fingers), one-finger drag to scroll; mouse drag-to-scroll on desktop; zoom presets hidden on phones
- [x] Keep-in-touch reminders are opt-in per person ("No reminders" by default; every 2 weeks / month / 3 months / 6 months / year). Due people show on Home ("Time to reach out"), in a strip above the phone people list, and as a badge on their page; "✓ Done" logs Last contacted today. Decision: opt-in cadence instead of an "acquaintance" checkbox, so marginal contacts never generate reminders.
- [x] Birth order without birthdays: siblings (shared parents or Brother/Sister/Sibling links) can be put in order oldest→youngest ("Birth order…" in Relationships and Families). Shows "Oldest of 3 siblings" badges, "· older / · younger" on sibling links, and orders family rows. Manual order wins over birthdays (a warning shows if they disagree).

### Ideas for next phases
- [ ] Import from phone contacts (vCard `.vcf`) and export vCard
- [ ] Reminders / notifications for birthdays and anniversaries (the .ics export covers most of this for now)
- [ ] Global timeline: "everyone tagged X over time" across people
- [ ] Optional end-to-end-encrypted sync file (password)
- [ ] Native wrappers (Capacitor for iOS/Android, Tauri for desktop) for file sync on phones
- [ ] Attachments stored as separate files next to the data file (keeps the JSON small)
