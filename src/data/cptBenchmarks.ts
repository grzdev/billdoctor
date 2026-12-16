/**
 * BillDoctor — CPT/HCPCS benchmark reference and NCCI bundling pairs.
 *
 * IMPORTANT: These are ILLUSTRATIVE CMS Medicare reference benchmarks, not
 * official quotes or a guarantee of payment. Rates are integer-cent
 * approximations of calendar-year 2025 national amounts drawn from the CMS
 * Medicare Physician Fee Schedule (PFS), Hospital Outpatient Prospective
 * Payment System (OPPS), Clinical Laboratory Fee Schedule (CLFS), and
 * anesthesia base-unit conversion. They are before geographic adjustment,
 * sequestration, payer contracting, and claim-specific payment rules.
 *
 * Always confirm the current CMS files and the current quarterly NCCI PTP
 * edits before citing a figure in a dispute.
 */

export type BenchmarkCategory =
  | "emergency"
  | "office"
  | "ct"
  | "mri"
  | "xray"
  | "lab"
  | "cardiology"
  | "infusion"
  | "facility"
  | "anesthesia";

export type BenchmarkRateSetting =
  | "pfs-facility"
  | "pfs-nonfacility"
  | "opps"
  | "clfs"
  | "anesthesia";

export interface CptBenchmark {
  /** CPT or HCPCS Level II code, uppercase. */
  code: string;
  /** Plain-English description of the service. */
  description: string;
  /** Service family used for display and grouping. */
  category: BenchmarkCategory;
  /** Which CMS payment system the illustrative benchmark approximates. */
  rateSetting: BenchmarkRateSetting;
  /** Illustrative national Medicare reference amount in integer cents. */
  medicareRefCents: number;
  /** Anesthesia base units only; present when `rateSetting` is "anesthesia". */
  anesthesiaBaseUnits?: number;
  /**
   * Typical anesthesia time units included in the benchmark, when the entry
   * represents a complete case rather than the base-unit component alone.
   */
  anesthesiaTimeUnits?: number;
  /** Caveats specific to this code. */
  notes?: string;
}

export interface NcciBundlingPair {
  /** The comprehensive / column-one service. */
  parentCode: string;
  /** The component / column-two service that is bundled into the parent. */
  componentCode: string;
  /** Plain-English reason the component is not separately payable with the parent. */
  rationale: string;
  /** Coding-manual and NCCI edit citation. */
  citation: string;
}

export interface BenchmarkSource {
  /** Stable identifier for UI keys and citation references. */
  id: string;
  /** Short display label (kept as an alias of title for compatibility). */
  label: string;
  /** Human-readable source title. */
  title: string;
  /** Publishing agency or organization. */
  publisher: string;
  /** Publication or data year. */
  year: string;
  /** Full citation sentence suitable for a dispute letter or audit receipt. */
  citation: string;
  /** Public source URL. */
  url: string;
  /** Which BillDoctor benchmarks or audit rules this source supports. */
  supports: string;
}

export const BENCHMARK_YEAR = 2025;

export const BENCHMARK_DISCLAIMER =
  "Illustrative CMS Medicare reference benchmarks only. Amounts are integer-cent approximations of CY 2025 national rates (PFS with its $32.3465 conversion factor, OPPS/APC, CLFS, and anesthesia units) before geographic adjustment, sequestration, and claim-specific rules. Commercial fair targets are informed by the RAND Hospital Price Transparency Study Round 5.0 (2024), which found US commercial hospital prices averaged about 254% of Medicare while chargemaster sticker prices frequently exceed 400%–1,000% of Medicare. Not quotes, bills, legal or medical advice, or guarantees of payment. Actual allowed amounts vary by locality, setting, payer contract, and date of service.";

/**
 * Public sources behind the audit rules and illustrative benchmarks.
 * Displayed in the Audit Ledger's "Benchmark Sources & Methodology" drawer.
 */
