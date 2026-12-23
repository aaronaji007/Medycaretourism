import "server-only";

import { readFile, writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { put, list, del } from "@vercel/blob";
import {
  defaultCustomerRoles,
  defaultRoles,
  type AdminDirectory,
} from "./admin-permissions";
import { hashPassword, readLegacyCredentials } from "./server-admin-auth";

const PREFIX = "carte-clinique/admin-directory";
const LOCAL_FILE = path.join(process.cwd(), "uploads", "admin-directory.json");

const hasBlobStorage = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

export function newId(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString("hex")}`;
}

async function readLocal(): Promise<AdminDirectory | null> {
  try {
    const raw = JSON.parse(await readFile(LOCAL_FILE, "utf8")) as Partial<AdminDirectory>;
    return normalise(raw);
  } catch {
    return null;
  }
}

async function writeLocal(dir: AdminDirectory): Promise<void> {
  await mkdir(path.dirname(LOCAL_FILE), { recursive: true });
  await writeFile(LOCAL_FILE, JSON.stringify(dir, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
}

async function readBlob(): Promise<AdminDirectory | null> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const { blobs } = await list({ prefix: PREFIX, token });
  if (!blobs.length) return null;
  const latest = blobs.reduce((a, b) => (a.uploadedAt > b.uploadedAt ? a : b));
  const res = await fetch(latest.url, { cache: "no-store" });
  if (!res.ok) return null;
  return normalise(await res.json());
}

async function writeBlob(dir: AdminDirectory): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const written = await put(`${PREFIX}.json`, JSON.stringify(dir), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: true,
    cacheControlMaxAge: 0,
    token,
  });
  const { blobs } = await list({ prefix: PREFIX, token });
  for (const b of blobs) {
    if (b.url !== written.url) await del(b.url, { token }).catch(() => {});
  }
}

function normalise(raw: Partial<AdminDirectory> | null): AdminDirectory | null {
  if (!raw || typeof raw !== "object") return null;
  return {
    roles: Array.isArray(raw.roles) ? raw.roles : defaultRoles(),
    users: Array.isArray(raw.users) ? raw.users : [],
    customerRoles: Array.isArray(raw.customerRoles) ? raw.customerRoles : defaultCustomerRoles(),
    patients: Array.isArray(raw.patients) ? raw.patients : [],
  };
}

async function seedDirectory(): Promise<AdminDirectory> {
  const dir: AdminDirectory = {
    roles: defaultRoles(),
    users: [],
    customerRoles: defaultCustomerRoles(),
    patients: [],
  };

  // Carry over the existing single-admin credentials so current logins keep working.
  const legacy = await readLegacyCredentials();
  if (legacy) {
    const passwordHash =
      legacy.passwordHash ||
      (typeof legacy.password === "string" && legacy.password
        ? await hashPassword(legacy.password)
        : "");
    dir.users.push({
      id: "user-root",
      name: "Administrator",
      username: legacy.username || process.env.ADMIN_USERNAME || "admin",
      email: "",
      passwordHash,
      role: "Admin",
      isActive: true,
      mustChangePassword: !legacy.passwordHash,
      version: legacy.version || "v1",
      createdAt: legacy.updatedAt || new Date().toISOString(),
      updatedAt: legacy.updatedAt ?? null,
    });
  } else {
    dir.users.push({
      id: "user-root",
      name: "Administrator",
      username: process.env.ADMIN_USERNAME || "admin",
      email: "",
      passwordHash: "",
      role: "Admin",
      isActive: true,
      mustChangePassword: true,
      version: "bootstrap",
      createdAt: new Date().toISOString(),
      updatedAt: null,
    });
  }

  await writeDirectory(dir);
  return dir;
}

export async function readDirectory(): Promise<AdminDirectory> {
  try {
    const dir = hasBlobStorage() ? await readBlob() : await readLocal();
    if (dir) {
      // Ensure defaults exist even if the stored directory predates them.
      if (!dir.roles.length) dir.roles = defaultRoles();
      if (!dir.customerRoles.length) dir.customerRoles = defaultCustomerRoles();
      if (!dir.users.length) {
        const legacy = await readLegacyCredentials();
        if (legacy) {
          dir.users.push({
            id: "user-root",
            name: "Administrator",
            username: legacy.username || process.env.ADMIN_USERNAME || "admin",
            email: "",
            passwordHash: legacy.passwordHash || (legacy.password ? await hashPassword(legacy.password) : ""),
            role: "Admin",
            isActive: true,
            mustChangePassword: !legacy.passwordHash,
            version: legacy.version || "v1",
            createdAt: legacy.updatedAt || new Date().toISOString(),
            updatedAt: legacy.updatedAt ?? null,
          });
        }
      }
      return dir;
    }
  } catch (err) {
    console.error("[admin-directory] failed to read directory", err);
  }
  return seedDirectory();
}

export async function writeDirectory(dir: AdminDirectory): Promise<void> {
  if (hasBlobStorage()) await writeBlob(dir);
  else await writeLocal(dir);
}

/** Serialise read-modify-write cycles within one server instance. */
let queue: Promise<unknown> = Promise.resolve();
export async function mutateDirectory<T>(fn: (dir: AdminDirectory) => Promise<T> | T): Promise<T> {
  const job = queue.then(async () => {
    const dir = await readDirectory();
    const result = await fn(dir);
    await writeDirectory(dir);
    return result;
  });
  queue = job.catch(() => {});
  return job;
}
