"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PartsList } from "@/components/parts-list";
import { RfqDetail } from "@/components/rfq-detail";
import { useStored } from "@/components/use-stored";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  EMPTY_PROFILE,
  SAMPLE_PROFILE,
  daysUntil,
  isProfileEmpty,
  matchSolicitation,
  matchesPartCode,
  parsePartCodes,
  parseList,
  parseNsnList,
} from "@/lib/match";
import type { PartCode } from "@/lib/match";
import type { Feed, MatchReason, Profile, Solicitation } from "@/lib/types";
import { scoreSolicitation } from "@/lib/score";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "sb.profile.v1";
const PARTS_KEY = "sb.parts.v1"; // raw pasted parts list text
const TRIAGE_KEY = "sb.triage.v1"; // solicitation # -> "pursue" | "skip"

type Triage = Record<string, "pursue" | "skip">;

type SortKey =
  | "returnBy"
  | "issued"
  | "qty"
  | "lines"
  | "solicitation"
  | "item"
  | "daysLeft";
type Sort = { key: SortKey; dir: "asc" | "desc" };
const SORT_LABEL: Record<SortKey, string> = {
  returnBy: "Return by",
  issued: "Issued",
  qty: "Qty",
  lines: "Lines",
  solicitation: "Solicitation",
  item: "Item name",
  daysLeft: "Days left",
};
// Table header -> the sort keys it offers (one button each).
const HEADER_SORTS: Record<string, SortKey[]> = {
  Solicitation: ["solicitation", "issued"],
  Item: ["item"],
  "Lines / Qty": ["lines", "qty"],
  "Return by": ["returnBy", "daysLeft"],
};
const compareBy = (key: SortKey, a: Solicitation, b: Solicitation): number => {
  switch (key) {
    case "returnBy":
    case "daysLeft":
      return a.returnByDate.localeCompare(b.returnByDate);
    case "issued":
      return a.issueDate.localeCompare(b.issueDate);
    case "qty":
      return a.totalQuantity - b.totalQuantity;
    case "lines":
      return a.lineCount - b.lineCount;
    case "solicitation":
      return a.solicitation.localeCompare(b.solicitation);
    case "item":
      return a.nomenclature.localeCompare(b.nomenclature);
  }
};

// A signed-in demo customer, from GET /api/me.
type Account = {
  id: string;
  company: string;
  size?: string;
  setAsideEligible: string[];
  nsns: string[];
  fscs: string[];
  keywords: string[];
};
const DUE_SOON_DAYS = 3;
const MAX_ROWS = 300; // render cap; the count above is always the full total

const SET_ASIDE: Record<string, string> = {
  small_business: "Small business",
  hubzone: "HUBZone",
  sdvosb: "SDVOSB",
  wosb: "WOSB",
  other: "Set-aside",
};

function readProfile(): Profile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...EMPTY_PROFILE, ...JSON.parse(raw) } : EMPTY_PROFILE;
  } catch {
    return EMPTY_PROFILE;
  }
}

function writeProfile(p: Profile) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    // Storage blocked (private window) — the profile just won't persist.
  }
}

const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });

// One sentence each, for someone on their first day.
const GLOSSARY = {
  nsn: "National Stock Number: the government's ID for an exact item, the same no matter who makes it.",
  fsc: "Federal Supply Class: the first 4 digits of the NSN, the item's category (5305 = screws).",
  setAside:
    "Only certain businesses may bid, e.g. small, veteran-owned or woman-owned.",
  firstArticle:
    "You must pass a sample or lot test before the full order: extra cost and time.",
  returnBy: "The quote deadline. After this date you can't bid.",
  rfqType:
    "Automated (T) RFQs are small, system-generated buys; manual (Q/U) are handled by a buyer.",
  parts:
    "Paste the NSN column from your spreadsheet (dashes optional) to see only solicitations for parts you make.",
  triage:
    "Mark each solicitation Pursue or Skip; skipped ones hide so tomorrow you only see what's left to decide.",
  partCodes:
    "Paste one or many codes. 2 digits = supply group (53 = hardware), 4 = class (5305 = screws), 9 = NIIN, 13 = exact NSN.",
  office:
    "The DLA buying office, from the start of the solicitation number (e.g. SPE4A6).",
  quantity: "Total quantity requested across all lines of the solicitation.",
  issued: "The day DLA posted the solicitation.",
  partNumber:
    "Search manufacturer part numbers, useful for solicitations that have no NSN.",
  isNew:
    "Solicitations that first appeared in the latest day of data, so you don't re-read what you saw yesterday.",
};

const SET_ASIDE_OPTIONS = [
  { value: "unrestricted", label: "Unrestricted" },
  { value: "small_business", label: "Small business" },
  { value: "hubzone", label: "HUBZone" },
  { value: "sdvosb", label: "Service-disabled veteran" },
  { value: "wosb", label: "Woman-owned" },
];

