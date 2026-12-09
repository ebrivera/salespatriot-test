"use client";

import { useEffect, useRef, useState } from "react";
import { scoreSolicitation, type BidFit, type ScoreProfile } from "@/lib/score";
import { STATUSES, STATUS_LABELS, fetchProfile, getStatus, removeItem, setStatus, type PipelineStatus } from "@/lib/pipeline";

type Enrichment = {
  fullItemName?: string | null;
  deliveryDays?: number | null;
  fobPoint?: string | null;
  packagingRequirements?: string | null;
  inspectionAcceptance?: string | null;
  requiredSourceCages?: string[] | null;
  requiredPartNumbers?: string[] | null;
  confidence?: number | null;
  model?: string | null;
};

type Detail = {
  solicitation: string;
  rfqKind?: string;
  issueDate?: string;
  returnByDate?: string;
  status?: string;
  isOpen?: boolean;
  lineCount?: number;
  totalQuantity?: number;
  nsns?: string[];
  fscs?: string[];
  fscNames?: string[];
  nomenclature?: string;
  setAsideLabel?: string;
  firstArticle?: boolean;
  techDocs?: boolean;
  otherSolicitationsSameNsn?: number;
  dibbsUrl?: string;
  pdfUrl?: string;
  enrichment: Enrichment | null;
  approvedSources: { nsn: string; cage: string; partNumber: string; companyName: string }[];
};

const INK = "#12171a";
const NAVY = "#24366C";
const OLIVE = "#697565";
const RED = "#ac0000";

function daysLeft(date?: string): number | null {
  if (!date) return null;
  const due = new Date(`${date}T23:59:59`);
  if (Number.isNaN(due.getTime())) return null;
  return Math.ceil((due.getTime() - Date.now()) / 86_400_000);
}

const BAND_COLOR: Record<BidFit["band"], string> = { High: NAVY, Medium: OLIVE, Low: OLIVE, "Not eligible": RED };

function FitBlock({ fit, signedOut }: { fit: BidFit; signedOut: boolean }) {
  const color = BAND_COLOR[fit.band];
  return (
    <section className="rounded border px-4 py-3" style={{ borderColor: "#e5e5e5" }} aria-label="Bid fit">
      <h3 className="text-[11px] uppercase tracking-wide" style={{ color: OLIVE }}>
        Bid fit
      </h3>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-3xl font-semibold tabular-nums" style={{ color }}>
          {fit.score}
        </span>
        <span className="text-sm font-medium" style={{ color }}>
          {fit.band}
        </span>
      </div>
      <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
        {fit.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {signedOut && (
        <p className="mt-2 text-sm font-medium" style={{ color: NAVY }}>
          Sign in to see fit for your company
        </p>
      )}
      <p className="mt-2 text-xs" style={{ color: OLIVE }}>
        Rule-based estimate, not a win probability. Next: train on award history.
      </p>
    </section>
  );
}

function Fact({ label, children, color }: { label: string; children: React.ReactNode; color?: string }) {
  return (
    <div className="border-t py-2" style={{ borderColor: "#e5e5e5" }}>
      <dt className="text-[11px] uppercase tracking-wide" style={{ color: OLIVE }}>
        {label}
      </dt>
      <dd className="mt-0.5 text-sm font-medium" style={{ color: color ?? INK }}>
        {children}
      </dd>
    </div>
  );
}

function TrackSelect({ solicitation, data }: { solicitation: string; data: Detail }) {
  const [pid, setPid] = useState<string | null>(null);
  const [status, setSt] = useState<PipelineStatus | "">("");
  useEffect(() => {
    let alive = true;
    fetchProfile().then((p) => {
      if (!alive) return;
      setPid(p.id);
      setSt(getStatus(p.id, solicitation) ?? "");
    });
    return () => {
      alive = false;
    };
  }, [solicitation]);
  const onChange = (v: string) => {
    if (!pid) return;
    setSt(v as PipelineStatus | "");
    if (!v) return void removeItem(pid, solicitation);
    setStatus(pid, solicitation, v as PipelineStatus, {
      nomenclature: data.nomenclature ?? solicitation,
      returnByDate: data.returnByDate ?? "",
      dibbsUrl: data.dibbsUrl ?? "",
      setAsideLabel: data.setAsideLabel ?? "",
      totalQuantity: data.totalQuantity ?? 0,
    });
  };
  return (
    <label className="mt-2 flex items-center gap-2 text-xs" style={{ color: OLIVE }}>
      Track:
      <select
        value={status}
        disabled={!pid}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 rounded border bg-white px-1.5 text-xs"
        style={{ color: INK }}
      >
        <option value="">Not tracked</option>
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABELS[s]}
          </option>
        ))}
      </select>
      {status && (
        <a href="/bids" className="underline-offset-4 hover:underline" style={{ color: NAVY }}>
          My bids →
        </a>
      )}
    </label>
  );
}

