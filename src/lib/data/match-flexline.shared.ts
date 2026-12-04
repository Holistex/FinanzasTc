import {
  buildCanonicalCompraKey,
  normalizeKey2ToCanonical,
  normalizePeriodoLibro,
  normalizeRut,
} from "@/lib/match-flexline-utils";

export interface MatchFlexlineFaltanteRow {
  id: string;
  key: string;
  tipo_doc: number;
  folio: number;
  rut_proveedor: string;
  razon_social: string;
  fecha_docto: string;
  condicion_pago: string;
  monto_total: number;
  periodo: string;
}

export interface MatchFlexlineCorrectaRow {
  id: string;
  key: string;
  tipo_doc: number;
  folio: number;
  rut_proveedor: string;
  razon_social: string;
  fecha_docto: string;
  monto_sii: number;
  monto_flexline: number;
  periodo_flexline: string;
  periodo: string;
}

export type MotivoMalIngresada =
  | "Diferencia de Monto"
  | "Error de Folio / No existe en SII"
  | "Duplicado en Flexline";

export interface MatchFlexlineMalIngresadaRow {
  id: string;
  flexline_id?: string;
  key2: string;
  tipo_doc?: number | string | null;
  motivo: MotivoMalIngresada;
  folio: string;
  rut_proveedor: string;
  proveedor: string;
  fecha_emision: string;
  monto_sii: number | null;
  monto_flexline: number;
  diferencia: number;
  periodo_flexline: string;
  periodo: string;
}

export interface MatchFlexlineKPIs {
  totalDocumentosSii: number;
  totalMontoSii: number;
  faltanPorIngresarCount: number;
  faltanPorIngresarMonto: number;
  ingresadasCorrectamenteCount: number;
  ingresadasCorrectamenteMonto: number;
  malIngresadasCount: number;
  malIngresadasDiferenciaMonto: number;
}

export interface MatchFlexlinePeriodDataset {
  faltantes: MatchFlexlineFaltanteRow[];
  correctas: MatchFlexlineCorrectaRow[];
  malIngresadas: MatchFlexlineMalIngresadaRow[];
  kpis: MatchFlexlineKPIs;
}

export interface MatchFlexlineResponse {
  faltantes: MatchFlexlineFaltanteRow[];
  correctas: MatchFlexlineCorrectaRow[];
  malIngresadas: MatchFlexlineMalIngresadaRow[];
  kpis: MatchFlexlineKPIs;
  porPeriodo: Record<string, MatchFlexlinePeriodDataset>;
  totalFlexlineRows: number;
  ultimaCarga: string | null;
  periodosDisponibles: string[];
}

export interface FacturaCompraMatchSource {
  id: string;
  tipo_doc: number;
  folio: number;
  rut_proveedor: string;
  razon_social: string;
  fecha_docto: string;
  periodo_libro?: string | null;
  condicion_pago: string | null;
  monto_total: number;
}

export interface FlexlineImportRow {
  id?: string;
  key2_original: string;
  key2_normalizada: string;
  documento_flexline: string;
  rut_proveedor: string;
  nombre_proveedor: string;
  folio_flexline: string;
  fecha_emision: string | null;
  fecha_vencimiento: string | null;
  monto_total: number;
  periodo_libro: string;
  observacion: string;
  es_duplicado_excel?: boolean;
  fecha_carga: string;
}

