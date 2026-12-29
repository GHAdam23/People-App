# People App — Specification

Personal app for keeping track of people you've met. It is built around a timeline and tags, so it can show how a relationship and a person's life change over time ("I met this person here but forgot their name", "it was their anniversary when we talked").

Owner: Adam Rollin. Target: Chrome / Edge on desktop (full feature set); works on phones and tablets in any modern browser (sync by export/import there).

---

## 1. Platform & architecture

- Vite + TypeScript + React, no backend. It is an installable PWA that works offline (`public/sw.js`, `manifest.webmanifest`).
- One in-memory `Database` (see `src/types.ts`) with immutable updates (`src/store.ts`), undo/redo (Ctrl+Z / Ctrl+Shift+Z, 100 steps; typing in one field is grouped into one step).
- **Look (v2, Dec 2026)**: dark navy top bar, bright blue (#2563eb) for primary actions and the current page, with green (met, locations, age, "You") and orange (not met, flags, reminders, "Add several") accents; white rounded cards on a pale blue-grey background; serif greeting and page titles; initials circles in one of four colours per person. Dashboard opens with a greeting banner and coloured stat tiles.
- **Menus (v2)**: Dashboard · People · Families · Calendar · **Tags & types** (`#/lists`: tags, locations, timeline lanes & tag categories, life event types, favorites, relationship words). App **Settings** (`#/settings`, the ⚙ in the top bar) keeps sync, backups, import/export, appearance, address lookup and shortcuts.
- **Theme**: follows the computer's light / dark setting, or pick Light or Dark (the ◐ / ☀ / ☾ button in the top bar, or Settings → Appearance; per device, `src/theme.ts` switches the stylesheet's dark rules on or off).
- Dates are stored as `YYYY-MM-DD` strings (day resolution). A birthday with an unknown year is stored as `--MM-DD`. A timeline item's `end` is `''` (single day), `'present'` or a date.

## 2. Data ownership, storage & sync — decision

The developer must never see or host the data. Chosen approach (**local-first + your own cloud drive**):

1. **Always:** saved automatically to this browser's IndexedDB (and `navigator.storage.persist()` is requested).
2. **Optional linked data file** (`*.people.json`, File System Access API, Chrome/Edge desktop). Every change is written to it about a second later. If the file sits in a OneDrive / Dropbox / iCloud Drive / Google Drive / Syncthing folder, each computer that opens the same file stays in sync. Before each write and whenever the app regains focus, the file is read and **merged**:
   - people merge per record by `updatedAt` (newest wins);
   - other records merge by id, and the copy saved most recently wins;
   - deletions are kept as tombstones (`deleted` map), so a deleted record never comes back.
3. **Export / import** a full JSON backup (merge or replace), plus a CSV of people. This is the path for phones, where browsers can't keep a linked file.

