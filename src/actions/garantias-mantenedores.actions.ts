"use server";

import { revalidatePath } from "next/cache";
import {
  createServerSupabaseClient,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import { readLocalDb, writeLocalDb } from "@/lib/supabase/local-fallback-db";
import {
  MantenedorMandante,
  MantenedorCompania,
  MantenedorEstadoGarantia,
} from "@/types/database.types";
import { normalizeRut } from "@/lib/utils";
import { assertIsAdmin } from "@/lib/auth/session";

// ============================================================================
// 1. MANTENEDOR: MANDANTES
// ============================================================================

export async function getMandantesAction(
  searchQuery?: string
): Promise<MantenedorMandante[]> {
  const q = searchQuery?.trim().toLowerCase();

  if (isServerSupabaseConfigured()) {
    try {
      const supabase = await createServerSupabaseClient();
      let query = supabase
        .from("mantenedor_mandantes")
        .select("*")
        .order("razon_social", { ascending: true });

      if (q) {
        query = query.or(
          `rut_mandante.ilike.%${q}%,razon_social.ilike.%${q}%,contacto_nombre.ilike.%${q}%`
        );
      }

      const { data, error } = await query;
      if (!error && data) {
        return data.map((m: any) => ({
          ...m,
          rut: m.rut_mandante,
        })) as MantenedorMandante[];
      }
    } catch {
      // Fallback a local DB si la tabla aún no existe en Supabase
    }
  }

  const db = readLocalDb();
  let list = [...(db.mantenedor_mandantes || [])];
  if (q) {
    list = list.filter(
      (m) =>
        (m.rut_mandante || m.rut || "").toLowerCase().includes(q) ||
        m.razon_social.toLowerCase().includes(q) ||
        (m.contacto_nombre || "").toLowerCase().includes(q) ||
        (m.contacto_email || "").toLowerCase().includes(q)
    );
  }
  return list
    .map((m) => ({
      ...m,
      rut: m.rut || m.rut_mandante,
      rut_mandante: m.rut_mandante || m.rut || "",
    }))
    .sort((a, b) => a.razon_social.localeCompare(b.razon_social));
}

export async function upsertMandanteAction(input: {
  id?: string;
  rut: string;
  razon_social: string;
  contacto_nombre?: string | null;
  contacto_email?: string | null;
  contacto_telefono?: string | null;
}): Promise<MantenedorMandante> {
  const auth = await assertIsAdmin();
  if (!auth.authorized) throw new Error(auth.error || "Acceso denegado.");

  const cleanRut = normalizeRut(input.rut);
  if (!cleanRut || !input.razon_social.trim()) {
    throw new Error("El RUT y la Razón Social del Mandante son obligatorios.");
  }

  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    const payload = {
      ...(input.id ? { id: input.id } : {}),
      rut_mandante: cleanRut,
      razon_social: input.razon_social.trim(),
      contacto_nombre: input.contacto_nombre?.trim() || null,
      contacto_email: input.contacto_email?.trim() || null,
      contacto_telefono: input.contacto_telefono?.trim() || null,
    };

    const { data, error } = await supabase
      .from("mantenedor_mandantes")
      .upsert(payload)
      .select()
      .single();

    if (error) {
      throw new Error(`Error al guardar Mandante en Supabase: ${error.message}`);
    }

    if (data) {
      revalidatePath("/configuracion/mandantes-companias");
      revalidatePath("/gestion-garantias/boletas-garantias");
      revalidatePath("/gestion-garantias/polizas-garantias");
      return {
        ...(data as any),
        rut: data.rut_mandante,
      } as MantenedorMandante;
    }
  }

  const db = readLocalDb();
  if (!db.mantenedor_mandantes) db.mantenedor_mandantes = [];

  const existingIndex = input.id
    ? db.mantenedor_mandantes.findIndex((m) => m.id === input.id)
    : db.mantenedor_mandantes.findIndex((m) => (m.rut_mandante || m.rut) === cleanRut);

  const nowIso = new Date().toISOString();
  let savedRecord: MantenedorMandante;

  if (existingIndex >= 0) {
    savedRecord = {
      ...db.mantenedor_mandantes[existingIndex],
      rut_mandante: cleanRut,
      rut: cleanRut,
      razon_social: input.razon_social.trim(),
      contacto_nombre: input.contacto_nombre?.trim() || null,
      contacto_email: input.contacto_email?.trim() || null,
      contacto_telefono: input.contacto_telefono?.trim() || null,
    };
    db.mantenedor_mandantes[existingIndex] = savedRecord;
  } else {
    savedRecord = {
      id: input.id || `man-${Date.now()}`,
      rut_mandante: cleanRut,
      rut: cleanRut,
      razon_social: input.razon_social.trim(),
      contacto_nombre: input.contacto_nombre?.trim() || null,
      contacto_email: input.contacto_email?.trim() || null,
      contacto_telefono: input.contacto_telefono?.trim() || null,
      created_at: nowIso,
    };
    db.mantenedor_mandantes.push(savedRecord);
  }

  writeLocalDb(db);
  revalidatePath("/configuracion/mandantes-companias");
  revalidatePath("/gestion-garantias/boletas-garantias");
  revalidatePath("/gestion-garantias/polizas-garantias");
  return savedRecord;
}

