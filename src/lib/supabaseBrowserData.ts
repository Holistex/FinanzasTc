import {
  fetchAllAuthenticated,
  waitForAuthenticatedSession,
} from "@/lib/fetchAllAuthenticated";
import {
  buildFacturasVentasResponse,
  enrichFacturasVentasList,
} from "@/lib/data/facturas-ventas.shared";
import {
  buildCarteraCobranzaData,
  type CarteraCobranzaData,
} from "@/lib/data/gestion-cobranza.shared";
import {
  buildDeudaProveedoresResponse,
  type DeudaProveedoresResponse,
} from "@/lib/data/deuda-proveedores.shared";
import {
  calculateEstadoGarantia,
  computeGarantiasKpis,
} from "@/lib/garantias-utils";
import { esEmpresaRelacionada, normalizeRut } from "@/lib/utils";
import {
  buildNormalizedPermisosMatrix,
  type BoletaGarantia,
  type CartolaBancaria,
  type CartolaLinea,
  type ChequeCompra,
  type CondicionPago,
  type EmpresaConfirming,
  type EmpresaFactoringCliente,
  type EmpresaFactoringProveedor,
  type EstadoFacturaCompra,
  type FacturaCompra,
  type FacturaVenta,
  type GarantiaItemWithRelations,
  type GarantiasKpiSummary,
  type GestionCobranza,
  type GestionGarantia,
  type MantenedorBanco,
  type MantenedorColaborador,
  type MantenedorON,
  type MantenedorTipoPago,
  type NeteoCompra,
  type PagoFactura,
  type PaginatedFacturasResponse,
  type PerfilUsuario,
  type PolizaGarantia,
  type UsuarioSistema,
} from "@/types/database.types";
import type { CartolasTesoreriaResponse } from "@/actions/tesoreria.actions";
import type { ComprasKPIs } from "@/actions/facturas-compras.actions";

/**
 * Verifica si existe una sesión JWT activa en supabaseBrowser antes de consultar tablas protegidas.
 */
export async function hasBrowserAuthSession(): Promise<boolean> {
  const session = await waitForAuthenticatedSession();
  return Boolean(session?.access_token);
}

/**
 * Lectura paginada (>1.000 filas) delegada a fetchAllAuthenticated.
 */
export async function fetchAllBrowserRows<T>(
  tableName: string,
  selectColumns = "*",
  orders: Array<{ column: string; ascending?: boolean }> = []
): Promise<T[]> {
  const firstOrder = orders[0];
  return fetchAllAuthenticated<T>(tableName, {
    select: selectColumns,
    orderBy: firstOrder ? firstOrder.column : null,
    ascending: firstOrder?.ascending ?? true,
  });
}

/**
 * Carga completa (>1.000 filas) de Facturas de Ventas y Pagos desde supabaseBrowser (JWT authenticated).
 */
export async function fetchFacturasVentasBrowser(): Promise<{
  allFacturas: FacturaVenta[];
  paginated: PaginatedFacturasResponse;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [rawFacturasRaw, rawPagos, clientesFactoring] = await Promise.all([
    fetchAllAuthenticated<FacturaVenta>("facturas_ventas", {
      select: "*, empresa_factoring_cliente(*)",
      filters: (q) => q.neq("tipo_doc", 46),
    }),
    fetchAllAuthenticated<Record<string, unknown>>("pagos_facturas", {
      select: "*",
    }),
    fetchAllAuthenticated<EmpresaFactoringCliente>("empresa_factoring_cliente", {
      select: "*",
    }),
  ]);

  if (rawFacturasRaw.length === 0) return null;

  const factoringClientesMap = new Map(
    clientesFactoring.map((c) => [String(c.id), c])
  );

  const rawFacturas = rawFacturasRaw
    .map((f) => ({
      ...f,
      empresa_factoring_cliente:
        f.empresa_factoring_cliente ||
        (f.factoring_cliente_id
          ? factoringClientesMap.get(String(f.factoring_cliente_id)) || null
          : null),
    }))
    .sort((a, b) => {
      const dateCmp = String(b.fecha_docto || "").localeCompare(
        String(a.fecha_docto || "")
      );
      if (dateCmp !== 0) return dateCmp;
      return Number(b.folio || 0) - Number(a.folio || 0);
    });

  const pagosMap = new Map<string, PagoFactura[]>();
  for (const rawPago of rawPagos) {
    const facturaId = String(rawPago.factura_id || "");
    const montoPago = Number(rawPago.monto_pagado ?? rawPago.monto_pago ?? 0);
    if (!facturaId || montoPago <= 0) continue;
    const list = pagosMap.get(facturaId) || [];
    list.push({
      id: String(rawPago.id || ""),
      factura_id: facturaId,
      monto_pago: montoPago,
      fecha_pago: String(rawPago.fecha_pago || ""),
      observacion: (rawPago.observacion as string | null) ?? null,
      created_at: String(rawPago.created_at || new Date().toISOString()),
    });
    pagosMap.set(facturaId, list);
  }

  const allFacturas = enrichFacturasVentasList(rawFacturas, pagosMap);
  const paginated = buildFacturasVentasResponse(rawFacturas, pagosMap, {
    page: 1,
    pageSize: 30,
  });

  return { allFacturas, paginated };
}

