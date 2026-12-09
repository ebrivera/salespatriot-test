import { createHash, timingSafeEqual } from "node:crypto";
import atlas from "@/data/profiles/atlas.json";
import rivera from "@/data/profiles/rivera.json";

export type CustomerProfile = {
  id: string;
  company: string;
  size: "large" | "small";
  loginEmail: string;
  salt: string;
  passwordHash: string; // sha256 hex of salt + password
  setAsideEligible: string[];
  nsns: string[];
  fscs: string[];
  keywords: string[];
  notifyEmail: string;
};

export type PublicProfile = Omit<CustomerProfile, "salt" | "passwordHash" | "loginEmail">;

const PROFILES = [atlas, rivera] as CustomerProfile[];

export function getProfile(id: string): CustomerProfile | null {
  return PROFILES.find((p) => p.id === id) ?? null;
}

export function findByEmail(email: string): CustomerProfile | null {
  const e = email.trim().toLowerCase();
  return PROFILES.find((p) => p.loginEmail.toLowerCase() === e) ?? null;
}

export function verifyPassword(profile: CustomerProfile, password: string): boolean {
  const got = createHash("sha256").update(profile.salt + password).digest();
  const want = Buffer.from(profile.passwordHash, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

export function publicProfile(p: CustomerProfile): PublicProfile {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { salt, passwordHash, loginEmail, ...rest } = p;
  return rest;
}
