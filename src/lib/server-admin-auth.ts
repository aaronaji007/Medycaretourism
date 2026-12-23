import "server-only";

import { readFile } from "fs/promises";
import path from "path";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { cookies, headers } from "next/headers";
import { list } from "@vercel/blob";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  signSession,
  verifySession,
  type SessionPayload,
} from "./session-token";
import { mutateDirectory, readDirectory } from "./admin-directory";
import {
  permissionsForRole,
  type AdminUserRecord,
  type Permission,
} from "./admin-permissions";

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

/**
 * Stored credential record. Passwords are never stored in plain text —
 * only an scrypt hash with a per-record random salt.
 */
export interface StoredCredentials {
  username: string;
  passwordHash: string; // "scrypt$<saltHex>$<hashHex>"
  version: string; // rotated on every password change → invalidates old sessions
  updatedAt?: string;
}

const PREFIX = "carte-clinique/admin-auth";
const LOCAL_FILE = path.join(process.cwd(), "uploads", "admin-auth.json");

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, saltHex, hashHex] = stored.split("$");
  if (algo !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function safeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// ---------------------------------------------------------------------------
// Storage (local file in dev, Vercel Blob in production)
// ---------------------------------------------------------------------------

/** Raw record may be a legacy plaintext record written by the previous version. */
type RawRecord = Partial<StoredCredentials> & { password?: string };

function normalise(raw: RawRecord | null): RawRecord | null {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.passwordHash !== "string" && typeof raw.password !== "string") return null;
  return raw;
}

async function readLocal(): Promise<RawRecord | null> {
  try {
    return normalise(JSON.parse(await readFile(LOCAL_FILE, "utf8")));
  } catch {
    return null;
  }
}

async function readBlob(): Promise<RawRecord | null> {
  const { blobs } = await list({ prefix: PREFIX, token: process.env.BLOB_READ_WRITE_TOKEN });
  if (!blobs.length) return null;
  const latest = blobs.reduce((a, b) => (a.uploadedAt > b.uploadedAt ? a : b));
  const res = await fetch(latest.url, { cache: "no-store" });
  if (!res.ok) return null;
  return normalise(await res.json());
}

const hasBlobStorage = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

/** Legacy single-admin credentials file/blob, used once to seed the admin directory. */
export async function readLegacyCredentials(): Promise<RawRecord | null> {
  try {
    return hasBlobStorage() ? await readBlob() : await readLocal();
  } catch (err) {
    console.error("[admin-auth] failed to read credentials", err);
    return null;
  }
}

/** True when the root admin is still using the bootstrap/default password. */
export async function isUsingBootstrapPassword(): Promise<boolean> {
  const dir = await readDirectory();
  return dir.users.some((u) => u.version === "bootstrap" && !u.passwordHash);
}

/**
 * Bootstrap credentials used only until the first password change.
 * Set ADMIN_PASSWORD in the environment so the default is never "admin" in production.
 */
function bootstrapPassword(): string {
  return process.env.ADMIN_PASSWORD || "admin";
}

export function publicUser(user: AdminUserRecord) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function getAccountInfo() {
  const dir = await readDirectory();
  const root = dir.users.find((u) => u.id === "user-root") || dir.users[0];
  if (!root || !root.passwordHash) {
    return {
      username: root?.username || process.env.ADMIN_USERNAME || "admin",
      isDefault: true,
      updatedAt: null as string | null,
    };
  }
  return {
    username: root.username,
    isDefault: false,
    updatedAt: root.updatedAt ?? null,
  };
}

async function findUser(identifier: string): Promise<AdminUserRecord | null> {
  const key = identifier.trim().toLowerCase();
  if (!key) return null;
  const dir = await readDirectory();
  return (
    dir.users.find((u) => u.username.toLowerCase() === key) ||
    dir.users.find((u) => u.email.toLowerCase() === key) ||
    null
  );
}

/** Verify a username or email + password against the admin directory. */
async function checkCredentials(identifier: string, password: string): Promise<AdminUserRecord | null> {
  const user = await findUser(identifier);
  if (!user) {
    // Keep timing similar for unknown usernames.
    await hashPassword(password);
    return null;
  }
  if (!user.isActive) return null;
  if (user.version === "bootstrap" && !user.passwordHash) {
    return safeEqualStr(identifier.trim().toLowerCase(), user.username.toLowerCase()) &&
      safeEqualStr(password, bootstrapPassword())
      ? user
      : null;
  }
  if (!user.passwordHash) return null;
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}

// ---------------------------------------------------------------------------
// Brute-force protection (best-effort, per server instance)
// ---------------------------------------------------------------------------

const attempts = new Map<string, { count: number; first: number; lockedUntil: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

export async function clientIp(): Promise<string> {
  const h = await headers();
  return (
    h.get("x-real-ip") ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function isLocked(key: string): number {
  const rec = attempts.get(key);
  if (!rec) return 0;
  const now = Date.now();
  if (rec.lockedUntil > now) return rec.lockedUntil - now;
  if (now - rec.first > WINDOW_MS) attempts.delete(key);
  return 0;
}

function recordFailure(key: string) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || now - rec.first > WINDOW_MS) {
    attempts.set(key, { count: 1, first: now, lockedUntil: 0 });
    return;
  }
  rec.count += 1;
  if (rec.count >= MAX_ATTEMPTS) rec.lockedUntil = now + LOCK_MS;
}

/** Generic fixed-window rate limiter for public endpoints (per instance). */
const buckets = new Map<string, { count: number; reset: number }>();
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    if (buckets.size > 10_000) {
      for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
    }
    return true;
  }
  b.count += 1;
  return b.count <= limit;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

