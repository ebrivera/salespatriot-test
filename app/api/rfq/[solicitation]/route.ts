import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";

// GET /api/rfq/<solicitation> — one solicitation, its AI-extracted PDF fields (if any),
// and up to 10 approved sources (CAGE + part number) for its NSNs.

type Row = Record<string, unknown> & { solicitation: string; nsns?: string[] };
type Enrichment = Record<string, unknown> & { solicitation: string };
type Source = { nsn: string; cage: string; partNumber: string; companyName?: string };

let cache: Promise<{
  bySol: Map<string, Row>;
  enrichment: Map<string, Enrichment>;
  sourcesByNsn: Map<string, Source[]>;
}> | null = null;

async function readJson<T>(rel: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path.join(process.cwd(), rel), "utf8")) as T;
  } catch {
    return fallback;
  }
}

function load() {
  cache ??= (async () => {
    const [rows, enr, sources] = await Promise.all([
      readJson<Row[]>("data/dataset/solicitations.json", []),
      readJson<Enrichment[]>("data/dataset/pdf-enrichment.json", []),
      readJson<Source[]>("data/reference/approved-sources.json", []),
    ]);
    const sourcesByNsn = new Map<string, Source[]>();
    for (const s of sources) {
      const list = sourcesByNsn.get(s.nsn);
      if (list) list.push(s);
      else sourcesByNsn.set(s.nsn, [s]);
    }
    return {
      bySol: new Map(rows.map((r) => [r.solicitation, r])),
      enrichment: new Map(enr.map((e) => [e.solicitation, e])),
      sourcesByNsn,
    };
  })().catch((err) => {
    cache = null;
    throw err;
  });
  return cache;
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ solicitation: string }> }) {
  const { solicitation } = await ctx.params;
  const id = decodeURIComponent(solicitation).trim().toUpperCase();
  const { bySol, enrichment, sourcesByNsn } = await load();
  const row = bySol.get(id);
  if (!row) return NextResponse.json({ error: `Unknown solicitation ${id}` }, { status: 404 });

  const seen = new Set<string>();
  const approvedSources: { nsn: string; cage: string; partNumber: string; companyName: string }[] = [];
  for (const nsn of row.nsns ?? []) {
    for (const s of sourcesByNsn.get(nsn) ?? []) {
      const key = `${s.cage}|${s.partNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);
      approvedSources.push({ nsn, cage: s.cage, partNumber: s.partNumber, companyName: s.companyName ?? "" });
      if (approvedSources.length >= 10) break;
    }
    if (approvedSources.length >= 10) break;
  }

  return NextResponse.json({ ...row, enrichment: enrichment.get(id) ?? null, approvedSources });
}
