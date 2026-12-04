import {
  createServerSupabaseClient,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import { readLocalDb } from "@/lib/supabase/local-fallback-db";
import {
  FacturasVentasFilterParams,
  FacturaVenta,
  PagoFactura,
  PaginatedFacturasResponse,
} from "@/types/database.types";
import { EXCLUDED_DTE_TYPES } from "@/services/sii-csv-parser";
import { normalizeRut } from "@/lib/utils";
import {
  resolveDeudaCliente,
  classifyDocumentoTab,
  calculateFacturasVentasKpis,
  enrichFacturasVentasList,
  buildFacturasVentasResponse,
} from "@/lib/data/facturas-ventas.shared";

export {
  resolveDeudaCliente,
  classifyDocumentoTab,
  calculateFacturasVentasKpis,
  enrichFacturasVentasList,
  buildFacturasVentasResponse,
};

/**
 * Construye el mapa de pagos por factura y enriquece las facturas crudas con respaldo local.
 */
export function mergeFacturasVentasWithLocalFallback(
  supaFacturas: FacturaVenta[],
  supaPagos: Array<Record<string, unknown>> | null
): { rawFacturas: FacturaVenta[]; pagosMap: Map<string, PagoFactura[]> } {
  const pagosMap = new Map<string, PagoFactura[]>();
  const seenPagoIds = new Set<string>();

  if (supaPagos) {
    for (const rawPago of supaPagos) {
      const pagoId = String(rawPago.id || "");
      if (pagoId) seenPagoIds.add(pagoId);
      const normalizedPago: PagoFactura = {
        id: pagoId,
        factura_id: String(rawPago.factura_id || ""),
        monto_pago: Number(rawPago.monto_pagado ?? rawPago.monto_pago ?? 0),
        fecha_pago: String(rawPago.fecha_pago || ""),
        observacion:
          rawPago.comentario !== undefined && rawPago.comentario !== null
            ? String(rawPago.comentario)
            : rawPago.observacion !== undefined && rawPago.observacion !== null
            ? String(rawPago.observacion)
            : null,
        created_at: String(rawPago.created_at || ""),
      };
      if (normalizedPago.factura_id && normalizedPago.monto_pago > 0) {
        const list = pagosMap.get(normalizedPago.factura_id) || [];
        list.push(normalizedPago);
        pagosMap.set(normalizedPago.factura_id, list);
      }
    }
  }

  const localDb = readLocalDb();
  for (const p of localDb.pagos_facturas) {
    if (p.id && seenPagoIds.has(p.id)) continue;
    if (p.factura_id && Number(p.monto_pago) > 0) {
      const list = pagosMap.get(p.factura_id) || [];
      list.push(p);
      pagosMap.set(p.factura_id, list);
    }
  }

  const localOnMap = new Map<string, string>();
  const localOnByFolioMap = new Map<string, string>();
  const localVencMap = new Map<string, string>();
  const localVencByFolioMap = new Map<string, string>();
  const localPdfMap = new Map<string, string>();
  const localPdfByFolioMap = new Map<string, string>();

  for (const lf of localDb.facturas_ventas || []) {
    const key = `${normalizeRut(lf.rut_cliente)}__${Number(lf.folio)}`;
    if (lf.on_proyecto) {
      localOnMap.set(lf.id, lf.on_proyecto);
      localOnByFolioMap.set(key, lf.on_proyecto);
    }
    if (lf.fecha_vencimiento) {
      localVencMap.set(lf.id, lf.fecha_vencimiento);
      localVencByFolioMap.set(key, lf.fecha_vencimiento);
    }
    if (lf.url_pdf) {
      localPdfMap.set(lf.id, lf.url_pdf);
      localPdfByFolioMap.set(key, lf.url_pdf);
    }
  }

  const rawFacturas = supaFacturas.map((f) => {
    const key = `${normalizeRut(f.rut_cliente)}__${Number(f.folio)}`;
    const localOn = localOnMap.get(f.id) || localOnByFolioMap.get(key);
    const localVenc = localVencMap.get(f.id) || localVencByFolioMap.get(key);
    const localPdf = localPdfMap.get(f.id) || localPdfByFolioMap.get(key);
    return {
      ...f,
      on_proyecto: f.on_proyecto ?? localOn ?? null,
      fecha_vencimiento: f.fecha_vencimiento ?? localVenc ?? null,
      url_pdf: f.url_pdf ?? localPdf ?? null,
    };
  });

  return { rawFacturas, pagosMap };
}

export async function fetchAllFacturasVentasAndPagosServer(supabase: any): Promise<{
  facturasData: FacturaVenta[];
  pagosData: Array<Record<string, unknown>> | null;
}> {
  const PAGE_SIZE = 1000;

  const fetchAllFacturas = async (): Promise<FacturaVenta[]> => {
    const all: FacturaVenta[] = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from("facturas_ventas")
        .select("*, empresa_factoring_cliente(*)")
        .neq("tipo_doc", 46)
        .order("fecha_docto", { ascending: false })
        .order("folio", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        console.warn("[facturas-ventas.server] Error consultando facturas_ventas:", error.message);
        return all;
      }
      if (!data || data.length === 0) break;
      all.push(...(data as FacturaVenta[]));
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return all;
  };

  const fetchAllPagos = async (): Promise<Array<Record<string, unknown>> | null> => {
    const all: Array<Record<string, unknown>> = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from("pagos_facturas")
        .select("*")
        .order("fecha_pago", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        return null;
      }
      if (!data || data.length === 0) break;
      all.push(...(data as Array<Record<string, unknown>>));
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return all;
  };

  const [facturasData, pagosData] = await Promise.all([
    fetchAllFacturas(),
    fetchAllPagos(),
  ]);

  return { facturasData, pagosData };
}

/**
 * Carga paginada de Facturas de Ventas ejecutando las consultas a Supabase en paralelo.
 */
export async function queryFacturasVentasServer(
  params: FacturasVentasFilterParams = {}
): Promise<PaginatedFacturasResponse> {
  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    const { facturasData, pagosData } =
      await fetchAllFacturasVentasAndPagosServer(supabase);

    const { rawFacturas, pagosMap } = mergeFacturasVentasWithLocalFallback(
      facturasData,
      pagosData
    );

    return buildFacturasVentasResponse(rawFacturas, pagosMap, params);
  }

  const db = readLocalDb();
  const clientesMap = new Map(
    db.empresa_factoring_cliente.map((c) => [c.id, c])
  );
  const pagosMap = new Map<string, PagoFactura[]>();
  for (const p of db.pagos_facturas) {
    if (p.factura_id && Number(p.monto_pago) > 0) {
      const list = pagosMap.get(p.factura_id) || [];
      list.push(p);
      pagosMap.set(p.factura_id, list);
    }
  }

  const rawFacturas = db.facturas_ventas
    .filter((f) => !EXCLUDED_DTE_TYPES.has(Number(f.tipo_doc)))
    .map((f) => ({
      ...f,
      empresa_factoring_cliente: f.factoring_cliente_id
        ? clientesMap.get(f.factoring_cliente_id) || null
        : null,
    }));

  return buildFacturasVentasResponse(rawFacturas, pagosMap, params);
}