async function setSessionCookie(payload: Omit<SessionPayload, "exp">) {
  const token = await signSession({
    ...payload,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function login(
  username: string,
  password: string,
): Promise<{ success: true } | { success: false; error: string }> {
  if (typeof username !== "string" || typeof password !== "string") {
    return { success: false, error: "Invalid username or password." };
  }
  if (username.length > 100 || password.length > 256) {
    return { success: false, error: "Invalid username or password." };
  }

  const key = `login:${await clientIp()}`;
  const lockedFor = isLocked(key);
  if (lockedFor > 0) {
    return {
      success: false,
      error: `Too many failed attempts. Try again in ${Math.ceil(lockedFor / 60000)} minutes.`,
    };
  }

  const user = await checkCredentials(username, password);
  if (!user) {
    recordFailure(key);
    return { success: false, error: "Invalid username or password." };
  }

  attempts.delete(key);
  await setSessionCookie({
    sub: user.username,
    v: user.version,
    uid: user.id,
    role: user.role,
  });
  return { success: true };
}

export async function logout() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

/** Returns the active session or null. Re-checks that the user is active and still on this version. */
export async function getSession(): Promise<SessionPayload | null> {
  const jar = await cookies();
  const session = await verifySession(jar.get(SESSION_COOKIE)?.value);
  if (!session) return null;
  const dir = await readDirectory();
  const user = (session.uid && dir.users.find((u) => u.id === session.uid)) ||
    dir.users.find((u) => u.username.toLowerCase() === session.sub.toLowerCase());
  if (!user || !user.isActive) return null;
  if (!safeEqualStr(session.v, user.version)) return null;
  return {
    ...session,
    sub: user.username,
    uid: user.id,
    role: user.role,
  };
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  constructor() {
    super("Forbidden");
    this.name = "ForbiddenError";
  }
}

/**
 * Throw unless the caller has a valid admin session. Use at the top of every admin action.
 * Sessions created with the bootstrap/default password can ONLY change the password —
 * every other admin capability is blocked until a real password is set.
 */
export async function requireAdmin(opts: { allowBootstrap?: boolean } = {}): Promise<SessionPayload> {
  const s = await getSession();
  if (!s) throw new UnauthorizedError();
  if (s.v === "bootstrap" && !opts.allowBootstrap) throw new UnauthorizedError();
  return s;
}

/** Throw unless the signed-in user's role has the requested permission. */
export async function requirePermission(permission: Permission): Promise<SessionPayload> {
  const s = await requireAdmin();
  const dir = await readDirectory();
  const perms = permissionsForRole(dir.roles, s.role || "");
  if (!perms.includes(permission)) throw new ForbiddenError();
  return s;
}

export function validateNewPassword(newPassword: string): string | null {
  if (typeof newPassword !== "string" || newPassword.length < 10) {
    return "New password must be at least 10 characters long.";
  }
  if (newPassword.length > 256) return "New password is too long.";
  if (newPassword.toLowerCase() === "admin" || newPassword.toLowerCase() === "password1234") {
    return "That password is too common. Pick something unique.";
  }
  return null;
}

export async function setUserPassword(
  userId: string,
  newPassword: string,
): Promise<{ success: true } | { success: false; error: string }> {
  const err = validateNewPassword(newPassword);
  if (err) return { success: false, error: err };
  const hash = await hashPassword(newPassword);
  const version = randomBytes(8).toString("hex");
  const now = new Date().toISOString();
  const ok = await mutateDirectory((dir) => {
    const user = dir.users.find((u) => u.id === userId);
    if (!user) return false;
    user.passwordHash = hash;
    user.version = version;
    user.mustChangePassword = false;
    user.updatedAt = now;
    return true;
  });
  return ok ? { success: true } : { success: false, error: "User not found." };
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  newUsername?: string,
): Promise<{ success: true; username: string } | { success: false; error: string }> {
  const session = await requireAdmin({ allowBootstrap: true });

  const err = validateNewPassword(newPassword);
  if (err) return { success: false, error: err };

  const key = `chpw:${await clientIp()}`;
  if (isLocked(key) > 0) {
    return { success: false, error: "Too many failed attempts. Try again later." };
  }

  const user = await findUser(session.sub);
  if (!user) return { success: false, error: "Account not found." };
  const verified = await checkCredentials(user.username, currentPassword);
  if (!verified) {
    recordFailure(key);
    return { success: false, error: "The current password you entered is incorrect." };
  }

  const username = (newUsername ?? user.username).trim();
  if (!/^[a-zA-Z0-9._@-]{3,64}$/.test(username)) {
    return {
      success: false,
      error: "Username must be 3–64 characters: letters, numbers, dot, dash, underscore or @.",
    };
  }

  const passwordHash = await hashPassword(newPassword);
  const version = randomBytes(8).toString("hex");
  const now = new Date().toISOString();
  await mutateDirectory((dir) => {
    const target = dir.users.find((u) => u.id === user.id);
    if (!target) return;
    if (dir.users.some((u) => u.id !== target.id && u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error("That username is already taken.");
    }
    target.username = username;
    target.passwordHash = passwordHash;
    target.version = version;
    target.mustChangePassword = false;
    target.updatedAt = now;
  });
  // Re-issue this admin's session with the new version; other sessions for this user are invalidated.
  await setSessionCookie({ sub: username, v: version, uid: user.id, role: user.role });
  return { success: true, username };
}
