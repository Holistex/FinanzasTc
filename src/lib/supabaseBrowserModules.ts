import { fetchAllAuthenticated } from "@/lib/fetchAllAuthenticated";
import { hasBrowserAuthSession } from "@/lib/supabaseBrowserData";
import {
  buildMatchFlexlineResponse,
  type FacturaCompraMatchSource,
  type FlexlineImportRow,
  type MatchFlexlineResponse,
} from "@/lib/data/match-flexline.shared";
import { toDateOnlyString } from "@/lib/utils";
import type {
  CalendarioLitigiosKpis,
  CompromisoCompra,
  CuotaComparendo,
  EventoCalendarioLitigio,
  LitigioAudienciaJuicio,
  LitigioComparendo,
  LitigioJuicio,
  LitigioMulta,
  LitigioMultaEnunciado,
  LitigiosComparendosKpis,
  LitigiosJuiciosKpis,
  LitigiosMultasKpis,
  ModalidadCompromiso,
  ModalidadPagoCompra,
  PagoCompraHistorico,
} from "@/types/database.types";
import type {
  CompromisosComprasResponse,
  HistoricoPagosKPIs,
  SemanaOption,
} from "@/actions/compras-historico-compromisos.actions";

function getMondayFromDate(d: Date): Date {
  const date = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(date.getFullYear(), date.getMonth(), diff, 12, 0, 0);
}

function getSundayFromMonday(monday: Date): Date {
  return new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 12, 0, 0);
}

