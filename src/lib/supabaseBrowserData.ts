import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { fetchAllAuthenticated } from "@/lib/fetchAllAuthenticated";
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
import { esEmpresaRelacionada } from "@/lib/utils";
import type {
  BoletaGarantia,
  CartolaBancaria,
  CartolaLinea,
  ChequeCompra,
  CondicionPago,
  EmpresaConfirming,
  EmpresaFactoringProveedor,
  EstadoFacturaCompra,
  FacturaCompra,
  FacturaVenta,
  GarantiaItemWithRelations,
  GarantiasKpiSummary,
  GestionCobranza,
  GestionGarantia,
  MantenedorColaborador,
  MantenedorON,
  MantenedorTipoPago,
  ModalidadPermiso,
  NeteoCompra,
  PagoFactura,
  PaginatedFacturasResponse,
  PerfilUsuario,
  PolizaGarantia,
  UsuarioSistema,
} from "@/types/database.types";
import type { CartolasTesoreriaResponse } from "@/actions/tesoreria.actions";
import type { ComprasKPIs } from "@/actions/facturas-compras.actions";

/**
 * Verifica si existe una sesión JWT activa en supabaseBrowser antes de consultar tablas protegidas.
 */
export async function hasBrowserAuthSession(): Promise<boolean> {
  try {
    const { data } = await supabaseBrowser.auth.getSession();
    return Boolean(data?.session?.access_token);
  } catch {
    return false;
  }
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

  const [rawFacturas, rawPagos] = await Promise.all([
    fetchAllAuthenticated<FacturaVenta>("facturas_ventas", {
      select: "*, empresa_factoring_cliente(*)",
      orderBy: "fecha_docto",
      ascending: false,
      filters: (q) => q.neq("tipo_doc", 46).order("folio", { ascending: false }).order("id", { ascending: true }),
    }),
    fetchAllAuthenticated<Record<string, unknown>>("pagos_facturas", {
      select: "*",
      orderBy: "id",
      ascending: true,
    }),
  ]);

  if (rawFacturas.length === 0) return null;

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
      orderBy: "fecha_docto",
      ascending: false,
      filters: (q) => q.neq("tipo_doc", 46).order("folio", { ascending: false }),
    }),
    fetchAllAuthenticated<Record<string, unknown>>("pagos_facturas", {
      select: "*",
      orderBy: "id",
      ascending: true,
    }),
    fetchAllAuthenticated<GestionCobranza>("gestiones_cobranza", {
      select: "*",
      orderBy: "created_at",
      ascending: false,
    }),
  ]);

  const allFacturas = facturasRes.filter((f) => Number(f.tipo_doc) !== 46);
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
  for (const g of gestionesRes) {
    const fid = String(g.factura_id);
    const list = gestionesMap.get(fid) || [];
    list.push(g);
    gestionesMap.set(fid, list);
  }

  return buildCarteraCobranzaData(allFacturas, pagosMap, gestionesMap, gestionesRes);
}

/**
 * Carga completa (>1.000 filas) de Cartolas y Líneas de Tesorería desde supabaseBrowser (JWT authenticated).
 */