4. **Address lookup (opt-in, off by default).** Typing an address suggests addresses already saved on other people (never leaves the device). Matching street addresses from the internet come only when switched on in Settings → Address lookup (per device) or asked for once via "Look up this address online". Only the typed address text is sent, after 5+ characters, without referrer or cookies, never to the developer. Two providers: **Photon** (`photon.komoot.io`, OpenStreetMap, no account; patchy house numbers in some neighborhoods) or **Geoapify** (`api.geoapify.com`, OpenStreetMap plus OpenAddresses' official address points, so far more house numbers; free key the user creates, 3,000 lookups a day). The key is kept on the device only (not in the data file or shares). Ruled out: Nominatim (usage policy forbids autocomplete); Google Places and Mapbox (paid / billing account, and their terms limit storing results).
5. **Save status**: the header shows "Saving…" while a change is on its way and "✓ Saved 2:14 PM" once it's written to the linked file (this browser: ~0.25 s after the last change; the file: ~1.2 s). The cloud drive app (iCloud, OneDrive…) uploads the file from there — the app can't see that step. Pending changes are written right away when the tab is hidden, and closing the tab before they're written asks for confirmation.

Why not a hosted cloud database? It would put the data on a server the developer runs, which goes against the brief. A personal cloud-drive file covers backup and multiple devices with zero infrastructure. Possible later step: wrap the same app with Capacitor/Tauri for native phone and desktop file access.

### Google Drive sync (round 5)

Works on phones and computers, unlike the linked file (Chrome/Edge on computers only).
- One JSON file, *People App data.json*, in the user's own Google Drive (found by an `appProperties` marker, so it can be renamed or moved). Scope `drive.file`: the app sees only files it created.
- Sign-in is Google's **redirect** flow (`response_type=token`), not a pop-up, so it works in an iPhone home-screen app. The token (1 hour) is kept in localStorage; when it has run out, the app renews it on start-up or when coming back after 5+ minutes away with a silent `prompt=none` round trip; if Google needs the user, the top bar shows **Sign in to sync**.
- Sync = read the file's `version`; if it changed, download and merge (same merge as the linked file), then upload if this device has anything Drive lacks (resumable upload, so photos/attachments are fine). Runs 3 s after edits, on returning to the app, when going to the background, when back online, and every 90 s while visible.
- A device with nothing but its own "you" entry takes the Drive copy as is (no duplicate "you" on a new phone). The welcome screen offers **Sync with Google Drive** for this.
- Only offered when the app is built with `VITE_GOOGLE_CLIENT_ID` (GitHub Actions variable `GOOGLE_CLIENT_ID`). Setup steps: SETUP.md.
## 2a. Sharing people

**Share people…** (Settings → Your data, right-click a person in the list, or the People filters) makes a small `*.people-share.json` with only what you tick: which people; phones/emails/addresses, birthday, photo, web links (on by default), favorites, more details, where you met them, notes, files (off by default); links between the chosen people; and which **timeline lanes** and **tags** go along. Flags and *Last contacted* never go. **Import shared people…** lists each person as *Add as a new entry* (starts as "Have not met"), *Merge into* an existing entry (pre-chosen for a same-name match; only fills in what's missing and adds timeline entries, tags and links) or *Skip*. Tags, locations and tag categories match by name (an older file's custom-lane entries become tags in a category of that name). One undo step, with an "Undo import" toast. `src/share.ts`.

## 3. Person entry

**You** — the first, mandatory entry at startup is the user's own (`Database.selfId`), since many relationships point to them. Older data without one gets a "Which entry is you?" prompt. Your entry can't be deleted, shows a "This is you" badge, is pinned to the top of the people list, and other entries linked to it show "Your Friend" etc.

**Photos**: click the photo to pick a file, **drag a picture onto it**, or copy a picture anywhere (right-click → Copy image) and press **Ctrl+V** on the contact's page (a toast offers Undo). Pictures dragged from another website are fetched when the site allows it; otherwise the app explains to copy and paste. Photos are shrunk to a 480 px thumbnail.

**Import contacts (vCard, .vcf)** — Settings → Your data. Reads iPhone / iCloud, Google Contacts, Outlook and Android exports on this device: names (N / FN, quoted-printable included), nickname, phones and emails with their labels (Apple's custom labels too), addresses, birthday (Apple's "no year" 1604 → month-day only), job title and company (as details), web / social links, notes and **embedded photos**. Photos that are only web links (Google's export) can't be read and are counted in a note. The import dialog matches same-name people (merge = fill in what's missing, photo included; optionally "use the contact's photo even if the entry already has one"), and offers "Add all the others as new" / "Only update people I already have" and "Show matches only". New entries from a vCard count as met. `src/vcard.ts` (wraps the contacts as a share file for the same import code).

**Entries are people or pets** (`kind`). A pet has a name, a kind of animal (`species`), a **breed** (`breed`, e.g. Yorkshire terrier; shown as "🐾 Dog · Yorkshire terrier", and in place of the kind in lists and the family tree) and the same timeline, photo, birthday, links and files as a person.

**Header holds the contact info.** The page heading shows the name, then phones, emails, addresses (map links), birthday with age, place met and the **Met** checkbox. **✎ Edit** (or the E key, or right-click → Edit in the list) turns only the header into fields: names, title, birthday, place met, phones, emails and addresses, the things that rarely change. **✓ Done** returns to view mode. Everything below the header (tags and their dates, linked people, favorites, details, notes, files) is always editable, with no Edit needed.

**New entries take only a name.** Quick add and the first-run "who are you?" step ask for a first name (last name optional), then open the new contact in edit mode to fill in the rest.

Can be saved with only a first name. Fields:
- Title (Mr., Mrs., Dr., Professor… with suggestions), first / middle / last name, suffix (Jr., III…), nickname
- **Previous names** (`Person.previousNames`, any number): each is a *Birth / maiden name*, *Earlier married name*, *Earlier legal name* or *Other earlier name*, with a first name (blank = same as now), last name and "used until" date. Shown under the name, oldest first: "born Jane Miller · formerly Jane Rollin (until Aug 1, 2025)". A name marked **private** (e.g. a name someone no longer wants used) is never shown or shared but still found by search and the duplicate check. Every previous last name counts in the duplicate check. The old single "maiden / former name" became the first previous name (migration v5).
- **Update name…** (next to "+ Add a previous name" in edit mode, or right-click in the list): type the name they go by now and why (got married, divorced / back to an earlier name, legal change, goes by a different name); the current name moves into Previous names with the change date (optional, can be kept private). **Replacing a middle name** keeps the old full name ("Kim Ann Eklund") as a previous name (`PreviousName.middleName`); adding a middle name where there was none doesn't. Typos are fixed in the name fields instead.
- **Merging entries**: "Merge with another entry…" (edit mode, the "merge" link next to a duplicate warning, or right-click → Merge with…). Possible matches (similar name, same birthday, same first name) are offered, or find any entry. Where both have a different value (name, birthday, photo, place met…) you pick which stays; everything else is combined, and timeline entries, tags, links (a second link to the same person folds into the first), lanes and files move over. The name that's no longer current can be kept as a previous name. One undo step, with an "Undo merge" toast.
- **Have met / Have not met**: a two-button switch in the header and in edit mode, so it's clear it can be changed (an entry created from someone else's page starts as "not met"; Quick add has the choice)
- Photo (downscaled to a 480 px JPEG)
- Phones, emails, addresses (labelled, many of each; tel:/mailto: links). Addresses suggest as you type (see §2 item 4).
- Birthday (with a "year unknown" option); the age is shown next to the birth date. A "birthday in N days" badge appears near the name
- Place met — picked from (and added to) the app's **list of locations**; existing places met were added to it (migration v4). When there's no *First met* life event yet, the header offers "+ put on timeline" (a First met event at that place). Family members don't need one: the sidebar shows "Family · your Aunt" under their name either way, and the header says "👪 Family" when no place is filled in.
- **Social & web links** (`Person.links`): "+ Add link", paste a URL (Enter or ✓ to finish); a saved link shows as a link and only becomes editable with its ✎ pencil. The site is recognised (Facebook, Instagram, Reddit, Spotify, LinkedIn, TikTok, YouTube, X…, otherwise the domain) and can be renamed; ↗ opens it. Searchable.
- Favorites (label + value). The kinds offered come from a **master list in Settings** (Food, Restaurant, Dessert, Candy / snack, Drink, Coffee order, Color, Flower, Music, Band / artist, Song, Book, Author, Movie, TV show, Podcast, Game, Activity, Hobby, Sport, Sports team, Place, Vacation spot, Holiday, Season, Animal, Store, Scent, Quote): add, rename (renames it on every contact), reorder, remove.
- Custom fields (label + value)
- File attachments (stored inline as data URLs; warning above 15 MB)
- Notes
- Flag (⚑, a quick "follow up" marker)
- `createdAt` and `updatedAt` are tracked automatically and shown at the bottom. `updatedAt` also changes when the person's timeline or links change.
- Quick actions: Flag, "Contacted today" (moves or creates the *Last contacted* event; "Last contacted …" shows only once there is one; no button for someone who has passed away).
- **Passed away**: someone with a *Passed away* life event shows "Passed away on Mar 1, 2019 at 89" in the header (no icon) and "passed away at 89" instead of a running age elsewhere (birthday field, family tree), no birthday countdown, and no birthday in the Dashboard's Coming up (the yearly memorial shows instead). Their age ruler stops at that date, Relationships-lane bars end then, and calendar birthdays after it read "would have turned 90". The timeline editor doesn't prompt for a description of a passing. **Remembering** (v2): the page of someone who has passed away is headed "Remembering Dorothy Olson, 1/5/1924 – 4/3/1986" (estimated dates with ~), with "Passed away at 62" beside the birthday. **Delete** is only offered in edit mode — at the **top**, above the name fields ("🗑 Delete this contact…", with confirmation, next to "Merge with another entry…") — and in the sidebar's right-click menu. Family view is reached from the Linked people section.

## 4. Relationships

- Link to any other entry (or create a new one by typing a name), then choose a relationship: "Jane is John's **Daughter**". The reverse ("John is Jane's **Parent**") is filled in from the relationship type and can be edited or left blank for a one-way link. Both directions share a `pairId` and are deleted together.
- Typing a name that isn't found offers to create it on the spot. A first name alone also offers the current person's last name ("Mark" on Linda Duba's page → **Mark Duba**), plus an "It's a pet" option, and lists possible duplicates. A **Me** button links to your own entry.
- New relationship words are remembered, with a "family relationship?" checkbox. It is ticked only for kinship words (parent, sibling, grandparent, aunt/uncle, cousin, in-laws, step-family, godparents, spouse/partner, pet), so Friend, Coworker, Roommate etc. never land in a family. A new kin word also gets its generation and reverse word automatically ("Grandson" → two generations down, reverse "Grandparent"). Defaults include Husband ↔ Wife, Fiancé(e), Grandmother/Grandfather, Grandson/Granddaughter, Aunt, Uncle, Niece, Nephew, in-laws, step-parents and **Pet ↔ Owner** (`src/kinship.ts` reads the words).
- **Suggested family links**: links that follow from existing ones are worked out and offered (Linked people section and the Families view): the child of my aunt is my cousin, a parent's sibling is an aunt/uncle, a parent's parent a grandparent, a parent's child a sibling, a sibling's child a niece/nephew, a spouse's parent a parent-in-law, and so on. Gendered words are used when the data says (how others refer to the person, or their title). **Add**, **Add all** (one undo step) or **Not right** (never suggested again; `Database.dismissedSuggestions`, merged as a union). Adding one can lead to the next (aunt → cousin).
- **Family you're born into starts at birth**: when linking a parent, child, sibling, grandparent, grandchild, aunt/uncle, niece/nephew or cousin, "since" fills in with the younger person's birthday (when known), with a note saying so. Type another date (an adoption) or clear it to override. Suggested links that are added get the same date. Undated links of these kinds are drawn from that birth on the timeline. Spouses, in-laws and step-family don't get one.
- **Dates on a link** ("since" / "through", same typed-date rules as tags, shared by both directions): click the relationship word on a linked person to set them, open the other person, or remove the link. The add-link form has optional dates too.
- Relationship types can be edited in Settings: name, what the other side is called, whether it's in the family view (**No / Family (lines) / Chosen family (no line)**), and the generation offset (−3…+3) used to lay out families.
- **Chosen family** (`RelationshipType.chosen`): someone close but not related — godparent / godchild (Godmother, Godson…), mentor / mentee, or the generic "Chosen family" — is shown in the family view in their generation, off to the side of that row with a dashed outline and **no connecting line**, labelled "Adam's Godchild". Their own relatives aren't pulled into the family, and they don't merge two families in the Families list. They count as family in the sidebar ("Family · your Godchild"). Defaults and migration v6 mark these words as chosen family (Mentor/Mentee −1/+1 by default; change in Settings).

## 5. Tags, locations, life events, flag, lanes

- A user-managed list of **tags** (with colours), **locations** and **life event types**. One tag / location per name: copies with the same name (e.g. created on two devices) are folded together on load and after a sync merge, and entries pointing at a copy are moved to the kept one. You can create them in Settings, or on the fly by typing a new name in the timeline editor or Quick add.
- Defaults: event types *First met, Last contacted, Engagement, Wedding, Marriage, Child's birth, Adoption, Graduation, Divorce, Moved, New job, Retirement, Passed away*. *Marriage* is the same as *Wedding* for anniversaries.
- **Removing a tag from a person** happens at once (no confirm box); a toast offers "Undo delete Roommate tag" for 8 seconds and puts it back with its dates.
- **Tag categories** (decided Dec 2026, replacing custom lanes): a tag can belong to a category such as *Employment*, *Schools* or *Churches* (`Tag.categoryId` → a `Lane` of kind `tags`). The timeline keeps **Life events, Location and Relationships** as the first three lanes; each category then gets its own lane on contacts who have one of its tags, and tags without a category go in the last lane (**Tags**, shown as "Other tags" once categories exist). Make a category with **+ Tag category** on a timeline or in Settings → Timeline lanes & tag categories (rename, reorder, delete — deleting keeps its tags, under Other tags). Pick a tag's category when adding it (a "No category / Employment…" box beside "Add a tag…"), in Settings → Tags (grouped by category), or by adding it from a category lane in the timeline editor. Tag entries are stored on the Tags lane; the lane they're drawn in follows the tag's category, so moving a tag moves all its bars. **Migration v6**: each old custom lane became a category, and each of its free-text entries became a tag in it with the same dates ("Analyst at Acme" under Jobs).
- **Tags on a person**: the contact's Tags section lists every tag on that person (grouped by category, alphabetically within; a tag just added is scrolled into view, lit up for a moment and its "From" date gets the cursor), each with **From / through** date fields (the end date is included, so "through" matches how the bar is drawn). A tag with a date is on the timeline; a tag without one isn't (there is no separate "show on timeline" switch any more). **+ another period** adds a second date range for the same tag (roommate in 2005, again in 2012). A blank "through" means still true. "+ another period" sits under the dates. A tag can't be added twice: typing one the person already has turns **Add** into **Show** (it lights up the existing one) with a note to use "+ another period". Typing a date into "Add a tag…" explains that dates go in the tag's From / through boxes. The date-format help shows only under the date being typed. **Enter walks forward**: tag name → From → through → back to "Add a tag…"; Enter in an empty date box jumps straight to the next tag.
- **Locations are tags too** (v2): every location on a contact's timeline is listed in their Tags section under **Locations** (📍 green chips) with the same From / through boxes; add one by choosing "📍 Location" in the box beside "Add a tag…". Dated ones are on the Location lane. The same box has **+ New category…** to make a tag category on the spot. A tag category gets its own timeline lane on a contact **only once one of its tags has a date** there; undated tags stay in the list only. Dates belong to the person, so two people can share the tag "St. Francis" with different years.
- **Typed dates**: date fields take what you know, nothing more specific than a year is required: `2007`, `06/2007`, `06/15/2007`, two-digit years (`6/15/07`), `Jun 2007` or `2007-06-15`. A leading `~` (or "about", "circa", or a trailing `?`) marks it approximate, for a year (`~2007`) or a month (`~06/2007`). Month or year dates fill to the start or end of that period. A 📅 button opens the browser's date picker. (Stored as tags-lane timeline items with start/end precision; an empty `start` = no dates yet.)
- **Lists were removed** (round 4) — tags do the same job. Only the **⚑ Flag** toggle remains. Any older custom lists are turned into (undated) tags on load. Search can **tag all results** at once.
- **Lanes** (v3.15): *Life events*, *Locations*, *Education* / *Employment* / *Groups* (once used), *Relationships*, then one lane per tag category the contact has tags in, then *Tags* / *Other tags*. Free-text custom lanes were replaced by tag categories (v6). Click a lane name to rename it; Location and Relationships can be **removed from one contact** (`Lane.hiddenFor`) and brought back from "+ Tag category". Settings lists all lanes and categories; they can be reordered there.

## 6. Timeline (per person)

- Multi-lane, horizontal, day resolution. Each entry has a start date, then either a single day, "through present", or an end date. Each entry also has a tag, location, event type or free text, depending on its lane, an optional **Description** and a note. Life-event dots are a neutral blue.
- **Life events are always single days** (no end option; older ranged events were converted).
- **Life events with someone else** (Wedding, Marriage, Engagement, Divorce, Child's birth, Adoption) ask who (optional; quick picks of spouses / children, or find / add someone), stored as `TimelineItem.withId` and shown on the bar ("Wedding · Sarah"). Saving: a wedding / engagement / divorce / adoption is added to the other person's timeline too; the two are linked if they weren't (Husband/Wife/Spouse, Fiancé(e), Ex-spouse, Son/Daughter ↔ Parent) and the link is dated from the event; a divorce ends an existing marriage link; a child's birth fills in the child's birthday when it's missing. After a **wedding or divorce** with someone, People App asks whether either person's last name changed (takes the partner's name, a hyphenated one, back to an earlier name, or typed); the old name is kept as a previous name, used until that date.
- **Approximate dates**: any date can be exact, month-only or year-only, and an entry can be marked approximate (shown with "~", dashed and faded). Every estimated date shown anywhere starts with ~ — both ends of a range ("~1996 – ~2007"), ages ("passed away at ~87") and the family tree ("1922 – ~2010").
- **Smart "When" box** (v2) in Add to timeline / Edit timeline entry, like a calendar app: type one date (`1/1/2002`, `June 15, 2007`), an estimate (`~5/2004`, `~1996`), or a range (`~1996-May 2007`, `May 2021 - 9/1/2025`, `2005 to 2011`, `2019 – now`, `since 2019`). A line under it says how it was read ("Range: ~1996 → May 2007"). A single date in a tag / location lane has "…and still true today" (on for new entries). Life events take one date only. `parseLooseRange` in `src/util.ts`.
- Zoom: Decades / Years / Months / Weeks / Days presets, +/−, **Fit** (the default when a person opens), and Ctrl + scroll around the cursor. **You can't zoom out past Fit** (the whole timeline filling the width); presets that would go further are disabled. Only visible ticks are rendered.
- **Relationships lane** (built in, drawn from links rather than stored entries): one bar per linked person or pet — "Mary Smith · Spouse · 2007–now", "🐾 Biscuit · Pet · 2019–now". A link shows when it has a "since" date and the two lives overlapped (a grandparent who passed away before the person was born has no bar); without one, children and pets start at their birthday and spouses at a Wedding date both share. A bar ends at the link's "through" date or when the other person / pet passed away. Pets are orange, family purple, others grey. Click a bar to change its dates; click empty space in the lane to link someone starting that year. An empty lane is tall enough for its hint text.
- **Two-row header**: the top row always shows the larger unit (decade / year / "Month Year"), and the label of the span at the left edge stays pinned in view, so the year and month are always visible when zoomed in. **Click anywhere on a decade, year or month band** (either row, not just its label) to snap-zoom so that period fills the view.
- **Age row** (when the birthday is known): a ruler along the bar with a tick at each birthday and the age written at the tick, every 1, 2, 5, 10, 20 or 25 years — whatever leaves room for the number (never clipped); zoomed out further, only the stripes show. When zoomed in past a year, "age N" stays pinned at the left edge.
- **The timeline starts at the birthday** (marked with a cake with candles) — you can't scroll earlier. Exception: an entry dated before the birthday is still shown, so a typo can be found and fixed.
- **Tags lanes** (each category, and Other tags): one row per dated tag, labelled with the tag; each bar repeats the tag name and its dates ("Neighbor · 2005–2011"; years only when zoomed out). Clicking an empty spot in a tag row adds another period of that tag.
- Overlapping entries in a lane stack into extra rows. A long bar keeps its label in view while scrolling. Ongoing bars have a dashed end. Today is a red line.
- Switching Lanes → List → Lanes keeps the zoom and scroll position.
- Click an empty spot in a lane to add an entry there — **without a date filled in** (you're rarely zoomed in to the exact day); the clicked year is shown as a hint ("year or date, e.g. 2015"). Click an entry to edit or delete it. A **List** toggle shows the same entries chronologically.

## 7. People list, filters & totals

Search was folded into the People page (Dec 2026): one list, one search box.
- The sidebar's **search box** matches names and any text; **⚲ Filters (n)** opens the filters in the main area (on a phone, as their own screen with "Show N people"); **Clear filters** resets them. The list on the left always shows whoever matches, and stays filtered while you open people (kept for the session). **F** (or /) jumps to the search box from anywhere. Old `#/search` links open the People filters.
- Free text (all name parts, place met, notes, contact info, favorites, custom fields, attachment names, timeline text).
- Filters: tags, locations, life events, relationship types, flagged only, birthday month, photo yes/no, met / not met, people / pets, living / remembered (passed away).
- Date range applied to **timeline entries overlapping the range** (e.g. Tag = Neighbor, From 2007, To 2007 → "who did I tag as a neighbor in 2007?"), or to date added, date last edited, or date of birth. Accepts `2007`, `2007-06` or `2007-06-15`.
- The filters panel (People page with no one open) shows a **total count** with a running tally of **met / not met yet** (people who passed away before you met are counted separately), "count by" tag / location / last name, the timeline entries that made each person match, export of the results as CSV, and **Tag all results** (pick or type a tag).
- The sidebar: **Sort by** last name, first name, date added or last edited, with a direction toggle (A→Z / Z→A, Newest / Oldest first); both are remembered. (The old "Show" menu is now the Type / Met / Flagged filters.) **Right-click** an entry for Open / Edit / Update name / Share / Flag / Family view / Merge / Delete. Sorted by date added or last edited, each entry shows that date (a time for today). The ○ "not met yet" mark is hidden for people who have passed away.
- **Typing a name to pick someone** (link a person, merge entries, "with" on a life event) shows matching people as you type — names starting with the letters first, with where you met them — arrow keys + Enter to pick. Inside dialogs the list pushes the dialog open rather than floating, so it's never hidden. Quick add lists everyone whose name starts the same as you type.

### Duplicate check
While adding (Quick add, and creating someone from Linked people), the app checks names in the background. It flags the same name, a one-letter typo, a nickname match or a maiden-name match, and links to the existing entry. Edit mode also warns when a name is changed to match someone else's.

### People grid / edit matrix (v3, replaces Bulk add)
**`src/components/PeopleGrid.tsx`** — computers (hidden on phones). Opens empty for adding (**+ Add several**, "Add several at once…" in Quick add) or with people already here: **Ctrl/⌘+click** or **Shift+click** names in the People list ("N selected · Edit in grid"), "▦ Edit these N in a grid" when the list is searched/filtered, and "▦ Edit in grid" on the Filters page.
- Rows: existing people plus new rows (one blank row always at the bottom; paste a list of names into a first-name box). Columns grouped under coloured headers: Name (first, last, nickname) · Birthday & contact (birthday `6/15/1980` or `6/15`, first phone, first email) · How you know them (place met, met) · Tags & locations (chip cells, as many as needed) · Notes. New rows can be a person or a pet.
- **Tick rows** (Shift+click for a range): an edit in any cell of a ticked row goes to every ticked row (a banner says so). Adding/removing a tag or location chip does the same.
- Cards above the grid: **Undo / Redo** (big orange Undo; Ctrl+Z / Ctrl+Y step through the grid's own edits while it's open), **Clear selection**, **Re-select previous**, Tick all; **Dates for tags & locations you add** (smart "When" box); **Link new rows to someone** ("each is your Coworker").
- Nothing is saved until **Save** — then one app undo step (`applyGrid` in actions.ts) with an Undo toast and confetti when people were added. Removing a tag/location in the grid removes its timeline entries; fine-tuning dates stays on each person's page.

### Contacts import (v3)
**`src/contactsImport.ts`, `src/components/ContactsImport.tsx`** — on the Dashboard ("⇩ Import contacts") and in Settings. Opening a `.vcf` through "Import shared people…" also lands here.
- Sources: vCard (`.vcf`), CSV (Google Contacts, Outlook, or any sheet with Name / First / Last / Phone / Email / Address / Birthday headers; tab-separated works too), and on **Android Chrome** "Pick from phone contacts" (Contact Picker API, multi-select). iPhone Safari can't read contacts (no API) — the dialog explains the iCloud vCard export instead. Nothing leaves the device.
- Review cards in a grid, filterable (All / New / New info / Differences / Duplicates). Each contact is matched by name (or nickname + last name); "Merge into X" can be switched to "Add as a separate new person".
  - **New person**: every detail listed and ticked.
  - **Has new info**: details not already here are highlighted green and ticked; matching ones show ✓.
  - **Differs — choose**: a single-value field (birthday, nickname, middle name, photo) that disagrees is highlighted orange, unticked ("keeping …"); tick to use the incoming one. Different notes are appended.
  - **Duplicate — skipped**: everything already here; unticked by default.
- "Bring in N" saves in one undo step.

## 8. Families

- Built by walking family-type relationships from a person, with generations assigned from each type's offset. Two people are enough for a family (e.g. a married couple).
- **Pets** linked to anyone in the family appear in a "Pets" row ("Golden retriever of Mary & John"). The family list shows "5 + 1 🐾".
- Generations come from each relationship word ("Grandson" = two down, so a grandmother linked only to you sits two rows up, even before she's linked to your parent).
- **Zoom** (v2): − / + / Fit / 100%, two-finger pinch on phones, Ctrl + scroll on computers. Phones open the tree fitted to the screen width.
- Cards show the relationship to the person in focus even without a direct link, worked out through the family ("Dorothy's Grandson" via her daughter), and life years for those who passed away ("1924 – 1986").
- The tree shows generation rows that never wrap (wide trees scroll sideways), ordered by a few up-and-down passes so children sit under their parents, partners side by side (dashed line) and siblings together (a dotted bracket when they don't share a drawn parent). Children hang from the middle of their parents' line. Other family links are listed underneath as sentences ("Wendy Eklund is Adam Rollin's Aunt"), followed by suggested links.
- **Families page** (v3): each family is a floating, semi-translucent **bubble** (faces, names, count). Clicking one opens its tree; the other families stay as small pills on the side (a scrolling row on phones) with "← All families". Generation labels are bold. Click a card to centre on that person; double-click to open their page.

## 8a. Circles (v3.8; v3.15 lanes)
- A place has a name, a **type** (built-in list + user-added types, `db.placeTypes`, shown A–Z), optional parent place, note, address, and for cities region and country.
- Time at a place = a timeline entry stored on `lane-locations` with `placeId`, `role`, `cohort` (class / graduating year, students only), optional `endLabel` and dates. It is drawn in Locations, Education, Employment or Groups by the place's type (`laneOfPlace`, `db.placeTypeKinds` for custom types).
- Connections are derived, never stored (`src/places.ts`): school — same cohort → Classmate (overlap not needed); overlap otherwise → Schoolmate; teacher ↔ student → Teacher / Student, other staff → Staff, staff ↔ staff → Coworker. A person can hold several roles at one place (separate entries); each kind of connection is kept. Workplace → Coworker; team → Teammate / Coach; church, club, group → fellow Member. Cities → none. Each has past / current.
- Circle pages (`#/circles`, `#/place/:id`) with an editable member grid and an add-people grid; per-row dates always editable.
- Tidy tool (`#/tidy`) converts old person-to-person links and place-like tags; dismissals are kept in `db.dismissedTidy`.

## 9. Dashboard & shortcuts

- **Dashboard** (the first page, `#/` — reached by clicking the People App logo; there is no separate tab; the People list is `#/people`): a greeting with a big search box (opens the People list filtered by it) and **+ Add someone**, then:
  - **At a glance**: people, met, not met yet, remembered (passed away), pets, families, added this month — each opens the People list with that filter ("remembered" uses the new **Living / Remembered** filter).
  - **+ Add several** next to + Add someone (also "Add several at once…" in Quick add) — opens the People grid (§7); **⇩ Import contacts** beside it.
  - **Coming up** (30 days): birthdays ("turns 41"), wedding / engagement anniversaries and memorials, with "today" / "tomorrow" / days to go; link to the Calendar.
  - **On this day**: things from past years on today's date — life events ("You met Jane (at the lake) — 7 years ago"), tags and moves that started, links that began, people you added — plus "later this week, in past years". Exact-day dates only.
  - **Finish these entries**: people missing a birthday, a photo, a place met (not family), or any phone / email — pick one to see who.
  - **Reach out**: flagged people, and people whose *Last contacted* is more than 3 months ago (oldest first).
  - **Recently added** and **recently edited**, with dates.
- Upcoming wedding/engagement anniversaries (30 days) are shown as a badge on the person's page.
- Shortcuts: **Q** (or N) quick add, **F** (or /) search box, Ctrl+Z / Ctrl+Shift+Z undo / redo.
- Shortcut **E** toggles edit mode on a contact.
- Quick add: person or pet, first name (required), last name optional. Possible duplicates are shown as you type. **Add & open** creates the entry and opens it in edit mode.

## 10. Calendar

- A **Calendar** page shows recurring dates with **full names**: birthdays ("John Smith turns 49"), wedding and engagement anniversaries ("John & Mary Smith — 20th wedding anniversary", one entry for both spouses) and memorials (*Passed away*). A Wedding / Marriage on one spouse's timeline counts for the couple (the linked spouse is added), and a Husband / Wife / Spouse link with an exact "since" day is a wedding date too.
- **Life events** show on the day they happened ("John & Mary Smith — Wedding", "Adam Rollin — Graduation", "John Smith is born"), each with an icon. Yearly reminders of other life events (moves, graduations…) can be switched on ("Other yearly events").
- An anniversary first shows **one year after** the event (no "0th anniversary"); a birthday from the year of birth. The .ics export starts the yearly repeat at the first anniversary.
- **Navigation**: « » a year, ‹ › a month, month and year pickers (years listed oldest first, future years further down), Today, ← / → keys (Shift for a year), and a **Year** view listing every month's occasions (click a month to open it).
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

### Phase 2 — started (Dec 2026)
- [x] Calendar: *Marriage* life event (= Wedding) with anniversaries; spouse links with a date make anniversaries; life events shown on the day they happened; year picker oldest → newest
- [x] Timeline: click a decade / year / month to snap-zoom to it; Relationships / Tags lane hints no longer cut off; age ruler numbers spaced to fit (hidden when too crowded)
- [x] Tags: a new tag is scrolled to, highlighted and focused; duplicates blocked with a "Show" button; dates typed in "Add a tag…" explained; date help only while typing a date; approximate months (`~06/2007`, `6/2007?`)
- [x] Families: generations from the relationship word (custom "Grandson" etc. fixed by migration v3); only kinship words are family (old "family?" ticks on non-kin words cleared); tree rows ordered under parents, no wrapping; sibling brackets; suggested family links (aunt's child → cousin, etc.)

### Phase 2 — revision 2 (Dec 2026)
- [x] Born-into family links get "since" = the younger person's birth (overridable, e.g. adoption)
- [x] Met / Not met yet switch
- [x] Shortcuts Q (quick add) and F (search)
- [x] Passed away: age frozen ("died at 85"), age ruler and link bars stop, "would have turned" on the calendar; no description prompt; "Detail" → "Description"
- [x] Family members: no place met; "Family · your Aunt" in the sidebar
- [x] Life-event dots blue instead of red
- [x] Email / phone labels ("Personal") no longer cut off
- [x] "No contact logged" hidden
- [x] Whole timeline header bands clickable for snap-zoom
- [x] Clearer date help under tag dates ("year or date" placeholder)

### Phase 2 — revision 3 (Dec 2026)
- [x] "Have met / Have not met"; "Passed away on (date) at (age)" with no candle icons (also on the calendar); place met editable for family
- [x] Share selected people (choose fields, lanes and tags) and import them (add / merge / skip)
- [x] Social & web links section
- [x] Tag removal without a confirm box, with an Undo toast
- [x] Life events with someone else link that person (wedding, engagement, divorce, child's birth, adoption)
- [x] Place met uses and fills the locations list; "+ put on timeline" as a First met event

### Phase 2 — revision 4 (Dec 2026)
- [x] Merge two entries (e.g. maiden-name and married-name entries)
- [x] Web links locked until the ✎ pencil is clicked
- [x] Clicking a lane no longer fills in a date (the year is a hint)
- [x] Wedding / divorce asks about name changes
- [x] No duplicate locations (or tags) with the same name
- [x] Any number of previous names (birth / maiden, earlier married, earlier legal; private option)
- [x] Favorites master list in Settings

### Phase 2 — revision 5 (Dec 2026)
- [x] Met / not met tally in Search results
- [x] Predictive list of matching people while typing a name (merge, link, life event "with", Quick add); arrow-key navigation
- [x] No "not met" circle for people who have passed away
- [x] Timeline add dialog: date hint no longer cut off ("e.g. 2015")
- [x] Address suggestions: saved addresses always; online street addresses opt-in (Photon / OpenStreetMap)
- [x] "Update name…" dialog (current name moves into Previous names)
- [x] Date added / last edited shown next to each person when sorting by those

### Phase 2 — revision 6 (Dec 2026)
- [x] Photos: drag a picture onto the photo, or paste one (Ctrl+V)
- [x] Import contacts from a vCard (.vcf) file, photos included (iPhone / iCloud, Google, Outlook)
- [x] "✓ Saved 2:14 PM" / "Saving…" in the header; warning before closing with unsaved changes
- [x] Light / Dark / match-computer theme
- [x] Search folded into the People list (Filters); new **Dashboard** landing page (at a glance, coming up, on this day, finish these entries, reach out, recent)
- [x] Tags: Enter in an empty date goes straight to the next tag
- [x] Tag categories replace custom lanes (Life events, Location, Relationships first; one lane per category)
- [x] Address lookup: Geoapify option (more house numbers) alongside Photon
- [x] Replacing a middle name keeps the old name as a previous name
- [x] Chosen family (godchild, mentee…) in the family view: their generation, off to the side, no line
### Round 5 — done (Dec 2026)
- [x] Phone icons (PNG, maskable, iPhone home-screen icon) and install meta tags
- [x] GitHub Pages publishing workflow (needs Pages switched on — SETUP.md)
- [x] Google Drive sync for phones and computers (needs a Google client ID — SETUP.md)

### Round 6 — done (Dec 2026)
- [x] Phone layout: person header uses the full width (fields were squeezed to a few pixels when editing)
- [x] Timeline on phones: two-finger pinch to zoom (anchored under the fingers), one-finger drag to scroll; mouse drag-to-scroll on desktop; zoom presets hidden on phones
- [x] Keep-in-touch reminders are opt-in per person ("No reminders" by default; every 2 weeks / month / 3 months / 6 months / year). Due people show on Home ("Time to reach out"), in a strip above the phone people list, and as a badge on their page; "✓ Done" logs Last contacted today. Decision: opt-in cadence instead of an "acquaintance" checkbox, so marginal contacts never generate reminders.
- [x] Birth order without birthdays: siblings (shared parents or Brother/Sister/Sibling links) can be put in order oldest→youngest ("Birth order…" in Relationships and Families). Shows "Oldest of 3 siblings" badges, "· older / · younger" on sibling links, and orders family rows. Manual order wins over birthdays (a warning shows if they disagree).

### Merge of the two threads — done (Dec 2026)
Phase 2 (revisions 1–6) was built on a branch alongside rounds 5–6 and never merged; both are now combined.
- [x] Dashboard's "Reach out" card uses the opt-in keep-in-touch list (plus Flagged) instead of "everyone not contacted for 3 months"
- [x] Birth order feeds the Phase 2 family-tree layout (siblings under the same parents oldest → youngest) and the card subtitles
- [x] Sibling detection uses the kinship words (Mom, Half-brother… count; step-, in-law and chosen family don't)
- [x] Keep-in-touch reminders and "Contacted today" are hidden for people who have passed away
- [x] Sync badge: Google Drive status when Drive is on, otherwise "✓ Saved 2:14 PM" for a linked file
- [x] Phones: Dashboard layout fixed (search box, cards one column); Settings tables scroll sideways with typeable boxes
- [x] Timeline: dragging on the decade/year header scrolls; a plain click still snap-zooms

### Version 2 revisions — done (Dec 2026)
- [x] Phones: "← All people" stays pinned at the top while a contact scrolls
- [x] Delete (and Merge) at the top of edit mode, above the name fields, on computers and phones
- [x] Pets: Breed field
- [x] Estimated dates shown with ~ everywhere (ranges, ages, family tree "1922 – ~2010")
- [x] Family tree: relationships of people who passed away still show; cards name the relationship to the focus even without a direct link (worked out through the family)
- [x] Family tree zoom: −/+/Fit, pinch, Ctrl + scroll; phones start fitted to the width
- [x] Bulk add with shared tags, locations, dates, place met, met and a link
- [x] Friendlier look: navy bar, blue with green and orange pops, colour tiles, serif greeting; dark mode to match
- [x] Menus: "Tags & types" page separate from app Settings (⚙)
- [x] Keep-in-touch: a new reminder counts from when it's switched on (`Person.keepInTouchSince`), not from when the entry was added — "every 2 weeks" set today is due in 14 days. Older reminders count from the entry's last edit (migration on load). A logged *Last contacted* still counts from that contact.
- [x] Smart "When" box for timeline entries (single, estimated, range)
- [x] Relationships lane: no bar when there was no time together (passed before the other was born)
- [x] Tags ↔ timeline: locations listed as tags; a category's lane appears once one of its tags has a date; "+ New category…" beside "Add a tag…"
- [x] Dashboard: "remembered" opens the People list filtered to those who passed away; their pages read "Remembering Name, born – died"

### Version 3 — done (Dec 2026)
Design
- [x] Type: **Nunito** (rounded sans, bundled via `@fontsource-variable/nunito`, works offline) for the logo, headings and greeting — no serif anywhere
- [x] New logo: a white **P** whose bowl is a smiling face, with an orange P beside it (two people) and a green dot; PNG icons regenerated
- [x] Whimsical colour icons (`src/components/icons.tsx`: cake, family, bell, pin, phone, mail, handshake, paw, ring, star, flower) replace emoji on contact pages; "Family" glows green
- [x] The dashboard gradient sits behind every person's header
- [x] Timeline: rounded frame with depth, gradient bars with soft shadows, glowing dots, orange "today" line, tinted lanes
- [x] Families as bubbles (see §8); bold generation labels
- [x] Animated rainbow border on the search boxes while focused and around Quick add; a short **confetti** burst when people are added (Quick add, grid, contacts import, creating from Linked people). Both respect "reduce motion".
- [x] Field hints (placeholders) are a lighter grey than typed text
- [x] No separate Dashboard tab — the People App logo is the way home
Functionality
- [x] People grid / edit matrix (see §7)
- [x] Contacts import with review cards (see §7)
Miscellaneous
- [x] "Passed away" can be added with **no date** ("Great-grandpa Norman"): shows "passed away, date unknown", ✿ in the list, "remembered" instead of an age
- [x] **Trash**: deleted people (with their timeline and links) are kept 30 days (7 / 30 / 90 / 365 in Settings); restore or empty from the People list footer or Settings
- [x] Renaming a tag, location, life event or relationship word in Tags & types updates everyone who has it (renaming to an existing name offers to combine)
- [x] Adding an address offers to put its city/state on the timeline as a location ("Add Duluth, MN to Kim's locations?"), asked once per city

### Version 3.1 — done (Dec 2026)
- [x] Settings → sync file: **📂 Show its folder** opens the computer's file window inside the data file's folder, where the full path shows (browsers never give web pages the path itself), plus a "Where it lives" note you can type (kept on this device)
- [x] Opening another contact starts at the top of their page
- [x] Pets in the people list: breed and kind ("Yorkshire Terrier Dog")
- [x] Dashboard search box gets a full row so its hint isn't cut off
- [x] Logo: taller white P with the eyes centred in its round part; the small orange P is mirrored, with the green dot as its nose
- [x] Renaming a location in Tags & types also updates "Place met" on everyone (and "First met" event text) with that name
- [x] People list: the selection bar always has its room (a hint when nothing's picked), so the list doesn't jump; **⇩ Export** the picked people as Contacts (.vcf, vCard 3.0 — pets left out), Excel (.xlsx, bold frozen header) or CSV (`src/exporters.ts`)
- [x] Grid: Person / Pet are two buttons, the chosen one outlined; tag, location and place-met cells suggest existing names as you type (↑/↓, Enter); Ctrl+click / Shift+click anywhere on a row ticks it, like the people list
- [x] Grid: "Link new rows to someone" adds an **"Is your…"** column next to the names, one relationship per row (Mother, Brother, Daughter…), with the card's word as the default; the other side is filled in automatically and known words keep their spelling
- [x] Families: an open tree no longer shows the family list — a larger "← Back to all families" button instead; trees wider than the page open centred on the person in focus

### Version 3.2 — done (Dec 2026)
- [x] Sync badge shows when it last synced or saved ("Synced 5 min ago", "Saved 2:14 PM"), full time on hover
- [x] Dashboard counts add up: met + not met yet + remembered = people; pets counted on their own; "added this month" counts people only
- [x] Settings → Appearance & list: **hide people who passed away** from the people list (a note says how many are hidden, with "show them")
- [x] Dashboard cards are all the same height and scroll inside, so rows line up
- [x] A clear **✕ Clear search** button in the people list and on the search page
- [x] Tags & types: locations sorted A–Z; clicking any tag, location, life event, favorite or relationship word opens the people list filtered by it; ✎ on the right renames it
- [x] Deleting a tag or location removes it from every record (timeline items, "Place met", "First met" text); orphaned timeline items are cleaned on load and sync
- [x] Location counts include people whose "Place met" is that location
- [x] Favorites: a new row starts with an empty label (placeholder suggests food, movie…) instead of "Food"
- [x] Import: duplicate phones, emails, links and addresses inside one contact are merged; the name can be edited right on the review card
- [x] **Added together**: each import or grid save of several people is kept as a group for 60 days on the dashboard — open it in the grid to fill in details, or forget the group
- [x] Grid keys: Enter goes to the first name of the next row; ↑/↓ move between rows, ←/→ move between cells at the start/end of the text, and the cell is ready for typing

### Version 3.3 — done (Dec 2026)
- [x] Export button arrow points up (⇧ Export)
- [x] Picking several people in the list (Ctrl/Shift+click) shows **"N people selected"** in the main pane — faces, Edit them in a grid, Export, Clear selection, × to drop one — instead of the first person's page; a plain click goes back to one person
- [x] Editing a contact: **✓ Done editing** sits on the far right of its row; Birthday, Place met and Met in person line up at the top
- [x] Every "Place met" is added to the Locations list on each load (older records and ones synced from another device too)
- [x] Filters and searches include **you** when you match (a location's count and its filtered list agree)
- [x] Family suggestions ask the usual-but-not-always links as questions: *Is Julie also your Mother?* (a parent's spouse — Yes / Stepmother / No), *Is Ann your Wife?* (the other parent of your child — Yes / Partner / Ex-wife / No), *Is Lily Bob's Daughter?* (a spouse's child — Yes / Stepdaughter / No); questions come first, sure links after
- [x] New logo: three simple smiling shapes — a big blue circle, an orange rounded square and a small green arch — on a white tile; PNG icons regenerated
- [x] **Family tree with sides**: father's side on the left in blue, mother's side on the right in red, you with your siblings and children in teal in the middle, a partner's family in purple; a colour key names each side ("Tom's side — your father's"). Cards are upright (photo, name, relationship in the side's colour, age / years); parent-child lines are square "bus" lines in the side's colour, each family on its own track; the father and mother stand together in the middle, and in-laws stand on the outside of the sibling they married

### Version 3.4 — done (Dec 2026)
- [x] Family tree sides: blood ties count before marriage (an aunt stays on her sister's side even when also linked to her brother-in-law); people reached only through someone already placed join that side; people linked only to you (e.g. "Janet is Adam's Grandmother" with no link to his mother) go to the side whose surnames they share, maiden names included, or show grey as **side not known yet**
- [x] Tree cards: text wraps instead of overflowing; on your own tree the card says just "Grandmother" (others: "Julie's Mother"); couples stand close with more room between one couple and the next
- [x] Generation labels sit just above each row's first card
- [x] Lines: dashed sister/brother brackets run close to the cards, parent lines on their own tracks higher up, so they no longer share a route
- [x] Legend: the side colours, plus what the lines mean (parent to child, married / partners, brothers & sisters with no parents linked, dashed card = pet or chosen family)
- [x] **She / He / Not set** for each person (edit mode, "Refer to them as"). Family words follow it (typing "Sibling" for a she saves "Sister"); choosing it corrects existing links that used the other word. Without it, a gender is read from links only when they all agree
- [x] Suggestions for someone whose gender isn't known offer both words (Sister / Brother), and the choice is remembered
- [x] No more "your mother is your cousin's aunt": a cousin's parent isn't assumed to be an aunt or uncle (cousins are often 2nd or 3rd cousins)
- [x] Clicking someone in the tree shows the family **from their point of view** (labels, generations and sides become theirs; heading "Family from Julie's point of view"). The clicked card stays where you clicked it, the others glide to their new places and the lines fade back in; **← Back to your view** returns to your own tree. (Replaces "click to centre", which never actually centred anyone.)
- [x] New questions: "Is Janet Julie's Mother? (Janet is your Grandmother)" — Yes / Mother-in-law / No — and the same for aunts and uncles (Yes / Sister-in-law / No); the reason in brackets names the link it came from; a sure link replaces a question about the same pair

### Version 3.5 — done (Dec 2026)
- [x] Family tree: more height between parallel horizontal lines (each family's track up to 14px apart); generation labels sit to the left of each row's first card, centred on it, never across a line; "Fit" leaves room for them
- [x] Pets: "Is Rex Sara's Pet too? (Rex is your Pet)" — a pet of your spouse or partner is suggested as theirs
- [x] Timeline: someone who passed away with no date no longer has relationship bars running to today — the bar stops at the last date known for them, faded, labelled "until ? (passed away, date not known)"
- [x] Search knows family words: "family", "relative", "mom", "dad", "grandma", "aunt", "cousin", "in-law", "sister"… find the people who are that to you (linked directly or worked out through the family)
- [x] People list and results show the worked-out relationship too ("Family · your Grandmother" via your mother)
- [x] Families page: pastel bubbles; a family with several surnames is shown as one group of bubbles, one per **branch** (birth surname — a recorded maiden name puts someone with the family they were born into), a ring between branches joined by marriage, a dot where they're related by birth; each bubble opens the tree at that branch's oldest member. Family names come from these branches ("Rollin · Eklund · Olson")
- [x] Softer "Family" glow on contact pages
- [x] **Find people** page restructured: filters run across the top in a compact block (tags, locations, life events, relationship; dates and birthday month; Met / Show / Living / Photo as quick toggles; Flagged), and the results fill the page below as cards — name, relationship or place met, tags and why they matched — with Edit in grid, Export, Share, Tag all and Count by above them

### Version 3.6 — done (Dec 2026)
- [x] **Linked people & pets** sorted by closeness: spouse / partner, parents, children, siblings, pets, grandparents and grandchildren, step-family, aunts / uncles / nieces / nephews, cousins, in-laws, ex-spouses, godparents, then other family by choice and non-family links (a pet's owners come first on the pet's page)
- [x] Family tree sides: someone already placed on a side is never re-coloured by a later pass (an uncle by marriage linked to you as "Uncle" stays on his own side). Someone who married into your own line stays teal, but their brothers, sisters and parents don't — they get their own colour, **"…family's in-laws"** (amber)
- [x] Point of view heading uses the full name ("Family from Elizabeth Rollin's point of view"); when two people share a full name the birth year is added ("Elizabeth Rollin (b. 1948)"). Cards and the legend use the first name unless someone else in the family shares it, then the full name
- [x] **Families page rebuilt as households**: each family is one card; inside it a bubble per **household** — a couple (married, partners, or divorced / separated, shown dashed with ×) or a single parent — named by both partners' family names ("Rollin · Eklund", "Courtier · Rollin": the kept surname first, then the married-in partner's birth surname), with the partners, their children and pets. Rows go by generation and a line runs from the household each partner grew up in to the one they started, so the Rollin–Eklund and Rollin–Courtier marriages are visible as lines. Someone married twice has both households side by side. Children with only one parent linked go to that parent's only marriage, or a single-parent household. People with no parents or partner linked are listed under the map. Tapping a household opens the tree from that partner's point of view. (Replaces v3.5's surname branches with "related by birth" dots — that meant a parent and child with different surnames and no marriage between the branches)

### Version 3.7 — done (Dec 2026)
- [x] **App version in Settings**: "Version 3.7.0", the build's commit and date, and whether it's the latest — it checks the website's `version.json` (written at build time) and offers "Reload to update" when a newer one is out. The version comes from package.json; bump it with each release
- [x] Contacts import: a contact that matches someone already in the app has its merge choice highlighted in yellow ("Already in People App — merging", dashed when kept separate)
- [x] Dialogs no longer close on a stray Escape or click outside once you've worked in them: a "Close …? Anything not saved here will be lost" prompt asks first (Keep working / Close anyway; Escape again keeps working). An untouched dialog still closes straight away; the × and Cancel buttons close as before
- [x] Families page starts as small bubbles (6–8 to a screen): family names, a few faces, people and household counts. Tapping one opens it in place into the household map (Shrink to close; remembered while you visit trees); tapping a household opens its tree. A family with no couples or parents linked opens its tree directly
- [x] **Gendered family words by default.** A neutral word ("Spouse", "Sibling", "Parent-in-law") shows as Wife / Brother / Father-in-law wherever the person's gender is known (set on their page, or clear from their other links). Linked people with a neutral word and no gender known get a quick "Say: Sister · Brother · neither" pick; suggestions ask "Is Sam David's Daughter or Son?" with a button for each. Either choice sets the person's gender, and every standard word for them follows (Aunt, Mother, Wife…) in one undo step. "Half-brother", "Twin sister" and other custom words are left as typed
- [x] "Refer to them as" now has **She / He / Other / Not set**; Other (a catch-all) keeps neutral words (Sibling, Parent, Spouse) everywhere

### Version 3.8 — done (Dec 2026)
**Places & groups.** Schools, workplaces, churches, clubs, teams, cities and any other group are places with a **type**. Someone's time at a place is a timeline entry (Location lane) with a **role** and dates, and at a school a **class** (graduating year). Classmates, coworkers and teammates are **worked out** from those entries, not stored as links.
- [x] Types: City, School, College, Workplace, Church, Club, Team, Group, Neighborhood, Other, plus **any custom type** ("+ New type…" in any type picker, or Tags & types → Kinds of places & groups: add / rename everywhere / remove). The type decides the roles offered (Student, Teacher, Coach…; Employee, Manager, Intern…; Player, Coach…; Member, Leader…) and how people there relate. A place can be **part of** another place, and has a note. New places get a type guessed from the name ("… High School" → School, "Duluth, MN" → City, "Acme Inc" → Workplace)
- [x] **Places page** (menu: Places): every place by type, with how many people and your own role and years there
- [x] **Place page**: name / type / part-of / note, **your time here** (role, class, dates, all editable), and everyone who was there, grouped by class at a school (yours first) or by role, filtered to Everyone, Your class & overlap, or Still there. Every row's role, class and **From / Through dates are editable in place**. A **Timeline** view puts everyone on a shared year axis with your own years shaded
- [x] **Add people here**: a grid for a yearbook page or a roster. Role, class and dates for everyone start as yours ("Same for everyone"), and **every row's cells stay editable**: someone who started later or left early gets their own dates (changed cells are highlighted, and the rest keep following the "same for everyone" values). Names already in the app are matched (choose "new person instead" if it's someone else); someone already at the place is skipped unless you add another period. Enter / ↓ moves down a column; one undo step
- [x] How people relate, from their time at a place compared to yours: **Classmate** = same class (graduating year), even if one of you left early or started late; **Schoolmate** = at the school at the same time, in a different class or no class set; Teacher / Student; **Coworker** (overlapping time at a workplace); Teammate / Coach; fellow Member; past or current. Cities give no connection. Shown as badges on a person's page ("Classmate at Hermantown High School (class of 2013, 2009–2013)") that open the place
- [x] Search understands it: "classmates", "past classmates", "current coworkers", "coworkers 2018-2024", "schoolmates" (includes classmates), "teachers", plus place names, roles and "class of 2013"
- [x] Timeline: a place entry reads "Hermantown High School · Student · Class of 2013"; the timeline editor has Role and Class-of fields for places and a link to the place page. The person page's Tags card links each place chip to its page and edits role / class next to its dates. Dashboard news says "Kyle started at Acme Inc (employee)" for non-city places
- [x] **Grouped Relationships lane**: when someone has more than 8 links, groups of 4 or more (Family, Pets, Friends, Coworkers…) fold into one bar ("Family · 8 ▸") that opens in place to show each one
- [x] **Tidy up** (`#/tidy`, linked from Places, Tags & types and — only when there's something to tidy — a dashboard nudge): turn "Classmate", "Schoolmate", "Coworker", "Colleague", "Teammate"… links into time at a place (pick the place — your one school / workplace is preselected — type, role and class; dates come from the link; untick people who were at a different place); turn tags that look like places (by name, or in a Schools / Employment-style category) into places, keeping every period; set guessed types on untyped places; combine near-duplicate places ("Acme" / "Acme Inc"). Each suggestion can be dismissed and stays dismissed; every change is one undo step
- [x] Tags & types: "Locations" is now **Places & groups** (type picker per place, opens the place page)

### Version 3.8.1 — done (Dec 2026)
- [x] Families page bubbles: at most two family names ("Rollin · Courtier + 3") and the counts on two short lines, so nothing spills out of the circle
- [x] **Role suggestions learn from the place**: role boxes (place page, add-people grid, person page, timeline editor, tidy) suggest roles already used at that place first (most used first), then roles used at places of the same kind, then the defaults. Roles typed in other rows of the add grid are suggested before saving. Type "cyb" and "Cybersecurity analyst" comes up
- [x] **More than one role at a place**: "+ role" on a person's row (and "+ another role" for you) asks for the role and adds it with the same dates, which can then be changed. Each role has its own dates and can overlap. Connections keep each kind ("Coworker & student at UNW"). Role reading fixed: any role at a school or college that isn't a student role ("Cybersecurity analyst", "Student worker") counts as staff, so staff are coworkers, student workers are coworkers of staff, and a student sees a non-teaching employee as Staff. Students are grouped by class; staff by role
- [x] A new dated entry at a place only replaces an undated entry with the same (or no) role, so an undated second role isn't lost
- [x] "~" (estimated) dates on the timeline: a thin, light dashed outline instead of a heavy one
- [x] **Cities**: recognised with or without a comma ("Duluth MN", "Duluth, Minnesota", "Toronto, ON, Canada", "Manila, Philippines"): US states and Canadian provinces (codes and names) and about 90 countries. Cities have **State / region** and **Country** fields, filled in from the name (also for cities already in the app) and shown on the Places page; a Map link on every place
- [x] Places page counts and place pages include people whose **"Place met"** is that place. A "Met here" section lists those not yet on the place, with + (or "Put all here") to put them there. "Met at …" on a person's page links to the place
- [x] **"+ Add a place or group"** opens a dialog (name, type, guessed from the name, part of, and address, or state and country for a city). "Add" keeps the dialog open for the next one without leaving the list; "Add & open" goes to the place
- [x] Kinds of places listed A–Z everywhere (Other last)
- [x] **Addresses on places** (with the same address suggestions as people) and a Map link
- [x] Add-several grid: a pet row linked to the person chosen at the top is now their **Pet** (they're its Owner), whatever the default word for people; the row's box shows "Pet"

### Version 3.9 — done (Dec 2026)
- [x] **Natural-language search** (people search box, `src/nlsearch.ts`). How the search was read shows above the results ("Showing Janet Eklund’s daughters"):
  - **Someone's people**: "Sarah's pets", "Barb's children", "Janet's daughters", "Julie's family", "Phil's siblings", "children of Janet", "my cousins", "my mom", "Sarah's friends" (any link word), "Sarah's dogs" (pets of that species). Family words include relatives worked out through the family, not only direct links. A name can be a first name, nickname or full name; when several people share it, all of them count ("Coworkers of anyone named Ben (2 people)")
  - **Someone's place connections**: "Sarah's coworkers", "Kyle's classmates", "Ana's students", "Leo's past coworkers 2018-2020", worked out from places from that person's point of view
  - **Families**: "the Prow family" (that surname now or before, plus partners, children and pets), "Prow family pets", "Prow family kids"
  - **Birthdays**: "birthdays in June", "June birthdays", "birthdays in the next 45 days", "upcoming birthdays" (30 days), "birthdays this week / next week / this month / next month / today / tomorrow". Results are soonest first, each with "Jan 15 · in 24 days · turns 75"
  - Plain words still work as before; a plural also finds the singular ("dogs" → Dog), and pets match "pet"
- [x] **Roles** filter in Find people (every role used at any place). With locations chosen, the role must be at one of them ("Employee" + "Acme Inc")
- [x] Lists whose order doesn't matter are A–Z: the Places page cards, tag / location / life-event / relationship pickers and suggestions, life event types and relationship words in Tags & types (lanes, favorites and linked people keep their own order)
- [x] The **People** link at the top always goes to the plain people list: it clears the search, the filters and any multi-selection
- [x] Contacts import: each name box is as wide as the name in it, so first and last names sit together
- [x] Shift+click ranges: in Add several / the people grid and in Contacts import, Shift+click ticks or unticks everything from the last box clicked (it now works on the checkbox itself, and can untick). In Contacts import, Ctrl/⌘+click or Shift+click anywhere on a card also works

### Version 3.10 — done (Dec 2026)
- [x] Search result cards show ○ for anyone not met yet, pets included (as the people list already did)
- [x] An opened family bubble shrinks again once you leave Families (it stays open while you visit its trees)
- [x] Contacts import, a matched person who already has a different photo: small previews of the **Current** and **New** photo, each with a tick. Current only = keep it; New only = replace it; both = keep both (the current one stays the main photo, the new one is kept as an extra photo). At least one stays ticked
- [x] **Photo viewer**: clicking a person's photo shows it large (with no photo yet, it still opens the file picker). From there: **Change**, **Add photo** (extra photos), **Make main photo**, **Remove**, and a strip of all their photos. Extra photos are stored in `Person.photos`; merging two people keeps every photo either had
- [x] Pressing **F** (or /) selects what's already in the search box, so typing replaces it
- [x] Calendar: with **Memorials** unticked, the birthdays and wedding anniversaries of people who have passed away are hidden too (from the year they passed; always, if no date is known)

### Version 3.11 — done (Dec 2026)
- [x] Tags list on a person: within each category, the most recent tag is on top and the earliest at the bottom (undated ones last, A–Z); a tag's own periods are newest first too
- [x] Roles from the timeline: clicking a place bar opens its editor with **Role there** for every kind of place (it was hidden for cities and towns, where it's optional: "Resident")
- [x] **Places** everywhere: the timeline lane is now "Places" (renamed on load), and the Find people filter, Tags list, grid columns, menus and hints say place instead of location. A **group** (a place whose type is a club, church group or any other type that isn't a school, workplace, team or area) is drawn in the **Other tags** lane, in purple, and listed with the other tags. It is still a place, with roles and who was there
- [x] Dialogs (the photo viewer included) are drawn at the top of the page, so the timeline lanes no longer show through
- [x] Phone numbers read **+1 (612) 555-1234**: ten-digit (or 1 + ten-digit) numbers are formatted when shown, when a phone box is left, and on load. Numbers from other countries (+44…) and short codes stay as typed; an extension (x12) is kept
- [x] **Partial birthdays**: the birthday box takes "6/15/1980", "6/1980", "1980" or "~1980" (Year unknown still gives month + day). Stored as the first day with `birthdayPrecision` ('year' | 'month') and `birthdayApprox`. Shown as "~2005", age as "age ~21"; left off the calendar, birthday reminders and vCard export (there's no day); "birthdays in June" still finds a month-only birthday
- [x] A birthday can't be after the date of passing, nor a passing before the birthday (partial dates count as their whole year / month)
- [x] Contacts import also matches by a shared **phone number or email** (not only the same name), and says why: "Already in People App — merging · same phone +1 (612) 555-1234"
- [x] No repeated phones, emails, addresses or links: merging people, importing and loading all drop repeats (the same number in another format or under another label counts once; a missing label is taken from the repeat). Existing repeats are cleaned up on load
- [x] Tidy up (dashboard nudge and page) also asks about **family links to review** (the suggested links, with Yes / No) and **people who may be the same** (same name, or a shared phone or email: Compare & merge, or Different people). Repeated details need no question: they're removed automatically
- [x] Calendar: weddings and engagements are one occasion per **couple**; different couples married on the same day are listed separately (and other life events on the same day are per person)
- [x] Family bubbles and households use the **birth / maiden name** wherever it is in someone's earlier names (it used to read only the first earlier name, so a maiden name added after another entry was missed)

### Version 3.12 — done (Dec 2026)
- [x] **Neighborhoods**: a new kind of place for where people live near each other. Types containing neighborhood, subdivision, apartment, condo, townhome, street, block, building or dorm count; "Neighborhood" was already in the list. Names like "Maple Street", "Oak Ridge Apartments" or "Elm Court" guess it
  - Roles: Resident (default), Owner, Renter, Landlord
  - People there at the same time are **Neighbors**, or past neighbors when one has moved out, worked out like coworkers. No overlap, no connection. A Landlord (or manager) is "Landlord" to the residents, and they are "Tenant" to them
  - The badge on a person's page reads "Neighbor at Maple Street (2016–2017)"; the place page's filter reads "Your neighbors"
  - Search: "my neighbors", "my past neighbors", "my current neighbors", "Sarah's neighbors", "my landlord"
  - On the dashboard, someone starting at a neighborhood "moved to" it, like a city
  - Tidy up offers to turn "Neighbor" relationship links into a neighborhood place
  - Cities stay as before: living in the same city connects no one

### Version 3.13 — done (Dec 2026)
- [x] Family tree zoom: a two-finger pinch zooms around the spot between the fingers, which stays put and follows them (it used to zoom into the top-left corner); Ctrl + scroll zooms around the mouse. Keeping the person you tapped in place now works too: the page scrolls inside the app's main area, not the window
- [x] Family bubbles: one family name per line ("Rollin" / "· Courtier" / "+ 3 more"), never broken mid-word. A double-barrelled name can break at its hyphen, and long names get smaller type so they fit the bubble
- [x] Families made of nothing but an ex-couple (a divorced couple with no children or pets linked) aren't shown as a family
- [x] Add people at a place: the grid scrolls in its own box with the column labels frozen at the top
- [x] Suggestions follow what's typed: names that start with the letters first ("son" → Son, Son-in-law), then a later word, then anything containing them (Godson), A–Z within each. Applies to relationship words (link dialog, its "…and" box, the grid's default) and the filter pickers
- [x] **Pets from links**: someone on the pet side of a Pet / Owner link who was added as a person is marked as a pet when the link is made ("Rex is now marked as a pet" note), and on load for links already there. You never are
- [x] **Person / Pet switch** when editing someone (not you). A choice made here is kept (`kindSetByHand`), so a Pet link won't change it back

### Version 3.14 — done (Dec 2026)
- [x] Family link questions get **Don’t know**: not asked again, but kept under “Show N you weren’t sure about” to answer later (`unsureSuggestions`). Yes / step-word / No as before
- [x] **Edit a link’s words** after it's made: ✎ next to each linked person (or tap its label) opens the link with both words editable ("Ann is Eli’s… Grandmother / …and Eli is Ann’s Grandson"); the other word follows the one you change, as when linking. Dates and Remove link are in the same window
- [x] **Divorced couples, existing data too**: a couple counts as divorced when linked as exes, *or* married with a Divorce / Separation event between them, *or* the marriage link has an end date while both are alive. Two divorced people alone aren't a family; inside a bigger family a divorced couple with no children together gets no household, and someone tied in only by such a divorce isn't listed
- [x] **Where else they live**: someone at a neighborhood whose partner or children (living at home then: born by the time they left, under 25 when they came) aren't listed there → “Do Ann’s family live there too?” with a tick per person; Yes adds them with the same dates as Resident. Asked on their page, on the neighborhood's page and in Tidy
- [x] **Where places are**: a neighborhood, school, workplace, team or church with people but no city (itself or a place it's part of; an address also counts) → “Which city or town is it in?”: pick an existing city (matched however it was written — "Duluth MN", "Duluth, Minnesota") or type a new one with its state. A city with no state or country is asked for one. On the place page and in Tidy; Skip stops asking
- [x] **Not connected yet** (Tidy, and counted once in the dashboard's tidy note): people with no link, place, group or tag — open them, put them at a place from a list, or “Fine as is” (one or all)
- [x] Families page: your family first, then A–Z; **Search families** by family name or anyone in it (previous names too) — a matching person is shown on the bubble
- [x] **Photo from a link**: “🔗 Photo from a link…” when editing, “From a link…” in the photo viewer, or paste a link anywhere on the page. The picture is copied into the app (works offline, survives the site); sites that block copying get a note to right-click → Copy image and paste instead
- [x] **Class of** only for student roles: another role at a school (Student worker, Coach) doesn't ask for one, and a copied role drops it. **K–12 keeps one class year**: setting Class of at an elementary, middle or high school fills it in at their other K–12 schools (blank, or the same old year); new K–12 entries pick it up; on load too. College, grad school… keep their own
- [x] **Timelines together**: with several people picked (list or search: up to 12 results), “☰ Timelines together” overlays their timelines in one large window — a colour per person, each ticked on/off; lanes Lifetimes (birth to passing or today), Life events, Places, Relationships (links with their own dates or a wedding; family from birth left out), Tags & groups, each ticked on/off; zoom with + / − / Fit or Ctrl + scroll; tap a bar to open that person

### Version 3.15 — done (Dec 2026)
- [x] **Four circle lanes** replace the single Places lane: **Locations** (geography only: cities, towns, neighborhoods), **Education** (schools), **Employment** (workplaces) and **Groups** (churches, clubs, teams and other groups, which leave "Other tags"). The lane follows the circle's **type**, not the role (a coach at a school is in Education); entries stay stored on `lane-locations` and are drawn by `laneOfPlace`, so changing a type moves its bars. Education, Employment and Groups appear on a timeline only once something dated is in them; "+ Add to timeline" always offers all four. Colours: Locations green, Education amber, Employment teal, Groups purple. Classmates, coworkers, teammates and neighbors work as before
- [x] **Circles page** (was Places, menu "Circles", `#/circles`; `#/places` still works): chips **All / Schools / Workplaces / Groups / Locations** with counts (remembered for the session); sections in that order, so cities come last; intro "People who shared a school, workplace, group or neighborhood with you."; **+ Add…** asks what it is first (a school / workplace / group / location), and a chip's own button adds that kind. The add dialog's type list is grouped by lane
- [x] **Tags & types**: Circles listed under their lane; **Circle types** grouped by lane, each with a lane picker (a custom type such as "Scout troop" or "Hospital" can go in any lane — `db.placeTypeKinds`)
- [x] Wording: "Locations" for the geography lane everywhere, "Circles" for the whole set; a person's card is **Circles & tags** (circles first, under their lane, with 📍 🎓 💼 👥), and its box adds a Location / School / Workplace / Group or a tag
- [x] **Life events lane keeps moments.** Typing **New job** or **Started school** in the editor offers "Which workplace / school?" and makes an Employment / Education entry from that day instead; **Retirement / Left job / Graduation** end the job or school going on that day (picked from a list; Graduation also sets Class of); **Moved** ends the current location(s) (ticked) and starts the new one. Blank keeps it a moment. Bar ends carry a small label — **Graduated**, **Retired**, **Left** (`TimelineItem.endLabel`), also in the list view
- [x] **Tidy folds old events** in: "New job, 2019: which workplace?", "Graduation, 2013: ends which school?", "Moved: to where?" — **Fold in** or **Keep as a moment**
- [x] Life event date hint says it's one day: "One day: 6/15/2007 — or May 2021 / ~2004 if unsure"
- [x] Calendar: **wedding anniversaries stop at the divorce** (its date, or the marriage link's end; none at all if no date is known), **engagement anniversaries stop at the wedding**; the .ics export ends them the same way (UNTIL)
- [x] **Not connected** filter in People / search (⊘ Not connected: no link, circle or tag — including people marked "Fine as is"); Tidy's card links to it
- [x] Tidy **Dismissed (N)** at the bottom: every No, Skip, Fine as is, Keep as…, Different and Don't know answer, in words, with **Ask again**
- [x] **A tag taken off its last person leaves the tag list** (profile and edit grid), with Undo on the toast ("Also removed “Hiker” from your tags"). Tags made in Tags & types and never used stay. Circles never go this way: a workplace or group can sit empty
- [x] Dead-ends removed: tag-category ideas no longer suggest Employment / Schools / Homes / Churches / Teams / Clubs, and a category with a lane's name ("Employment", "Schools") is refused with a pointer to the lanes; Tidy offers to turn existing **Employment / Schools / Churches… categories** into circles (all their tags at once, dates kept, then the empty category goes)
- [x] **"Place met" dropped**: on load each value becomes a circle the person is in (undated, noted "Where you met"; the header still says "Met at …") and the field is cleared; gone from the profile, grid, search, export, merge, sharing and the dashboard
- [x] **Gender from link words**: a word like Mother / Wife / Aunt saves "she", Son / Husband / Uncle "he" on that person when theirs isn't set and their words agree (on save and on load); a choice on the profile wins, "Not set" included (`genderSetByHand`). The link form genders the other word as you type: linking Jake's mother fills "…and Jake is her **Son**"

### Version 3.16 — done (Dec 2026)
- [x] **Search** also finds a circle's notes, address, region and parent; circles that match show as links above the people.
- [x] **Add several**: a "These are one family" tick links everyone in the grid as Relatives (to the first row, unless already in a family with them), so they share a family bubble right away.
- [x] **Families**: an open family and a family tree have **✎ Add / edit** — add someone (new or existing) as any member's mother, son, cousin…; change either word of any link in place; unlink; or open the family in the grid.
- [x] Tags & types: the Circles card no longer has its own Tidy button.
- [x] Tidy → Not connected yet: a type-in box (existing circle, or a new one with its type guessed) instead of a dropdown.
- [x] Every add button (Add several, Add a circle, Tag category, Link, Add link, Attach) is the Quick add blue.
- [x] Questions the app asks (which city, who lives here, is Sam her daughter?) stand out in the contacts-import yellow; lighter on the Tidy page.
- [x] Every circle without a type goes to Tidy (guessed type when the name gives one; "Duluth, MN" → City).
- [x] You're listed in People here for your circles (with a You badge).
- [x] Favorites show A–Z by label, then value (rows hold still while you type).
- [x] A circle's title bar is like a person's: lane-colored gradient, icon, type, where, notes, people count — read-only until ✎ Edit.
- [x] Timelines together: lane divider lines (an undefined colour had hidden them, and borders on circle and Tidy pages too).
- [x] Fixed: someone listed two or three times at a circle (an undated entry beside a dated one, or exact repeats) — merged on load, role/note kept.
- [x] Fixed: relationship types like "Mom ↔ Son" — a type's other word is now stored without a gender ("Mom ↔ Child"); the right word is chosen per person when linking.
- [x] Fixed: the "Graduated" / "Retired" end label covered a bar's text — it sits under the bar's end.
- [x] Adding people to a circle no longer fills in your dates (your role, and class at a school, still start filled).
- [x] Staff roles at a church or other group (staff, pastor, secretary, director…) make two people **Coworkers**; members stay Fellow members. Someone with both roles has two entries (e.g. Staff 2014–2022, Member 2012–now).

### Version 3.17 — done (Dec 2026)
- [x] Family Add / edit: one row per pair of people. A placeholder **Relative** link (from "These are one family") goes as soon as the two have a real family word between them (Son / Father); existing doubles are cleared on load. "Add someone" for two people already linked changes their link instead of adding a second.
- [x] "Relative" shows gray and italic (in the family editor and on a person's links) so it doesn't look filled in; clicking it selects the word, and typing either side fills in the other.
- [x] "Aunt/Uncle", "Niece/Nephew" were read as female words; a word naming both forms is now neutral (so a man becomes "Uncle").
- [x] Circles: in edit mode the name is a text box (saved on Enter or clicking away; Esc undoes) — no separate Rename step.
- [x] Birthdays in the grid take partial dates: June 2020, Feb 1998, 2/1998, 1980, ~1975, June 15 / 15 June (no year), 15 June 2020. Every loose date box also reads "15 June 2020" and "Feb. 3rd, 1998".

### Version 3.18 — done (Dec 2026)
- [x] **Import contacts: file as you go** — each card has a Tags box (Enter or comma adds a chip; typing a circle's name puts them in that circle, shown ◎) and a "+ Note" that's added to their notes. A matched person with only tags or a note still counts as updated.
- [x] **The lane follows the role, not just the circle** — `laneOfStint(place, role)`: a teacher, principal, aide or staff at a school → **Employment**; a pastor or staff at a church or club → Employment; a parent at a school → Groups; a client, customer or patient of a workplace → **Groups** (belonging without working there). Students, plain members and volunteers stay where the circle's type puts them. Used for timeline lanes and colours, compare view, and Circles & tags on a person.
- [x] Adding a school or church under Employment fills the role "Staff"; a workplace under Groups, "Client"; a school under Groups, "Parent". A student who later taught at the same school gets a second entry.
- [x] Connections at a workplace: staff ↔ client are "Client" / "Staff"; two clients aren't connected. "Client" and "Parent" added to the role choices.

### Version 3.22 — done (Dec 2026)
- [x] **One birthday box** when editing a person: 6/15 or June 15 (no year) is typed like any other birthday. The "Year unknown" tick with its month list and day box is gone. Read the same way as in the grid (`typedBday`); a day that can't exist (2/30, 6/31) is refused.
- [x] **Role while adding a circle** on a person's page: picking or typing a school, workplace or group shows a Role box beside it (Student, Teacher, Faculty, Staff… or type one; not for locations). The role decides the lane, so Faculty goes to Employment. Left blank works as before.
- [x] The role (and Class of) under a circle shows without dates too; before, it only appeared once a "From" date was in.
- [x] "Faculty" added to the role choices at a school.

### Version 3.23 — done (Dec 2026)
- [x] **Several roles at one circle**, from a person's page: picking a school, workplace or group they're already in adds another role (Staff, then Student). Only the same role twice is refused, with a pointer to "+ another period". A role left blank is taken as the usual one there (Student at a school); the blank one they already had is named the same way.
- [x] Under Circles & tags, a circle has a row in each lane its roles belong to (Staff under Employment, Student under Education). × takes off that row only; "+ another period" keeps the row's role.
- [x] Fixed: the clean-up on load kept only one undated entry per circle, so a second role without dates was lost. It now only merges entries with the same role (or none). Adding someone from the circle's page, and merging two entries, keep other roles too.


- [x] Import from phone contacts (vCard `.vcf`) — done in revision 6; review grid + CSV + Android picker in v3
- [x] Export vCard (v3.1: from a people-list selection)
- [ ] Reminders / notifications for birthdays and anniversaries (the .ics export covers most of this for now)
- [ ] Global timeline: "everyone tagged X over time" across people
- [ ] Optional end-to-end-encrypted sync file (password)
- [ ] Native wrappers (Capacitor for iOS/Android, Tauri for desktop) for file sync on phones
- [ ] Attachments stored as separate files next to the data file (keeps the JSON small)
