"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  STATUSES,
  STATUS_LABELS,
  fetchProfile,
  getPipeline,
  removeItem,
  setStatus,
  type PipelineItem,
  type PipelineStatus,
} from "@/lib/pipeline";

const NAVY = "#24366C";
const INK = "#12171a";
const OLIVE = "#697565";
const RED = "#ac0000";

const COLUMNS: PipelineStatus[] = ["watching", "drafting", "bidding", "submitted"];
const DAY = 86_400_000;

function daysLeft(date: string): number | null {
  const t = Date.parse(date);
  if (Number.isNaN(t)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(t);
  due.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / DAY);
}

function fmtDate(date: string): string {
  const t = Date.parse(date);
  if (Number.isNaN(t)) return date || "—";
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function dueLabel(date: string): { text: string; urgent: boolean } {
  const d = daysLeft(date);
  if (d === null) return { text: `Due ${fmtDate(date)}`, urgent: false };
  const left =
    d < 0 ? `${-d} day${d === -1 ? "" : "s"} past` : d === 0 ? "due today" : `${d} day${d === 1 ? "" : "s"} left`;
  return { text: `Due ${fmtDate(date)} · ${left}`, urgent: d <= 3 };
}

function Card({
  item,
  onMove,
  onRemove,
}: {
  item: PipelineItem;
  onMove: (s: PipelineStatus) => void;
  onRemove: () => void;
}) {
  const due = dueLabel(item.returnByDate);
  const active = item.status !== "submitted" && item.status !== "no_bid";
  return (
    <li className="border-b border-black/10 py-3 last:border-b-0">
      <p className="text-sm font-medium" style={{ color: INK }}>
        {item.nomenclature || "Untitled item"}
      </p>
      <a
        href={item.dibbsUrl}
        target="_blank"
        rel="noreferrer"
        className="font-mono text-xs underline-offset-4 hover:underline"
        style={{ color: NAVY }}
      >
        {item.solicitation} ↗
      </a>
      <p
        className="mt-1 text-xs tabular-nums"
        style={{ color: active && due.urgent ? RED : OLIVE, fontWeight: active && due.urgent ? 600 : 400 }}
      >
        {due.text}
      </p>
      <p className="text-xs tabular-nums" style={{ color: OLIVE }}>
        Qty {item.totalQuantity.toLocaleString()}
        {item.setAsideLabel ? ` · ${item.setAsideLabel}` : ""}
      </p>
      <div className="mt-2 flex items-center gap-2">
        <label className="sr-only" htmlFor={`st-${item.solicitation}`}>
          Status
        </label>
        <select
          id={`st-${item.solicitation}`}
          value={item.status}
          onChange={(e) => onMove(e.target.value as PipelineStatus)}
          className="h-7 rounded border border-black/15 bg-white px-1.5 text-xs"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onRemove}
          className="text-xs underline-offset-4 hover:underline"
          style={{ color: OLIVE }}
        >
          Remove
        </button>
      </div>
    </li>
  );
}

