"use server";

import { revalidatePath } from "next/cache";
import nodemailer from "nodemailer";
import {
  createServerSupabaseClient,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import { assertIsAdmin } from "@/lib/auth/session";
import {
  getPolizasGarantiasAction,
  getBoletasGarantiasAction,
} from "@/actions/garantias.actions";
import { getBancosAction } from "@/actions/mantenedores.actions";
import {
  filtrarGarantiasPorVencer,
  generarHtmlReporteConsolidadoGarantias,
} from "@/lib/emailReporteGarantias";
import { getFacturasComprasAction } from "@/actions/facturas-compras.actions";
import {
  filtrarFacturasComprasPendientes,
  generarHtmlReporteComprasPendientes,
} from "@/lib/emailReporteCompras";

const MODULO_CONSOLIDADO = "GARANTIAS_CONSOLIDADO";
const MODULO_LEGACY = "POLIZAS_GARANTIA";
const MODULO_COMPRAS = "FACTURAS_COMPRAS_PENDIENTES";

export interface ConfigReporteCorreo {
  modulo: string;
  activo: boolean;
  destinatarios: string[];
  ultimo_envio: string | null;
  updated_at: string | null;
}

function normalizeEmails(input: unknown): string[] {
  let rawList: string[] = [];
  if (Array.isArray(input)) {
    rawList = input.map((v) => String(v ?? ""));
  } else if (typeof input === "string" && input.trim()) {
    try {
      const parsed = JSON.parse(input);
      if (Array.isArray(parsed)) {
        rawList = parsed.map((v) => String(v ?? ""));
      } else {
        rawList = input.split(/[,;\s]+/);
      }
    } catch {
      rawList = input.split(/[,;\s]+/);
    }
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const seen = new Set<string>();
  const valid: string[] = [];

  for (const item of rawList) {
    const clean = item.trim().toLowerCase();
    if (clean && emailRegex.test(clean) && !seen.has(clean)) {
      seen.add(clean);
      valid.push(clean);
    }
  }
  return valid;
}

export async function obtenerConfigReporteGarantiasAction(): Promise<{
  success: boolean;
  data?: ConfigReporteCorreo;
  error?: string;
}> {
  try {
    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const supabase = await createServerSupabaseClient();
    const { data: consolidadoData, error: consolidadoErr } = await supabase
      .from("configuracion_reportes_correo")
      .select("*")
      .eq("modulo", MODULO_CONSOLIDADO)
      .maybeSingle();

    if (consolidadoErr) {
      return {
        success: false,
        error: `Error consultando configuración: ${consolidadoErr.message}`,
      };
    }

    let data = consolidadoData;

    if (!data) {
      const { data: legacyData, error: legacyErr } = await supabase
        .from("configuracion_reportes_correo")
        .select("*")
        .eq("modulo", MODULO_LEGACY)
        .maybeSingle();

      if (legacyErr) {
        return {
          success: false,
          error: `Error consultando configuración: ${legacyErr.message}`,
        };
      }
      data = legacyData;
    }

    if (!data) {
      return {
        success: true,
        data: {
          modulo: MODULO_CONSOLIDADO,
          activo: false,
          destinatarios: [],
          ultimo_envio: null,
          updated_at: null,
        },
      };
    }

    return {
      success: true,
      data: {
        modulo: MODULO_CONSOLIDADO,
        activo: Boolean(data.activo),
        destinatarios: normalizeEmails(data.destinatarios),
        ultimo_envio: data.ultimo_envio ? String(data.ultimo_envio) : null,
        updated_at: data.updated_at ? String(data.updated_at) : null,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Error inesperado al obtener la configuración.",
    };
  }
}

export async function obtenerConfigReportePolizasAction() {
  return obtenerConfigReporteGarantiasAction();
}

export async function guardarConfigReporteGarantiasAction(input: {
  activo: boolean;
  destinatarios: string[];
}): Promise<{
  success: boolean;
  data?: ConfigReporteCorreo;
  error?: string;
}> {
  try {
    const authCheck = await assertIsAdmin();
    if (!authCheck.authorized) {
      return {
        success: false,
        error:
          "Acceso denegado: Solo el perfil ADMINISTRADOR puede gestionar o enviar reportes por correo.",
      };
    }

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const destinatariosLimpios = normalizeEmails(input.destinatarios);
    const nowIso = new Date().toISOString();
    const supabase = await createServerSupabaseClient();

    const { data: existing, error: fetchErr } = await supabase
      .from("configuracion_reportes_correo")
      .select("id, ultimo_envio")
      .eq("modulo", MODULO_CONSOLIDADO)
      .maybeSingle();

    if (fetchErr) {
      return {
        success: false,
        error: `Error verificando configuración existente: ${fetchErr.message}`,
      };
    }

    if (existing?.id) {
      const { error: updateErr } = await supabase
        .from("configuracion_reportes_correo")
        .update({
          activo: Boolean(input.activo),
          destinatarios: destinatariosLimpios,
          frecuencia: "LUNES_A_VIERNES",
          updated_at: nowIso,
        })
        .eq("id", existing.id);

      if (updateErr) {
        return {
          success: false,
          error: `Error actualizando configuración: ${updateErr.message}`,
        };
      }
    } else {
      const { error: insertErr } = await supabase
        .from("configuracion_reportes_correo")
        .insert({
          modulo: MODULO_CONSOLIDADO,
          activo: Boolean(input.activo),
          destinatarios: destinatariosLimpios,
          frecuencia: "LUNES_A_VIERNES",
          updated_at: nowIso,
        });

      if (insertErr) {
        return {
          success: false,
          error: `Error guardando configuración: ${insertErr.message}`,
        };
      }
    }

    revalidatePath("/gestion-garantias/polizas-garantias");
    revalidatePath("/gestion-garantias/boletas-garantias");

    return {
      success: true,
      data: {
        modulo: MODULO_CONSOLIDADO,
        activo: Boolean(input.activo),
        destinatarios: destinatariosLimpios,
        ultimo_envio: existing?.ultimo_envio ? String(existing.ultimo_envio) : null,
        updated_at: nowIso,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Error inesperado al guardar la configuración.",
    };
  }
}

export async function guardarConfigReportePolizasAction(input: {
  activo: boolean;
  destinatarios: string[];
}) {
  return guardarConfigReporteGarantiasAction(input);
}

export async function enviarReporteConsolidadoGarantiasAction(
  destinatariosCustom?: string[],
  options?: { skipIfEmpty?: boolean; isCron?: boolean }
): Promise<{
  success: boolean;
  skipped?: boolean;
  reason?: string;
  destinatarios?: string[];
  totalPolizas?: number;
  totalBoletas?: number;
  ultimo_envio?: string;
  error?: string;
}> {
  try {
    if (!options?.isCron) {
      const authCheck = await assertIsAdmin();
      if (!authCheck.authorized) {
        return {
          success: false,
          error:
            "Acceso denegado: Solo el perfil ADMINISTRADOR puede gestionar o enviar reportes por correo.",
        };
      }
    }

    const gmailUser = (process.env.GMAIL_SMTP_USER || "").trim();
    const gmailPass = (process.env.GMAIL_SMTP_PASS || "").trim();
    if (!gmailUser || !gmailPass) {
      return {
        success: false,
        error:
          "Falta configurar GMAIL_SMTP_USER o GMAIL_SMTP_PASS en el servidor.",
      };
    }

    let destinatarios = normalizeEmails(destinatariosCustom);

    if (destinatarios.length === 0) {
      const configRes = await obtenerConfigReporteGarantiasAction();
      if (!configRes.success) {
        return { success: false, error: configRes.error };
      }
      destinatarios = configRes.data?.destinatarios || [];
    }

    if (destinatarios.length === 0) {
      return {
        success: false,
        error: "Debe configurar al menos un correo destinatario válido.",
      };
    }

    const [polizasRes, boletasRes, bancosList] = await Promise.all([
      getPolizasGarantiasAction(),
      getBoletasGarantiasAction(),
      getBancosAction(undefined, true),
    ]);

    const bancosMap = new Map<string, string>();
    for (const banco of bancosList || []) {
      if (banco.id && banco.nombre) {
        bancosMap.set(banco.id, banco.nombre);
      }
    }

    const boletasEnriched = (boletasRes.items || []).map((b) => {
      if (
        (!b.compania_razon_social || b.compania_razon_social === "No asignada") &&
        b.compania_id &&
        bancosMap.has(b.compania_id)
      ) {
        return {
          ...b,
          compania_razon_social: bancosMap.get(b.compania_id) || b.compania_razon_social,
        };
      }
      return b;
    });

    const ahora = new Date();
    const polizasPorVencer = filtrarGarantiasPorVencer(
      polizasRes.items || [],
      ahora
    );
    const boletasPorVencer = filtrarGarantiasPorVencer(boletasEnriched, ahora);

    if (
      options?.skipIfEmpty &&
      polizasPorVencer.length + boletasPorVencer.length === 0
    ) {
      return {
        success: true,
        skipped: true,
        totalPolizas: 0,
        totalBoletas: 0,
        reason:
          "No existen pólizas ni boletas próximas a vencer en los próximos 30 días.",
      };
    }

    const html = generarHtmlReporteConsolidadoGarantias({
      polizasPorVencer,
      boletasPorVencer,
      fechaReporte: ahora,
    });

    const fechaTitulo = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(ahora);

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
    });

    await transporter.sendMail({
      from: `"Finanzas Core Tensacon" <${gmailUser}>`,
      to: destinatarios.join(", "),
      subject: `[TENSACON] Alerta Garantías Por Vencer — ${polizasPorVencer.length} Pólizas y ${boletasPorVencer.length} Boletas | ${fechaTitulo}`,
      html,
    });

    const ultimoEnvioIso = ahora.toISOString();

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      const { data: existing } = await supabase
        .from("configuracion_reportes_correo")
        .select("id")
        .eq("modulo", MODULO_CONSOLIDADO)
        .maybeSingle();

      if (existing?.id) {
        await supabase
          .from("configuracion_reportes_correo")
          .update({
            ultimo_envio: ultimoEnvioIso,
            updated_at: ultimoEnvioIso,
          })
          .eq("id", existing.id);
      } else {
        await supabase.from("configuracion_reportes_correo").insert({
          modulo: MODULO_CONSOLIDADO,
          activo: false,
          destinatarios,
          ultimo_envio: ultimoEnvioIso,
          updated_at: ultimoEnvioIso,
        });
      }
    }

    revalidatePath("/gestion-garantias/polizas-garantias");
    revalidatePath("/gestion-garantias/boletas-garantias");

    return {
      success: true,
      destinatarios,
      totalPolizas: polizasPorVencer.length,
      totalBoletas: boletasPorVencer.length,
      ultimo_envio: ultimoEnvioIso,
    };
  } catch (err: any) {
    return {
      success: false,
      error:
        err?.message ||
        "Error inesperado al enviar el reporte consolidado de garantías.",
    };
  }
}

export async function enviarReportePolizasAction(
  destinatariosCustom?: string[],
  options?: { skipIfEmpty?: boolean; isCron?: boolean }
) {
  return enviarReporteConsolidadoGarantiasAction(destinatariosCustom, options);
}

export interface ConfigReporteCorreoRow {
  id?: string;
  modulo: string;
  nombre_reporte?: string | null;
  descripcion?: string | null;
  frecuencia?: string | null;
  hora_envio?: string | null;
  activo: boolean;
  destinatarios: string[];
  ultimo_envio: string | null;
  updated_at: string | null;
}

export async function listarReportesCorreoAction(): Promise<{
  success: boolean;
  data?: ConfigReporteCorreoRow[];
  error?: string;
}> {
  try {
    const authCheck = await assertIsAdmin();
    if (!authCheck.authorized) {
      return {
        success: false,
        error:
          "Acceso denegado: Solo el perfil ADMINISTRADOR puede consultar reportes automáticos.",
      };
    }

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase
      .from("configuracion_reportes_correo")
      .select("*")
      .order("modulo", { ascending: true });

    if (error) {
      return {
        success: false,
        error: `Error consultando reportes automáticos: ${error.message}`,
      };
    }

    const rows: ConfigReporteCorreoRow[] = (data || []).map((row: any) => ({
      id: row.id ? String(row.id) : undefined,
      modulo: String(row.modulo || ""),
      nombre_reporte: row.nombre_reporte ? String(row.nombre_reporte) : null,
      descripcion: row.descripcion ? String(row.descripcion) : null,
      frecuencia: row.frecuencia ? String(row.frecuencia) : null,
      hora_envio: row.hora_envio ? String(row.hora_envio) : null,
      activo: Boolean(row.activo),
      destinatarios: normalizeEmails(row.destinatarios),
      ultimo_envio: row.ultimo_envio ? String(row.ultimo_envio) : null,
      updated_at: row.updated_at ? String(row.updated_at) : null,
    }));

    const hasConsolidado = rows.some(
      (r) => r.modulo === MODULO_CONSOLIDADO
    );
    if (!hasConsolidado) {
      const legacy = rows.find((r) => r.modulo === MODULO_LEGACY);
      rows.unshift({
        modulo: MODULO_CONSOLIDADO,
        nombre_reporte:
          "Reporte Consolidado Garantías Por Vencer (Pólizas y Boletas)",
        descripcion:
          "Detalle tabular de pólizas y boletas con vencimiento entre 1 y 30 días.",
        frecuencia: legacy?.frecuencia || "LUNES_A_VIERNES",
        hora_envio: legacy?.hora_envio || "08:30",
        activo: legacy?.activo ?? false,
        destinatarios: legacy?.destinatarios || [],
        ultimo_envio: legacy?.ultimo_envio || null,
        updated_at: legacy?.updated_at || null,
      });
    }

    const hasCompras = rows.some((r) => r.modulo === MODULO_COMPRAS);
    if (!hasCompras) {
      rows.push({
        modulo: MODULO_COMPRAS,
        nombre_reporte: "Reporte Facturas de Compras Pendientes",
        descripcion:
          "Detalle de facturas vencidas, próximas a vencer y resumen de deuda por proveedor.",
        frecuencia: "LUNES_A_VIERNES",
        hora_envio: "08:30",
        activo: false,
        destinatarios: [],
        ultimo_envio: null,
        updated_at: null,
      });
    }

    return { success: true, data: rows };
  } catch (err: any) {
    return {
      success: false,
      error:
        err?.message || "Error inesperado al listar los reportes automáticos.",
    };
  }
}

export async function toggleReporteCorreoAction(
  modulo: string,
  activo: boolean
): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const authCheck = await assertIsAdmin();
    if (!authCheck.authorized) {
      return {
        success: false,
        error:
          "Acceso denegado: Solo el perfil ADMINISTRADOR puede modificar reportes automáticos.",
      };
    }

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const nowIso = new Date().toISOString();
    const supabase = await createServerSupabaseClient();
    const { data: existing, error: fetchErr } = await supabase
      .from("configuracion_reportes_correo")
      .select("id")
      .eq("modulo", modulo)
      .maybeSingle();

    if (fetchErr) {
      return {
        success: false,
        error: `Error verificando reporte: ${fetchErr.message}`,
      };
    }

    if (existing?.id) {
      const { error: updateErr } = await supabase
        .from("configuracion_reportes_correo")
        .update({ activo: Boolean(activo), updated_at: nowIso })
        .eq("id", existing.id);

      if (updateErr) {
        return {
          success: false,
          error: `Error actualizando estado: ${updateErr.message}`,
        };
      }
    } else {
      const { error: insertErr } = await supabase
        .from("configuracion_reportes_correo")
        .insert({
          modulo,
          activo: Boolean(activo),
          destinatarios: [],
          frecuencia: "LUNES_A_VIERNES",
          updated_at: nowIso,
        });

      if (insertErr) {
        return {
          success: false,
          error: `Error creando configuración: ${insertErr.message}`,
        };
      }
    }

    revalidatePath("/configuracion/eventos");
    revalidatePath("/gestion-garantias/polizas-garantias");
    revalidatePath("/gestion-garantias/boletas-garantias");

    return { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Error inesperado al cambiar estado del reporte.",
    };
  }
}

