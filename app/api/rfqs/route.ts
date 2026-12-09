import { NextResponse, connection } from "next/server";
import { loadRfqs } from "@/lib/data";

// GET /api/rfqs — every stored solicitation plus where it came from.
export async function GET() {
  await connection(); // always read the latest scrape
  return NextResponse.json(await loadRfqs());
}
