"use server";

import { db } from "@/prisma/db";
import type { FieldInputTypes, FieldOutputTypes } from "@/prisma/contract.d";
import { revalidatePath } from "next/cache";
import { randomBytes } from "crypto";
import {
  hashPassword,
  requireAdmin,
  requirePermission,
  login,
  logout,
  getSession,
  getAccountInfo,
  changePassword,
  setUserPassword,
  publicUser,
  validateNewPassword,
  clientIp,
  rateLimit,
} from "@/lib/server-admin-auth";
import { mutateDirectory, newId, readDirectory } from "@/lib/admin-directory";
import {
  ALL_PERMISSIONS,
  permissionsForRole,
  type AdminDirectory,
  type AdminRoleRecord,
  type AdminUserRecord,
  type CustomerRoleRecord,
  type PatientRecord,
  type Permission,
} from "@/lib/admin-permissions";

/*
 * SECURITY NOTE
 * Every exported function in a "use server" file is a publicly callable HTTP
 * endpoint — hiding the button in the UI does not protect it. Every admin
 * action therefore calls `requireAdmin()` first, and every input is validated
 * against an explicit allow-list of fields with length limits.
 */

export type SpecialtyRow = Omit<FieldOutputTypes["public"]["Specialty"], "procedures"> & {
  procedures: string[];
};

export type PackageRow = Omit<FieldOutputTypes["public"]["Package"], "includes"> & {
  includes: string[];
  specialty: string;
};

export type InquiryRow = Omit<FieldOutputTypes["public"]["Inquiry"], "files"> & {
  files: string[];
};

export type SubscriberRow = FieldOutputTypes["public"]["Subscriber"];

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type SpecialtyCreate = Omit<FieldInputTypes["public"]["Specialty"], "id">;
type SpecialtyUpdate = Partial<Mutable<Omit<SpecialtyCreate, "slug">>>;
type PackageCreate = Omit<FieldInputTypes["public"]["Package"], "id">;
type PackageUpdate = Partial<Mutable<Omit<PackageCreate, "slug">>>;

// ---------------------------------------------------------------------------
// Input sanitisers (not exported → not endpoints)
// ---------------------------------------------------------------------------

function str(v: unknown, max: number, fallback = ""): string {
  if (typeof v !== "string") return fallback;
  return v.slice(0, max).trim();
}

function strArr(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === "string")
    .slice(0, maxItems)
    .map((x) => x.slice(0, maxLen).trim())
    .filter(Boolean);
}

function cleanProcedure(raw: string): string {
  return raw.split(/\s*·\s*|\s*—\s*/)[0].trim();
}

