"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import {
  createServerSupabaseClient,
  fetchAllSupabaseRows,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import { readLocalDb, writeLocalDb } from "@/lib/supabase/local-fallback-db";
import {
  EmpresaConfirming,
  EmpresaFactoringProveedor,
  EstadoFacturaCompra,
  FacturaCompra,
  NeteoCompra,
  ChequeCompra,
  CondicionPago,
  PagoCompraHistorico,
  ModalidadPagoCompra,
  MantenedorColaborador,
  MantenedorON,
} from "@/types/database.types";
import {
  parseAndValidateComprasCsv,
  SiiComprasValidationSummary,
} from "@/services/sii-compras-csv-parser";
import { assertCanManage, assertIsAdmin } from "@/lib/auth/session";
import { esEmpresaRelacionada, formatCLP, normalizeRut } from "@/lib/utils";

export interface ComprasKPIs {
  totalCompras: number;
  totalDeudaProveedor: number;
  totalFactoring: number;
  totalConfirming: number;
  totalCheque: number;
  totalNeteoNC: number;
  cantidadTotal: number;
  cantidadDeudaProveedor: number;
  cantidadFactoring: number;
  cantidadConfirming: number;
  cantidadCheque: number;
}

export interface FacturasComprasResponse {
  data: FacturaCompra[];
  kpis: ComprasKPIs;
  factoringProveedores: EmpresaFactoringProveedor[];
  empresasConfirming: EmpresaConfirming[];
  colaboradores: MantenedorColaborador[];
  catalogoOn: MantenedorON[];
  neteos: NeteoCompra[];
  facNcCount: number;
}

export interface FacturasComprasFilterParams {
  search?: string;
  estado?: "TODOS" | EstadoFacturaCompra;
  tipoDoc?: "TODOS" | "33" | "61";
}

export async function getFacturasComprasAction(
  params: FacturasComprasFilterParams = {}
): Promise<FacturasComprasResponse> {
  const search = params.search?.trim().toLowerCase();
  const estadoFilter = params.estado && params.estado !== "TODOS" ? params.estado : undefined;
  const tipoDocFilter = params.tipoDoc && params.tipoDoc !== "TODOS" ? parseInt(params.tipoDoc, 10) : undefined;

  let rawCompras: FacturaCompra[] = [];
  let rawNeteos: NeteoCompra[] = [];
  let rawCheques: ChequeCompra[] = [];
  let factoringProveedores: EmpresaFactoringProveedor[] = [];
  let empresasConfirming: EmpresaConfirming[] = [];
  let colaboradores: MantenedorColaborador[] = [];
  let catalogoOn: MantenedorON[] = [];

  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();

    // 1. Consultar mantenedores primero para cruzar en memoria sin JOIN foráneo
    const { data: provData } = await supabase.from("empresa_factoring_proveedores").select("*");
    if (provData) factoringProveedores = provData as EmpresaFactoringProveedor[];

    const { data: confData } = await supabase.from("empresa_confirming").select("*");
    if (confData) empresasConfirming = confData as EmpresaConfirming[];

    const { data: colabData } = await supabase.from("mantenedor_colaboradores").select("*");
    if (colabData) colaboradores = colabData as MantenedorColaborador[];

    const { data: onData } = await supabase.from("mantenedor_on").select("*");
    if (onData) catalogoOn = onData as MantenedorON[];

    const localDbPre = readLocalDb();
    if (factoringProveedores.length === 0 && localDbPre.empresa_factoring_proveedores) {
      factoringProveedores = localDbPre.empresa_factoring_proveedores;
    }
    if (empresasConfirming.length === 0 && localDbPre.empresa_confirming) {
      empresasConfirming = localDbPre.empresa_confirming;
    }

    const factoringMap = new Map(factoringProveedores.map((p) => [String(p.id), p]));
    const confirmingMap = new Map(empresasConfirming.map((c) => [String(c.id), c]));

    // 2. Consultar facturas de compras paginando con .range() para evitar límite de 1.000 filas
    const { data, error } = await fetchAllSupabaseRows<Record<string, unknown>>(
      (from, to) =>
        supabase
          .from("facturas_compras")
          .select("*")
          .order("fecha_docto", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)
    );

    if (error) {
      console.error("[FacturasCompras] Error lectura:", error);
    }

    if (!error && data) {
      rawCompras = data.map((r) => {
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

        const factId = r.factoring_id ? String(r.factoring_id) : r.factoring_proveedor_id ? String(r.factoring_proveedor_id) : null;
        const confId = r.confirming_id ? String(r.confirming_id) : null;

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
          condicion_pago: (r.condicion_pago as CondicionPago) || (r.deuda_proveedor === 0 ? "CONTADO" : "CREDITO"),
          monto_total: Number(r.monto_total || 0),
          saldo_pendiente:
            r.condicion_pago === "CONTADO" || estadoFinal === "COMPRA_TC" || estadoFinal === "PAGADA"
              ? 0
              : Number(
                  r.saldo_pendiente !== null &&
                    r.saldo_pendiente !== undefined &&
                    !(Number(r.saldo_pendiente) === 0 && Number(r.monto_saldo ?? r.monto_total ?? 0) > 0)
                    ? r.saldo_pendiente
                    : (r.monto_saldo ?? r.monto_total ?? 0)
                ),
          monto_saldo:
            r.condicion_pago === "CONTADO" || estadoFinal === "COMPRA_TC" || estadoFinal === "PAGADA"
              ? 0
              : Number(
                  r.saldo_pendiente !== null &&
                    r.saldo_pendiente !== undefined &&
                    !(Number(r.saldo_pendiente) === 0 && Number(r.monto_saldo ?? r.monto_total ?? 0) > 0)
                    ? r.saldo_pendiente
                    : (r.monto_saldo ?? r.monto_total ?? 0)
                ),
          deuda_proveedor:
            r.condicion_pago === "CONTADO" || estadoFinal === "COMPRA_TC"
              ? 0
              : Number(r.deuda_proveedor ?? r.saldo_pendiente ?? r.monto_saldo ?? r.monto_total ?? 0),
          estado: estadoFinal,
          modalidad_pago: (r.modalidad_pago as string) || (r.modalidad as string) || estadoFinal,
          modalidad: (r.modalidad as string) || (r.modalidad_pago as string) || estadoFinal,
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
          empresa_factoring_proveedor: factId ? factoringMap.get(factId) || null : null,
          origen_previo: r.origen_previo ? String(r.origen_previo) : null,
          canje_lote_id: r.canje_lote_id ? String(r.canje_lote_id) : null,
          confirming_id: confId,
          empresa_confirming: confId ? confirmingMap.get(confId) || null : null,
          numero_cheque: r.numero_cheque ? String(r.numero_cheque) : null,
          fecha_vencimiento_cheque: r.fecha_vencimiento_cheque ? String(r.fecha_vencimiento_cheque) : null,
          banco_emisor: r.banco_emisor ? String(r.banco_emisor) : null,
          colaborador_id: r.colaborador_id ? String(r.colaborador_id) : null,
          on_proyecto: r.on_proyecto ? String(r.on_proyecto) : null,
          observacion_tc: r.observacion_tc ? String(r.observacion_tc) : null,
          periodo_libro: r.periodo_libro ? String(r.periodo_libro) : null,
          created_at: String(r.created_at || ""),
          updated_at: r.updated_at ? String(r.updated_at) : undefined,
        };
      });
    }

    // 3. Consultar neteos y cheques de compras sin límite de 1.000 filas
    const [{ data: neteosData }, { data: chequesData }] = await Promise.all([
      fetchAllSupabaseRows<NeteoCompra>((from, to) =>
        supabase
          .from("neteos_compras")
          .select("*")
          .order("id", { ascending: true })
          .range(from, to)
      ),
      fetchAllSupabaseRows<ChequeCompra>((from, to) =>
        supabase
          .from("cheques_compras")
          .select("*")
          .order("id", { ascending: true })
          .range(from, to)
      ),
    ]);
    rawNeteos = neteosData;
    rawCheques = chequesData;
  }

  // Fallback si no hay Supabase o para hidratación local
  const localDb = readLocalDb();
  if (colaboradores.length === 0 && localDb.mantenedor_colaboradores) {
    colaboradores = localDb.mantenedor_colaboradores;
  }
  colaboradores.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  if (catalogoOn.length === 0 && localDb.mantenedor_on) {
    catalogoOn = localDb.mantenedor_on;
  }
  catalogoOn.sort((a, b) => a.codigo_on.localeCompare(b.codigo_on, "es", { numeric: true }));

  const colabMap = new Map(colaboradores.map((c) => [c.id, c]));
  const localComprasById = new Map((localDb.facturas_compras || []).map((fc) => [fc.id, fc]));
  const localComprasByKey = new Map(
    (localDb.facturas_compras || []).map((fc) => [
      `${normalizeRut(fc.rut_proveedor)}_${fc.folio}`,
      fc,
    ])
  );
  const pagosTcByKey = new Map(
    (localDb.pagos_compras || [])
      .filter((p) => p.modalidad_pago === "COMPRA_TC")
      .map((p) => [`${normalizeRut(p.rut_proveedor)}_${p.folio}`, p])
  );

  if (rawCompras.length === 0) {
    const provMap = new Map(localDb.empresa_factoring_proveedores.map((p) => [p.id, p]));
    const confMap = new Map((localDb.empresa_confirming || []).map((c) => [c.id, c]));

    rawCompras = (localDb.facturas_compras || []).map((fc) => ({
      ...fc,
      monto_saldo:
        fc.estado === "COMPRA_TC" || fc.condicion_pago === "CONTADO"
          ? 0
          : fc.monto_saldo !== undefined && fc.monto_saldo !== null
          ? fc.monto_saldo
          : fc.monto_total,
      deuda_proveedor:
        fc.estado === "COMPRA_TC" || fc.condicion_pago === "CONTADO" ? 0 : fc.deuda_proveedor,
      empresa_factoring_proveedor: fc.factoring_proveedor_id
        ? provMap.get(fc.factoring_proveedor_id) || null
        : null,
      empresa_confirming: fc.confirming_id ? confMap.get(fc.confirming_id) || null : null,
      colaborador: fc.colaborador_id ? colabMap.get(fc.colaborador_id) || null : null,
    }));
  } else {
    // Enriquecer con datos locales de Compra TC por ID o por clave RUT+Folio
    rawCompras = rawCompras.map((fc) => {
      const compositeKey = `${normalizeRut(fc.rut_proveedor)}_${fc.folio}`;
      const localFc = localComprasById.get(fc.id) || localComprasByKey.get(compositeKey);
      const pagoTc = pagosTcByKey.get(compositeKey);

      const isCompraTc =
        fc.estado === "COMPRA_TC" ||
        localFc?.estado === "COMPRA_TC" ||
        Boolean(pagoTc);

      const estado: EstadoFacturaCompra = isCompraTc ? "COMPRA_TC" : fc.estado;
      const colaboradorId = fc.colaborador_id || localFc?.colaborador_id || null;
      const onProyecto = fc.on_proyecto || localFc?.on_proyecto || null;
      const observacionTc = fc.observacion_tc || localFc?.observacion_tc || null;

      return {
        ...fc,
        estado,
        monto_saldo: isCompraTc ? 0 : fc.monto_saldo,
        deuda_proveedor: isCompraTc ? 0 : fc.deuda_proveedor,
        colaborador_id: colaboradorId,
        colaborador: colaboradorId ? colabMap.get(colaboradorId) || null : null,
        on_proyecto: onProyecto,
        observacion_tc: observacionTc,
        periodo_libro: fc.periodo_libro || localFc?.periodo_libro || null,
      };
    });
  }

  if (rawNeteos.length === 0 && localDb.neteos_compras) {
    rawNeteos = localDb.neteos_compras;
  }
  if (rawCheques.length === 0 && localDb.cheques_compras) {
    rawCheques = localDb.cheques_compras;
  }
  if (factoringProveedores.length === 0) {
    factoringProveedores = localDb.empresa_factoring_proveedores;
  }
  factoringProveedores.sort((a, b) => a.razon_social.localeCompare(b.razon_social));

  if (empresasConfirming.length === 0) {
    empresasConfirming = localDb.empresa_confirming || [];
  }
  empresasConfirming.sort((a, b) => a.razon_social.localeCompare(b.razon_social));

  // Mapear detalles de neteos por documento
  const comprasById = new Map<string, FacturaCompra>(rawCompras.map((fc) => [fc.id, fc]));

  // Enriquecer Neteos con datos de folios y proveedor para la vista
  const enrichedNeteos: NeteoCompra[] = rawNeteos.map((n) => {
    const fac = comprasById.get(n.factura_id);
    const nc = comprasById.get(n.nota_credito_id);
    return {
      ...n,
      factura_folio: fac?.folio,
      nota_credito_folio: nc?.folio,
      rut_proveedor: fac?.rut_proveedor || nc?.rut_proveedor,
      razon_social: fac?.razon_social || nc?.razon_social,
    };
  });

  // Vincular neteos y cheques a cada factura y calcular saldos en tiempo real
  for (const fc of rawCompras) {
    if (fc.tipo_doc === 61) {
      // Para Notas de Crédito: calcular saldo no consumido
      const totalUsado = rawNeteos
        .filter((n) => n.nota_credito_id === fc.id)
        .reduce((sum, n) => sum + Number(n.monto_neteado || 0), 0);
      fc.saldo_restante_nc = Math.max(0, Math.abs(fc.monto_total) - totalUsado);
    } else {
      // Para Facturas (DTE 33, etc.): calcular saldo deudor pendiente descontando neteos y cheques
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
        // Factura ya saldada ($0) por Compra TC, Contado o pago previo -> mantener saldo $ 0
        fc.monto_saldo = 0;
        fc.deuda_proveedor = 0;
        if (totalNeteado > 0 && fc.estado !== "COMPRA_TC") {
          fc.estado = "NETEO_NC";
        }
      } else if (fc.estado === "CHEQUE" || totalCheques > 0) {
        // CICLO DE VIDA DE CHEQUES: Los cheques EMITIDOS mantienen el saldo de la factura ACTIVO
        // (dinero aún no sale del banco). Sólo cheques efectivamente COBRADOS reducen el saldo.
        const saldoCheque = Math.max(0, fc.monto_total - totalNeteado - totalChequesCobrados);
        fc.monto_saldo = saldoCheque;
        fc.deuda_proveedor = saldoCheque;
        if (saldoCheque === 0) {
          fc.estado = "PAGADA";
        }
      } else {
        const fcRec = fc as unknown as Record<string, unknown>;
        const sp = fcRec.saldo_pendiente;
        const ms = fc.monto_saldo;
        const rawSaldoDb =
          sp !== null &&
          sp !== undefined &&
          !(Number(sp) === 0 && Number(ms ?? fc.monto_total ?? 0) > 0)
            ? Number(sp)
            : ms !== undefined && ms !== null
            ? Number(ms)
            : fc.monto_total;
        const saldoDeudorNeteado = Math.max(0, Number(fc.monto_total || 0) - totalNeteado);
        const saldoCalculado =
          totalNeteado > 0
            ? saldoDeudorNeteado
            : Math.max(0, Math.min(rawSaldoDb, saldoDeudorNeteado));
        fc.monto_saldo = saldoCalculado;
        (fc as unknown as Record<string, unknown>).saldo_pendiente = saldoCalculado;
        fc.deuda_proveedor = saldoCalculado;

        if (saldoCalculado === 0 && totalNeteado > 0) {
          fc.estado = "NETEO_NC";
        }
      }
    }
  }

  // Cálculo de KPIs globales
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

  for (const item of rawCompras) {
    const monto = Number(item.monto_total || 0);
    const saldo = Number(item.monto_saldo !== undefined ? item.monto_saldo : monto);

    if (item.tipo_doc === 61) {
      facNcCount += 1;
      continue;
    }

    // Es Factura (DTE 33/34)
    totalCompras += monto;

    const mods = [
      item.estado,
      (item as unknown as Record<string, unknown>).modalidad_pago,
      (item as unknown as Record<string, unknown>).modalidad,
    ].map((v) => (v ? String(v).toUpperCase() : ""));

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
      totalFactoring += (saldo > 0 ? saldo : monto);
      cantidadFactoring += 1;
    } else if (mods.includes("CONFIRMING")) {
      totalConfirming += (saldo > 0 ? saldo : monto);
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

  // Aplicar filtros a la lista retornada
  let filtered = [...rawCompras];

  if (search) {
    filtered = filtered.filter(
      (f) =>
        String(f.folio).includes(search) ||
        f.rut_proveedor.toLowerCase().includes(search) ||
        f.razon_social.toLowerCase().includes(search)
    );
  }

  if (estadoFilter) {
    filtered = filtered.filter((f) => f.estado === estadoFilter);
  }

  if (tipoDocFilter) {
    filtered = filtered.filter((f) => f.tipo_doc === tipoDocFilter);
  }

  return {
    data: filtered,
    kpis: {
      totalCompras,
      totalDeudaProveedor,
      totalFactoring,
      totalConfirming,
      totalCheque,
      totalNeteoNC,
      cantidadTotal: rawCompras.filter((f) => f.tipo_doc !== 61).length,
      cantidadDeudaProveedor,
      cantidadFactoring,
      cantidadConfirming,
      cantidadCheque,
    },
    factoringProveedores,
    empresasConfirming,
    colaboradores,
    catalogoOn,
    neteos: enrichedNeteos,
    facNcCount,
  };
}

/**
 * Procesa la importación de un CSV del Registro de Compras SII
 */