export async function guardarDestinatariosReporteCorreoAction(
  modulo: string,
  destinatarios: string[],
  frecuencia?: string
): Promise<{
  success: boolean;
  destinatarios?: string[];
  frecuencia?: string;
  error?: string;
}> {
  try {
    const authCheck = await assertIsAdmin();
    if (!authCheck.authorized) {
      return {
        success: false,
        error:
          "Acceso denegado: Solo el perfil ADMINISTRADOR puede editar destinatarios.",
      };
    }

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const destinatariosLimpios = normalizeEmails(destinatarios);
    const frecuenciaLimpia =
      frecuencia === "SEMANAL_LUNES" ? "SEMANAL_LUNES" : "LUNES_A_VIERNES";
    const nowIso = new Date().toISOString();
    const supabase = await createServerSupabaseClient();

    const { data: existing, error: fetchErr } = await supabase
      .from("configuracion_reportes_correo")
      .select("id")
      .eq("modulo", modulo)
      .maybeSingle();

    if (fetchErr) {
      return {
        success: false,
        error: `Error verificando reporte: ${fetchErr.message}`,
      };
    }

    if (existing?.id) {
      const updatePayload: Record<string, unknown> = {
        destinatarios: destinatariosLimpios,
        updated_at: nowIso,
      };
      if (frecuencia) {
        updatePayload.frecuencia = frecuenciaLimpia;
      }

      const { error: updateErr } = await supabase
        .from("configuracion_reportes_correo")
        .update(updatePayload)
        .eq("id", existing.id);

      if (updateErr) {
        return {
          success: false,
          error: `Error actualizando destinatarios: ${updateErr.message}`,
        };
      }
    } else {
      const { error: insertErr } = await supabase
        .from("configuracion_reportes_correo")
        .insert({
          modulo,
          activo: false,
          destinatarios: destinatariosLimpios,
          frecuencia: frecuenciaLimpia,
          updated_at: nowIso,
        });

      if (insertErr) {
        return {
          success: false,
          error: `Error guardando destinatarios: ${insertErr.message}`,
        };
      }
    }

    revalidatePath("/configuracion/eventos");
    revalidatePath("/gestion-garantias/polizas-garantias");
    revalidatePath("/gestion-garantias/boletas-garantias");
    revalidatePath("/compras-tensacon/facturas-compras");

    return {
      success: true,
      destinatarios: destinatariosLimpios,
      frecuencia: frecuenciaLimpia,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Error inesperado al guardar destinatarios.",
    };
  }
}

