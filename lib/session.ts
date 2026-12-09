import { createHmac, timingSafeEqual } from "node:crypto";
import { getProfile } from "@/lib/profiles";

export const SESSION_COOKIE = "sp_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

type CookieReader = { get(name: string): { value: string } | undefined };

function sign(id: string): string {
  return createHmac("sha256", process.env.SESSION_SECRET || "demo-session-secret").update(id).digest("hex");
}

export function sessionValue(id: string): string {
  return `${id}.${sign(id)}`;
}

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_MAX_AGE,
};

// Returns the signed-in profile id, or null if the cookie is missing, forged or names no profile.
export function getSessionProfileId(cookies: CookieReader): string | null {
  const raw = cookies.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const id = raw.slice(0, dot);
  const got = Buffer.from(raw.slice(dot + 1));
  const want = Buffer.from(sign(id));
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  return getProfile(id) ? id : null;
}
