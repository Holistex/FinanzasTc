"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { logoutAction } from "@/actions/auth.actions";

export function SupabaseAuthSessionGuard() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    let redirecting = false;

    const clearAndRedirectToLogin = async () => {
      if (!active || redirecting) return;
      redirecting = true;
      try {
        localStorage.removeItem("tensacon_user");
      } catch {
        // ignore
      }
      document.cookie = "tensacon_session=; path=/; max-age=0";
      try {
        await logoutAction();
      } catch {
        // ignore
      }
      router.replace("/login");
      router.refresh();
    };

    const verifySession = async () => {
      try {
        const {
          data: { session },
        } = await supabaseBrowser.auth.getSession();

        if (!active) return;

        if (!session || !session.access_token) {
          await clearAndRedirectToLogin();
        }
      } catch {
        await clearAndRedirectToLogin();
      }
    };

    verifySession();

    const {
      data: { subscription },
    } = supabaseBrowser.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      if (!nextSession || !nextSession.access_token) {
        void clearAndRedirectToLogin();
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [router]);

  return null;
}
