"use server";

import { revalidatePath } from "next/cache";
import * as XLSX from "xlsx";
import {
  createServerSupabaseClient,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import { assertIsAdmin, getServerUserSession } from "@/lib/auth/session";
import { getModuleAccess } from "@/lib/permissions";
import {
  buildCanonicalCompraKey,
  normalizeFolio,
  normalizeKey2ToCanonical,
  normalizePeriodoLibro,
  normalizeRut,
  parseExcelAmount,
  parseExcelDate,
} from "@/lib/match-flexline-utils";
import {
  buildMatchFlexlineResponse,
  type FacturaCompraMatchSource,
  type FlexlineImportRow,
  type MatchFlexlineCorrectaRow,
  type MatchFlexlineFaltanteRow,
  type MatchFlexlineKPIs,
  type MatchFlexlineMalIngresadaRow,
  type MatchFlexlinePeriodDataset,
  type MatchFlexlineResponse,
  type MotivoMalIngresada,
} from "@/lib/data/match-flexline.shared";

export type {
  FlexlineImportRow,
  MatchFlexlineCorrectaRow,
  MatchFlexlineFaltanteRow,
  MatchFlexlineKPIs,
  MatchFlexlineMalIngresadaRow,
  MatchFlexlinePeriodDataset,
  MatchFlexlineResponse,
  MotivoMalIngresada,
};

/**
 * Lectura paginada sin límite de 1.000 filas de Supabase PostgREST.
 * Ordena por `id` ascendente para garantizar paginación determinista.
 */
async function fetchAllTableRows<T>(
  tableName: string,
  columns: string
): Promise<T[]> {
  const supabase = await createServerSupabaseClient();
  const pageSize = 1000;
  let from = 0;
  const allRows: T[] = [];

  while (true) {
    const { data, error } = await supabase
      .from(tableName)
      .select(columns)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) {
      console.warn(`[match-flexline] Error leyendo ${tableName}: ${error.message}`);
      return allRows;
    }

    const batch = (data || []) as T[];
    allRows.push(...batch);

    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return allRows;
}

/**
 * Obtiene todas las llaves `key2_normalizada` ya existentes en `compras_flexline_import`
 * (paginado sin límite de 1.000 filas) para deduplicación incremental.
 */
export async function getExistingFlexlineKeysAction(): Promise<{
  success: boolean;
  keys?: string[];
  error?: string;
}> {
  try {
    await assertIsAdmin();

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const rows = await fetchAllTableRows<{ key2_normalizada: string }>(
      "compras_flexline_import",
      "key2_normalizada"
    );

    const keys = rows
      .map((r) => String(r.key2_normalizada || "").trim().toUpperCase())
      .filter(Boolean);

    return { success: true, keys };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Error consultando llaves existentes en Flexline.";
    return { success: false, error: message };
  }
}

/**
 * Vacía por completo la tabla `compras_flexline_import` (solo perfil ADMINISTRADOR).
 */
export async function vaciarMatchFlexlineAction(): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    await assertIsAdmin();

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const supabase = await createServerSupabaseClient();
    const { error } = await supabase
      .from("compras_flexline_import")
      .delete()
      .not("id", "is", null);

    if (error) {
      return {
        success: false,
        error: `Error al vaciar la base Flexline: ${error.message}`,
      };
    }

    revalidatePath("/compras-tensacon/match-flexline");
    return { success: true };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Error inesperado al vaciar Flexline.";
    return { success: false, error: message };
  }
}

export async function vaciarMalIngresadasFlexlineAction(
  flexlineIds: string[]
): Promise<{
  success: boolean;
  eliminados?: number;
  error?: string;
}> {
  try {
    const session = await getServerUserSession();
    const { canManage } = getModuleAccess(session, [
      "match_flexline",
      "compras_global",
    ]);
    if (!canManage) {
      return {
        success: false,
        error: "No tienes permisos para eliminar registros de Match Flexline.",
      };
    }

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const idsUnicos = Array.from(new Set(flexlineIds.filter(Boolean)));
    if (idsUnicos.length === 0) {
      return { success: true, eliminados: 0 };
    }

    const supabase = await createServerSupabaseClient();
    const chunkSize = 200;
    for (let i = 0; i < idsUnicos.length; i += chunkSize) {
      const lote = idsUnicos.slice(i, i + chunkSize);
      const { error } = await supabase
        .from("compras_flexline_import")
        .delete()
        .in("id", lote);

      if (error) {
        return { success: false, error: error.message };
      }
    }

    revalidatePath("/compras-tensacon/match-flexline");
    return { success: true, eliminados: idsUnicos.length };
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : "Error al vaciar Mal Ingresadas.";
    return { success: false, error: message };
  }
}

