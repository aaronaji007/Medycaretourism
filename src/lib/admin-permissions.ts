export const ALL_PERMISSIONS = [
  "content:manage",
  "users:manage",
  "roles:manage",
  "reports:view",
  "patients:manage",
  "settings:manage",
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  "content:manage": "Manage site content",
  "users:manage": "Create / edit admin users",
  "roles:manage": "Manage roles & permissions",
  "reports:view": "View & export reports",
  "patients:manage": "Manage patient records",
  "settings:manage": "Security & settings",
};

export interface AdminRoleRecord {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  createdAt: string;
}

export interface AdminUserRecord {
  id: string;
  name: string;
  username: string;
  email: string;
  passwordHash: string; // "scrypt$<salt>$<hash>" or "" for bootstrap account
  role: string;
  isActive: boolean;
  mustChangePassword: boolean;
  version: string;
  createdAt: string;
  updatedAt: string | null;
}

export interface CustomerRoleRecord {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  createdAt: string;
}

export interface PatientRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  isActive: boolean;
  joinDate: string;
}

export interface AdminDirectory {
  roles: AdminRoleRecord[];
  users: AdminUserRecord[];
  customerRoles: CustomerRoleRecord[];
  patients: PatientRecord[];
}

export function defaultRoles(): AdminRoleRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: "role-admin",
      name: "Admin",
      description: "Full access to every module and setting.",
      permissions: [...ALL_PERMISSIONS],
      createdAt: now,
    },
    {
      id: "role-manager",
      name: "Manager",
      description: "Manage site content, patient records and reports.",
      permissions: ["content:manage", "patients:manage", "reports:view"],
      createdAt: now,
    },
    {
      id: "role-staff",
      name: "Staff",
      description: "View reports and manage patient records.",
      permissions: ["patients:manage", "reports:view"],
      createdAt: now,
    },
  ];
}

export function defaultCustomerRoles(): CustomerRoleRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: "crole-patient",
      name: "Patient",
      description: "Standard patient contact.",
      permissions: ["Inquiries", "Care packages"],
      createdAt: now,
    },
    {
      id: "crole-coordinator",
      name: "Care Coordinator",
      description: "Coordinates cases on behalf of patients.",
      permissions: ["Inquiries", "Care packages", "Case updates"],
      createdAt: now,
    },
  ];
}

export function permissionsForRole(roles: AdminRoleRecord[], roleName: string): Permission[] {
  const role = roles.find((r) => r.name.toLowerCase() === roleName.trim().toLowerCase());
  return role ? [...role.permissions] : [];
}
