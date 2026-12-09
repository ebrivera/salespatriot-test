"use client";

import Link from "next/link";
import { useState } from "react";
import type { AskResult, Filter } from "@/lib/ask";

const NAVY = "#24366C";
const INK = "#12171a";
const OLIVE = "#697565";
const RED = "#ac0000";

const EXAMPLES = [
  "Open WOSB set-asides for valves due this week",
  "Anything for NSN 5305-01-234-5678",
  "SDVOSB bearings due in 10 days",
  "FSC 5340 with quantity over 100",
];

const SET_ASIDE_NAMES: Record<string, string> = {
  unrestricted: "Unrestricted",
  small_business: "Small business",
  hubzone: "HUBZone",
  sdvosb: "SDVOSB",
  wosb: "WOSB",
};

type Answer = { filter: Filter; parsedBy: "ai" | "rules"; results: AskResult[]; total: number };

function filterChips(f: Filter): string[] {
  const c: string[] = [];
  f.nsns.forEach((n) => c.push(`NSN ${n}`));
  f.fscs.forEach((x) => c.push(`FSC ${x}`));
  f.keywords.forEach((k) => c.push(`“${k}”`));
  f.setAsides.forEach((s) => c.push(SET_ASIDE_NAMES[s] ?? s));
  if (f.dueWithinDays !== undefined) c.push(`Due ≤ ${f.dueWithinDays} days`);
  if (f.minQty !== undefined) c.push(`Qty ≥ ${f.minQty}`);
  if (f.firstArticle !== undefined) c.push(f.firstArticle ? "First article" : "No first article");
  c.push(f.openOnly ? "Open only" : "Any status");
  return c;
}

export default function AskPage() {
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);

  async function ask(question: string) {
    if (!question.trim()) return;
    setQ(question);
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `Error ${res.status}`);
      setAnswer((await res.json()) as Answer);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ maxWidth: 820, margin: "0 auto", padding: "32px 20px", color: INK, fontFamily: "inherit" }}>
      <Link href="/" style={{ color: NAVY, fontSize: 14, textDecoration: "none" }}>
        ← All RFQs
      </Link>
      <h1 style={{ fontSize: 28, fontWeight: 600, margin: "16px 0 4px" }}>Ask</h1>
      <p style={{ color: OLIVE, fontSize: 14, margin: "0 0 20px" }}>
        Describe what you’re looking for. We turn it into a filter and search DIBBS solicitations — no made-up answers.
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(q);
        }}
        style={{ display: "flex", gap: 8 }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. open WOSB set-asides for valves due this week"
          maxLength={500}
          style={{ flex: 1, padding: "12px 14px", border: "1px solid #d4d6d8", borderRadius: 10, fontSize: 15, color: INK }}
        />
        <button
          type="submit"
          disabled={loading || !q.trim()}
          style={{
            background: NAVY,
            color: "white",
            border: 0,
            borderRadius: 10,
            padding: "0 18px",
            fontWeight: 600,
            opacity: loading || !q.trim() ? 0.6 : 1,
            cursor: "pointer",
          }}
        >
          {loading ? "Searching…" : "Ask"}
        </button>
      </form>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            onClick={() => ask(ex)}
            style={{
              border: "1px solid #d4d6d8",
              background: "white",
              borderRadius: 999,
              padding: "6px 12px",
              fontSize: 13,
              color: INK,
              cursor: "pointer",
            }}
          >
            {ex}
          </button>
        ))}
      </div>

      {error && <p style={{ color: RED, marginTop: 20 }}>{error}</p>}

      {answer && (
        <section style={{ marginTop: 28 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 13 }}>
            <span style={{ color: OLIVE, fontWeight: 600 }}>Understood as:</span>
            {filterChips(answer.filter).map((c) => (
              <span key={c} style={{ background: "#eef0f6", color: NAVY, borderRadius: 6, padding: "3px 8px" }}>
                {c}
              </span>
            ))}
            <span style={{ color: OLIVE, marginLeft: "auto" }}>
              {answer.parsedBy === "ai" ? "AI-parsed" : "Rule-parsed"} · {answer.total} match{answer.total === 1 ? "" : "es"}
              {answer.total > answer.results.length ? ` (showing ${answer.results.length})` : ""}
            </span>
          </div>

          {answer.results.length === 0 ? (
            <p style={{ color: OLIVE, marginTop: 20 }}>No matching solicitations. Try fewer filters.</p>
          ) : (
            <ul style={{ listStyle: "none", padding: 0, margin: "16px 0 0", borderTop: "1px solid #e6e7e9" }}>
              {answer.results.map((r) => {
                const urgent = r.daysLeft !== null && r.daysLeft <= 3;
                return (
                  <li
                    key={r.solicitation}
                    style={{ display: "flex", gap: 16, padding: "14px 0", borderBottom: "1px solid #e6e7e9", alignItems: "baseline" }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{r.nomenclature || "—"}</div>
                      <div style={{ fontSize: 13, color: OLIVE, marginTop: 2 }}>
                        <a href={r.dibbsUrl} target="_blank" rel="noopener noreferrer" style={{ color: NAVY }}>
                          {r.solicitation} ↗
                        </a>
                        {r.nsns[0] ? ` · NSN ${r.nsns[0]}` : ""}
                        {` · ${SET_ASIDE_NAMES[r.setAsideLabel] ?? r.setAsideLabel}`}
                        {` · Qty ${r.totalQuantity.toLocaleString()}`}
                        {r.firstArticle ? " · First article" : ""}
                      </div>
                    </div>
                    <div style={{ textAlign: "right", fontSize: 13, whiteSpace: "nowrap" }}>
                      <div>{r.returnByDate}</div>
                      <div style={{ color: urgent ? RED : OLIVE, fontWeight: urgent ? 600 : 400 }}>
                        {r.daysLeft === null ? "" : r.daysLeft < 0 ? "Closed" : r.daysLeft === 0 ? "Due today" : `${r.daysLeft}d left`}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