export async function deleteMandanteAction(id: string): Promise<void> {
  const auth = await assertIsAdmin();
  if (!auth.authorized) throw new Error(auth.error || "Acceso denegado.");

  if (!id) throw new Error("ID de Mandante no proporcionado.");

  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase
      .from("mantenedor_mandantes")
      .delete()
      .eq("id", id);

    if (error) {
      throw new Error(`Error al eliminar Mandante en Supabase: ${error.message}`);
    }

    revalidatePath("/configuracion/mandantes-companias");
    revalidatePath("/gestion-garantias/boletas-garantias");
    revalidatePath("/gestion-garantias/polizas-garantias");
    return;
  }

  const db = readLocalDb();
  if (db.mantenedor_mandantes) {
    db.mantenedor_mandantes = db.mantenedor_mandantes.filter((m) => m.id !== id);
    writeLocalDb(db);
  }

  revalidatePath("/configuracion/mandantes-companias");
  revalidatePath("/gestion-garantias/boletas-garantias");
  revalidatePath("/gestion-garantias/polizas-garantias");
}

// ============================================================================
// 2. MANTENEDOR: COMPAÑÍAS
// ============================================================================

export async function getCompaniasAction(
  searchQuery?: string
): Promise<MantenedorCompania[]> {
  const q = searchQuery?.trim().toLowerCase();

  if (isServerSupabaseConfigured()) {
    try {
      const supabase = await createServerSupabaseClient();
      let query = supabase
        .from("mantenedor_companias")
        .select("*")
        .order("razon_social", { ascending: true });

      if (q) {
        query = query.or(
          `rut_compania.ilike.%${q}%,razon_social.ilike.%${q}%,contacto_nombre.ilike.%${q}%`
        );
      }

      const { data, error } = await query;
      if (!error && data) {
        return data.map((c: any) => ({
          ...c,
          rut: c.rut_compania,
        })) as MantenedorCompania[];
      }
    } catch {
      // Fallback a local DB si la tabla aún no existe en Supabase
    }
  }

  const db = readLocalDb();
  let list = [...(db.mantenedor_companias || [])];
  if (q) {
    list = list.filter(
      (c) =>
        (c.rut_compania || c.rut || "").toLowerCase().includes(q) ||
        c.razon_social.toLowerCase().includes(q) ||
        (c.contacto_nombre || "").toLowerCase().includes(q) ||
        (c.contacto_email || "").toLowerCase().includes(q)
    );
  }
  return list
    .map((c) => ({
      ...c,
      rut: c.rut || c.rut_compania,
      rut_compania: c.rut_compania || c.rut || "",
    }))
    .sort((a, b) => a.razon_social.localeCompare(b.razon_social));
}