export async function obtenerConfigReporteComprasAction(): Promise<{
  success: boolean;
  data?: ConfigReporteCorreo & { frecuencia?: string };
  error?: string;
}> {
  try {
    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase
      .from("configuracion_reportes_correo")
      .select("*")
      .eq("modulo", MODULO_COMPRAS)
      .maybeSingle();

    if (error) {
      return {
        success: false,
        error: `Error consultando configuración: ${error.message}`,
      };
    }

    if (!data) {
      return {
        success: true,
        data: {
          modulo: MODULO_COMPRAS,
          activo: false,
          destinatarios: [],
          frecuencia: "LUNES_A_VIERNES",
          ultimo_envio: null,
          updated_at: null,
        },
      };
    }

    return {
      success: true,
      data: {
        modulo: MODULO_COMPRAS,
        activo: Boolean(data.activo),
        destinatarios: normalizeEmails(data.destinatarios),
        frecuencia: data.frecuencia
          ? String(data.frecuencia)
          : "LUNES_A_VIERNES",
        ultimo_envio: data.ultimo_envio ? String(data.ultimo_envio) : null,
        updated_at: data.updated_at ? String(data.updated_at) : null,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Error inesperado al obtener configuración.",
    };
  }
}

export async function guardarConfigReporteComprasAction(input: {
  activo: boolean;
  destinatarios: string[];
  frecuencia?: string;
}): Promise<{
  success: boolean;
  data?: ConfigReporteCorreo & { frecuencia?: string };
  error?: string;
}> {
  try {
    const authCheck = await assertIsAdmin();
    if (!authCheck.authorized) {
      return {
        success: false,
        error:
          "Acceso denegado: Solo el perfil ADMINISTRADOR puede gestionar o enviar reportes por correo.",
      };
    }

    if (!isServerSupabaseConfigured()) {
      return {
        success: false,
        error: "Supabase no está configurado en el servidor.",
      };
    }

    const destinatariosLimpios = normalizeEmails(input.destinatarios);
    const frecuenciaLimpia =
      input.frecuencia === "SEMANAL_LUNES"
        ? "SEMANAL_LUNES"
        : "LUNES_A_VIERNES";
    const nowIso = new Date().toISOString();
    const supabase = await createServerSupabaseClient();

    const { data: existing, error: fetchErr } = await supabase
      .from("configuracion_reportes_correo")
      .select("id, ultimo_envio")
      .eq("modulo", MODULO_COMPRAS)
      .maybeSingle();

    if (fetchErr) {
      return {
        success: false,
        error: `Error verificando configuración existente: ${fetchErr.message}`,
      };
    }

    const payload = {
      activo: Boolean(input.activo),
      destinatarios: destinatariosLimpios,
      frecuencia: frecuenciaLimpia,
      nombre_reporte: "Reporte Facturas de Compras Pendientes",
      descripcion:
        "Detalle de facturas vencidas, próximas a vencer y resumen de deuda por proveedor.",
      updated_at: nowIso,
    };

    if (existing?.id) {
      const { error: updateErr } = await supabase
        .from("configuracion_reportes_correo")
        .update(payload)
        .eq("id", existing.id);

      if (updateErr) {
        return {
          success: false,
          error: `Error actualizando configuración: ${updateErr.message}`,
        };
      }
    } else {
      const { error: insertErr } = await supabase
        .from("configuracion_reportes_correo")
        .insert({
          modulo: MODULO_COMPRAS,
          ...payload,
        });

      if (insertErr) {
        return {
          success: false,
          error: `Error guardando configuración: ${insertErr.message}`,
        };
      }
    }

    revalidatePath("/configuracion/eventos");
    revalidatePath("/compras-tensacon/facturas-compras");

    return {
      success: true,
      data: {
        modulo: MODULO_COMPRAS,
        activo: Boolean(input.activo),
        destinatarios: destinatariosLimpios,
        frecuencia: frecuenciaLimpia,
        ultimo_envio: existing?.ultimo_envio
          ? String(existing.ultimo_envio)
          : null,
        updated_at: nowIso,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Error inesperado al guardar configuración.",
    };
  }
}

export async function enviarReporteComprasPendientesAction(
  destinatariosCustom?: string[],
  options?: { skipIfEmpty?: boolean; isCron?: boolean }
): Promise<{
  success: boolean;
  skipped?: boolean;
  reason?: string;
  destinatarios?: string[];
  totalDocumentos?: number;
  ultimo_envio?: string;
  error?: string;
}> {
  try {
    if (!options?.isCron) {
      const authCheck = await assertIsAdmin();
      if (!authCheck.authorized) {
        return {
          success: false,
          error:
            "Acceso denegado: Solo el perfil ADMINISTRADOR puede gestionar o enviar reportes por correo.",
        };
      }
    }

    const gmailUser = (process.env.GMAIL_SMTP_USER || "").trim();
    const gmailPass = (process.env.GMAIL_SMTP_PASS || "").trim();
    if (!gmailUser || !gmailPass) {
      return {
        success: false,
        error:
          "Falta configurar GMAIL_SMTP_USER o GMAIL_SMTP_PASS en el servidor.",
      };
    }

    let destinatarios = normalizeEmails(destinatariosCustom);

    if (destinatarios.length === 0) {
      const configRes = await obtenerConfigReporteComprasAction();
      if (!configRes.success) {
        return { success: false, error: configRes.error };
      }
      destinatarios = configRes.data?.destinatarios || [];
    }

    if (destinatarios.length === 0) {
      return {
        success: false,
        error: "Debe configurar al menos un correo destinatario válido.",
      };
    }

    const { data: allCompras } = await getFacturasComprasAction();
    const ahora = new Date();
    const facturasPendientes = filtrarFacturasComprasPendientes(
      allCompras || [],
      ahora
    );

    if (options?.skipIfEmpty && facturasPendientes.length === 0) {
      return {
        success: true,
        skipped: true,
        totalDocumentos: 0,
        reason: "No existen facturas de compras pendientes con saldo.",
      };
    }

    const totalSaldoCLP = Math.round(
      facturasPendientes.reduce((acc, f) => acc + f.saldo_pendiente, 0)
    ).toLocaleString("es-CL");

    const html = generarHtmlReporteComprasPendientes({
      facturasPendientes,
      fechaReporte: ahora,
    });

    const fechaTitulo = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(ahora);

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
    });

    await transporter.sendMail({
      from: `"Finanzas Core Tensacon" <${gmailUser}>`,
      to: destinatarios.join(", "),
      subject: `[TENSACON] Reporte Facturas de Compras Pendientes — ${facturasPendientes.length} Documentos ($ ${totalSaldoCLP}) | ${fechaTitulo}`,
      html,
    });

    const ultimoEnvioIso = ahora.toISOString();

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      const { data: existing } = await supabase
        .from("configuracion_reportes_correo")
        .select("id")
        .eq("modulo", MODULO_COMPRAS)
        .maybeSingle();

      const metadata = {
        nombre_reporte: "Reporte Facturas de Compras Pendientes",
        descripcion:
          "Detalle de facturas vencidas, próximas a vencer y resumen de deuda por proveedor.",
        ultimo_envio: ultimoEnvioIso,
        updated_at: ultimoEnvioIso,
      };

      if (existing?.id) {
        await supabase
          .from("configuracion_reportes_correo")
          .update(metadata)
          .eq("id", existing.id);
      } else {
        await supabase.from("configuracion_reportes_correo").insert({
          modulo: MODULO_COMPRAS,
          activo: false,
          destinatarios,
          frecuencia: "LUNES_A_VIERNES",
          ...metadata,
        });
      }
    }

    revalidatePath("/configuracion/eventos");
    revalidatePath("/compras-tensacon/facturas-compras");

    return {
      success: true,
      destinatarios,
      totalDocumentos: facturasPendientes.length,
      ultimo_envio: ultimoEnvioIso,
    };
  } catch (err: any) {
    return {
      success: false,
      error:
        err?.message ||
        "Error inesperado al enviar el reporte de facturas de compras.",
    };
  }
}
