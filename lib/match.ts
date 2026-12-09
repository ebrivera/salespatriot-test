import type { Profile, Rfq } from "./types";

export const EMPTY_PROFILE: Profile = { keywords: [], nsns: [], fscs: [] };

export const SAMPLE_PROFILE: Profile = {
  keywords: ["bolt", "screw", "washer"],
  nsns: ["5310-00-880-7744"],
  fscs: ["5305", "5306"],
};

const digits = (s: string) => s.replace(/\D/g, "");

// Split a textarea's contents on commas or new lines.
export function parseList(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isProfileEmpty(p: Profile) {
  return !p.keywords.length && !p.nsns.length && !p.fscs.length;
}

// Why does this RFQ match the vendor's profile? Strongest reason first.
export function matchReasons(rfq: Rfq, p: Profile): string[] {
  const reasons: string[] = [];
  const nsn = digits(rfq.nsn);
  if (p.nsns.some((n) => digits(n) === nsn)) reasons.push("NSN");
  if (p.fscs.some((f) => digits(f) === rfq.fsc)) reasons.push(`FSC ${rfq.fsc}`);
  const name = rfq.nomenclature.toLowerCase();
  for (const k of p.keywords) {
    if (name.includes(k.toLowerCase())) reasons.push(`“${k}”`);
  }
  return reasons;
}

export function daysUntil(isoDate: string, today: Date): number {
  const due = new Date(`${isoDate}T00:00:00`);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((due.getTime() - start.getTime()) / 86_400_000);
}