function getISOWeekNumber(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function formatDayMonth(date: Date): string {
  const d = String(date.getDate()).padStart(2, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${d}/${m}`;
}

/**
 * Carga completa (>1.000 filas) de Histórico de Pagos a Proveedores desde supabaseBrowser.
 */
export async function fetchHistoricoPagosComprasBrowser(): Promise<{
  data: PagoCompraHistorico[];
  kpis: HistoricoPagosKPIs;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [supaFacs, supaPagos1, supaPagos2, supaColabs] = await Promise.all([
    fetchAllAuthenticated<Record<string, unknown>>("facturas_compras", {
      select:
        "id, folio, tipo_doc, rut_proveedor, razon_social, monto_total, estado, modalidad_pago, condicion_pago, fecha_docto, updated_at, created_at, colaborador_id, on_proyecto, observacion_tc, numero_cheque, banco_emisor",
    }),
    fetchAllAuthenticated<Record<string, unknown>>("pagos_facturas_compras", {
      select: "*",
    }),
    fetchAllAuthenticated<Record<string, unknown>>("pagos_compras", {
      select: "*",
    }),
    fetchAllAuthenticated<Record<string, unknown>>("mantenedor_colaboradores", {
      select: "id, nombre",
    }),
  ]);

  const facMap = new Map<string, Record<string, unknown>>();
  for (const f of supaFacs) {
    facMap.set(String(f.id), f);
  }
  const colabMap = new Map<string, string>();
  for (const c of supaColabs) {
    if (c.id && c.nombre) colabMap.set(String(c.id), String(c.nombre));
  }

  const allRawPagos = [...supaPagos1, ...supaPagos2];
  const seenIds = new Set<string>();
  const facturasIdRegistrados = new Set<string>();
  const rawPagos: PagoCompraHistorico[] = [];

  for (const p of allRawPagos) {
    const pId = String(p.id || "");
    if (pId && seenIds.has(pId)) continue;
    if (pId) seenIds.add(pId);

    const montoPagado = Number(p.monto_pago ?? p.monto_pagado ?? 0);
    if (montoPagado <= 0) continue;

    const facId = p.factura_id ? String(p.factura_id) : "";
    const facRef = facId ? facMap.get(facId) : undefined;
    const folioNum = Number(p.folio || facRef?.folio || 0);
    const modRaw = String(p.modalidad || p.modalidad_pago || "DIRECTO").toUpperCase();
    const modalidadNorm = (
      ["CHEQUE", "FACTORING", "CONFIRMING", "NETEO_NC", "COMPRA_TC", "DIRECTO"].includes(modRaw)
        ? modRaw
        : "DIRECTO"
    ) as ModalidadPagoCompra;

    const rawObs = p.observacion ? String(p.observacion) : "";
    const uuidMatch = rawObs.match(/ID:\s*([0-9a-fA-F-]{8,})/);
    const colabIdFromFac = facRef?.colaborador_id ? String(facRef.colaborador_id) : "";
    const colabNombre =
      (colabIdFromFac ? colabMap.get(colabIdFromFac) : undefined) ||
      (uuidMatch ? colabMap.get(uuidMatch[1]) : undefined) ||
      "";

    let obsLimpia: string | null = rawObs || null;
    if (modalidadNorm === "COMPRA_TC") {
      const comentarioLimpio = rawObs
        .replace(/Compra TC\s*[—-]\s*/gi, "")
        .replace(/Colaborador:\s*ID:\s*[0-9a-fA-F-]+/gi, "")
        .replace(/ID:\s*[0-9a-fA-F-]+/gi, "")
        .replace(/^[\s·—-]+|[\s·—-]+$/g, "")
        .trim();
      if (comentarioLimpio && comentarioLimpio !== "Rendición de Trabajador") {
        obsLimpia =
          colabNombre && !comentarioLimpio.includes(colabNombre)
            ? `${colabNombre} — ${comentarioLimpio}`
            : comentarioLimpio;
      } else {
        obsLimpia = colabNombre ? `Rendición: ${colabNombre}` : "Pago Contado / TC";
      }
    }

    if (facId) facturasIdRegistrados.add(facId);
    if (Array.isArray(p.facturas_ids)) {
      for (const fid of p.facturas_ids) {
        if (fid) facturasIdRegistrados.add(String(fid));
      }
    }

    const beneficiarioPago = p.beneficiario_pago ? String(p.beneficiario_pago).trim() : "";
    const razonOrig = String(p.razon_social || facRef?.razon_social || "");
    const razonDisplay =
      beneficiarioPago &&
      razonOrig &&
      beneficiarioPago.toUpperCase() !== razonOrig.toUpperCase()
        ? `${beneficiarioPago} (Factoring · Orig: ${razonOrig})`
        : beneficiarioPago || razonOrig;

    rawPagos.push({
      id: pId || `pago-${facId || folioNum}-${rawPagos.length}`,
      factura_id: facId,
      facturas_ids: Array.isArray(p.facturas_ids)
        ? (p.facturas_ids as unknown[]).map(String)
        : null,
      folios_asociados: p.folios_asociados ? String(p.folios_asociados) : null,
      facturas_detalle: Array.isArray(p.facturas_detalle)
        ? (p.facturas_detalle as PagoCompraHistorico["facturas_detalle"])
        : null,
      numero_cheque: p.numero_cheque ? String(p.numero_cheque) : null,
      rut_proveedor: String(p.rut_proveedor || facRef?.rut_proveedor || ""),
      razon_social: razonDisplay,
      folio: folioNum,
      tipo_doc: Number(p.tipo_doc || facRef?.tipo_doc || 33),
      modalidad_pago: modalidadNorm,
      monto_pagado: montoPagado,
      fecha_real_pago: toDateOnlyString(
        String(p.fecha_pago || p.fecha_real_pago || p.created_at || "")
      ),
      comprobante_ref: p.comprobante_ref ? String(p.comprobante_ref) : null,
      observacion: obsLimpia,
      usuario_nombre: p.usuario_nombre ? String(p.usuario_nombre) : null,
      created_at: String(p.created_at || new Date().toISOString()),
    });
  }

  for (const f of supaFacs) {
    const facId = String(f.id);
    if (facturasIdRegistrados.has(facId)) continue;
    const estado = String(f.estado || "").toUpperCase();
    const mod = String(f.modalidad_pago || "").toUpperCase();
    const esPagada =
      estado === "PAGADA" ||
      estado === "COMPRA_TC" ||
      estado === "NETEO_NC" ||
      f.condicion_pago === "CONTADO";
    const monto = Number(f.monto_total || 0);
    if (!esPagada || monto <= 0 || Number(f.tipo_doc) === 61) continue;

    let modalidadPago: ModalidadPagoCompra = "DIRECTO";
    if (estado === "COMPRA_TC" || mod === "COMPRA_TC") modalidadPago = "COMPRA_TC";
    else if (estado === "NETEO_NC" || mod === "NETEO_NC") modalidadPago = "NETEO_NC";
    else if (mod === "CHEQUE") modalidadPago = "CHEQUE";
    else if (mod === "FACTORING") modalidadPago = "FACTORING";
    else if (mod === "CONFIRMING") modalidadPago = "CONFIRMING";

    rawPagos.push({
      id: `fac-saldada-${facId}`,
      factura_id: facId,
      rut_proveedor: String(f.rut_proveedor || ""),
      razon_social: String(f.razon_social || ""),
      folio: Number(f.folio || 0),
      tipo_doc: Number(f.tipo_doc || 33),
      modalidad_pago: modalidadPago,
      monto_pagado: monto,
      fecha_real_pago: toDateOnlyString(String(f.updated_at || f.fecha_docto || "")),
      comprobante_ref: f.on_proyecto ? `ON ${f.on_proyecto}` : null,
      observacion: f.observacion_tc ? String(f.observacion_tc) : null,
      usuario_nombre: null,
      created_at: String(f.updated_at || f.created_at || new Date().toISOString()),
    });
  }

  rawPagos.sort((a, b) => b.fecha_real_pago.localeCompare(a.fecha_real_pago));

  const kpis: HistoricoPagosKPIs = {
    totalPagado: 0,
    cantidadTotal: rawPagos.length,
    totalDirecto: 0,
    totalCompraTC: 0,
    totalCheque: 0,
    totalFactoring: 0,
    totalConfirming: 0,
    totalNeteo: 0,
    cantidadDirecto: 0,
    cantidadCompraTC: 0,
    cantidadCheque: 0,
    cantidadFactoring: 0,
    cantidadConfirming: 0,
  };

  for (const p of rawPagos) {
    kpis.totalPagado += p.monto_pagado;
    if (p.modalidad_pago === "DIRECTO") {
      kpis.totalDirecto += p.monto_pagado;
      kpis.cantidadDirecto += 1;
    } else if (p.modalidad_pago === "COMPRA_TC") {
      kpis.totalCompraTC += p.monto_pagado;
      kpis.cantidadCompraTC += 1;
    } else if (p.modalidad_pago === "CHEQUE") {
      kpis.totalCheque += p.monto_pagado;
      kpis.cantidadCheque += 1;
    } else if (p.modalidad_pago === "FACTORING") {
      kpis.totalFactoring += p.monto_pagado;
      kpis.cantidadFactoring += 1;
    } else if (p.modalidad_pago === "CONFIRMING") {
      kpis.totalConfirming += p.monto_pagado;
      kpis.cantidadConfirming += 1;
    } else if (p.modalidad_pago === "NETEO_NC") {
      kpis.totalNeteo += p.monto_pagado;
    }
  }

  return { data: rawPagos, kpis };
}

/**
 * Carga completa (>1.000 filas) de Compromisos de Compras desde supabaseBrowser.
 */
export async function fetchCompromisosComprasBrowser(): Promise<CompromisosComprasResponse | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [viewRows, supaCheques, supaFacturas, supaCuotas, supaComps] = await Promise.all([
    fetchAllAuthenticated<Record<string, unknown>>("vista_compromisos_compras", {
      select: "*",
    }),
    fetchAllAuthenticated<Record<string, unknown>>("cheques_compras", {
      select: "id, factura_id, numero_cheque, fecha_vencimiento, monto_cheque, estado",
      filters: (q) => q.eq("estado", "EMITIDO"),
    }),
    fetchAllAuthenticated<Record<string, unknown>>("facturas_compras", {
      select: "id, folio, rut_proveedor",
    }),
    fetchAllAuthenticated<Record<string, unknown>>("litigios_cuotas_comparendo", {
      select: "*",
      filters: (q) => q.eq("estado_cuota", "PENDIENTE"),
    }),
    fetchAllAuthenticated<Record<string, unknown>>("litigios_comparendos", {
      select: "id, nombre_trabajador, rut_trabajador, estado",
    }),
  ]);

  const facFolioById = new Map<string, { folio: number; rut: string }>();
  for (const f of supaFacturas) {
    facFolioById.set(String(f.id), {
      folio: Number(f.folio || 0),
      rut: String(f.rut_proveedor || "").replace(/\./g, "").toUpperCase(),
    });
  }

  const foliosByChequeKey = new Map<string, Set<string>>();
  for (const ch of supaCheques) {
    const fInfo = facFolioById.get(String(ch.factura_id || ""));
    if (!fInfo || !fInfo.folio) continue;
    const nro = String(ch.numero_cheque || "").trim().toUpperCase();
    const fecha = toDateOnlyString(String(ch.fecha_vencimiento || ""));
    const k = `${fInfo.rut}|${nro}|${fecha}`;
    if (!foliosByChequeKey.has(k)) foliosByChequeKey.set(k, new Set());
    foliosByChequeKey.get(k)!.add(`#${fInfo.folio}`);
  }

  const rawCompromisosList: CompromisoCompra[] = viewRows.map((r) => ({
    id: String(r.id),
    modalidad: String(r.modalidad || "").trim().toUpperCase() as ModalidadCompromiso,
    rut_proveedor: String(r.rut_proveedor || ""),
    razon_social: String(r.razon_social || ""),
    referencia_doc: String(r.referencia_doc || ""),
    fecha_vencimiento: toDateOnlyString(String(r.fecha_vencimiento || "")),
    monto: Number(r.monto || 0),
    created_at: String(r.created_at || ""),
  }));

  // Consolidar tramos de un mismo cheque físico (multi-factura) por (RUT, N° Cheque, Fecha)
  const chequeGroupMap = new Map<string, CompromisoCompra & { _nro: string; _facs: Set<string> }>();
  const rawCompromisos: CompromisoCompra[] = [];

  for (const item of rawCompromisosList) {
    if (item.modalidad !== "CHEQUE") {
      rawCompromisos.push(item);
      continue;
    }
    const refClean = item.referencia_doc.trim();
    const nroMatch = refClean.match(/^(?:Cheque\s*#?)?([^\s\[]+)/i);
    const nro = nroMatch ? nroMatch[1] : refClean;
    const rutNorm = item.rut_proveedor.replace(/\./g, "").toUpperCase();
    const key = `${rutNorm}|${nro.toUpperCase()}|${item.fecha_vencimiento}`;

    const existing = chequeGroupMap.get(key);
    if (existing) {
      existing.monto += Number(item.monto || 0);
    } else {
      const facs = new Set<string>(foliosByChequeKey.get(key) || []);
      chequeGroupMap.set(key, { ...item, _nro: nro, _facs: facs });
    }
  }

  for (const { _nro, _facs, ...rest } of chequeGroupMap.values()) {
    const facArr = Array.from(_facs).sort();
    rawCompromisos.push({
      ...rest,
      referencia_doc:
        facArr.length > 0
          ? `Cheque #${_nro} [FAC ${facArr.join(", ")}]`
          : rest.referencia_doc.startsWith("Cheque")
          ? rest.referencia_doc
          : `Cheque #${_nro}`,
    });
  }

  const compMap = new Map<
    string,
    { nombre_trabajador: string; rut_trabajador?: string | null; estado?: string | null }
  >();
  for (const comp of supaComps) {
    compMap.set(String(comp.id), {
      nombre_trabajador: String(comp.nombre_trabajador || "Trabajador"),
      rut_trabajador: comp.rut_trabajador ? String(comp.rut_trabajador) : null,
      estado: comp.estado ? String(comp.estado).toUpperCase() : null,
    });
  }

  for (const q of supaCuotas) {
    const montoCuota = Number(q.monto_cuota || 0);
    if (montoCuota <= 0) continue;
    const compInfo = compMap.get(String(q.comparendo_id));
    if (
      compInfo?.estado === "DESISTIDO" ||
      compInfo?.estado === "CERRADO" ||
      compInfo?.estado === "PAGADO"
    ) {
      continue;
    }
    const metodo = String(q.metodo_pago || "TRANSFERENCIA").toUpperCase();
    const isCheque = metodo === "CHEQUE";
    const nroCheque = q.numero_cheque ? String(q.numero_cheque) : "";
    const bancoEmisor = q.banco_emisor ? String(q.banco_emisor) : "";

    rawCompromisos.push({
      id: `comp-cuota-${q.id}`,
      modalidad: isCheque ? "CHEQUE" : "ACUERDO_LITIGIO",
      rut_proveedor: compInfo?.rut_trabajador || "SIN RUT",
      razon_social: `${compInfo?.nombre_trabajador || "Trabajador"} — Acuerdo Comparendo`,
      referencia_doc:
        isCheque && nroCheque
          ? `Cuota ${q.numero_cuota} — Cheque #${nroCheque}${bancoEmisor ? ` (${bancoEmisor})` : ""}`
          : `Cuota ${q.numero_cuota} — Transferencia`,
      fecha_vencimiento: toDateOnlyString(String(q.fecha_vencimiento_cuota || "")),
      monto: montoCuota,
      created_at: String(q.created_at || new Date().toISOString()),
    });
  }

  if (rawCompromisos.length === 0) return null;

  const chileNowStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [by, bm, bd] = chileNowStr.split("-").map(Number);
  const baseDate = new Date(by, bm - 1, bd, 12, 0, 0);

  const enriched: CompromisoCompra[] = rawCompromisos.map((c) => {
    const vctoStr = toDateOnlyString(c.fecha_vencimiento);
    let diasFaltantes = 0;
    if (vctoStr) {
      const [vy, vm, vd] = vctoStr.split("-").map(Number);
      const vctoMidday = new Date(vy, vm - 1, vd, 12, 0, 0);
      diasFaltantes = Math.round((vctoMidday.getTime() - baseDate.getTime()) / 86400000);
    }
    const badgeColor: "emerald" | "amber" | "rose" =
      diasFaltantes <= 7 ? "rose" : diasFaltantes <= 15 ? "amber" : "emerald";
    return {
      ...c,
      fecha_vencimiento: vctoStr,
      dias_faltantes: diasFaltantes,
      badge_color: badgeColor,
    };
  });

  const currentMonday = getMondayFromDate(baseDate);
  const currentISOWeek = getISOWeekNumber(currentMonday);
  const currentSemanaId = `${currentMonday.getFullYear()}-W${currentISOWeek}`;

  const semanasDisponibles: SemanaOption[] = [
    {
      id: "TODAS",
      semanaNumero: 0,
      label: "Todas las Semanas (Consolidado Global)",
      fechaInicio: "",
      fechaFin: "",
      isCurrent: false,
      count: enriched.length,
      totalMonto: enriched.reduce((s, c) => s + c.monto, 0),
    },
  ];

  for (let offset = -1; offset <= 6; offset++) {
    const monday = new Date(
      currentMonday.getFullYear(),
      currentMonday.getMonth(),
      currentMonday.getDate() + offset * 7,
      12,
      0,
      0
    );
    const sunday = getSundayFromMonday(monday);
    const weekNum = getISOWeekNumber(monday);
    const weekId = `${monday.getFullYear()}-W${weekNum}`;
    const fechaInicioStr = toDateOnlyString(monday);
    const fechaFinStr = toDateOnlyString(sunday);
    const inWeek = enriched.filter((c) => {
      const vcto = toDateOnlyString(c.fecha_vencimiento);
      return Boolean(vcto && vcto >= fechaInicioStr && vcto <= fechaFinStr);
    });
    semanasDisponibles.push({
      id: weekId,
      semanaNumero: weekNum,
      label: `Semana ${weekNum}: ${formatDayMonth(monday)} al ${formatDayMonth(sunday)}`,
      fechaInicio: fechaInicioStr,
      fechaFin: fechaFinStr,
      isCurrent: weekId === currentSemanaId,
      count: inWeek.length,
      totalMonto: inWeek.reduce((s, c) => s + c.monto, 0),
    });
  }

  enriched.sort((a, b) => a.fecha_vencimiento.localeCompare(b.fecha_vencimiento));

  let totalCheques = 0;
  let totalFactoring = 0;
  let totalConfirming = 0;
  let cantidadCheques = 0;
  let cantidadFactoring = 0;
  let cantidadConfirming = 0;

  for (const c of enriched) {
    if (c.modalidad === "CHEQUE") {
      totalCheques += c.monto;
      cantidadCheques += 1;
    } else if (c.modalidad === "FACTORING") {
      totalFactoring += c.monto;
      cantidadFactoring += 1;
    } else if (c.modalidad === "CONFIRMING") {
      totalConfirming += c.monto;
      cantidadConfirming += 1;
    }
  }

  return {
    data: enriched,
    semanasDisponibles,
    semanaActualId: currentSemanaId,
    kpis: {
      granTotalSemana: enriched.reduce((s, c) => s + c.monto, 0),
      totalCheques,
      totalFactoring,
      totalConfirming,
      cantidadTotal: enriched.length,
      cantidadCheques,
      cantidadFactoring,
      cantidadConfirming,
    },
  };
}

/**
 * Carga completa de Litigios: Multas desde supabaseBrowser.
 */
export async function fetchLitigiosMultasBrowser(): Promise<{
  items: LitigioMulta[];
  kpis: LitigiosMultasKpis;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [multas, enunciados] = await Promise.all([
    fetchAllAuthenticated<LitigioMulta>("litigios_multas", {
      select: "*",
    }),
    fetchAllAuthenticated<LitigioMultaEnunciado>("litigios_multas_enunciados", {
      select: "*",
    }),
  ]);

  if (multas.length === 0) return null;

  const enunMap = new Map<string, LitigioMultaEnunciado[]>();
  for (const e of enunciados) {
    const list = enunMap.get(e.multa_id) || [];
    list.push(e);
    enunMap.set(e.multa_id, list);
  }

  const items: LitigioMulta[] = [...multas]
    .sort((a, b) =>
      String(b.fecha_resolucion || "").localeCompare(String(a.fecha_resolucion || ""))
    )
    .map((m) => ({
      ...m,
      enunciados: (enunMap.get(m.id) || []).sort((a, b) =>
        String(a.created_at || "").localeCompare(String(b.created_at || ""))
      ),
    }));

  const kpis: LitigiosMultasKpis = {
    totalMultas: items.length,
    montoTotalSancion: items.reduce((s, m) => s + Number(m.monto_sancion || 0), 0),
    pendientesCount: items.filter((m) => m.estado === "PENDIENTE").length,
    montoPendiente: items
      .filter((m) => m.estado === "PENDIENTE")
      .reduce((s, m) => s + Number(m.monto_sancion || 0), 0),
    pagadasCount: items.filter((m) => m.estado === "PAGADA").length,
    montoPagado: items
      .filter((m) => m.estado === "PAGADA")
      .reduce((s, m) => s + Number(m.monto_sancion || 0), 0),
  };

  return { items, kpis };
}

/**
 * Carga completa de Litigios: Juicios desde supabaseBrowser.
 */
export async function fetchLitigiosJuiciosBrowser(): Promise<{
  items: LitigioJuicio[];
  kpis: LitigiosJuiciosKpis;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [juicios, audiencias] = await Promise.all([
    fetchAllAuthenticated<LitigioJuicio>("litigios_juicios", {
      select: "*",
    }),
    fetchAllAuthenticated<LitigioAudienciaJuicio>("litigios_audiencias_juicio", {
      select: "*",
    }),
  ]);

  if (juicios.length === 0) return null;

  const audMap = new Map<string, LitigioAudienciaJuicio[]>();
  for (const a of audiencias) {
    const list = audMap.get(a.juicio_id) || [];
    list.push(a);
    audMap.set(a.juicio_id, list);
  }

  const items: LitigioJuicio[] = [...juicios]
    .sort((a, b) =>
      String(b.created_at || "").localeCompare(String(a.created_at || ""))
    )
    .map((j) => {
      const cuantiaClp =
        j.cuantia_clp !== undefined ? Number(j.cuantia_clp) : Number(j.cuantia || 0);
      let juicAudiencias = [...(audMap.get(j.id) || [])];
      if (juicAudiencias.length === 0) {
        if (j.primera_audiencia_fecha) {
          juicAudiencias.push({
            id: `aud-leg-1-${j.id}`,
            juicio_id: j.id,
            numero_audiencia: 1,
            fecha_audiencia: j.primera_audiencia_fecha,
            resultado_dictamen: j.primera_audiencia_resultado || "Audiencia registrada",
            created_at: j.created_at || new Date().toISOString(),
          });
        }
        if (j.segunda_audiencia_fecha) {
          juicAudiencias.push({
            id: `aud-leg-2-${j.id}`,
            juicio_id: j.id,
            numero_audiencia: 2,
            fecha_audiencia: j.segunda_audiencia_fecha,
            resultado_dictamen: j.segunda_audiencia_resultado || "Audiencia registrada",
            created_at: j.created_at || new Date().toISOString(),
          });
        }
      }
      juicAudiencias.sort((a, b) =>
        String(a.fecha_audiencia || "").localeCompare(String(b.fecha_audiencia || ""))
      );
      return {
        ...j,
        cuantia_clp: cuantiaClp,
        cuantia: cuantiaClp,
        audiencias: juicAudiencias,
      };
    });

  const kpis: LitigiosJuiciosKpis = {
    totalJuicios: items.length,
    cuantiaTotal: items.reduce((s, j) => s + Number(j.cuantia_clp ?? j.cuantia ?? 0), 0),
    enTramitacionCount: items.filter((j) => j.estado !== "CONCLUIDO").length,
    cuantiaEnTramitacion: items
      .filter((j) => j.estado !== "CONCLUIDO")
      .reduce((s, j) => s + Number(j.cuantia_clp ?? j.cuantia ?? 0), 0),
    concluidosCount: items.filter((j) => j.estado === "CONCLUIDO").length,
    cuantiaConcluida: items
      .filter((j) => j.estado === "CONCLUIDO")
      .reduce((s, j) => s + Number(j.cuantia_clp ?? j.cuantia ?? 0), 0),
  };

  return { items, kpis };
}

/**
 * Carga completa de Litigios: Comparendos desde supabaseBrowser.
 */
export async function fetchLitigiosComparendosBrowser(): Promise<{
  items: LitigioComparendo[];
  kpis: LitigiosComparendosKpis;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [comparendos, cuotas] = await Promise.all([
    fetchAllAuthenticated<LitigioComparendo>("litigios_comparendos", {
      select: "*",
    }),
    fetchAllAuthenticated<CuotaComparendo>("litigios_cuotas_comparendo", {
      select: "*",
    }),
  ]);

  if (comparendos.length === 0) return null;

  const cuotasMap = new Map<string, CuotaComparendo[]>();
  for (const c of cuotas) {
    const list = cuotasMap.get(c.comparendo_id) || [];
    list.push(c);
    cuotasMap.set(c.comparendo_id, list);
  }

  const items: LitigioComparendo[] = [...comparendos]
    .sort((a, b) =>
      String(b.fecha_comparendo || "").localeCompare(String(a.fecha_comparendo || ""))
    )
    .map((comp) => ({
      ...comp,
      cuotas: [...(cuotasMap.get(comp.id) || [])].sort(
        (a, b) => Number(a.numero_cuota || 0) - Number(b.numero_cuota || 0)
      ),
    }));

  let montoAcuerdosTotal = 0;
  let montoPendiente = 0;
  let montoSaldado = 0;
  let pendientesCount = 0;
  let saldadosCount = 0;

  for (const c of items) {
    const total = Number(c.monto_acuerdo_total || 0);
    const compCuotas = c.cuotas || [];
    const pagadoCuotas = compCuotas
      .filter((q) => q.estado_cuota === "PAGADA")
      .reduce((acc, q) => acc + Number(q.monto_cuota || 0), 0);
    const pendienteCuotas = compCuotas
      .filter((q) => q.estado_cuota === "PENDIENTE")
      .reduce((acc, q) => acc + Number(q.monto_cuota || 0), 0);

    if (c.estado === "DESISTIDO" || c.estado === "CERRADO") {
      montoAcuerdosTotal += pagadoCuotas;
      montoSaldado += pagadoCuotas;
    } else if (c.estado === "PAGADO") {
      montoAcuerdosTotal += total > 0 ? total : pagadoCuotas;
      saldadosCount += 1;
      montoSaldado += compCuotas.length > 0 ? pagadoCuotas : total;
    } else {
      montoAcuerdosTotal += total;
      pendientesCount += 1;
      montoPendiente += compCuotas.length > 0 ? pendienteCuotas : total;
      montoSaldado += pagadoCuotas;
    }
  }

  return {
    items,
    kpis: {
      totalComparendos: items.length,
      montoAcuerdosTotal,
      pendientesCount,
      montoPendiente,
      saldadosCount,
      montoSaldado,
    },
  };
}

/**
 * Carga completa de Calendario de Litigios desde supabaseBrowser.
 */
export async function fetchCalendarioLitigiosBrowser(): Promise<{
  items: EventoCalendarioLitigio[];
  kpis: CalendarioLitigiosKpis;
} | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const itemsRaw = await fetchAllAuthenticated<EventoCalendarioLitigio>(
    "vista_calendario_litigios",
    { select: "*" }
  );

  if (itemsRaw.length === 0) return null;

  const items = [...itemsRaw].sort((a, b) =>
    String(a.fecha_evento || "").localeCompare(String(b.fecha_evento || ""))
  );

  const currentMonth = new Date().toISOString().slice(0, 7);
  return {
    items,
    kpis: {
      eventosEsteMes: items.filter((i) => String(i.fecha_evento || "").startsWith(currentMonth))
        .length,
      audienciasProgramadas: items.filter((i) => i.tipo_evento === "AUDIENCIA_JUICIO").length,
      multasComparendosProximos: items.filter((i) => i.tipo_evento !== "AUDIENCIA_JUICIO").length,
    },
  };
}

/**
 * Carga completa (>1.000 filas) de Match Flexline vs SII desde supabaseBrowser.
 */
export async function fetchMatchFlexlineBrowser(): Promise<MatchFlexlineResponse | null> {
  if (!(await hasBrowserAuthSession())) return null;

  const [siiDocs, flexDocs] = await Promise.all([
    fetchAllAuthenticated<FacturaCompraMatchSource>("facturas_compras", {
      select:
        "id, tipo_doc, folio, rut_proveedor, razon_social, fecha_docto, periodo_libro, condicion_pago, monto_total",
    }),
    fetchAllAuthenticated<FlexlineImportRow>("compras_flexline_import", {
      select:
        "id, key2_original, key2_normalizada, documento_flexline, rut_proveedor, nombre_proveedor, folio_flexline, fecha_emision, fecha_vencimiento, monto_total, periodo_libro, observacion, fecha_carga",
    }),
  ]);

  if (siiDocs.length === 0 && flexDocs.length === 0) return null;
  return buildMatchFlexlineResponse(siiDocs, flexDocs);
}
