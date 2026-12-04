"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { logoutAction } from "@/actions/auth.actions";

export function SupabaseAuthSessionGuard() {
  const router = useRouter();

  useEffect(() => {
    let active = true;

    const verifySession = async () => {
      try {
        const {
          data: { session },
        } = await supabaseBrowser.auth.getSession();

        if (!active) return;

        if (!session) {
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
        }
      } catch {
        // ignore transient errors
      }
    };

    verifySession();

    return () => {
      active = false;
    };
  }, [router]);

  return null;
}