export function reconcileMatchFlexline(
  siiDocs: FacturaCompraMatchSource[],
  flexDocs: FlexlineImportRow[]
): MatchFlexlinePeriodDataset {
  const siiMap = new Map<string, FacturaCompraMatchSource[]>();
  for (const doc of siiDocs) {
    const key = buildCanonicalCompraKey(doc.rut_proveedor, doc.folio);
    if (!key) continue;
    const list = siiMap.get(key) || [];
    list.push(doc);
    siiMap.set(key, list);
  }

  const flexMap = new Map<string, FlexlineImportRow[]>();
  for (const row of flexDocs) {
    const key =
      buildCanonicalCompraKey(row.rut_proveedor, row.folio_flexline) ||
      normalizeKey2ToCanonical(row.key2_normalizada || row.key2_original);
    if (!key) continue;
    const list = flexMap.get(key) || [];
    list.push(row);
    flexMap.set(key, list);
  }

  const faltantes: MatchFlexlineFaltanteRow[] = [];
  const correctas: MatchFlexlineCorrectaRow[] = [];
  const malIngresadas: MatchFlexlineMalIngresadaRow[] = [];

  const UMBRAL_DIFERENCIA_MONTO = 1000;
  let totalMontoSii = 0;

  for (const doc of siiDocs) {
    const key = buildCanonicalCompraKey(doc.rut_proveedor, doc.folio);
    const montoSii = Math.round(Number(doc.monto_total || 0));
    totalMontoSii += montoSii;

    const periodo = normalizePeriodoLibro(doc.periodo_libro, doc.fecha_docto);
    const matchedFlex = key ? flexMap.get(key) : undefined;

    if (!matchedFlex || matchedFlex.length === 0) {
      faltantes.push({
        id: doc.id,
        key: key || `${normalizeRut(doc.rut_proveedor)}|${doc.folio}`,
        tipo_doc: Number(doc.tipo_doc || 33),
        folio: Number(doc.folio || 0),
        rut_proveedor: doc.rut_proveedor,
        razon_social: doc.razon_social,
        fecha_docto: doc.fecha_docto,
        condicion_pago: doc.condicion_pago || "CREDITO",
        monto_total: montoSii,
        periodo,
      });
    } else if (matchedFlex.length > 1) {
      matchedFlex.forEach((dupRow, idx) => {
        const montoFlex = Math.round(Number(dupRow.monto_total || 0));
        malIngresadas.push({
          id: `${doc.id}-dup-${dupRow.id || idx}`,
          flexline_id: dupRow.id,
          key2: dupRow.key2_original || key,
          tipo_doc: Number(doc.tipo_doc || 33),
          motivo: "Duplicado en Flexline",
          folio: String(doc.folio),
          rut_proveedor: doc.rut_proveedor,
          proveedor: doc.razon_social || dupRow.nombre_proveedor,
          fecha_emision: doc.fecha_docto || dupRow.fecha_emision || "",
          monto_sii: montoSii,
          monto_flexline: montoFlex,
          diferencia: montoSii - montoFlex,
          periodo_flexline: dupRow.periodo_libro || "-",
          periodo,
        });
      });
    } else {
      const primaryFlex = matchedFlex[0];
      const montoFlex = Math.round(Number(primaryFlex.monto_total || 0));
      const diff = montoSii - montoFlex;

      if (Math.abs(diff) >= UMBRAL_DIFERENCIA_MONTO) {
        malIngresadas.push({
          id: `${doc.id}-diff-${primaryFlex.id || "0"}`,
          flexline_id: primaryFlex.id,
          key2: primaryFlex.key2_original || key,
          tipo_doc: Number(doc.tipo_doc || 33),
          motivo: "Diferencia de Monto",
          folio: String(doc.folio),
          rut_proveedor: doc.rut_proveedor,
          proveedor: doc.razon_social || primaryFlex.nombre_proveedor,
          fecha_emision: doc.fecha_docto || primaryFlex.fecha_emision || "",
          monto_sii: montoSii,
          monto_flexline: montoFlex,
          diferencia: diff,
          periodo_flexline: primaryFlex.periodo_libro || "-",
          periodo,
        });
      } else {
        correctas.push({
          id: doc.id,
          key,
          tipo_doc: Number(doc.tipo_doc || 33),
          folio: Number(doc.folio || 0),
          rut_proveedor: doc.rut_proveedor,
          razon_social: doc.razon_social,
          fecha_docto: doc.fecha_docto,
          monto_sii: montoSii,
          monto_flexline: montoFlex,
          periodo_flexline: primaryFlex.periodo_libro || "-",
          periodo,
        });
      }
    }
  }

  for (const [key, flexRows] of flexMap.entries()) {
    if (siiMap.has(key)) continue;

    flexRows.forEach((row, idx) => {
      const periodo = normalizePeriodoLibro(row.periodo_libro, row.fecha_emision);
      const montoFlex = Math.round(Number(row.monto_total || 0));
      const docRaw = String(row.documento_flexline || "").toUpperCase();
      let inferredTipoDoc: number | string | null = row.documento_flexline || null;
      if (docRaw.includes("61") || docRaw.includes("NC") || docRaw.includes("CREDITO")) {
        inferredTipoDoc = 61;
      } else if (docRaw.includes("56") || docRaw.includes("ND") || docRaw.includes("DEBITO")) {
        inferredTipoDoc = 56;
      } else if (docRaw.includes("34") || docRaw.includes("EX")) {
        inferredTipoDoc = 34;
      } else if (docRaw.includes("33") || docRaw.includes("FA")) {
        inferredTipoDoc = 33;
      }

      malIngresadas.push({
        id: `flex-nosii-${row.id || key}-${idx}`,
        flexline_id: row.id,
        key2: row.key2_original || key,
        tipo_doc: inferredTipoDoc,
        motivo: idx > 0 ? "Duplicado en Flexline" : "Error de Folio / No existe en SII",
        folio: row.folio_flexline || "-",
        rut_proveedor: row.rut_proveedor || "-",
        proveedor: row.nombre_proveedor || "Sin Nombre",
        fecha_emision: row.fecha_emision || "",
        monto_sii: null,
        monto_flexline: montoFlex,
        diferencia: -montoFlex,
        periodo_flexline: row.periodo_libro || "-",
        periodo,
      });
    });
  }

  faltantes.sort((a, b) => (b.fecha_docto || "").localeCompare(a.fecha_docto || ""));
  correctas.sort((a, b) => (b.fecha_docto || "").localeCompare(a.fecha_docto || ""));
  malIngresadas.sort((a, b) =>
    (b.fecha_emision || "").localeCompare(a.fecha_emision || "")
  );

  return {
    faltantes,
    correctas,
    malIngresadas,
    kpis: {
      totalDocumentosSii: siiDocs.length,
      totalMontoSii,
      faltanPorIngresarCount: faltantes.length,
      faltanPorIngresarMonto: faltantes.reduce((sum, r) => sum + r.monto_total, 0),
      ingresadasCorrectamenteCount: correctas.length,
      ingresadasCorrectamenteMonto: correctas.reduce((sum, r) => sum + r.monto_sii, 0),
      malIngresadasCount: malIngresadas.length,
      malIngresadasDiferenciaMonto: malIngresadas.reduce(
        (sum, r) => sum + Math.abs(r.diferencia),
        0
      ),
    },
  };
}