type Filters = {
  codes: PartCode[];
  office: string; // solicitation prefix, "" = any
  qtyMin: string;
  qtyMax: string;
  issuedWithin: number; // latest N issue days, 0 = any
  partNumber: string;
  setAsides: string[];
  category: string; // FSC name, "" = any
  dueWithin: number; // days, 0 = any
  rfqKind: "" | "automated" | "manual";
  hideTesting: boolean;
  techDocsOnly: boolean;
};

const NO_FILTERS: Filters = {
  codes: [],
  office: "",
  qtyMin: "",
  qtyMax: "",
  issuedWithin: 0,
  partNumber: "",
  setAsides: [],
  category: "",
  dueWithin: 0,
  rfqKind: "",
  hideTesting: false,
  techDocsOnly: false,
};

const isFiltered = (f: Filters) =>
  JSON.stringify(f) !== JSON.stringify(NO_FILTERS);

const officeOf = (s: Solicitation) => s.solicitation.split("-")[0];

const titleCase = (s: string) =>
  s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

// Facts a vendor needs before deciding to quote, as quiet outline chips.
function flags(s: Solicitation): string[] {
  const out: string[] = [];
  if (
    s.setAsideLabel &&
    s.setAsideLabel !== "unrestricted" &&
    s.setAsideLabel !== "unknown"
  ) {
    out.push(SET_ASIDE[s.setAsideLabel] ?? s.setAsideLabel);
  }
  for (const r of s.requirements ?? []) {
    out.push(/FIRST ARTIC/.test(r) ? "First article" : titleCase(r));
  }
  if (s.techDocs) out.push("Tech docs");
  if (s.otherSolicitationsSameNsn) {
    out.push(
      `+${s.otherSolicitationsSameNsn} other solicitation${s.otherSolicitationsSameNsn > 1 ? "s" : ""} same NSN`,
    );
  }
  return [...new Set(out)];
}

