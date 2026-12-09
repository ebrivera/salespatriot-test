import { promises as fs } from "fs";
import path from "path";
import sample from "./sample-rfqs.json";
import type { Feed, Rfq, Solicitation } from "./types";

const DATASET_DIR = path.join(process.cwd(), "data", "dataset");

// Prefer the built dataset; fall back to the bundled sample so the app always renders.
export async function loadFeed(): Promise<Feed> {
  try {
    const solicitations = JSON.parse(
      await fs.readFile(path.join(DATASET_DIR, "solicitations.json"), "utf8"),
    ) as Solicitation[];
    // summary.json is optional; read what's there.
    let summary: { asOf?: string; latestDay?: string; days?: Record<string, unknown> } = {};
    try {
      summary = JSON.parse(await fs.readFile(path.join(DATASET_DIR, "summary.json"), "utf8"));
    } catch {}
    if (Array.isArray(solicitations) && solicitations.length > 0) {
      const days = Object.keys(summary.days ?? {}).sort();
      return {
        solicitations,
        source: "scraped",
        asOf: summary.asOf ?? new Date().toISOString().slice(0, 10),
        days,
        latestDay: summary.latestDay ?? days.at(-1),
        total: solicitations.length,
      };
    }
  } catch {
    // No dataset yet — use the sample.
  }
  const solicitations = groupSample(sample as Rfq[]);
  const days = [...new Set(solicitations.map((s) => s.issueDate))].sort();
  const latestDay = days.at(-1);
  for (const s of solicitations) s.isNew = s.issueDate === latestDay;
  return {
    solicitations,
    source: "sample",
    asOf: new Date().toISOString().slice(0, 10),
    days,
    latestDay,
    total: solicitations.length,
  };
}

// The sample is line-level; group it into solicitations the same way the build step does.
function groupSample(rfqs: Rfq[]): Solicitation[] {
  const groups = new Map<string, Rfq[]>();
  for (const r of rfqs) groups.set(r.solicitation, [...(groups.get(r.solicitation) ?? []), r]);
  return [...groups.values()].map((rs) => {
    const first = rs[0];
    return {
      solicitation: first.solicitation,
      issueDate: first.issueDate,
      firstSeenAt: first.issueDate,
      returnByDate: rs.map((r) => r.returnByDate).sort()[0],
      status: (first.status ?? "open").toLowerCase(),
      isOpen: (first.status ?? "open").toLowerCase() === "open",
      lineCount: rs.length,
      totalQuantity: rs.reduce((n, r) => n + (r.quantity ?? 0), 0),
      nsns: [...new Set(rs.map((r) => r.nsn).filter(Boolean))],
      partNumbers: [...new Set(rs.map((r) => r.partNumber ?? "").filter(Boolean))],
      fscs: [...new Set(rs.map((r) => r.fsc).filter(Boolean))],
      fscNames: [],
      nomenclature: first.nomenclature,
      techDocs: rs.some((r) => r.techDocs),
      dibbsUrl: first.dibbsUrl,
    };
  });
}

export const MAX_ROWS = 500;

// Soonest deadline first, then capped so API responses stay small.
export function byDeadline<T extends Solicitation>(rows: T[], cap = MAX_ROWS): T[] {
  return [...rows]
    .sort((a, b) => a.returnByDate.localeCompare(b.returnByDate) || a.solicitation.localeCompare(b.solicitation))
    .slice(0, cap);
}
