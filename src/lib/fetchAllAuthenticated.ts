import { supabaseBrowser } from "./supabaseBrowser";

export async function fetchAllAuthenticated<T = unknown>(
  table: string,
  options?: {
    select?: string;
    orderBy?: string | null;
    ascending?: boolean;
    filters?: (query: any) => any;
  }
): Promise<T[]> {
  const {
    data: { session },
  } = await supabaseBrowser.auth.getSession();
  if (!session || !session.access_token) return [];

  const selectCols = options?.select || "*";
  const orderCol = options?.orderBy === undefined ? "created_at" : options.orderBy;
  const asc = options?.ascending ?? false;

  let allRows: T[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    let query = supabaseBrowser
      .from(table)
      .select(selectCols)
      .range(from, from + step - 1);

    if (options?.filters) {
      query = options.filters(query);
    }

    if (orderCol) {
      query = query.order(orderCol, { ascending: asc });
    }

    const { data, error } = await query;
    if (error) {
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
