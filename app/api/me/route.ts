import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getProfile, publicProfile } from "@/lib/profiles";
import { getSessionProfileId } from "@/lib/session";

// GET /api/me -> the signed-in customer's public profile, or 401.
export async function GET() {
  const id = getSessionProfileId(await cookies());
  const profile = id ? getProfile(id) : null;
  if (!profile) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json(publicProfile(profile));
}