export async function importarComprasCsvAction(
  csvContent: string,
  periodoLibro?: string
): Promise<SiiComprasValidationSummary> {
  // Validación de permisos de Administrador
  const auth = await assertIsAdmin();
  if (!auth.authorized) {
    throw new Error(auth.error || "Acceso denegado: Se requiere rol de ADMINISTRADOR para importar archivos CSV.");
  }

  const normalizedPeriodoLibro =
    periodoLibro && /^\d{4}-\d{2}$/.test(periodoLibro.trim())
      ? periodoLibro.trim()
      : null;

  let existingKeys = new Set<string>();
  const existingIdByKey = new Map<string, string>();

  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    const pageSize = 1000;
    let from = 0;
    while (true) {
      const { data } = await supabase
        .from("facturas_compras")
        .select("id, rut_proveedor, tipo_doc, folio")
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
      const batch = (data || []) as Array<{
        id: string;
        rut_proveedor: string;
        tipo_doc: number | null;
        folio: number;
      }>;
      for (const r of batch) {
        const key = `${normalizeRut(r.rut_proveedor)}-${Number(r.tipo_doc || 33)}-${r.folio}`;
        existingKeys.add(key);
        if (r.id) existingIdByKey.set(key, r.id);
      }
      if (batch.length < pageSize) break;
      from += pageSize;
    }
  } else {
    const localDb = readLocalDb();
    existingKeys = new Set(
      (localDb.facturas_compras || []).map(
        (r) => `${normalizeRut(r.rut_proveedor)}-${Number(r.tipo_doc || 33)}-${r.folio}`
      )
    );
  }

  const summary = parseAndValidateComprasCsv(csvContent, existingKeys);

  if (summary.nuevasAInyectar.length > 0) {
    // Deduplicación estricta en memoria por (rut_proveedor + tipo_doc + folio)
    const seenBatchKeys = new Set<string>();
    const finalRowsToInsert: FacturaCompra[] = [];

    for (const row of summary.nuevasAInyectar) {
      const tipoDocNum = Number(row.tipo_doc || 33);
      const compositeKey = `${normalizeRut(row.rut_proveedor)}-${tipoDocNum}-${row.folio}`;
      if (existingKeys.has(compositeKey) || seenBatchKeys.has(compositeKey)) {
        summary.omitidasPorDuplicidad.push({
          rut_proveedor: row.rut_proveedor,
          folio: row.folio,
          razon_social: row.razon_social,
          tipo_doc: row.tipo_doc,
          monto_total: row.monto_total,
          motivo: "EXISTE_EN_BD",
        });
        continue;
      }
      seenBatchKeys.add(compositeKey);

      const isNC = tipoDocNum === 61;
      const absMontoTotal = Math.abs(Number(row.monto_total || 0));
      const montoTotalFinal = isNC ? absMontoTotal : row.monto_total;
      const montoSaldoFinal = isNC
        ? absMontoTotal
        : row.condicion_pago === "CONTADO"
        ? 0
        : row.monto_saldo;

      finalRowsToInsert.push({
        id: `fc-${Date.now()}-${tipoDocNum}-${row.folio}-${Math.random().toString(36).slice(2, 6)}`,
        nro: row.nro,
        tipo_doc: tipoDocNum,
        tipo_compra: row.tipo_compra,
        rut_proveedor: normalizeRut(row.rut_proveedor),
        razon_social: row.razon_social,
        folio: row.folio,
        fecha_docto: row.fecha_docto,
        fecha_vencimiento: row.fecha_vencimiento,
        fecha_recepcion: row.fecha_recepcion || null,
        fecha_acuse_recibo: row.fecha_acuse_recibo || null,
        condicion_pago: row.condicion_pago,
        monto_total: montoTotalFinal,
        monto_saldo: montoSaldoFinal,
        saldo_pendiente: montoSaldoFinal,
        deuda_proveedor: isNC || row.condicion_pago === "CONTADO" ? 0 : row.monto_saldo,
        estado: isNC ? "PENDIENTE" : row.estado,
        periodo_libro: normalizedPeriodoLibro || row.fecha_docto?.slice(0, 7) || null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }

    // Inserción en Supabase con cláusula ON CONFLICT DO NOTHING sobre (rut_proveedor,tipo_doc,folio)
    if (isServerSupabaseConfigured() && finalRowsToInsert.length > 0) {
      const supabase = await createServerSupabaseClient();
      const payloadToUpsert = finalRowsToInsert.map((r) => {
        const isNC = Number(r.tipo_doc) === 61;
        const absTotal = Math.abs(Number(r.monto_total || 0));
        const saldoInicial = isNC
          ? absTotal
          : r.monto_total <= 0
          ? 0
          : r.monto_saldo;
        const row: Record<string, unknown> = {
          nro: r.nro,
          tipo_doc: Number(r.tipo_doc || 33),
          tipo_compra: r.tipo_compra,
          rut_proveedor: r.rut_proveedor,
          razon_social: r.razon_social,
          folio: r.folio,
          fecha_docto: r.fecha_docto,
          fecha_vencimiento: r.fecha_vencimiento,
          fecha_recepcion: r.fecha_recepcion,
          fecha_acuse_recibo: r.fecha_acuse_recibo,
          condicion_pago: r.condicion_pago,
          monto_total: isNC ? absTotal : r.monto_total,
          monto_saldo: saldoInicial,
          saldo_pendiente: saldoInicial,
          deuda_proveedor: r.deuda_proveedor,
          estado: isNC ? "PENDIENTE" : r.estado,
          periodo_libro: r.periodo_libro ?? null,
        };
        return row;
      });

      const { error } = await supabase.from("facturas_compras").upsert(
        payloadToUpsert,
        {
          onConflict: "rut_proveedor,tipo_doc,folio",
          ignoreDuplicates: true,
        }
      );

      if (error) {
        console.error("Error en upsert compras Supabase:", error.message, error);
        throw new Error(`Error al guardar en Supabase (facturas_compras): ${error.message}`);
      }
    }

    // Guardar en respaldo local con deduplicación estricta
    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.pagos_compras) db.pagos_compras = [];

    const localExistingKeys = new Set(
      db.facturas_compras.map(
        (f) => `${normalizeRut(f.rut_proveedor)}-${Number(f.tipo_doc || 33)}-${f.folio}`
      )
    );

    const trulyNewRows = finalRowsToInsert.filter(
      (r) =>
        !localExistingKeys.has(
          `${normalizeRut(r.rut_proveedor)}-${Number(r.tipo_doc || 33)}-${r.folio}`
        )
    );

    db.facturas_compras = [...trulyNewRows, ...db.facturas_compras];
    writeLocalDb(db);
  }

  // Si se confirmó un Período de Libro, forzamos la actualización de `periodo_libro`
  // tanto en documentos ya existentes en BD como en cualquier conflicto de rut+tipo_doc+folio,
  // sin sobrescribir estados de pago ni saldos.
  if (normalizedPeriodoLibro) {
    const csvCompositeKeys = new Set<string>([
      ...summary.nuevasAInyectar.map(
        (item) => `${normalizeRut(item.rut_proveedor)}-${Number(item.tipo_doc || 33)}-${item.folio}`
      ),
      ...summary.omitidasPorDuplicidad
        .filter((item) => item.motivo === "EXISTE_EN_BD")
        .map(
          (item) =>
            `${normalizeRut(item.rut_proveedor)}-${Number(item.tipo_doc || 33)}-${item.folio}`
        ),
    ]);

    if (csvCompositeKeys.size > 0) {
      if (isServerSupabaseConfigured()) {
        const supabase = await createServerSupabaseClient();
        const idsToUpdate: string[] = [];
        for (const key of csvCompositeKeys) {
          const id = existingIdByKey.get(key);
          if (id) idsToUpdate.push(id);
        }

        const CHUNK_SIZE = 200;
        for (let i = 0; i < idsToUpdate.length; i += CHUNK_SIZE) {
          const chunk = idsToUpdate.slice(i, i + CHUNK_SIZE);
          const { error: updateErr } = await supabase
            .from("facturas_compras")
            .update({ periodo_libro: normalizedPeriodoLibro })
            .in("id", chunk);
          if (updateErr) {
            console.error("Error actualizando periodo_libro en duplicadas:", updateErr.message);
          }
        }
      }

      const db = readLocalDb();
      if (db.facturas_compras && db.facturas_compras.length > 0) {
        let changed = false;
        db.facturas_compras = db.facturas_compras.map((f) => {
          const k = `${normalizeRut(f.rut_proveedor)}-${Number(f.tipo_doc || 33)}-${f.folio}`;
          if (csvCompositeKeys.has(k) && f.periodo_libro !== normalizedPeriodoLibro) {
            changed = true;
            return { ...f, periodo_libro: normalizedPeriodoLibro };
          }
          return f;
        });
        if (changed) writeLocalDb(db);
      }
    }
  }

  revalidatePath("/compras-tensacon/facturas-compras");
  revalidatePath("/compras-tensacon/historico-pagos");
  revalidatePath("/compras-tensacon/match-flexline");
  return summary;
}

/**
 * Cambia el estado de una factura de compras entre los estados permitidos
 */
export async function cambiarEstadoCompraAction(input: {
  id: string;
  estado: EstadoFacturaCompra;
  factoringProveedorId?: string | null;
  factoringId?: string | null;
  confirmingId?: string | null;
  nuevaFechaVencimiento?: string | null;
  numeroCheque?: string | null;
  fechaVencimientoCheque?: string | null;
  bancoEmisor?: string | null;
  colaboradorId?: string | null;
  onProyecto?: string | null;
  observacionTc?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    if (input.estado === "COMPRA_TC" && !input.colaboradorId) {
      return {
        success: false,
        error: "Debes seleccionar un colaborador responsable para registrar la modalidad Compra TC.",
      };
    }

    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.pagos_compras) db.pagos_compras = [];
    if (!db.mantenedor_colaboradores) db.mantenedor_colaboradores = [];

    const existingLocal = db.facturas_compras.find((x) => x.id === input.id);

    const estadoUpper = input.estado.toUpperCase();
    const factoringIdSeleccionado = input.factoringId || input.factoringProveedorId || null;
    const confirmingIdSeleccionado = input.confirmingId || null;

    const payload: Partial<FacturaCompra> & {
      modalidad_pago?: string;
      modalidad?: string;
      factoring_id?: string | null;
    } = {
      estado: input.estado,
      modalidad_pago: estadoUpper,
      modalidad: estadoUpper,
      updated_at: new Date().toISOString(),
    };

    if (input.estado === "DEUDA_PROVEEDOR") {
      payload.factoring_id = null;
      payload.factoring_proveedor_id = null;
      payload.confirming_id = null;
      payload.numero_cheque = null;
      payload.fecha_vencimiento_cheque = null;
      payload.banco_emisor = null;
      payload.colaborador_id = null;
      payload.on_proyecto = null;
      payload.observacion_tc = null;
      if (existingLocal && existingLocal.estado === "COMPRA_TC") {
        payload.monto_saldo = existingLocal.monto_total;
        payload.deuda_proveedor = existingLocal.monto_total;
      }
    } else if (input.estado === "FACTORING") {
      payload.factoring_id = factoringIdSeleccionado;
      payload.factoring_proveedor_id = factoringIdSeleccionado;
      payload.confirming_id = null;
      payload.numero_cheque = null;
      payload.fecha_vencimiento_cheque = null;
      payload.banco_emisor = null;
      payload.colaborador_id = null;
      payload.on_proyecto = null;
      payload.observacion_tc = null;
    } else if (input.estado === "CONFIRMING") {
      payload.confirming_id = confirmingIdSeleccionado;
      payload.factoring_id = null;
      payload.factoring_proveedor_id = null;
      payload.numero_cheque = null;
      payload.fecha_vencimiento_cheque = null;
      payload.banco_emisor = null;
      payload.colaborador_id = null;
      payload.on_proyecto = null;
      payload.observacion_tc = null;
      if (input.nuevaFechaVencimiento) {
        payload.fecha_vencimiento = input.nuevaFechaVencimiento;
      }
    } else if (input.estado === "CHEQUE") {
      payload.numero_cheque = input.numeroCheque || null;
      payload.fecha_vencimiento_cheque = input.fechaVencimientoCheque || null;
      payload.banco_emisor = input.bancoEmisor || null;
      payload.factoring_id = null;
      payload.factoring_proveedor_id = null;
      payload.confirming_id = null;
      payload.colaborador_id = null;
      payload.on_proyecto = null;
      payload.observacion_tc = null;
    } else if (input.estado === "NETEO_NC") {
      payload.factoring_id = null;
      payload.factoring_proveedor_id = null;
      payload.confirming_id = null;
      payload.numero_cheque = null;
      payload.fecha_vencimiento_cheque = null;
      payload.banco_emisor = null;
      payload.colaborador_id = null;
      payload.on_proyecto = null;
      payload.observacion_tc = null;
    } else if (input.estado === "COMPRA_TC") {
      payload.estado = "PAGADA";
      payload.modalidad = "COMPRA_TC";
      payload.modalidad_pago = "COMPRA_TC";
      payload.condicion_pago = "CONTADO";
      payload.factoring_id = null;
      payload.factoring_proveedor_id = null;
      payload.confirming_id = null;
      payload.numero_cheque = null;
      payload.fecha_vencimiento_cheque = null;
      payload.banco_emisor = null;
      payload.colaborador_id = input.colaboradorId || null;
      payload.pagado_por = auth.session?.nombre || auth.session?.usuario || "Sistema";
      payload.on_proyecto = input.onProyecto || null;
      payload.observacion_tc = input.observacionTc?.trim() || null;
      payload.monto_saldo = 0;
      (payload as Record<string, unknown>).saldo_pendiente = 0;
      payload.deuda_proveedor = 0;
    }

    let supaFacturaRow: Record<string, unknown> | null = null;

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      const { data: existingSupa } = await supabase
        .from("facturas_compras")
        .select("*")
        .eq("id", input.id)
        .maybeSingle();

      if (existingSupa) {
        supaFacturaRow = existingSupa as Record<string, unknown>;
      }

      if (input.estado === "FACTORING") {
        // Actualización estricta de FACTORING en Supabase
        const factoringObj: Record<string, unknown> = {
          estado: "FACTORING",
          modalidad: "FACTORING",
          modalidad_pago: "FACTORING",
          factoring_id: factoringIdSeleccionado,
          factoring_proveedor_id: factoringIdSeleccionado,
          updated_at: new Date().toISOString(),
        };

        let { error: errFact } = await supabase
          .from("facturas_compras")
          .update(factoringObj)
          .eq("id", input.id);

        if (errFact) {
          // Si factoring_id no existe como columna
          delete factoringObj.factoring_id;
          let { error: errFact2 } = await supabase
            .from("facturas_compras")
            .update(factoringObj)
            .eq("id", input.id);

          if (errFact2) {
            // Si factoring_proveedor_id no existe pero factoring_id sí
            delete factoringObj.factoring_proveedor_id;
            factoringObj.factoring_id = factoringIdSeleccionado;
            let { error: errFact3 } = await supabase
              .from("facturas_compras")
              .update(factoringObj)
              .eq("id", input.id);

            if (errFact3) {
              // Si modalidad o factoring_id fallan
              delete factoringObj.modalidad;
              delete factoringObj.factoring_id;
              const { error: errFactFinal } = await supabase
                .from("facturas_compras")
                .update(factoringObj)
                .eq("id", input.id);

              if (errFactFinal) throw new Error(errFactFinal.message);
            }
          }
        }
      } else if (input.estado === "CONFIRMING") {
        // Actualización estricta de CONFIRMING en Supabase
        const confirmingObj: Record<string, unknown> = {
          estado: "CONFIRMING",
          modalidad: "CONFIRMING",
          modalidad_pago: "CONFIRMING",
          confirming_id: confirmingIdSeleccionado,
          updated_at: new Date().toISOString(),
        };
        if (input.nuevaFechaVencimiento) {
          confirmingObj.fecha_vencimiento = input.nuevaFechaVencimiento;
        }

        let { error: errConf } = await supabase
          .from("facturas_compras")
          .update(confirmingObj)
          .eq("id", input.id);

        if (errConf) {
          delete confirmingObj.modalidad;
          let { error: errConf2 } = await supabase
            .from("facturas_compras")
            .update(confirmingObj)
            .eq("id", input.id);

          if (errConf2) {
            delete confirmingObj.modalidad_pago;
            const { error: errConfFinal } = await supabase
              .from("facturas_compras")
              .update(confirmingObj)
              .eq("id", input.id);

            if (errConfFinal) throw new Error(errConfFinal.message);
          }
        }
      } else {
        const { error } = await supabase
          .from("facturas_compras")
          .update(payload)
          .eq("id", input.id);

        if (error) {
          // Fallback si las columnas colaborador_id/on_proyecto/observacion_tc o modalidad aún no existen en Supabase
          const safePayload = { ...payload };
          delete safePayload.modalidad;
          delete safePayload.factoring_id;
          delete safePayload.colaborador_id;
          delete safePayload.on_proyecto;
          delete safePayload.observacion_tc;
          delete safePayload.deuda_proveedor;
          delete safePayload.pagado_por;
          delete (safePayload as Record<string, unknown>).saldo_pendiente;
          let { error: err2 } = await supabase
            .from("facturas_compras")
            .update(safePayload)
            .eq("id", input.id);

          if (err2) {
            delete safePayload.modalidad_pago;
            const { error: err3 } = await supabase
              .from("facturas_compras")
              .update(safePayload)
              .eq("id", input.id);
            err2 = err3;
          }

          if (err2 && input.estado === "COMPRA_TC") {
            await supabase
              .from("facturas_compras")
              .update({
                estado: "PAGADA",
                monto_saldo: 0,
                updated_at: new Date().toISOString(),
              })
              .eq("id", input.id);
          }
        }

        // Registrar pago efectivo en Histórico Pagos (pagos_facturas_compras / pagos_compras) cuando es COMPRA_TC
        if (input.estado === "COMPRA_TC" && supaFacturaRow) {
          const montoTotalTc = Number(supaFacturaRow.monto_total || 0);
          if (montoTotalTc > 0) {
            const nombreUsuario =
              auth.session?.nombre || auth.session?.usuario || "Sistema";
            const usuarioId = auth.session?.id || null;
            let colabNombre =
              db.mantenedor_colaboradores.find((c) => c.id === input.colaboradorId)?.nombre || "";

            if (!colabNombre && input.colaboradorId) {
              const { data: colabRow } = await supabase
                .from("mantenedor_colaboradores")
                .select("nombre")
                .eq("id", input.colaboradorId)
                .maybeSingle();
              if (colabRow?.nombre) {
                colabNombre = String(colabRow.nombre);
              } else {
                const { data: colabAlt } = await supabase
                  .from("colaboradores")
                  .select("nombre_completo, nombre")
                  .eq("id", input.colaboradorId)
                  .maybeSingle();
                if (colabAlt) {
                  colabNombre = String(colabAlt.nombre_completo || colabAlt.nombre || "");
                }
              }
            }

            const comentarioUsuario = input.observacionTc?.trim() || "";
            const obsLimpia = comentarioUsuario
              ? colabNombre
                ? `${colabNombre} — ${comentarioUsuario}`
                : comentarioUsuario
              : colabNombre
                ? `Rendición: ${colabNombre}`
                : "Pago Contado / TC";

            const ahoraIso = new Date().toISOString();
            const folioNum = Number(supaFacturaRow.folio || 0);
            const { data: existePagoTc } = await supabase
              .from("pagos_facturas_compras")
              .select("id")
              .eq("factura_id", String(input.id))
              .maybeSingle();

            if (!existePagoTc) {
              const pagoTcInsert = {
                factura_id: String(input.id),
                monto_pago: montoTotalTc,
                fecha_pago: ahoraIso.slice(0, 10),
                modalidad: "COMPRA_TC",
                comprobante_ref: input.onProyecto ? `ON ${input.onProyecto}` : null,
                observacion: obsLimpia,
                usuario_id: usuarioId || null,
                usuario_nombre: nombreUsuario,
                rut_proveedor: String(supaFacturaRow.rut_proveedor || ""),
                folio: folioNum,
              };

              const { error: errPagoTc } = await supabase
                .from("pagos_facturas_compras")
                .insert(pagoTcInsert);

              if (errPagoTc) {
                console.error("[CompraTC] Error insertando en pagos_facturas_compras:", errPagoTc.message);
                const { error: errPc } = await supabase
                  .from("pagos_compras")
                  .insert(pagoTcInsert);
                if (errPc) {
                  console.error("[CompraTC] Error insertando en pagos_compras:", errPc.message);
                }
              }
            }
          }
        }
      }
    }

    // Actualizar local fallback y trazabilidad en Histórico de Pagos (buscando por id o por rut_proveedor + folio)
    let idx = db.facturas_compras.findIndex((x) => x.id === input.id);
    if (idx === -1 && supaFacturaRow) {
      const targetKey = `${normalizeRut(String(supaFacturaRow.rut_proveedor || ""))}_${Number(supaFacturaRow.folio || 0)}`;
      idx = db.facturas_compras.findIndex(
        (x) => `${normalizeRut(x.rut_proveedor)}_${x.folio}` === targetKey
      );
      if (idx === -1) {
        const newLocalEntry: FacturaCompra = {
          id: String(supaFacturaRow.id),
          nro: Number(supaFacturaRow.nro || 0),
          tipo_doc: Number(supaFacturaRow.tipo_doc || 33),
          tipo_compra: supaFacturaRow.tipo_compra ? String(supaFacturaRow.tipo_compra) : null,
          rut_proveedor: String(supaFacturaRow.rut_proveedor || ""),
          razon_social: String(supaFacturaRow.razon_social || ""),
          folio: Number(supaFacturaRow.folio || 0),
          fecha_docto: String(supaFacturaRow.fecha_docto || ""),
          fecha_vencimiento: String(supaFacturaRow.fecha_vencimiento || ""),
          condicion_pago: (supaFacturaRow.condicion_pago as CondicionPago) || "CREDITO",
          monto_total: Number(supaFacturaRow.monto_total || 0),
          monto_saldo: Number(supaFacturaRow.monto_saldo ?? supaFacturaRow.monto_total ?? 0),
          deuda_proveedor: Number(supaFacturaRow.deuda_proveedor ?? supaFacturaRow.monto_total ?? 0),
          estado: (supaFacturaRow.estado as EstadoFacturaCompra) || "DEUDA_PROVEEDOR",
          created_at: String(supaFacturaRow.created_at || new Date().toISOString()),
        };
        db.facturas_compras.unshift(newLocalEntry);
        idx = 0;
      }
    }

    if (idx !== -1) {
      db.facturas_compras[idx] = {
        ...db.facturas_compras[idx],
        ...payload,
        estado: input.estado === "COMPRA_TC" ? "PAGADA" : input.estado,
        modalidad_pago: estadoUpper,
        modalidad: estadoUpper,
        factoring_id: factoringIdSeleccionado,
        factoring_proveedor_id: factoringIdSeleccionado,
        confirming_id: confirmingIdSeleccionado,
      };

      const fac = db.facturas_compras[idx];
      const pagoTcId = `pago-tc-${fac.id}`;

      if (input.estado === "COMPRA_TC") {
        const nombreUsuario =
          auth.session?.nombre || auth.session?.usuario || "Sistema";
        const usuarioId = auth.session?.id || null;
        const colab = db.mantenedor_colaboradores.find((c) => c.id === input.colaboradorId);
        const colabNombreLocal = colab?.nombre || "";
        const comentarioLocal = input.observacionTc?.trim() || "";
        const obsLimpiaLocal = comentarioLocal
          ? colabNombreLocal
            ? `${colabNombreLocal} — ${comentarioLocal}`
            : comentarioLocal
          : colabNombreLocal
            ? `Rendición: ${colabNombreLocal}`
            : "Pago Contado / TC";

        (db.facturas_compras[idx] as unknown as Record<string, unknown>).pagado_por = nombreUsuario;

        const nuevoPagoTc: PagoCompraHistorico = {
          id: pagoTcId,
          factura_id: fac.id,
          folio: fac.folio,
          rut_proveedor: fac.rut_proveedor,
          razon_social: fac.razon_social,
          tipo_doc: fac.tipo_doc,
          monto_pagado: fac.monto_total,
          fecha_real_pago: new Date().toISOString().slice(0, 10),
          modalidad_pago: "COMPRA_TC",
          comprobante_ref: input.onProyecto ? `ON ${input.onProyecto}` : null,
          observacion: obsLimpiaLocal,
          usuario_id: usuarioId,
          usuario_nombre: nombreUsuario,
          pagado_por: nombreUsuario,
          created_at: new Date().toISOString(),
        };

        const existingPagoIdx = db.pagos_compras.findIndex(
          (p) => p.id === pagoTcId || (p.modalidad_pago === "COMPRA_TC" && p.folio === fac.folio)
        );
        if (existingPagoIdx !== -1) {
          db.pagos_compras[existingPagoIdx] = nuevoPagoTc;
        } else {
          db.pagos_compras.unshift(nuevoPagoTc);
        }
      } else {
        // Si cambia de COMPRA_TC a otra modalidad, retirar registro de pago TC
        db.pagos_compras = db.pagos_compras.filter(
          (p) => p.id !== pagoTcId && !(p.modalidad_pago === "COMPRA_TC" && p.folio === fac.folio)
        );
      }

      writeLocalDb(db);
    }

    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/historico-pagos");
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error cambiando estado de compra";
    return { success: false, error: msg };
  }
}

