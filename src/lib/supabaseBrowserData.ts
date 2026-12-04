import { supabaseBrowser } from "@/lib/supabaseBrowser";
import {
  buildFacturasVentasResponse,
  enrichFacturasVentasList,
} from "@/lib/data/facturas-ventas.shared";
import {
  buildCarteraCobranzaData,
  type CarteraCobranzaData,
} from "@/lib/data/gestion-cobranza.shared";
import type {
  CartolaBancaria,
  CartolaLinea,
  EstadoFacturaCompra,
  FacturaCompra,
  FacturaVenta,
  GestionCobranza,
  MantenedorTipoPago,
  ModalidadPermiso,
  NeteoCompra,
  PagoFactura,
  PaginatedFacturasResponse,
  PerfilUsuario,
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
 * Lectura paginada desde el navegador usando el JWT autenticado de supabaseBrowser.
 */
export async function fetchAllBrowserRows<T>(
  tableName: string,
  selectColumns = "*",
  orders: Array<{ column: string; ascending?: boolean }> = []
): Promise<T[]> {
  if (!(await hasBrowserAuthSession())) return [];

  const PAGE_SIZE = 1000;
  const all: T[] = [];
  let from = 0;

  while (true) {
    let query = supabaseBrowser.from(tableName).select(selectColumns);
    for (const o of orders) {
      query = query.order(o.column, { ascending: o.ascending ?? true });
    }
    const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
    if (error || !data || data.length === 0) break;
    all.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return all;
}

/**
 * Carga completa de Facturas de Ventas y Pagos desde supabaseBrowser (JWT authenticated).
 */
export async function fetchFacturasVentasBrowser(): Promise<{
  allFacturas: FacturaVenta[];
  paginated: PaginatedFacturasResponse;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const PAGE_SIZE = 1000;

  const fetchFacturas = async (): Promise<FacturaVenta[]> => {
    const all: FacturaVenta[] = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabaseBrowser
        .from("facturas_ventas")
        .select("*, empresa_factoring_cliente(*)")
        .neq("tipo_doc", 46)
        .order("fecha_docto", { ascending: false })
        .order("folio", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error || !data || data.length === 0) break;
      all.push(...(data as FacturaVenta[]));
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return all;
  };

  const fetchPagos = async (): Promise<Array<Record<string, unknown>>> => {
    const all: Array<Record<string, unknown>> = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabaseBrowser
        .from("pagos_facturas")
        .select("*")
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error || !data || data.length === 0) break;
      all.push(...(data as Array<Record<string, unknown>>));
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return all;
  };

  const [rawFacturas, rawPagos] = await Promise.all([
    fetchFacturas(),
    fetchPagos(),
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
 * Carga completa de Cartera de Cobranza desde supabaseBrowser (JWT authenticated).
 */
export async function fetchCarteraCobranzaBrowser(): Promise<CarteraCobranzaData | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [facturasRes, pagosRes, gestionesRes] = await Promise.all([
    fetchAllBrowserRows<FacturaVenta>(
      "facturas_ventas",
      "*, empresa_factoring_cliente(*)",
      [
        { column: "fecha_docto", ascending: false },
        { column: "folio", ascending: false },
      ]
    ),
    fetchAllBrowserRows<Record<string, unknown>>("pagos_facturas", "*"),
    fetchAllBrowserRows<GestionCobranza>("gestiones_cobranza", "*", [
      { column: "created_at", ascending: false },
    ]),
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
 * Carga completa de Cartolas y Líneas de Tesorería desde supabaseBrowser (JWT authenticated).
 */
export async function fetchCartolasTesoreriaBrowser(): Promise<CartolasTesoreriaResponse | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [lineas, cartolas, tiposPago] = await Promise.all([
    fetchAllBrowserRows<CartolaLinea>("cartolas_lineas", "*", [
      { column: "fecha", ascending: false },
      { column: "created_at", ascending: false },
    ]),
    fetchAllBrowserRows<CartolaBancaria>("cartolas_bancarias", "*", [
      { column: "created_at", ascending: false },
    ]),
    fetchAllBrowserRows<MantenedorTipoPago>("tesoreria_tipos_pago", "*", [
      { column: "nombre", ascending: true },
    ]),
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
 * Carga de Facturas de Compras desde supabaseBrowser (JWT authenticated) como respaldo cuando SSR llega vacío.
 */
export async function fetchFacturasComprasBrowser(): Promise<{
  data: FacturaCompra[];
  kpis: ComprasKPIs;
  neteos: NeteoCompra[];
  facNcCount: number;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [rawCompras, rawNeteos] = await Promise.all([
    fetchAllBrowserRows<Record<string, unknown>>("facturas_compras", "*", [
      { column: "fecha_docto", ascending: false },
      { column: "id", ascending: true },
    ]),
    fetchAllBrowserRows<NeteoCompra>("neteos_compras", "*", [
      { column: "created_at", ascending: false },
    ]),
  ]);

  if (rawCompras.length === 0) return null;

  const data: FacturaCompra[] = rawCompras.map((r) => {
    const montoTotal = Number(r.monto_total || 0);
    const saldoRaw = r.saldo_pendiente ?? r.monto_neto_saldo ?? montoTotal;
    const estado = (String(r.estado || "DEUDA_PROVEEDOR").toUpperCase()) as EstadoFacturaCompra;
    return {
      ...(r as unknown as FacturaCompra),
      id: String(r.id),
      nro: Number(r.nro || 0),
      tipo_doc: Number(r.tipo_doc || 33),
      folio: Number(r.folio || 0),
      monto_total: montoTotal,
      saldo_pendiente: Math.max(0, Number(saldoRaw)),
      estado,
    };
  });

  const kpis: ComprasKPIs = {
    totalCompras: 0,
    totalDeudaProveedor: 0,
    totalFactoring: 0,
    totalConfirming: 0,
    totalCheque: 0,
    totalNeteoNC: 0,
    cantidadTotal: data.length,
    cantidadDeudaProveedor: 0,
    cantidadFactoring: 0,
    cantidadConfirming: 0,
    cantidadCheque: 0,
  };

  let facNcCount = 0;
  for (const f of data) {
    const monto = Number(f.monto_total || 0);
    const saldo = Number(f.saldo_pendiente ?? monto);
    if (f.tipo_doc === 61) {
      facNcCount += 1;
      continue;
    }
    kpis.totalCompras += monto;
    if (f.estado === "DEUDA_PROVEEDOR") {
      kpis.totalDeudaProveedor += saldo;
      kpis.cantidadDeudaProveedor += 1;
    } else if (f.estado === "FACTORING") {
      kpis.totalFactoring += saldo;
      kpis.cantidadFactoring += 1;
    } else if (f.estado === "CONFIRMING") {
      kpis.totalConfirming += saldo;
      kpis.cantidadConfirming += 1;
    } else if (f.estado === "CHEQUE") {
      kpis.totalCheque += saldo;
      kpis.cantidadCheque += 1;
    } else if (f.estado === "NETEO_NC") {
      kpis.totalNeteoNC += monto;
      facNcCount += 1;
    }
  }

  return { data, kpis, neteos: rawNeteos, facNcCount };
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
