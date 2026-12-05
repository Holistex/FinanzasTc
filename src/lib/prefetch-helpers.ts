import { QueryClient } from "@tanstack/react-query";

/**
 * Mapeo de query keys unificados para toda la aplicación.
 */
export const QUERY_KEYS = {
  litigiosJuicios: ["litigios-juicios"] as const,
  litigiosMultas: ["litigios-multas"] as const,
  litigiosComparendos: ["litigios-comparendos"] as const,
  litigiosCalendario: ["litigios-calendario"] as const,
  garantiasBoletas: ["garantias", "BOLETA"] as const,
  garantiasPolizas: ["garantias", "POLIZA"] as const,
  facturasVentas: (page: number = 1, pageSize: number = 15) =>
    ["facturas-ventas", { page, pageSize }] as const,
  factoringClientes: ["factoring-clientes"] as const,
  gestionCobranza: ["gestion-cobranza"] as const,
  facturasCompras: (tab: string = "CARTERA", page: number = 1) =>
    ["facturas-compras", { tab, page }] as const,
  historicoPagos: ["historico-pagos"] as const,
  compromisosCompras: ["compromisos-compras"] as const,
  deudaProveedores: ["deuda-proveedores"] as const,
  mantenedores: ["mantenedores-factoring"] as const,
  mandantesCompanias: ["mandantes-companias"] as const,
  usuarios: ["maestro-usuarios"] as const,
  perfiles: ["adm-perfiles"] as const,
};

const STALE_TIME = 5 * 60 * 1000; // 5 minutos

async function prefetchOrSkip<T>(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  loader: () => Promise<T | null>
) {
  if (queryClient.getQueryData(queryKey)) return;
  await queryClient.prefetchQuery({
    queryKey,
    queryFn: async () => {
      const res = await loader();
      if (!res) {
        throw new Error("Sin datos autenticados en navegador para precarga");
      }
      return res;
    },
    staleTime: STALE_TIME,
  });
}

/**
 * Precarga silenciosa en segundo plano (prefetch) usando loaders JWT autenticados
 * para no sobrescribir nunca la caché con arreglos vacíos cuando el SSR no tiene SERVICE_ROLE_KEY.
 */
export async function prefetchRouteData(
  queryClient: QueryClient,
  href: string
): Promise<void> {
  try {
    if (href.startsWith("/reg-litigios/juicios")) {
      const { fetchLitigiosJuiciosBrowser } = await import(
        "@/lib/supabaseBrowserModules"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.litigiosJuicios,
        fetchLitigiosJuiciosBrowser
      );
      return;
    }

    if (href.startsWith("/reg-litigios/multas")) {
      const { fetchLitigiosMultasBrowser } = await import(
        "@/lib/supabaseBrowserModules"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.litigiosMultas,
        fetchLitigiosMultasBrowser
      );
      return;
    }

    if (href.startsWith("/reg-litigios/comparendos")) {
      const { fetchLitigiosComparendosBrowser } = await import(
        "@/lib/supabaseBrowserModules"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.litigiosComparendos,
        fetchLitigiosComparendosBrowser
      );
      return;
    }

    if (href.startsWith("/reg-litigios/calendario")) {
      const { fetchCalendarioLitigiosBrowser } = await import(
        "@/lib/supabaseBrowserModules"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.litigiosCalendario,
        fetchCalendarioLitigiosBrowser
      );
      return;
    }

    if (href.startsWith("/gestion-garantias/boletas-garantias")) {
      const { fetchGarantiasBrowser } = await import("@/lib/supabaseBrowserData");
      await prefetchOrSkip(queryClient, QUERY_KEYS.garantiasBoletas, () =>
        fetchGarantiasBrowser("BOLETA")
      );
      return;
    }

    if (href.startsWith("/gestion-garantias/polizas-garantias")) {
      const { fetchGarantiasBrowser } = await import("@/lib/supabaseBrowserData");
      await prefetchOrSkip(queryClient, QUERY_KEYS.garantiasPolizas, () =>
        fetchGarantiasBrowser("POLIZA")
      );
      return;
    }

    if (href.startsWith("/compras-tensacon/compromisos")) {
      const { fetchCompromisosComprasBrowser } = await import(
        "@/lib/supabaseBrowserModules"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.compromisosCompras,
        fetchCompromisosComprasBrowser
      );
      return;
    }

    if (href.startsWith("/compras-tensacon/historico-pagos")) {
      const { fetchHistoricoPagosComprasBrowser } = await import(
        "@/lib/supabaseBrowserModules"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.historicoPagos,
        fetchHistoricoPagosComprasBrowser
      );
      return;
    }

    if (href.startsWith("/compras-tensacon/deuda-proveedores")) {
      const { fetchDeudaProveedoresBrowser } = await import(
        "@/lib/supabaseBrowserData"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.deudaProveedores,
        fetchDeudaProveedoresBrowser
      );
      return;
    }

    if (href.startsWith("/ventas-tensacon/gestion-cobranza")) {
      const { fetchCarteraCobranzaBrowser } = await import(
        "@/lib/supabaseBrowserData"
      );
      await prefetchOrSkip(
        queryClient,
        QUERY_KEYS.gestionCobranza,
        fetchCarteraCobranzaBrowser
      );
      return;
    }
  } catch {
    // Fails silently if offline or on network jitter
  }
}
