import type { MatchReason, MatchResult, Profile, Solicitation } from "./types";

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

// Any NSN spelling (dashes, spaces, dots, or 13 bare digits) -> "NNNN-NN-NNN-NNNN"; null if not 13 digits.
export function normalizeNsn(input: string): string | null {
  const d = input.trim().replace(/[\s.\-\u2010-\u2015]/g, "");
  if (!/^\d{13}$/.test(d)) return null;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 9)}-${d.slice(9)}`;
}

// An NSN somewhere inside a cell, e.g. "5310-00-880-7744 WASHER" or "NSN: 5310 00 880 7744".
const NSN_IN_TEXT = /(?<!\d)\d{4}[-\s.]?\d{2}[-\s.]?\d{3}[-\s.]?\d{4}(?!\d)/g;

// Pull NSNs out of whatever a vendor pastes from Excel/CSV: any separators, header rows ignored.
// Cells with no digits (headers, item names) and short numbers (qty, price) on a line are skipped;
// a long number on a line with no valid NSN is reported as invalid so the vendor can fix it.
export function parseNsnList(text: string): { nsns: string[]; invalid: string[] } {
  const nsns = new Set<string>();
  const invalid = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const cells = line
      .split(/[,;\t|]+/)
      .map((c) => c.trim().replace(/^["']+|["']+$/g, "").trim())
      .filter(Boolean);
    const found: string[] = [];
    for (const cell of cells) {
      const whole = normalizeNsn(cell);
      if (whole) {
        found.push(whole);
        continue;
      }
      for (const m of cell.match(NSN_IN_TEXT) ?? []) {
        const n = normalizeNsn(m);
        if (n) found.push(n);
      }
    }
    if (found.length) {
      found.forEach((n) => nsns.add(n));
      continue;
    }
    for (const cell of cells) {
      if (digits(cell).length >= 9) invalid.add(cell);
    }
  }
  return { nsns: [...nsns], invalid: [...invalid] };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Why does this solicitation match the vendor's profile? Strongest reason first:
// exact NSN, then the whole FSC class, then keywords at a word start in the item or class name.
export function matchSolicitation(s: Solicitation, p: Profile): MatchResult {
  const reasons: MatchReason[] = [];
  const wanted = new Set(p.nsns.map((n) => normalizeNsn(n)).filter((n): n is string => !!n));
  for (const n of s.nsns) {
    if (wanted.has(normalizeNsn(n) ?? n)) reasons.push({ kind: "nsn", label: `NSN ${n}` });
  }
  const fscName = s.fscs.length === 1 ? s.fscNames[0] : undefined;
  for (const f of new Set(p.fscs.map((x) => digits(x).slice(0, 4)).filter((x) => x.length === 4))) {
    if (s.fscs.includes(f)) reasons.push({ kind: "fsc", label: fscName ? `FSC ${f} ${fscName}` : `FSC ${f}` });
  }
  const text = [s.nomenclature, ...s.fscNames].join(" ");
  for (const k of new Set(p.keywords.map((x) => x.trim()).filter(Boolean))) {
    if (new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(k)}`, "i").test(text)) {
      reasons.push({ kind: "keyword", label: `\u201c${k}\u201d` });
    }
  }
  return { matched: reasons.length > 0, reasons };
}

// Labels only; kept for existing callers.
export function matchReasons(s: Solicitation, p: Profile): string[] {
  return matchSolicitation(s, p).reasons.map((r) => r.label);
}

export function daysUntil(isoDate: string, today: Date): number {
  const due = new Date(`${isoDate}T00:00:00`);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((due.getTime() - start.getTime()) / 86_400_000);
}

// A code typed into the part-code filter. Its length says how specific it is:
// 2 digits = supply group (FSG), 4 = supply class (FSC), 9 = NIIN (last 9 of the NSN), 13 = exact NSN.
export type PartCode = { level: "group" | "class" | "niin" | "nsn"; code: string };

const LEVEL_BY_LENGTH: Record<number, PartCode["level"]> = { 2: "group", 4: "class", 9: "niin", 13: "nsn" };

// Many codes at once, separated by commas, spaces, tabs or new lines. Dashes are optional.
export function parsePartCodes(text: string): { codes: PartCode[]; invalid: string[] } {
  const codes = new Map<string, PartCode>();
  const invalid: string[] = [];
  for (const cell of text.split(/[\n,;\t|]+/).map((c) => c.trim()).filter(Boolean)) {
    const whole = normalizeNsn(cell); // "5305 00 123 4567" is one NSN, not four codes
    const tokens = whole ? [whole] : cell.split(/\s+/);
    for (const t of tokens) {
      const d = t.replace(/[.\-‐-―]/g, "");
      const level = /^\d+$/.test(d) ? LEVEL_BY_LENGTH[d.length] : undefined;
      if (!level) {
        invalid.push(t);
        continue;
      }
      const code = level === "nsn" ? normalizeNsn(d)! : d;
      codes.set(`${level}:${code}`, { level, code });
    }
  }
  return { codes: [...codes.values()], invalid };
}

export function matchesPartCode(s: Solicitation, c: PartCode): boolean {
  switch (c.level) {
    case "group":
      return s.fscs.some((f) => f.startsWith(c.code)) || s.nsns.some((n) => n.startsWith(c.code));
    case "class":
      return s.fscs.includes(c.code) || s.nsns.some((n) => n.startsWith(c.code));
    case "niin":
      return s.nsns.some((n) => digits(n).slice(4) === c.code);
    case "nsn":
      return s.nsns.includes(c.code);
  }
}
