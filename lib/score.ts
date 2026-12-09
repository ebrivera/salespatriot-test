import { daysUntil, matchSolicitation, normalizeNsn } from "./match";

// Transparent, rule-based "Bid fit" score. No ML: every point comes from a rule
// that shows up as a reason. It is an estimate of fit, not a win probability.

export type ScoreProfile = {
  setAsideEligible: string[];
  nsns: string[];
  fscs: string[];
  keywords: string[];
  size?: string;
};

export type ScoreInput = {
  setAsideLabel?: string;
  returnByDate?: string;
  isOpen?: boolean;
  rfqKind?: string;
  firstArticle?: boolean;
  nsns?: string[];
  fscs?: string[];
  fscNames?: string[];
  nomenclature?: string;
  approvedSources?: { nsn?: string }[];
};

export type Band = "High" | "Medium" | "Low" | "Not eligible";
export type BidFit = { score: number; band: Band; reasons: string[] };

const SET_ASIDE_NAMES: Record<string, string> = {
  small_business: "Small business",
  hubzone: "HUBZone",
  sdvosb: "SDVOSB",
  wosb: "WOSB",
};
const setAsideName = (s: string) => SET_ASIDE_NAMES[s] ?? s;

const bandFor = (score: number): Band => (score >= 60 ? "High" : score >= 30 ? "Medium" : "Low");

export function scoreSolicitation(sol: ScoreInput, profile: ScoreProfile | null, today = new Date()): BidFit {
  const setAside = (sol.setAsideLabel || "unrestricted").toLowerCase();

  // Gate 1: the company must be eligible for the set-aside.
  if (profile && setAside !== "unrestricted" && !profile.setAsideEligible.includes(setAside)) {
    return { score: 0, band: "Not eligible", reasons: [`Not eligible — ${setAsideName(setAside)} set-aside`] };
  }

  // Gate 2: closed or past the return-by date.
  const days = sol.returnByDate ? daysUntil(sol.returnByDate, today) : null;
  if (sol.isOpen === false || (days !== null && days < 0)) {
    return { score: 0, band: "Not eligible", reasons: ["Closed"] };
  }

  const reasons: string[] = [];
  let score: number;

  // Match strength.
  if (profile) {
    const m = matchSolicitation(
      {
        nsns: sol.nsns ?? [],
        fscs: sol.fscs ?? [],
        fscNames: sol.fscNames ?? [],
        nomenclature: sol.nomenclature ?? "",
      } as Parameters<typeof matchSolicitation>[0],
      profile,
    );
    const top = m.reasons[0];
    if (top?.kind === "nsn") {
      score = 60;
      reasons.push(`+60 exact NSN match (${top.label})`);
    } else if (top?.kind === "fsc") {
      score = 35;
      reasons.push(`+35 supply class match (${top.label})`);
    } else if (top?.kind === "keyword") {
      score = 20;
      reasons.push(`+20 keyword match (${top.label})`);
    } else {
      score = 5;
      reasons.push("+5 no match to your parts profile");
    }
  } else {
    score = 5;
    reasons.push("+5 base (no company profile)");
  }

  // Timing.
  if (days !== null) {
    if (days < 2) {
      score -= 20;
      reasons.push(`−20 tight deadline (${days === 0 ? "due today" : `${days}d left`})`);
    } else if (days > 7) {
      score += 5;
      reasons.push(`+5 time to quote (${days}d left)`);
    }
  }

  if (profile) {
    if (setAside !== "unrestricted") {
      score += 20;
      reasons.push(`+20 reduced competition: ${setAsideName(setAside)} set-aside`);
    }
    const owned = new Set(profile.nsns.map((n) => normalizeNsn(n) ?? n));
    const approved = sol.approvedSources ?? [];
    if (approved.length && !(sol.nsns ?? []).some((n) => owned.has(normalizeNsn(n) ?? n))) {
      score -= 10;
      reasons.push("−10 approved-source part (not in your NSN list)");
    }
  }

  if (sol.firstArticle) {
    score -= 10;
    reasons.push("−10 first article testing");
  }
  if (sol.rfqKind === "automated") {
    score += 5;
    reasons.push("+5 auto-award eligible");
  }

  score = Math.max(0, Math.min(100, score));
  return { score, band: bandFor(score), reasons };
}