export const BENCHMARK_SOURCES: readonly BenchmarkSource[] = [
  {
    id: "cms-pfs-2025",
    label: "CMS CY 2025 Medicare Physician Fee Schedule (PFS)",
    title: "CY 2025 Medicare Physician Fee Schedule (PFS)",
    publisher: "Centers for Medicare & Medicaid Services (CMS)",
    year: "2025",
    citation:
      "CMS CY 2025 Medicare Physician Fee Schedule national payment amounts, conversion factor $32.3465; national baselines are shown before geographic practice cost index (GPCI) adjustment and sequestration.",
    url: "https://www.cms.gov/medicare/payment/fee-schedules/physician",
    supports:
      "E/M visits (99281–99285, 99213–99215, 99291–99292), imaging, ECG, infusion services, and anesthesia base/time units (illustrative $20.50 per unit).",
  },
  {
    id: "cms-opps-2025",
    label: "CMS CY 2025 Hospital OPPS / APC Addenda A & B",
    title: "CY 2025 Hospital Outpatient Prospective Payment System (OPPS / APC) Addenda A & B",
    publisher: "Centers for Medicare & Medicaid Services (CMS)",
    year: "2025",
    citation:
      "CMS CY 2025 Hospital OPPS/APC national unadjusted payment rates from the quarterly Addenda A & B updates (e.g., APC 5012 for G0463).",
    url: "https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient-pps/quarterly-addenda-updates",
    supports:
      "Hospital outpatient clinic facility fee G0463 and facility-side context for hospital-based imaging and emergency claims.",
  },
  {
    id: "cms-clfs-2025",
    label: "CMS CY 2025 Clinical Laboratory Fee Schedule (CLFS)",
    title: "CY 2025 Clinical Laboratory Fee Schedule (CLFS)",
    publisher: "Centers for Medicare & Medicaid Services (CMS)",
    year: "2025",
    citation:
      "CMS CY 2025 Clinical Laboratory Fee Schedule national limitation amounts for lab tests, panels, and routine venipuncture.",
    url: "https://www.cms.gov/medicare/payment/fee-schedules/clinical-laboratory-fee-schedule-clfs/files",
    supports:
      "Lab benchmarks such as 85025/85027, 80053/80048, 84484, 36415, and other CLFS-priced tests.",
  },
  {
    id: "cms-ncci-ptp",
    label: "CMS National Correct Coding Initiative (NCCI) PTP Edits",
    title: "National Correct Coding Initiative (NCCI) Procedure-to-Procedure (PTP) Edits & Policy Manual",
    publisher: "Centers for Medicare & Medicaid Services (CMS)",
    year: "2025",
    citation:
      "CMS Medicare NCCI Policy Manual and quarterly NCCI Procedure-to-Procedure (PTP) edit files, CY 2025.",
    url: "https://www.cms.gov/medicare/payment/fee-schedules/physician/national-correct-coding-initiative-ncci-edits",
    supports:
      "Unbundling rules (e.g., 85025→85027, 80053→80048, 80053→82565, 96374→36415) and duplicate-service coding policy.",
  },
  {
    id: "rand-hpt-round5",
    label: "RAND Hospital Price Transparency Study — Round 5.0 (2024)",
    title: "Hospital Price Transparency Study — Round 5.0",
    publisher: "RAND Corporation",
    year: "2024",
    citation:
      "Whaley CM, Kerber R, Wang D, Kofner A, Briscombe B. Prices Paid to Hospitals by Private Health Plans: Findings from Round 5 of an Employer-Led Transparency Initiative. RAND Corporation, 2024. Commercial hospital prices averaged approximately 254% of Medicare in 2022; public chargemaster sticker prices frequently exceed 400%–1,000% of Medicare.",
    url: "https://www.rand.org/pubs/research_reports/RRA1144-2.html",
    supports:
      "The 200% commercial fair target used in markup and NSA findings, and the chargemaster markup screen (3.5× Medicare; high severity at 5×+).",
  },
  {
    id: "nsa-45-cfr-149",
    label: "Federal No Surprises Act — 45 CFR Part 149 / PHS Act § 2799A-1",
    title: "No Surprises Act — 45 CFR Part 149 & Public Health Service Act § 2799A-1",
    publisher: "U.S. Departments of Health and Human Services, Labor, and the Treasury (eCFR)",
    year: "2022 (as amended)",
    citation:
      "Federal No Surprises Act, 45 CFR §§ 149.110 and 149.410 (emergency services) and § 149.420 (non-emergency ancillary services at participating facilities); Public Health Service Act § 2799A-1.",
    url: "https://www.ecfr.gov/current/title-45/part-149",
    supports:
      "No Surprises Act protections against out-of-network balance billing in emergencies and for out-of-network ancillary providers at in-network facilities.",
  },
];

const IMAGING_GLOBAL_NOTE =
  "Global PFS benchmark (technical + professional component). Hospital OPPS facility payment is separate.";