export function RfqDetail({ solicitation, onClose }: { solicitation: string; onClose: () => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<ScoreProfile | null | undefined>(undefined);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    let alive = true;
    fetch(`/api/rfq/${encodeURIComponent(solicitation)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? "Solicitation not found" : `Error ${r.status}`);
        return (await r.json()) as Detail;
      })
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [solicitation]);

  useEffect(() => {
    let alive = true;
    fetch("/api/me")
      .then(async (r) => (r.ok ? ((await r.json()) as ScoreProfile) : null))
      .catch(() => null)
      .then((p) => alive && setProfile(p));
    return () => {
      alive = false;
    };
  }, []);

  // Focus management: move focus in, trap Tab, Esc closes, restore focus on unmount.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      previous?.focus?.();
    };
  }, []);

  const e = data?.enrichment ?? null;
  const left = daysLeft(data?.returnByDate);
  const fit = data && profile !== undefined ? scoreSolicitation(data, profile) : null;
  const title = e?.fullItemName || data?.nomenclature || solicitation;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rfq-detail-title"
        className="relative flex h-full w-full flex-col overflow-y-auto bg-white shadow-xl sm:max-w-md sm:border-l"
        style={{ color: INK, borderColor: "#e5e5e5" }}
      >
        <header className="sticky top-0 flex items-start gap-3 border-b bg-white px-5 py-4" style={{ borderColor: "#e5e5e5" }}>
          <div className="min-w-0 flex-1">
            <h2 id="rfq-detail-title" className="text-base font-semibold leading-snug break-words">
              {title}
            </h2>
            <p className="mt-1 font-mono text-xs" style={{ color: OLIVE }}>
              {solicitation}
              {data?.nsns?.length ? ` · NSN ${data.nsns.join(", ")}` : ""}
            </p>
            {data && <TrackSelect solicitation={solicitation} data={data} />}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="rounded px-2 py-1 text-lg leading-none hover:bg-black/5 focus-visible:outline-2"
          >
            ×
          </button>
        </header>

        <div className="flex-1 space-y-6 px-5 py-4">
          {error && <p style={{ color: RED }}>{error}</p>}
          {!data && !error && <p className="text-sm" style={{ color: OLIVE }}>Loading…</p>}

          {data && (
            <>
              {fit && <FitBlock fit={fit} signedOut={profile === null} />}
              <dl className="grid grid-cols-2 gap-x-4">
                <Fact label="Due" color={left !== null && left <= 3 ? RED : undefined}>
                  {data.returnByDate ?? "—"}
                  {left !== null && (
                    <span className="ml-1 font-normal">
                      ({left < 0 ? "closed" : left === 0 ? "today" : `${left}d left`})
                    </span>
                  )}
                </Fact>
                <Fact label="Qty / lines">
                  {data.totalQuantity?.toLocaleString() ?? "—"} / {data.lineCount ?? "—"}
                </Fact>
                <Fact label="Set-aside">{data.setAsideLabel ?? "—"}</Fact>
                <Fact label="RFQ type">{data.rfqKind ?? "—"}</Fact>
                <Fact label="Issued">{data.issueDate ?? "—"}</Fact>
                <Fact label="Status">{data.status ?? (data.isOpen ? "open" : "closed")}</Fact>
              </dl>

              {(data.firstArticle || data.techDocs || (data.otherSolicitationsSameNsn ?? 0) > 0) && (
                <ul className="flex flex-wrap gap-2 text-xs">
                  {data.firstArticle && (
                    <li className="rounded border px-2 py-0.5" style={{ borderColor: RED, color: RED }}>
                      First article required
                    </li>
                  )}
                  {data.techDocs && (
                    <li className="rounded border px-2 py-0.5" style={{ borderColor: NAVY, color: NAVY }}>
                      Tech docs attached
                    </li>
                  )}
                  {(data.otherSolicitationsSameNsn ?? 0) > 0 && (
                    <li className="rounded border px-2 py-0.5" style={{ borderColor: OLIVE, color: OLIVE }}>
                      Also in {data.otherSolicitationsSameNsn} other solicitation
                      {data.otherSolicitationsSameNsn === 1 ? "" : "s"}
                    </li>
                  )}
                </ul>
              )}

              {e && (
                <section>
                  <h3 className="text-sm font-semibold">From the solicitation PDF</h3>
                  <p className="text-xs" style={{ color: OLIVE }}>
                    AI-extracted, verify before quoting
                    {e.model ? ` · ${e.model}` : ""}
                    {typeof e.confidence === "number" ? ` · confidence ${Math.round(e.confidence * 100)}%` : ""}
                  </p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-4">
                    <Fact label="Delivery">{e.deliveryDays != null ? `${e.deliveryDays} days` : "—"}</Fact>
                    <Fact label="FOB">{e.fobPoint ?? "—"}</Fact>
                    <Fact label="Inspection">{e.inspectionAcceptance ?? "—"}</Fact>
                    <Fact label="Required CAGEs">
                      <span className="font-mono">{e.requiredSourceCages?.length ? e.requiredSourceCages.join(", ") : "—"}</span>
                    </Fact>
                  </dl>
                  {e.requiredPartNumbers?.length ? (
                    <Fact label="Required part numbers">
                      <span className="font-mono">{e.requiredPartNumbers.join(", ")}</span>
                    </Fact>
                  ) : null}
                  {e.packagingRequirements && <Fact label="Packaging">{e.packagingRequirements}</Fact>}
                </section>
              )}

              <section>
                <h3 className="text-sm font-semibold">Approved sources</h3>
                {data.approvedSources.length ? (
                  <ul className="mt-2 divide-y border-y text-sm" style={{ borderColor: "#e5e5e5" }}>
                    {data.approvedSources.map((s) => (
                      <li key={`${s.cage}-${s.partNumber}`} className="flex justify-between gap-3 py-1.5">
                        <span className="font-mono">CAGE {s.cage}</span>
                        <span className="truncate font-mono" style={{ color: OLIVE }}>
                          {s.partNumber}
                          {s.companyName ? ` · ${s.companyName}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-sm" style={{ color: OLIVE }}>
                    No approved sources on file for this NSN.
                  </p>
                )}
              </section>
            </>
          )}
        </div>

        {data && (
          <footer className="sticky bottom-0 flex gap-2 border-t bg-white px-5 py-3" style={{ borderColor: "#e5e5e5" }}>
            {data.dibbsUrl && (
              <a
                href={data.dibbsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 rounded px-3 py-2 text-center text-sm font-medium text-white"
                style={{ background: NAVY }}
              >
                Open on DIBBS ↗
              </a>
            )}
            {data.pdfUrl && (
              <a
                href={data.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded border px-3 py-2 text-sm font-medium"
                style={{ borderColor: NAVY, color: NAVY }}
              >
                PDF
              </a>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