export function buildMatchFlexlineResponse(
  siiDocs: FacturaCompraMatchSource[],
  flexDocs: FlexlineImportRow[]
): MatchFlexlineResponse {
  let ultimaCarga: string | null = null;
  for (const row of flexDocs) {
    if (row.fecha_carga && (!ultimaCarga || row.fecha_carga > ultimaCarga)) {
      ultimaCarga = row.fecha_carga;
    }
  }

  const conteoSIIPorPeriodo = new Map<string, number>();
  for (const doc of siiDocs) {
    const p = normalizePeriodoLibro(doc.periodo_libro);
    if (p && p.length >= 7) {
      conteoSIIPorPeriodo.set(p, (conteoSIIPorPeriodo.get(p) || 0) + 1);
    }
  }
  const periodosDisponibles = Array.from(conteoSIIPorPeriodo.entries())
    .filter(([, countSII]) => countSII > 0)
    .map(([periodo]) => periodo)
    .sort((a, b) => b.localeCompare(a));

  const globalResult = reconcileMatchFlexline(siiDocs, flexDocs);

  const porPeriodo: Record<string, MatchFlexlinePeriodDataset> = {};
  for (const p of periodosDisponibles) {
    const siiFiltradas = siiDocs.filter(
      (d) => normalizePeriodoLibro(d.periodo_libro) === p
    );
    const faltantesP = globalResult.faltantes.filter((r) => r.periodo === p);
    const correctasP = globalResult.correctas.filter((r) => r.periodo === p);
    const malIngresadasP = globalResult.malIngresadas.filter(
      (r) => r.periodo === p
    );

    porPeriodo[p] = {
      faltantes: faltantesP,
      correctas: correctasP,
      malIngresadas: malIngresadasP,
      kpis: {
        totalDocumentosSii: siiFiltradas.length,
        totalMontoSii: siiFiltradas.reduce(
          (acc, d) => acc + Number(d.monto_total || 0),
          0
        ),
        faltanPorIngresarCount: faltantesP.length,
        faltanPorIngresarMonto: faltantesP.reduce(
          (acc, r) => acc + Number(r.monto_total || 0),
          0
        ),
        ingresadasCorrectamenteCount: correctasP.length,
        ingresadasCorrectamenteMonto: correctasP.reduce(
          (acc, r) => acc + Number(r.monto_sii || 0),
          0
        ),
        malIngresadasCount: malIngresadasP.length,
        malIngresadasDiferenciaMonto: malIngresadasP.reduce(
          (acc, r) => acc + Math.abs(Number(r.diferencia || 0)),
          0
        ),
      },
    };
  }

  return {
    faltantes: globalResult.faltantes,
    correctas: globalResult.correctas,
    malIngresadas: globalResult.malIngresadas,
    kpis: globalResult.kpis,
    porPeriodo,
    totalFlexlineRows: flexDocs.length,
    ultimaCarga,
    periodosDisponibles,
  };
}