export async function upsertCompaniaAction(input: {
  id?: string;
  rut: string;
  razon_social: string;
  contacto_nombre?: string | null;
  contacto_email?: string | null;
  contacto_telefono?: string | null;
}): Promise<MantenedorCompania> {
  const auth = await assertIsAdmin();
  if (!auth.authorized) throw new Error(auth.error || "Acceso denegado.");

  const cleanRut = normalizeRut(input.rut);
  if (!cleanRut || !input.razon_social.trim()) {
    throw new Error("El RUT y la Razón Social de la Compañía son obligatorios.");
  }

  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    const payload = {
      ...(input.id ? { id: input.id } : {}),
      rut_compania: cleanRut,
      razon_social: input.razon_social.trim(),
      contacto_nombre: input.contacto_nombre?.trim() || null,
      contacto_email: input.contacto_email?.trim() || null,
      contacto_telefono: input.contacto_telefono?.trim() || null,
    };

    const { data, error } = await supabase
      .from("mantenedor_companias")
      .upsert(payload)
      .select()
      .single();

    if (error) {
      throw new Error(`Error al guardar Compañía en Supabase: ${error.message}`);
    }

    if (data) {
      revalidatePath("/configuracion/mandantes-companias");
      revalidatePath("/gestion-garantias/boletas-garantias");
      revalidatePath("/gestion-garantias/polizas-garantias");
      return {
        ...(data as any),
        rut: data.rut_compania,
      } as MantenedorCompania;
    }
  }

  const db = readLocalDb();
  if (!db.mantenedor_companias) db.mantenedor_companias = [];

  const existingIndex = input.id
    ? db.mantenedor_companias.findIndex((c) => c.id === input.id)
    : db.mantenedor_companias.findIndex((c) => (c.rut_compania || c.rut) === cleanRut);

  const nowIso = new Date().toISOString();
  let savedRecord: MantenedorCompania;

  if (existingIndex >= 0) {
    savedRecord = {
      ...db.mantenedor_companias[existingIndex],
      rut_compania: cleanRut,
      rut: cleanRut,
      razon_social: input.razon_social.trim(),
      contacto_nombre: input.contacto_nombre?.trim() || null,
      contacto_email: input.contacto_email?.trim() || null,
      contacto_telefono: input.contacto_telefono?.trim() || null,
    };
    db.mantenedor_companias[existingIndex] = savedRecord;
  } else {
    savedRecord = {
      id: input.id || `cia-${Date.now()}`,
      rut_compania: cleanRut,
      rut: cleanRut,
      razon_social: input.razon_social.trim(),
      contacto_nombre: input.contacto_nombre?.trim() || null,
      contacto_email: input.contacto_email?.trim() || null,
      contacto_telefono: input.contacto_telefono?.trim() || null,
      created_at: nowIso,
    };
    db.mantenedor_companias.push(savedRecord);
  }

  writeLocalDb(db);
  revalidatePath("/configuracion/mandantes-companias");
  revalidatePath("/gestion-garantias/boletas-garantias");
  revalidatePath("/gestion-garantias/polizas-garantias");
  return savedRecord;
}

export async function deleteCompaniaAction(id: string): Promise<void> {
  const auth = await assertIsAdmin();
  if (!auth.authorized) throw new Error(auth.error || "Acceso denegado.");

  if (!id) throw new Error("ID de Compañía no proporcionado.");

  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase
      .from("mantenedor_companias")
      .delete()
      .eq("id", id);

    if (error) {
      throw new Error(`Error al eliminar Compañía en Supabase: ${error.message}`);
    }

    revalidatePath("/configuracion/mandantes-companias");
    revalidatePath("/gestion-garantias/boletas-garantias");
    revalidatePath("/gestion-garantias/polizas-garantias");
    return;
  }

  const db = readLocalDb();
  if (db.mantenedor_companias) {
    db.mantenedor_companias = db.mantenedor_companias.filter((c) => c.id !== id);
    writeLocalDb(db);
  }

  revalidatePath("/configuracion/mandantes-companias");
  revalidatePath("/gestion-garantias/boletas-garantias");
  revalidatePath("/gestion-garantias/polizas-garantias");
}

// ============================================================================
// 3. MANTENEDOR: ESTADOS DE GESTIÓN (BOLETAS Y PÓLIZAS)
// ============================================================================