/**
 * Realiza el Neteo (total o parcial) entre una Factura de Compra (DTE 33) y una Nota de Crédito (DTE 61)
 */
export async function netearFacturaCompraAction(input: {
  facturaId: string;
  notaCreditoId: string;
  rutProveedor?: string;
  folioFactura?: number;
  montoNeteo?: number | null;
  montoManual?: number | null;
}): Promise<{
  success: boolean;
  error?: string;
  montoNeteado?: number;
  saldoRestanteFactura?: number;
}> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    if ((!input.facturaId && !(input.rutProveedor && input.folioFactura)) || !input.notaCreditoId) {
      return { success: false, error: "Factura y Nota de Crédito son requeridas." };
    }

    const requestedManual =
      input.montoNeteo && input.montoNeteo > 0
        ? input.montoNeteo
        : input.montoManual && input.montoManual > 0
        ? input.montoManual
        : null;

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();

      // 1. Buscar Factura por ID (con fallback por rut_proveedor + folio)
      let factura: FacturaCompra | null = null;
      if (input.facturaId) {
        const { data, error } = await supabase
          .from("facturas_compras")
          .select("*")
          .eq("id", input.facturaId)
          .maybeSingle();
        if (!error && data) factura = data as FacturaCompra;
      }
      if (!factura && input.rutProveedor && input.folioFactura) {
        const { data, error } = await supabase
          .from("facturas_compras")
          .select("*")
          .eq("rut_proveedor", input.rutProveedor)
          .eq("folio", input.folioFactura)
          .maybeSingle();
        if (!error && data) factura = data as FacturaCompra;
      }

      if (!factura) {
        return {
          success: false,
          error: `La factura de compra indicada no fue encontrada (ID: ${input.facturaId || "vacío"}).`,
        };
      }

      // 2. Buscar Nota de Crédito
      const { data: ncRow, error: errNc } = await supabase
        .from("facturas_compras")
        .select("*")
        .eq("id", input.notaCreditoId)
        .maybeSingle();

      if (errNc || !ncRow) {
        return { success: false, error: "La Nota de Crédito indicada no fue encontrada." };
      }

      const notaCredito = ncRow as FacturaCompra;
      if (Number(notaCredito.tipo_doc) !== 61) {
        return { success: false, error: "El documento seleccionado no es una Nota de Crédito (DTE 61)." };
      }

      if (normalizeRut(factura.rut_proveedor) !== normalizeRut(notaCredito.rut_proveedor)) {
        return {
          success: false,
          error: `El RUT del proveedor de la factura (${factura.rut_proveedor}) no coincide con el de la Nota de Crédito (${notaCredito.rut_proveedor}).`,
        };
      }

      // 3. Calcular saldos reales desde neteos_compras y pagos en Supabase
      const [{ data: neteosFacRows }, { data: neteosNcRows }, { data: pagosFacRows }] =
        await Promise.all([
          supabase
            .from("neteos_compras")
            .select("monto_neteado")
            .eq("factura_id", factura.id),
          supabase
            .from("neteos_compras")
            .select("monto_neteado")
            .eq("nota_credito_id", notaCredito.id),
          supabase
            .from("pagos_facturas_compras")
            .select("monto_pagado")
            .eq("factura_id", factura.id),
        ]);

      const yaNeteadoFactura = (neteosFacRows || []).reduce(
        (acc: number, n: { monto_neteado?: number }) => acc + Number(n.monto_neteado || 0),
        0
      );
      const yaPagadoFactura = (pagosFacRows || []).reduce(
        (acc: number, p: { monto_pagado?: number }) => acc + Number(p.monto_pagado || 0),
        0
      );
      const saldoActualFactura = Math.max(
        0,
        Math.abs(Number(factura.monto_total || 0)) - yaNeteadoFactura - yaPagadoFactura
      );
      if (saldoActualFactura <= 0) {
        return { success: false, error: "Esta factura ya no tiene saldo pendiente por pagar." };
      }

      const yaUsadoNC = (neteosNcRows || []).reduce(
        (acc: number, n: { monto_neteado?: number }) => acc + Number(n.monto_neteado || 0),
        0
      );
      const saldoDisponibleNC = Math.max(
        0,
        Math.abs(Number(notaCredito.monto_total || 0)) - yaUsadoNC
      );
      if (saldoDisponibleNC <= 0) {
        return {
          success: false,
          error: "Esta Nota de Crédito ya ha sido utilizada en su totalidad en otros neteos.",
        };
      }

      let montoAplicado = Math.min(saldoActualFactura, saldoDisponibleNC);
      if (requestedManual) {
        montoAplicado = Math.min(requestedManual, montoAplicado);
      }
      if (montoAplicado <= 0) {
        return { success: false, error: "El monto a netear debe ser mayor a $0." };
      }

      const nuevoSaldoFactura = Math.max(0, saldoActualFactura - montoAplicado);
      const nuevoSaldoNC = Math.max(0, saldoDisponibleNC - montoAplicado);
      const nowIso = new Date().toISOString();

      const { error: insErr } = await supabase.from("neteos_compras").insert({
        factura_id: factura.id,
        nota_credito_id: notaCredito.id,
        monto_neteado: montoAplicado,
        saldo_restante: nuevoSaldoFactura,
      });

      if (insErr) {
        return { success: false, error: `Error al registrar el neteo: ${insErr.message}` };
      }

      const facturaUpdatePayload: Record<string, unknown> = {
        saldo_pendiente: nuevoSaldoFactura,
        monto_saldo: nuevoSaldoFactura,
        deuda_proveedor: nuevoSaldoFactura,
        estado: nuevoSaldoFactura === 0 ? "NETEO_NC" : factura.estado,
        updated_at: nowIso,
      };
      let { error: updErr } = await supabase
        .from("facturas_compras")
        .update(facturaUpdatePayload)
        .eq("id", factura.id);

      if (updErr) {
        const fallbackPayload = {
          monto_saldo: nuevoSaldoFactura,
          estado: nuevoSaldoFactura === 0 ? "NETEO_NC" : factura.estado,
          updated_at: nowIso,
        };
        const retry = await supabase
          .from("facturas_compras")
          .update(fallbackPayload)
          .eq("id", factura.id);
        updErr = retry.error;
      }

      if (updErr) {
        return { success: false, error: `Error al actualizar saldo de factura: ${updErr.message}` };
      }

      const ncUpdatePayload: Record<string, unknown> = {
        saldo_pendiente: nuevoSaldoNC,
        monto_saldo: nuevoSaldoNC,
        updated_at: nowIso,
      };
      const { error: updNcErr } = await supabase
        .from("facturas_compras")
        .update(ncUpdatePayload)
        .eq("id", notaCredito.id);
      if (updNcErr) {
        await supabase
          .from("facturas_compras")
          .update({
            monto_saldo: nuevoSaldoNC,
            updated_at: nowIso,
          })
          .eq("id", notaCredito.id);
      }

      revalidatePath("/compras-tensacon/facturas-compras");
      revalidatePath("/compras-tensacon/compromisos");
      revalidatePath("/compras-tensacon/deuda-proveedores");
      return {
        success: true,
        montoNeteado: montoAplicado,
        saldoRestanteFactura: nuevoSaldoFactura,
      };
    }

    // Fallback local cuando Supabase no está configurado
    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.neteos_compras) db.neteos_compras = [];

    // 1. Obtener Factura
    const factura =
      db.facturas_compras.find((f) => f.id === input.facturaId) ||
      (input.rutProveedor && input.folioFactura
        ? db.facturas_compras.find(
            (f) =>
              normalizeRut(f.rut_proveedor) === normalizeRut(input.rutProveedor || "") &&
              Number(f.folio) === Number(input.folioFactura)
          )
        : undefined);
    if (!factura) {
      return {
        success: false,
        error: `La factura de compra indicada no fue encontrada (ID: ${input.facturaId || "vacío"}).`,
      };
    }

    // 2. Obtener Nota de Crédito
    const notaCredito = db.facturas_compras.find((f) => f.id === input.notaCreditoId);
    if (!notaCredito) {
      return { success: false, error: "La Nota de Crédito indicada no fue encontrada." };
    }

    if (notaCredito.tipo_doc !== 61) {
      return { success: false, error: "El documento seleccionado no es una Nota de Crédito (DTE 61)." };
    }

    // 3. Validar coincidencia de RUT Proveedor
    if (normalizeRut(factura.rut_proveedor) !== normalizeRut(notaCredito.rut_proveedor)) {
      return {
        success: false,
        error: `El RUT del proveedor de la factura (${factura.rut_proveedor}) no coincide con el de la Nota de Crédito (${notaCredito.rut_proveedor}).`,
      };
    }

    // 4. Calcular saldo pendiente de la Factura
    const neteosFactura = db.neteos_compras.filter((n) => n.factura_id === factura.id);
    const yaNeteadoFactura = neteosFactura.reduce((acc, n) => acc + Number(n.monto_neteado), 0);
    const saldoFactura = Math.max(0, factura.monto_total - yaNeteadoFactura);

    if (saldoFactura <= 0) {
      return { success: false, error: "Esta factura ya no tiene saldo pendiente por pagar." };
    }

    // 5. Calcular saldo disponible de la Nota de Crédito
    const neteosNC = db.neteos_compras.filter((n) => n.nota_credito_id === notaCredito.id);
    const yaUsadoNC = neteosNC.reduce((acc, n) => acc + Number(n.monto_neteado), 0);
    const saldoNC = Math.max(0, notaCredito.monto_total - yaUsadoNC);

    if (saldoNC <= 0) {
      return { success: false, error: "Esta Nota de Crédito ya ha sido utilizada en su totalidad en otros neteos." };
    }

    // 6. Determinar monto a netear
    let montoANetear = Math.min(saldoFactura, saldoNC);
    if (requestedManual) {
      montoANetear = Math.min(requestedManual, montoANetear);
    }

    if (montoANetear <= 0) {
      return { success: false, error: "El monto a netear debe ser mayor a $0." };
    }

    const nuevoSaldoFactura = Math.max(0, saldoFactura - montoANetear);
    const nuevoSaldoNC = Math.max(0, saldoNC - montoANetear);
    const nowLocalIso = new Date().toISOString();

    // 7. Registrar vinculación en neteos_compras
    const newNeteo: NeteoCompra = {
      id: `net-compra-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      factura_id: factura.id,
      nota_credito_id: notaCredito.id,
      monto_neteado: montoANetear,
      saldo_restante: nuevoSaldoFactura,
      factura_folio: factura.folio,
      nota_credito_folio: notaCredito.folio,
      rut_proveedor: factura.rut_proveedor,
      razon_social: factura.razon_social,
      created_at: nowLocalIso,
    };

    db.neteos_compras.unshift(newNeteo);

    // 8. Actualizar Factura y Nota de Crédito
    factura.monto_saldo = nuevoSaldoFactura;
    (factura as unknown as Record<string, unknown>).saldo_pendiente = nuevoSaldoFactura;
    factura.deuda_proveedor = nuevoSaldoFactura;
    factura.updated_at = nowLocalIso;
    if (nuevoSaldoFactura === 0) {
      factura.estado = "NETEO_NC";
    }

    notaCredito.monto_saldo = nuevoSaldoNC;
    (notaCredito as unknown as Record<string, unknown>).saldo_pendiente = nuevoSaldoNC;
    notaCredito.updated_at = nowLocalIso;

    writeLocalDb(db);

    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/deuda-proveedores");
    return {
      success: true,
      montoNeteado: montoANetear,
      saldoRestanteFactura: nuevoSaldoFactura,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al procesar el neteo de compra";
    return { success: false, error: msg };
  }
}

/**
 * Modifica manualmente la fecha de vencimiento de una factura de compras
 */
export async function editarFechaVencimientoCompraAction(
  id: string,
  nuevaFechaVencimiento: string
): Promise<{ success: boolean; error?: string }> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    if (!nuevaFechaVencimiento) {
      return { success: false, error: "Fecha de vencimiento inválida." };
    }

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      await supabase
        .from("facturas_compras")
        .update({
          fecha_vencimiento: nuevaFechaVencimiento,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
    }

    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    const idx = db.facturas_compras.findIndex((x) => x.id === id);
    if (idx !== -1) {
      db.facturas_compras[idx].fecha_vencimiento = nuevaFechaVencimiento;
      db.facturas_compras[idx].updated_at = new Date().toISOString();
      writeLocalDb(db);
    }

    revalidatePath("/compras-tensacon/facturas-compras");
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error actualizando fecha de vencimiento";
    return { success: false, error: msg };
  }
}

export interface ChequeCompraInputItem {
  numeroCheque: string;
  bancoEmisor: string;
  fechaVencimiento: string;
  montoCheque: number;
  montoCapital?: number;
  montoInteres?: number;
  observacion?: string;
}

export interface RegistrarChequesCompraInput {
  facturaId: string;
  cheques: ChequeCompraInputItem[];
  folio?: number;
  rutProveedor?: string;
}

/**
 * Registra uno o múltiples cheques de pago para una factura de compras
 * Soporta pago total (la factura pasa a estado CHEQUE) o abono parcial (se descuenta saldo y permanece en su estado actual)
 */
export async function registrarChequesCompraAction(
  input: RegistrarChequesCompraInput
): Promise<{
  success: boolean;
  error?: string;
  nuevoSaldo?: number;
  totalChequesEmitidos?: number;
}> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    if (!input.facturaId) {
      return { success: false, error: "Identificador de factura no proporcionado." };
    }
    if (!input.cheques || input.cheques.length === 0) {
      return { success: false, error: "Debe ingresar al menos un cheque." };
    }

    // Validar datos de cada cheque
    for (let i = 0; i < input.cheques.length; i++) {
      const c = input.cheques[i];
      if (!c.numeroCheque?.trim()) {
        return { success: false, error: `El cheque #${i + 1} no tiene número ingresado.` };
      }
      if (!c.bancoEmisor?.trim()) {
        return { success: false, error: `El cheque #${i + 1} (${c.numeroCheque}) no tiene banco emisor.` };
      }
      if (!c.fechaVencimiento) {
        return { success: false, error: `El cheque #${i + 1} (${c.numeroCheque}) no tiene fecha de vencimiento.` };
      }
      if (!c.montoCheque || c.montoCheque <= 0) {
        return { success: false, error: `El cheque #${i + 1} (${c.numeroCheque}) debe tener un monto mayor a $0.` };
      }
    }

    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.cheques_compras) db.cheques_compras = [];

    // 1. Localizar la factura: Primero en Supabase si está disponible, luego en LocalDB
    let factura: FacturaCompra | null = null;

    if (isServerSupabaseConfigured()) {
      try {
        const supabase = await createServerSupabaseClient();
        const { data: supaFac } = await supabase
          .from("facturas_compras")
          .select("*")
          .eq("id", input.facturaId)
          .maybeSingle();

        if (supaFac) {
          factura = supaFac as unknown as FacturaCompra;
        } else if (input.folio) {
          const { data: supaFacByFolio } = await supabase
            .from("facturas_compras")
            .select("*")
            .eq("folio", input.folio)
            .maybeSingle();

          if (supaFacByFolio) {
            factura = supaFacByFolio as unknown as FacturaCompra;
          }
        }
      } catch (err) {
        console.error("Error al buscar factura en Supabase:", err);
      }
    }

    if (!factura) {
      factura = db.facturas_compras.find((f) => f.id === input.facturaId) || null;
      if (!factura && input.folio) {
        factura = db.facturas_compras.find((f) => f.folio === input.folio) || null;
      }
    }

    if (!factura) {
      return { success: false, error: "La factura seleccionada no fue encontrada." };
    }

    const sumaCapital = input.cheques.reduce(
      (sum, c) => sum + Math.round(Number(c.montoCapital ?? c.montoCheque ?? 0)),
      0
    );
    const sumaCheques = input.cheques.reduce(
      (sum, c) =>
        sum +
        Math.round(
          Number(
            c.montoCheque ||
              Number(c.montoCapital ?? 0) + Number(c.montoInteres ?? 0)
          )
        ),
      0
    );
    const saldoActual = Number(
      factura.monto_saldo !== undefined && factura.monto_saldo !== null
        ? factura.monto_saldo
        : factura.monto_total
    );

    if (sumaCapital > saldoActual) {
      return {
        success: false,
        error: `El capital aplicado ($${sumaCapital.toLocaleString("es-CL")}) excede el saldo pendiente de la factura ($${saldoActual.toLocaleString("es-CL")}).`,
      };
    }

    // CICLO DE VIDA DE CHEQUE: Al emitir el cheque, el saldo se mantiene ACTIVO (compromiso vigente).
    // NO se reduce a cero ni se inserta en pagos hasta que el cheque sea efectivamente cobrado/pagado.
    const saldoActivo = saldoActual > 0 ? saldoActual : Number(factura.monto_total || 0);

    // Crear entidades ChequeCompra (soporta capital + intereses y reutilización de folio)
    const nuevosCheques: ChequeCompra[] = input.cheques.map((c, idx) => {
      const capital = Math.round(Number(c.montoCapital ?? c.montoCheque ?? 0));
      const interes = Math.max(0, Math.round(Number(c.montoInteres ?? 0)));
      const totalChk = Math.round(Number(c.montoCheque || capital + interes));
      return {
        id: `chk-compra-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        factura_id: factura!.id,
        numero_cheque: c.numeroCheque.trim(),
        banco_emisor: c.bancoEmisor.trim(),
        fecha_vencimiento: c.fechaVencimiento,
        monto_cheque: totalChk,
        monto_capital: capital,
        monto_interes: interes,
        estado: "EMITIDO",
        observacion: c.observacion?.trim() || null,
        created_at: new Date().toISOString(),
      };
    });

    // Actualizar localDb
    let localIdx = db.facturas_compras.findIndex((f) => f.id === factura!.id);
    if (localIdx === -1) {
      db.facturas_compras.unshift({ ...factura! });
      localIdx = 0;
    }

    db.cheques_compras.push(...nuevosCheques);

    const refNumCheque =
      input.cheques.length === 1
        ? input.cheques[0].numeroCheque.trim()
        : input.cheques.map((c) => c.numeroCheque.trim()).join(", ");
    const refBanco = input.cheques[0].bancoEmisor.trim();
    const refFechaVcto = input.cheques[0].fechaVencimiento;

    db.facturas_compras[localIdx].monto_saldo = saldoActivo;
    db.facturas_compras[localIdx].deuda_proveedor = saldoActivo;
    db.facturas_compras[localIdx].estado = "CHEQUE";
    (db.facturas_compras[localIdx] as unknown as Record<string, unknown>).modalidad_pago = "CHEQUE";
    (db.facturas_compras[localIdx] as unknown as Record<string, unknown>).modalidad = "CHEQUE";
    db.facturas_compras[localIdx].numero_cheque = refNumCheque;
    db.facturas_compras[localIdx].banco_emisor = refBanco;
    db.facturas_compras[localIdx].fecha_vencimiento_cheque = refFechaVcto;
    db.facturas_compras[localIdx].fecha_vencimiento = refFechaVcto;
    db.facturas_compras[localIdx].updated_at = new Date().toISOString();

    writeLocalDb(db);

    // Persistir en Supabase si está disponible
    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      try {
        const { error: errChk } = await supabase.from("cheques_compras").insert(
          nuevosCheques.map((c) => ({
            id: c.id,
            factura_id: c.factura_id,
            numero_cheque: c.numero_cheque,
            banco_emisor: c.banco_emisor,
            fecha_vencimiento: c.fecha_vencimiento,
            monto_cheque: c.monto_cheque,
            monto_capital: c.monto_capital ?? c.monto_cheque,
            monto_interes: c.monto_interes ?? 0,
            estado: c.estado,
            created_at: c.created_at,
          }))
        );
        if (errChk) {
          console.warn("Error al insertar en cheques_compras:", errChk.message);
        }
      } catch (errChk) {
        console.warn("Advertencia al registrar en cheques_compras:", errChk);
      }

      const updateData: Record<string, unknown> = {
        monto_saldo: saldoActivo,
        saldo_pendiente: saldoActivo,
        deuda_proveedor: saldoActivo,
        estado: "CHEQUE",
        modalidad_pago: "CHEQUE",
        modalidad: "CHEQUE",
        numero_cheque: refNumCheque,
        banco_emisor: refBanco,
        fecha_vencimiento_cheque: refFechaVcto,
        fecha_vencimiento: refFechaVcto,
        updated_at: new Date().toISOString(),
      };

      const { error: supaUpdErr } = await supabase
        .from("facturas_compras")
        .update(updateData)
        .eq("id", factura.id);

      if (supaUpdErr) {
        // Fallback sin columnas optativas
        delete updateData.modalidad;
        delete updateData.saldo_pendiente;
        delete updateData.deuda_proveedor;
        await supabase
          .from("facturas_compras")
          .update(updateData)
          .eq("id", factura.id);
      }
    }

    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/historico-pagos");

    return {
      success: true,
      nuevoSaldo: saldoActivo,
      totalChequesEmitidos: sumaCheques,
    };
  } catch (err: unknown) {
    const errorMsg =
      err instanceof Error ? err.message : "Error inesperado al emitir cheques para la factura.";
    return {
      success: false,
      error: errorMsg,
    };
  }
}

/** Alias para compatibilidad con llamadas de emisión de cheques */
export const emitirChequeCompraAction = registrarChequesCompraAction;

export interface CederLoteFactoringInput {
  facturaIds: string[];
  factoringId: string;
  factoringNombre: string;
  fechaVencimientoFactoring?: string | null;
}

/**
 * Cede 1 o más facturas en lote a un Factoring de Proveedores.
 */
export async function cederLoteAFactoringAction(
  input: CederLoteFactoringInput
): Promise<{ success: boolean; count?: number; error?: string }> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error || "Acceso denegado." };
  }

  try {
    if (!input.facturaIds || input.facturaIds.length === 0) {
      return { success: false, error: "Debe seleccionar al menos una factura." };
    }
    if (!input.factoringId || !input.factoringNombre) {
      return { success: false, error: "Debe seleccionar una entidad de Factoring." };
    }

    const nowIso = new Date().toISOString();
    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];

    for (const fid of input.facturaIds) {
      const idx = db.facturas_compras.findIndex((f) => f.id === fid);
      if (idx !== -1) {
        db.facturas_compras[idx].estado = "FACTORING";
        db.facturas_compras[idx].modalidad = "FACTORING";
        db.facturas_compras[idx].modalidad_pago = "FACTORING";
        db.facturas_compras[idx].factoring_id = input.factoringId;
        db.facturas_compras[idx].factoring_proveedor_id = input.factoringId;
        db.facturas_compras[idx].factoring_nombre = input.factoringNombre;
        if (input.fechaVencimientoFactoring) {
          db.facturas_compras[idx].fecha_vencimiento_factoring =
            input.fechaVencimientoFactoring;
          db.facturas_compras[idx].fecha_vencimiento = input.fechaVencimientoFactoring;
        }
        db.facturas_compras[idx].updated_at = nowIso;
      }
    }
    writeLocalDb(db);

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      const updatePayload: Record<string, unknown> = {
        estado: "FACTORING",
        modalidad: "FACTORING",
        modalidad_pago: "FACTORING",
        factoring_id: input.factoringId,
        factoring_nombre: input.factoringNombre,
        updated_at: nowIso,
      };
      if (input.fechaVencimientoFactoring) {
        updatePayload.fecha_vencimiento_factoring = input.fechaVencimientoFactoring;
        updatePayload.fecha_vencimiento = input.fechaVencimientoFactoring;
      }

      const { error: updErr } = await supabase
        .from("facturas_compras")
        .update(updatePayload)
        .in("id", input.facturaIds);

      if (updErr) {
        delete updatePayload.modalidad;
        delete updatePayload.factoring_nombre;
        delete updatePayload.fecha_vencimiento_factoring;
        const { error: retryErr } = await supabase
          .from("facturas_compras")
          .update(updatePayload)
          .in("id", input.facturaIds);
        if (retryErr) {
          return {
            success: false,
            error: `Error al ceder a Factoring: ${retryErr.message}`,
          };
        }
      }
    }

    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/deuda-proveedores");

    return { success: true, count: input.facturaIds.length };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error al ceder facturas a Factoring.",
    };
  }
}

export interface EmitirCanjeChequesLoteInput {
  facturas: Array<{
    facturaId: string;
    saldoPendiente?: number;
  }>;
  interesTotal: number;
  origenPrevio?: "DEUDA_PROVEEDOR" | "FACTORING";
  factoringId?: string | null;
  factoringNombre?: string | null;
  cheques: Array<{
    numeroCheque: string;
    bancoEmisor: string;
    fechaVencimiento: string;
    montoCheque: number;
    observacion?: string;
  }>;
}

/**
 * Emite un Canje Agrupado Multi-Factura -> Multi-Cheque con Interés Global (Estilo Flexline).
 * Separa capital e interés proporcionalmente por cheque y distribuye el capital en orden FIFO
 * (facturas más atrasadas primero), actualizando `cheques_compras` y `facturas_compras`.
 */
export async function emitirCanjeChequesLoteAction(
  input: EmitirCanjeChequesLoteInput
): Promise<{
  success: boolean;
  canjeLoteId?: string;
  facturasCubiertas?: number;
  facturasParciales?: number;
  totalChequesEmitidos?: number;
  error?: string;
}> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error || "Acceso denegado." };
  }

  try {
    if (!input.facturas || input.facturas.length === 0) {
      return { success: false, error: "Debe seleccionar al menos una factura para el canje." };
    }
    if (!input.cheques || input.cheques.length === 0) {
      return { success: false, error: "Debe ingresar al menos un cheque." };
    }

    for (const c of input.cheques) {
      if (!c.numeroCheque.trim()) {
        return { success: false, error: "Todos los cheques deben tener un N° de Cheque." };
      }
      if (!c.bancoEmisor.trim()) {
        return { success: false, error: "Todos los cheques deben tener un Banco / Entidad Emisora." };
      }
      if (!c.fechaVencimiento) {
        return { success: false, error: "Todos los cheques deben tener Fecha de Cobro." };
      }
      if (!c.montoCheque || Math.round(Number(c.montoCheque)) <= 0) {
        return { success: false, error: "El monto de cada cheque debe ser mayor a $0." };
      }
    }

    const interesGlobal = Math.max(0, Math.round(Number(input.interesTotal || 0)));
    const totalCheques = input.cheques.reduce(
      (sum, c) => sum + Math.round(Number(c.montoCheque || 0)),
      0
    );

    if (totalCheques < interesGlobal) {
      return {
        success: false,
        error: `El total de cheques (${formatCLP(totalCheques)}) no puede ser menor que los intereses por mora (${formatCLP(interesGlobal)}).`,
      };
    }

    const facturaIds = Array.from(new Set(input.facturas.map((f) => f.facturaId)));
    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.cheques_compras) db.cheques_compras = [];

    const hasSupa = isServerSupabaseConfigured();
    const supabase = hasSupa ? await createServerSupabaseClient() : null;

    // 1. Cargar facturas reales desde Supabase o LocalDB
    const facturasMap = new Map<string, FacturaCompra>();
    const neteadoPorFactura = new Map<string, number>();
    const pagadoPorFactura = new Map<string, number>();

    if (supabase) {
      const [{ data: supaFacs, error: errFacs }, { data: supaNeteos }, { data: supaPagos }] =
        await Promise.all([
          supabase.from("facturas_compras").select("*").in("id", facturaIds),
          supabase.from("neteos_compras").select("factura_id, monto_neteado").in("factura_id", facturaIds),
          supabase.from("pagos_facturas_compras").select("factura_id, monto_pagado").in("factura_id", facturaIds),
        ]);

      if (errFacs) {
        return { success: false, error: `Error al consultar facturas: ${errFacs.message}` };
      }

      for (const n of supaNeteos || []) {
        const fid = String((n as Record<string, unknown>).factura_id || "");
        neteadoPorFactura.set(
          fid,
          (neteadoPorFactura.get(fid) || 0) + Number((n as Record<string, unknown>).monto_neteado || 0)
        );
      }
      for (const p of supaPagos || []) {
        const fid = String((p as Record<string, unknown>).factura_id || "");
        pagadoPorFactura.set(
          fid,
          (pagadoPorFactura.get(fid) || 0) + Number((p as Record<string, unknown>).monto_pagado || 0)
        );
      }

      for (const r of (supaFacs || []) as Array<Record<string, unknown>>) {
        facturasMap.set(String(r.id), {
          id: String(r.id),
          nro: Number(r.nro || 0),
          tipo_doc: Number(r.tipo_doc || 33),
          tipo_compra: r.tipo_compra ? String(r.tipo_compra) : null,
          rut_proveedor: String(r.rut_proveedor || ""),
          razon_social: String(r.razon_social || ""),
          folio: Number(r.folio || 0),
          fecha_docto: String(r.fecha_docto || ""),
          fecha_vencimiento: String(r.fecha_vencimiento || ""),
          monto_total: Number(r.monto_total || 0),
          monto_saldo: Number(r.monto_saldo ?? r.monto_total ?? 0),
          deuda_proveedor: Number(r.deuda_proveedor ?? r.monto_saldo ?? r.monto_total ?? 0),
          estado: (r.estado as EstadoFacturaCompra) || "DEUDA_PROVEEDOR",
          created_at: String(r.created_at || new Date().toISOString()),
        });
      }
    }

    for (const fid of facturaIds) {
      if (!facturasMap.has(fid)) {
        const localFac = db.facturas_compras.find((f) => f.id === fid);
        if (localFac) {
          facturasMap.set(fid, localFac);
          const netLocal = (db.neteos_compras || [])
            .filter((n) => n.factura_id === fid)
            .reduce((s, n) => s + Number(n.monto_neteado || 0), 0);
          const pagLocal = (db.pagos_compras || [])
            .filter((p) => p.factura_id === fid)
            .reduce((s, p) => s + Number(p.monto_pagado || 0), 0);
          neteadoPorFactura.set(fid, netLocal);
          pagadoPorFactura.set(fid, pagLocal);
        }
      }
    }

    if (facturasMap.size !== facturaIds.length) {
      return {
        success: false,
        error: "Una o más facturas seleccionadas no fueron encontradas en la base de datos.",
      };
    }

    const rutsUnicos = new Set(
      Array.from(facturasMap.values()).map((f) => normalizeRut(f.rut_proveedor))
    );
    if (rutsUnicos.size > 1) {
      return {
        success: false,
        error: "Todas las facturas del canje agrupado deben pertenecer al mismo proveedor (RUT).",
      };
    }

    // 2. Preparar facturas ordenadas FIFO (vencimiento ascendente -> fecha_docto -> folio)
    const inputSaldoMap = new Map(
      input.facturas.map((f) => [f.facturaId, f.saldoPendiente])
    );

    const facturasPrep = Array.from(facturasMap.values())
      .map((fac) => {
        const yaNeteado = neteadoPorFactura.get(fac.id) || 0;
        const yaPagado = pagadoPorFactura.get(fac.id) || 0;
        const saldoDbCalculado = Math.max(
          0,
          Number(fac.monto_total || 0) - yaNeteado - yaPagado
        );
        const saldoOverride = inputSaldoMap.get(fac.id);
        const saldoPendiente =
          saldoOverride !== undefined && saldoOverride > 0
            ? Math.min(Math.round(saldoOverride), saldoDbCalculado || Math.round(saldoOverride))
            : saldoDbCalculado;
        return {
          fac,
          saldoPendiente,
          saldoRemanente: saldoPendiente,
          capitalCubierto: 0,
          foliosCheques: new Set<string>(),
          bancosCheques: new Set<string>(),
          fechasCheques: [] as string[],
        };
      })
      .filter((item) => item.saldoPendiente > 0)
      .sort((a, b) => {
        const vA = String(a.fac.fecha_vencimiento || a.fac.fecha_docto || "");
        const vB = String(b.fac.fecha_vencimiento || b.fac.fecha_docto || "");
        const cmpV = vA.localeCompare(vB);
        if (cmpV !== 0) return cmpV;
        const dCmp = String(a.fac.fecha_docto || "").localeCompare(String(b.fac.fecha_docto || ""));
        if (dCmp !== 0) return dCmp;
        return Number(a.fac.folio) - Number(b.fac.folio);
      });

    if (facturasPrep.length === 0) {
      return { success: false, error: "Las facturas seleccionadas no tienen saldo pendiente por documentar." };
    }

    const capitalTotalFacturas = facturasPrep.reduce((s, f) => s + f.saldoPendiente, 0);
    const totalOperacion = capitalTotalFacturas + interesGlobal;

    if (totalCheques > totalOperacion) {
      return {
        success: false,
        error: `El total de cheques (${formatCLP(totalCheques)}) excede el Total a Documentar (${formatCLP(totalOperacion)}). Ajuste los montos o el campo de intereses.`,
      };
    }

    // 3. Ordenar cheques por fecha de vencimiento ascendente y separar Capital / Interés proporcional
    const chequesOrdenados = [...input.cheques].sort((a, b) =>
      a.fechaVencimiento.localeCompare(b.fechaVencimiento)
    );

    let interesAcum = 0;
    const chequesPrep = chequesOrdenados.map((c, idx) => {
      const montoTotal = Math.round(Number(c.montoCheque || 0));
      const interesCheque =
        idx === chequesOrdenados.length - 1
          ? Math.max(0, interesGlobal - interesAcum)
          : Math.min(
              montoTotal,
              Math.round(interesGlobal * (montoTotal / totalCheques))
            );
      interesAcum += interesCheque;
      const capitalCheque = Math.max(0, montoTotal - interesCheque);
      return {
        numeroCheque: c.numeroCheque.trim(),
        bancoEmisor: c.bancoEmisor.trim(),
        fechaVencimiento: c.fechaVencimiento,
        observacion: c.observacion?.trim() || "",
        montoTotal,
        interesCheque,
        capitalCheque,
      };
    });

    // 4. Algoritmo FIFO de dos punteros para distribuir tramos en cheques_compras
    const canjeLoteId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const tramos: ChequeCompra[] = [];

    let fi = 0;
    let ci = 0;
    let facSalRem = facturasPrep[0].saldoRemanente;
    let chkCapRem = chequesPrep[0].capitalCheque;
    let chkIntRem = chequesPrep[0].interesCheque;

    while (fi < facturasPrep.length && ci < chequesPrep.length) {
      if (facSalRem <= 0) {
        fi++;
        if (fi < facturasPrep.length) {
          facSalRem = facturasPrep[fi].saldoRemanente;
        }
        continue;
      }
      if (chkCapRem <= 0 && chkIntRem <= 0) {
        ci++;
        if (ci < chequesPrep.length) {
          chkCapRem = chequesPrep[ci].capitalCheque;
          chkIntRem = chequesPrep[ci].interesCheque;
        }
        continue;
      }

      const fTarget = facturasPrep[fi];
      const cSource = chequesPrep[ci];
      const capTramo = Math.min(chkCapRem, facSalRem);
      const esUltimoTramoCheque = chkCapRem - capTramo <= 0;
      const intTramo = esUltimoTramoCheque
        ? chkIntRem
        : cSource.capitalCheque > 0
        ? Math.min(
            chkIntRem,
            Math.round(cSource.interesCheque * (capTramo / cSource.capitalCheque))
          )
        : 0;
      const montoTramo = capTramo + intTramo;

      tramos.push({
        id: crypto.randomUUID(),
        factura_id: fTarget.fac.id,
        canje_lote_id: canjeLoteId,
        numero_cheque: cSource.numeroCheque,
        banco_emisor: cSource.bancoEmisor,
        fecha_vencimiento: cSource.fechaVencimiento,
        monto_capital: capTramo,
        monto_interes: intTramo,
        monto_cheque: montoTramo,
        origen_previo: input.origenPrevio || null,
        factoring_id: input.factoringId || fTarget.fac.factoring_id || null,
        factoring_nombre:
          input.factoringNombre || fTarget.fac.factoring_nombre || null,
        estado: "EMITIDO",
        observacion: `[LOTE:${canjeLoteId}]${input.origenPrevio ? `[ORIG:${input.origenPrevio}]` : ""}${input.factoringNombre ? `[FACT:${input.factoringNombre}]` : ""}${cSource.observacion ? ` ${cSource.observacion}` : ""}`,
        created_at: nowIso,
      });

      chkCapRem -= capTramo;
      chkIntRem -= intTramo;
      facSalRem -= capTramo;
      fTarget.saldoRemanente = facSalRem;
      fTarget.capitalCubierto += capTramo;
      fTarget.foliosCheques.add(cSource.numeroCheque);
      fTarget.bancosCheques.add(cSource.bancoEmisor);
      fTarget.fechasCheques.push(cSource.fechaVencimiento);
    }

    // 5. Persistir en cheques_compras y facturas_compras (Supabase + LocalDB)
    db.cheques_compras.push(...tramos);

    let facturasCubiertas = 0;
    let facturasParciales = 0;

    for (const item of facturasPrep) {
      if (item.capitalCubierto <= 0) continue;
      const cubiertaTotal = item.saldoRemanente <= 0;
      if (cubiertaTotal) facturasCubiertas++;
      else facturasParciales++;

      const foliosStr = Array.from(item.foliosCheques).join(", ");
      const bancoStr = Array.from(item.bancosCheques)[0] || chequesPrep[0].bancoEmisor;
      const minFechaVcto = [...item.fechasCheques].sort()[0] || chequesPrep[0].fechaVencimiento;
      const nuevoEstado: EstadoFacturaCompra = cubiertaTotal ? "CHEQUE" : "DEUDA_PROVEEDOR";
      const nuevoSaldoDb = cubiertaTotal ? item.saldoPendiente : item.saldoRemanente;

      let localIdx = db.facturas_compras.findIndex((f) => f.id === item.fac.id);
      if (localIdx === -1) {
        db.facturas_compras.unshift({ ...item.fac });
        localIdx = 0;
      }
      const targetLocal = db.facturas_compras[localIdx];
      const origenPrevioFac =
        input.origenPrevio ||
        (item.fac.estado === "FACTORING" ? "FACTORING" : "DEUDA_PROVEEDOR");
      const factoringIdFinal = input.factoringId || item.fac.factoring_id || null;
      const factoringNombreFinal =
        input.factoringNombre || item.fac.factoring_nombre || null;

      targetLocal.estado = nuevoEstado;
      targetLocal.modalidad = nuevoEstado;
      targetLocal.modalidad_pago = nuevoEstado;
      targetLocal.origen_previo = origenPrevioFac;
      targetLocal.canje_lote_id = canjeLoteId;
      if (factoringIdFinal) {
        targetLocal.factoring_id = factoringIdFinal;
        targetLocal.factoring_proveedor_id = factoringIdFinal;
      }
      if (factoringNombreFinal) {
        targetLocal.factoring_nombre = factoringNombreFinal;
      }
      targetLocal.monto_saldo = nuevoSaldoDb;
      (targetLocal as unknown as Record<string, unknown>).saldo_pendiente = nuevoSaldoDb;
      targetLocal.deuda_proveedor = nuevoSaldoDb;
      targetLocal.numero_cheque = foliosStr || null;
      targetLocal.banco_emisor = bancoStr;
      targetLocal.fecha_vencimiento_cheque = cubiertaTotal ? minFechaVcto : null;
      if (cubiertaTotal) {
        targetLocal.fecha_vencimiento = minFechaVcto;
      }
      targetLocal.updated_at = nowIso;
    }

    writeLocalDb(db);

    if (supabase) {
      const supaRowsFull = tramos.map((t) => ({
        id: t.id,
        factura_id: t.factura_id,
        canje_lote_id: t.canje_lote_id,
        numero_cheque: t.numero_cheque,
        banco_emisor: t.banco_emisor,
        fecha_vencimiento: t.fecha_vencimiento,
        monto_cheque: t.monto_cheque,
        monto_capital: t.monto_capital ?? t.monto_cheque,
        monto_interes: t.monto_interes ?? 0,
        origen_previo: t.origen_previo ?? null,
        factoring_id: t.factoring_id ?? null,
        factoring_nombre: t.factoring_nombre ?? null,
        estado: t.estado,
        observacion: t.observacion ?? null,
        created_at: t.created_at,
      }));

      const { error: errIns } = await supabase.from("cheques_compras").insert(supaRowsFull);
      if (errIns) {
        // Fallback si aún no se ha aplicado la columna canje_lote_id en Supabase
        const supaRowsCompat = tramos.map((t) => ({
          id: t.id,
          factura_id: t.factura_id,
          numero_cheque: t.numero_cheque,
          banco_emisor: t.banco_emisor,
          fecha_vencimiento: t.fecha_vencimiento,
          monto_cheque: t.monto_cheque,
          monto_capital: t.monto_capital ?? t.monto_cheque,
          monto_interes: t.monto_interes ?? 0,
          estado: t.estado,
          observacion: t.observacion ?? null,
          created_at: t.created_at,
        }));
        const { error: errCompat } = await supabase
          .from("cheques_compras")
          .insert(supaRowsCompat);
        if (errCompat) {
          return {
            success: false,
            error: `Error al registrar cheques en lote: ${errCompat.message}`,
          };
        }
      }

      for (const item of facturasPrep) {
        if (item.capitalCubierto <= 0) continue;
        const cubiertaTotal = item.saldoRemanente <= 0;
        const foliosStr = Array.from(item.foliosCheques).join(", ");
        const bancoStr = Array.from(item.bancosCheques)[0] || chequesPrep[0].bancoEmisor;
        const minFechaVcto = [...item.fechasCheques].sort()[0] || chequesPrep[0].fechaVencimiento;
        const nuevoEstado: EstadoFacturaCompra = cubiertaTotal ? "CHEQUE" : "DEUDA_PROVEEDOR";
        const nuevoSaldoDb = cubiertaTotal ? item.saldoPendiente : item.saldoRemanente;

        const origenPrevioFac =
          input.origenPrevio ||
          (item.fac.estado === "FACTORING" ? "FACTORING" : "DEUDA_PROVEEDOR");
        const factoringIdFinal = input.factoringId || item.fac.factoring_id || null;
        const factoringNombreFinal =
          input.factoringNombre || item.fac.factoring_nombre || null;

        const updatePayload: Record<string, unknown> = {
          estado: nuevoEstado,
          modalidad: nuevoEstado,
          modalidad_pago: nuevoEstado,
          origen_previo: origenPrevioFac,
          canje_lote_id: canjeLoteId,
          monto_saldo: nuevoSaldoDb,
          saldo_pendiente: nuevoSaldoDb,
          deuda_proveedor: nuevoSaldoDb,
          numero_cheque: foliosStr || null,
          banco_emisor: bancoStr,
          fecha_vencimiento_cheque: cubiertaTotal ? minFechaVcto : null,
          updated_at: nowIso,
        };
        if (factoringIdFinal) updatePayload.factoring_id = factoringIdFinal;
        if (factoringNombreFinal) updatePayload.factoring_nombre = factoringNombreFinal;
        if (cubiertaTotal) {
          updatePayload.fecha_vencimiento = minFechaVcto;
        }

        const { error: updErr } = await supabase
          .from("facturas_compras")
          .update(updatePayload)
          .eq("id", item.fac.id);

        if (updErr) {
          delete updatePayload.modalidad;
          delete updatePayload.saldo_pendiente;
          delete updatePayload.deuda_proveedor;
          delete updatePayload.origen_previo;
          delete updatePayload.canje_lote_id;
          delete updatePayload.factoring_nombre;
          await supabase
            .from("facturas_compras")
            .update(updatePayload)
            .eq("id", item.fac.id);
        }
      }
    }

    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/deuda-proveedores");

    return {
      success: true,
      canjeLoteId,
      facturasCubiertas,
      facturasParciales,
      totalChequesEmitidos: totalCheques,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : "Error inesperado al emitir el canje agrupado con cheques.",
    };
  }
}

export async function revalidateComprasRoutesAction(): Promise<void> {
  revalidatePath("/compras-tensacon/facturas-compras");
  revalidatePath("/compras-tensacon/historico-pagos");
  revalidatePath("/compras-tensacon/compromisos");
}

/**
 * Paga / cobra un cheque físico individual (consolidando todos sus tramos multi-factura).
 * Marca sus tramos como COBRADO, registra 1 egreso consolidado en pagos_facturas_compras/pagos_compras,
 * y marca como PAGADA sólo las facturas cuyos cheques asociados ya estén todos cobrados.
 */
export async function pagarChequeIndividualAction(params: {
  chequeIds?: string[];
  facturaIds?: string[];
  numeroCheque: string;
  bancoEmisor: string;
  fechaVencimiento: string;
  canjeLoteId?: string | null;
  fechaPagoReal: string;
  observacion?: string | null;
}): Promise<{ success: boolean; montoPagado?: number; error?: string }> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error || "Acceso denegado." };
  }

  try {
    const nowIso = new Date().toISOString();
    const usuarioSesion = auth.session?.nombre || auth.session?.usuario || "Sistema";
    const db = readLocalDb();
    if (!db.cheques_compras) db.cheques_compras = [];
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.pagos_compras) db.pagos_compras = [];

    const hasSupa = isServerSupabaseConfigured();
    const supabase = hasSupa ? await createServerSupabaseClient() : null;

    let tramosTarget: ChequeCompra[] = [];

    const numeroChequeLimpio = String(params.numeroCheque || "").trim();

    if (supabase) {
      if (params.chequeIds && params.chequeIds.length > 0) {
        const { data: supaByIds } = await supabase
          .from("cheques_compras")
          .select("*")
          .in("id", params.chequeIds);
        if (supaByIds && supaByIds.length > 0) {
          tramosTarget = (supaByIds as ChequeCompra[]).filter((c) =>
            ["EMITIDO", "PENDIENTE"].includes(
              String(c.estado || "EMITIDO").trim().toUpperCase()
            )
          );
        }
      }

      // Respaldo en vivo por numero_cheque sin exigir coincidencia estricta de banco_emisor
      if (tramosTarget.length === 0 && numeroChequeLimpio) {
        const { data: supaByNum } = await supabase
          .from("cheques_compras")
          .select("*")
          .eq("numero_cheque", numeroChequeLimpio);
        if (supaByNum && supaByNum.length > 0) {
          tramosTarget = (supaByNum as ChequeCompra[]).filter((c) =>
            ["EMITIDO", "PENDIENTE"].includes(
              String(c.estado || "EMITIDO").trim().toUpperCase()
            )
          );
        }
      }
    }

    if (tramosTarget.length === 0) {
      tramosTarget = db.cheques_compras.filter((c) => {
        const est = String(c.estado || "EMITIDO").trim().toUpperCase();
        if (est !== "EMITIDO" && est !== "PENDIENTE") return false;
        if (params.chequeIds && params.chequeIds.length > 0) {
          return params.chequeIds.includes(c.id);
        }
        return String(c.numero_cheque || "").trim() === numeroChequeLimpio;
      });
    }

    // Fallback final para facturas legacy en estado CHEQUE sin filas activas en cheques_compras
    let isLegacySinTramos = false;
    if (tramosTarget.length === 0) {
      let legacyFacturas: FacturaCompra[] = [];
      if (supabase) {
        if (params.facturaIds && params.facturaIds.length > 0) {
          const { data: supaFacById } = await supabase
            .from("facturas_compras")
            .select("*")
            .in("id", params.facturaIds);
          if (supaFacById) legacyFacturas = supaFacById as FacturaCompra[];
        } else if (numeroChequeLimpio) {
          const { data: supaFacByNum } = await supabase
            .from("facturas_compras")
            .select("*")
            .eq("numero_cheque", numeroChequeLimpio)
            .in("estado", ["CHEQUE", "PENDIENTE"]);
          if (supaFacByNum) legacyFacturas = supaFacByNum as FacturaCompra[];
        }
      }
      if (legacyFacturas.length === 0) {
        legacyFacturas = db.facturas_compras.filter((f) => {
          if (params.facturaIds && params.facturaIds.length > 0) {
            return params.facturaIds.includes(f.id);
          }
          return (
            numeroChequeLimpio &&
            String(f.numero_cheque || "").trim() === numeroChequeLimpio &&
            (f.estado === "CHEQUE" || f.modalidad_pago === "CHEQUE")
          );
        });
      }

      if (legacyFacturas.length > 0) {
        isLegacySinTramos = true;
        tramosTarget = legacyFacturas.map((f) => {
          const monto = Math.round(
            Number(f.saldo_pendiente ?? f.monto_saldo ?? f.monto_total ?? 0)
          );
          return {
            id: "",
            factura_id: f.id,
            numero_cheque: numeroChequeLimpio || String(f.numero_cheque || ""),
            banco_emisor: f.banco_emisor || params.bancoEmisor || "",
            fecha_vencimiento:
              f.fecha_vencimiento_cheque || params.fechaVencimiento || nowIso.slice(0, 10),
            monto_capital: monto,
            monto_interes: 0,
            monto_cheque: monto,
            estado: "EMITIDO",
            factoring_nombre: f.factoring_nombre || null,
            created_at: f.created_at || nowIso,
          } as ChequeCompra;
        });
      }
    }

    if (tramosTarget.length === 0) {
      return { success: false, error: "No se encontraron tramos activos para este cheque." };
    }

    const sumaCapital = tramosTarget.reduce(
      (s, t) => s + Math.round(Number(t.monto_capital ?? t.monto_cheque ?? 0)),
      0
    );
    const sumaInteres = tramosTarget.reduce(
      (s, t) => s + Math.round(Number(t.monto_interes ?? 0)),
      0
    );
    const montoTotalCheque = tramosTarget.reduce(
      (s, t) => s + Math.round(Number(t.monto_cheque || 0)),
      0
    );

    const targetIds = isLegacySinTramos
      ? []
      : tramosTarget.map((t) => t.id).filter(Boolean);
    const affectedFacturaIds = Array.from(new Set(tramosTarget.map((t) => t.factura_id)));

    // Obtener metadata de facturas involucradas (folios, proveedor, factoring)
    const facturasMap = new Map<string, FacturaCompra>();
    if (supabase) {
      const { data: supaFacs } = await supabase
        .from("facturas_compras")
        .select("*")
        .in("id", affectedFacturaIds);
      for (const f of (supaFacs || []) as Array<Record<string, unknown>>) {
        facturasMap.set(String(f.id), f as unknown as FacturaCompra);
      }
    }
    for (const fid of affectedFacturaIds) {
      if (!facturasMap.has(fid)) {
        const localF = db.facturas_compras.find((f) => f.id === fid);
        if (localF) facturasMap.set(fid, localF);
      }
    }

    const primaryFac = facturasMap.get(affectedFacturaIds[0]);
    const foliosAsociados = affectedFacturaIds
      .map((fid) => facturasMap.get(fid)?.folio)
      .filter((f): f is number => Boolean(f))
      .sort((a, b) => a - b);
    const razonSocialProveedor = primaryFac?.razon_social || "Proveedor";
    const rutProveedor = primaryFac?.rut_proveedor || "";

    const extractFactoringFromObs = (obs?: string | null): string | null => {
      const m = String(obs || "").match(/\[FACT:([^\]]+)\]/);
      return m ? m[1] : null;
    };
    const factoringNombre =
      tramosTarget.find((t) => t.factoring_nombre)?.factoring_nombre ||
      tramosTarget.map((t) => extractFactoringFromObs(t.observacion)).find(Boolean) ||
      primaryFac?.factoring_nombre ||
      null;

    const beneficiarioPago = factoringNombre || razonSocialProveedor;
    const obsPago =
      params.observacion?.trim() ||
      `Pago a ${
        factoringNombre
          ? `${factoringNombre} (Factoring · Orig: ${razonSocialProveedor})`
          : razonSocialProveedor
      } — FAC #${foliosAsociados.join(", #")}${
        sumaInteres > 0
          ? ` (Cap: ${formatCLP(sumaCapital)} + Int: ${formatCLP(sumaInteres)})`
          : ""
      }`;

    // 1. Marcar tramos en cheques_compras como COBRADO
    for (const c of db.cheques_compras) {
      if (targetIds.includes(c.id)) {
        c.estado = "COBRADO";
        c.fecha_pago_real = params.fechaPagoReal;
        c.pagado_por = usuarioSesion;
        c.updated_at = nowIso;
      }
    }

    // Construir detalle consolidado por factura cubierta
    const detalleMap = new Map<
      string,
      { folio: number; factura_id: string; monto_capital: number; monto_interes: number; monto_total: number }
    >();
    for (const t of tramosTarget) {
      const fObj = facturasMap.get(t.factura_id);
      const folioNum = Number(fObj?.folio || 0);
      const cap = Math.round(Number(t.monto_capital ?? t.monto_cheque ?? 0));
      const intr = Math.round(Number(t.monto_interes ?? 0));
      const tot = Math.round(Number(t.monto_cheque || cap + intr));
      const prev = detalleMap.get(t.factura_id);
      if (prev) {
        prev.monto_capital += cap;
        prev.monto_interes += intr;
        prev.monto_total += tot;
      } else {
        detalleMap.set(t.factura_id, {
          folio: folioNum,
          factura_id: t.factura_id,
          monto_capital: cap,
          monto_interes: intr,
          monto_total: tot,
        });
      }
    }
    const facturasDetalle = Array.from(detalleMap.values()).sort(
      (a, b) => b.folio - a.folio
    );
    const foliosAsociadosStr = foliosAsociados.join(", ");

    const pagoId = crypto.randomUUID();
    const compRef = `Cheque #${params.numeroCheque} (${params.bancoEmisor})`;

    if (supabase) {
      let dupRows: Array<Record<string, unknown>> | null = null;
      const dupOr = await supabase
        .from("pagos_facturas_compras")
        .select("*")
        .or(`comprobante_ref.eq.${compRef},numero_cheque.eq.${numeroChequeLimpio}`)
        .limit(5);
      if (!dupOr.error && dupOr.data) {
        dupRows = dupOr.data as Array<Record<string, unknown>>;
      } else {
        const dupRef = await supabase
          .from("pagos_facturas_compras")
          .select("*")
          .eq("comprobante_ref", compRef)
          .limit(5);
        if (dupRef.data) dupRows = dupRef.data as Array<Record<string, unknown>>;
      }

      let skipInsertPago = false;
      if (dupRows && dupRows.length > 0) {
        if (targetIds.length === 0 && affectedFacturaIds.length === 0) {
          return { success: false, error: `Ya existe un pago registrado para ${compRef}.` };
        }

        const existingPago = dupRows[0];
        const existingFacIds = new Set<string>(
          [
            existingPago.factura_id,
            ...(Array.isArray(existingPago.facturas_ids)
              ? existingPago.facturas_ids
              : []),
          ]
            .filter(Boolean)
            .map(String)
        );
        const existingFolios = new Set<string>(
          String(existingPago.folios_asociados || "")
            .split(",")
            .map((s) => s.trim().replace(/^#/, ""))
            .filter(Boolean)
        );
        const obsMatch = String(existingPago.observacion || "").match(/#\d+/g);
        if (obsMatch) {
          for (const m of obsMatch) existingFolios.add(m.replace("#", ""));
        }

        const nuevasDetalles = facturasDetalle.filter(
          (d) =>
            !existingFacIds.has(d.factura_id) &&
            !existingFolios.has(String(d.folio))
        );

        if (nuevasDetalles.length === 0) {
          skipInsertPago = true;
        } else {
          const montoNuevo = nuevasDetalles.reduce((s, d) => s + d.monto_total, 0);
          const capNuevo = nuevasDetalles.reduce((s, d) => s + d.monto_capital, 0);
          const intNuevo = nuevasDetalles.reduce((s, d) => s + d.monto_interes, 0);

          const mergedIds = Array.from(
            new Set([...Array.from(existingFacIds), ...affectedFacturaIds])
          );
          const mergedFolios = Array.from(
            new Set([
              ...Array.from(existingFolios),
              ...foliosAsociados.map((f) => String(f)),
            ])
          );
          const prevDetalle = Array.isArray(existingPago.facturas_detalle)
            ? (existingPago.facturas_detalle as Array<Record<string, unknown>>)
            : [];
          const mergedDetalle = [...prevDetalle, ...nuevasDetalles];

          const updPagoFull: Record<string, unknown> = {
            facturas_ids: mergedIds,
            folios_asociados: mergedFolios.join(", "),
            facturas_detalle: mergedDetalle,
            monto_pago: Math.round(Number(existingPago.monto_pago || 0)) + montoNuevo,
            monto_capital:
              Math.round(Number(existingPago.monto_capital || 0)) + capNuevo,
            monto_interes:
              Math.round(Number(existingPago.monto_interes || 0)) + intNuevo,
            observacion: `Cheque #${numeroChequeLimpio} cobrado — ${mergedFolios.length} factura(s): FAC #${mergedFolios.join(", #")}`,
          };

          const { error: updErr } = await supabase
            .from("pagos_facturas_compras")
            .update(updPagoFull)
            .eq("id", String(existingPago.id));

          if (updErr) {
            const { error: updMinErr } = await supabase
              .from("pagos_facturas_compras")
              .update({
                monto_pago: updPagoFull.monto_pago,
                observacion: updPagoFull.observacion,
              })
              .eq("id", String(existingPago.id));
            if (updMinErr) {
              return {
                success: false,
                error: `No se pudo actualizar el pago histórico existente: ${updMinErr.message}`,
              };
            }
          }
          skipInsertPago = true;
        }
      }

      const pagoSupaPayload: Record<string, unknown> = {
        id: pagoId,
        factura_id: primaryFac?.id || affectedFacturaIds[0],
        facturas_ids: affectedFacturaIds,
        folios_asociados: foliosAsociadosStr,
        facturas_detalle: facturasDetalle,
        monto_pago: montoTotalCheque,
        monto_capital: sumaCapital,
        monto_interes: sumaInteres,
        fecha_pago: params.fechaPagoReal,
        modalidad: "CHEQUE",
        numero_cheque: params.numeroCheque,
        banco_emisor: params.bancoEmisor,
        beneficiario_pago: beneficiarioPago,
        comprobante_ref: compRef,
        observacion: obsPago,
        usuario_nombre: usuarioSesion,
        pagado_por: usuarioSesion,
        created_at: nowIso,
      };
      if (!skipInsertPago) {
        const { error: errPagoFac } = await supabase
          .from("pagos_facturas_compras")
          .insert(pagoSupaPayload);
        if (errPagoFac) {
          const pagoSupaMinimal = {
            id: pagoId,
            factura_id: primaryFac?.id || affectedFacturaIds[0],
            monto_pago: montoTotalCheque,
            fecha_pago: params.fechaPagoReal,
            modalidad: "CHEQUE",
            comprobante_ref: compRef,
            observacion: obsPago,
            created_at: nowIso,
          };
          const { error: errMin } = await supabase
            .from("pagos_facturas_compras")
            .insert(pagoSupaMinimal);
          if (errMin) {
            return {
              success: false,
              error: `No se pudo registrar el pago en histórico: ${errMin.message}`,
            };
          }
        }
      }

      if (targetIds.length > 0) {
        const { error: updChkErr } = await supabase
          .from("cheques_compras")
          .update({
            estado: "COBRADO",
            fecha_pago_real: params.fechaPagoReal,
            pagado_por: usuarioSesion,
            updated_at: nowIso,
          })
          .in("id", targetIds);

        if (updChkErr) {
          await supabase
            .from("cheques_compras")
            .update({
              estado: "COBRADO",
              updated_at: nowIso,
            })
            .in("id", targetIds);
        }
      }

      if (numeroChequeLimpio) {
        const { error: updChkNumErr } = await supabase
          .from("cheques_compras")
          .update({
            estado: "COBRADO",
            fecha_pago_real: params.fechaPagoReal,
            pagado_por: usuarioSesion,
            updated_at: nowIso,
          })
          .eq("numero_cheque", numeroChequeLimpio)
          .in("estado", ["EMITIDO", "PENDIENTE"]);

        if (updChkNumErr) {
          await supabase
            .from("cheques_compras")
            .update({
              estado: "COBRADO",
              updated_at: nowIso,
            })
            .eq("numero_cheque", numeroChequeLimpio)
            .in("estado", ["EMITIDO", "PENDIENTE"]);
        }
      }
    }

    // Marcar tramos locales como COBRADO y guardar pago local
    for (const c of db.cheques_compras) {
      if (targetIds.includes(c.id)) {
        c.estado = "COBRADO";
        c.fecha_pago_real = params.fechaPagoReal;
        c.pagado_por = usuarioSesion;
        c.updated_at = nowIso;
      }
    }

    const nuevoPagoLocal: PagoCompraHistorico = {
      id: pagoId,
      factura_id: primaryFac?.id,
      facturas_ids: affectedFacturaIds,
      folios_asociados: foliosAsociadosStr,
      facturas_detalle: facturasDetalle,
      numero_cheque: params.numeroCheque,
      rut_proveedor: rutProveedor,
      razon_social: factoringNombre
        ? `${factoringNombre} (Orig: ${razonSocialProveedor})`
        : razonSocialProveedor,
      folio: primaryFac?.folio || 0,
      tipo_doc: primaryFac?.tipo_doc || 33,
      modalidad_pago: "CHEQUE",
      monto_pagado: montoTotalCheque,
      fecha_real_pago: params.fechaPagoReal,
      observacion: obsPago,
      comprobante_ref: compRef,
      pagado_por: usuarioSesion,
      usuario_nombre: usuarioSesion,
      created_at: nowIso,
    };
    db.pagos_compras.unshift(nuevoPagoLocal);

    // 3. Verificar por cada factura si le quedan cheques pendientes
    for (const fid of affectedFacturaIds) {
      let remainingPending: ChequeCompra[] = [];
      if (supabase) {
        const { data: remRows } = await supabase
          .from("cheques_compras")
          .select("*")
          .eq("factura_id", fid)
          .in("estado", ["EMITIDO", "PENDIENTE"]);
        remainingPending = (remRows || []) as ChequeCompra[];
      } else {
        remainingPending = db.cheques_compras.filter(
          (c) =>
            c.factura_id === fid &&
            (c.estado === "EMITIDO" || (c.estado as string) === "PENDIENTE")
        );
      }

      const localIdx = db.facturas_compras.findIndex((f) => f.id === fid);
      if (remainingPending.length === 0) {
        if (localIdx !== -1) {
          db.facturas_compras[localIdx].estado = "PAGADA";
          db.facturas_compras[localIdx].monto_saldo = 0;
          (db.facturas_compras[localIdx] as unknown as Record<string, unknown>).saldo_pendiente = 0;
          db.facturas_compras[localIdx].deuda_proveedor = 0;
          db.facturas_compras[localIdx].pagado_por = usuarioSesion;
          db.facturas_compras[localIdx].updated_at = nowIso;
        }
        if (supabase) {
          await supabase
            .from("facturas_compras")
            .update({
              estado: "PAGADA",
              saldo_pendiente: 0,
              monto_saldo: 0,
              deuda_proveedor: 0,
              pagado_por: usuarioSesion,
              updated_at: nowIso,
            })
            .eq("id", fid);
        }
      } else {
        const nextFecha = remainingPending
          .map((c) => c.fecha_vencimiento)
          .sort()[0];
        const saldoPendienteRestante = remainingPending.reduce(
          (s, c) => s + Math.round(Number(c.monto_capital ?? c.monto_cheque ?? 0)),
          0
        );
        if (localIdx !== -1 && nextFecha) {
          db.facturas_compras[localIdx].monto_saldo = saldoPendienteRestante;
          (db.facturas_compras[localIdx] as unknown as Record<string, unknown>).saldo_pendiente =
            saldoPendienteRestante;
          db.facturas_compras[localIdx].fecha_vencimiento_cheque = nextFecha;
          db.facturas_compras[localIdx].fecha_vencimiento = nextFecha;
          db.facturas_compras[localIdx].updated_at = nowIso;
        }
        if (supabase && nextFecha) {
          await supabase
            .from("facturas_compras")
            .update({
              saldo_pendiente: saldoPendienteRestante,
              monto_saldo: saldoPendienteRestante,
              fecha_vencimiento_cheque: nextFecha,
              fecha_vencimiento: nextFecha,
              updated_at: nowIso,
            })
            .eq("id", fid);
        }
      }
    }

    writeLocalDb(db);
    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/historico-pagos");
    revalidatePath("/compras-tensacon/deuda-proveedores");

    return { success: true, montoPagado: montoTotalCheque };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error al pagar el cheque individual.",
    };
  }
}

/**
 * Prorroga exclusivamente un cheque físico específico sin alterar las fechas de los demás cheques del lote.
 */
export async function prorrogarChequeIndividualAction(params: {
  chequeIds?: string[];
  numeroCheque: string;
  bancoEmisor: string;
  fechaVencimientoActual: string;
  nuevaFechaVencimiento: string;
  observacion?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error || "Acceso denegado." };
  }

  try {
    if (!params.nuevaFechaVencimiento) {
      return { success: false, error: "Debe indicar la nueva fecha de cobro." };
    }

    const nowIso = new Date().toISOString();
    const db = readLocalDb();
    if (!db.cheques_compras) db.cheques_compras = [];

    const affectedFacturaIds = new Set<string>();
    for (const c of db.cheques_compras) {
      const match =
        params.chequeIds && params.chequeIds.length > 0
          ? params.chequeIds.includes(c.id)
          : c.numero_cheque.trim() === params.numeroCheque.trim() &&
            c.banco_emisor.trim() === params.bancoEmisor.trim() &&
            c.fecha_vencimiento.slice(0, 10) === params.fechaVencimientoActual.slice(0, 10);
      if (match) {
        c.fecha_vencimiento = params.nuevaFechaVencimiento;
        if (params.observacion) c.observacion = params.observacion;
        c.updated_at = nowIso;
        affectedFacturaIds.add(c.factura_id);
      }
    }

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      let query = supabase
        .from("cheques_compras")
        .update({
          fecha_vencimiento: params.nuevaFechaVencimiento,
          updated_at: nowIso,
        });
      if (params.chequeIds && params.chequeIds.length > 0) {
        query = query.in("id", params.chequeIds);
      } else {
        query = query
          .eq("numero_cheque", params.numeroCheque)
          .eq("banco_emisor", params.bancoEmisor)
          .eq("fecha_vencimiento", params.fechaVencimientoActual);
      }
      const { error: errUpd } = await query.select("factura_id");
      if (errUpd) {
        return { success: false, error: `Error al prorrogar cheque: ${errUpd.message}` };
      }
    }

    writeLocalDb(db);
    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error al prorrogar el cheque.",
    };
  }
}

