"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

// Company sign-in. A signed-in company sees only the RFQs that fit its parts and set-asides.
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (r.ok) {
        router.push("/");
        return;
      }
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      setError(body.error || "Email or password is incorrect.");
    } catch {
      setError("Couldn't reach the server. Try again.");
    }
    setBusy(false);
  };

  return (
    <main className="flex min-h-screen flex-col bg-[#f6f6f6] text-[#12171a] md:flex-row">
      <section className="flex flex-col justify-center border-b border-black/10 px-6 py-10 md:w-1/2 md:border-r md:border-b-0 md:px-14">
        <p className="text-xs font-semibold tracking-wide text-[#697565] uppercase">SalesPatriot</p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight">SalesPatriot · Solicitation Browser</h2>
        <p className="mt-3 max-w-md text-sm text-[#12171a]/75">
          Every DIBBS RFQ that matches your parts — updated hourly, one row per solicitation.
        </p>
        <ul className="mt-6 space-y-2 text-xs text-[#12171a]/70">
          {["Refreshed hourly from DLA DIBBS", "Every day checked against DIBBS's own count", "Set-aside aware"].map((t) => (
            <li key={t} className="flex items-center gap-2">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#697565]" />
              {t}
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-1 items-center justify-center bg-white px-6 py-10">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5" aria-labelledby="login-title">
        <div>
          <h1 id="login-title" className="text-lg font-semibold tracking-tight">
            Sign in
          </h1>
          <p className="mt-1 text-xs text-[#12171a]/65">
            Signed-in companies see only the RFQs that fit their parts and set-asides.
          </p>
        </div>
        <div>
          <label htmlFor="email" className="mb-1.5 block text-xs font-medium">
            Work email
          </label>
          <Input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!error}
            className="h-10 border-black/15 shadow-none"
          />
        </div>
        <div>
          <label htmlFor="password" className="mb-1.5 block text-xs font-medium">
            Password
          </label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!error}
            className="h-10 border-black/15 shadow-none"
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy} className="h-10 w-full bg-[#24366C] text-white hover:bg-[#24366C]/90">
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <p className="border-t border-black/10 pt-4 text-center text-xs">
          <Link href="/" className="text-[#697565] underline-offset-4 hover:text-[#12171a] hover:underline">
            Browse without signing in →
          </Link>
        </p>
      </form>
      </section>
    </main>
  );
}
