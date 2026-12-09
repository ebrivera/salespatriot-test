import { NextResponse } from "next/server";
import { findByEmail, verifyPassword } from "@/lib/profiles";
import { SESSION_COOKIE, sessionCookieOptions, sessionValue } from "@/lib/session";

// POST /api/login {email, password} -> {id, company} and a session cookie, or 401.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = typeof body.email === "string" ? body.email : "";
  const password = typeof body.password === "string" ? body.password : "";
  const profile = findByEmail(email);
  if (!profile || !verifyPassword(profile, password)) {
    return NextResponse.json({ error: "Wrong email or password" }, { status: 401 });
  }
  const res = NextResponse.json({ id: profile.id, company: profile.company });
  res.cookies.set(SESSION_COOKIE, sessionValue(profile.id), sessionCookieOptions);
  return res;
}