const INFUSION_NOTE =
  "PFS non-facility benchmark; hospital payment rules may package infusion services into the facility claim.";

const ANESTHESIA_NOTE =
  "Illustrative base-unit component only: base units × $20.50 conversion factor. Excludes time units, medical direction, and locality adjustment.";

const ANESTHESIA_CONVERSION_FACTOR_CENTS = 2050;

/**
 * 79 high-frequency U.S. hospital, emergency, imaging, lab, outpatient, and
 * anesthesia codes. Every sample-bill line references a code in this table.
 */
export const CPT_BENCHMARKS: readonly CptBenchmark[] = [
  // ── Emergency department evaluation & management ───────────────────────
  {
    code: "99281",
    description:
      "Emergency department visit, level 1 — minor problem with straightforward medical decision making.",
    category: "emergency",
    rateSetting: "pfs-facility",
    medicareRefCents: 1100,
  },
  {
    code: "99282",
    description:
      "Emergency department visit, level 2 — low-complexity problem or medical decision making.",
    category: "emergency",
    rateSetting: "pfs-facility",
    medicareRefCents: 4043,
  },
  {
    code: "99283",
    description:
      "Emergency department visit, level 3 — moderate-complexity problem or medical decision making.",
    category: "emergency",
    rateSetting: "pfs-facility",
    medicareRefCents: 6825,
  },
  {
    code: "99284",
    description:
      "Emergency department visit, level 4 — high-complexity problem or medical decision making.",
    category: "emergency",
    rateSetting: "pfs-facility",
    medicareRefCents: 11645,
  },
  {
    code: "99285",
    description:
      "Emergency department visit, level 5 — high-complexity medical decision making or a severe, potentially life-threatening condition.",
    category: "emergency",
    rateSetting: "pfs-facility",
    medicareRefCents: 16885,
  },
  {
    code: "99291",
    description:
      "Critical care, first 30–74 minutes — evaluation and management of a critically ill or injured patient.",
    category: "emergency",
    rateSetting: "pfs-facility",
    medicareRefCents: 20572,
  },
  {
    code: "99292",
    description:
      "Critical care, each additional 30 minutes (add-on to 99291).",
    category: "emergency",
    rateSetting: "pfs-facility",
    medicareRefCents: 10286,
  },

  // ── Office / outpatient evaluation & management ────────────────────────
  {
    code: "99211",
    description:
      "Office or outpatient visit, established patient, level 1 — brief service that may not require the physician's presence.",
    category: "office",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 2262,
  },
  {
    code: "99212",
    description:
      "Office or outpatient visit, established patient, level 2 — straightforward medical decision making.",
    category: "office",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 5505,
  },
  {
    code: "99213",
    description:
      "Office or outpatient visit, established patient, level 3 — low-complexity medical decision making.",
    category: "office",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 8914,
  },
  {
    code: "99214",
    description:
      "Office or outpatient visit, established patient, level 4 — moderate-complexity medical decision making.",
    category: "office",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 12548,
  },
  {
    code: "99215",
    description:
      "Office or outpatient visit, established patient, level 5 — high-complexity medical decision making.",
    category: "office",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 17670,
  },

  // ── Computed tomography (CT) ───────────────────────────────────────────
  {
    code: "70450",
    description: "CT scan of the head or brain without contrast dye.",
    category: "ct",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 10500,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "70460",
    description: "CT scan of the head or brain with contrast dye.",
    category: "ct",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 14500,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "71250",
    description: "CT scan of the chest without contrast dye.",
    category: "ct",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 13100,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "71260",
    description: "CT scan of the chest with contrast dye.",
    category: "ct",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 19500,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "74176",
    description: "CT scan of the abdomen and pelvis without contrast dye.",
    category: "ct",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 24000,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "74177",
    description: "CT scan of the abdomen and pelvis with contrast dye.",
    category: "ct",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 30000,
    notes: IMAGING_GLOBAL_NOTE,
  },

  // ── Magnetic resonance imaging (MRI) ───────────────────────────────────
  {
    code: "73721",
    description:
      "MRI of a lower-extremity joint (most commonly the knee) without contrast dye.",
    category: "mri",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 20022,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "72148",
    description: "MRI of the lumbar spine without contrast dye.",
    category: "mri",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 19900,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "70551",
    description: "MRI of the brain without contrast dye.",
    category: "mri",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 19300,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "70552",
    description: "MRI of the brain with contrast dye.",
    category: "mri",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 28000,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "70553",
    description: "MRI of the brain without and with contrast dye.",
    category: "mri",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 33171,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "72158",
    description: "MRI of the lumbar spine without and with contrast dye.",
    category: "mri",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 33000,
    notes: IMAGING_GLOBAL_NOTE,
  },

  // ── X-ray / radiography ────────────────────────────────────────────────
  {
    code: "71045",
    description: "Chest X-ray, 1 view.",
    category: "xray",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 2525,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "71046",
    description: "Chest X-ray, 2 views.",
    category: "xray",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 3267,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "73610",
    description: "Ankle X-ray, complete — 3 views.",
    category: "xray",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 3500,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "73560",
    description: "Knee X-ray, 1–2 views.",
    category: "xray",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 3300,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "73562",
    description: "Knee X-ray, 3 views.",
    category: "xray",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 3800,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "73630",
    description: "Foot X-ray, complete — 3 or more views.",
    category: "xray",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 4600,
    notes: IMAGING_GLOBAL_NOTE,
  },
  {
    code: "72100",
    description: "Lumbosacral spine X-ray, 2–3 views.",
    category: "xray",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 4000,
    notes: IMAGING_GLOBAL_NOTE,
  },

  // ── Laboratory / pathology / venipuncture (CLFS) ───────────────────────
  {
    code: "36415",
    description: "Routine venipuncture — blood draw from a vein.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 909,
  },
  {
    code: "80048",
    description:
      "Basic metabolic panel (BMP) — 8 chemistry tests covering electrolytes, kidney function, glucose, and calcium.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 846,
  },
  {
    code: "80050",
    description:
      "General health panel — combines a comprehensive metabolic panel, CBC with differential, and TSH.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 3513,
    notes:
      "Illustrative benchmark is the sum of the three CLFS component rates (80053 + 85025 + 84443). Medicare contractor pricing for 80050 can vary.",
  },
  {
    code: "80053",
    description:
      "Comprehensive metabolic panel (CMP) — 14 chemistry tests covering electrolytes, kidney function, liver function, glucose, and proteins.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 1056,
  },
  {
    code: "80061",
    description:
      "Lipid panel — total cholesterol, HDL cholesterol, and triglycerides.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 1339,
  },
  {
    code: "81003",
    description: "Urinalysis, automated, without microscopy.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 225,
  },
  {
    code: "82306",
    description: "Vitamin D, 25-hydroxy, blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 2960,
  },
  {
    code: "82374",
    description: "Carbon dioxide (bicarbonate) blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 488,
  },
  {
    code: "82435",
    description: "Chloride blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 460,
  },
  {
    code: "82465",
    description: "Total cholesterol blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 436,
  },
  {
    code: "82565",
    description: "Creatinine blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 512,
  },
  {
    code: "82607",
    description: "Vitamin B12 blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 1508,
  },
  {
    code: "82728",
    description: "Ferritin blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 1363,
  },
  {
    code: "82947",
    description: "Quantitative blood glucose test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 393,
  },
  {
    code: "83036",
    description: "Hemoglobin A1c (glycated hemoglobin) blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 971,
  },
  {
    code: "83540",
    description: "Serum iron blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 647,
  },
  {
    code: "83718",
    description: "HDL cholesterol, direct measurement.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 819,
  },
  {
    code: "84132",
    description: "Potassium blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 476,
  },
  {
    code: "84295",
    description: "Sodium blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 481,
  },
  {
    code: "84443",
    description: "Thyroid-stimulating hormone (TSH) blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 1680,
  },
  {
    code: "84478",
    description: "Triglycerides blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 574,
  },
  {
    code: "84484",
    description:
      "Troponin, quantitative — cardiac muscle injury marker used in chest-pain workups.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 1247,
  },
  {
    code: "84520",
    description: "Blood urea nitrogen (BUN) blood test.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 396,
  },
  {
    code: "85025",
    description:
      "Complete blood count (CBC) with automated white blood cell differential.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 777,
  },
  {
    code: "85027",
    description: "Complete blood count (CBC) without differential.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 647,
  },
  {
    code: "87086",
    description: "Urine culture, quantitative colony count.",
    category: "lab",
    rateSetting: "clfs",
    medicareRefCents: 807,
  },

  // ── Cardiology / electrocardiography ───────────────────────────────────
  {
    code: "93000",
    description:
      "12-lead electrocardiogram (ECG), global — tracing plus interpretation and report.",
    category: "cardiology",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 3000,
  },
  {
    code: "93005",
    description: "Electrocardiogram, tracing only (no interpretation).",
    category: "cardiology",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 1800,
  },
  {
    code: "93010",
    description: "Electrocardiogram, interpretation and report only.",
    category: "cardiology",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 1200,
  },

  // ── Intravenous infusions and pushes ───────────────────────────────────
  {
    code: "96360",
    description:
      "Intravenous hydration infusion, initial 31–60 minutes.",
    category: "infusion",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 3004,
    notes: INFUSION_NOTE,
  },
  {
    code: "96361",
    description:
      "Intravenous hydration infusion, each additional hour (add-on to 96360).",
    category: "infusion",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 1166,
    notes: INFUSION_NOTE,
  },
  {
    code: "96365",
    description:
      "Therapeutic intravenous infusion, initial up to 1 hour.",
    category: "infusion",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 5791,
    notes: INFUSION_NOTE,
  },
  {
    code: "96366",
    description:
      "Therapeutic intravenous infusion, each additional hour (add-on to 96365).",
    category: "infusion",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 1940,
    notes: INFUSION_NOTE,
  },
  {
    code: "96374",
    description:
      "Intravenous push, initial substance (e.g., an antiemetic or analgesic).",
    category: "infusion",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 3396,
    notes: INFUSION_NOTE,
  },
  {
    code: "96375",
    description:
      "Intravenous push, each additional substance (add-on to 96374).",
    category: "infusion",
    rateSetting: "pfs-nonfacility",
    medicareRefCents: 1415,
    notes: INFUSION_NOTE,
  },

  // ── Hospital outpatient facility fee ───────────────────────────────────
  {
    code: "G0463",
    description:
      "Hospital outpatient clinic visit — facility fee for assessment and management of a patient.",
    category: "facility",
    rateSetting: "opps",
    medicareRefCents: 12887,
    notes:
      "OPPS national unadjusted rate (APC 5012). Wage index and off-campus site-neutral rules can change the actual payment.",
  },

  // ── Anesthesia (00100–01999): base-unit component only ─────────────────
  {
    code: "00100",
    description:
      "Anesthesia for procedures on the salivary glands, including biopsy.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 4 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 4,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "00142",
    description: "Anesthesia for eye procedures; lens surgery.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 4 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 4,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "00144",
    description: "Anesthesia for eye procedures; corneal transplant.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 5 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 5,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "00400",
    description:
      "Anesthesia for procedures on the integumentary system of the anterior trunk.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 3 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 3,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "00790",
    description:
      "Anesthesia for intraperitoneal procedures in the upper abdomen, including laparoscopy.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 7 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 7,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "00840",
    description:
      "Anesthesia for intraperitoneal procedures in the lower abdomen, including laparoscopy (e.g., appendectomy).",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: (6 + 14) * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 6,
    anesthesiaTimeUnits: 14,
    notes:
      "Illustrative complete allowance for a typical 70-minute laparoscopic appendectomy: 6 base units + 14 time units (20 units) × $20.50 conversion factor. Actual time units vary with the anesthesia record; excludes medical direction and locality adjustment.",
  },
  {
    code: "01382",
    description: "Anesthesia for arthroscopic procedures of the knee joint.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 5 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 5,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "01402",
    description:
      "Anesthesia for open or arthroscopic knee joint procedures, including total knee arthroplasty.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 8 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 8,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "01960",
    description: "Anesthesia for vaginal delivery only.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 5 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 5,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "01961",
    description: "Anesthesia for cesarean delivery only.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 5 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 5,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "01967",
    description:
      "Neuraxial labor analgesia/analgesia for vaginal delivery.",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 4 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 4,
    notes: ANESTHESIA_NOTE,
  },
  {
    code: "01999",
    description: "Unlisted anesthesia procedure(s).",
    category: "anesthesia",
    rateSetting: "anesthesia",
    medicareRefCents: 3 * ANESTHESIA_CONVERSION_FACTOR_CENTS,
    anesthesiaBaseUnits: 3,
    notes:
      "Illustrative placeholder only; unlisted anesthesia services are carrier-priced. Not a published base-unit value.",
  },
];

