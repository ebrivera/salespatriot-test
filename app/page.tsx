import { Suspense } from "react";
import { connection } from "next/server";
import { RfqBrowser } from "@/components/rfq-browser";
import { loadRfqs } from "@/lib/data";

// Reads data/rfqs/latest.json on every request, so a fresh scrape shows up on reload.
async function Feed() {
  await connection();
  const feed = await loadRfqs();
  return <RfqBrowser feed={feed} />;
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <Feed />
    </Suspense>
  );
}
