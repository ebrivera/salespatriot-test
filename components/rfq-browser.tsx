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
import type { Profile, RfqFeed } from "@/lib/types";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "sb.profile.v1";
const DUE_SOON_DAYS = 3;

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

export function RfqBrowser({ feed }: { feed: RfqFeed }) {
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [matchesOnly, setMatchesOnly] = useState(true);
  const [query, setQuery] = useState("");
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

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return feed.rfqs
      .map((rfq) => ({ rfq, reasons: hasProfile ? matchReasons(rfq, profile) : [] }))
      .filter(({ reasons }) => !hasProfile || !matchesOnly || reasons.length > 0)
      .filter(({ rfq }) =>
        !q
          ? true
          : [rfq.solicitation, rfq.nsn, rfq.nomenclature, rfq.fsc, rfq.partNumber ?? ""]
              .join(" ")
              .toLowerCase()
              .includes(q),
      )
      .sort((a, b) => a.rfq.returnByDate.localeCompare(b.rfq.returnByDate));
  }, [feed.rfqs, profile, hasProfile, matchesOnly, query]);

  const matchCount = useMemo(
    () => (hasProfile ? feed.rfqs.filter((r) => matchReasons(r, profile).length).length : 0),
    [feed.rfqs, profile, hasProfile],
  );

  return (
    <div className="flex min-h-screen flex-col text-foreground">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <span className="text-sm font-semibold tracking-tight">Solicitation Browser</span>
        <span className="text-xs text-muted-foreground">
          {feed.source === "sample" ? "Sample data" : "DIBBS"} · updated{" "}
          {new Date(feed.updatedAt).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </span>
      </header>

      <div className="flex flex-1 flex-col md:flex-row">
        <ProfilePanel profile={profile} onChange={updateProfile} />

        <main className="min-w-0 flex-1 px-6 py-8">
          <section className="mb-8">
            <p className="text-sm text-muted-foreground">
              {hasProfile ? "Worth quoting today" : "Today's solicitations"}
            </p>
            <p className="mt-1 text-4xl font-medium tracking-tight tabular-nums">
              {hasProfile ? (
                <>
                  <span className="text-olive">{matchCount.toLocaleString()}</span>
                  <span className="text-muted-foreground/70">
                    {" "}
                    of {feed.rfqs.length.toLocaleString()}
                  </span>
                </>
              ) : (
                feed.rfqs.length.toLocaleString()
              )}
            </p>
            {!hasProfile && (
              <p className="mt-2 max-w-prose text-sm text-muted-foreground">
                Add the NSNs, FSCs or keywords you can supply, and this list narrows to the
                solicitations worth your time.
              </p>
            )}
          </section>

          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search solicitation, NSN or item"
              className="h-8 max-w-xs shadow-none"
              aria-label="Search solicitations"
            />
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
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {rows.length.toLocaleString()} shown · soonest deadline first
            </span>
          </div>

          <div className="overflow-x-auto border-t">
            <Table className="text-[13px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {["Solicitation", "NSN", "FSC", "Item", "Qty", "Issued", "Return by", "Match", ""].map(
                    (h) => (
                      <TableHead
                        key={h}
                        className={cn(
                          "h-9 text-[11px] font-medium uppercase tracking-wider text-muted-foreground",
                          h === "Qty" && "text-right",
                        )}
                      >
                        {h}
                      </TableHead>
                    ),
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ rfq, reasons }) => {
                  const left = today ? daysUntil(rfq.returnByDate, today) : null;
                  const dueSoon = left !== null && left <= DUE_SOON_DAYS;
                  return (
                    <TableRow key={`${rfq.solicitation}-${rfq.prNumber ?? rfq.nsn}`}>
                      <TableCell className="font-medium">{rfq.solicitation}</TableCell>
                      <TableCell className="tabular-nums">{rfq.nsn}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{rfq.fsc}</TableCell>
                      <TableCell className="max-w-[260px] truncate" title={rfq.nomenclature}>
                        {rfq.nomenclature}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {rfq.quantity?.toLocaleString() ?? "—"}
                        {rfq.unit && <span className="ml-1 text-muted-foreground">{rfq.unit}</span>}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{fmtDate(rfq.issueDate)}</TableCell>
                      <TableCell className={cn(dueSoon && "font-medium text-due")}>
                        {fmtDate(rfq.returnByDate)}
                        {dueSoon && left !== null && (
                          <span className="ml-1.5 text-xs">
                            {left <= 0 ? "today" : `${left}d left`}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {reasons.map((r) => (
                            <span
                              key={r}
                              className="rounded-sm border border-olive/30 bg-olive-wash px-1.5 py-px text-[11px] text-olive"
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <a
                          href={rfq.dibbsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="whitespace-nowrap text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                        >
                          Open on DIBBS ↗
                        </a>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={9} className="py-12 text-center text-muted-foreground">
                      Nothing matches. Broaden your profile or switch to All.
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
