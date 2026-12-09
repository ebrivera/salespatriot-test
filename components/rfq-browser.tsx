"use client";

import { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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
  matchReasons,
  parseList,
} from "@/lib/match";
import type { Feed, Profile, Solicitation } from "@/lib/types";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "sb.profile.v1";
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
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// One sentence each, for someone on their first day.
const GLOSSARY = {
  nsn: "National Stock Number: the government's ID for an exact item, the same no matter who makes it.",
  fsc: "Federal Supply Class: the first 4 digits of the NSN, the item's category (5305 = screws).",
  setAside: "Only certain businesses may bid, e.g. small, veteran-owned or woman-owned.",
  firstArticle: "You must pass a sample or lot test before the full order: extra cost and time.",
  returnBy: "The quote deadline. After this date you can't bid.",
  rfqType: "Automated (T) RFQs are small, system-generated buys; manual (Q/U) are handled by a buyer.",
};

const SET_ASIDE_OPTIONS = [
  { value: "unrestricted", label: "Unrestricted" },
  { value: "small_business", label: "Small business" },
  { value: "hubzone", label: "HUBZone" },
  { value: "sdvosb", label: "Service-disabled veteran" },
  { value: "wosb", label: "Woman-owned" },
];

type Filters = {
  setAsides: string[];
  category: string; // FSC name, "" = any
  dueWithin: number; // days, 0 = any
  rfqKind: "" | "automated" | "manual";
  hideTesting: boolean;
  techDocsOnly: boolean;
};

const NO_FILTERS: Filters = {
  setAsides: [],
  category: "",
  dueWithin: 0,
  rfqKind: "",
  hideTesting: false,
  techDocsOnly: false,
};

const isFiltered = (f: Filters) => JSON.stringify(f) !== JSON.stringify(NO_FILTERS);

const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

// Facts a vendor needs before deciding to quote, as quiet outline chips.
function flags(s: Solicitation): string[] {
  const out: string[] = [];
  if (s.setAsideLabel && s.setAsideLabel !== "unrestricted" && s.setAsideLabel !== "unknown") {
    out.push(SET_ASIDE[s.setAsideLabel] ?? s.setAsideLabel);
  }
  for (const r of s.requirements ?? []) {
    out.push(/FIRST ARTIC/.test(r) ? "First article" : titleCase(r));
  }
  if (s.techDocs) out.push("Tech docs");
  if (s.otherSolicitationsSameNsn) {
    out.push(`+${s.otherSolicitationsSameNsn} other solicitation${s.otherSolicitationsSameNsn > 1 ? "s" : ""} same NSN`);
  }
  return [...new Set(out)];
}

