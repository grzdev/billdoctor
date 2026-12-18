# BillDoctor

> **Hospital bills are written in code. Read yours in red ink.**

**Live Demo:** [https://billldoctor.netlify.app/](https://billldoctor.netlify.app/)  
**Demo Video:** Coming soon

BillDoctor is a client-first medical bill auditor that reads hospital invoices, finds likely overcharges with deterministic CPT/NCCI/Medicare rules, and turns selected findings into a dispute letter, a 3-minute phone script, a portable JSON receipt, and a live billing-desk call rehearsal.

---

## Why It Exists

Hospital itemized statements are dense, coded, and often priced far above what Medicare or a fair commercial contract would pay. BillDoctor gives patients a red pen: every line is checked in integer cents, every finding is cited, and every dollar of disputed savings is traceable to a selected finding.

- **Private by default:** PDFs, CSVs, and pasted text are parsed locally in the browser.
- **Deterministic by design:** the audit engine never relies on an LLM for money math.
- **AI is optional:** connect a Fireworks API key to use open-weight models for messy OCR/layout text extraction and live call rehearsal; without a key, the app stays in Local Deterministic Mode with a deterministic Demo Rehearsal.
- **No dead ends:** every action — sample load, file upload, paste, add line, toggle finding, copy, download, print, rehearse — is wired end to end.

---

## How It Works — Hybrid Architecture

```
(1) Ingest                         (2) Audit                         (3) Resolve
Browser-local PDF/CSV/Text   →   Deterministic integer-cent   →   Dispute Letter (print to PDF)
+ optional Fireworks AI          CPT audit engine (5 rules)       3-Min Phone Script
  open-weight scanner            anti-double-counting              Audit JSON Receipt
  live ms + tok/s telemetry      per-line strongest reduction      Live Call Rehearsal
```

### 1. Ingest — Local first, AI optional

- **Local extraction:** `pdfjs-dist` extracts selectable PDF text entirely in the browser with a Vite-resolved worker. Image-only scanned PDFs contain no selectable text and require OCR before text extraction; they cannot be parsed directly. `parseCsvBill` handles comma/tab itemized statements; `parseRawBillText` pulls CPT/HCPCS codes, dates, descriptions, and dollar amounts from messy pasted or PDF-extracted text.
- **Fireworks Open-Weight scanner:** when a Fireworks API key is connected, PDF/TXT uploads and pasted text offer **“Scan with Fireworks AI (Open-Weight)”** via `https://api.fireworks.ai/inference/v1/chat/completions`. The model returns strict JSON line items that are validated and sanitized into integer-cent `BillLineItem[]`; the UI shows a monospace telemetry pill with real wall-clock `ms`, `tok/s`, model name, and line count. With no key, local parsing runs automatically.
- **Import Review:** parsed files and pasted text stop at an Import Review step showing recognized charges, negative credits/adjustments (never flipped into positive charges), and unrecognized dollar-bearing lines that can be fixed and included. Partial-import notes carry into the letter, phone script, and JSON receipt.
- **API key handling and consent:** the key lives only in React state and this tab's `sessionStorage`, and is sent only to `api.fireworks.ai`. Your bill stays on this device by default; explicit consent is required before bill text is sent to Fireworks, and extracted text can be previewed first.

### 2. Audit — Deterministic, integer cents, zero drift

Every monetary value is an integer number of U.S. cents. Five rules run in stable order:

| Rule | What triggers it | Fair target / reduction |
|---|---|---|
| **1. Duplicate** | Same CPT/HCPCS and service date repeats without modifier `59`, `76`, `77`, `91`, `XE`, `XS`, `XP`, or `XU` | Fair target `$0`; full repeat charge flagged |
| **2. NCCI PTP Unbundling** | A component code is billed on the same date as its NCCI Procedure-to-Procedure parent without modifier `59` or `XE` | Fair target `$0`; full component charge flagged |
| **3. No Surprises Act** | Out-of-network line in emergency care, or out-of-network ancillary care at an in-network facility (45 CFR §§ 149.110, 149.410, 149.420; PHS Act § 2799A-1) | 200% of illustrative Medicare (35% of billed when no benchmark exists), capped at billed |
| **4. Chargemaster Markup** | Billed charge exceeds `3.5×` illustrative Medicare (`high` severity at `5×+`) | 200% of Medicare fair anchor, capped at billed |
| **5. Level-5 ER Upcoding Review** | CPT `99285` with a positive charge | Conservative incremental premium between `99285` and `99284`, or `$0` when already at/below the Level-4 benchmark; prompts for itemized UB-04 and physician documentation |

**Anti-double-counting invariant:** when multiple findings touch the same line, selected totals apply only the single highest reduction for that line, capped at the line's billed amount. Therefore disputed savings can never exceed the total billed, and toggling findings updates every total, letter, phone script, JSON receipt, and rehearsal prompt live.

### 3. Resolve — From ledger to action

- **Dispute Letter:** live-editable patient/account/visit/facility fields, Copy, Download `.txt`, and Print / Save PDF. `@media print` outputs only the formal letter on plain white paper.
- **3-Min Phone Script:** tailored opening, talking points, and expandable objection/rebuttal cards based on the selected findings.
- **Audit JSON:** timestamped, formatted receipt with disclaimer, selected findings, and exact integer-cent totals; copy or download.
- **Live Call Rehearsal:** chat simulator grounded in the exact selected findings. With a Fireworks key, each turn calls an open-weight model and shows real `ms` + `tok/s` telemetry on every reply. Without a key, **Demo Rehearsal Mode** provides three deterministic billing-rep objections tied to the actual flagged CPT codes, with coaching tips.

---

## Published Data Sources

Benchmarks in `src/data/cptBenchmarks.ts` are **illustrative CY 2025 national reference amounts** shown before geographic adjustment, sequestration, and claim-specific rules. The sources behind the audit rules are exported in `BENCHMARK_SOURCES` and displayed in the Audit Ledger's **Benchmark Sources & Methodology** drawer.

| Source | What it grounds | Link |
|---|---|---|
| **CMS CY 2025 Medicare Physician Fee Schedule (PFS)** — conversion factor **$32.3465** | E/M visits, imaging, ECG, infusions, anesthesia base/time units | [cms.gov PFS](https://www.cms.gov/medicare/payment/fee-schedules/physician) |
| **CMS CY 2025 Hospital OPPS / APC Addenda A & B** | Hospital outpatient facility reference rates (e.g., G0463 / APC 5012) | [CMS OPPS quarterly addenda](https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient-pps/quarterly-addenda-updates) |
| **CMS CY 2025 Clinical Laboratory Fee Schedule (CLFS)** | Lab panels, individual tests, and venipuncture | [CMS CLFS files](https://www.cms.gov/medicare/payment/fee-schedules/clinical-laboratory-fee-schedule-clfs/files) |
| **CMS National Correct Coding Initiative (NCCI) PTP Edits & Policy Manual** | Unbundling pairs (e.g., 85025→85027, 80053→80048, 80053→82565, 96374→36415) and duplicate-service policy | [CMS NCCI edits](https://www.cms.gov/medicare/payment/fee-schedules/physician/national-correct-coding-initiative-ncci-edits) |
| **RAND Hospital Price Transparency Study — Round 5.0 (2024)** | Commercial hospital prices averaged **~254% of Medicare** in 2022; chargemaster sticker prices frequently exceed **400%–1,000%** of Medicare. Informs the conservative 200% fair anchor and 3.5×/5× markup screen. | [RAND RRA1144-2](https://www.rand.org/pubs/research_reports/RRA1144-2.html) |
| **Federal No Surprises Act — 45 CFR Part 149 / PHS Act § 2799A-1** | Protections against out-of-network balance bills in emergencies and for out-of-network ancillary providers at in-network facilities | [45 CFR Part 149 (eCFR)](https://www.ecfr.gov/current/title-45/part-149) |

The three sample bills are **reconstructed, de-identified, fictional cases** modeled on publicized U.S. billing patterns (KFF Health News / NPR “Bill of the Month” ER CT + Level-5 99285 cases, RAND Round 5.0 chargemaster ratios, and CMS No Surprises Act IDR / balance-billing cases). Each sample carries its own `sourceNote`, shown on the Intake card and in the Audit Ledger methodology drawer. Sample totals remain exact:

| Sample bill | Billed | Disputed reduction | Fair target |
|---|---:|---:|---:|
| `er-chest-pain` — ER Visit, Chest Pain & CT Workup | $9,480.00 | $8,274.30 | $1,205.70 |
| `knee-mri-outpatient` — Outpatient Knee MRI & Ortho Follow-up | $4,620.00 | $2,840.28 | $1,779.72 |
| `oon-anesthesia-nsa` — Out-of-Network Anesthesiologist Balance Bill | $6,150.00 | $5,215.16 | $934.84 |

---

## Fireworks Open-Weight AI

Implemented in `src/lib/fireworksClient.ts` with direct browser calls to:

```
https://api.fireworks.ai/inference/v1/chat/completions
```

- **Default model:** `accounts/fireworks/models/llama-v3p3-70b-instruct`
- **Additional options:** `accounts/fireworks/models/deepseek-v3p1` or any custom Fireworks model ID
- **Extraction:** strict JSON-array prompt; never invents charges; sanitizes into integer-cent `BillLineItem[]`; handles fenced/extra-text JSON; friendly auth/network/JSON errors
- **Telemetry:** real wall-clock `latencyMs` and `tokensPerSec = usage.completion_tokens / (latencyMs / 1000)` shown in the ledger pill and on every live rehearsal reply
- **Live rehearsal:** `runBillingDeskTurn` grounds the billing-rep role-play in the current report, selected findings, totals, and citations
- **Demo fallback:** no key required — deterministic Demo Rehearsal Mode with three CPT-specific objections and coaching tips

---

## Built with Fireworks Nexus

All committed code in this repository — scaffold, deterministic audit engine, parsers, letter/script generator, UI components, Fireworks client, tests, and documentation — was built in **OpenCode via Fireworks Nexus Auto (open-weight models only)**. No closed-weight model was used for architecture, code generation, UI polish, tests, or documentation. External QA reviews were used only to identify edge-case test scenarios and UX defects for the open-weight build to fix.

---

## Local Setup & Verification

Requires Node.js **22.13+ or 24+** (recommended: Node 24) for `pdfjs-dist`.

```bash
npm install
npm test          # Vitest: 87 tests across 4 files
npm run dev       # Vite dev server
npm run build     # tsc --noEmit && vite build
npm run preview   # preview production build
```

Netlify deployment is preconfigured in `netlify.toml` (`publish = "dist"` with SPA fallback `/* → /index.html 200`).

### Project Structure

```
src/
  components/     Header, IntakeDesk, AuditLedger, ActionKit, FireworksBoostBar, Modal
  data/           cptBenchmarks.ts, sampleBills.ts, data.test.ts
  lib/            auditEngine.ts, parsers.ts, letterGenerator.ts,
                  fireworksClient.ts, rehearsalDemo.ts, browser.ts
  types/          bill.ts
  App.tsx         state wiring: report, selected findings, editable items, telemetry
  index.css       Red-Pen Clinical Ledger theme + print-only letter rules
```

---

## Honest Disclaimer

**Informational billing audit tool — not legal or medical advice.** Benchmarks are illustrative CY 2025 CMS Medicare reference amounts and are not official quotes, bills, or guarantees of payment. Actual allowed amounts vary by locality, setting, payer contract, and date of service. Sample facilities, patients, and charges are fictional. Always verify current CMS files, NCCI quarterly edits, and your own plan documents before sending a dispute or making a payment decision.
