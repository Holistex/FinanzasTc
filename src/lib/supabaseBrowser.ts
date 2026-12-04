import { createClient } from "@supabase/supabase-js";
import {
  getSanitizedBrowserSupabaseUrl,
  getSanitizedBrowserSupabaseAnonKey,
} from "@/lib/supabase/client";

const supabaseUrl = getSanitizedBrowserSupabaseUrl();
const supabaseAnonKey =
  getSanitizedBrowserSupabaseAnonKey() || "placeholder-key";

export const supabaseBrowser = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
  global: {
    fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
  },
});