const normalizeCode = (code: string): string => code.trim().toUpperCase();

export const CPT_BENCHMARK_BY_CODE: Readonly<Record<string, CptBenchmark>> =
  Object.freeze(
    Object.fromEntries(
      CPT_BENCHMARKS.map((benchmark) => [benchmark.code, benchmark]),
    ),
  );

/** Look up a benchmark by CPT/HCPCS code (case-insensitive, whitespace-tolerant). */
export function getCptBenchmark(code: string): CptBenchmark | undefined {
  return CPT_BENCHMARK_BY_CODE[normalizeCode(code)];
}

// ── NCCI bundling pairs ──────────────────────────────────────────────────

const NCCI_LAB_PANEL_CITATION =
  "CMS Medicare NCCI Policy Manual, Ch. VIII (Pathology & Laboratory Services) — organ/disease-oriented panel components are not separately reportable";

const NCCI_RADIOLOGY_CITATION =
  "CMS Medicare NCCI Policy Manual, Ch. IX (Radiology Services) — a more complete radiographic study includes a limited study of the same anatomy";

const NCCI_EM_CITATION =
  "CMS Medicare NCCI Policy Manual, Ch. VII (Evaluation & Management Services) — routine venipuncture is included in the E/M service";

const NCCI_INFUSION_CITATION =
  "CMS Medicare NCCI Policy Manual, Ch. VI (Medicine Services and Procedures) — infusion/injection services include vascular access";