/**
 * Carga completa (>1.000 filas) de Cartera de Cobranza desde supabaseBrowser (JWT authenticated).
 */
export async function fetchCarteraCobranzaBrowser(): Promise<CarteraCobranzaData | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [facturasRes, pagosRes, gestionesRes] = await Promise.all([
    fetchAllAuthenticated<FacturaVenta>("facturas_ventas", {
      select: "*, empresa_factoring_cliente(*)",
      filters: (q) => q.neq("tipo_doc", 46),
    }),
    fetchAllAuthenticated<Record<string, unknown>>("pagos_facturas", {
      select: "*",
    }),
    fetchAllAuthenticated<GestionCobranza>("gestiones_cobranza", {
      select: "*",
    }),
  ]);

  const allFacturas = facturasRes
    .filter((f) => Number(f.tipo_doc) !== 46)
    .sort((a, b) => {
      const dateCmp = String(b.fecha_docto || "").localeCompare(
        String(a.fecha_docto || "")
      );
      if (dateCmp !== 0) return dateCmp;
      return Number(b.folio || 0) - Number(a.folio || 0);
    });
  if (allFacturas.length === 0 && gestionesRes.length === 0) return null;

  const pagosMap = new Map<string, PagoFactura[]>();
  for (const rawPago of pagosRes) {
    const facturaId = String(rawPago.factura_id || "");
    const montoPago = Number(rawPago.monto_pagado ?? rawPago.monto_pago ?? 0);
    if (!facturaId || montoPago <= 0) continue;
    const list = pagosMap.get(facturaId) || [];
    list.push({
      id: String(rawPago.id || ""),
      factura_id: facturaId,
      monto_pago: montoPago,
      fecha_pago: String(rawPago.fecha_pago || ""),
      observacion: (rawPago.observacion as string | null) ?? null,
      created_at: String(rawPago.created_at || new Date().toISOString()),
    });
    pagosMap.set(facturaId, list);
  }

  const gestionesMap = new Map<string, GestionCobranza[]>();
  const gestionesSorted = [...gestionesRes].sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || ""))
  );
  for (const g of gestionesSorted) {
    const fid = String(g.factura_id);
    const list = gestionesMap.get(fid) || [];
    list.push(g);
    gestionesMap.set(fid, list);
  }

  return buildCarteraCobranzaData(
    allFacturas,
    pagosMap,
    gestionesMap,
    gestionesSorted
  );
}

/**
 * Carga completa (>1.000 filas) de Cartolas y Líneas de Tesorería desde supabaseBrowser (JWT authenticated).
 */
export async function fetchCartolasTesoreriaBrowser(): Promise<CartolasTesoreriaResponse | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [lineasRaw, cartolasRaw, tiposPagoRaw] = await Promise.all([
    fetchAllAuthenticated<CartolaLinea>("cartolas_lineas", {
      select: "*",
    }),
    fetchAllAuthenticated<CartolaBancaria>("cartolas_bancarias", {
      select: "*",
    }),
    fetchAllAuthenticated<MantenedorTipoPago>("mantenedor_tipos_pago", {
      select: "*",
    }),
  ]);

  if (lineasRaw.length === 0 && cartolasRaw.length === 0) return null;

  const lineas = [...lineasRaw].sort((a, b) => {
    const dateCmp = String(b.fecha || "").localeCompare(String(a.fecha || ""));
    if (dateCmp !== 0) return dateCmp;
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
  const cartolas = [...cartolasRaw].sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || ""))
  );
  const tiposPago = [...tiposPagoRaw].sort((a, b) =>
    String(a.nombre || "").localeCompare(String(b.nombre || ""), "es")
  );

  let totalGiros = 0;
  let totalAbonos = 0;
  let movimientosSinClasificar = 0;
  for (const l of lineas) {
    totalGiros += Number(l.giro) || 0;
    totalAbonos += Number(l.abono) || 0;
    if (!l.tipo_pago_id) movimientosSinClasificar += 1;
  }

  return {
    lineas,
    cartolas,
    tiposPago,
    kpis: {
      totalCartolas: cartolas.length,
      totalMovimientos: lineas.length,
      totalGiros,
      totalAbonos,
      movimientosSinClasificar,
    },
  };
}

