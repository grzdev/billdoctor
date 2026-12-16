import { describe, expect, it } from "vitest";
import type { BillLineItem, SampleBill } from "../types/bill";
import {
  BENCHMARK_DISCLAIMER,
  BENCHMARK_SOURCES,
  CPT_BENCHMARKS,
  NCCI_BUNDLING_PAIRS,
  getCptBenchmark,
  getNcciPairsForComponent,
  getNcciPairsForParent,
} from "./cptBenchmarks";
import {
  SAMPLE_BILLS,
  getSampleBillById,
  sumBilledCents,
} from "./sampleBills";

const REQUIRED_BENCHMARK_CODES = [
  "99281",
  "99282",
  "99283",
  "99284",
  "99285",
  "99213",
  "99214",
  "99215",
  "70450",
  "70460",
  "71250",
  "74177",
  "73721",
  "72148",
  "70551",
  "71046",
  "73610",
  "85025",
  "85027",
  "80053",
  "80048",
  "80050",
  "84484",
  "93005",
  "36415",
  "96374",
  "96375",
  "96361",
  "G0463",
  "00100",
  "01999",
] as const;

const REQUIRED_NCCI_PAIRS = [
  "85025->85027",
  "80053->80048",
  "80053->82565",
  "99285->36415",
  "96374->36415",
] as const;

const EXPECTED_SAMPLE_TOTALS: Record<string, number> = {
  "er-chest-pain": 948000,
  "knee-mri-outpatient": 462000,
  "oon-anesthesia-nsa": 615000,
};

function requireBill(id: string): SampleBill {
  const bill = getSampleBillById(id);
  if (!bill) {
    throw new Error(`Missing sample bill: ${id}`);
  }
  return bill;
}

function expectIdenticalDuplicatePair(items: BillLineItem[]): void {
  expect(items).toHaveLength(2);
  const [first, second] = items;
  if (!first || !second) {
    throw new Error("Expected two duplicate lines");
  }
  expect(first.id).not.toBe(second.id);
  expect(first.serviceDate).toBe(second.serviceDate);
  expect(first.modifiers).toEqual([]);
  expect(second.modifiers).toEqual([]);
  expect(first.quantity).toBe(second.quantity);
  expect(first.billedCents).toBe(second.billedCents);
  expect(first.description).toBe(second.description);
  expect(first.providerType).toBe(second.providerType);
}