export function RfqBrowser({ feed }: { feed: Feed }) {
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [partsText, setPartsText] = useStored(PARTS_KEY, "");
  const [triage, setTriage] = useStored<Triage>(TRIAGE_KEY, {});
  const [matchesOnly, setMatchesOnly] = useState(true);
  const newTotal = useMemo(
    () => feed.solicitations.filter((s) => s.isOpen && s.isNew).length,
    [feed.solicitations],
  );
  const [newOnly, setNewOnly] = useState(newTotal > 0);
  const [pursuingOnly, setPursuingOnly] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));
  const [today, setToday] = useState<Date | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [sort, setSort] = useState<Sort>({ key: "returnBy", dir: "asc" });
  const toggleSort = (key: SortKey) =>
    setSort((cur) =>
      cur.key === key
        ? { key, dir: cur.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" },
    );

  // Client-only state: saved profile and today's date (avoids hydration mismatches).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProfile(readProfile());
    setToday(new Date());
  }, []);

  // Signed-in company: its account replaces the browser-saved profile (not written to storage).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/me")
      .then((r) => (r.ok ? (r.json() as Promise<Account>) : null))
      .then((a) => {
        if (cancelled || !a) return;
        setAccount(a);
        setProfile({
          keywords: a.keywords ?? [],
          fscs: a.fscs ?? [],
          nsns: a.nsns ?? [],
        });
        setFilters({ ...NO_FILTERS, setAsides: a.setAsideEligible ?? [] });
        setMatchesOnly(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const signOut = async () => {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    window.location.reload();
  };

  const updateProfile = (next: Profile) => {
    if (account) {
      setProfile(next); // account view: edits apply to this session only
      return;
    }
    // NSNs live in the parts list; the profile keeps keywords and FSCs.
    if (next.nsns.length) setPartsText(next.nsns.join("\n"));
    else if (isProfileEmpty(next)) setPartsText("");
    const kept = { ...next, nsns: [] };
    setProfile(kept);
    writeProfile(kept);
  };

  const parsed = useMemo(
    () => parseNsnList(account ? "" : partsText),
    [partsText, account],
  );
  // Older saved profiles may still hold NSNs; count them alongside the parts list.
  const effective = useMemo<Profile>(
    () => ({
      ...profile,
      nsns: [...new Set([...parsed.nsns, ...profile.nsns])],
    }),
    [profile, parsed.nsns],
  );
  const hasProfile = !isProfileEmpty(effective);

  const setDecision = (id: string, d: "pursue" | "skip") =>
    setTriage((t) => {
      const next = { ...t };
      if (next[id] === d) delete next[id];
      else next[id] = d;
      return next;
    });
  const pool = useMemo(
    () => feed.solicitations.filter((s) => showClosed || s.isOpen),
    [feed.solicitations, showClosed],
  );
  const openCount = useMemo(
    () => feed.solicitations.filter((s) => s.isOpen).length,
    [feed.solicitations],
  );

  // Latest N issue days in the data, for the "Issued" filter.
  const issuedDays = useMemo(() => {
    const all = feed.days.length
      ? feed.days
      : [...new Set(feed.solicitations.map((s) => s.issueDate))].sort();
    return filters.issuedWithin ? all.slice(-filters.issuedWithin) : all;
  }, [feed.days, feed.solicitations, filters.issuedWithin]);

  const offices = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of pool)
      counts.set(officeOf(s), (counts.get(officeOf(s)) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [pool]);

  const fscName = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of feed.solicitations)
      s.fscs.forEach((f, i) => s.fscNames[i] && m.set(f, s.fscNames[i]));
    return m;
  }, [feed.solicitations]);

  // Everything except the triage view: matches, new, filters and search.
  const base = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pool
      .map((s) => ({
        s,
        reasons: hasProfile
          ? matchSolicitation(s, effective).reasons
          : ([] as MatchReason[]),
      }))
      .filter(({ s, reasons }) => {
        if (pursuingOnly) return triage[s.solicitation] === "pursue"; // your shortlist, regardless of match/new
        if (hasProfile && matchesOnly && reasons.length === 0) return false;
        if (newOnly && !s.isNew) return false;
        return true;
      })
      .filter(({ s }) => {
        const f = filters;
        if (f.codes.length && !f.codes.some((c) => matchesPartCode(s, c)))
          return false;
        if (f.office && officeOf(s) !== f.office) return false;
        if (f.qtyMin && s.totalQuantity < Number(f.qtyMin)) return false;
        if (f.qtyMax && s.totalQuantity > Number(f.qtyMax)) return false;
        if (f.issuedWithin && !issuedDays.includes(s.issueDate)) return false;
        if (f.partNumber) {
          const pn = f.partNumber.trim().toLowerCase();
          if (pn && !s.partNumbers.some((p) => p.toLowerCase().includes(pn)))
            return false;
        }
        if (f.setAsides.length && !f.setAsides.includes(s.setAsideLabel ?? ""))
          return false;
        if (f.category && !s.fscNames.includes(f.category)) return false;
        if (f.rfqKind && s.rfqKind !== f.rfqKind) return false;
        if (f.hideTesting && (s.requirements?.length ?? 0) > 0) return false;
        if (f.techDocsOnly && !s.techDocs) return false;
        if (
          f.dueWithin &&
          today &&
          daysUntil(s.returnByDate, today) > f.dueWithin
        )
          return false;
        return true;
      })
      .filter(({ s }) =>
        !q
          ? true
          : [
              s.solicitation,
              s.nomenclature,
              ...s.nsns,
              ...s.partNumbers,
              ...s.fscs,
              ...s.fscNames,
            ]
              .join(" ")
              .toLowerCase()
              .includes(q),
      )
      .sort((a, b) => {
        const c =
          compareBy(sort.key, a.s, b.s) ||
          a.s.returnByDate.localeCompare(b.s.returnByDate);
        return sort.dir === "asc" ? c : -c;
      });
  }, [
    pool,
    effective,
    hasProfile,
    matchesOnly,
    newOnly,
    pursuingOnly,
    triage,
    query,
    filters,
    today,
    issuedDays,
    sort,
  ]);

  const skippedCount = base.filter(
    ({ s }) => triage[s.solicitation] === "skip",
  ).length;
  const rows = showSkipped
    ? base
    : base.filter(({ s }) => triage[s.solicitation] !== "skip");
  const pursuingCount = pool.filter(
    (s) => triage[s.solicitation] === "pursue",
  ).length;
  const newCount = pool.filter((s) => s.isNew).length;

  // Category choices: every FSC name in the data, most common first.
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of feed.solicitations)
      for (const n of s.fscNames) counts.set(n, (counts.get(n) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
  }, [feed.solicitations]);

  const anyFilter = isFiltered(filters) || query.trim() !== "";
  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setQuery("");
  };

  const matchCount = useMemo(
    () =>
      hasProfile
        ? pool.filter((s) => matchSolicitation(s, effective).matched).length
        : 0,
    [pool, effective, hasProfile],
  );

  // Set-asides the signed-in company may bid on; everyone may bid when not signed in.
  const eligible = useCallback(
    (s: Solicitation) =>
      !account?.setAsideEligible?.length ||
      account.setAsideEligible.includes(s.setAsideLabel ?? ""),
    [account],
  );
  const matchNewCount = useMemo(
    () =>
      hasProfile
        ? pool.filter(
            (s) =>
              s.isOpen &&
              s.isNew &&
              eligible(s) &&
              matchSolicitation(s, effective).matched,
          ).length
        : 0,
    [pool, effective, hasProfile, eligible],
  );
  const matchOpenCount = useMemo(
    () =>
      hasProfile
        ? pool.filter(
            (s) =>
              s.isOpen &&
              eligible(s) &&
              matchSolicitation(s, effective).matched,
          ).length
        : 0,
    [pool, effective, hasProfile, eligible],
  );
  const setAsideNames = (account?.setAsideEligible ?? []).map(
    (v) => SET_ASIDE_OPTIONS.find((o) => o.value === v)?.label ?? v,
  );

  return (
    <div className="flex min-h-screen flex-col text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-ink px-4 py-4 text-white sm:px-6">
        <div className="border-l-2 border-navy pl-3">
          <h1 className="text-lg font-semibold tracking-tight">
            Solicitation Browser
          </h1>
          <p className="text-xs text-white/70">
            {account ? (
              <>
                Government (DLA DIBBS) requests for quotes, filtered to what{" "}
                {account.company} supplies.
              </>
            ) : (
              <>
                Government (DLA DIBBS) requests for quotes. Start: paste your
                NSNs under &ldquo;What you supply&rdquo;, or search below.
              </>
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs text-white/80 tabular-nums">
          <span>
            <Link href="/bids" className="font-medium text-white underline-offset-4 hover:underline">
              My bids
            </Link>{" "}
            ·{" "}
            {account ? (
              <>
                Signed in as{" "}
                <span className="font-medium text-white">
                  {account.company}
                </span>{" "}
                ·{" "}
                <button
                  type="button"
                  onClick={signOut}
                  className="underline-offset-4 hover:text-foreground hover:underline"
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link
                href="/login"
                className="text-olive underline-offset-4 hover:underline"
              >
                Sign in
              </Link>
            )}
          </span>
          <span>
            {feed.source === "sample" ? "Sample data" : "DIBBS"} · data as of{" "}
            {fmtDate(feed.asOf)} · {openCount.toLocaleString()} open
            solicitations across {feed.days.length} day
            {feed.days.length === 1 ? "" : "s"}
          </span>
        </div>
      </header>

      <div className="flex flex-1 flex-col md:flex-row">
        <ProfilePanel
          profile={profile}
          onChange={updateProfile}
          parts={
            <PartsList
              text={partsText}
              parsed={parsed}
              onChange={setPartsText}
              hint={<Hint text={GLOSSARY.parts} />}
            />
          }
          hasAnything={hasProfile}
          accountNsns={account ? account.nsns.length : null}
        />

        <main className="min-w-0 flex-1 px-4 py-8 sm:px-6">
          <section className="mb-8">
            {account && (
              <p className="mb-3 text-sm" role="status">
                <span className="font-medium tabular-nums">
                  {matchOpenCount.toLocaleString()}
                </span>{" "}
                open RFQs match {account.company} ·{" "}
                <span className="tabular-nums">
                  {matchNewCount.toLocaleString()}
                </span>{" "}
                new today
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              {hasProfile
                ? "Worth quoting"
                : showClosed
                  ? "All solicitations"
                  : "Open solicitations"}
            </p>
            <p className="mt-1 text-5xl font-semibold tracking-tight text-ink tabular-nums">
              {hasProfile ? (
                <>
                  <span className="text-navy">
                    {matchCount.toLocaleString()}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    of {pool.length.toLocaleString()}
                  </span>
                </>
              ) : (
                pool.length.toLocaleString()
              )}
            </p>
            <p className="mt-2 max-w-prose text-sm text-muted-foreground">
              <span className="font-medium text-foreground">How to use:</span>{" "}
              paste your NSNs under &ldquo;What you supply&rdquo;, check
              what&apos;s new since yesterday, mark each row Pursue or Skip,
              then open the ones you pursue on DIBBS to quote. One row per
              solicitation, soonest deadline first.
            </p>
          </section>

          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search item name, NSN, category or solicitation #"
            className="mb-4 h-11 rounded-lg bg-white text-sm shadow-sm"
            aria-label="Search solicitations"
          />

          <div className="mb-4 space-y-3 rounded-lg border bg-light/60 p-4 text-xs">
            <FilterRow label="Part codes" hint={GLOSSARY.partCodes}>
              <PartCodeInput
                codes={filters.codes}
                onChange={(codes) => setFilter("codes", codes)}
                describe={(c) =>
                  c.level === "group"
                    ? `Group ${c.code}`
                    : c.level === "class"
                      ? `Class ${c.code}${fscName.get(c.code) ? ` ${titleCase(fscName.get(c.code)!.split(",")[0])}` : ""}`
                      : c.level === "niin"
                        ? `NIIN ${c.code}`
                        : `NSN ${c.code}`
                }
              />
            </FilterRow>

            <FilterRow label="Due within" hint={GLOSSARY.returnBy}>
              {[3, 7, 14, 0].map((d) => (
                <Chip
                  key={d}
                  active={filters.dueWithin === d}
                  onClick={() => setFilter("dueWithin", d)}
                >
                  {d ? `${d} days` : "Any time"}
                </Chip>
              ))}
            </FilterRow>

            <details className="more-filters">
              <summary className="inline-flex items-center gap-1.5 font-medium text-navy hover:underline">
                <span
                  aria-hidden
                  className="more-caret inline-block transition-transform"
                >
                  ›
                </span>
                More filters
                <span className="font-normal text-muted-foreground">
                  (office, quantity, issued, part #, set-aside, type, category)
                </span>
              </summary>
              <div className="mt-3 space-y-3 border-t pt-3">
                <FilterRow label="Buying office" hint={GLOSSARY.office}>
                  <select
                    value={filters.office}
                    onChange={(e) => setFilter("office", e.target.value)}
                    aria-label="Buying office"
                    className="h-7 w-full max-w-72 rounded-md border bg-transparent px-1.5"
                  >
                    <option value="">Any office</option>
                    {offices.map(([o, n]) => (
                      <option key={o} value={o}>
                        {o} ({n.toLocaleString()})
                      </option>
                    ))}
                  </select>
                </FilterRow>

                <FilterRow label="Quantity" hint={GLOSSARY.quantity}>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={filters.qtyMin}
                    onChange={(e) => setFilter("qtyMin", e.target.value)}
                    placeholder="Min"
                    aria-label="Minimum quantity"
                    className="h-7 w-24 rounded-md border bg-transparent px-2"
                  />
                  <span aria-hidden>to</span>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={filters.qtyMax}
                    onChange={(e) => setFilter("qtyMax", e.target.value)}
                    placeholder="Max"
                    aria-label="Maximum quantity"
                    className="h-7 w-24 rounded-md border bg-transparent px-2"
                  />
                </FilterRow>

                <FilterRow label="Issued" hint={GLOSSARY.issued}>
                  {(
                    [
                      [1, "Latest day"],
                      [3, "Last 3 days"],
                      [0, "All"],
                    ] as const
                  ).map(([d, label]) => (
                    <Chip
                      key={d}
                      active={filters.issuedWithin === d}
                      onClick={() => setFilter("issuedWithin", d)}
                    >
                      {label}
                    </Chip>
                  ))}
                </FilterRow>

                <FilterRow label="Part number" hint={GLOSSARY.partNumber}>
                  <input
                    value={filters.partNumber}
                    onChange={(e) => setFilter("partNumber", e.target.value)}
                    placeholder="e.g. MS35338"
                    aria-label="Part number"
                    className="h-7 w-full max-w-72 rounded-md border bg-transparent px-2"
                  />
                </FilterRow>

                {account && setAsideNames.length > 0 && (
                  <p className="text-muted-foreground">
                    Showing RFQs you can bid on: {setAsideNames.join(", ")}
                  </p>
                )}
                <FilterRow label="Set-aside" hint={GLOSSARY.setAside}>
                  {SET_ASIDE_OPTIONS.map((o) => (
                    <Chip
                      key={o.value}
                      active={filters.setAsides.includes(o.value)}
                      onClick={() =>
                        setFilter(
                          "setAsides",
                          filters.setAsides.includes(o.value)
                            ? filters.setAsides.filter((v) => v !== o.value)
                            : [...filters.setAsides, o.value],
                        )
                      }
                    >
                      {o.label}
                    </Chip>
                  ))}
                </FilterRow>

                <FilterRow label="RFQ type" hint={GLOSSARY.rfqType}>
                  {(
                    [
                      ["", "All"],
                      ["automated", "Automated (T)"],
                      ["manual", "Manual (Q)"],
                    ] as const
                  ).map(([v, label]) => (
                    <Chip
                      key={v}
                      active={filters.rfqKind === v}
                      onClick={() => setFilter("rfqKind", v)}
                    >
                      {label}
                    </Chip>
                  ))}
                </FilterRow>

                <FilterRow label="Category" hint={GLOSSARY.fsc}>
                  <input
                    list="category-options"
                    value={filters.category}
                    onChange={(e) => setFilter("category", e.target.value)}
                    placeholder="Any category: type to search"
                    className="h-7 w-full max-w-72 rounded-md border bg-transparent px-2 outline-none focus:border-foreground/40"
                    aria-label="Category"
                  />
                  <datalist id="category-options">
                    {categories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </FilterRow>

                <FilterRow label="Also">
                  <Chip
                    active={filters.hideTesting}
                    onClick={() =>
                      setFilter("hideTesting", !filters.hideTesting)
                    }
                  >
                    Hide first article / testing
                  </Chip>
                  <Hint text={GLOSSARY.firstArticle} />
                  <Chip
                    active={filters.techDocsOnly}
                    onClick={() =>
                      setFilter("techDocsOnly", !filters.techDocsOnly)
                    }
                  >
                    Has tech docs
                  </Chip>
                </FilterRow>
              </div>
            </details>
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="w-24 shrink-0 text-muted-foreground">
              Show
              <Hint text={GLOSSARY.triage} />
            </span>
            <Chip active={newOnly} onClick={() => setNewOnly(!newOnly)}>
              New since yesterday ({newCount.toLocaleString()})
            </Chip>
            <Hint text={GLOSSARY.isNew} />
            <Chip
              active={pursuingOnly}
              onClick={() => setPursuingOnly(!pursuingOnly)}
            >
              Pursuing ({pursuingCount.toLocaleString()})
            </Chip>
            <Chip
              active={showSkipped}
              onClick={() => setShowSkipped(!showSkipped)}
            >
              Show skipped ({skippedCount.toLocaleString()})
            </Chip>
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-3">
            {hasProfile && (
              <Segmented
                value={matchesOnly ? "matches" : "all"}
                onChange={(v) => setMatchesOnly(v === "matches")}
                options={[
                  { value: "matches", label: "Matches my parts" },
                  { value: "all", label: "All" },
                ]}
              />
            )}
            <Segmented
              value={showClosed ? "all" : "open"}
              onChange={(v) => setShowClosed(v === "all")}
              options={[
                { value: "open", label: "Open" },
                { value: "all", label: "Include closed" },
              ]}
            />
            <span
              className="text-base font-semibold text-ink tabular-nums"
              role="status"
            >
              {rows.length.toLocaleString()} {showClosed ? "" : "open "}
              solicitation
              {rows.length === 1 ? "" : "s"} match
            </span>
            {anyFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                Clear filters
              </button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">
              Sorted by {SORT_LABEL[sort.key]},{" "}
              {sort.dir === "asc" ? "ascending" : "descending"}
            </span>
          </div>

          <div className="max-h-[75vh] overflow-auto rounded-lg border bg-white shadow-sm">
            <Table className="rfq-table text-[13px]">
              <caption className="sr-only">
                Solicitations, sorted by {SORT_LABEL[sort.key]}{" "}
                {sort.dir === "asc" ? "ascending" : "descending"}. Use the
                column header buttons to change the sort.
              </caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {(
                    [
                      ["Solicitation", ""],
                      ["Item", GLOSSARY.fsc],
                      ["NSN", GLOSSARY.nsn],
                      [
                        "Lines / Qty",
                        "Line items in this solicitation · total quantity requested.",
                      ],
                      ["Return by", GLOSSARY.returnBy],
                      [
                        "Flags",
                        "Set-aside, testing requirements, tech docs, and the same NSN in other solicitations.",
                      ],
                      [
                        "Match",
                        "Why this matches your parts list: exact NSN, same FSC category, or a keyword.",
                      ],
                      [
                        "Fit",
                        "Rule-based bid fit 0-100 for your company: eligibility, match, deadline, competition. Open a row for the reasons.",
                      ],
                      ["Decision", GLOSSARY.triage],
                    ] as const
                  ).map(([h, hint]) => {
                    const keys = HEADER_SORTS[h];
                    const active = keys?.includes(sort.key);
                    return (
                      <TableHead
                        key={h}
                        aria-sort={
                          active
                            ? sort.dir === "asc"
                              ? "ascending"
                              : "descending"
                            : keys
                              ? "none"
                              : undefined
                        }
                        className={cn(
                          "h-10 bg-light text-[11px] font-semibold uppercase tracking-wider text-ink/70",
                          h === "Lines / Qty" && "text-right",
                        )}
                      >
                        {keys
                          ? keys.map((k, i) => (
                              <span key={k}>
                                {i > 0 && <span aria-hidden="true"> / </span>}
                                <button
                                  type="button"
                                  onClick={() => toggleSort(k)}
                                  className={cn(
                                    "uppercase tracking-wider underline-offset-4 hover:text-foreground hover:underline",
                                    sort.key === k && "text-foreground",
                                  )}
                                  aria-label={`Sort by ${SORT_LABEL[k]}`}
                                >
                                  {SORT_LABEL[k]}
                                  {sort.key === k && (
                                    <span aria-hidden="true">
                                      {sort.dir === "asc" ? " ▲" : " ▼"}
                                    </span>
                                  )}
                                </button>
                              </span>
                            ))
                          : h}
                        {hint && <Hint text={hint} />}
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.slice(0, MAX_ROWS).map(({ s, reasons }) => {
                  const left = today ? daysUntil(s.returnByDate, today) : null;
                  const dueSoon =
                    s.isOpen && left !== null && left <= DUE_SOON_DAYS;
                  const decision = triage[s.solicitation];
                  return (
                    <TableRow
                      key={s.solicitation}
                      tabIndex={0}
                      aria-label={`Show details for ${s.solicitation}`}
                      onClick={() => setSelected(s.solicitation)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && e.target === e.currentTarget)
                          setSelected(s.solicitation);
                      }}
                      className={cn(
                        "cursor-pointer",
                        (!s.isOpen || decision === "skip") &&
                          "text-muted-foreground",
                        decision === "skip" && "opacity-60",
                      )}
                    >
                      <TableCell className="align-top">
                        <a
                          href={
                            s.dibbsUrl ||
                            `https://www.dibbs.bsm.dla.mil/rfq/rfqrec.aspx?sn=${s.solicitation.replaceAll("-", "")}`
                          }
                          aria-label={`Open ${s.solicitation} on DIBBS (new tab)`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="whitespace-nowrap font-medium text-navy underline-offset-4 hover:underline"
                        >
                          {s.solicitation} ↗
                        </a>
                        {s.isNew && (
                          <span className="ml-1.5 rounded-sm bg-navy px-1 py-px text-[10px] font-medium text-white">
                            New
                          </span>
                        )}
                        <div className="text-xs text-muted-foreground">
                          {s.rfqKind && s.rfqKind !== "other" ? s.rfqKind : ""}
                          {!s.isOpen && ` · ${s.status}`}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[280px] align-top">
                        <div className="truncate" title={s.nomenclature}>
                          {s.nomenclature}
                        </div>
                        <div
                          className="truncate text-xs text-muted-foreground"
                          title={s.fscNames.join(", ")}
                        >
                          {s.fscs[0]
                            ? `${s.fscs[0]} · ${s.fscNames[0] ?? ""}`
                            : "Part number"}
                        </div>
                      </TableCell>
                      <TableCell className="align-top tabular-nums">
                        {(s.nsns.length ? s.nsns : s.partNumbers)
                          .slice(0, 2)
                          .map((n) => (
                            <div key={n}>{n}</div>
                          ))}
                        {s.nsns.length > 2 && (
                          <div className="text-xs text-muted-foreground">
                            +{s.nsns.length - 2} more
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right align-top tabular-nums">
                        <span className="text-muted-foreground">
                          {s.lineCount} ·
                        </span>{" "}
                        {s.totalQuantity
                          ? s.totalQuantity.toLocaleString()
                          : "—"}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "whitespace-nowrap align-top",
                          dueSoon && "font-semibold text-due",
                        )}
                      >
                        {fmtDate(s.returnByDate)}
                        {s.isOpen && left !== null && (
                          <div
                            className={cn(
                              "text-xs",
                              !dueSoon && "text-muted-foreground",
                            )}
                          >
                            {left <= 0 ? "Due today" : `${left}d left`}
                            {dueSoon && left > 0 && " · due soon"}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex max-w-[260px] flex-wrap gap-1">
                          {flags(s).map((f) => (
                            <span
                              key={f}
                              className="rounded-full border border-olive/50 px-2 py-px text-[11px] whitespace-nowrap text-olive"
                            >
                              {f}
                            </span>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-wrap gap-1">
                          {reasons.map((r) => (
                            <span
                              key={r.label}
                              className={cn(
                                "rounded-sm border px-1.5 py-px text-[11px] whitespace-nowrap",
                                r.kind === "nsn" &&
                                  "border-olive bg-olive font-medium text-white",
                                r.kind === "fsc" &&
                                  "border-olive/30 bg-olive-wash text-olive",
                                r.kind === "keyword" && "text-muted-foreground",
                              )}
                            >
                              {r.label}
                            </span>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="align-top tabular-nums">
                        {today
                          ? (() => {
                              const fit = scoreSolicitation(s, account, today);
                              return (
                                <span
                                  title={fit.reasons.join("\n")}
                                  className={cn(
                                    fit.band === "High" && "font-semibold text-navy",
                                    fit.band === "Not eligible" && "text-muted-foreground",
                                  )}
                                >
                                  {fit.score}
                                </span>
                              );
                            })()
                          : null}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex gap-1">
                          {(
                            [
                              ["pursue", "Pursue"],
                              ["skip", "Skip"],
                            ] as const
                          ).map(([d, label]) => (
                            <button
                              key={d}
                              type="button"
                              aria-pressed={decision === d}
                              aria-label={`${label} ${s.solicitation}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setDecision(s.solicitation, d);
                              }}
                              className={cn(
                                "h-8 rounded-md border px-2.5 text-xs transition-colors",
                                decision === d
                                  ? d === "pursue"
                                    ? "border-navy bg-navy text-white"
                                    : "border-ink bg-ink text-white"
                                  : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={9}
                      className="py-12 text-center text-muted-foreground"
                    >
                      {pursuingOnly
                        ? "Nothing marked Pursue yet. Turn off Pursuing and mark rows you want to quote."
                        : `No matches. Try removing a filter${newOnly ? ", turning off New since yesterday" : ""}${hasProfile ? " or switching to All" : ""}.`}
                    </TableCell>
                  </TableRow>
                )}
                {rows.length > MAX_ROWS && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={9}
                      className="py-4 text-center text-xs text-muted-foreground"
                    >
                      Showing the {MAX_ROWS} soonest of{" "}
                      {rows.length.toLocaleString()}. Add a filter to narrow
                      down.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </main>
      </div>
      {selected && (
        <RfqDetail solicitation={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}

function ProfilePanel({
  profile,
  onChange,
  parts,
  hasAnything,
  accountNsns,
}: {
  profile: Profile;
  onChange: (p: Profile) => void;
  parts: React.ReactNode;
  hasAnything: boolean;
  accountNsns: number | null;
}) {
  const fields: { key: keyof Profile; label: string; hint: string }[] = [
    { key: "keywords", label: "Keywords", hint: "bolt, gasket, connector" },
    { key: "fscs", label: "FSCs", hint: "5305, 5306" },
  ];

  return (
    <aside
      aria-label="What you supply"
      className="w-full shrink-0 border-b px-4 py-8 sm:px-6 md:w-72 md:border-r md:border-b-0"
    >
      <h2 className="text-sm font-semibold">What you supply</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {accountNsns === null
          ? "Saved in this browser."
          : `From your account (${accountNsns} NSNs)`}
      </p>

      <div className="mt-6 space-y-5">
        {accountNsns === null ? (
          parts
        ) : (
          <div className="[&_textarea]:max-h-32">
            <ListField
              label="NSNs"
              hint="13-digit NSNs"
              values={profile.nsns}
              onChange={(values) => onChange({ ...profile, nsns: values })}
            />
          </div>
        )}
        {fields.map(({ key, label, hint }) => (
          <ListField
            key={key}
            label={label}
            hint={hint}
            values={profile[key]}
            onChange={(values) => onChange({ ...profile, [key]: values })}
          />
        ))}
      </div>

      {accountNsns === null && (
        <div className="mt-6 flex gap-4 text-xs">
          <button
            type="button"
            onClick={() => onChange(SAMPLE_PROFILE)}
            className="text-olive underline-offset-4 hover:underline"
          >
            Try a fastener supplier
          </button>
          {hasAnything && (
            <button
              type="button"
              onClick={() => onChange(EMPTY_PROFILE)}
              className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </aside>
  );
}

// A textarea that edits a list. Keeps the raw text while typing so commas aren't eaten.
function ListField({
  label,
  hint,
  values,
  onChange,
}: {
  label: string;
  hint: string;
  values: string[];
  onChange: (v: string[]) => void;
}) {
  const [text, setText] = useState(values.join(", "));
  const joined = values.join(", ");
  const [lastJoined, setLastJoined] = useState(joined);
  if (joined !== lastJoined) {
    // Profile changed from outside (sample / clear / load) — resync the text.
    setLastJoined(joined);
    if (parseList(text).join(", ") !== joined) setText(joined);
  }

  const id = `field-${label.toLowerCase()}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium">
        {label}
      </label>
      <Textarea
        id={id}
        value={text}
        placeholder={hint}
        rows={2}
        className="min-h-0 resize-y text-[13px] shadow-none"
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseList(e.target.value));
        }}
      />
    </div>
  );
}

function Segmented({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div
      role="radiogroup"
      className="inline-flex h-8 rounded-md border p-0.5 text-xs"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-[4px] px-3 transition-colors",
            value === o.value
              ? "bg-navy text-white"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Paste or type many part codes; each becomes a removable chip showing its level.
function PartCodeInput({
  codes,
  onChange,
  describe,
}: {
  codes: PartCode[];
  onChange: (codes: PartCode[]) => void;
  describe: (c: PartCode) => string;
}) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState<string[]>([]);
  const add = (raw: string) => {
    if (!raw.trim()) return;
    const parsed = parsePartCodes(raw);
    const seen = new Set(codes.map((c) => `${c.level}:${c.code}`));
    onChange([
      ...codes,
      ...parsed.codes.filter((c) => !seen.has(`${c.level}:${c.code}`)),
    ]);
    setInvalid(parsed.invalid);
    setText("");
  };
  return (
    <div className="flex w-full max-w-xl flex-1 flex-col gap-1.5">
      <div className="flex gap-1.5">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            add(`${text} ${e.clipboardData.getData("text")}`);
          }}
          placeholder="53, 5305, 5305-00-123-4567 …"
          aria-label="Part codes: group, class, NIIN or NSN"
          className="h-7 min-w-0 flex-1 rounded-md border bg-transparent px-2"
        />
        <button
          type="button"
          onClick={() => add(text)}
          className="h-7 rounded-md bg-navy px-3 font-medium text-white hover:bg-deep-blue"
        >
          Add
        </button>
      </div>
      {codes.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label="Part codes in use">
          {codes.map((c) => (
            <li
              key={`${c.level}:${c.code}`}
              className="inline-flex h-6 items-center gap-1 rounded-full border border-olive/50 pl-2.5 text-olive"
            >
              {describe(c)}
              <button
                type="button"
                onClick={() => onChange(codes.filter((x) => x !== c))}
                aria-label={`Remove ${describe(c)}`}
                className="px-1.5 text-muted-foreground hover:text-foreground"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {invalid.length > 0 && (
        <p className="text-muted-foreground" role="status">
          Not a code: {invalid.slice(0, 5).join(", ")}. Use 2, 4, 9 or 13
          digits.
        </p>
      )}
    </div>
  );
}

function FilterRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-24 shrink-0 text-muted-foreground">
        {label}
        {hint && <Hint text={hint} />}
      </span>
      {children}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-7 rounded-full border px-3 transition-colors",
        active
          ? "border-olive bg-olive-wash font-medium text-olive"
          : "bg-white text-muted-foreground hover:border-olive/50 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// A small "?" that explains a term on hover or focus.
function Hint({ text }: { text: string }) {
  return (
    <span className="group relative ml-1 inline-flex align-middle normal-case tracking-normal">
      <button
        type="button"
        aria-label={`What is this? ${text}`}
        className="inline-flex size-4 cursor-help items-center justify-center rounded-full border text-[10px] text-muted-foreground"
      >
        ?
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute top-5 left-1/2 z-10 hidden w-56 -translate-x-1/2 rounded-md border bg-white p-2 text-[11px] font-normal text-foreground shadow-sm group-hover:block group-focus-within:block"
      >
        {text}
      </span>
    </span>
  );
}
