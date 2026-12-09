import type { Profile, Solicitation } from "./types";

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

// Why does this solicitation match the vendor's profile? Strongest reason first:
// exact NSN, then the whole FSC category, then keywords in the item or category name.
export function matchReasons(s: Solicitation, p: Profile): string[] {
  const reasons: string[] = [];
  const nsns = new Set(s.nsns.map(digits));
  if (p.nsns.some((n) => nsns.has(digits(n)))) reasons.push("NSN");
  for (const f of p.fscs) {
    if (s.fscs.includes(digits(f))) reasons.push(`FSC ${digits(f)}`);
  }
  const text = [s.nomenclature, ...s.fscNames].join(" ").toLowerCase();
  for (const k of p.keywords) {
    if (text.includes(k.toLowerCase())) reasons.push(`“${k}”`);
  }
  return reasons;
}

export function daysUntil(isoDate: string, today: Date): number {
  const due = new Date(`${isoDate}T00:00:00`);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((due.getTime() - start.getTime()) / 86_400_000);
}
