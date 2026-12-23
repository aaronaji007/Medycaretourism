"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  verifyAdminLoginAction,
  logoutAdminAction,
  getAdminSessionAction,
} from "@/app/admin/actions";
import type { Permission } from "./admin-permissions";

/**
 * Client-side view of the admin session.
 *
 * The real session lives in an httpOnly cookie that only the server can read
 * or write; this hook just asks the server whether it is valid. Nothing stored
 * in the browser can grant admin access.
 */
export function useAdminAuth() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [name, setName] = useState("Administrator");
  const [role, setRole] = useState("Admin");
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const applySession = useCallback((s: Awaited<ReturnType<typeof getAdminSessionAction>>) => {
    setAuthed(s.authed);
    if (s.authed) {
      setMustChangePassword(s.mustChangePassword);
      setName(s.name);
      setRole(s.role);
      setPermissions(s.permissions);
    } else {
      setMustChangePassword(false);
      setPermissions([]);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      applySession(await getAdminSessionAction());
    } catch {
      setAuthed(false);
    }
  }, [applySession]);

  useEffect(() => {
    let active = true;
    try {
      sessionStorage.removeItem("carte-clinique-admin");
    } catch {
      /* ignore */
    }
    getAdminSessionAction()
      .then((s) => {
        if (active) applySession(s);
      })
      .catch(() => {
        if (active) setAuthed(false);
      });
    return () => {
      active = false;
    };
  }, [applySession]);

  useEffect(() => {
    if (authed === false && window.location.pathname !== "/admin/login") {
      router.replace("/admin/login");
    }
  }, [authed, router]);

  const login = useCallback(
    async (username: string, password: string) => {
      setError(null);
      setLoading(true);
      try {
        const res = await verifyAdminLoginAction(username, password);
        if (res.success) {
          await refresh();
          router.replace("/admin");
          return true;
        }
        setError(res.error);
        return false;
      } catch {
        setError("Login failed. Please try again.");
        return false;
      } finally {
        setLoading(false);
      }
    },
    [router, refresh],
  );

  const logout = useCallback(async () => {
    try {
      await logoutAdminAction();
    } finally {
      setAuthed(false);
      router.replace("/admin/login");
    }
  }, [router]);

  return { authed, mustChangePassword, name, role, permissions, refresh, login, logout, loading, error };
}