/**
 * Carga completa (>1.000 filas) de Facturas de Compras desde supabaseBrowser (JWT authenticated)
 * replicando el cálculo exacto de KPIs, neteos, cheques, pagos y pestañas.
 */
export async function fetchFacturasComprasBrowser(): Promise<{
  data: FacturaCompra[];
  kpis: ComprasKPIs;
  neteos: NeteoCompra[];
  facNcCount: number;
  factoringProveedores: EmpresaFactoringProveedor[];
  empresasConfirming: EmpresaConfirming[];
  colaboradores: MantenedorColaborador[];
  catalogoOn: MantenedorON[];
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [
    rawRowsRaw,
    rawNeteos,
    rawCheques,
    rawPagosCompras,
    factoringProveedoresRaw,
    empresasConfirmingRaw,
    colaboradoresRaw,
    catalogoOnRaw,
  ] = await Promise.all([
    fetchAllAuthenticated<Record<string, unknown>>("facturas_compras", {
      select: "*",
    }),
    fetchAllAuthenticated<NeteoCompra>("neteos_compras", {
      select: "*",
    }),
    fetchAllAuthenticated<ChequeCompra>("cheques_compras", {
      select: "*",
    }),
    fetchAllAuthenticated<Record<string, unknown>>("pagos_facturas_compras", {
      select: "*",
    }),
    fetchAllAuthenticated<EmpresaFactoringProveedor>(
      "empresa_factoring_proveedores",
      { select: "*" }
    ),
    fetchAllAuthenticated<EmpresaConfirming>("empresa_confirming", {
      select: "*",
    }),
    fetchAllAuthenticated<MantenedorColaborador>("mantenedor_colaboradores", {
      select: "*",
    }),
    fetchAllAuthenticated<MantenedorON>("mantenedor_on", {
      select: "*",
    }),
  ]);

  if (rawRowsRaw.length === 0) return null;

  const rawRows = [...rawRowsRaw].sort((a, b) => {
    const dateCmp = String(b.fecha_docto || "").localeCompare(
      String(a.fecha_docto || "")
    );
    if (dateCmp !== 0) return dateCmp;
    return Number(b.folio || 0) - Number(a.folio || 0);
  });

  const factoringProveedores = [...factoringProveedoresRaw].sort((a, b) =>
    String(a.razon_social || "").localeCompare(String(b.razon_social || ""), "es")
  );
  const empresasConfirming = [...empresasConfirmingRaw].sort((a, b) =>
    String(a.razon_social || "").localeCompare(String(b.razon_social || ""), "es")
  );
  const colaboradores = [...colaboradoresRaw].sort((a, b) =>
    String(a.nombre || "").localeCompare(String(b.nombre || ""), "es")
  );
  const catalogoOn = [...catalogoOnRaw].sort((a, b) =>
    String(a.codigo_on || "").localeCompare(String(b.codigo_on || ""), "es", {
      numeric: true,
    })
  );

  const factoringMap = new Map(
    factoringProveedores.map((p) => [String(p.id), p])
  );
  const confirmingMap = new Map(
    empresasConfirming.map((c) => [String(c.id), c])
  );
  const colabMap = new Map(colaboradores.map((c) => [String(c.id), c]));

  const pagosPorFacturaId = new Map<string, number>();
  const pagosTcPorFacturaId = new Set<string>();
  const pagosTcPorKey = new Set<string>();

  for (const p of rawPagosCompras) {
    const montoPago = Number(p.monto_pago ?? p.monto_pagado ?? 0);
    const mod = String(p.modalidad_pago || p.modalidad || "").toUpperCase();
    const fid = p.factura_id ? String(p.factura_id) : "";
    const rutNorm = p.rut_proveedor ? normalizeRut(String(p.rut_proveedor)) : "";
    const folio = Number(p.folio || 0);
    if (fid && montoPago > 0) {
      pagosPorFacturaId.set(fid, (pagosPorFacturaId.get(fid) || 0) + montoPago);
    }
    if (mod === "COMPRA_TC") {
      if (fid) pagosTcPorFacturaId.add(fid);
      if (rutNorm && folio > 0) pagosTcPorKey.add(`${rutNorm}_${folio}`);
    }
  }

  const data: FacturaCompra[] = rawRows.map((r) => {
    const rawEstado = String(r.estado || "").toUpperCase();
    const rawModPago = String(r.modalidad_pago || "").toUpperCase();
    const rawMod = String(r.modalidad || "").toUpperCase();

    const idStr = String(r.id);
    const rutProv = String(r.rut_proveedor || "");
    const folioNum = Number(r.folio || 0);
    const compositeKey = `${normalizeRut(rutProv)}_${folioNum}`;

    let estadoFinal: EstadoFacturaCompra =
      (r.estado as EstadoFacturaCompra) || "DEUDA_PROVEEDOR";
    if (
      rawEstado === "COMPRA_TC" ||
      rawModPago === "COMPRA_TC" ||
      rawMod === "COMPRA_TC" ||
      pagosTcPorFacturaId.has(idStr) ||
      pagosTcPorKey.has(compositeKey)
    ) {
      estadoFinal = "COMPRA_TC";
    } else if (
      rawEstado === "FACTORING" ||
      rawModPago === "FACTORING" ||
      rawMod === "FACTORING"
    ) {
      estadoFinal = "FACTORING";
    } else if (
      rawEstado === "CONFIRMING" ||
      rawModPago === "CONFIRMING" ||
      rawMod === "CONFIRMING"
    ) {
      estadoFinal = "CONFIRMING";
    } else if (
      rawEstado === "CHEQUE" ||
      rawModPago === "CHEQUE" ||
      rawMod === "CHEQUE"
    ) {
      estadoFinal = "CHEQUE";
    } else if (
      rawEstado === "NETEO_NC" ||
      rawModPago === "NETEO_NC" ||
      rawMod === "NETEO_NC"
    ) {
      estadoFinal = "NETEO_NC";
    } else if (
      rawEstado === "PAGADA" ||
      rawModPago === "PAGADA" ||
      rawMod === "PAGADA"
    ) {
      estadoFinal = "PAGADA";
    }

    const factId = r.factoring_id
      ? String(r.factoring_id)
      : r.factoring_proveedor_id
      ? String(r.factoring_proveedor_id)
      : null;
    const confId = r.confirming_id ? String(r.confirming_id) : null;
    const colabId = r.colaborador_id ? String(r.colaborador_id) : null;
    const montoTotal = Number(r.monto_total || 0);
    const condPago =
      (r.condicion_pago as CondicionPago) ||
      (r.deuda_proveedor === 0 ? "CONTADO" : "CREDITO");
    const sp = r.saldo_pendiente;
    const ms = r.monto_saldo;
    const saldoCalculadoBase =
      condPago === "CONTADO" ||
      estadoFinal === "COMPRA_TC" ||
      estadoFinal === "PAGADA"
        ? 0
        : Number(
            sp !== null &&
              sp !== undefined &&
              !(Number(sp) === 0 && Number(ms ?? montoTotal) > 0)
              ? sp
              : ms ?? montoTotal
          );

    return {
      id: idStr,
      nro: Number(r.nro || 0),
      tipo_doc: Number(r.tipo_doc || 33),
      tipo_compra: r.tipo_compra ? String(r.tipo_compra) : null,
      rut_proveedor: rutProv,
      razon_social: String(r.razon_social || ""),
      folio: folioNum,
      fecha_docto: String(r.fecha_docto || ""),
      fecha_vencimiento: String(r.fecha_vencimiento || ""),
      fecha_recepcion: r.fecha_recepcion ? String(r.fecha_recepcion) : null,
      fecha_acuse_recibo: r.fecha_acuse_recibo
        ? String(r.fecha_acuse_recibo)
        : null,
      condicion_pago: condPago,
      monto_total: montoTotal,
      saldo_pendiente: saldoCalculadoBase,
      monto_saldo: saldoCalculadoBase,
      deuda_proveedor:
        condPago === "CONTADO" || estadoFinal === "COMPRA_TC"
          ? 0
          : Number(r.deuda_proveedor ?? saldoCalculadoBase),
      estado: estadoFinal,
      modalidad_pago:
        estadoFinal === "COMPRA_TC"
          ? "COMPRA_TC"
          : (r.modalidad_pago as string) || (r.modalidad as string) || estadoFinal,
      modalidad:
        estadoFinal === "COMPRA_TC"
          ? "COMPRA_TC"
          : (r.modalidad as string) || (r.modalidad_pago as string) || estadoFinal,
      factoring_id: factId,
      factoring_proveedor_id: factId,
      factoring_nombre: r.factoring_nombre
        ? String(r.factoring_nombre)
        : factId
        ? factoringMap.get(factId)?.razon_social || null
        : null,
      fecha_vencimiento_factoring: r.fecha_vencimiento_factoring
        ? String(r.fecha_vencimiento_factoring)
        : null,
      empresa_factoring_proveedor: factId
        ? factoringMap.get(factId) || null
        : null,
      origen_previo: r.origen_previo ? String(r.origen_previo) : null,
      canje_lote_id: r.canje_lote_id ? String(r.canje_lote_id) : null,
      confirming_id: confId,
      empresa_confirming: confId ? confirmingMap.get(confId) || null : null,
      numero_cheque: r.numero_cheque ? String(r.numero_cheque) : null,
      fecha_vencimiento_cheque: r.fecha_vencimiento_cheque
        ? String(r.fecha_vencimiento_cheque)
        : null,
      banco_emisor: r.banco_emisor ? String(r.banco_emisor) : null,
      colaborador_id: colabId,
      colaborador: colabId ? colabMap.get(colabId) || null : null,
      on_proyecto: r.on_proyecto ? String(r.on_proyecto) : null,
      observacion_tc: r.observacion_tc ? String(r.observacion_tc) : null,
      periodo_libro: r.periodo_libro ? String(r.periodo_libro) : null,
      created_at: String(r.created_at || ""),
      updated_at: r.updated_at ? String(r.updated_at) : undefined,
    };
  });

  const compraMap = new Map(data.map((f) => [f.id, f]));
  const enrichedNeteos: NeteoCompra[] = rawNeteos.map((n) => {
    const f = compraMap.get(n.factura_id);
    const nc = compraMap.get(n.nota_credito_id);
    return {
      ...n,
      factura_folio: f?.folio ?? n.factura_folio,
      nota_credito_folio: nc?.folio ?? n.nota_credito_folio,
      razon_social: f?.razon_social || nc?.razon_social || n.razon_social,
      rut_proveedor: f?.rut_proveedor || nc?.rut_proveedor || n.rut_proveedor,
    };
  });

  for (const fc of data) {
    if (fc.tipo_doc === 61) {
      const totalUsado = rawNeteos
        .filter((n) => n.nota_credito_id === fc.id)
        .reduce((sum, n) => sum + Number(n.monto_neteado || 0), 0);
      fc.saldo_restante_nc = Math.max(0, Math.abs(fc.monto_total) - totalUsado);
    } else {
      const neteosDeEstaFactura = enrichedNeteos.filter(
        (n) => n.factura_id === fc.id
      );
      fc.neteos = neteosDeEstaFactura;
      const totalNeteado = neteosDeEstaFactura.reduce(
        (sum, n) => sum + Number(n.monto_neteado || 0),
        0
      );

      const chequesDeEstaFactura = rawCheques.filter(
        (c) => c.factura_id === fc.id
      );
      fc.cheques = chequesDeEstaFactura;
      const totalCheques = chequesDeEstaFactura.reduce(
        (sum, c) => sum + Number(c.monto_cheque || 0),
        0
      );
      fc.total_cheques_emitidos = totalCheques;

      const chequeActivo =
        chequesDeEstaFactura.find(
          (c) => c.estado !== "COBRADO" && c.estado !== "ANULADO"
        ) || chequesDeEstaFactura[0];
      const fechaChequeOficial =
        chequeActivo?.fecha_vencimiento || fc.fecha_vencimiento_cheque || null;
      if (
        (fc.estado === "CHEQUE" || fc.modalidad_pago === "CHEQUE") &&
        fechaChequeOficial
      ) {
        fc.fecha_vencimiento_cheque = fechaChequeOficial;
        fc.fecha_vencimiento = fechaChequeOficial;
      }

      const chequesCobrados = chequesDeEstaFactura.filter(
        (c) => c.estado === "COBRADO"
      );
      const totalChequesCobrados = chequesCobrados.reduce(
        (sum, c) => sum + Number(c.monto_cheque || 0),
        0
      );
      const totalPagadoReal = pagosPorFacturaId.get(fc.id) || 0;

      if (
        fc.estado === "COMPRA_TC" ||
        fc.condicion_pago === "CONTADO" ||
        fc.estado === "PAGADA"
      ) {
        fc.monto_saldo = 0;
        (fc as unknown as Record<string, unknown>).saldo_pendiente = 0;
        fc.deuda_proveedor = 0;
        if (totalNeteado > 0 && fc.estado !== "COMPRA_TC") {
          fc.estado = "NETEO_NC";
        }
      } else if (fc.estado === "CHEQUE" || totalCheques > 0) {
        const saldoCheque = Math.max(
          0,
          fc.monto_total - totalNeteado - totalChequesCobrados - totalPagadoReal
        );
        fc.monto_saldo = saldoCheque;
        (fc as unknown as Record<string, unknown>).saldo_pendiente = saldoCheque;
        fc.deuda_proveedor = saldoCheque;
        if (saldoCheque === 0) {
          fc.estado = "PAGADA";
        }
      } else {
        const rawSaldoDb = fc.monto_saldo ?? fc.monto_total;
        const saldoDeudorReal = Math.max(
          0,
          Number(fc.monto_total || 0) - totalNeteado - totalPagadoReal
        );
        const saldoCalculado =
          totalNeteado > 0
            ? saldoDeudorReal
            : Math.max(0, Math.min(rawSaldoDb, saldoDeudorReal));
        fc.monto_saldo = saldoCalculado;
        (fc as unknown as Record<string, unknown>).saldo_pendiente = saldoCalculado;
        fc.deuda_proveedor = saldoCalculado;
        if (saldoCalculado === 0 && totalNeteado > 0) {
          fc.estado = "NETEO_NC";
        } else if (saldoCalculado === 0 && totalPagadoReal > 0) {
          fc.estado = "PAGADA";
        }
      }
    }
  }

  let totalCompras = 0;
  let totalDeudaProveedor = 0;
  let totalFactoring = 0;
  let totalConfirming = 0;
  let totalCheque = 0;
  let totalNeteoNC = 0;
  let cantidadDeudaProveedor = 0;
  let cantidadFactoring = 0;
  let cantidadConfirming = 0;
  let cantidadCheque = 0;
  let facNcCount = 0;

  const chequesActivosConsolidados = new Map<string, number>();

  for (const item of data) {
    const monto = Number(item.monto_total || 0);
    const saldo = Number(
      item.monto_saldo !== undefined ? item.monto_saldo : monto
    );

    if (item.tipo_doc === 61) {
      facNcCount += 1;
      continue;
    }

    totalCompras += monto;

    const mods = [item.estado, item.modalidad_pago, item.modalidad].map((v) =>
      v ? String(v).toUpperCase() : ""
    );

    const activeCheques = (item.cheques || []).filter(
      (c) => c.estado === "EMITIDO" || (c.estado as string) === "PENDIENTE"
    );

    if (mods.includes("NETEO_NC")) {
      facNcCount += 1;
      totalNeteoNC += monto;
    } else if (mods.includes("PAGADA") || mods.includes("COMPRA_TC")) {
      // Ya saldada
    } else if (
      mods.includes("CHEQUE") ||
      activeCheques.length > 0
    ) {
      if (activeCheques.length > 0) {
        for (const ch of activeCheques) {
          const holder = String(
            ch.factoring_nombre || item.factoring_nombre || item.rut_proveedor || ""
          )
            .replace(/\./g, "")
            .trim()
            .toUpperCase();
          const key = `${String(ch.numero_cheque || "").trim().toUpperCase()}__${holder}`;
          chequesActivosConsolidados.set(
            key,
            (chequesActivosConsolidados.get(key) || 0) + Number(ch.monto_cheque || 0)
          );
        }
      } else {
        const key = `LEGACY-${item.id}`;
        chequesActivosConsolidados.set(key, saldo > 0 ? saldo : monto);
      }
    } else if (mods.includes("FACTORING")) {
      totalFactoring += saldo > 0 ? saldo : monto;
      cantidadFactoring += 1;
    } else if (mods.includes("CONFIRMING")) {
      totalConfirming += saldo > 0 ? saldo : monto;
      cantidadConfirming += 1;
    } else if (
      !esEmpresaRelacionada(item.rut_proveedor) &&
      item.condicion_pago !== "CONTADO" &&
      saldo > 0
    ) {
      totalDeudaProveedor += saldo;
      cantidadDeudaProveedor += 1;
    }
  }

  cantidadCheque = chequesActivosConsolidados.size;
  for (const m of chequesActivosConsolidados.values()) {
    totalCheque += m;
  }

  return {
    data,
    kpis: {
      totalCompras,
      totalDeudaProveedor,
      totalFactoring,
      totalConfirming,
      totalCheque,
      totalNeteoNC,
      cantidadTotal: data.filter((f) => f.tipo_doc !== 61).length,
      cantidadDeudaProveedor,
      cantidadFactoring,
      cantidadConfirming,
      cantidadCheque,
    },
    neteos: enrichedNeteos,
    facNcCount,
    factoringProveedores,
    empresasConfirming,
    colaboradores,
    catalogoOn,
  };
}

