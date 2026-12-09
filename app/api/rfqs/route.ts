import { NextResponse, connection, type NextRequest } from "next/server";
import { byDeadline, loadFeed } from "@/lib/data";

// GET /api/rfqs — one row per solicitation, plus where the data came from.
// GET /api/rfqs?new=1 — only solicitations first seen on the latest issue date (capped, soonest due first).
export async function GET(req: NextRequest) {
  await connection(); // always read the latest scrape
  const feed = await loadFeed();
  if (req.nextUrl.searchParams.get("new") === "1") {
    const fresh = feed.solicitations.filter((s) => s.isNew);
    return NextResponse.json({ ...feed, solicitations: byDeadline(fresh), total: fresh.length });
  }
  return NextResponse.json(feed);
}
