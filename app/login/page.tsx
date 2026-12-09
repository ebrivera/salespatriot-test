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
    <main className="flex min-h-screen items-center justify-center px-4 text-foreground">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5" aria-labelledby="login-title">
        <div>
          <h1 id="login-title" className="text-sm font-semibold tracking-tight">
            Sign in to Solicitation Browser
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            See only the DLA DIBBS requests for quotes that fit what your company supplies.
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
            className="h-10 shadow-none"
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
            className="h-10 shadow-none"
          />
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy} className="h-10 w-full">
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <p className="text-center text-xs">
          <Link href="/" className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            Browse without signing in
          </Link>
        </p>
      </form>
    </main>
  );
}