const DEFAULT_ESTADOS_GARANTIA_SEED: Array<{ nombre: string; orden: number }> = [
  { nombre: "En trámite de renovación", orden: 1 },
  { nombre: "Evaluación con créditos / finanzas", orden: 2 },
  { nombre: "En negociación con ejecutivos / banco", orden: 3 },
  { nombre: "Cotizando con nueva entidad", orden: 4 },
  { nombre: "Solicitud de devolución / finiquito", orden: 5 },
  { nombre: "Se consulta a cliente / esperando respuesta", orden: 6 },
  { nombre: "No se renovará", orden: 7 },
  { nombre: "Otra gestión", orden: 8 },
];

function buildFallbackEstadosGarantia(
  tipoDocumento: "BOLETA" | "POLIZA"
): MantenedorEstadoGarantia[] {
  const nowIso = new Date().toISOString();
  return DEFAULT_ESTADOS_GARANTIA_SEED.map((item, idx) => ({
    id: `fallback-${tipoDocumento.toLowerCase()}-${idx + 1}`,
    tipo_documento: tipoDocumento,
    nombre: item.nombre,
    orden: item.orden,
    activo: true,
    created_at: nowIso,
  }));
}

function revalidateGarantiasEstadosPaths() {
  revalidatePath("/configuracion/mandantes-companias");
  revalidatePath("/gestion-garantias/boletas-garantias");
  revalidatePath("/gestion-garantias/polizas-garantias");
}

export async function getEstadosGarantiasAction(params: {
  tipoDocumento: "BOLETA" | "POLIZA";
  onlyActive?: boolean;
  searchQuery?: string;
}): Promise<MantenedorEstadoGarantia[]> {
  const { tipoDocumento, onlyActive = false, searchQuery } = params;
  const q = searchQuery?.trim().toLowerCase();

  if (isServerSupabaseConfigured()) {
    try {
      const supabase = await createServerSupabaseClient();
      let query = supabase
        .from("mantenedor_estados_garantias")
        .select("*")
        .eq("tipo_documento", tipoDocumento)
        .order("orden", { ascending: true })
        .order("nombre", { ascending: true });

      if (onlyActive) {
        query = query.eq("activo", true);
      }

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        if (data.length === 0 && !q && !onlyActive) {
          try {
            const seedRows = DEFAULT_ESTADOS_GARANTIA_SEED.map((item) => ({
              tipo_documento: tipoDocumento,
              nombre: item.nombre,
              orden: item.orden,
              activo: true,
            }));
            const { data: seeded, error: seedErr } = await supabase
              .from("mantenedor_estados_garantias")
              .insert(seedRows)
              .select("*")
              .order("orden", { ascending: true })
              .order("nombre", { ascending: true });
            if (!seedErr && Array.isArray(seeded) && seeded.length > 0) {
              return seeded as MantenedorEstadoGarantia[];
            }
          } catch {
            // Si no es posible sembrar, continuar con fallback seguro
          }
        }

        let rows = data as MantenedorEstadoGarantia[];
        if (q) {
          rows = rows.filter((r) => r.nombre.toLowerCase().includes(q));
        }

        if (rows.length > 0 || !onlyActive) {
          return rows;
        }
      }
    } catch {
      // Fallback seguro si falla la consulta
    }
  }

  let fallback = buildFallbackEstadosGarantia(tipoDocumento);
  if (q) {
    fallback = fallback.filter((r) => r.nombre.toLowerCase().includes(q));
  }
  return fallback;
}

