"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import {
  createServerSupabaseClient,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import { readLocalDb, writeLocalDb } from "@/lib/supabase/local-fallback-db";
import {
  FacturaVenta,
  GestionCobranza,
  PagoFactura,
  TipoGestionCobranza,
} from "@/types/database.types";
import { formatDateCL } from "@/lib/utils";
import { assertCanManage } from "@/lib/auth/session";
import {
  buildCarteraCobranzaData,
  type CarteraCobranzaData,
  type GestionCobranzaConFactura,
  type ResumenSemanaCobranza,
} from "@/lib/data/gestion-cobranza.shared";

export type {
  CarteraCobranzaData,
  GestionCobranzaConFactura,
  ResumenSemanaCobranza,
};

async function getCurrentSessionUser(): Promise<{ id?: string; nombre: string }> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get("tensacon_session")?.value;
    if (raw) {
      const parsed = JSON.parse(decodeURIComponent(raw));
      const nombreGestor = String(
        parsed.nombre_completo ||
          parsed.nombre ||
          parsed.name ||
          parsed.username ||
          parsed.usuario ||
          parsed.email ||
          "Usuario Sistema"
      ).trim();
      return {
        id: parsed.id ? String(parsed.id) : undefined,
        nombre: nombreGestor || "Usuario Sistema",
      };
    }
  } catch {
    // fallback
  }
  return { nombre: "Usuario Sistema" };
}

function safeRevalidate(path: string) {
  try {
    revalidatePath(path);
  } catch {
    // Ignorar si se ejecuta fuera del contexto de solicitud de Next.js (ej. scripts o tests)
  }
}

/**
 * Consulta la cartera de facturas pendientes de cobro (deuda_cliente > 0 y tipo_doc != 61)
 * asociando todas sus interacciones históricas de cobranza registradas.
 */
export async function getCarteraCobranzaAction(): Promise<CarteraCobranzaData> {
  let allFacturas: FacturaVenta[] = [];
  const pagosMap = new Map<string, PagoFactura[]>();
  const gestionesMap = new Map<string, GestionCobranza[]>();
  const allGestionesList: GestionCobranza[] = [];

  if (isServerSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();

    // Ejecutar las 3 consultas a Supabase en paralelo (incluyendo NC tipo_doc=61 para neteo en memoria)
    const [facturasRes, pagosRes, gestionesRes] = await Promise.all([
      supabase
        .from("facturas_ventas")
        .select("*, empresa_factoring_cliente(*)")
        .neq("tipo_doc", 46)
        .order("fecha_docto", { ascending: false })
        .order("folio", { ascending: false }),
      supabase.from("pagos_facturas").select("*"),
      supabase
        .from("gestiones_cobranza")
        .select("*")
        .order("created_at", { ascending: false }),
    ]);

    const { data: facturasData, error: facturasErr } = facturasRes;
    if (facturasErr) {
      console.warn("Error consultando facturas en Supabase:", facturasErr.message);
      const localDb = readLocalDb();
      allFacturas = localDb.facturas_ventas.filter((f) => Number(f.tipo_doc) !== 46);
    } else {
      allFacturas = (facturasData as FacturaVenta[]) || [];
    }

    const { data: supaPagos } = pagosRes;
    if (supaPagos) {
      for (const p of supaPagos as Array<Record<string, unknown>>) {
        const fid = String(p.factura_id || "");
        if (!fid) continue;
        const list = pagosMap.get(fid) || [];
        list.push({
          id: String(p.id),
          factura_id: fid,
          monto_pago: Number(p.monto_pagado ?? p.monto_pago ?? 0),
          fecha_pago: String(p.fecha_pago || ""),
          observacion: (p.observacion || p.comentario || null) as string | null,
          created_at: String(p.created_at || ""),
        });
        pagosMap.set(fid, list);
      }
    }

    const { data: gestionesData, error: gestionesErr } = gestionesRes;

    if (gestionesErr) {
      console.warn("[GestionCobranza] Error consultando gestiones_cobranza:", gestionesErr.message);
    } else if (gestionesData) {
      for (const g of gestionesData as Array<Record<string, unknown>>) {
        const fid = String(g.factura_id || "");
        const item: GestionCobranza = {
          id: String(g.id),
          factura_id: fid,
          tipo_gestion: (String(g.tipo_gestion || "LLAMADA").trim().toUpperCase() as TipoGestionCobranza),
          fecha_compromiso_pago: g.fecha_compromiso_pago ? String(g.fecha_compromiso_pago) : null,
          observaciones: String(g.observaciones || ""),
          contacto_nombre: g.contacto_nombre ? String(g.contacto_nombre) : null,
          contacto_telefono_email: g.contacto_telefono_email ? String(g.contacto_telefono_email) : null,
          usuario_id: g.usuario_id ? String(g.usuario_id) : null,
          usuario_nombre: g.usuario_nombre ? String(g.usuario_nombre).trim() : "Usuario Sistema",
          created_at: String(g.created_at || new Date().toISOString()),
        };
        allGestionesList.push(item);
        const list = gestionesMap.get(fid) || [];
        list.push(item);
        gestionesMap.set(fid, list);
      }
    }

    // Si Supabase respondió correctamente pero no tiene facturas, retornar estrictamente [] sin inyectar datos mock
  } else {
    // Modo Fallback Local
    const localDb = readLocalDb();
    const clientesMap = new Map(
      localDb.empresa_factoring_cliente.map((c) => [c.id, c])
    );

    allFacturas = localDb.facturas_ventas
      .filter((f) => Number(f.tipo_doc) !== 46)
      .map((f) => ({
        ...f,
        empresa_factoring_cliente: f.factoring_cliente_id
          ? clientesMap.get(f.factoring_cliente_id) || null
          : null,
      }));

    for (const p of localDb.pagos_facturas || []) {
      if (p.factura_id && Number(p.monto_pago) > 0) {
        const list = pagosMap.get(p.factura_id) || [];
        list.push(p);
        pagosMap.set(p.factura_id, list);
      }
    }

    for (const g of localDb.gestiones_cobranza || []) {
      allGestionesList.push(g);
      const list = gestionesMap.get(g.factura_id) || [];
      list.push(g);
      gestionesMap.set(g.factura_id, list);
    }
  }

  return buildCarteraCobranzaData(
    allFacturas,
    pagosMap,
    gestionesMap,
    allGestionesList
  );
}

