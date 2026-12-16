/**
 * BillDoctor domain types.
 *
 * Money rule: every monetary value is an integer number of U.S. cents
 * (`*Cents`). Never store dollars as floats — format only at the edge/UI.
 */

export interface BillLineItem {
  /** Stable identifier, unique within a bill. */
  id: string;
  /** Date of service in ISO `YYYY-MM-DD` form. */
  serviceDate: string;
  /** CPT or HCPCS Level II code, e.g. "99285", "73721", or "G0463". */
  cptCode: string;
  /** Billing modifiers such as "26", "TC", "59", or "91"; empty when none. */
  modifiers: string[];
  /** Plain-English description as it appears on the bill or a normalized label. */
  description: string;
  /** Number of service units. For anesthesia this is the total unit count when billed that way. */
  quantity: number;
  /** Extended line charge in integer cents (unit charge × quantity). */
  billedCents: number;
  /** Who furnished the service; used for facility/professional and NSA logic. */
  providerType?: "facility" | "physician" | "ancillary";
  /** Whether the furnishing provider was in the patient's network. */
  inNetwork?: boolean;
  /** Whether the service was furnished as emergency care. */
  isEmergency?: boolean;
}

export type AuditFlagType =
  | "duplicate"
  | "unbundling"
  | "markup"
  | "upcoding"
  | "nsa";

export interface AuditFinding {
  /** Stable identifier for the finding, unique within a report. */
  id: string;
  /** The `BillLineItem.id` this finding applies to. */
  lineItemId: string;
  /** Audit category. */
  type: AuditFlagType;
  /** High = strong, high-dollar, or statutory exposure; medium = review/negotiation item. */
  severity: "high" | "medium";
  /** Short red-pen headline for the line item. */
  title: string;
  /** Plain-English explanation of why the charge is flagged. */
  explanation: string;
  /** Human-readable legal, coding, or CMS citation supporting the finding. */
  citation: string;
  /** Illustrative Medicare benchmark in cents, or null when no benchmark applies (e.g. a duplicate). */
  medicareRefCents: number | null;
  /** Fair allowed target for this line in cents under the finding (may be 0 for duplicates/components). */
  fairTargetCents: number;
  /** Estimated overcharge in cents: billedCents minus fairTargetCents, floored at zero. */
  estimatedOverchargeCents: number;
}

export interface SampleBill {
  /** URL-safe sample identifier, e.g. "er-chest-pain". */
  id: string;
  title: string;
  subtitle: string;
  facilityName: string;
  /** Short clinical and billing context used by the sample picker and audit copy. */
  patientScenario: string;
  /**
   * Plain-English provenance note explaining which publicized US billing
   * patterns and pricing sources the reconstructed, de-identified case models.
   */
  sourceNote: string;
  isEmergency: boolean;
  facilityInNetwork: boolean;
  items: BillLineItem[];
}

export interface BillAuditReport {
  billTitle: string;
  facilityName: string;
  items: BillLineItem[];
  findings: AuditFinding[];
  /** Sum of all line-item billedCents, in integer cents. */
  totalBilledCents: number;
  /** Sum of fair targets after applying all findings, in integer cents. */
  totalFairTargetCents: number;
  /** Sum of estimatedOverchargeCents across all findings, in integer cents. */
  totalFlaggedOverchargeCents: number;
}