const NCCI_ECG_CITATION =
  "CMS Medicare NCCI Policy Manual, Ch. VI (Medicine Services and Procedures) — a global diagnostic service includes its technical and professional components";

function ncciCitation(
  manualChapter: string,
  parentCode: string,
  componentCode: string,
): string {
  return `${manualChapter}; CMS Medicare NCCI PTP Edit File (${parentCode}/${componentCode}), CY 2025.`;
}

/**
 * Real parent → component bundling relationships (column-one → column-two).
 * These are the highest-yield pairs for hospital and outpatient bill audits.
 */
export const NCCI_BUNDLING_PAIRS: readonly NcciBundlingPair[] = [
  // CBC
  {
    parentCode: "85025",
    componentCode: "85027",
    rationale:
      "A CBC with automated differential already includes the CBC measurement; 85027 is a component and should not be paid again for the same blood draw.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "85025", "85027"),
  },

  // Comprehensive metabolic panel (80053)
  {
    parentCode: "80053",
    componentCode: "80048",
    rationale:
      "The comprehensive metabolic panel (80053) contains every analyte in the basic metabolic panel (80048); the BMP is not separately payable.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "80048"),
  },
  {
    parentCode: "80053",
    componentCode: "82565",
    rationale: "Creatinine is one of the 14 analytes included in the CMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "82565"),
  },
  {
    parentCode: "80053",
    componentCode: "82947",
    rationale: "Glucose is included in the CMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "82947"),
  },
  {
    parentCode: "80053",
    componentCode: "84520",
    rationale: "Blood urea nitrogen (BUN) is included in the CMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "84520"),
  },
  {
    parentCode: "80053",
    componentCode: "84295",
    rationale: "Sodium is included in the CMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "84295"),
  },
  {
    parentCode: "80053",
    componentCode: "84132",
    rationale: "Potassium is included in the CMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "84132"),
  },
  {
    parentCode: "80053",
    componentCode: "82374",
    rationale: "Bicarbonate (CO2) is included in the CMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "82374"),
  },
  {
    parentCode: "80053",
    componentCode: "82435",
    rationale: "Chloride is included in the CMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80053", "82435"),
  },

  // General health panel (80050)
  {
    parentCode: "80050",
    componentCode: "80053",
    rationale: "The general health panel includes a comprehensive metabolic panel.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80050", "80053"),
  },
  {
    parentCode: "80050",
    componentCode: "85025",
    rationale:
      "The general health panel includes a CBC with automated differential.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80050", "85025"),
  },
  {
    parentCode: "80050",
    componentCode: "84443",
    rationale: "The general health panel includes a TSH test.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80050", "84443"),
  },

  // Lipid panel (80061)
  {
    parentCode: "80061",
    componentCode: "82465",
    rationale: "The lipid panel includes total cholesterol.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80061", "82465"),
  },
  {
    parentCode: "80061",
    componentCode: "83718",
    rationale: "The lipid panel includes HDL cholesterol.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80061", "83718"),
  },
  {
    parentCode: "80061",
    componentCode: "84478",
    rationale: "The lipid panel includes triglycerides.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80061", "84478"),
  },

  // Basic metabolic panel (80048)
  {
    parentCode: "80048",
    componentCode: "82565",
    rationale: "Creatinine is included in the BMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80048", "82565"),
  },
  {
    parentCode: "80048",
    componentCode: "82947",
    rationale: "Glucose is included in the BMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80048", "82947"),
  },
  {
    parentCode: "80048",
    componentCode: "84520",
    rationale: "Blood urea nitrogen (BUN) is included in the BMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80048", "84520"),
  },
  {
    parentCode: "80048",
    componentCode: "84295",
    rationale: "Sodium is included in the BMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80048", "84295"),
  },
  {
    parentCode: "80048",
    componentCode: "84132",
    rationale: "Potassium is included in the BMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80048", "84132"),
  },
  {
    parentCode: "80048",
    componentCode: "82374",
    rationale: "Bicarbonate (CO2) is included in the BMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80048", "82374"),
  },
  {
    parentCode: "80048",
    componentCode: "82435",
    rationale: "Chloride is included in the BMP.",
    citation: ncciCitation(NCCI_LAB_PANEL_CITATION, "80048", "82435"),
  },

  // Radiology
  {
    parentCode: "71046",
    componentCode: "71045",
    rationale:
      "A two-view chest X-ray includes the single-view study; a limited view of the same anatomy is not separately payable.",
    citation: ncciCitation(NCCI_RADIOLOGY_CITATION, "71046", "71045"),
  },

  // Evaluation & management → venipuncture
  {
    parentCode: "99285",
    componentCode: "36415",
    rationale:
      "Routine venipuncture is considered part of the emergency department E/M service and is not separately payable on the same date.",
    citation: ncciCitation(NCCI_EM_CITATION, "99285", "36415"),
  },
  {
    parentCode: "99214",
    componentCode: "36415",
    rationale:
      "Routine venipuncture is bundled into the office/outpatient E/M service.",
    citation: ncciCitation(NCCI_EM_CITATION, "99214", "36415"),
  },

  // Infusion / IV push → venipuncture
  {
    parentCode: "96374",
    componentCode: "36415",
    rationale:
      "An initial IV push includes establishing vascular access; routine venipuncture is not separately billed for the same encounter.",
    citation: ncciCitation(NCCI_INFUSION_CITATION, "96374", "36415"),
  },
  {
    parentCode: "96375",
    componentCode: "36415",
    rationale:
      "An additional IV push uses the access already established for the initial push; venipuncture remains bundled.",
    citation: ncciCitation(NCCI_INFUSION_CITATION, "96375", "36415"),
  },
  {
    parentCode: "96360",
    componentCode: "36415",
    rationale:
      "IV hydration includes vascular access; routine venipuncture is not separately payable.",
    citation: ncciCitation(NCCI_INFUSION_CITATION, "96360", "36415"),
  },
  {
    parentCode: "96365",
    componentCode: "36415",
    rationale:
      "Therapeutic IV infusion includes vascular access; routine venipuncture is not separately payable.",
    citation: ncciCitation(NCCI_INFUSION_CITATION, "96365", "36415"),
  },

  // ECG global → components
  {
    parentCode: "93000",
    componentCode: "93005",
    rationale:
      "A global ECG includes the tracing component; billing 93005 separately duplicates it.",
    citation: ncciCitation(NCCI_ECG_CITATION, "93000", "93005"),
  },
  {
    parentCode: "93000",
    componentCode: "93010",
    rationale:
      "A global ECG includes the interpretation and report; billing 93010 separately duplicates it.",
    citation: ncciCitation(NCCI_ECG_CITATION, "93000", "93010"),
  },
];

/** All NCCI pairs where the given code is the comprehensive parent service. */
export function getNcciPairsForParent(parentCode: string): NcciBundlingPair[] {
  const normalized = normalizeCode(parentCode);
  return NCCI_BUNDLING_PAIRS.filter(
    (pair) => pair.parentCode === normalized,
  );
}

/** All NCCI pairs where the given code is the bundled component service. */
export function getNcciPairsForComponent(
  componentCode: string,
): NcciBundlingPair[] {
  const normalized = normalizeCode(componentCode);
  return NCCI_BUNDLING_PAIRS.filter(
    (pair) => pair.componentCode === normalized,
  );
}