/**
 * Reversa un cheque emitido (exclusivo perfil ADMINISTRADOR):
 * Elimina el cheque de cheques_compras y restaura la factura a Factoring o Facturas Pendientes / Cartera.
 */
export async function reversarChequeCompraAction(params: {
  facturaId: string;
  chequeId?: string | null;
  chequeIds?: string[];
  reversarLote?: boolean;
  destinoReversa?: "FACTORING" | "CARTERA";
}): Promise<{ success: boolean; facturasRestauradas?: number; error?: string }> {
  try {
    await assertIsAdmin();
  } catch {
    return {
      success: false,
      error: "Acceso denegado: solo el perfil ADMINISTRADOR puede reversar cheques emitidos.",
    };
  }

  try {
    if (!params.facturaId) {
      return { success: false, error: "ID de factura no proporcionado." };
    }

    const nowIso = new Date().toISOString();
    const db = readLocalDb();
    if (!db.cheques_compras) db.cheques_compras = [];
    if (!db.facturas_compras) db.facturas_compras = [];

    const extractLoteId = (c: ChequeCompra): string | null => {
      if (c.canje_lote_id) return String(c.canje_lote_id);
      const match = String(c.observacion || "").match(/\[LOTE:([^\]]+)\]/);
      return match ? match[1] : null;
    };

    const affectedFacturaIds = new Set<string>([params.facturaId]);
    const chequesAEliminarIds = new Set<string>();

    // Identificar cheques y facturas vinculadas si se solicita reversarLote
    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();

      if (params.reversarLote) {
        const { data: facCheques } = await supabase
          .from("cheques_compras")
          .select("*")
          .eq("factura_id", params.facturaId);

        const seedCheques = (facCheques || []) as ChequeCompra[];
        const targetCheques = params.chequeId
          ? seedCheques.filter((c) => c.id === params.chequeId)
          : seedCheques;

        const loteIds = Array.from(
          new Set(targetCheques.map(extractLoteId).filter(Boolean) as string[])
        );
        const folios = Array.from(
          new Set(targetCheques.map((c) => String(c.numero_cheque || "").trim()).filter(Boolean))
        );

        let relacionados: ChequeCompra[] = [];
        if (loteIds.length > 0) {
          const { data: byLote } = await supabase
            .from("cheques_compras")
            .select("*")
            .in("canje_lote_id", loteIds);
          if (byLote && byLote.length > 0) {
            relacionados = byLote as ChequeCompra[];
          }
        }
        if (relacionados.length === 0 && folios.length > 0) {
          const { data: byFolio } = await supabase
            .from("cheques_compras")
            .select("*")
            .in("numero_cheque", folios);
          if (byFolio && byFolio.length > 0) {
            // Filtrar por el mismo RUT de proveedor para evitar colisiones entre proveedores distintos
            const { data: seedFac } = await supabase
              .from("facturas_compras")
              .select("rut_proveedor")
              .eq("id", params.facturaId)
              .maybeSingle();
            const seedRut = seedFac
              ? normalizeRut(String((seedFac as Record<string, unknown>).rut_proveedor || ""))
              : "";
            const relFacIds = Array.from(
              new Set((byFolio as ChequeCompra[]).map((c) => c.factura_id))
            );
            const { data: relFacs } = await supabase
              .from("facturas_compras")
              .select("id, rut_proveedor")
              .in("id", relFacIds);
            const validFacIds = new Set(
              ((relFacs || []) as Array<Record<string, unknown>>)
                .filter(
                  (rf) =>
                    !seedRut ||
                    normalizeRut(String(rf.rut_proveedor || "")) === seedRut
                )
                .map((rf) => String(rf.id))
            );
            relacionados = (byFolio as ChequeCompra[]).filter((c) =>
              validFacIds.has(c.factura_id)
            );
          }
        }

        for (const rc of relacionados) {
          chequesAEliminarIds.add(rc.id);
          affectedFacturaIds.add(rc.factura_id);
        }
      }

      if (params.chequeIds && params.chequeIds.length > 0 && !params.reversarLote) {
        const { data: targetRows } = await supabase
          .from("cheques_compras")
          .select("*")
          .in("id", params.chequeIds);
        for (const rc of (targetRows || []) as ChequeCompra[]) {
          chequesAEliminarIds.add(rc.id);
          affectedFacturaIds.add(rc.factura_id);
        }
      }

      if (chequesAEliminarIds.size > 0) {
        const idsArr = Array.from(chequesAEliminarIds);
        db.cheques_compras = db.cheques_compras.filter((c) => !chequesAEliminarIds.has(c.id));
        const { error: delErr } = await supabase
          .from("cheques_compras")
          .delete()
          .in("id", idsArr);
        if (delErr) {
          return { success: false, error: `Error al eliminar cheques del lote: ${delErr.message}` };
        }
      } else if (params.chequeIds && params.chequeIds.length > 0) {
        const targetSet = new Set(params.chequeIds);
        for (const c of db.cheques_compras) {
          if (targetSet.has(c.id)) affectedFacturaIds.add(c.factura_id);
        }
        db.cheques_compras = db.cheques_compras.filter((c) => !targetSet.has(c.id));
      } else if (params.chequeId) {
        db.cheques_compras = db.cheques_compras.filter((c) => c.id !== params.chequeId);
        const { error: delErr } = await supabase
          .from("cheques_compras")
          .delete()
          .eq("id", params.chequeId);
        if (delErr) {
          return { success: false, error: `Error al eliminar cheque: ${delErr.message}` };
        }
      } else {
        db.cheques_compras = db.cheques_compras.filter(
          (c) => c.factura_id !== params.facturaId
        );
        const { error: delErr } = await supabase
          .from("cheques_compras")
          .delete()
          .eq("factura_id", params.facturaId);
        if (delErr) {
          return { success: false, error: `Error al eliminar cheques: ${delErr.message}` };
        }
      }

      for (const fid of Array.from(affectedFacturaIds)) {
        const [{ data: supaFac }, { data: remCheques }, { data: remNeteos }] =
          await Promise.all([
            supabase
              .from("facturas_compras")
              .select("*")
              .eq("id", fid)
              .maybeSingle(),
            supabase
              .from("cheques_compras")
              .select("*")
              .eq("factura_id", fid),
            supabase
              .from("neteos_compras")
              .select("monto_neteado")
              .eq("factura_id", fid),
          ]);

        if (supaFac) {
          const facRec = supaFac as Record<string, unknown>;
          const totalNeteado = (remNeteos || []).reduce(
            (acc: number, n: { monto_neteado?: number }) =>
              acc + Number(n.monto_neteado || 0),
            0
          );
          const montoTotalSinCheques = Math.max(
            0,
            Number(facRec.monto_total || 0) - totalNeteado
          );
          const remaining = (remCheques || []) as ChequeCompra[];

          const origenFac = String(facRec.origen_previo || "").toUpperCase();
          const hasFactoringInfo = Boolean(facRec.factoring_id || facRec.factoring_nombre);
          const restaurarAFactoring =
            params.destinoReversa === "FACTORING" ||
            (params.destinoReversa !== "CARTERA" &&
              (origenFac === "FACTORING" || hasFactoringInfo));
          const estadoRestaurado = restaurarAFactoring ? "FACTORING" : "DEUDA_PROVEEDOR";

          const updatePayload: Record<string, unknown> =
            remaining.length > 0
              ? {
                  estado: "CHEQUE",
                  modalidad: "CHEQUE",
                  modalidad_pago: "CHEQUE",
                  numero_cheque: remaining.map((c) => c.numero_cheque).join(", "),
                  banco_emisor: remaining[0].banco_emisor,
                  fecha_vencimiento_cheque: remaining[0].fecha_vencimiento,
                  fecha_vencimiento: remaining[0].fecha_vencimiento,
                  monto_saldo: montoTotalSinCheques,
                  saldo_pendiente: montoTotalSinCheques,
                  deuda_proveedor: montoTotalSinCheques,
                  updated_at: nowIso,
                }
              : {
                  estado: estadoRestaurado,
                  modalidad: estadoRestaurado,
                  modalidad_pago: estadoRestaurado,
                  numero_cheque: null,
                  banco_emisor: null,
                  fecha_vencimiento_cheque: null,
                  monto_saldo: montoTotalSinCheques,
                  saldo_pendiente: montoTotalSinCheques,
                  deuda_proveedor: montoTotalSinCheques,
                  updated_at: nowIso,
                };

          const { error: updErr } = await supabase
            .from("facturas_compras")
            .update(updatePayload)
            .eq("id", fid);

          if (updErr) {
            delete updatePayload.modalidad;
            delete updatePayload.saldo_pendiente;
            delete updatePayload.deuda_proveedor;
            await supabase
              .from("facturas_compras")
              .update(updatePayload)
              .eq("id", fid);
          }
        }
      }
    } else {
      if (params.reversarLote) {
        const seedCheques = db.cheques_compras.filter((c) =>
          params.chequeId ? c.id === params.chequeId : c.factura_id === params.facturaId
        );
        const loteIds = new Set(seedCheques.map(extractLoteId).filter(Boolean) as string[]);
        const folios = new Set(
          seedCheques.map((c) => String(c.numero_cheque || "").trim()).filter(Boolean)
        );
        const seedRut = normalizeRut(
          db.facturas_compras.find((f) => f.id === params.facturaId)?.rut_proveedor || ""
        );
        const related = db.cheques_compras.filter((c) => {
          const lid = extractLoteId(c);
          if (lid && loteIds.has(lid)) return true;
          if (folios.has(String(c.numero_cheque || "").trim())) {
            const fac = db.facturas_compras.find((f) => f.id === c.factura_id);
            return !seedRut || !fac || normalizeRut(fac.rut_proveedor) === seedRut;
          }
          return false;
        });
        for (const rc of related) {
          chequesAEliminarIds.add(rc.id);
          affectedFacturaIds.add(rc.factura_id);
        }
        db.cheques_compras = db.cheques_compras.filter(
          (c) => !chequesAEliminarIds.has(c.id)
        );
      } else if (params.chequeIds && params.chequeIds.length > 0) {
        const targetSet = new Set(params.chequeIds);
        for (const c of db.cheques_compras) {
          if (targetSet.has(c.id)) affectedFacturaIds.add(c.factura_id);
        }
        db.cheques_compras = db.cheques_compras.filter((c) => !targetSet.has(c.id));
      } else if (params.chequeId) {
        db.cheques_compras = db.cheques_compras.filter(
          (c) => c.id !== params.chequeId
        );
      } else {
        db.cheques_compras = db.cheques_compras.filter(
          (c) => c.factura_id !== params.facturaId
        );
      }
    }

    // Sincronizar fallback local para todas las facturas afectadas
    for (const fid of Array.from(affectedFacturaIds)) {
      const fIdx = db.facturas_compras.findIndex((f) => f.id === fid);
      if (fIdx !== -1) {
        const remLocal = db.cheques_compras.filter((c) => c.factura_id === fid);
        const totalNeteadoLocal = (db.neteos_compras || [])
          .filter((n) => n.factura_id === fid)
          .reduce((s, n) => s + Number(n.monto_neteado || 0), 0);
        const montoTotalSinCheques = Math.max(
          0,
          Number(db.facturas_compras[fIdx].monto_total || 0) - totalNeteadoLocal
        );
        if (remLocal.length > 0) {
          db.facturas_compras[fIdx].estado = "CHEQUE";
          db.facturas_compras[fIdx].numero_cheque = remLocal
            .map((c) => c.numero_cheque)
            .join(", ");
          db.facturas_compras[fIdx].banco_emisor = remLocal[0].banco_emisor;
          db.facturas_compras[fIdx].fecha_vencimiento_cheque =
            remLocal[0].fecha_vencimiento;
          db.facturas_compras[fIdx].fecha_vencimiento =
            remLocal[0].fecha_vencimiento;
        } else {
          const origenFacLocal = String(
            db.facturas_compras[fIdx].origen_previo || ""
          ).toUpperCase();
          const hasFactoringLocal = Boolean(
            db.facturas_compras[fIdx].factoring_id ||
              db.facturas_compras[fIdx].factoring_nombre
          );
          const restaurarAFactoring =
            params.destinoReversa === "FACTORING" ||
            (params.destinoReversa !== "CARTERA" &&
              (origenFacLocal === "FACTORING" || hasFactoringLocal));
          const estadoRestaurado = restaurarAFactoring ? "FACTORING" : "DEUDA_PROVEEDOR";

          db.facturas_compras[fIdx].estado = estadoRestaurado;
          db.facturas_compras[fIdx].modalidad = estadoRestaurado;
          db.facturas_compras[fIdx].modalidad_pago = estadoRestaurado;
          db.facturas_compras[fIdx].numero_cheque = null;
          db.facturas_compras[fIdx].banco_emisor = null;
          db.facturas_compras[fIdx].fecha_vencimiento_cheque = null;
        }
        db.facturas_compras[fIdx].monto_saldo = montoTotalSinCheques;
        (db.facturas_compras[fIdx] as unknown as Record<string, unknown>).saldo_pendiente =
          montoTotalSinCheques;
        db.facturas_compras[fIdx].deuda_proveedor = montoTotalSinCheques;
        db.facturas_compras[fIdx].updated_at = nowIso;
      }
    }

    writeLocalDb(db);
    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/deuda-proveedores");
    revalidatePath("/compras-tensacon/historico-pagos");
    return { success: true, facturasRestauradas: affectedFacturaIds.size };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error al reversar cheque.",
    };
  }
}

