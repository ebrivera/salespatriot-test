import { loadFeed } from "./data";
import type { Solicitation } from "./types";

export const SET_ASIDES = ["unrestricted", "small_business", "hubzone", "sdvosb", "wosb"] as const;
export type SetAside = (typeof SET_ASIDES)[number];

export type Filter = {
  nsns: string[];
  fscs: string[];
  keywords: string[];
  setAsides: SetAside[];
  dueWithinDays?: number;
  openOnly: boolean;
  minQty?: number;
  firstArticle?: boolean;
};

export type AskResult = {
  solicitation: string;
  nomenclature: string;
  nsns: string[];
  fscs: string[];
  setAsideLabel: string;
  returnByDate: string;
  daysLeft: number | null;
  totalQuantity: number;
  lineCount: number;
  firstArticle: boolean;
  techDocs: boolean;
  isOpen: boolean;
  dibbsUrl: string;
};

const DAY = 86_400_000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};
const daysUntil = (iso: string) => {
  const t = Date.parse(iso + "T00:00:00Z");
  return Number.isNaN(t) ? null : Math.round((t - today()) / DAY);
};
const digits = (s: string) => s.replace(/\D/g, "");

const strArr = (v: unknown, max = 20): string[] =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 60)).filter(Boolean).slice(0, max)
    : [];
const posNum = (v: unknown, max: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), max) : undefined;

// Coerce anything (model output, user JSON) into a safe Filter.
export function sanitizeFilter(raw: unknown): Filter {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const nsns = strArr(o.nsns).map(digits).filter((d) => d.length === 13);
  const fscs = strArr(o.fscs).map(digits).filter((d) => d.length === 4);
  const setAsides = strArr(o.setAsides).filter((s): s is SetAside => (SET_ASIDES as readonly string[]).includes(s));
  return {
    nsns: [...new Set(nsns)].map((d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 9)}-${d.slice(9)}`),
    fscs: [...new Set(fscs)],
    keywords: [...new Set(strArr(o.keywords, 8).map((k) => k.toLowerCase()))],
    setAsides: [...new Set(setAsides)],
    dueWithinDays: posNum(o.dueWithinDays, 365),
    openOnly: o.openOnly === false ? false : true,
    minQty: posNum(o.minQty, 1e9),
    firstArticle: typeof o.firstArticle === "boolean" ? o.firstArticle : undefined,
  };
}

function matches(s: Solicitation, f: Filter): boolean {
  if (f.openOnly && !s.isOpen) return false;
  if (f.nsns.length) {
    const want = new Set(f.nsns.map(digits));
    if (!s.nsns?.some((n) => want.has(digits(n)))) return false;
  }
  if (f.fscs.length && !s.fscs?.some((c) => f.fscs.includes(c))) return false;
  if (f.setAsides.length && !f.setAsides.includes(s.setAsideLabel as SetAside)) return false;
  if (f.dueWithinDays !== undefined) {
    const d = daysUntil(s.returnByDate);
    if (d === null || d < 0 || d > f.dueWithinDays) return false;
  }
  if (f.minQty !== undefined && (s.totalQuantity ?? 0) < f.minQty) return false;
  if (f.firstArticle !== undefined && !!s.firstArticle !== f.firstArticle) return false;
  if (f.keywords.length) {
    const hay = [s.nomenclature, ...(s.fscNames ?? [])].join(" ").toLowerCase();
    // Match on word stems so "valves" finds "VALVE".
    if (!f.keywords.some((k) => hay.includes(k.replace(/(es|s)$/, "")))) return false;
  }
  return true;
}

export async function runFilter(filter: Filter): Promise<{ results: AskResult[]; total: number }> {
  const { solicitations } = await loadFeed();
  const hits = solicitations.filter((s) => matches(s, filter));
  hits.sort((a, b) => (a.returnByDate ?? "").localeCompare(b.returnByDate ?? ""));
  return {
    total: hits.length,
    results: hits.slice(0, 25).map((s) => ({
      solicitation: s.solicitation,
      nomenclature: s.nomenclature,
      nsns: s.nsns ?? [],
      fscs: s.fscs ?? [],
      setAsideLabel: s.setAsideLabel ?? "unrestricted",
      returnByDate: s.returnByDate,
      daysLeft: daysUntil(s.returnByDate),
      totalQuantity: s.totalQuantity,
      lineCount: s.lineCount,
      firstArticle: !!s.firstArticle,
      techDocs: !!s.techDocs,
      isOpen: !!s.isOpen,
      dibbsUrl: s.dibbsUrl,
    })),
  };
}

const STOP = new Set(
  "a an and any anything are all at be by can do due for from get give has have i in is it items me my need of on open or please rfq rfqs set aside asides setaside show solicitation solicitations some that the there this those to under us want week weeks what whats which with within next days day today tomorrow month nsn fsc qty quantity first article small business woman women owned veteran service disabled hubzone wosb sdvosb unrestricted find list over more than at least".split(
    " ",
  ),
);

export function ruleParse(question: string): Filter {
  const q = question.slice(0, 500);
  const lower = q.toLowerCase();
  const nsns = [...q.matchAll(/\b\d{4}-?\d{2}-?\d{3}-?\d{4}\b/g)].map((m) => m[0]);
  const stripped = q.replace(/\b\d{4}-?\d{2}-?\d{3}-?\d{4}\b/g, " ");
  const fscs = [...stripped.matchAll(/\b\d{4}\b/g)].map((m) => m[0]).filter((n) => !/^20\d\d$/.test(n));

  const setAsides: SetAside[] = [];
  if (/\bwosb\b|wom[ae]n/.test(lower)) setAsides.push("wosb");
  if (/\bsdvosb\b|veteran/.test(lower)) setAsides.push("sdvosb");
  if (/hub\s?zone/.test(lower)) setAsides.push("hubzone");
  if (/small[\s-]business|\bsb\b/.test(lower)) setAsides.push("small_business");
  if (/unrestricted/.test(lower)) setAsides.push("unrestricted");

  let dueWithinDays: number | undefined;
  const n = lower.match(/(\d+)\s*days?/);
  if (n) dueWithinDays = Number(n[1]);
  else if (/this week|next 7/.test(lower)) dueWithinDays = 7;
  else if (/next week/.test(lower)) dueWithinDays = 14;
  else if (/today/.test(lower)) dueWithinDays = 0.5;
  else if (/tomorrow/.test(lower)) dueWithinDays = 1;
  else if (/this month/.test(lower)) dueWithinDays = 31;

  const qty = lower.match(/(?:qty|quantity|at least|over|more than)\s*(\d+)/);
  const firstArticle = /first article/.test(lower) ? !/no first article|without first article/.test(lower) : undefined;

  const keywords = stripped
    .toLowerCase()
    .replace(/[^a-z\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

  return sanitizeFilter({
    nsns,
    fscs,
    keywords,
    setAsides,
    dueWithinDays: dueWithinDays && dueWithinDays < 1 ? 1 : dueWithinDays,
    openOnly: !/closed|awarded|all status/.test(lower),
    minQty: qty ? Number(qty[1]) : undefined,
    firstArticle,
  });

}
