import type { Session } from "@supabase/supabase-js";
import { supabaseBrowser } from "./supabaseBrowser";

/**
 * Espera brevemente a que la sesión JWT de supabaseBrowser termine de hidratarse
 * si acaba de montar la página; retorna de inmediato si ya está disponible.
 */
export async function waitForAuthenticatedSession(): Promise<Session | null> {
  try {
    const {
      data: { session },
    } = await supabaseBrowser.auth.getSession();
    if (session?.access_token) {
      return session;
    }
  } catch {
    return null;
  }

  return new Promise<Session | null>((resolve) => {
    let settled = false;
    let subscription: { unsubscribe: () => void } | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: Session | null) => {
      if (settled) return;
      settled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (maxTimer) clearTimeout(maxTimer);
      try {
        subscription?.unsubscribe();
      } catch {
        // ignore
      }
      resolve(result);
    };

    try {
      const { data } = supabaseBrowser.auth.onAuthStateChange(
        (_event, nextSession) => {
          if (nextSession?.access_token) {
            finish(nextSession);
          }
        }
      );
      subscription = data.subscription;
    } catch {
      // ignore subscription error
    }

    retryTimer = setTimeout(async () => {
      try {
        const {
          data: { session: retrySession },
        } = await supabaseBrowser.auth.getSession();
        if (retrySession?.access_token) {
          finish(retrySession);
        }
      } catch {
        // ignore
      }
    }, 150);

    maxTimer = setTimeout(() => {
      finish(null);
    }, 500);
  });
}

export async function fetchAllAuthenticated<T = unknown>(
  table: string,
  options?: {
    select?: string;
    orderBy?: string | null;
    ascending?: boolean;
    filters?: (query: any) => any;
  }
): Promise<T[]> {
  const session = await waitForAuthenticatedSession();
  if (!session || !session.access_token) return [];

  const selectCols = options?.select || "*";
  let activeOrderCol = options?.orderBy ?? null;
  const asc = options?.ascending ?? false;

  let allRows: T[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    let query = supabaseBrowser.from(table).select(selectCols);

    if (options?.filters) {
      query = options.filters(query);
    }

    if (activeOrderCol) {
      query = query.order(activeOrderCol, { ascending: asc });
    }

    query = query.range(from, from + step - 1);

    const { data, error } = await query;
    if (error) {
      if (from === 0 && activeOrderCol) {
        activeOrderCol = null;
        continue;
      }
      console.error(`[fetchAllAuthenticated] Error en ${table}:`, error.message);
      break;
    }

    if (!data || data.length === 0) break;
    allRows = allRows.concat(data as T[]);
    if (data.length < step) break;
    from += step;
  }

  return allRows;
}