/**
 * Elimina un cheque emitido y restaura el saldo correspondiente en la factura
 */
export async function eliminarChequeCompraAction(
  chequeId: string
): Promise<{ success: boolean; error?: string }> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    const db = readLocalDb();
    if (!db.cheques_compras) db.cheques_compras = [];
    const idx = db.cheques_compras.findIndex((c) => c.id === chequeId);
    if (idx === -1) {
      return { success: false, error: "Cheque no encontrado." };
    }

    const cheque = db.cheques_compras[idx];
    const factura = db.facturas_compras?.find((f) => f.id === cheque.factura_id);

    db.cheques_compras.splice(idx, 1);

    if (factura) {
      const remainingCheques = db.cheques_compras.filter((c) => c.factura_id === factura.id);
      const remainingNeteos = (db.neteos_compras || []).filter((n) => n.factura_id === factura.id);
      const totalNeteado = remainingNeteos.reduce((s, n) => s + Number(n.monto_neteado || 0), 0);
      const totalCheques = remainingCheques.reduce((s, c) => s + Number(c.monto_cheque || 0), 0);
      const restoredSaldo = Math.max(0, factura.monto_total - totalNeteado - totalCheques);
      factura.monto_saldo = restoredSaldo;
      if (restoredSaldo > 0 && factura.estado === "CHEQUE") {
        factura.estado = "DEUDA_PROVEEDOR";
      }
      if (remainingCheques.length > 0) {
        factura.numero_cheque = remainingCheques.map((c) => c.numero_cheque).join(", ");
        factura.banco_emisor = remainingCheques[0].banco_emisor;
        factura.fecha_vencimiento_cheque = remainingCheques[0].fecha_vencimiento;
      } else {
        factura.numero_cheque = null;
        factura.banco_emisor = null;
        factura.fecha_vencimiento_cheque = null;
      }
      factura.updated_at = new Date().toISOString();
    }

    writeLocalDb(db);

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      await supabase.from("cheques_compras").delete().eq("id", chequeId);
      if (factura) {
        await supabase
          .from("facturas_compras")
          .update({
            monto_saldo: factura.monto_saldo,
            estado: factura.estado,
            numero_cheque: factura.numero_cheque,
            banco_emisor: factura.banco_emisor,
            fecha_vencimiento_cheque: factura.fecha_vencimiento_cheque,
            updated_at: new Date().toISOString(),
          })
          .eq("id", factura.id);
      }
    }

    revalidatePath("/compras-tensacon/facturas-compras");
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al eliminar el cheque";
    return { success: false, error: msg };
  }
}

