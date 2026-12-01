import { describe, expect, it } from "vitest";
import { isSalaryLine } from "@/lib/market/rule-extract";

describe("salary extraction", () => {
  it("rejects benefits and company figures (INR 1,500 false positive)", () => {
    for (const l of [
      "Birthday or wedding anniversary gift of INR 1500",
      "Group Mediclaim insurance coverage of INR 500,000 for employee + spouse",
      "Backed by strong fundamentals, Collegedunia has crossed ₹200 Cr in revenue and turned profitable",
      "Referral bonus of ₹10,000",
    ]) expect(isSalaryLine(l)).toBe(false);
  });
  it("keeps real pay lines", () => {
    for (const l of [
      "Salary: ₹10–14 lakh per year, depending on experience.",
      "CTC 4 LPA",
      "Salary: 18k -20k",
      "Stipend: ₹25,000 per month",
      "Annual compensation of INR 5,00,000–6,00,000 (5–6 LPA)",
    ]) expect(isSalaryLine(l)).toBe(true);
  });
  it("a bare currency amount without a pay keyword is not salary", () => {
    expect(isSalaryLine("Orders above ₹499 ship free")).toBe(false);
  });
});