export async function crearEstadoGarantiaAction(input: {
  tipo_documento: "BOLETA" | "POLIZA";
  nombre: string;
  orden?: number;
  activo?: boolean;
}): Promise<{
  success: boolean;
  data?: MantenedorEstadoGarantia;
  error?: string;
}> {
  try {
    const auth = await assertIsAdmin();
    if (!auth.authorized) {
      return { success: false, error: auth.error || "Acceso denegado." };
    }

    const nombreLimpio = String(input.nombre || "").trim();
    if (!nombreLimpio) {
      return { success: false, error: "El nombre del estado es obligatorio." };
    }

    if (!isServerSupabaseConfigured()) {
      return { success: false, error: "Supabase no está configurado." };
    }

    const ordenNum = Number.isFinite(Number(input.orden))
      ? Math.max(0, Math.round(Number(input.orden)))
      : 10;
    const activoBool = input.activo !== undefined ? Boolean(input.activo) : true;

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase
      .from("mantenedor_estados_garantias")
      .insert({
        tipo_documento: input.tipo_documento,
        nombre: nombreLimpio,
        orden: ordenNum,
        activo: activoBool,
        updated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidateGarantiasEstadosPaths();
    return { success: true, data: data as MantenedorEstadoGarantia };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error al crear el estado.",
    };
  }
}

export async function editarEstadoGarantiaAction(input: {
  id: string;
  nombre: string;
  orden?: number;
  activo?: boolean;
}): Promise<{
  success: boolean;
  data?: MantenedorEstadoGarantia;
  error?: string;
}> {
  try {
    const auth = await assertIsAdmin();
    if (!auth.authorized) {
      return { success: false, error: auth.error || "Acceso denegado." };
    }

    const nombreLimpio = String(input.nombre || "").trim();
    if (!nombreLimpio) {
      return { success: false, error: "El nombre del estado es obligatorio." };
    }

    if (!input.id || input.id.startsWith("fallback-")) {
      return { success: false, error: "ID de estado no válido." };
    }

    if (!isServerSupabaseConfigured()) {
      return { success: false, error: "Supabase no está configurado." };
    }

    const ordenNum = Number.isFinite(Number(input.orden))
      ? Math.max(0, Math.round(Number(input.orden)))
      : 10;
    const activoBool = input.activo !== undefined ? Boolean(input.activo) : true;

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase
      .from("mantenedor_estados_garantias")
      .update({
        nombre: nombreLimpio,
        orden: ordenNum,
        activo: activoBool,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.id)
      .select("*")
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidateGarantiasEstadosPaths();
    return { success: true, data: data as MantenedorEstadoGarantia };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error al editar el estado.",
    };
  }
}

export async function toggleEstadoGarantiaAction(input: {
  id: string;
  activo: boolean;
}): Promise<{
  success: boolean;
  data?: MantenedorEstadoGarantia;
  error?: string;
}> {
  try {
    const auth = await assertIsAdmin();
    if (!auth.authorized) {
      return { success: false, error: auth.error || "Acceso denegado." };
    }

    if (!input.id || input.id.startsWith("fallback-")) {
      return { success: false, error: "ID de estado no válido." };
    }

    if (!isServerSupabaseConfigured()) {
      return { success: false, error: "Supabase no está configurado." };
    }

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase
      .from("mantenedor_estados_garantias")
      .update({
        activo: Boolean(input.activo),
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.id)
      .select("*")
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidateGarantiasEstadosPaths();
    return { success: true, data: data as MantenedorEstadoGarantia };
  } catch (err) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : "Error al cambiar vigencia del estado.",
    };
  }
}

export async function eliminarEstadoGarantiaAction(id: string): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const auth = await assertIsAdmin();
    if (!auth.authorized) {
      return { success: false, error: auth.error || "Acceso denegado." };
    }

    if (!id || id.startsWith("fallback-")) {
      return { success: false, error: "ID de estado no válido." };
    }

    if (!isServerSupabaseConfigured()) {
      return { success: false, error: "Supabase no está configurado." };
    }

    const supabase = await createServerSupabaseClient();
    const { data: estadoRow } = await supabase
      .from("mantenedor_estados_garantias")
      .select("nombre, tipo_documento")
      .eq("id", id)
      .maybeSingle();

    if (estadoRow?.nombre) {
      const { data: inUse } = await supabase
        .from("historial_renovaciones_garantias")
        .select("id")
        .eq("estado_gestion", estadoRow.nombre)
        .limit(1);

      if (inUse && inUse.length > 0) {
        return {
          success: false,
          error: `No se puede eliminar "${estadoRow.nombre}" porque ya tiene registros en Bitácora. Puedes desactivarlo en su lugar.`,
        };
      }
    }

    const { error } = await supabase
      .from("mantenedor_estados_garantias")
      .delete()
      .eq("id", id);

    if (error) {
      return { success: false, error: error.message };
    }

    revalidateGarantiasEstadosPaths();
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error al eliminar el estado.",
    };
  }
}
