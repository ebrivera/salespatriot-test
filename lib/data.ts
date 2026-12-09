import { promises as fs } from "fs";
import path from "path";
import sample from "./sample-rfqs.json";
import type { Rfq, RfqFeed } from "./types";

const SCRAPED_FILE = path.join(process.cwd(), "data", "rfqs", "latest.json");

// Prefer the scraper's output; fall back to the bundled sample so the app always renders.
export async function loadRfqs(): Promise<RfqFeed> {
  try {
    const [raw, stat] = await Promise.all([
      fs.readFile(SCRAPED_FILE, "utf8"),
      fs.stat(SCRAPED_FILE),
    ]);
    const rfqs = JSON.parse(raw) as Rfq[];
    if (Array.isArray(rfqs) && rfqs.length > 0) {
      return { rfqs, source: "scraped", updatedAt: stat.mtime.toISOString() };
    }
  } catch {
    // No scraped file yet — use the sample.
  }
  return {
    rfqs: sample as Rfq[],
    source: "sample",
    updatedAt: new Date().toISOString(),
  };
}
