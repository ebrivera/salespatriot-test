import { NextResponse, connection } from "next/server";
import { loadFeed } from "@/lib/data";

// GET /api/rfqs — one row per solicitation, plus where the data came from.
export async function GET() {
  await connection(); // always read the latest scrape
  return NextResponse.json(await loadFeed());
}
