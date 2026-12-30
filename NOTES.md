# Open items

Things known to be outstanding, with enough context to pick them up cold.
Not a backlog of ideas — only work that is *already implied by something we
ship*, or a decision that has been made and not yet carried out.

---

## Product queue — asked for, not started yet

Requests Amador has made and parked for later, newest first. Pick the next one
from here when asked "what's still open". Strike an item through (or delete it)
once it ships.

**Done 2026-12-30** (branch `claude/mobile-ux-polish-5a9ad1`) — Today: the phone's Home
- ~~Home leads with the next patient~~ — at phone width Home opens on who is next and in
  how long, what to know first (precautions, an unsigned earlier note, orders and other
  overdue items, last visit's plan) and one button to start or continue the note. Then the
  rest of the day, then search and the work queue. Desktop is unchanged.
- *Who leads:* the first visit not finished with whose slot hasn't ended. A signed note or
  a no-show moves on to the next. With nobody left, it leads with a visit still to write up.
- *The front desk* gets Check in (with Undo) instead of a note button, and leads with
  whoever hasn't arrived yet.
- *Start daily note / Start evaluation:* an evaluation when the patient has no evaluation
  or daily note on file, otherwise a daily note. Any other type is started from the chart.
- *Today's visits* is not also a queue section or a tile on a phone; it leads the page.
- ~~Wrong day before 8 AM~~ — "is there a note today?" and the date filters on notes read
  the day in UTC, so in Manila a note written before 8 AM counted as yesterday's. Use
  `dayOf()` in `app.js`, never `createdAt.slice(0, 10)`, for a day.

**Done 2026-12-30** (branch `claude/mobile-ux-polish-5a9ad1`) — step-by-step notes on a phone
- ~~One section at a time~~ — a draft note at phone width (720px and under) opens as
  steps: Findings, each section, then Finish & sign. Previous / Next sit where the tab
  bar was; the middle opens the list of steps, with what is done and what is empty.
  Desktop, signed and read-only notes are unchanged.
- *How it works:* nothing is moved or drawn twice. Every part of the note is on the page
  and says which step it belongs to (`data-step`); the others are hidden. **A new card in
  the note needs a `data-step`, or it shows on every step.** See STEP BY STEP in `app.js`.
- *The way out:* the list has "Show the whole note on one page"; the device remembers it,
  and a "Step by step" chip brings the steps back.
- *With dictation on* (`THERACHART_DICTATION=1`) the note stays on one page, on purpose:
  the recorder lives in the first step, and an open microphone must never be off screen.
  Settle that before dictation comes back.
- *Not yet tried on a real phone:* whether the keyboard stays up when Next moves from one
  box to the next in the full-screen editor.

**Done 2026-12-30** (branch `claude/mobile-ux-polish-5a9ad1`) — phone quick fixes
- ~~Back~~ — the app's Back (and the breadcrumbs) now really go back, so the phone's
  own Back no longer reopens the chart just left. An open pop-up has its own history
  entry: the phone's Back closes it and nothing else. All of it is in one block at the
  top of app.js ("THE PHONE'S OWN BACK"); a NEW full-screen layer needs a line in
  `LAYERS` and a call to `layerOpened()`. `e2e/phone-basics.spec.js` covers it.
- ~~Unsaved patient info~~ — Back, Escape and a tap outside now ask first; they used to
  drop the edits.
- ~~Loading~~ — app files go out compressed (1.6 MB → 0.42 MB) and are only sent again
  when they change (ETag → 304). `cache-control` is still `no-cache`: a deploy is live
  on the next load.
- ~~Sign-in splash~~ — 1.5 s hold → about a third of a second.
- ~~Visual bugs~~ — the grey band on the left edge (the closed assistant's shadow), and
  the note's progress pill sliding over Back.
- ~~Delete draft~~ — moved from beside Sign & lock to the very end of the note.
- ~~Dashboard tiles~~ — tapping one while the page was still scrolling did nothing (the
  redraw's scroll restore overwrote the jump). Found through a browser test that failed
  now and then; it was the app, not the test.

**Done 2026-12-30** (branch `claude/mobile-ux-polish-5a9ad1`) — pricing taken out, for now
- ~~Remove all talk of pricing~~ — Amador: none in the website or the app for now.
  Gone: the landing page's Pricing button and section, Facility Admin's Plan usage
  and Your plan cards, and the operator's plan / visits-included controls. The
  metering underneath (`store.monthUsage`, the plan settings) is untouched and still
  tested, so the cards can come back from git history. PRICING.md is internal and
  stays.
- ~~Keep billing, with hypothetical amounts~~ — Visit time and Facility Admin say
  "Hypothetical amounts … not real prices" at the top, tag each figure "example",
  and the CSV column is "Hypothetical subtotal". When real prices are decided,
  remove `hypoNotice` / `hypoPeso` in app.js.
- ~~Delete-draft dialog, Deleted list~~ — no more "stays on your bill", "charged" or
  "Plan usage"; they say only what the draft used.
- *Left as is:* Terms of Service §8 (Fees). It names no amounts and is legal copy.

**Done 2026-11-18** (branch `claude/document-upload-organization-925d0c`) — paper → digital, step 1
- ~~Scan paper records~~ — its own tab, **Scan documents** (`#/scan`; sidebar and the
  phone tab bar). Amador: scan FIRST, choose the patient AFTER — never patient →
  Documents/Files → scan. Three steps on one page:
  1. **Scan** — photograph page after page, pick photos, or upload a scanner PDF.
     Photos are cleaned up on the device (`scan.js`: upright, 1600px, uneven light
     flattened, grayscale, ~40 KB a page) and joined into ONE PDF with no library
     (`TheraScan.buildPdf`). Rotate / reorder / remove per page.
  2. **Read ✦** — the same Gemini read as before, now also returning `patientDob`,
     `patientSex`, `patientPhone`, `referringPhysician` and `docKind` (ai.js
     `EXTRACT_SCHEMA`). Never an enum value of "" — Gemini 400s the whole request.
  3. **File** — what it is + a suggestion (add N visits / save as a referral…),
     suggested patients (`TheraScan.matchPatients`: name either order, accents,
     birth date, phone; a differing birth date rules a same-name patient out; only
     name + birth date/phone is pre-selected), a search, or **+ New patient from
     this document** (pre-filled, same `validatePatient` as intake). Visits go
     through the existing review modal; otherwise the PDF is saved to Files.
  Skip reading is always there; without AI (or for front desk, who can't
  document) it is "Next: choose patient". The per-patient scan/import buttons are
  gone from Documents and Files (Files points to the Scan tab).
- Phone: the action bar sticks above the tab bar. That needed
  `html:has(.scan-page) { overflow-x: clip }` — the global `overflow-x: hidden` on
  html/body makes <body> the sticky container and nothing sticks (scoped so other
  screens' sticky elements are unchanged).
- *Not covered:* no auto-crop/deskew (fill the frame); pages live in memory until
  filed (kept across tabs, dropped on sign-out), so a phone killing the tab while
  the camera is open loses them.
- *Suggested next, not yet asked for:* side-by-side review (scan page beside the
  extracted visit, `[illegible]` flags) → full-text search inside notes and scans →
  cost estimate before a read → several documents in one batch.

**Done 2026-11-13** (branch `claude/phone-preview-d9df9f`) — phone pass
- ~~Fold Finish and sign / Today's visits / Follow up like Housekeeping~~ — every
  section header is a disclosure button (whole band is tappable); fold state is
  saved per user in `prefs.queue.collapsed`; a tile always unfolds its section.
- ~~Bigger Back button~~ — 44px, labelled, takes the logo's place on a phone.
  Breadcrumb links are 40px pills (44px on touch); the current page drops off
  the trail on a phone since the h1 says it.
- ~~AI chart review easier to read~~ — red flags stay on top; Recommendations
  and Possible connections are two tabbed windows with counts, each item a card.
- ~~Bigger touch targets~~ on crumbs, Move pin, time chips, the finding ✕.
- ~~Add findings in one box~~ — one field, Enter files the finding at once and
  it appears as a numbered point below with its receipt (pins it made, readings,
  sections). A pasted block files one per line. No "another finding"/"add" step.
- ~~Pin testing + manual adjust~~ — `test/pinplacement.test.js` (271 checks:
  region/side for everyday findings, left/right halves of each view, head-to-toe
  order, nearestPart round trip). Fixed: a side now carries across "and"
  ("right thumb and index finger"). Pins can be dragged, or Move pin → tap the
  body; a hand-placed pin is `manual` and keeps its spot; the rename is offered
  only when the move clearly changed the area.
- ~~No billing on notes~~ — every note type has "Time with the patient"
  (`data.timeLog = {minutes, start, end}`); admins get **Visit time**
  (`#/visit-time`): per-visit minutes, per-therapist hours, CSV export.

**Left over from the 2026-11-13 phone pass**
1. ~~**The manager can't enter codes in the app.**~~ **Done 2026-11-13** — Amador
   chose "on Visit time". Each visit row opens a code editor for an admin with
   billing access (`store.setVisitCharges`); codes live in `doc.billing`, beside
   the note, so a signed note is billed without reopening it. The server keeps
   the saved billing on anyone else's push (`test/visitbilling.test.js`). The
   attendance record and CSV read the same codes; a "Not billed yet" filter
   lists what is left. ~~Dashboard reminder~~ **done 2026-11-17**: billing
   admins get one Follow up item, "N visits not billed yet" (signed notes with
   no codes), which opens Visit time on Signed, not billed · All dates.
2. **Pin gaps found by the new test** (left for Move pin, not guessed at):
   "right groin with hip flexion" → sideless Groin + an extra Hip; "between the
   shoulder blades" → an extra one-sided Shoulder blade pin.
3. **Walkthrough shot 08-billing** still shows the charge sheet
   (`tools/capture-screenshots.js`); the tour text already says time logging.
4. `refine/companion-speaks` fails "no section names a body region nobody
   mentioned" on the local eval — **already failing before this work** (checked
   against the old parser).

**Done 2026-10-29** (branch `claude/app-restart-data-management-582a9b`)
- ~~Clearer break between the work-queue sections~~ — each section is its own
  card (coloured top edge, header band, count) with page background between.
- ~~Rearrange the work queue~~ — Amador meant the *items*, not the sections,
  and wanted the controls **on each list**: a Filter button in each section
  header (Finish and sign, Today's visits, Follow up) opens a panel with sort
  (Default order = most overdue first / Name / Type; dragging makes a
  "Custom order" with a "Reset to default order" button), what to show (note
  type; note status for visits; kind for follow-ups) and one patient. The
  header shows what's applied with a ✕. ⠿ drag per item; sort and order are
  saved per user and per section in this browser. Housekeeping has no filter
  (it's a collapsed summary).
  **Paging decision:** no pages — each section shows 5 then "Show all N"; the
  filters are the way to narrow a long list. Revisit if a clinic routinely has
  50+ items in one section.
- Calendar with many PTs: the time column stays pinned while the board scrolls
  sideways. (The 4 extra PTs used to check this — Paolo, Rhea, Mark, Kristine —
  exist only in the local Postgres demo data, not in the seed.)
- ~~Patients list too tight on a phone~~ — one card per patient under 720px.
- ~~Only admins change the calendar~~ — **admin and front desk** schedule
  (Amador's call: front desk keeps booking, it's most of that role); therapists
  see every column and send a "Request a change" (book / move / cancel /
  other). Approving makes the change. Enforced in store.js
  (`canEditSchedule`) and in server.js `graftPushedState`;
  `test/schedulerequest.test.js` pins both.
  *Possible follow-up:* a therapist only sees the answer on the calendar's
  "My requests" — nothing tells them on the dashboard when it's answered.

- ~~A list with 50+ items~~ — built B + C + E: past 12 items a list is
  grouped (notes by age, visits by time of day, follow-ups by kind; by letter
  or kind under the Name/Type sorts), most urgent group open; each item's ⋯
  menu has Move to top / Move to bottom / Pin to top (pins sit in their own
  group); dragging auto-scrolls near the screen edge. Custom order is shown
  flat. Not built: "Show 10 more" and a search box inside a list.
- ~~Sort persists per account~~ — sort, hand order and pins are saved on the
  user record (`store.setMyPrefs`, `prefs.queue`) and synced; only the owner's
  push may change them (server `graftPushedState`, `test/prefs.test.js`).
- ~~Tiles open their section~~ — scroll there, open every group, and the
  progress-report tile filters Follow up to progress reports.

**Left over from the typed-findings work (2026-10-28)**
1. **Editing an entry doesn't re-file it.** Changing "6/10" to "4/10" in an
   entry leaves the pain reading at 6/10. Deleting an entry does take back what
   it added (`deleteEntry`); editing should do the same and file the new text.
2. **Landing and walkthrough screenshots still show the microphone.** The copy
   no longer mentions dictation but the pictures predate the pause. Recapture
   with `tools/capture-screenshots.js` against a server without
   `THERACHART_DICTATION`.
3. **Draft history.** Nothing records who changed what on a draft before it is
   signed — a gap for audits and for "proper data management".
4. **Pricing still counts dictation minutes.** A business decision, not code —
   see PRICING.md.

---

## Legal documents a clinic may ask for

**Status:** not written, and **the product now says nothing about any of this**.
The compliance conversation is had with the clinic directly, by Amador, rather
than through the app — so the landing page and the Privacy panel describe only
where records go and what the software does, and make no legal claims at all.
Read "What the app says today" before touching any of that copy.

Because clinics are tenants on our Google Cloud project rather than each
running their own, TheraChart holds their patients' records. That makes us a
**personal information processor** under RA 10173, with the clinic as the
**personal information controller**. Two documents follow from that:

### 1. Data processing agreement (RA 10173) — the one that actually matters

The Data Privacy Act expects the controller/processor relationship to be
written down. Every Philippine clinic on the platform is in this relationship
with us, so this document applies to all of them, not to a subset.

Should cover, at minimum:
- what we process and why (clinical records, on the clinic's instruction only)
- the sub-processor: Google Cloud, and which services
- the **cross-border transfer** — servers are in a US region by default, which
  RA 10173 permits but requires the clinic to disclose and remain accountable for
- security measures, breach notification timing, and what happens on termination
  (the clinic can already Export backup / Erase all data unaided, which is most
  of the answer)

### 2. HIPAA Business Associate Agreement — only if a clinic raises it

**Almost certainly not needed, and deliberately not mentioned in the product.**
HIPAA is US law binding US covered entities.
A Philippine clinic treating Philippine patients and billing PhilHealth or an
HMO is not a covered entity, so no BAA between that clinic and TheraChart is
required. Who *we* bill for the subscription has no bearing on this — HIPAA
follows the patient data and the clinic's status, not our invoice.

It would only arise for a clinic whose care is billed to a **US health plan**.
Have a template ready for that conversation, but do not lead with it.

> Note the separate, unrelated BAA that *does* exist: **ours with Google**,
> signed and active on the account running production, covering Cloud Run,
> Cloud SQL, Speech-to-Text and Vertex AI. That one is a live fact and both the
> landing page and the Privacy panel state it — but they now describe it as a
> "data protection agreement" rather than by its HIPAA name, since HIPAA
> terminology means nothing to a Philippine clinic and reads as a US-market
> artifact. The contract is unchanged; only how we describe it is.

### What the app says today

Deliberately worded so nothing promises a document that does not exist yet:

- **Landing page → "The records stay yours"** — states the controller
  relationship and the cross-border transfer. Promises no paperwork.
- **Privacy panel → "Where your data lives"** — states controller / processor /
  sub-processor. Promises no paperwork.
- **Privacy panel → "What your clinic still has to do"** — **removed entirely.**
  It listed RA 10173 obligations (appoint a DPO, register with the NPC, record
  consent, retention) and closed with a "confirm this with your own counsel"
  disclaimer.

**No legal or regulatory language appears anywhere in the product**, by
decision on both counts:

- **HIPAA** — US law, does not bind a Philippine clinic, and naming it invented
  a compliance obstacle in front of clinics that do not have one.
- **RA 10173 / NPC / DPO / "confirm with your counsel"** — real and relevant,
  but the conversation belongs with the client in person, not on a splash page
  where it reads as a hurdle before signing up.

Both are decisions, not oversights. Do not helpfully restore either. The words
come back in a conversation, or in the documents above once they exist.

If either document gets written, that copy is where to mention it — and the
screenshots covering both surfaces need recapturing:

```bash
node tools/capture-screenshots.js 00 11
```

---

## Our fixtures only know the happy ordering

Both bugs found in production on 2026-08-20 were the same shape, and neither
could occur locally — not because the code differed, but because **every test
sets events up in the order where nothing goes wrong**.

- The delete dialog said *"0 min of dictation and 1 AI pass"*. An AI pass with
  no dictation cannot arise in a local test, because every local test dictates
  before it reviews.
- A review that was ATTEMPTED AND FAILED could not arise either, because every
  local refine succeeds — against a stub, a key, or the old offline fallback.
  Vertex's dynamic shared quota returns 429 under real load, so that state is
  reachable in production and was reachable the day it shipped.

Both are now covered by `test/aifail.test.js`, which drives the real HTTP path
against a stub model and asserts what happens when the model does not answer:
429 and 5xx retried three times, 400 not retried, the refusal carrying no
review content, the offline heuristic NOT filling the gap, and 401 deciding
before availability so an anonymous probe cannot learn whether the model is up.
It also pins every branch of the delete dialog's spend line.

**The pattern to check for when adding a feature:** list the orderings in which
a step is skipped or fails, not just the one where each step succeeds. Those
are the states no fixture will build for you, and they are the ones a clinic
meets first.

---

## Scanned-document read speed (2026-11-24)

`extractRecords` used to take 1–6 minutes on a one-page scan. Two causes, both
fixed in `ai.js`:

1. **Thinking, not the image or the queue.** At `THINKING_DEEP` the model
   thought for 2.6k–16k tokens (~165 tok/s) before writing a byte. A page is
   only ~520 image tokens, so `media_resolution` is not a lever. The read now
   runs at `THINKING_STANDARD`.
2. **The 120 s timeout was per attempt.** A timeout is retryable, so three
   attempts × 120 s + backoff = the 362 s "aborted due to timeout" seen on
   2026-11-18. `withRetry` now takes `opts.deadline` (whole call, retries
   included); the read uses 45 s per attempt inside a 90 s deadline. Other
   callers are unchanged (no deadline → old behaviour).

Eval: `node test/eval/extract.js --fixture scan_ --runs 2`, Vertex
`gemini-3.8-flash` global, 0 FELL BACK. Score is checks passed out of 11.

| level | scan_2visit | scan_4visit | scan_taglish | scan_handwritten | score |
|---|---|---|---|---|---|
| high (before) | 19, 28 s | 41, 56 s | 316, 146 s (3 + 2 attempts) | 102, 66 s | 11/11 all |
| **medium (chosen)**, round 1 | 10, 12 s | 21, 12 s | 27, 9 s | 11, 18 s | 11/11 all |
| **medium (chosen)**, round 2 | 11, 9 s | 15, 8 s | 14, 5 s | 12, 15 s | 11/11 all |
| low, 2 rounds | 6, 6, 5, 5 s | 83, 9, 10, 9 s | 20, 14, 5, 5 s | 4, 6, 38, 7 s | 11/11 all |

`low` is quicker but reasons not at all; the laterality rules (Tagalog vs
Cebuano `wala`) are the judgement calls we kept thinking for. Its 83 s and
38 s reads had zero thinking and ~750 answer tokens — server-side queueing,
which the 45 s attempt timeout now cuts and retries. The eval prints thinking
and answer tokens per run so the next change can be read the same way.
Synthetic fixtures only; each eval run is billed.

---

## Deploy

**Production is on `8926714`, revision `therachart-00059-cxk`**, deployed
2026-08-21, `main` pushed to `origin/main`.

> The commit recording a deploy always postdates the deploy it describes, so
> this line can never be inside the release it names. What matters is that the
> *artifact* matches: `NOTES.md`, `test/` and `test-results/` are all in
> `.gcloudignore`, so a commit touching only those produces a byte-identical
> image and there is nothing to re-ship.

Three deploys that day. The first, `4f4d080` / `therachart-00056-zvt`, carried 22
commits from two sessions working in the same checkout:
the note editor's workflow groups, clinic suspend/delete, draft trash with
recovery, the demo banner, the preferred-name field, the screenshot harness and
all 24 recaptured images, the removal of every legal and regulatory claim from
the product — and on the AI side the removal of the offline reviewer,
retry-with-backoff, the `side` field on `mmt`/`pain`, and the speaker/voice
split in dictation.

The second, `ffc542a` / `therachart-00057-dhv`, was a single commit: the delete
dialog no longer names a zero it never spent.

The third, `8ea04d5` / `therachart-00058-fqm`, carried no behaviour change at
all — `test/aifail.test.js` and these notes, plus one line of `package.json`'s
test script that the runtime never executes. Deployed so the running revision
sits on the current commit rather than one behind it.

### 2026-08-21 — `8926714` / `therachart-00059-cxk`

One commit, and the largest change to what a clinic pays since the ladder
existed. `PRICING.md` carries the reasoning; the short version:

- **The chart review was running two or three times a visit, not once.**
  `chartReviewKey()` hashed every document's `_mod`, drafts included, and a
  draft autosaves on every keystroke. The unit model had always assumed one
  run. A visit cost ₱13.38, not the ₱8.84 the price was set against. The key
  is now built from **signed** documents only.
- **Insights dropped `high` → `medium`**, after the eval returned 100% at both
  over three runs against Vertex. Together with the above: ₱13.38 → ₱7.59.
- **The ladder was repriced** — ₱3,450 / ₱6,700 / ₱10,900 / ₱32,900 — the pool
  cut 10 → 6 min, and overage moved to ₱42 + ₱7 as a matched pair. January
  margins 51–60% → 69–74% at typical use, and 2–6% → 50–55% at full
  entitlement.
- **Security headers**, which the service had none of. CSP with
  `frame-ancestors 'none'`, nosniff, Referrer-Policy, a microphone-scoped
  Permissions-Policy, HSTS. One inline script became `boot.js` so
  `script-src 'self'` could hold.
- **`/api/insights` and `/api/patient-assistant` now clamp their payloads.**
  Both handed the 15 MB request body to the prompt builder, which the model
  accepts and bills rather than rejecting.
- **Six dictation defects**, the worst of which charted an active painful
  shoulder for a patient who had said in Cebuano that the pain was gone.
- The note editor's billing minutes no longer clip, the source labels read in
  the third person, each document type colours its whole page, and the landing
  page finally says what a clinic needs in order to start.

`verify-prod.sh` is 24 checks now, not 19 — the five new ones are the security
headers, which can only be seen on the running revision.

Two things deliberately NOT done, both waiting on Kim's testing rather than on
us: the charge sheet still uses **US CPT codes and Medicare's 8-minute rule**
for clinics that file PhilHealth and HMO, and **nothing collects money** — the
app meters visits, minutes and overage and can suspend a clinic, but there is
no payment integration at all.

> **The first of those is now done** (2026-09-04), out of Kim's field test.
> The charge sheet bills the clinic's own catalogue — PT01–PT06, OT01–OT06,
> ST01–ST06 and the A01–A04 add-ons — as a code, a number of units and a peso
> subtotal, and it appears on daily treatment notes only. Prices are per
> clinic, set by an admin with billing access, and **start empty**: we do not
> know what a clinic charges and a default would be billed to a patient. The
> CPT catalogue and the 8-minute rule stay in `clinical.js`, exported and
> tested, but nothing in the UI reaches them any more.
>
> **Nothing collects money is still true**, and unchanged by the above: a
> subtotal on a note is what the clinic invoices, not something we charge.

### Dictation after Kim's field test (2026-09-04)

Four of the six things the field test raised are done; the fifth is measured
and the sixth was already correct.

- **Per-section microphone** — every narrative box on a note has its own
  Dictate button, and an aimed mic skips the classifier rather than hinting to
  it. One engine, re-aimed; never two.
- **Patient-vs-therapist attribution** — largely dissolved by the above. When
  the therapist states the section, the voice question the classifier was
  guessing at no longer has to be answered. The classifier is unchanged and
  still runs for the roaming mic.
- **Abbreviations** — Google phrase adaptation on the request (probed once,
  dropped for the process if the region refuses it) plus a guarded correction
  pass on the output. `MMT`, `AROM`/`PROM`, `therex`, `HEP`.
- **Ambient noise** — `autoGainControl: false`. It was the browser default and
  it is the setting that amplifies the next plinth's conversation into this
  patient's note during every pause. It was also quietly fighting the voice
  gate, which measures a level something else was rescaling.
- **Measurements** — untouched on purpose, and pinned as a regression baseline
  in `test/parser.test.js`. The field test reported them as already correct.

**Mid-sentence language switching is NOT fixed, and is not a bug we can fix
in the parser.** The bar sends one language code per request — `fil-PH` or
`ceb-PH` — because Chirp 2 refuses a list. A therapist who code-switches
between English, Tagalog AND Bisaya in one sentence is therefore always
outside one of the two pairings, and that is where the garbling comes from.
Three things are worth knowing before anyone picks this up:

1. ~~The choice is stored per DEVICE (`localStorage: therachart-lang`) and set
   once. A tablet left on English & Tagalog in a Bisaya-speaking clinic
   degrades every Cebuano utterance, and nothing on screen says so.~~ **Done.**
   There were two doors to the wrong pairing and both are shut:

   - **A per-clinic default** (`settings.dictationLang`, on the facility
     screen). The therapist's own per-device choice still wins; this decides
     only what a device with NOTHING stored starts on. That case was neither
     rare nor visible — a new tablet, a cleared browser, a second staff
     profile or a legacy `en-US` all used to land on `fil-PH` regardless of
     where the clinic was, so a Cebuano clinic could revert with nobody
     touching the control.
   - **A transcript check.** `PR.pairingMismatch()` reads the words that came
     BACK and says when they disagree with the code they were sent under,
     above the transcript, with a one-press switch and a dismiss. It is wired
     to `drawTranscript()` — the one point all three transcript sources funnel
     through — so evidence accumulates across short live utterances instead of
     each sentence being judged alone.

   The detector is **measured, not asserted**: its corpus is the 32 real Chirp
   2 transcripts in `test/voice/baseline.json`. Under the code each was
   actually recorded with, it flags 0 of 32. With the code flipped to simulate
   a wrongly-set device it flags 12, including 4 of 4 Cebuano visits. It stays
   quiet on English-only visits by design — English rides on both codes, so
   such a visit is not evidence against either.

   Two things it deliberately does not do. It never fires on a single marker
   (a false alarm invites a correctly-set clinic to change, and every later
   visit pays), and it cannot see a recording garbled badly enough to lose its
   own Cebuano — silence is not evidence the pairing is right. Covered by
   `test/pairing.test.js` and `e2e/pairing.spec.js`.
2. Chirp 2 has no multi-language recognition in `us-central1` — the regions
   that offer it do not carry chirp_2. Verified in `test/transport.test.js`.
3. The AI clean-up pass is what currently repairs code-switched garbling, and
   it re-reads the whole transcript. It is the right place for this, not the
   live pass.

### Clinical workflow after Kim's field test (2026-09-04)

- **Doctor's communication log** on the Info tab. An order is outstanding
  until a clinician marks it actioned, and shows on Needs attention until
  then. Logging is EMR access (the front desk takes the call); signing off is
  `canDocument`, because whoever says an order was carried out has to be
  someone who could have carried it out.
- **Outcome measures scored item by item.** `clinical.js` now carries each
  instrument's answer sheet — item count, per-item scale, and which formula
  turns items into the reported score (sum / percent / mean / the DASH
  transform). A part-filled form reports `complete: false` and is never shown
  as the instrument's score.

  **The item WORDING is deliberately not in the codebase.** LEFS, DASH,
  QuickDASH, NDI, ODI and ABC are published under licence and the clinic holds
  the form, not us. Items are numbered and the therapist reads their own copy
  alongside. PSFS is the exception and is fully modelled: its activities are
  named by the patient at the visit, not printed on a form. If a clinic wants
  their licensed wording in the app, that is a per-clinic content decision and
  a conversation with them — do not "helpfully" paste the questionnaires in.
- **Goal prompts** from the note's own measurements. Every rule is derived
  from data already in the chart and states itself on screen; pressing one
  fills the form and adds nothing. There is deliberately NO rule that needs
  clinical judgement we do not have — a range of motion with no contralateral
  reading gets a baseline and a blank target rather than an invented
  normative end-range.
- **Photo capture** on the Files tab (`capture="environment"`), through the
  same upload path as any attachment, named for the moment it was taken.

**A bug worth remembering.** `suggestGoals()` was written and unit-tested
against `grade: "3"`. The parser has always stored `grade: "3/5"`. Every test
passed and the feature produced nothing at all for any real chart. The fix is
in `nextMmtGrade()`, and the guard is in `test/notefill.test.js` §2c, which
drives *dictated sentences* through the real parser into the real suggester
rather than constructing measurements by hand. Fixtures that invent a shape
test the fixture.

### The AI eval baselines are STALE, on purpose

`test/eval/cases.js` gained six assertions on 2026-09-04 (section-prose
grounding: invented region, invented number, unspoken side; plus the two that
catch a Plan written into the Treatment field). `baseline.vertex.json` and
`baseline.local.json` predate all of them, so **the next run will report a
regression that isn't one** — it is scoring more assertions than the baseline
recorded.

They were deliberately not re-saved. A baseline is only worth having if the
run behind it was clean, and no single run covered the final assertion set
without falling back:

- the one clean Vertex pass (98.8%, `FELL BACK: 0`) predates the last two
  assertions;
- every run after it fell back to the local heuristic for 14-18 case-runs and
  scored nonsense, including one that reported 79.7%.

**Vertex rate-limits hard when the eval is run back to back.** Always check
`grep -c "FELL BACK"` is 0 before believing a number, and leave several
minutes between runs. Re-save the baseline from one clean full pass:

    GEMINI_VERTEX=1 GCP_PROJECT=therachart-prod node test/eval/run.js --save-baseline

### Expect this, and don't read it as a fault

With the offline reviewer gone, **a failed AI review now shows the clinician a
dialog instead of quietly substituting a keyword pass.** Vertex's *dynamic
shared quota* — Google's shared pool, not our project limits, which are nowhere
near binding — does occasionally return 429 under load. Retry-with-backoff sits
in front of it (3 attempts on 429/5xx/timeout) and absorbs nearly all of it,
and the dialog leads with **Try again**, which normally lands.

So "AI review didn't complete" is the system working: saying so, rather than
handing a therapist a worse note and calling it an AI review. Worth knowing
before someone goes hunting through our own quota config for a problem that
isn't there.

### Three "reviewer" strings that survive on purpose

A grep for the removed offline reviewer finds three hits in `app.js`. All three
are deliberate. **Do not finish the cleanup.**

| Where | String | Why it stays |
|---|---|---|
| `app.js:3593` | `the local reviewer` | The printed attestation on a signed document. The interface names the *function*; the record names the *system*. Someone reading a note months later needs to know what actually wrote the text, and "AI" does not answer that. |
| `app.js:6106` | `offline reviewer` | The cleanup-card chip for those same historical notes. Relabelling a past local review as "AI" would be false. |
| `app.js:7414` | `built-in reviewer` | Inside a code comment explaining why that branch was rewritten. Not user-facing. |

The first two only ever render for documents reviewed **before** the
2026-08-20 deploy. Nothing produces a local review any more; these exist so the
record of one stays honest.

The general rule, worth keeping: **identity assertions keep the precise value,
the friendly surface gets the readable one.** It is the same split as legal
name vs. preferred name — a signed document and a chart header answer different
questions, and so do a signed attestation and a chip.

### Running it again

- `deploy-gcp.sh` ships the **working directory**, not a commit — the tree must
  be clean and must be what you mean to send
- it reads the live service's settings and carries them forward, **but a shell
  export beats the live value**. Run `echo "[$THERACHART_DEMO_LOGINS]"` first;
  empty is what you want. `--set-env-vars` replaces the whole environment, so
  this is not a partial update you can casually walk back, and prod is
  INVITE-only. Watch the script's own `carrying forward:` line — it should read
  `demo-logins=0  demo-invite=1`.
- `./verify-prod.sh` afterwards — 19 read-only checks, non-zero exit on failure