export interface ProrrogarChequeCompraParams {
  facturaId: string;
  chequeId?: string | null;
  nuevaFechaVencimiento: string; // YYYY-MM-DD
  observacion?: string | null;
}

/**
 * Prorroga o modifica la fecha de vencimiento/cobro de un cheque emitido
 * Actualiza cheques_compras y facturas_compras (fecha_vencimiento_cheque y fecha_vencimiento)
 */
export async function prorrogarChequeCompraAction(
  params: ProrrogarChequeCompraParams
): Promise<{ success: boolean; error?: string }> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    const { facturaId, chequeId, nuevaFechaVencimiento, observacion } = params;
    if (!facturaId) throw new Error("El ID de la factura es obligatorio.");
    if (!nuevaFechaVencimiento) throw new Error("La nueva fecha de vencimiento es obligatoria.");

    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.cheques_compras) db.cheques_compras = [];

    const nowIso = new Date().toISOString();

    // 1. Actualizar cheques en Local DB
    let chequesActualizados = 0;
    db.cheques_compras.forEach((c) => {
      if ((chequeId ? c.id === chequeId : c.factura_id === facturaId) && c.estado !== "COBRADO") {
        c.fecha_vencimiento = nuevaFechaVencimiento;
        if (observacion?.trim()) {
          c.observacion = c.observacion
            ? `${c.observacion} · Prórroga: ${observacion.trim()}`
            : `Prórroga: ${observacion.trim()}`;
        }
        c.updated_at = nowIso;
        chequesActualizados++;
      }
    });

    // 2. Actualizar factura en Local DB
    const fIdx = db.facturas_compras.findIndex((f) => f.id === facturaId);
    if (fIdx !== -1) {
      db.facturas_compras[fIdx].fecha_vencimiento_cheque = nuevaFechaVencimiento;
      db.facturas_compras[fIdx].fecha_vencimiento = nuevaFechaVencimiento;
      db.facturas_compras[fIdx].updated_at = nowIso;
    }

    writeLocalDb(db);

    // 3. Persistir en Supabase si está disponible
    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      try {
        if (chequeId) {
          await supabase
            .from("cheques_compras")
            .update({
              fecha_vencimiento: nuevaFechaVencimiento,
              updated_at: nowIso,
            })
            .eq("id", chequeId);
        } else {
          await supabase
            .from("cheques_compras")
            .update({
              fecha_vencimiento: nuevaFechaVencimiento,
              updated_at: nowIso,
            })
            .eq("factura_id", facturaId)
            .neq("estado", "COBRADO");
        }

        await supabase
          .from("facturas_compras")
          .update({
            fecha_vencimiento_cheque: nuevaFechaVencimiento,
            fecha_vencimiento: nuevaFechaVencimiento,
            updated_at: nowIso,
          })
          .eq("id", facturaId);
      } catch (errSupa) {
        console.warn("Advertencia al prorrogar cheque en Supabase:", errSupa);
      }
    }

    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/historico-pagos");

    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al prorrogar el cheque";
    return { success: false, error: msg };
  }
}