export function RfqBrowser({ feed }: { feed: Feed }) {
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [matchesOnly, setMatchesOnly] = useState(true);
  const [showClosed, setShowClosed] = useState(false);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));
  const [today, setToday] = useState<Date | null>(null);

  // Client-only state: saved profile and today's date (avoids hydration mismatches).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProfile(readProfile());
    setToday(new Date());
  }, []);

  const updateProfile = (next: Profile) => {
    setProfile(next);
    writeProfile(next);
  };

  const hasProfile = !isProfileEmpty(profile);
  const pool = useMemo(
    () => feed.solicitations.filter((s) => showClosed || s.isOpen),
    [feed.solicitations, showClosed],
  );
  const openCount = useMemo(() => feed.solicitations.filter((s) => s.isOpen).length, [feed.solicitations]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pool
      .map((s) => ({ s, reasons: hasProfile ? matchReasons(s, profile) : [] }))
      .filter(({ reasons }) => !hasProfile || !matchesOnly || reasons.length > 0)
      .filter(({ s }) => {
        const f = filters;
        if (f.setAsides.length && !f.setAsides.includes(s.setAsideLabel ?? "")) return false;
        if (f.category && !s.fscNames.includes(f.category)) return false;
        if (f.rfqKind && s.rfqKind !== f.rfqKind) return false;
        if (f.hideTesting && (s.requirements?.length ?? 0) > 0) return false;
        if (f.techDocsOnly && !s.techDocs) return false;
        if (f.dueWithin && today && daysUntil(s.returnByDate, today) > f.dueWithin) return false;
        return true;
      })
      .filter(({ s }) =>
        !q
          ? true
          : [s.solicitation, s.nomenclature, ...s.nsns, ...s.partNumbers, ...s.fscs, ...s.fscNames]
              .join(" ")
              .toLowerCase()
              .includes(q),
      )
      .sort((a, b) => a.s.returnByDate.localeCompare(b.s.returnByDate));
  }, [pool, profile, hasProfile, matchesOnly, query, filters, today]);

  // Category choices: every FSC name in the data, most common first.
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of feed.solicitations) for (const n of s.fscNames) counts.set(n, (counts.get(n) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [feed.solicitations]);

  const anyFilter = isFiltered(filters) || query.trim() !== "";
  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setQuery("");
  };

  const matchCount = useMemo(
    () => (hasProfile ? pool.filter((s) => matchReasons(s, profile).length).length : 0),
    [pool, profile, hasProfile],
  );

  return (
    <div className="flex min-h-screen flex-col text-foreground">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <span className="text-sm font-semibold tracking-tight">Solicitation Browser</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {feed.source === "sample" ? "Sample data" : "DIBBS"} · data as of {fmtDate(feed.asOf)} ·{" "}
          {openCount.toLocaleString()} open solicitations across {feed.days.length} day
          {feed.days.length === 1 ? "" : "s"}
        </span>
      </header>

      <div className="flex flex-1 flex-col md:flex-row">
        <ProfilePanel profile={profile} onChange={updateProfile} />

        <main className="min-w-0 flex-1 px-6 py-8">
          <section className="mb-8">
            <p className="text-sm text-muted-foreground">
              {hasProfile ? "Worth quoting" : showClosed ? "All solicitations" : "Open solicitations"}
            </p>
            <p className="mt-1 text-4xl font-medium tracking-tight tabular-nums">
              {hasProfile ? (
                <>
                  <span className="text-olive">{matchCount.toLocaleString()}</span>
                  <span className="text-muted-foreground/70"> of {pool.length.toLocaleString()}</span>
                </>
              ) : (
                pool.length.toLocaleString()
              )}
            </p>
            <p className="mt-2 max-w-prose text-sm text-muted-foreground">
              <span className="font-medium text-foreground">How to use:</span> add what you supply on
              the left, narrow with the filters, then open a solicitation on DIBBS to quote. One row per
              solicitation, soonest deadline first.
            </p>
          </section>

          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search item name, NSN, category or solicitation #"
            className="mb-4 h-10 shadow-none"
            aria-label="Search solicitations"
          />

          <div className="mb-4 space-y-3 border-y py-4 text-xs">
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

            <FilterRow label="Due within" hint={GLOSSARY.returnBy}>
              {[3, 7, 14, 0].map((d) => (
                <Chip key={d} active={filters.dueWithin === d} onClick={() => setFilter("dueWithin", d)}>
                  {d ? `${d} days` : "Any time"}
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
                <Chip key={v} active={filters.rfqKind === v} onClick={() => setFilter("rfqKind", v)}>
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
                className="h-7 w-72 rounded-md border bg-transparent px-2 outline-none focus:border-foreground/40"
                aria-label="Category"
              />
              <datalist id="category-options">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </FilterRow>

            <FilterRow label="Also">
              <Chip active={filters.hideTesting} onClick={() => setFilter("hideTesting", !filters.hideTesting)}>
                Hide first article / testing
              </Chip>
              <Hint text={GLOSSARY.firstArticle} />
              <Chip active={filters.techDocsOnly} onClick={() => setFilter("techDocsOnly", !filters.techDocsOnly)}>
                Has tech docs
              </Chip>
            </FilterRow>
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-3">
            {hasProfile && (
              <Segmented
                value={matchesOnly ? "matches" : "all"}
                onChange={(v) => setMatchesOnly(v === "matches")}
                options={[
                  { value: "matches", label: "Matches only" },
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
            <span className="text-sm font-medium tabular-nums">
              {rows.length.toLocaleString()} {showClosed ? "" : "open "}solicitation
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
            <span className="ml-auto text-xs text-muted-foreground">Soonest deadline first</span>
          </div>

          <div className="overflow-x-auto border-t">
            <Table className="text-[13px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {(
                    [
                      ["Solicitation", ""],
                      ["Item", GLOSSARY.fsc],
                      ["NSN", GLOSSARY.nsn],
                      ["Lines / Qty", "Line items in this solicitation · total quantity requested."],
                      ["Return by", GLOSSARY.returnBy],
                      ["Flags", "Set-aside, testing requirements, tech docs, and the same NSN in other solicitations."],
                      ["Match", "Why this matches what you supply."],
                    ] as const
                  ).map(([h, hint]) => (
                    <TableHead
                      key={h}
                      className={cn(
                        "h-9 text-[11px] font-medium uppercase tracking-wider text-muted-foreground",
                        h === "Lines / Qty" && "text-right",
                      )}
                    >
                      {h}
                      {hint && <Hint text={hint} />}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.slice(0, MAX_ROWS).map(({ s, reasons }) => {
                  const left = today ? daysUntil(s.returnByDate, today) : null;
                  const dueSoon = s.isOpen && left !== null && left <= DUE_SOON_DAYS;
                  return (
                    <TableRow key={s.solicitation} className={cn(!s.isOpen && "text-muted-foreground")}>
                      <TableCell className="align-top">
                        <a
                          href={s.dibbsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="whitespace-nowrap font-medium underline-offset-4 hover:underline"
                        >
                          {s.solicitation} ↗
                        </a>
                        <div className="text-xs text-muted-foreground">
                          {s.rfqKind && s.rfqKind !== "other" ? s.rfqKind : ""}
                          {!s.isOpen && ` · ${s.status}`}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[280px] align-top">
                        <div className="truncate" title={s.nomenclature}>
                          {s.nomenclature}
                        </div>
                        <div className="truncate text-xs text-muted-foreground" title={s.fscNames.join(", ")}>
                          {s.fscs[0] ? `${s.fscs[0]} · ${s.fscNames[0] ?? ""}` : "Part number"}
                        </div>
                      </TableCell>
                      <TableCell className="align-top tabular-nums">
                        {(s.nsns.length ? s.nsns : s.partNumbers).slice(0, 2).map((n) => (
                          <div key={n}>{n}</div>
                        ))}
                        {s.nsns.length > 2 && (
                          <div className="text-xs text-muted-foreground">+{s.nsns.length - 2} more</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right align-top tabular-nums">
                        <span className="text-muted-foreground">{s.lineCount} ·</span>{" "}
                        {s.totalQuantity ? s.totalQuantity.toLocaleString() : "—"}
                      </TableCell>
                      <TableCell className={cn("whitespace-nowrap align-top", dueSoon && "font-medium text-due")}>
                        {fmtDate(s.returnByDate)}
                        {s.isOpen && left !== null && (
                          <div className={cn("text-xs", !dueSoon && "text-muted-foreground")}>
                            {left <= 0 ? "due today" : `${left}d left`}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex max-w-[260px] flex-wrap gap-1">
                          {flags(s).map((f) => (
                            <span
                              key={f}
                              className="rounded-sm border px-1.5 py-px text-[11px] whitespace-nowrap text-muted-foreground"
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
                              key={r}
                              className="rounded-sm border border-olive/30 bg-olive-wash px-1.5 py-px text-[11px] whitespace-nowrap text-olive"
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={7} className="py-12 text-center text-muted-foreground">
                      No matches. Try removing a filter{hasProfile ? " or switching to All" : ""}.
                    </TableCell>
                  </TableRow>
                )}
                {rows.length > MAX_ROWS && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={7} className="py-4 text-center text-xs text-muted-foreground">
                      Showing the {MAX_ROWS} soonest of {rows.length.toLocaleString()}. Add a filter to narrow down.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </main>
      </div>
    </div>
  );
}

function ProfilePanel({ profile, onChange }: { profile: Profile; onChange: (p: Profile) => void }) {
  const fields: { key: keyof Profile; label: string; hint: string }[] = [
    { key: "keywords", label: "Keywords", hint: "bolt, gasket, connector" },
    { key: "fscs", label: "FSCs", hint: "5305, 5306" },
    { key: "nsns", label: "NSNs", hint: "Paste from your spreadsheet" },
  ];

  return (
    <aside className="w-full shrink-0 border-b px-6 py-8 md:w-72 md:border-r md:border-b-0">
      <h2 className="text-sm font-semibold">What you supply</h2>
      <p className="mt-1 text-xs text-muted-foreground">Saved in this browser.</p>

      <div className="mt-6 space-y-5">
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

      <div className="mt-6 flex gap-4 text-xs">
        <button
          type="button"
          onClick={() => onChange(SAMPLE_PROFILE)}
          className="text-olive underline-offset-4 hover:underline"
        >
          Try a fastener supplier
        </button>
        {!isProfileEmpty(profile) && (
          <button
            type="button"
            onClick={() => onChange(EMPTY_PROFILE)}
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Clear
          </button>
        )}
      </div>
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
    <div role="radiogroup" className="inline-flex h-8 rounded-md border p-0.5 text-xs">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-[4px] px-3 transition-colors",
            value === o.value ? "bg-foreground text-white" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function FilterRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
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

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-7 rounded-md border px-2.5 transition-colors",
        active ? "border-foreground bg-foreground text-white" : "text-muted-foreground hover:text-foreground",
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
      <span
        tabIndex={0}
        aria-label={text}
        className="inline-flex size-3.5 cursor-help items-center justify-center rounded-full border text-[9px] text-muted-foreground"
      >
        ?
      </span>
      <span
        role="tooltip"
        className="pointer-events-none absolute top-5 left-1/2 z-10 hidden w-56 -translate-x-1/2 rounded-md border bg-white p-2 text-[11px] font-normal text-foreground shadow-sm group-hover:block group-focus-within:block"
      >
        {text}
      </span>
    </span>
  );
}
