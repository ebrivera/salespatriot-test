import { NextResponse, connection, type NextRequest } from "next/server";
import { byDeadline, loadFeed } from "@/lib/data";
import { matchSolicitation, normalizeNsn, parseNsnList } from "@/lib/match";
import type { MatchRequest, MatchResponse, MatchedSolicitation, Profile } from "@/lib/types";

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

// POST /api/match — which solicitations fit a vendor's NSNs, FSCs and keywords, and why.
// `text` is a raw paste from the vendor's Excel/CSV; NSNs are pulled out of it.
export async function POST(req: NextRequest) {
  await connection();
  let body: MatchRequest;
  try {
    body = (await req.json()) as MatchRequest;
    if (!body || typeof body !== "object") throw new Error("not an object");
  } catch {
    return NextResponse.json({ error: "Body must be JSON: {nsns?, fscs?, keywords?, text?, openOnly?}" }, { status: 400 });
  }

  const invalid = new Set<string>();
  const nsns = new Set<string>();
  for (const n of strings(body.nsns)) {
    const norm = normalizeNsn(n);
    if (norm) nsns.add(norm);
    else invalid.add(n);
  }
  if (typeof body.text === "string") {
    const parsed = parseNsnList(body.text);
    parsed.nsns.forEach((n) => nsns.add(n));
    parsed.invalid.forEach((n) => invalid.add(n));
  }
  const profile: Profile = { nsns: [...nsns], fscs: strings(body.fscs), keywords: strings(body.keywords) };

  const { solicitations } = await loadFeed();
  const openOnly = body.openOnly !== false;
  const matched: MatchedSolicitation[] = [];
  for (const s of solicitations) {
    if (openOnly && !s.isOpen) continue;
    const { matched: ok, reasons } = matchSolicitation(s, profile);
    if (ok) matched.push({ ...s, reasons });
  }
  const strongest = (kind: string) => matched.filter((m) => m.reasons[0].kind === kind).length;
  const matches = byDeadline(matched);

  const res: MatchResponse = {
    matches,
    invalid: [...invalid],
    counts: {
      matched: matched.length,
      returned: matches.length,
      nsn: strongest("nsn"),
      fsc: strongest("fsc"),
      keyword: strongest("keyword"),
      profileNsns: nsns.size,
    },
  };
  return NextResponse.json(res);
}
