import {
  FacturaVenta,
  GestionCobranza,
  PagoFactura,
} from "@/types/database.types";
import { normalizeRut } from "@/lib/utils";

export interface GestionCobranzaConFactura extends GestionCobranza {
  factura_folio: number;
  factura_razon_social: string;
  factura_rut_cliente: string;
  factura_deuda_cliente: number;
}

export interface ResumenSemanaCobranza {
  semanaKey: string;
  numeroSemana: number;
  anio: number;
  fechaInicioCL: string;
  fechaFinCL: string;
  tituloSemana: string;
  totalGestiones: number;
  montoCarteraGestionada: number;
  totalLlamadas: number;
  totalCorreos: number;
  totalWhatsapp: number;
  gestiones: GestionCobranzaConFactura[];
}

export interface CarteraCobranzaData {
  facturas: FacturaVenta[];
  totalCartera: number;
  totalConGestion: number;
  totalSinGestion: number;
  cantidadTotal: number;
  cantidadConGestion: number;
  cantidadSinGestion: number;
  resumenSemanas: ResumenSemanaCobranza[];
}

function getIsoWeekInfo(dateInput: Date | string): {
  semanaKey: string;
  numeroSemana: number;
  anio: number;
  fechaInicioCL: string;
  fechaFinCL: string;
  tituloSemana: string;
} {
  const rawDate = new Date(dateInput);
  const safeDate = isNaN(rawDate.getTime()) ? new Date() : rawDate;

  const fechaRegistroLocal = safeDate.toLocaleDateString("en-CA", {
    timeZone: "America/Santiago",
  });
  const [yStr, mStr, dStr] = fechaRegistroLocal.split("-");
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const day = parseInt(dStr, 10);

  const calDate = new Date(Date.UTC(y, m - 1, day));

  const target = new Date(Date.UTC(y, m - 1, day));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = target.getTime();
  target.setUTCMonth(0, 1);
  if (target.getUTCDay() !== 4) {
    target.setUTCMonth(0, 1 + ((4 - target.getUTCDay() + 7) % 7));
  }
  const weekNumber = 1 + Math.ceil((firstThursday - target.getTime()) / 604800000);
  const anio = new Date(firstThursday).getUTCFullYear();

  const currentDay = (calDate.getUTCDay() + 6) % 7;
  const monday = new Date(calDate.getTime());
  monday.setUTCDate(calDate.getUTCDate() - currentDay);
  const sunday = new Date(monday.getTime());
  sunday.setUTCDate(monday.getUTCDate() + 6);

  const formatCL = (dt: Date) => {
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = dt.getUTCFullYear();
    return `${dd}-${mm}-${yyyy}`;
  };

  const fechaInicioCL = formatCL(monday);
  const fechaFinCL = formatCL(sunday);
  const semanaKey = `${anio}-W${String(weekNumber).padStart(2, "0")}`;
  const tituloSemana = `Semana ${weekNumber} (${fechaInicioCL} al ${fechaFinCL})`;

  return {
    semanaKey,
    numeroSemana: weekNumber,
    anio,
    fechaInicioCL,
    fechaFinCL,
    tituloSemana,
  };
}