export interface RegistrarPagoFacturaCompraParams {
  facturaId: string;
  montoPago: number;
  fechaPago: string; // YYYY-MM-DD
  modalidadPago: ModalidadPagoCompra;
  bancoCuenta?: string | null;
  numeroComprobante?: string | null;
  observacion?: string | null;
  esPagoParcial?: boolean;
}

export async function registrarPagoFacturaCompraAction(
  params: RegistrarPagoFacturaCompraParams
): Promise<{
  success: boolean;
  nuevoSaldo?: number;
  estaSaldada?: boolean;
  error?: string;
}> {
  const auth = await assertCanManage(["facturas_compras", "compras_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    const {
      facturaId,
      montoPago,
      fechaPago,
      modalidadPago,
      bancoCuenta,
      numeroComprobante,
      observacion,
    } = params;

    if (!facturaId) {
      throw new Error("El ID de la factura es obligatorio.");
    }

    if (!montoPago || montoPago <= 0) {
      throw new Error("El monto a pagar debe ser mayor a 0.");
    }

    if (!fechaPago) {
      throw new Error("La fecha de pago es obligatoria.");
    }

    const db = readLocalDb();
    if (!db.facturas_compras) db.facturas_compras = [];
    if (!db.pagos_compras) db.pagos_compras = [];

    // 1. Localizar la factura en Local DB
    const facturaIdx = db.facturas_compras.findIndex((f) => f.id === facturaId);
    let targetFactura: FacturaCompra | null = facturaIdx !== -1 ? db.facturas_compras[facturaIdx] : null;

    let saldoActual = targetFactura
      ? Number(
          (targetFactura as unknown as Record<string, unknown>).saldo_pendiente ??
            targetFactura.monto_saldo ??
            targetFactura.monto_total ??
            0
        )
      : 0;

    // Si no está en Local DB o si Supabase está activo, consultar Supabase
    if (isServerSupabaseConfigured()) {
      try {
        const supabase = await createServerSupabaseClient();
        const { data: supaFac, error: supaErr } = await supabase
          .from("facturas_compras")
          .select("*")
          .eq("id", facturaId)
          .single();

        if (!supaErr && supaFac) {
          const [{ data: neteosFacRows }, { data: pagosFacRows }] = await Promise.all([
            supabase
              .from("neteos_compras")
              .select("monto_neteado")
              .eq("factura_id", facturaId),
            supabase
              .from("pagos_facturas_compras")
              .select("monto_pagado")
              .eq("factura_id", facturaId),
          ]);
          const totalNeteadoFac = (neteosFacRows || []).reduce(
            (acc: number, n: { monto_neteado?: number }) => acc + Number(n.monto_neteado || 0),
            0
          );
          const totalPagadoFac = (pagosFacRows || []).reduce(
            (acc: number, p: { monto_pagado?: number }) => acc + Number(p.monto_pagado || 0),
            0
          );

          const supaRec = supaFac as unknown as Record<string, unknown>;
          const sp = supaRec.saldo_pendiente;
          const ms = supaRec.monto_saldo;
          const useFallback =
            String(supaFac.estado || "").toUpperCase() !== "PAGADA" &&
            (sp === null ||
              sp === undefined ||
              (Number(sp) === 0 && Number(ms ?? supaRec.monto_total ?? 0) > 0));
          const saldoDb = Number(
            useFallback ? (ms ?? supaRec.monto_total ?? 0) : (sp ?? 0)
          );
          saldoActual =
            totalNeteadoFac > 0 && String(supaFac.estado || "").toUpperCase() !== "PAGADA"
              ? Math.max(0, Number(supaFac.monto_total || 0) - totalNeteadoFac - totalPagadoFac)
              : saldoDb;
          if (!targetFactura) {
            targetFactura = {
              id: String(supaFac.id),
              nro: Number(supaFac.nro || 0),
              tipo_doc: Number(supaFac.tipo_doc || 33),
              tipo_compra: supaFac.tipo_compra ? String(supaFac.tipo_compra) : null,
              rut_proveedor: String(supaFac.rut_proveedor || ""),
              razon_social: String(supaFac.razon_social || ""),
              folio: Number(supaFac.folio || 0),
              fecha_docto: String(supaFac.fecha_docto || ""),
              fecha_vencimiento: String(supaFac.fecha_vencimiento || ""),
              monto_total: Number(supaFac.monto_total || 0),
              monto_saldo: saldoActual,
              deuda_proveedor: Number(supaFac.deuda_proveedor ?? saldoActual),
              estado: (supaFac.estado as EstadoFacturaCompra) || "DEUDA_PROVEEDOR",
              created_at: String(supaFac.created_at || new Date().toISOString()),
            };
          } else {
            targetFactura.estado = (supaFac.estado as EstadoFacturaCompra) || targetFactura.estado;
          }
        }
      } catch (err) {
        console.error("Error al consultar factura en Supabase:", err);
      }
    }

    if (!targetFactura) {
      throw new Error("Factura de compra no encontrada.");
    }

    const pagoEfectivo = Math.round(Number(montoPago || 0));
    const diferencia = Math.round(saldoActual) - pagoEfectivo;
    const nuevoSaldo = diferencia <= 1 ? 0 : Math.max(0, diferencia);
    const estaSaldada = nuevoSaldo === 0;
    const estadoVigente = ["FACTORING", "CONFIRMING"].includes(
      String(targetFactura.estado || "").toUpperCase()
    )
      ? targetFactura.estado
      : ("PENDIENTE" as EstadoFacturaCompra);
    const nuevoEstado: EstadoFacturaCompra = estaSaldada ? "PAGADA" : estadoVigente;
    const nowIso = new Date().toISOString();
    const nombreUsuario =
      auth.session?.nombre || auth.session?.usuario || "Sistema";
    const usuarioId = auth.session?.id || null;

    // Glosa compuesta de observación
    const compParts = [
      bancoCuenta ? `Cuenta: ${bancoCuenta}` : null,
      observacion?.trim() || null,
    ].filter(Boolean);
    const glosaFinal = compParts.length > 0 ? compParts.join(" · ") : null;

    // 2. Registrar el nuevo pago en pagos_compras (Histórico Pagos)
    const nuevoPago: PagoCompraHistorico = {
      id: `pago-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      factura_id: targetFactura.id,
      rut_proveedor: targetFactura.rut_proveedor,
      razon_social: targetFactura.razon_social,
      folio: targetFactura.folio,
      tipo_doc: targetFactura.tipo_doc,
      modalidad_pago: modalidadPago,
      monto_pagado: montoPago,
      fecha_real_pago: fechaPago,
      observacion: glosaFinal,
      comprobante_ref: numeroComprobante?.trim() || `PAGO-${targetFactura.folio}`,
      usuario_id: usuarioId,
      usuario_nombre: nombreUsuario,
      pagado_por: nombreUsuario,
      created_at: nowIso,
    };

    db.pagos_compras.unshift(nuevoPago);

    // 2.1 Si la factura o el pago es de modalidad CHEQUE, marcar los cheques como COBRADO
    const esChequePago =
      modalidadPago === "CHEQUE" ||
      targetFactura.estado === "CHEQUE" ||
      (targetFactura as unknown as Record<string, unknown>).modalidad_pago === "CHEQUE";

    if (esChequePago && db.cheques_compras) {
      db.cheques_compras.forEach((c) => {
        if (c.factura_id === targetFactura.id && c.estado !== "COBRADO") {
          c.estado = "COBRADO";
          c.updated_at = nowIso;
        }
      });
    }

    // 3. Actualizar la factura en Local DB
    if (facturaIdx !== -1) {
      db.facturas_compras[facturaIdx].monto_saldo = nuevoSaldo;
      (db.facturas_compras[facturaIdx] as unknown as Record<string, unknown>).saldo_pendiente = nuevoSaldo;
      db.facturas_compras[facturaIdx].deuda_proveedor = estaSaldada ? 0 : nuevoSaldo;
      db.facturas_compras[facturaIdx].estado = nuevoEstado;
      if (estaSaldada) {
        (db.facturas_compras[facturaIdx] as unknown as Record<string, unknown>).modalidad = "PAGADA";
        (db.facturas_compras[facturaIdx] as unknown as Record<string, unknown>).modalidad_pago = "PAGADA";
      }
      db.facturas_compras[facturaIdx].updated_at = nowIso;
    } else {
      targetFactura.monto_saldo = nuevoSaldo;
      (targetFactura as unknown as Record<string, unknown>).saldo_pendiente = nuevoSaldo;
      targetFactura.deuda_proveedor = estaSaldada ? 0 : nuevoSaldo;
      targetFactura.estado = nuevoEstado;
      if (estaSaldada) {
        (targetFactura as unknown as Record<string, unknown>).modalidad = "PAGADA";
        (targetFactura as unknown as Record<string, unknown>).modalidad_pago = "PAGADA";
      }
      targetFactura.updated_at = nowIso;
      db.facturas_compras.push(targetFactura);
    }
    writeLocalDb(db);

    // 4. Actualizar en Supabase si está configurado
    if (isServerSupabaseConfigured() && !targetFactura.id.startsWith("fc-local-")) {
      try {
        const supabase = await createServerSupabaseClient();

        // 4.0 Actualizar cheques a COBRADO en Supabase si corresponde
        if (esChequePago) {
          try {
            await supabase
              .from("cheques_compras")
              .update({ estado: "COBRADO", updated_at: nowIso })
              .eq("factura_id", targetFactura.id);
          } catch (chkErr) {
            console.warn("Advertencia al marcar cheque como COBRADO en Supabase:", chkErr);
          }
        }

        // 4.1 Insertar pago en tabla pagos_facturas_compras o pagos_compras
        const pagoFacInsert = {
          factura_id: String(targetFactura.id),
          monto_pago: montoPago,
          fecha_pago: fechaPago,
          modalidad: modalidadPago,
          comprobante_ref: numeroComprobante?.trim() || `PAGO-${targetFactura.folio}`,
          observacion: glosaFinal,
          usuario_id: usuarioId || null,
          usuario_nombre: nombreUsuario,
          rut_proveedor: targetFactura.rut_proveedor,
          folio: targetFactura.folio,
        };
        const pagoPayloadBase = {
          id: nuevoPago.id,
          factura_id: targetFactura.id,
          rut_proveedor: targetFactura.rut_proveedor,
          razon_social: targetFactura.razon_social,
          folio: targetFactura.folio,
          tipo_doc: targetFactura.tipo_doc,
          modalidad_pago: modalidadPago,
          monto_pagado: montoPago,
          fecha_real_pago: fechaPago,
          observacion: glosaFinal,
          comprobante_ref: numeroComprobante?.trim() || `PAGO-${targetFactura.folio}`,
          created_at: nowIso,
        };
        const pagoPayloadConUsuario = {
          ...pagoPayloadBase,
          usuario_id: usuarioId,
          usuario_nombre: nombreUsuario,
        };

        let { error: errPagosFac } = await supabase
          .from("pagos_facturas_compras")
          .insert(pagoFacInsert);

        if (errPagosFac) {
          console.error("[PagoCompra] Error insertando en pagos_facturas_compras:", errPagosFac.message);
          const retryBase = await supabase
            .from("pagos_facturas_compras")
            .insert(pagoPayloadBase);
          errPagosFac = retryBase.error;
        }

        if (errPagosFac) {
          // Intentar en pagos_compras si pagos_facturas_compras no existe o arrojó error
          const { error: errPagosCompras } = await supabase
            .from("pagos_compras")
            .insert(pagoPayloadConUsuario);
          if (errPagosCompras) {
            await supabase.from("pagos_compras").insert(pagoPayloadBase);
          }
        }

        // 4.2 Actualizar factura en Supabase (sincronizando saldo_pendiente, monto_saldo, estado, modalidad_pago y pagado_por)
        const updateFacturaPayload: Record<string, unknown> = {
          saldo_pendiente: nuevoSaldo,
          monto_saldo: nuevoSaldo,
          deuda_proveedor: estaSaldada ? 0 : nuevoSaldo,
          estado: nuevoEstado,
          modalidad_pago: estaSaldada
            ? "PAGADA"
            : (targetFactura as unknown as Record<string, unknown>).modalidad_pago || nuevoEstado,
          modalidad: estaSaldada
            ? "PAGADA"
            : (targetFactura as unknown as Record<string, unknown>).modalidad || nuevoEstado,
          pagado_por: nombreUsuario,
          updated_at: nowIso,
        };

        const { error: updateErr } = await supabase
          .from("facturas_compras")
          .update(updateFacturaPayload)
          .eq("id", targetFactura.id);

        if (updateErr) {
          // Fallback asegurando saldo_pendiente + monto_saldo + estado
          const { error: fallbackErr } = await supabase
            .from("facturas_compras")
            .update({
              saldo_pendiente: nuevoSaldo,
              monto_saldo: nuevoSaldo,
              estado: nuevoEstado,
              updated_at: nowIso,
            })
            .eq("id", targetFactura.id);

          if (fallbackErr) {
            await supabase
              .from("facturas_compras")
              .update({
                monto_saldo: nuevoSaldo,
                estado: nuevoEstado,
                updated_at: nowIso,
              })
              .eq("id", targetFactura.id);
          }
        }
      } catch (supaErr) {
        console.error("Error al actualizar pago en Supabase:", supaErr);
      }
    }

    // 5. Revalidar rutas para refrescar inmediatamente
    revalidatePath("/compras-tensacon/facturas-compras");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/historico-pagos");
    revalidatePath("/compras-tensacon/compromisos");
    revalidatePath("/compras-tensacon/deuda-proveedores");

    return {
      success: true,
      nuevoSaldo,
      estaSaldada,
    };
  } catch (err: unknown) {
    const errorMsg =
      err instanceof Error ? err.message : "Error inesperado al registrar el pago de la factura.";
    return {
      success: false,
      error: errorMsg,
    };
  }
}


