// Client-side bid pipeline ("My bids").
// Demo: persisted in localStorage under `sp_pipeline_<profileId>`.
// Production: the `pipeline` table (see docs/data-model.md) behind /api/pipeline;
// the reminder job reads it to send deadline emails for Drafting/Bidding items.

export const STATUSES = ["watching", "drafting", "bidding", "submitted", "no_bid"] as const;
export type PipelineStatus = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<PipelineStatus, string> = {
  watching: "Watching",
  drafting: "Drafting",
  bidding: "Bidding",
  submitted: "Submitted",
  no_bid: "No bid",
};

export type PipelineSnapshot = {
  nomenclature: string;
  returnByDate: string;
  dibbsUrl: string;
  setAsideLabel: string;
  totalQuantity: number;
};

export type PipelineItem = PipelineSnapshot & {
  solicitation: string;
  status: PipelineStatus;
  updatedAt: string;
};

const key = (profileId: string) => `sp_pipeline_${profileId}`;

export function getPipeline(profileId: string): PipelineItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key(profileId));
    return raw ? (JSON.parse(raw) as PipelineItem[]) : [];
  } catch {
    return [];
  }
}

function save(profileId: string, items: PipelineItem[]) {
  window.localStorage.setItem(key(profileId), JSON.stringify(items));
}

export function getStatus(profileId: string, solicitation: string): PipelineStatus | null {
  return getPipeline(profileId).find((i) => i.solicitation === solicitation)?.status ?? null;
}

export function setStatus(
  profileId: string,
  solicitation: string,
  status: PipelineStatus,
  snapshot: PipelineSnapshot,
): PipelineItem[] {
  const items = getPipeline(profileId).filter((i) => i.solicitation !== solicitation);
  items.push({ ...snapshot, solicitation, status, updatedAt: new Date().toISOString() });
  save(profileId, items);
  return items;
}

export function removeItem(profileId: string, solicitation: string): PipelineItem[] {
  const items = getPipeline(profileId).filter((i) => i.solicitation !== solicitation);
  save(profileId, items);
  return items;
}

/** Resolve the signed-in profile id ("guest" if not signed in). */
export async function fetchProfile(): Promise<{ id: string; company: string | null }> {
  try {
    const res = await fetch("/api/me");
    if (!res.ok) return { id: "guest", company: null };
    const p = (await res.json()) as { id: string; company?: string };
    return { id: p.id, company: p.company ?? null };
  } catch {
    return { id: "guest", company: null };
  }
}
