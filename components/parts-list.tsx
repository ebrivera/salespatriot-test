"use client";

import { useRef } from "react";
import { Textarea } from "@/components/ui/textarea";

type Parsed = { nsns: string[]; invalid: string[] };

// "My parts list": paste NSNs straight from Excel (any column, with or without dashes)
// or upload a .csv/.txt. The page turns them into matches.
export function PartsList({
  text,
  parsed,
  onChange,
  hint,
}: {
  text: string;
  parsed: Parsed;
  onChange: (text: string) => void;
  hint: React.ReactNode;
}) {
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const body = await file.text();
    onChange(text.trim() ? `${text.trim()}\n${body}` : body);
    if (fileRef.current) fileRef.current.value = "";
  };

  const n = parsed.nsns.length;
  const m = parsed.invalid.length;

  return (
    <div>
      <div className="mb-1.5 flex items-center text-xs font-medium">
        <label htmlFor="parts-list">My parts list</label>
        {hint}
      </div>
      <Textarea
        id="parts-list"
        value={text}
        placeholder={"Paste NSNs from Excel\n5305-00-123-4567\n5305001234567"}
        rows={4}
        className="min-h-0 resize-y font-mono text-[12px] shadow-none"
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="mt-1.5 flex items-center gap-3 text-xs">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          Upload .csv / .txt
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        {text.trim() && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Clear
          </button>
        )}
      </div>
      {text.trim() !== "" && (
        <p className="mt-2 text-xs tabular-nums" aria-live="polite">
          <span className="font-medium text-olive">
            {n.toLocaleString()} NSN{n === 1 ? "" : "s"} loaded
          </span>
          {m > 0 && (
            <span className="text-muted-foreground" title={parsed.invalid.slice(0, 20).join("\n")}>
              , {m.toLocaleString()} not recognized
            </span>
          )}
        </p>
      )}
    </div>
  );
}