export async function fetchCartolasTesoreriaBrowser(): Promise<CartolasTesoreriaResponse | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [lineas, cartolas, tiposPago] = await Promise.all([
    fetchAllAuthenticated<CartolaLinea>("cartolas_lineas", {
      select: "*",
      orderBy: "fecha",
      ascending: false,
      filters: (q) => q.order("created_at", { ascending: false }),
    }),
    fetchAllAuthenticated<CartolaBancaria>("cartolas_bancarias", {
      select: "*",
      orderBy: "created_at",
      ascending: false,
    }),
    fetchAllAuthenticated<MantenedorTipoPago>("mantenedor_tipos_pago", {
      select: "*",
      orderBy: "nombre",
      ascending: true,
    }),
  ]);

  if (lineas.length === 0 && cartolas.length === 0) return null;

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
 * replicando el cálculo exacto de KPIs, neteos, cheques y pestañas.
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
    rawRows,
    rawNeteos,
    rawCheques,
    factoringProveedores,
    empresasConfirming,
    colaboradores,
    catalogoOn,
  ] = await Promise.all([
    fetchAllAuthenticated<Record<string, unknown>>("facturas_compras", {
      select: "*",
      orderBy: "fecha_docto",
      ascending: false,
      filters: (q) => q.order("id", { ascending: true }),
    }),
    fetchAllAuthenticated<NeteoCompra>("neteos_compras", {
      select: "*",
      orderBy: "id",
      ascending: true,
    }),
    fetchAllAuthenticated<ChequeCompra>("cheques_compras", {
      select: "*",
      orderBy: "id",
      ascending: true,
    }),
    fetchAllAuthenticated<EmpresaFactoringProveedor>("empresa_factoring_proveedores", {
      select: "*",
      orderBy: "razon_social",
      ascending: true,
    }),
    fetchAllAuthenticated<EmpresaConfirming>("empresa_confirming", {
      select: "*",
      orderBy: "razon_social",
      ascending: true,
    }),
    fetchAllAuthenticated<MantenedorColaborador>("mantenedor_colaboradores", {
      select: "*",
      orderBy: "nombre",
      ascending: true,
    }),
    fetchAllAuthenticated<MantenedorON>("mantenedor_on", {
      select: "*",
      orderBy: "codigo_on",
      ascending: true,
    }),
  ]);

  if (rawRows.length === 0) return null;

  const factoringMap = new Map(factoringProveedores.map((p) => [String(p.id), p]));
  const confirmingMap = new Map(empresasConfirming.map((c) => [String(c.id), c]));
  const colabMap = new Map(colaboradores.map((c) => [String(c.id), c]));

  const data: FacturaCompra[] = rawRows.map((r) => {
    const rawEstado = String(r.estado || "").toUpperCase();
    const rawModPago = String(r.modalidad_pago || "").toUpperCase();
    const rawMod = String(r.modalidad || "").toUpperCase();

    let estadoFinal: EstadoFacturaCompra = (r.estado as EstadoFacturaCompra) || "DEUDA_PROVEEDOR";
    if (rawEstado === "FACTORING" || rawModPago === "FACTORING" || rawMod === "FACTORING") {
      estadoFinal = "FACTORING";
    } else if (rawEstado === "CONFIRMING" || rawModPago === "CONFIRMING" || rawMod === "CONFIRMING") {
      estadoFinal = "CONFIRMING";
    } else if (rawEstado === "CHEQUE" || rawModPago === "CHEQUE" || rawMod === "CHEQUE") {
      estadoFinal = "CHEQUE";
    } else if (rawEstado === "COMPRA_TC" || rawModPago === "COMPRA_TC" || rawMod === "COMPRA_TC") {
      estadoFinal = "COMPRA_TC";
    } else if (rawEstado === "NETEO_NC" || rawModPago === "NETEO_NC" || rawMod === "NETEO_NC") {
      estadoFinal = "NETEO_NC";
    } else if (rawEstado === "PAGADA" || rawModPago === "PAGADA" || rawMod === "PAGADA") {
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
      (r.condicion_pago as CondicionPago) || (r.deuda_proveedor === 0 ? "CONTADO" : "CREDITO");
    const sp = r.saldo_pendiente;
    const ms = r.monto_saldo;
    const saldoCalculadoBase =
      condPago === "CONTADO" || estadoFinal === "COMPRA_TC" || estadoFinal === "PAGADA"
        ? 0
        : Number(
            sp !== null &&
              sp !== undefined &&
              !(Number(sp) === 0 && Number(ms ?? montoTotal) > 0)
              ? sp
              : (ms ?? montoTotal)
          );

    return {
      id: String(r.id),
      nro: Number(r.nro || 0),
      tipo_doc: Number(r.tipo_doc || 33),
      tipo_compra: r.tipo_compra ? String(r.tipo_compra) : null,
      rut_proveedor: String(r.rut_proveedor || ""),
      razon_social: String(r.razon_social || ""),
      folio: Number(r.folio || 0),
      fecha_docto: String(r.fecha_docto || ""),
      fecha_vencimiento: String(r.fecha_vencimiento || ""),
      fecha_recepcion: r.fecha_recepcion ? String(r.fecha_recepcion) : null,
      fecha_acuse_recibo: r.fecha_acuse_recibo ? String(r.fecha_acuse_recibo) : null,
      condicion_pago: condPago,
      monto_total: montoTotal,
      saldo_pendiente: saldoCalculadoBase,
      monto_saldo: saldoCalculadoBase,
      deuda_proveedor:
        condPago === "CONTADO" || estadoFinal === "COMPRA_TC"
          ? 0
          : Number(r.deuda_proveedor ?? saldoCalculadoBase),
      estado: estadoFinal,
      modalidad_pago: (r.modalidad_pago as string) || (r.modalidad as string) || estadoFinal,
      modalidad: (r.modalidad as string) || (r.modalidad_pago as string) || estadoFinal,
      factoring_id: factId,
      factoring_proveedor_id: factId,
      empresa_factoring_proveedor: factId ? factoringMap.get(factId) || null : null,
      confirming_id: confId,
      empresa_confirming: confId ? confirmingMap.get(confId) || null : null,
      numero_cheque: r.numero_cheque ? String(r.numero_cheque) : null,
      fecha_vencimiento_cheque: r.fecha_vencimiento_cheque ? String(r.fecha_vencimiento_cheque) : null,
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
      fc.saldo_restante_nc = Math.max(0, fc.monto_total - totalUsado);
    } else {
      const neteosDeEstaFactura = enrichedNeteos.filter((n) => n.factura_id === fc.id);
      fc.neteos = neteosDeEstaFactura;
      const totalNeteado = neteosDeEstaFactura.reduce(
        (sum, n) => sum + Number(n.monto_neteado || 0),
        0
      );

      const chequesDeEstaFactura = rawCheques.filter((c) => c.factura_id === fc.id);
      fc.cheques = chequesDeEstaFactura;
      const totalCheques = chequesDeEstaFactura.reduce(
        (sum, c) => sum + Number(c.monto_cheque || 0),
        0
      );
      fc.total_cheques_emitidos = totalCheques;

      const chequeActivo =
        chequesDeEstaFactura.find((c) => c.estado !== "COBRADO" && c.estado !== "ANULADO") ||
        chequesDeEstaFactura[0];
      const fechaChequeOficial =
        chequeActivo?.fecha_vencimiento || fc.fecha_vencimiento_cheque || null;
      if ((fc.estado === "CHEQUE" || fc.modalidad_pago === "CHEQUE") && fechaChequeOficial) {
        fc.fecha_vencimiento_cheque = fechaChequeOficial;
        fc.fecha_vencimiento = fechaChequeOficial;
      }

      const chequesCobrados = chequesDeEstaFactura.filter((c) => c.estado === "COBRADO");
      const totalChequesCobrados = chequesCobrados.reduce(
        (sum, c) => sum + Number(c.monto_cheque || 0),
        0
      );

      if (
        fc.estado === "COMPRA_TC" ||
        fc.condicion_pago === "CONTADO" ||
        fc.estado === "PAGADA"
      ) {
        fc.monto_saldo = 0;
        fc.deuda_proveedor = 0;
        if (totalNeteado > 0 && fc.estado !== "COMPRA_TC") {
          fc.estado = "NETEO_NC";
        }
      } else if (fc.estado === "CHEQUE" || totalCheques > 0) {
        const saldoCheque = Math.max(0, fc.monto_total - totalNeteado - totalChequesCobrados);
        fc.monto_saldo = saldoCheque;
        fc.deuda_proveedor = saldoCheque;
        if (saldoCheque === 0) {
          fc.estado = "PAGADA";
        }
      } else {
        const rawSaldoDb = fc.monto_saldo ?? fc.monto_total;
        const saldoCalculado = Math.max(0, Math.min(rawSaldoDb, fc.monto_total - totalNeteado));
        fc.monto_saldo = saldoCalculado;
        (fc as unknown as Record<string, unknown>).saldo_pendiente = saldoCalculado;
        fc.deuda_proveedor = saldoCalculado;
        if (saldoCalculado === 0 && totalNeteado > 0) {
          fc.estado = "NETEO_NC";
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

  for (const item of data) {
    const monto = Number(item.monto_total || 0);
    const saldo = Number(item.monto_saldo !== undefined ? item.monto_saldo : monto);

    if (item.tipo_doc === 61) {
      facNcCount += 1;
      continue;
    }

    totalCompras += monto;

    const mods = [item.estado, item.modalidad_pago, item.modalidad].map((v) =>
      v ? String(v).toUpperCase() : ""
    );

    if (mods.includes("NETEO_NC")) {
      facNcCount += 1;
      totalNeteoNC += monto;
    } else if (mods.includes("FACTORING")) {
      totalFactoring += saldo > 0 ? saldo : monto;
      cantidadFactoring += 1;
    } else if (mods.includes("CONFIRMING")) {
      totalConfirming += saldo > 0 ? saldo : monto;
      cantidadConfirming += 1;
    } else if (
      mods.includes("CHEQUE") ||
      Boolean(item.total_cheques_emitidos && item.total_cheques_emitidos > 0) ||
      Boolean(item.cheques && item.cheques.length > 0)
    ) {
      totalCheque += item.total_cheques_emitidos || (saldo > 0 ? saldo : monto);
      cantidadCheque += 1;
    } else if (
      !esEmpresaRelacionada(item.rut_proveedor) &&
      !mods.includes("PAGADA") &&
      !mods.includes("COMPRA_TC") &&
      item.condicion_pago !== "CONTADO" &&
      saldo > 0
    ) {
      totalDeudaProveedor += saldo;
      cantidadDeudaProveedor += 1;
    }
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
): Promise<{ items: GarantiaItemWithRelations[]; kpis: GarantiasKpiSummary } | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const table = tipo === "BOLETA" ? "boletas_garantias" : "polizas_garantias";
  const [rawItems, mandantes, companias, gestiones] = await Promise.all([
    fetchAllAuthenticated<BoletaGarantia | PolizaGarantia>(table, {
      select: "*",
      orderBy: "fecha_vencimiento",
      ascending: true,
    }),
    fetchAllAuthenticated<{ id: string; razon_social: string; rut_mandante?: string }>(
      "mantenedor_mandantes",
      { select: "id, razon_social, rut_mandante", orderBy: null }
    ),
    fetchAllAuthenticated<{ id: string; razon_social: string; rut_compania?: string }>(
      "mantenedor_companias",
      { select: "id, razon_social, rut_compania", orderBy: null }
    ),
    fetchAllAuthenticated<GestionGarantia>("gestiones_garantias", {
      select: "*",
      orderBy: "created_at",
      ascending: false,
      filters: (q) => q.eq("tipo_documento", tipo),
    }),
  ]);

  if (rawItems.length === 0) return null;

  const mandantesMap = new Map(
    mandantes.map((m) => [m.id, { razon_social: m.razon_social, rut: m.rut_mandante || "" }])
  );
  const companiasMap = new Map(
    companias.map((c) => [c.id, { razon_social: c.razon_social, rut: c.rut_compania || "" }])
  );
  const gestionesPorDocMap = new Map<string, GestionGarantia[]>();
  for (const g of gestiones) {
    const list = gestionesPorDocMap.get(g.documento_id) || [];
    list.push(g);
    gestionesPorDocMap.set(g.documento_id, list);
  }

  const items: GarantiaItemWithRelations[] = rawItems.map((b) => {
    const mandanteInfo = mandantesMap.get(b.mandante_id);
    const companiaInfo = companiasMap.get(b.compania_id);
    const { estado, diasRestantes } = calculateEstadoGarantia(b.fecha_vencimiento, 30);
    const docGestiones = gestionesPorDocMap.get(b.id) || [];
    const ultimaGestion = docGestiones[0] || null;
    const bancoEmisor = (b as unknown as Record<string, unknown>).banco_emisor;

    return {
      ...b,
      on_proyecto: b.on_proyecto || null,
      mandante_razon_social: mandanteInfo?.razon_social || "No asignado",
      mandante_rut: mandanteInfo?.rut || "",
      compania_razon_social: bancoEmisor
        ? String(bancoEmisor)
        : companiaInfo?.razon_social || "No asignada",
      compania_rut: companiaInfo?.rut || "",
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
        docGestiones.find((g) => Boolean(g.fecha_proximo_seguimiento))?.fecha_proximo_seguimiento ||
        null,
      gestiones: docGestiones,
    };
  });

  items.sort((a, b) => a.fecha_vencimiento.localeCompare(b.fecha_vencimiento));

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

  const [usuariosRes, perfilesRes] = await Promise.all([
    supabaseBrowser
      .from("usuarios_sistema")
      .select("*, perfiles_acceso(*)")
      .order("created_at", { ascending: false }),
    supabaseBrowser
      .from("perfiles_acceso")
      .select("*")
      .order("created_at", { ascending: true }),
  ]);

  if (usuariosRes.error) return null;

  const perfiles: PerfilUsuario[] = ((perfilesRes.data || []) as Array<Record<string, unknown>>).map(
    (p) => ({
      id: String(p.id),
      nombre_perfil: String(p.nombre_perfil || p.nombre || ""),
      descripcion: String(p.descripcion || ""),
      permisos: (p.permisos as Record<string, ModalidadPermiso>) || {},
      created_at: String(p.created_at || new Date().toISOString()),
    })
  );
  const perfilMap = new Map(perfiles.map((p) => [p.id, p.nombre_perfil]));

  const usuarios: UsuarioSistema[] = ((usuariosRes.data || []) as Array<Record<string, unknown>>).map(
    (u) => {
      const perfilId = String(u.perfil_id || u.perfil || "");
      const rel = u.perfiles_acceso as Record<string, unknown> | null | undefined;
      const relName = rel ? String(rel.nombre_perfil || rel.nombre || "") : "";
      return {
        id: String(u.id),
        nombre: String(u.nombre || ""),
        usuario: String(u.usuario || ""),
        contrasena: String(u.password_text || u.contrasena || ""),
        correo: String(u.correo || u.email || ""),
        perfil_id: perfilId,
        perfil_nombre: relName || perfilMap.get(perfilId) || String(u.perfil || "Sin Perfil"),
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
    }
  );

  return { usuarios, perfiles };
}