describe("CPT/HCPCS benchmarks", () => {
  it("contains 55+ unique, well-formed illustrative Medicare benchmarks", () => {
    expect(CPT_BENCHMARKS.length).toBeGreaterThanOrEqual(55);

    const codes = CPT_BENCHMARKS.map((benchmark) => benchmark.code);
    expect(new Set(codes).size).toBe(codes.length);

    for (const requiredCode of REQUIRED_BENCHMARK_CODES) {
      expect(codes).toContain(requiredCode);
    }

    for (const benchmark of CPT_BENCHMARKS) {
      expect(benchmark.code).toMatch(/^(?:\d{5}|G\d{4})$/);
      expect(benchmark.description.length).toBeGreaterThan(10);
      expect(Number.isInteger(benchmark.medicareRefCents)).toBe(true);
      expect(benchmark.medicareRefCents).toBeGreaterThan(0);

      if (benchmark.rateSetting === "anesthesia") {
        expect(Number.isInteger(benchmark.anesthesiaBaseUnits)).toBe(true);
        expect(benchmark.medicareRefCents).toBe(
          ((benchmark.anesthesiaBaseUnits ?? 0) +
            (benchmark.anesthesiaTimeUnits ?? 0)) *
            2050,
        );
      }
    }

    expect(BENCHMARK_DISCLAIMER.toLowerCase()).toContain("illustrative");
    expect(BENCHMARK_DISCLAIMER).toContain("CMS");
  });

  it("cites the real CMS, RAND, and No Surprises Act sources behind the rules", () => {
    const sourceIds = BENCHMARK_SOURCES.map((source) => source.id);
    expect(sourceIds).toEqual(
      expect.arrayContaining([
        "cms-pfs-2025",
        "cms-opps-2025",
        "cms-clfs-2025",
        "cms-ncci-ptp",
        "rand-hpt-round5",
        "nsa-45-cfr-149",
      ]),
    );

    for (const source of BENCHMARK_SOURCES) {
      expect(source.title.length).toBeGreaterThan(10);
      expect(source.citation.length).toBeGreaterThan(30);
      expect(source.supports.length).toBeGreaterThan(20);
      expect(source.url).toMatch(/^https:\/\//);
    }

    const pfs = BENCHMARK_SOURCES.find((source) => source.id === "cms-pfs-2025");
    expect(pfs?.citation).toContain("$32.3465");
    const rand = BENCHMARK_SOURCES.find(
      (source) => source.id === "rand-hpt-round5",
    );
    expect(rand?.citation).toContain("254%");
    expect(rand?.citation).toContain("400%");
    const nsa = BENCHMARK_SOURCES.find(
      (source) => source.id === "nsa-45-cfr-149",
    );
    expect(nsa?.citation).toContain("2799A-1");
    expect(BENCHMARK_DISCLAIMER).toContain("RAND");
  });

  it("looks up codes case-insensitively and tolerates whitespace", () => {
    expect(getCptBenchmark(" g0463 ")?.code).toBe("G0463");
    expect(getCptBenchmark("73721")?.medicareRefCents).toBe(20022);
    expect(getCptBenchmark("00000")).toBeUndefined();
  });
});

describe("NCCI bundling pairs", () => {
  it("has 10+ real, fully benchmarked parent/component pairs with citations", () => {
    expect(NCCI_BUNDLING_PAIRS.length).toBeGreaterThanOrEqual(10);

    const pairKeys = new Set<string>();

    for (const pair of NCCI_BUNDLING_PAIRS) {
      const key = `${pair.parentCode}->${pair.componentCode}`;

      expect(pairKeys.has(key)).toBe(false);
      pairKeys.add(key);

      expect(pair.parentCode).not.toBe(pair.componentCode);
      expect(getCptBenchmark(pair.parentCode), `Missing parent ${key}`).toBeDefined();
      expect(
        getCptBenchmark(pair.componentCode),
        `Missing component ${key}`,
      ).toBeDefined();
      expect(pair.rationale.length).toBeGreaterThan(15);
      expect(pair.citation).toContain("NCCI");
      expect(pair.citation).toContain(`${pair.parentCode}/${pair.componentCode}`);
    }

    for (const requiredPair of REQUIRED_NCCI_PAIRS) {
      expect(pairKeys.has(requiredPair)).toBe(true);
    }
  });

  it("supports parent and component lookups for the audit engine", () => {
    expect(
      getNcciPairsForParent("80053").map((pair) => pair.componentCode),
    ).toEqual(expect.arrayContaining(["80048", "82565"]));

    expect(
      getNcciPairsForComponent("36415").map((pair) => pair.parentCode),
    ).toEqual(expect.arrayContaining(["99285", "96374"]));

    expect(getNcciPairsForParent("nope")).toEqual([]);
  });
});

describe("sample bills", () => {
  it("provides three bills with exact integer-cent totals and benchmarked codes", () => {
    expect(SAMPLE_BILLS).toHaveLength(3);

    for (const bill of SAMPLE_BILLS) {
      expect(sumBilledCents(bill.items)).toBe(
        EXPECTED_SAMPLE_TOTALS[bill.id] ?? -1,
      );
      expect(getSampleBillById(bill.id)).toBe(bill);
      expect(bill.sourceNote).toContain("Reconstructed, de-identified case");
      expect(bill.sourceNote.toLowerCase()).toContain("fictional");

      const itemIds = bill.items.map((item) => item.id);
      expect(new Set(itemIds).size).toBe(itemIds.length);

      for (const item of bill.items) {
        expect(Number.isInteger(item.billedCents)).toBe(true);
        expect(item.billedCents).toBeGreaterThan(0);
        expect(Number.isInteger(item.quantity)).toBe(true);
        expect(item.quantity).toBeGreaterThan(0);
        expect(item.serviceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(item.modifiers).toBeInstanceOf(Array);
        expect(getCptBenchmark(item.cptCode)).toBeDefined();
      }
    }

    expect(getSampleBillById("not-a-bill")).toBeUndefined();
  });

  it("ER bill includes duplicate CT, unbundled BMP/venipuncture, and level-5 upcoding check", () => {
    const er = requireBill("er-chest-pain");
    expect(er.isEmergency).toBe(true);
    expect(er.facilityInNetwork).toBe(true);

    const ctHeadLines = er.items.filter((item) => item.cptCode === "70450");
    expectIdenticalDuplicatePair(ctHeadLines);
    expect(ctHeadLines[0]?.billedCents).toBe(165000);

    const codes = er.items.map((item) => item.cptCode);
    expect(codes).toEqual(
      expect.arrayContaining(["99285", "80053", "80048", "96374", "36415"]),
    );
    expect(er.patientScenario).toContain("99284");
    expect(
      er.items.find((item) => item.cptCode === "99285")?.billedCents,
    ).toBe(185000);
  });

  it("knee bill includes >6x MRI markup, duplicate G0463, and unbundled CBC", () => {
    const knee = requireBill("knee-mri-outpatient");
    expect(knee.isEmergency).toBe(false);
    expect(knee.facilityInNetwork).toBe(true);

    const mri = knee.items.find((item) => item.cptCode === "73721");
    const mriBenchmark = getCptBenchmark("73721");
    if (!mri || !mriBenchmark) {
      throw new Error("Knee MRI line or benchmark is missing");
    }
    expect(mri.billedCents).toBeGreaterThan(mriBenchmark.medicareRefCents * 6);
    expect(mri.billedCents).toBe(178000);

    const facilityFees = knee.items.filter((item) => item.cptCode === "G0463");
    expectIdenticalDuplicatePair(facilityFees);
    expect(facilityFees[0]?.billedCents).toBe(52000);

    const cbcWithDiff = knee.items.find((item) => item.cptCode === "85025");
    const cbcWithoutDiff = knee.items.find((item) => item.cptCode === "85027");
    expect(cbcWithDiff).toBeDefined();
    expect(cbcWithoutDiff).toBeDefined();
    expect(cbcWithDiff?.serviceDate).toBe(cbcWithoutDiff?.serviceDate);
  });

  it("NSA bill has an out-of-network anesthesiologist at an in-network hospital for emergency care", () => {
    const nsa = requireBill("oon-anesthesia-nsa");
    expect(nsa.isEmergency).toBe(true);
    expect(nsa.facilityInNetwork).toBe(true);

    const anesthesia = nsa.items.find((item) => item.cptCode === "00840");
    if (!anesthesia) {
      throw new Error("Anesthesia line is missing");
    }

    expect(anesthesia.providerType).toBe("physician");
    expect(anesthesia.inNetwork).toBe(false);
    expect(anesthesia.isEmergency).toBe(true);
    expect(anesthesia.billedCents).toBe(540000);
    expect(getCptBenchmark("00840")?.anesthesiaBaseUnits).toBe(6);
    expect(getCptBenchmark("00840")?.anesthesiaTimeUnits).toBe(14);
    expect(getCptBenchmark("00840")?.medicareRefCents).toBe(41000);

    const otherLines = nsa.items.filter((item) => item.id !== anesthesia.id);
    expect(otherLines.length).toBeGreaterThan(0);
    expect(otherLines.every((item) => item.inNetwork === true)).toBe(true);
    expect(nsa.patientScenario).toContain("149.110");
    expect(nsa.patientScenario).toContain("149.410");
  });
});