/**
 * Inserta de forma incremental un bloque de filas nuevas en `compras_flexline_import`
 * (en lotes de 500 con upsert ignoreDuplicates), sin borrar los registros previos.
 */
export async function importarMatchFlexlineChunkAction(
  rows: FlexlineImportRow[],
  options: { isFinalChunk: boolean }
): Promise<{
  success: boolean;
  insertedInChunk?: number;
  totalSavedInDb?: number;
  error?: string;
}> {
  try {
    await assertIsAdmin();

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const supabase = await createServerSupabaseClient();

    const BATCH_SIZE = 500;
    const normalizedRows = rows.map((r) => ({
      ...r,
      periodo_libro:
        normalizePeriodoLibro(r.periodo_libro, r.fecha_emision) ||
        r.periodo_libro ||
        "",
    }));

    for (let start = 0; start < normalizedRows.length; start += BATCH_SIZE) {
      const batch = normalizedRows.slice(start, start + BATCH_SIZE);
      const { error: upsertError } = await supabase
        .from("compras_flexline_import")
        .upsert(batch, {
          onConflict: "key2_normalizada",
          ignoreDuplicates: true,
        });

      if (upsertError) {
        return {
          success: false,
          error: `Error insertando lote (${start + 1}-${start + batch.length}): ${upsertError.message}`,
        };
      }
    }

    let totalSavedInDb: number | undefined;
    if (options.isFinalChunk) {
      const { count, error: countError } = await supabase
        .from("compras_flexline_import")
        .select("id", { count: "exact", head: true });

      if (countError) {
        return {
          success: false,
          error: `Los datos se insertaron, pero falló la verificación final: ${countError.message}`,
        };
      }
      totalSavedInDb = count ?? 0;
      revalidatePath("/compras-tensacon/match-flexline");
    }

    return {
      success: true,
      insertedInChunk: rows.length,
      totalSavedInDb,
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Error inesperado al guardar lote en Supabase.";
    return { success: false, error: message };
  }
}

/**
 * Importa la planilla Excel de Flexline de forma incremental anti-duplicados (solo ADMINISTRADOR).
 */
export async function importarMatchFlexlineAction(formData: FormData): Promise<{
  success: boolean;
  importedCount?: number;
  omitidosPorExistirEnBase?: number;
  omitidosDuplicadosEnArchivo?: number;
  totalSavedInDb?: number;
  error?: string;
}> {
  try {
    await assertIsAdmin();

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return {
        success: false,
        error: "Debe seleccionar un archivo Excel (.xlsx o .xls).",
      };
    }

    const fileName = file.name.toLowerCase();
    if (!fileName.endsWith(".xlsx") && !fileName.endsWith(".xls")) {
      return {
        success: false,
        error: "Formato inválido. Solo se aceptan archivos .xlsx o .xls.",
      };
    }

    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(Buffer.from(arrayBuffer), { type: "buffer" });

    const targetSheetName = workbook.SheetNames.includes("Hoja1")
      ? "Hoja1"
      : workbook.SheetNames[0];

    if (!targetSheetName) {
      return {
        success: false,
        error: "El archivo Excel no contiene hojas legibles.",
      };
    }

    const sheet = workbook.Sheets[targetSheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: "",
    });

    if (rows.length === 0) {
      return {
        success: false,
        error: "La hoja seleccionada está vacía.",
      };
    }

    const existingRes = await getExistingFlexlineKeysAction();
    if (!existingRes.success) {
      return { success: false, error: existingRes.error };
    }
    const llavesEnBase = new Set<string>(existingRes.keys || []);
    const llavesEnMismoArchivo = new Set<string>();

    const ahoraIso = new Date().toISOString();
    const nuevosRegistrosParaInsertar: FlexlineImportRow[] = [];
    let omitidosPorExistirEnBase = 0;
    let omitidosDuplicadosEnArchivo = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!Array.isArray(row) || row.length === 0) continue;

      const rawDocumento = String(row[0] ?? "").trim();
      const rawRut = String(row[1] ?? "").trim();
      const rawProveedor = String(row[2] ?? "").trim();
      const rawNumDoc = String(row[3] ?? "").trim();
      const rawFechaEmision = row[4];
      const rawTotalG = row[6];
      const rawFechaVence = row[9];
      const rawObservacion = String(row[10] ?? "").trim();
      const rawPeriodoLibro = String(row[11] ?? "").trim();
      const rawTotalP = row[15];
      const rawDocCorto = String(row[17] ?? "").trim();
      const rawKey2 = String(row[18] ?? "").trim();

      if (
        i === 0 &&
        (rawKey2.toUpperCase() === "KEY2" ||
          rawRut.toUpperCase() === "RUT" ||
          rawDocumento.toUpperCase() === "DOCUMENTO")
      ) {
        continue;
      }

      const folioLimpio = normalizeFolio(rawDocCorto || rawNumDoc);
      const rutLimpio = normalizeRut(rawRut);
      const canonicalKey =
        buildCanonicalCompraKey(rutLimpio, folioLimpio) ||
        normalizeKey2ToCanonical(rawKey2);

      if (!canonicalKey || (!rutLimpio && !rawKey2)) {
        continue;
      }

      if (llavesEnBase.has(canonicalKey)) {
        omitidosPorExistirEnBase++;
        continue;
      }
      if (llavesEnMismoArchivo.has(canonicalKey)) {
        omitidosDuplicadosEnArchivo++;
        continue;
      }
      llavesEnMismoArchivo.add(canonicalKey);

      const montoG = parseExcelAmount(rawTotalG);
      const montoP = parseExcelAmount(rawTotalP);
      const montoFinal = montoG !== 0 ? montoG : montoP;
      const fechaEmisionIso = parseExcelDate(rawFechaEmision);

      nuevosRegistrosParaInsertar.push({
        key2_original: rawKey2 || canonicalKey,
        key2_normalizada: canonicalKey,
        documento_flexline: rawDocumento,
        rut_proveedor: rutLimpio,
        nombre_proveedor: rawProveedor,
        folio_flexline: folioLimpio,
        fecha_emision: fechaEmisionIso,
        fecha_vencimiento: parseExcelDate(rawFechaVence),
        monto_total: montoFinal,
        periodo_libro:
          normalizePeriodoLibro(rawPeriodoLibro, fechaEmisionIso) ||
          rawPeriodoLibro,
        observacion: rawObservacion,
        es_duplicado_excel: false,
        fecha_carga: ahoraIso,
      });
    }

    if (nuevosRegistrosParaInsertar.length === 0 && omitidosPorExistirEnBase === 0) {
      return {
        success: false,
        error:
          "No se encontraron filas válidas con Columna S (KEY2) o RUT + N° Doc en el archivo.",
      };
    }

    let totalSavedInDb = llavesEnBase.size;
    if (nuevosRegistrosParaInsertar.length > 0) {
      const res = await importarMatchFlexlineChunkAction(
        nuevosRegistrosParaInsertar,
        { isFinalChunk: true }
      );
      if (!res.success) {
        return { success: false, error: res.error };
      }
      totalSavedInDb = res.totalSavedInDb ?? llavesEnBase.size + nuevosRegistrosParaInsertar.length;
    }

    return {
      success: true,
      importedCount: nuevosRegistrosParaInsertar.length,
      omitidosPorExistirEnBase,
      omitidosDuplicadosEnArchivo,
      totalSavedInDb,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Error inesperado al importar Excel.";
    return { success: false, error: message };
  }
}