/**
 * Carga completa (>1.000 filas) de Deuda Proveedores desde supabaseBrowser (JWT authenticated).
 */
export async function fetchDeudaProveedoresBrowser(): Promise<DeudaProveedoresResponse | null> {
  const compras = await fetchFacturasComprasBrowser();
  if (!compras) return null;
  return buildDeudaProveedoresResponse(compras.data);
}

/**
 * Carga completa (>1.000 filas) de Boletas o Pólizas de Garantía desde supabaseBrowser (JWT authenticated).
 */
export async function fetchGarantiasBrowser(
  tipo: "BOLETA" | "POLIZA"
): Promise<{
  items: GarantiaItemWithRelations[];
  kpis: GarantiasKpiSummary;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const table = tipo === "BOLETA" ? "boletas_garantias" : "polizas_garantias";
  const [rawItems, mandantes, companias, bancos, rawHistorial] =
    await Promise.all([
      fetchAllAuthenticated<BoletaGarantia | PolizaGarantia>(table, {
        select: "*",
      }),
      fetchAllAuthenticated<{
        id: string;
        razon_social: string;
        rut_mandante?: string;
        rut?: string;
      }>("mantenedor_mandantes", { select: "*" }),
      fetchAllAuthenticated<{
        id: string;
        razon_social: string;
        rut_compania?: string;
        rut?: string;
      }>("mantenedor_companias", { select: "*" }),
      fetchAllAuthenticated<MantenedorBanco>("mantenedor_bancos", {
        select: "*",
      }),
      fetchAllAuthenticated<Record<string, unknown>>(
        "historial_renovaciones_garantias",
        { select: "*" }
      ),
    ]);

  if (rawItems.length === 0) return null;

  const mandantesMap = new Map(
    mandantes.map((m) => [
      String(m.id),
      { razon_social: m.razon_social, rut: m.rut_mandante || m.rut || "" },
    ])
  );
  const companiasMap = new Map(
    companias.map((c) => [
      String(c.id),
      { razon_social: c.razon_social, rut: c.rut_compania || c.rut || "" },
    ])
  );
  const bancosMap = new Map(
    bancos.map((b) => [
      String(b.id),
      { razon_social: b.nombre, rut: b.rut || "" },
    ])
  );

  const rawGestiones: GestionGarantia[] = rawHistorial
    .filter((r) => {
      const t = String(r.tipo_documento || r.tipo_garantia || "").toUpperCase();
      return t === tipo && Boolean(r.estado_gestion);
    })
    .sort((a, b) =>
      String(b.created_at || "").localeCompare(String(a.created_at || ""))
    )
    .map((r) => ({
      id: String(r.id),
      tipo_documento: tipo,
      documento_id: String(r.documento_id || r.garantia_id || ""),
      estado_gestion: String(r.estado_gestion || ""),
      observacion: String(r.observacion || r.descripcion || ""),
      fecha_proximo_seguimiento: r.proximo_seguimiento
        ? String(r.proximo_seguimiento)
        : r.fecha_proximo_seguimiento
        ? String(r.fecha_proximo_seguimiento)
        : null,
      usuario_nombre: r.usuario_nombre ? String(r.usuario_nombre) : null,
      created_at: String(r.created_at || new Date().toISOString()),
    }));

  const gestionesPorDocMap = new Map<string, GestionGarantia[]>();
  for (const g of rawGestiones) {
    if (!g.documento_id) continue;
    const list = gestionesPorDocMap.get(g.documento_id) || [];
    list.push(g);
    gestionesPorDocMap.set(g.documento_id, list);
  }

  const items: GarantiaItemWithRelations[] = rawItems.map((b) => {
    const mandanteInfo = mandantesMap.get(String(b.mandante_id));
    const companiaInfo = companiasMap.get(String(b.compania_id));
    const bancoInfo = bancosMap.get(String(b.compania_id));
    const { estado, diasRestantes } = calculateEstadoGarantia(
      b.fecha_vencimiento,
      30
    );
    const docGestiones = gestionesPorDocMap.get(String(b.id)) || [];
    const ultimaGestion = docGestiones[0] || null;
    const bancoEmisor = (b as unknown as Record<string, unknown>).banco_emisor;

    const entidadNombre =
      tipo === "BOLETA"
        ? bancoEmisor
          ? String(bancoEmisor)
          : bancoInfo?.razon_social ||
            companiaInfo?.razon_social ||
            "No asignada"
        : bancoEmisor
        ? String(bancoEmisor)
        : companiaInfo?.razon_social || "No asignada";

    return {
      ...b,
      on_proyecto: b.on_proyecto || null,
      mandante_razon_social: mandanteInfo?.razon_social || "No asignado",
      mandante_rut: mandanteInfo?.rut || "",
      compania_razon_social: entidadNombre,
      compania_rut:
        (tipo === "BOLETA" ? bancoInfo?.rut : undefined) ||
        companiaInfo?.rut ||
        "",
      monto_uf:
        b.moneda === "CLP"
          ? 0
          : b.monto_uf !== undefined && b.monto_uf !== null
          ? b.monto_uf
          : b.monto,
      contrafianza: b.contrafianza || null,
      contrafianza_compania: b.contrafianza_compania || null,
      contador_renovaciones: b.contador_renovaciones ?? 0,
      estado,
      dias_restantes: diasRestantes,
      gestiones_count: docGestiones.length,
      ultima_gestion_estado: ultimaGestion?.estado_gestion || null,
      ultima_gestion_fecha: ultimaGestion?.created_at || null,
      ultima_gestion_seguimiento:
        ultimaGestion?.fecha_proximo_seguimiento ||
        docGestiones.find((g) => Boolean(g.fecha_proximo_seguimiento))
          ?.fecha_proximo_seguimiento ||
        null,
      gestiones: docGestiones,
    };
  });

  items.sort((a, b) =>
    String(a.fecha_vencimiento || "").localeCompare(
      String(b.fecha_vencimiento || "")
    )
  );

  return { items, kpis: computeGarantiasKpis(items) };
}