export function buildCarteraCobranzaData(
  allFacturas: FacturaVenta[],
  pagosMap: Map<string, PagoFactura[]>,
  gestionesMap: Map<string, GestionCobranza[]>,
  allGestionesList: GestionCobranza[]
): CarteraCobranzaData {
  const ncByTargetKey = new Map<string, number>();
  for (const doc of allFacturas) {
    if (Number(doc.tipo_doc) === 61 && doc.folio_docto_ref) {
      const rutNorm = normalizeRut(doc.rut_cliente);
      const refFolio = Number(doc.folio_docto_ref);
      const key = `${rutNorm}|${refFolio}`;
      ncByTargetKey.set(
        key,
        (ncByTargetKey.get(key) || 0) + Math.abs(Number(doc.monto_total || 0))
      );
    }
  }

  const pendingFacturas: FacturaVenta[] = [];
  const facturasById = new Map<string, FacturaVenta>();

  for (const f of allFacturas) {
    if (Number(f.tipo_doc) === 61 || Number(f.tipo_doc) === 46) continue;

    const fIdStr = String(f.id);
    const rutNorm = normalizeRut(f.rut_cliente);
    const totalNcFactura = ncByTargetKey.get(`${rutNorm}|${Number(f.folio)}`) || 0;
    const totalPagadoFactura = (pagosMap.get(fIdStr) || []).reduce(
      (acc, p) => acc + Number(p.monto_pago || 0),
      0
    );
    const saldoCalculado = Math.max(
      0,
      Number(f.monto_total || 0) - totalNcFactura - totalPagadoFactura
    );
    const sp = f.saldo_pendiente;
    const deuda =
      sp !== null && sp !== undefined
        ? Math.min(Math.max(0, Number(sp)), saldoCalculado)
        : Math.min(
            Math.max(0, Number(f.deuda_cliente ?? f.monto_neto_saldo ?? f.monto_total ?? 0)),
            saldoCalculado
          );

    if (deuda > 0) {
      const gestiones = gestionesMap.get(fIdStr) || [];
      gestiones.sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      const facturaEnriquecida: FacturaVenta = {
        ...f,
        id: fIdStr,
        deuda_cliente: deuda,
        saldo_pendiente: deuda,
        monto_neto_saldo: deuda,
        gestiones_cobranza: gestiones,
      };
      pendingFacturas.push(facturaEnriquecida);
      facturasById.set(fIdStr, facturaEnriquecida);
    }
  }

  pendingFacturas.sort((a, b) => Number(b.deuda_cliente ?? 0) - Number(a.deuda_cliente ?? 0));

  let totalCartera = 0;
  let totalConGestion = 0;
  let totalSinGestion = 0;
  let cantidadConGestion = 0;
  let cantidadSinGestion = 0;

  for (const f of pendingFacturas) {
    const deuda = Number(f.deuda_cliente ?? 0);
    totalCartera += deuda;
    const hasGestion = Boolean(f.gestiones_cobranza && f.gestiones_cobranza.length > 0);
    if (hasGestion) {
      totalConGestion += deuda;
      cantidadConGestion += 1;
    } else {
      totalSinGestion += deuda;
      cantidadSinGestion += 1;
    }
  }

  const semanasMap = new Map<
    string,
    {
      info: ReturnType<typeof getIsoWeekInfo>;
      gestiones: GestionCobranzaConFactura[];
      facturasIdsSet: Set<string>;
    }
  >();

  for (const g of allGestionesList) {
    const fact = facturasById.get(g.factura_id) || allFacturas.find((x) => x.id === g.factura_id);
    const folio = fact?.folio ?? 0;
    const razonSocial = fact?.razon_social ?? "Cliente no identificado";
    const rutCliente = fact?.rut_cliente ?? "-";
    const deudaCliente = fact ? Number(fact.deuda_cliente ?? fact.monto_neto_saldo ?? 0) : 0;

    const gestionEnriquecida: GestionCobranzaConFactura = {
      ...g,
      factura_folio: folio,
      factura_razon_social: razonSocial,
      factura_rut_cliente: rutCliente,
      factura_deuda_cliente: deudaCliente,
    };

    const weekInfo = getIsoWeekInfo(g.created_at);
    if (!semanasMap.has(weekInfo.semanaKey)) {
      semanasMap.set(weekInfo.semanaKey, {
        info: weekInfo,
        gestiones: [],
        facturasIdsSet: new Set(),
      });
    }

    const item = semanasMap.get(weekInfo.semanaKey)!;
    item.gestiones.push(gestionEnriquecida);
    item.facturasIdsSet.add(g.factura_id);
  }

  const resumenSemanas: ResumenSemanaCobranza[] = [];

  for (const [_, entry] of semanasMap) {
    entry.gestiones.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    let totalLlamadas = 0;
    let totalCorreos = 0;
    let totalWhatsapp = 0;

    for (const g of entry.gestiones) {
      if (g.tipo_gestion === "LLAMADA") totalLlamadas += 1;
      else if (g.tipo_gestion === "CORREO") totalCorreos += 1;
      else if (g.tipo_gestion === "WHATSAPP") totalWhatsapp += 1;
    }

    let montoCarteraGestionada = 0;
    for (const fid of entry.facturasIdsSet) {
      const f = facturasById.get(fid) || allFacturas.find((x) => x.id === fid);
      if (f) {
        montoCarteraGestionada += Number(f.deuda_cliente ?? f.monto_neto_saldo ?? 0);
      }
    }

    resumenSemanas.push({
      semanaKey: entry.info.semanaKey,
      numeroSemana: entry.info.numeroSemana,
      anio: entry.info.anio,
      fechaInicioCL: entry.info.fechaInicioCL,
      fechaFinCL: entry.info.fechaFinCL,
      tituloSemana: entry.info.tituloSemana,
      totalGestiones: entry.gestiones.length,
      montoCarteraGestionada,
      totalLlamadas,
      totalCorreos,
      totalWhatsapp,
      gestiones: entry.gestiones,
    });
  }

  resumenSemanas.sort((a, b) => {
    if (a.anio !== b.anio) return b.anio - a.anio;
    return b.numeroSemana - a.numeroSemana;
  });

  return {
    facturas: pendingFacturas,
    totalCartera,
    totalConGestion,
    totalSinGestion,
    cantidadTotal: pendingFacturas.length,
    cantidadConGestion,
    cantidadSinGestion,
    resumenSemanas,
  };
}
