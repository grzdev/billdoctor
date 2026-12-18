import { describe, expect, it } from "vitest";
import { parseCsvBill, parseRawBillText } from "./parsers";

describe("parser accuracy regressions", () => {
  it("parses hyphenated CPT modifiers in raw text and CSV", () => {
    const raw = `2025-03-14 84484-91 Troponin, quantitative $210.00
2025-03-14 70450-59 CT head without contrast $1,650.00
2025-03-14 99285 Emergency department visit, level 5 $1,850.00`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(3);
    expect(result.items[0]).toMatchObject({
      cptCode: "84484",
      modifiers: ["91"],
      billedCents: 21000,
      quantity: 1,
    });
    expect(result.items[1]).toMatchObject({
      cptCode: "70450",
      modifiers: ["59"],
      billedCents: 165000,
    });
    expect(result.items[2]).toMatchObject({
      cptCode: "99285",
      modifiers: [],
    });
    expect(result.credits).toEqual([]);
    expect(result.unrecognizedLines).toEqual([]);

    const csv = `service_date,cpt_code,modifiers,description,quantity,billed_amount
2025-03-14,84484-91,,Troponin quantitative,1,"$210.00"
2025-03-14,70450-59,,CT head without contrast,1,"$1,650.00"`;

    const csvResult = parseCsvBill(csv);
    expect(csvResult.items[0]).toMatchObject({
      cptCode: "84484",
      modifiers: ["91"],
      billedCents: 21000,
    });
    expect(csvResult.items[1]).toMatchObject({
      cptCode: "70450",
      modifiers: ["59"],
      billedCents: 165000,
    });
  });

  it("merges inline hyphenated modifiers with a separate modifier column", () => {
    const csv = `date,cpt,modifier,description,qty,amount
2025-03-14,70450-59,XE,CT head,1,$1,650.00`;

    const { items } = parseCsvBill(csv);
    expect(items[0]).toMatchObject({
      cptCode: "70450",
      modifiers: ["59", "XE"],
      billedCents: 165000,
    });
  });

  it("parses explicit quantities qty 3, x3, and Qty: 3 in raw text", () => {
    const raw = `2025-03-14 97110 Therapeutic exercise qty 3 $150.00
2025-03-14 97110 Therapeutic exercise x3 $150.00
2025-03-14 97110 Therapeutic exercise Qty: 3 $150.00
2025-03-14 99213 Office visit $90.00`;

    const { items } = parseRawBillText(raw);
    expect(items.map((item) => item.quantity)).toEqual([3, 3, 3, 1]);
    expect(items[0]?.description).toBe("Therapeutic exercise");
    expect(items[1]?.description).toBe("Therapeutic exercise");
    expect(items[2]?.description).toBe("Therapeutic exercise");
    expect(items[0]?.billedCents).toBe(15000);
  });

  it("keeps negative credits and adjustments separate and never flips them positive", () => {
    const raw = `2025-03-14 70450 CT head without contrast $1,650.00
2025-03-14 70450-59 CT head adjustment -$200.00
($200.00) Billing adjustment
Credit -200.00
- $200.00 Courtesy discount`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.billedCents).toBe(165000);
    expect(result.credits).toHaveLength(4);
    expect(result.credits.map((credit) => credit.amountCents)).toEqual([
      -20000, -20000, -20000, -20000,
    ]);
    expect(result.credits[0]).toMatchObject({
      cptCode: "70450",
      modifiers: ["59"],
      amountCents: -20000,
    });
    expect(result.credits[2]?.description).toContain("Credit");
    expect(result.unrecognizedLines).toEqual([]);
  });

  it("separates negative CSV credits and credit-keyword rows", () => {
    const csv = `service_date,cpt_code,modifier,description,quantity,billed_amount
2025-03-14,70450,,CT head without contrast,1,"$1,650.00"
2025-03-14,70450-59,,Duplicate CT credit,1,-$200.00
2025-03-14,,,Billing adjustment,1,($200.00)
2025-03-14,,,Credit adjustment,1,200.00`;

    const result = parseCsvBill(csv);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.billedCents).toBe(165000);
    expect(result.credits).toHaveLength(3);
    expect(result.credits.map((credit) => credit.amountCents)).toEqual([
      -20000, -20000, -20000,
    ]);
    expect(result.credits[0]).toMatchObject({
      cptCode: "70450",
      modifiers: ["59"],
    });
  });

  it("returns dollar-bearing lines without a CPT code as unrecognizedLines instead of dropping them", () => {
    const raw = `2025-03-14 99213 Office visit $90.00
2025-03-14 Supplies $55.00
Total $145.00`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.cptCode).toBe("99213");
    expect(result.unrecognizedLines).toHaveLength(1);
    expect(result.unrecognizedLines[0]).toMatchObject({
      description: "Supplies",
      amountCents: 5500,
      serviceDate: "2025-03-14",
      reason: "No 5-character CPT/HCPCS code found",
    });
    expect(result.unrecognizedLines[0]?.rawText).toContain("Supplies $55.00");

    const csv = `service_date,cpt_code,description,quantity,billed_amount
2025-03-14,99213,Office visit,1,$90.00
2025-03-14,Supplies,Medical supplies,1,$55.00
Total,,,,"$145.00"`;

    const csvResult = parseCsvBill(csv);
    expect(csvResult.items).toHaveLength(1);
    expect(csvResult.unrecognizedLines).toHaveLength(1);
    expect(csvResult.unrecognizedLines[0]).toMatchObject({
      description: "Medical supplies",
      amountCents: 5500,
    });
  });

  it("never turns Unicode minus (U+2212) or trailing-minus amounts into positive charges", () => {
    const raw = `2025-03-14 70450 CT head without contrast $1,650.00
2025-03-14 70450 CT head adjustment −$200.00
2025-03-14 70450 CT head adjustment $150.00-
2025-03-14 70450 CT head adjustment $125.00−
2025-03-14 70450 CT head adjustment 75.00-`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.billedCents).toBe(165000);
    expect(result.credits).toHaveLength(4);
    expect(result.credits.map((credit) => credit.amountCents)).toEqual([
      -20000, -15000, -12500, -7500,
    ]);
    expect(result.credits.every((credit) => credit.amountCents < 0)).toBe(true);
  });

  it("parses Unicode minus and trailing-minus CSV amounts as credits", () => {
    const csv = `service_date,cpt_code,description,quantity,billed_amount
2025-03-14,70450,CT head,1,"$1,650.00"
2025-03-14,70450,Adjustment one,1,"−$200.00"
2025-03-14,70450,Adjustment two,1,"150.00-"
2025-03-14,70450,Adjustment three,1,"$125.00−"`;

    const result = parseCsvBill(csv);
    expect(result.items).toHaveLength(1);
    expect(result.credits.map((credit) => credit.amountCents)).toEqual([
      -20000, -15000, -12500,
    ]);
  });

  it("handles whole-dollar amounts and never misreads monetary values as CPT codes", () => {
    const raw = `2025-03-14 99213 Office visit $90.00
Supplies $55
Supplies $12345.00
2025-03-14 70450 CT head $1,650`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.cptCode).toBe("99213");
    expect(result.items[1]).toMatchObject({
      cptCode: "70450",
      billedCents: 165000,
    });
    expect(result.unrecognizedLines).toHaveLength(2);
    expect(result.unrecognizedLines[0]).toMatchObject({
      description: "Supplies",
      amountCents: 5500,
      reason: "No 5-character CPT/HCPCS code found",
    });
    expect(result.unrecognizedLines[1]).toMatchObject({
      description: "Supplies",
      amountCents: 1234500,
      reason: "No 5-character CPT/HCPCS code found",
    });
    // 12345 from $12345.00 must never appear as a CPT line item.
    expect(result.items.some((item) => item.cptCode === "12345")).toBe(false);

    const csv = `service_date,cpt_code,description,quantity,billed_amount
2025-03-14,Supplies,Supplies,1,$55
2025-03-14,$12345.00,Supplies,1,$12345.00`;

    const csvResult = parseCsvBill(csv);
    expect(csvResult.items).toEqual([]);
    expect(csvResult.unrecognizedLines).toHaveLength(2);
    expect(csvResult.unrecognizedLines[0]?.amountCents).toBe(5500);
    expect(csvResult.unrecognizedLines[1]?.amountCents).toBe(1234500);
  });

  it("flags lines containing multiple monetary amounts for manual review", () => {
    const raw = `2025-03-14 70450 CT head $1,650.00 $1,850.00
2025-03-14 80053 CMP $320.00
Supplies $55.00 $65.00`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.cptCode).toBe("80053");
    expect(result.unrecognizedLines).toHaveLength(2);
    expect(result.unrecognizedLines[0]).toMatchObject({
      serviceDate: "2025-03-14",
      reason: "Multiple monetary amounts on line — manual review required",
    });
    expect(result.unrecognizedLines[0]?.description).toBe("CT head");
    expect(result.unrecognizedLines[1]).toMatchObject({
      description: "Supplies",
      reason: "Multiple monetary amounts on line — manual review required",
    });

    const csv = `service_date,cpt_code,description,quantity,billed_amount
2025-03-14,70450,CT head,1,"$1,650.00 / $1,850.00"
2025-03-14,80053,CMP,1,$320.00`;

    const csvResult = parseCsvBill(csv);
    expect(csvResult.items).toHaveLength(1);
    expect(csvResult.unrecognizedLines).toHaveLength(1);
    expect(csvResult.unrecognizedLines[0]?.reason).toBe(
      "Multiple monetary amounts on line — manual review required",
    );
  });

  it("treats leading or trailing CR credit indicators as credits, never positive charges", () => {
    const raw = `2025-03-14 70450 CT head $200.00 CR
CR 2025-03-14 70450 CT head $150.00
2025-03-14 99213 Office visit $90.00 CR.
2025-03-14 85025 CBC $20.00`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      cptCode: "85025",
      billedCents: 2000,
    });
    expect(result.credits).toHaveLength(3);
    expect(result.credits.map((credit) => credit.amountCents)).toEqual([
      -20000, -15000, -9000,
    ]);
    expect(result.credits.every((credit) => credit.amountCents < 0)).toBe(true);

    const csv = `service_date,cpt_code,description,quantity,billed_amount
2025-03-14,70450,CT head,1,"$200.00 CR"
2025-03-14,CR 70450,CT head,1,"$150.00"
2025-03-14,99213,Office visit,1,$90.00`;

    const csvResult = parseCsvBill(csv);
    expect(csvResult.items).toHaveLength(1);
    expect(csvResult.items[0]?.cptCode).toBe("99213");
    expect(csvResult.credits.map((credit) => credit.amountCents)).toEqual([
      -20000, -15000,
    ]);
  });

  it("parses single-decimal monetary amounts as exact cents, not truncated dollars", () => {
    const raw = `2025-03-14 99213 Office visit $123.4
2025-03-14 70450 CT head $123.45
2025-03-14 85025 CBC 123.4
Supplies $55.5`;

    const result = parseRawBillText(raw);
    expect(result.items.map((item) => item.billedCents)).toEqual([
      12340, 12345, 12340,
    ]);
    expect(result.items[0]?.billedCents).toBe(12340);
    expect(result.items[0]?.billedCents).not.toBe(12300);
    expect(result.unrecognizedLines).toHaveLength(1);
    expect(result.unrecognizedLines[0]).toMatchObject({
      description: "Supplies",
      amountCents: 5550,
    });

    const csv = `service_date,cpt_code,description,quantity,billed_amount
2025-03-14,99213,Office visit,1,$123.4
2025-03-14,70450,CT head,1,$123.45`;

    const csvResult = parseCsvBill(csv);
    expect(csvResult.items.map((item) => item.billedCents)).toEqual([
      12340, 12345,
    ]);
  });

  it("handles a mix of recognized charges, credits, and unrecognized lines", () => {
    const raw = `2025-03-14 99285 Emergency department visit, level 5 $1,850.00
2025-03-14 84484-91 Troponin, quantitative $210.00
2025-03-14 70450 CT head without contrast -$200.00
2025-03-14 Supplies $55.00`;

    const result = parseRawBillText(raw);
    expect(result.items).toHaveLength(2);
    expect(result.credits).toHaveLength(1);
    expect(result.unrecognizedLines).toHaveLength(1);
    expect(result.credits[0]?.amountCents).toBe(-20000);
    expect(result.unrecognizedLines[0]?.amountCents).toBe(5500);
  });
});