/**
 * Carga de Usuarios del Sistema y Perfiles desde supabaseBrowser (JWT authenticated).
 */
export async function fetchUsuariosSistemaBrowser(): Promise<{
  usuarios: UsuarioSistema[];
  perfiles: PerfilUsuario[];
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [usuariosRows, perfilesRows] = await Promise.all([
    fetchAllAuthenticated<Record<string, unknown>>("usuarios_sistema", {
      select: "*, perfiles_acceso(*)",
    }),
    fetchAllAuthenticated<Record<string, unknown>>("perfiles_acceso", {
      select: "*",
    }),
  ]);

  if (usuariosRows.length === 0 && perfilesRows.length === 0) return null;

  const perfiles: PerfilUsuario[] = perfilesRows
    .map((p) => ({
      id: String(p.id),
      nombre_perfil: String(
        p.nombre_perfil || p.tipo_perfil || p.nombre || ""
      ),
      descripcion:
        p.descripcion !== null && p.descripcion !== undefined
          ? String(p.descripcion)
          : null,
      permisos: buildNormalizedPermisosMatrix(
        (p.permisos as Record<string, string>) || {}
      ),
      created_at: String(p.created_at || new Date().toISOString()),
      updated_at: p.updated_at ? String(p.updated_at) : undefined,
    }))
    .sort((a, b) =>
      String(a.created_at || "").localeCompare(String(b.created_at || ""))
    );
  const perfilMap = new Map(perfiles.map((p) => [p.id, p.nombre_perfil]));

  const usuarios: UsuarioSistema[] = usuariosRows
    .map((u) => {
      const perfilId = String(u.perfil_id || u.perfil || "");
      const rel = u.perfiles_acceso as
        | Record<string, unknown>
        | null
        | undefined;
      const relName = rel
        ? String(rel.nombre_perfil || rel.tipo_perfil || rel.nombre || "")
        : "";
      return {
        id: String(u.id),
        nombre: String(u.nombre || ""),
        usuario: String(u.usuario || ""),
        contrasena: String(u.password_text || u.contrasena || ""),
        correo: String(u.correo || u.email || ""),
        perfil_id: perfilId,
        perfil_nombre:
          relName ||
          perfilMap.get(perfilId) ||
          String(u.perfil || "Sin Perfil"),
        estado: (u.estado as "Activo" | "Inactivo") || "Activo",
        ultima_conexion: u.ultima_conexion ? String(u.ultima_conexion) : null,
        ultimo_pulso: u.ultimo_pulso ? String(u.ultimo_pulso) : null,
        sesion_activa:
          typeof u.sesion_activa === "boolean"
            ? u.sesion_activa
            : Boolean(u.sesion_activa),
        created_at: String(u.created_at || new Date().toISOString()),
        updated_at: u.updated_at ? String(u.updated_at) : undefined,
      };
    })
    .sort((a, b) =>
      String(b.created_at || "").localeCompare(String(a.created_at || ""))
    );

  return { usuarios, perfiles };
}