/**
 * Obtiene el universo completo (sin límite de 1.000 filas) de `facturas_compras` (SII)
 * y `compras_flexline_import`, ejecuta el motor de cruce por llave canónica `RUT|FOLIO`
 * y retorna las 3 pestañas y KPIs (globales y por cada período de libro SII).
 */
export async function getMatchFlexlineDataAction(): Promise<MatchFlexlineResponse> {
  const session = await getServerUserSession();
  const access = getModuleAccess(session, ["match_flexline", "compras_global"]);

  const emptyResponse: MatchFlexlineResponse = {
    faltantes: [],
    correctas: [],
    malIngresadas: [],
    kpis: {
      totalDocumentosSii: 0,
      totalMontoSii: 0,
      faltanPorIngresarCount: 0,
      faltanPorIngresarMonto: 0,
      ingresadasCorrectamenteCount: 0,
      ingresadasCorrectamenteMonto: 0,
      malIngresadasCount: 0,
      malIngresadasDiferenciaMonto: 0,
    },
    porPeriodo: {},
    totalFlexlineRows: 0,
    ultimaCarga: null,
    periodosDisponibles: [],
  };

  if (!access.canView || !isServerSupabaseConfigured()) {
    return emptyResponse;
  }

  const [siiDocs, flexDocs] = await Promise.all([
    fetchAllTableRows<FacturaCompraMatchSource>(
      "facturas_compras",
      "id, tipo_doc, folio, rut_proveedor, razon_social, fecha_docto, periodo_libro, condicion_pago, monto_total"
    ),
    fetchAllTableRows<FlexlineImportRow>(
      "compras_flexline_import",
      "id, key2_original, key2_normalizada, documento_flexline, rut_proveedor, nombre_proveedor, folio_flexline, fecha_emision, fecha_vencimiento, monto_total, periodo_libro, observacion, fecha_carga"
    ),
  ]);

  return buildMatchFlexlineResponse(siiDocs, flexDocs);
}