function slugify(v: unknown): string {
  return str(v, 120)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Only allow site-relative image paths or images on our Vercel Blob store. */
function safePhoto(v: unknown, fallback: string): string {
  const s = str(v, 500);
  if (!s) return fallback;
  if (/^\/(images|api\/media)\/[a-zA-Z0-9._\-/]+$/.test(s) && !s.includes("..")) return s;
  try {
    const u = new URL(s);
    if (u.protocol === "https:" && u.hostname.endsWith(".public.blob.vercel-storage.com")) return s;
  } catch {
    /* not a URL */
  }
  return fallback;
}

function buildSpecialtyCreate(slug: string, d: Record<string, unknown>): SpecialtyCreate {
  return {
    slug,
    category: str(d.category, 120, "General Surgery") || "General Surgery",
    name: str(d.name, 160),
    tagline: str(d.tagline, 300),
    summary: str(d.summary, 1000),
    overview: str(d.overview, 5000),
    procedures: strArr(d.procedures, 100, 300).map(cleanProcedure).filter(Boolean),
    recovery: str(d.recovery, 5000),
    outcomes: str(d.outcomes, 2000),
    travelDays: "",
    photo: safePhoto(d.photo, "/images/orthopedics.webp"),
  };
}

function buildSpecialtyUpdate(d: Record<string, unknown>): SpecialtyUpdate {
  const out: SpecialtyUpdate = {};
  if ("category" in d) out.category = str(d.category, 120, "General Surgery") || "General Surgery";
  if ("name" in d) out.name = str(d.name, 160);
  if ("tagline" in d) out.tagline = str(d.tagline, 300);
  if ("summary" in d) out.summary = str(d.summary, 1000);
  if ("overview" in d) out.overview = str(d.overview, 5000);
  if ("procedures" in d) out.procedures = strArr(d.procedures, 100, 300).map(cleanProcedure).filter(Boolean);
  if ("recovery" in d) out.recovery = str(d.recovery, 5000);
  if ("outcomes" in d) out.outcomes = str(d.outcomes, 2000);
  if ("photo" in d) out.photo = safePhoto(d.photo, "/images/orthopedics.webp");
  return out;
}

function buildPackageCreate(slug: string, d: Record<string, unknown>): PackageCreate {
  return {
    slug,
    name: str(d.name, 160),
    country: "",
    city: "",
    price: str(d.price, 40),
    currency: str(d.currency, 8).toUpperCase(),
    days: 0,
    specialtyId: str(d.specialtyId, 64),
    summary: str(d.summary, 1000),
    includes: strArr(d.includes, 50, 300),
    notes: str(d.notes, 2000),
    photo: safePhoto(d.photo, "/images/orthopedics.webp"),
  };
}

function buildPackageUpdate(d: Record<string, unknown>): PackageUpdate {
  const out: PackageUpdate = {};
  if ("name" in d) out.name = str(d.name, 160);
  if ("price" in d) out.price = str(d.price, 40);
  if ("currency" in d) out.currency = str(d.currency, 8).toUpperCase();
  if ("specialtyId" in d) out.specialtyId = str(d.specialtyId, 64);
  if ("summary" in d) out.summary = str(d.summary, 1000);
  if ("includes" in d) out.includes = strArr(d.includes, 50, 300);
  if ("notes" in d) out.notes = str(d.notes, 2000);
  if ("photo" in d) out.photo = safePhoto(d.photo, "/images/orthopedics.webp");
  return out;
}

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

// ---------------------------------------------------------------------------
// Auth actions
// ---------------------------------------------------------------------------

export async function verifyAdminLoginAction(username: string, password: string) {
  return await login(username, password);
}

export async function logoutAdminAction() {
  await logout();
  return { ok: true };
}

/** Lightweight session check for the admin UI. Exposes no secrets. */
export async function getAdminSessionAction() {
  const s = await getSession();
  if (!s) return { authed: false as const };
  const dir = await readDirectory();
  const user = dir.users.find((u) => u.id === s.uid || u.username === s.sub);
  return {
    authed: true as const,
    username: s.sub,
    name: user?.name || "Administrator",
    role: s.role || user?.role || "Admin",
    permissions: permissionsForRole(dir.roles, s.role || user?.role || ""),
    mustChangePassword: s.v === "bootstrap" || Boolean(user?.mustChangePassword),
  };
}

export async function getAdminAccountInfoAction() {
  await requireAdmin({ allowBootstrap: true });
  return await getAccountInfo();
}

export async function changeAdminPasswordAction(data: {
  currentPassword: string;
  newPassword: string;
  newUsername?: string;
}) {
  try {
    const d = asObj(data);
    const res = await changePassword(
      str(d.currentPassword, 256),
      typeof d.newPassword === "string" ? d.newPassword : "",
      typeof d.newUsername === "string" ? d.newUsername : undefined,
    );
    if (res.success) revalidatePath("/admin");
    return res;
  } catch (err) {
    if (err instanceof Error && err.name === "UnauthorizedError") {
      return { success: false as const, error: "Your session has expired. Please sign in again." };
    }
    console.error("Error changing admin password:", err);
    return { success: false as const, error: "Failed to update password. Try again." };
  }
}

// ---------------------------------------------------------------------------
// Admin data actions (all require an authenticated admin)
// ---------------------------------------------------------------------------

export async function fetchAdminData(): Promise<{
  specialties: SpecialtyRow[];
  packages: PackageRow[];
  inquiries: InquiryRow[];
  subscribers: SubscriberRow[];
}> {
  await requireAdmin();
  try {
    const rawSpecialties = await db.orm.public.Specialty.all();
    const specialties: SpecialtyRow[] = rawSpecialties.map((s) => ({
      ...s,
      procedures: [...s.procedures],
    }));

    const rawPackages = await db.orm.public.Package.include("specialty").all();
    const packages: PackageRow[] = rawPackages.map((p) => {
      const { specialty: specRel, ...rest } = p;
      const specName =
        specRel && typeof specRel === "object" && "name" in specRel
          ? String((specRel as { name: string }).name)
          : "";
      return {
        ...rest,
        includes: [...rest.includes],
        specialty: specName,
      };
    });

    const rawInquiries = await db.orm.public.Inquiry.all();
    const inquiries: InquiryRow[] = rawInquiries
      .map((i) => ({ ...i, files: [...i.files] }))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const rawSubscribers = await db.orm.public.Subscriber.all();
    const subscribers = [...rawSubscribers].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    return { specialties, packages, inquiries, subscribers };
  } catch (err) {
    console.error("Error in fetchAdminData:", err);
    return { specialties: [], packages: [], inquiries: [], subscribers: [] };
  }
}

export async function createSpecialtyDb(data: {
  slug: string;
  category: string;
  name: string;
  tagline: string;
  summary: string;
  overview: string;
  procedures: string[];
  recovery: string;
  outcomes: string;
  photo?: string;
}) {
  await requireAdmin();
  const d = asObj(data);
  const slug = slugify(d.slug || d.name);
  if (!slug) throw new Error("A valid slug or name is required");
  const fields = buildSpecialtyCreate(slug, d);
  if (!fields.name) throw new Error("Name is required");

  const result = await db.orm.public.Specialty.create(fields);

  revalidatePath("/");
  revalidatePath("/specialties");
  revalidatePath("/faq");
  revalidatePath(`/specialties/${result.slug}`);
  return { ...result, procedures: [...result.procedures] };
}

export async function updateSpecialtyDb(slug: string, patch: Record<string, unknown>) {
  await requireAdmin();
  const s = slugify(slug);
  const fields = buildSpecialtyUpdate(asObj(patch));
  const result = await db.orm.public.Specialty.where({ slug: s }).update(fields);
  revalidatePath("/");
  revalidatePath("/specialties");
  revalidatePath("/faq");
  revalidatePath(`/specialties/${s}`);
  return result;
}

export async function deleteSpecialtyDb(slug: string) {
  await requireAdmin();
  const s = slugify(slug);
  const existing = await db.orm.public.Specialty.where({ slug: s }).first();
  if (existing) {
    await db.orm.public.Package.where({ specialtyId: existing.id }).deleteAll();
    await db.orm.public.Specialty.where({ slug: s }).delete();
  }
  revalidatePath("/");
  revalidatePath("/specialties");
  revalidatePath("/packages");
  revalidatePath("/faq");
  return { ok: true };
}

export async function createPackageDb(data: {
  slug: string;
  name: string;
  price?: string;
  currency?: string;
  specialtyId: string;
  summary: string;
  includes: string[];
  notes: string;
  photo?: string;
}) {
  await requireAdmin();
  const d = asObj(data);
  const slug = slugify(d.slug || d.name);
  if (!slug) throw new Error("A valid slug or name is required");
  const fields = buildPackageCreate(slug, d);
  if (!fields.name || !fields.specialtyId) throw new Error("Name and specialty are required");

  const result = await db.orm.public.Package.create(fields);

  revalidatePath("/");
  revalidatePath("/packages");
  revalidatePath(`/packages/${result.slug}`);
  return { ...result, includes: [...result.includes] };
}

export async function updatePackageDb(slug: string, patch: Record<string, unknown>) {
  await requireAdmin();
  const s = slugify(slug);
  const fields = buildPackageUpdate(asObj(patch));
  const result = await db.orm.public.Package.where({ slug: s }).update(fields);
  revalidatePath("/");
  revalidatePath("/packages");
  revalidatePath(`/packages/${s}`);
  return result;
}

export async function deletePackageDb(slug: string) {
  await requireAdmin();
  await db.orm.public.Package.where({ slug: slugify(slug) }).delete();
  revalidatePath("/");
  revalidatePath("/packages");
  return { ok: true };
}

export async function updateInquiryStatusDb(id: string, status: string) {
  await requireAdmin();
  const safeStatus = status === "read" ? "read" : "new";
  return await db.orm.public.Inquiry.where({ id: str(id, 64) }).update({ status: safeStatus });
}

export async function deleteSubscriberDb(email: string) {
  await requireAdmin();
  return await db.orm.public.Subscriber.where({ email: str(email, 254).toLowerCase() }).delete();
}

// ---------------------------------------------------------------------------
// Public actions (no auth, but validated + rate limited)
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

export async function createInquiryDb(data: unknown) {
  const ip = await clientIp();
  if (!rateLimit(`inquiry:${ip}`, 5, 60 * 60 * 1000)) {
    throw new Error("Too many inquiries from this network. Please try again later.");
  }
  const d = asObj(data);
  const email = str(d.email, 254).toLowerCase();
  const name = str(d.name, 120);
  const condition = str(d.condition, 300);
  if (!name || !condition || !EMAIL_RE.test(email)) {
    throw new Error("Please provide your name, a valid email and your condition.");
  }
  const timeline = ["urgent", "next-3-months", "flexible"].includes(str(d.timeline, 20))
    ? str(d.timeline, 20)
    : "flexible";

  // Only allow-listed fields — never trust client-supplied id/status/createdAt.
  await db.orm.public.Inquiry.create({
    condition,
    procedure: str(d.procedure, 200) || null,
    timeline,
    name,
    email,
    country: str(d.country, 80) || null,
    notes: str(d.notes, 4000) || null,
    files: strArr(d.files, 10, 200),
    status: "new",
  });
  return { ok: true };
}

export async function createSubscriberDb(email: string) {
  const ip = await clientIp();
  if (!rateLimit(`subscribe:${ip}`, 5, 60 * 60 * 1000)) return { ok: false };
  const e = str(email, 254).toLowerCase();
  if (!EMAIL_RE.test(e)) return { ok: false };
  try {
    await db.orm.public.Subscriber.create({ email: e });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

// ---------------------------------------------------------------------------
// Admin directory: users, roles, patient records (Bluemoon-style modules)
// ---------------------------------------------------------------------------

const EMAIL_OR_USER_RE = /^[a-zA-Z0-9._@+-]{3,254}$/;
const USERS_PERMISSION: Permission = "users:manage";
const ROLES_PERMISSION: Permission = "roles:manage";
const PATIENTS_PERMISSION: Permission = "patients:manage";

export type AdminDirectoryData = {
  roles: AdminRoleRecord[];
  users: ReturnType<typeof publicUser>[];
  customerRoles: CustomerRoleRecord[];
  patients: PatientRecord[];
  permissions: Permission[];
};

export async function fetchAdminDirectoryAction(): Promise<AdminDirectoryData> {
  const s = await requireAdmin();
  const dir = await readDirectory();
  return {
    roles: dir.roles,
    users: dir.users.map(publicUser),
    customerRoles: dir.customerRoles,
    patients: dir.patients,
    permissions: permissionsForRole(dir.roles, s.role || ""),
  };
}

// --- Admin roles & permissions ---

export async function createAdminRoleAction(data: {
  name: string;
  description: string;
  permissions: string[];
}) {
  await requirePermission(ROLES_PERMISSION);
  const d = asObj(data);
  const name = str(d.name, 80);
  if (!name) throw new Error("Role name is required.");
  const permissions = strArr(d.permissions, ALL_PERMISSIONS.length, 40).filter(
    (p): p is Permission => (ALL_PERMISSIONS as readonly string[]).includes(p),
  );
  const role: AdminRoleRecord = {
    id: newId("role"),
    name,
    description: str(d.description, 300),
    permissions,
    createdAt: new Date().toISOString(),
  };
  await mutateDirectory((dir: AdminDirectory) => {
    if (dir.roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
      throw new Error("A role with that name already exists.");
    }
    dir.roles.push(role);
  });
  return role;
}

export async function updateAdminRoleAction(data: {
  id: string;
  name: string;
  description: string;
  permissions: string[];
}) {
  await requirePermission(ROLES_PERMISSION);
  const d = asObj(data);
  const id = str(d.id, 64);
  const name = str(d.name, 80);
  if (!id || !name) throw new Error("Role ID and name are required.");
  const permissions = strArr(d.permissions, ALL_PERMISSIONS.length, 40).filter(
    (p): p is Permission => (ALL_PERMISSIONS as readonly string[]).includes(p),
  );
  await mutateDirectory((dir: AdminDirectory) => {
    const role = dir.roles.find((r) => r.id === id);
    if (!role) throw new Error("Role not found.");
    if (role.name === "Admin" && name !== "Admin") throw new Error("The Admin role cannot be renamed.");
    if (dir.roles.some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) {
      throw new Error("A role with that name already exists.");
    }
    role.name = name;
    role.description = str(d.description, 300);
    role.permissions = role.name === "Admin" ? [...ALL_PERMISSIONS] : permissions;
  });
  return { ok: true };
}

export async function deleteAdminRoleAction(id: string) {
  await requirePermission(ROLES_PERMISSION);
  const roleId = str(id, 64);
  await mutateDirectory((dir: AdminDirectory) => {
    const role = dir.roles.find((r) => r.id === roleId);
    if (!role) throw new Error("Role not found.");
    if (role.name === "Admin") throw new Error("The Admin role cannot be deleted.");
    if (dir.users.some((u) => u.role === role.name)) {
      throw new Error("Reassign users with this role before deleting it.");
    }
    dir.roles = dir.roles.filter((r) => r.id !== roleId);
  });
  return { ok: true };
}

// --- Admin users (real login accounts) ---

export async function createAdminUserAction(data: {
  name: string;
  username: string;
  email: string;
  role: string;
  password: string;
}) {
  await requirePermission(USERS_PERMISSION);
  const d = asObj(data);
  const name = str(d.name, 120);
  const username = str(d.username, 64).toLowerCase();
  const email = str(d.email, 254).toLowerCase();
  const role = str(d.role, 80) || "Staff";
  const password = typeof d.password === "string" ? d.password : "";
  if (!name || !username || !EMAIL_OR_USER_RE.test(username)) {
    throw new Error("Provide a name and a valid username (3+ letters/numbers).");
  }
  if (email && !EMAIL_RE.test(email)) throw new Error("Invalid email address.");
  const pwdError = validateNewPassword(password);
  if (pwdError) throw new Error(pwdError);

  const passwordHash = await hashPassword(password);
  const now = new Date().toISOString();
  const user: AdminUserRecord = {
    id: newId("user"),
    name,
    username,
    email,
    passwordHash,
    role,
    isActive: true,
    mustChangePassword: false,
    version: randomBytes(8).toString("hex"),
    createdAt: now,
    updatedAt: null,
  };
  await mutateDirectory((dir: AdminDirectory) => {
    if (!dir.roles.some((r) => r.name.toLowerCase() === role.toLowerCase())) {
      throw new Error("Select a valid role.");
    }
    if (
      dir.users.some(
        (u) => u.username.toLowerCase() === username || (email && u.email.toLowerCase() === email),
      )
    ) {
      throw new Error("A user with that username or email already exists.");
    }
    dir.users.push(user);
  });
  return publicUser(user);
}

export async function updateAdminUserAction(data: {
  id: string;
  name?: string;
  username?: string;
  email?: string;
  role?: string;
  isActive?: boolean;
}) {
  await requirePermission(USERS_PERMISSION);
  const d = asObj(data);
  const id = str(d.id, 64);
  if (!id) throw new Error("User ID is required.");
  let invalidateSessions = false;
  await mutateDirectory((dir: AdminDirectory) => {
    const user = dir.users.find((u) => u.id === id);
    if (!user) throw new Error("User not found.");
    if ("name" in d) user.name = str(d.name, 120) || user.name;
    if ("username" in d) {
      const username = str(d.username, 64).toLowerCase();
      if (!EMAIL_OR_USER_RE.test(username)) throw new Error("Invalid username.");
      if (dir.users.some((u) => u.id !== id && u.username.toLowerCase() === username)) {
        throw new Error("That username is already taken.");
      }
      user.username = username;
      invalidateSessions = true;
    }
    if ("email" in d) {
      const email = str(d.email, 254).toLowerCase();
      if (email && !EMAIL_RE.test(email)) throw new Error("Invalid email address.");
      if (email && dir.users.some((u) => u.id !== id && u.email.toLowerCase() === email)) {
        throw new Error("That email is already in use.");
      }
      user.email = email;
    }
    if ("role" in d) {
      const role = str(d.role, 80);
      if (!dir.roles.some((r) => r.name.toLowerCase() === role.toLowerCase())) {
        throw new Error("Select a valid role.");
      }
      const nextRole = dir.roles.find((r) => r.name.toLowerCase() === role.toLowerCase())!.name;
      if (nextRole !== user.role) invalidateSessions = true;
      user.role = nextRole;
    }
    if ("isActive" in d) {
      if (user.id === "user-root" && d.isActive === false) {
        throw new Error("The primary admin account cannot be deactivated.");
      }
      if (Boolean(d.isActive) !== user.isActive) invalidateSessions = true;
      user.isActive = Boolean(d.isActive);
    }
    if (invalidateSessions) user.version = randomBytes(8).toString("hex");
    user.updatedAt = new Date().toISOString();
  });
  return { ok: true };
}

export async function deleteAdminUserAction(id: string) {
  await requirePermission(USERS_PERMISSION);
  const userId = str(id, 64);
  await mutateDirectory((dir: AdminDirectory) => {
    const user = dir.users.find((u) => u.id === userId);
    if (!user) throw new Error("User not found.");
    if (user.id === "user-root") throw new Error("The primary admin account cannot be deleted.");
    dir.users = dir.users.filter((u) => u.id !== userId);
  });
  return { ok: true };
}

export async function adminResetUserPasswordAction(data: { id: string; newPassword: string }) {
  await requirePermission(USERS_PERMISSION);
  const d = asObj(data);
  const result = await setUserPassword(str(d.id, 64), typeof d.newPassword === "string" ? d.newPassword : "");
  if (!result.success) throw new Error(result.error);
  return { ok: true };
}

// --- Customer / patient roles & records ---

export async function createCustomerRoleAction(data: {
  name: string;
  description: string;
  permissions: string[];
}) {
  await requirePermission(PATIENTS_PERMISSION);
  const d = asObj(data);
  const name = str(d.name, 80);
  if (!name) throw new Error("Role name is required.");
  const role: CustomerRoleRecord = {
    id: newId("crole"),
    name,
    description: str(d.description, 300),
    permissions: strArr(d.permissions, 20, 60),
    createdAt: new Date().toISOString(),
  };
  await mutateDirectory((dir: AdminDirectory) => {
    if (dir.customerRoles.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
      throw new Error("A role with that name already exists.");
    }
    dir.customerRoles.push(role);
  });
  return role;
}

export async function updateCustomerRoleAction(data: {
  id: string;
  name: string;
  description: string;
  permissions: string[];
}) {
  await requirePermission(PATIENTS_PERMISSION);
  const d = asObj(data);
  const id = str(d.id, 64);
  const name = str(d.name, 80);
  if (!id || !name) throw new Error("Role ID and name are required.");
  await mutateDirectory((dir: AdminDirectory) => {
    const role = dir.customerRoles.find((r) => r.id === id);
    if (!role) throw new Error("Role not found.");
    if (dir.customerRoles.some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) {
      throw new Error("A role with that name already exists.");
    }
    role.name = name;
    role.description = str(d.description, 300);
    role.permissions = strArr(d.permissions, 20, 60);
  });
  return { ok: true };
}

export async function deleteCustomerRoleAction(id: string) {
  await requirePermission(PATIENTS_PERMISSION);
  const roleId = str(id, 64);
  await mutateDirectory((dir: AdminDirectory) => {
    dir.customerRoles = dir.customerRoles.filter((r) => r.id !== roleId);
  });
  return { ok: true };
}

export async function createPatientAction(data: {
  name: string;
  email: string;
  phone: string;
  role?: string;
}) {
  await requirePermission(PATIENTS_PERMISSION);
  const d = asObj(data);
  const name = str(d.name, 120);
  const email = str(d.email, 254).toLowerCase();
  if (!name || !EMAIL_RE.test(email)) throw new Error("Provide a name and a valid email.");
  const patient: PatientRecord = {
    id: newId("pat"),
    name,
    email,
    phone: str(d.phone, 40),
    role: str(d.role, 80),
    isActive: true,
    joinDate: new Date().toISOString(),
  };
  await mutateDirectory((dir: AdminDirectory) => {
    dir.patients.unshift(patient);
  });
  return patient;
}

export async function updatePatientAction(data: {
  id: string;
  name?: string;
  email?: string;
  phone?: string;
  role?: string;
  isActive?: boolean;
}) {
  await requirePermission(PATIENTS_PERMISSION);
  const d = asObj(data);
  const id = str(d.id, 64);
  await mutateDirectory((dir: AdminDirectory) => {
    const patient = dir.patients.find((p) => p.id === id);
    if (!patient) throw new Error("Patient record not found.");
    if ("name" in d) patient.name = str(d.name, 120) || patient.name;
    if ("email" in d) {
      const email = str(d.email, 254).toLowerCase();
      if (!EMAIL_RE.test(email)) throw new Error("Invalid email address.");
      patient.email = email;
    }
    if ("phone" in d) patient.phone = str(d.phone, 40);
    if ("role" in d) patient.role = str(d.role, 80);
    if ("isActive" in d) patient.isActive = Boolean(d.isActive);
  });
  return { ok: true };
}

export async function deletePatientAction(id: string) {
  await requirePermission(PATIENTS_PERMISSION);
  const patientId = str(id, 64);
  await mutateDirectory((dir: AdminDirectory) => {
    dir.patients = dir.patients.filter((p) => p.id !== patientId);
  });
  return { ok: true };
}