export function BidBoard() {
  const [profile, setProfile] = useState<{ id: string; company: string | null } | null>(null);
  const [items, setItems] = useState<PipelineItem[]>([]);

  useEffect(() => {
    let live = true;
    fetchProfile().then((p) => {
      if (!live) return;
      setProfile(p);
      setItems(getPipeline(p.id));
    });
    return () => {
      live = false;
    };
  }, []);

  const pid = profile?.id ?? "guest";
  const sortByDue = (a: PipelineItem, b: PipelineItem) =>
    (Date.parse(a.returnByDate) || Infinity) - (Date.parse(b.returnByDate) || Infinity);

  const open = items.filter((i) => i.status !== "submitted" && i.status !== "no_bid");
  const thisWeek = open.filter((i) => {
    const d = daysLeft(i.returnByDate);
    return d !== null && d >= 0 && d <= 7;
  });
  const next = open
    .filter((i) => (daysLeft(i.returnByDate) ?? -1) >= 0)
    .sort(sortByDue)[0];
  const noBid = items.filter((i) => i.status === "no_bid").sort(sortByDue);

  const move = (sol: string, s: PipelineStatus) => {
    const it = items.find((i) => i.solicitation === sol);
    if (!it) return;
    setItems(setStatus(pid, sol, s, it));
  };
  const remove = (sol: string) => setItems(removeItem(pid, sol));

  return (
    <div className="flex min-h-screen flex-col" style={{ color: INK }}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 text-white sm:px-6" style={{ background: INK }}>
        <div className="border-l-2 pl-3" style={{ borderColor: NAVY }}>
          <h1 className="text-lg font-semibold tracking-tight">
            My bids{profile?.company ? ` · ${profile.company}` : ""}
          </h1>
          <p className="text-xs text-white/70">Your tracked RFQs, by stage</p>
        </div>
        <Link href="/" className="text-xs text-white/80 underline-offset-4 hover:underline">
          ← All RFQs
        </Link>
      </header>

      <main className="flex-1 px-4 py-6 sm:px-6">
        {profile === null ? (
          <p className="text-sm" style={{ color: OLIVE }}>
            Loading…
          </p>
        ) : items.length === 0 ? (
          <div className="max-w-prose border-l-2 py-2 pl-4" style={{ borderColor: NAVY }}>
            <p className="text-sm font-medium">Nothing tracked yet.</p>
            <p className="mt-1 text-sm" style={{ color: OLIVE }}>
              Open any RFQ and choose Track to add it here. You&apos;ll get one reminder email 5, 3, 2 and 1
              days before the deadline for anything in Drafting or Bidding.
            </p>
            <Link href="/" className="mt-3 inline-block text-sm underline-offset-4 hover:underline" style={{ color: NAVY }}>
              ← All RFQs
            </Link>
          </div>
        ) : (
          <>
            <div className="mb-6 flex flex-wrap gap-x-8 gap-y-1 border-b border-black/10 pb-3 text-sm tabular-nums">
              <span>
                Due this week: <strong style={{ color: thisWeek.length ? RED : INK }}>{thisWeek.length}</strong>
              </span>
              <span style={{ color: OLIVE }}>
                Next deadline:{" "}
                {next ? (
                  <span style={{ color: INK }}>
                    {next.nomenclature} — {dueLabel(next.returnByDate).text}
                  </span>
                ) : (
                  "none"
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-4">
              {COLUMNS.map((col) => {
                const list = items.filter((i) => i.status === col).sort(sortByDue);
                return (
                  <section key={col} className="border-t-2 pt-2" style={{ borderColor: col === "bidding" ? NAVY : INK }}>
                    <h2 className="flex items-baseline justify-between text-xs font-semibold uppercase tracking-wide">
                      {STATUS_LABELS[col]}
                      <span className="tabular-nums" style={{ color: OLIVE }}>
                        {list.length}
                      </span>
                    </h2>
                    {list.length === 0 ? (
                      <p className="py-3 text-xs" style={{ color: OLIVE }}>
                        —
                      </p>
                    ) : (
                      <ul>
                        {list.map((it) => (
                          <Card
                            key={it.solicitation}
                            item={it}
                            onMove={(s) => move(it.solicitation, s)}
                            onRemove={() => remove(it.solicitation)}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>

            {noBid.length > 0 && (
              <details className="mt-8 border-t border-black/10 pt-3">
                <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide" style={{ color: OLIVE }}>
                  No bid ({noBid.length})
                </summary>
                <ul className="mt-2 max-w-md">
                  {noBid.map((it) => (
                    <Card
                      key={it.solicitation}
                      item={it}
                      onMove={(s) => move(it.solicitation, s)}
                      onRemove={() => remove(it.solicitation)}
                    />
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </main>
    </div>
  );
}
