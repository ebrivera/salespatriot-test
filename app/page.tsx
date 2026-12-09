import { Suspense } from "react";
import { connection } from "next/server";
import { RfqBrowser } from "@/components/rfq-browser";
import { loadFeed } from "@/lib/data";
import type { Feed, Solicitation } from "@/lib/types";

// Only the fields the browser reads; the full rows are ~8 MB once serialized into the page.
// dibbsUrl is sent empty when it follows the standard pattern; the client rebuilds it.
function slim(s: Solicitation): Solicitation {
  const derived = `https://www.dibbs.bsm.dla.mil/rfq/rfqrec.aspx?sn=${s.solicitation.replaceAll("-", "")}`;
  return {
    solicitation: s.solicitation,
    rfqKind: s.rfqKind,
    issueDate: s.issueDate,
    returnByDate: s.returnByDate,
    status: s.status,
    isOpen: s.isOpen,
    isNew: s.isNew || undefined,
    lineCount: s.lineCount,
    totalQuantity: s.totalQuantity,
    nsns: s.nsns,
    partNumbers: s.partNumbers,
    fscs: s.fscs,
    fscNames: s.fscNames,
    nomenclature: s.nomenclature,
    requirements: s.requirements?.length ? s.requirements : undefined,
    techDocs: s.techDocs || undefined,
    setAsideLabel: s.setAsideLabel,
    otherSolicitationsSameNsn: s.otherSolicitationsSameNsn || undefined,
    dibbsUrl: s.dibbsUrl === derived ? "" : s.dibbsUrl,
  };
}

// Reads data/dataset/solicitations.json on every request, so a fresh scrape shows up on reload.
async function Feed() {
  await connection();
  const feed: Feed = await loadFeed();
  return <RfqBrowser feed={{ ...feed, solicitations: feed.solicitations.map(slim) }} />;
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-8 text-sm text-muted-foreground">
          Loading today&apos;s solicitations…
        </p>
      }
    >
      <Feed />
    </Suspense>
  );
}