/**
 * Retorna todas las facturas de ventas enriquecidas (sin paginar) para la pestaña Resumen.
 */
export async function queryAllFacturasVentasResumenServer(): Promise<FacturaVenta[]> {
  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    const { facturasData, pagosData } =
      await fetchAllFacturasVentasAndPagosServer(supabase);

    const { rawFacturas, pagosMap } = mergeFacturasVentasWithLocalFallback(
      facturasData,
      pagosData
    );

    return enrichFacturasVentasList(rawFacturas, pagosMap);
  }

  const db = readLocalDb();
  const clientesMap = new Map(
    db.empresa_factoring_cliente.map((c) => [c.id, c])
  );
  const pagosMap = new Map<string, PagoFactura[]>();
  for (const p of db.pagos_facturas) {
    if (p.factura_id && Number(p.monto_pago) > 0) {
      const list = pagosMap.get(p.factura_id) || [];
      list.push(p);
      pagosMap.set(p.factura_id, list);
    }
  }

  const rawFacturas = db.facturas_ventas
    .filter((f) => !EXCLUDED_DTE_TYPES.has(Number(f.tipo_doc)))
    .map((f) => ({
      ...f,
      empresa_factoring_cliente: f.factoring_cliente_id
        ? clientesMap.get(f.factoring_cliente_id) || null
        : null,
    }));

  return enrichFacturasVentasList(rawFacturas, pagosMap);
}