export interface RegistrarGestionInput {
  facturaId: string;
  tipoGestion: TipoGestionCobranza;
  fechaCompromisoPago?: string | null;
  observaciones: string;
  contactoNombre?: string | null;
  contactoTelefonoEmail?: string | null;
  usuarioId?: string | null;
  usuarioNombre?: string | null;
}

/**
 * Registra una nueva gestión de cobranza asociada a una factura
 */
export async function registrarGestionCobranzaAction(
  input: RegistrarGestionInput
): Promise<{ success: boolean; gestion?: GestionCobranza; error?: string }> {
  const auth = await assertCanManage(["gestion_cobranza", "ventas_global"]);
  if (!auth.authorized) {
    return { success: false, error: auth.error };
  }

  try {
    if (!input.facturaId) {
      return { success: false, error: "ID de factura requerido." };
    }
    if (!input.observaciones || !input.observaciones.trim()) {
      return {
        success: false,
        error: "Debe ingresar una observación o nota sobre la gestión realizada.",
      };
    }

    const sessionUser = await getCurrentSessionUser();
    const activeUserId = input.usuarioId || sessionUser.id || null;
    const defaultUser =
      sessionUser.nombre && sessionUser.nombre !== "Usuario Sistema"
        ? sessionUser.nombre
        : input.usuarioNombre?.trim() || "Usuario Sistema";

    const nowIso = new Date().toISOString();
    const cleanCompromiso = input.fechaCompromisoPago?.trim() || null;

    const newGestion: GestionCobranza = {
      id: `gc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      factura_id: input.facturaId,
      tipo_gestion: input.tipoGestion,
      fecha_compromiso_pago: cleanCompromiso,
      observaciones: input.observaciones.trim(),
      contacto_nombre: input.contactoNombre?.trim() || null,
      contacto_telefono_email: input.contactoTelefonoEmail?.trim() || null,
      usuario_id: activeUserId,
      usuario_nombre: defaultUser,
      created_at: nowIso,
    };

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      const { data, error } = await supabase
        .from("gestiones_cobranza")
        .insert({
          factura_id: String(input.facturaId),
          tipo_gestion: String(input.tipoGestion).toUpperCase(),
          fecha_compromiso_pago: cleanCompromiso,
          observaciones: input.observaciones.trim(),
          contacto_nombre: input.contactoNombre?.trim() || null,
          contacto_telefono_email: input.contactoTelefonoEmail?.trim() || null,
          usuario_id: activeUserId,
          usuario_nombre: defaultUser,
          created_at: nowIso,
        })
        .select()
        .single();

      if (error) {
        console.error("[GestionCobranza] Error insertando:", error.message);
        throw new Error(`Error al guardar gestión: ${error.message}`);
      } else if (data) {
        newGestion.id = String(data.id);
        newGestion.created_at = String(data.created_at || nowIso);
        // Mantener espejo en fallback local
        const db = readLocalDb();
        if (!db.gestiones_cobranza) db.gestiones_cobranza = [];
        db.gestiones_cobranza.unshift(newGestion);
        writeLocalDb(db);
      }
    } else {
      const db = readLocalDb();
      if (!db.gestiones_cobranza) db.gestiones_cobranza = [];
      db.gestiones_cobranza.unshift(newGestion);
      writeLocalDb(db);
    }

    safeRevalidate("/ventas-tensacon/gestion-cobranza");
    safeRevalidate("/finanzas/facturas-ventas");
    return { success: true, gestion: newGestion };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error inesperado al registrar gestión";
    return { success: false, error: msg };
  }
}

export interface RegistrarGestionLoteInput {
  facturaIds: string[];
  tipoGestion: TipoGestionCobranza;
  fechaCompromisoPago?: string | null;
  observaciones: string;
  contactoNombre?: string | null;
  contactoTelefonoEmail?: string | null;
  usuarioId?: string | null;
  usuarioNombre?: string | null;
}

/**
 * Registra una misma gestión de cobranza en lote para múltiples facturas
 */
export async function registrarGestionCobranzaLoteAction(
  input: RegistrarGestionLoteInput
): Promise<{ success: boolean; count: number; error?: string }> {
  const auth = await assertCanManage(["gestion_cobranza", "ventas_global"]);
  if (!auth.authorized) {
    return { success: false, count: 0, error: auth.error };
  }

  try {
    if (!input.facturaIds || input.facturaIds.length === 0) {
      return {
        success: false,
        count: 0,
        error: "Debe seleccionar al menos una factura para registrar la gestión en lote.",
      };
    }
    if (!input.observaciones || !input.observaciones.trim()) {
      return {
        success: false,
        count: 0,
        error: "Debe ingresar una observación o nota sobre la gestión realizada.",
      };
    }

    const sessionUser = await getCurrentSessionUser();
    const activeUserId = input.usuarioId || sessionUser.id || null;
    const activeUserName =
      sessionUser.nombre && sessionUser.nombre !== "Usuario Sistema"
        ? sessionUser.nombre
        : input.usuarioNombre?.trim() || "Usuario Sistema";
    const nowIso = new Date().toISOString();
    const cleanCompromiso = input.fechaCompromisoPago?.trim() || null;

    const newGestiones: GestionCobranza[] = input.facturaIds.map((facturaId, idx) => ({
      id: `gc-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      factura_id: facturaId,
      tipo_gestion: input.tipoGestion,
      fecha_compromiso_pago: cleanCompromiso,
      observaciones: input.observaciones.trim(),
      contacto_nombre: input.contactoNombre?.trim() || null,
      contacto_telefono_email: input.contactoTelefonoEmail?.trim() || null,
      usuario_id: activeUserId,
      usuario_nombre: activeUserName,
      created_at: nowIso,
    }));

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      const recordsToInsert = input.facturaIds.map((facturaId) => ({
        factura_id: String(facturaId),
        tipo_gestion: String(input.tipoGestion).toUpperCase(),
        fecha_compromiso_pago: cleanCompromiso,
        observaciones: input.observaciones.trim(),
        contacto_nombre: input.contactoNombre?.trim() || null,
        contacto_telefono_email: input.contactoTelefonoEmail?.trim() || null,
        usuario_id: activeUserId,
        usuario_nombre: activeUserName,
        created_at: nowIso,
      }));

      const { data, error } = await supabase
        .from("gestiones_cobranza")
        .insert(recordsToInsert)
        .select();

      if (error) {
        throw new Error(`Error al registrar gestiones de cobranza en Supabase: ${error.message}`);
      } else if (data) {
        const db = readLocalDb();
        if (!db.gestiones_cobranza) db.gestiones_cobranza = [];
        const syncedGestiones = (data as Array<Record<string, unknown>>).map((d) => ({
          id: String(d.id),
          factura_id: String(d.factura_id),
          tipo_gestion: (d.tipo_gestion as TipoGestionCobranza) || input.tipoGestion,
          fecha_compromiso_pago: d.fecha_compromiso_pago ? String(d.fecha_compromiso_pago) : null,
          observaciones: String(d.observaciones || input.observaciones.trim()),
          contacto_nombre: d.contacto_nombre ? String(d.contacto_nombre) : null,
          contacto_telefono_email: d.contacto_telefono_email ? String(d.contacto_telefono_email) : null,
          usuario_id: d.usuario_id ? String(d.usuario_id) : activeUserId,
          usuario_nombre: d.usuario_nombre ? String(d.usuario_nombre) : activeUserName,
          created_at: String(d.created_at || nowIso),
        }));
        db.gestiones_cobranza.unshift(...syncedGestiones);
        writeLocalDb(db);
      }
    } else {
      const db = readLocalDb();
      if (!db.gestiones_cobranza) db.gestiones_cobranza = [];
      db.gestiones_cobranza.unshift(...newGestiones);
      writeLocalDb(db);
    }

    safeRevalidate("/ventas-tensacon/gestion-cobranza");
    safeRevalidate("/finanzas/facturas-ventas");
    return { success: true, count: input.facturaIds.length };
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "Error inesperado al registrar gestión en lote";
    return { success: false, count: 0, error: msg };
  }
}
