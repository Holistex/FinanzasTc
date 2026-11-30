"use server";

import { revalidatePath } from "next/cache";
import {
  createServerSupabaseClient,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import { assertIsAdmin } from "@/lib/auth/session";
import { getPolizasGarantiasAction } from "@/actions/garantias.actions";
import { construirReportePolizasPorVencer } from "@/lib/emailReportePolizas";

const MODULO_POLIZAS = "POLIZAS_GARANTIA";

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

export async function obtenerConfigReportePolizasAction(): Promise<{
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
    const { data, error } = await supabase
      .from("configuracion_reportes_correo")
      .select("*")
      .eq("modulo", MODULO_POLIZAS)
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
          modulo: MODULO_POLIZAS,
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
        modulo: String(data.modulo || MODULO_POLIZAS),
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

export async function guardarConfigReportePolizasAction(input: {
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
      return { success: false, error: authCheck.error };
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
      .eq("modulo", MODULO_POLIZAS)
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
          modulo: MODULO_POLIZAS,
          activo: Boolean(input.activo),
          destinatarios: destinatariosLimpios,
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

    return {
      success: true,
      data: {
        modulo: MODULO_POLIZAS,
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

export async function enviarReportePolizasAction(
  destinatariosCustom?: string[],
  options?: { skipIfEmpty?: boolean }
): Promise<{
  success: boolean;
  skipped?: boolean;
  reason?: string;
  destinatarios?: string[];
  totalPolizas?: number;
  ultimo_envio?: string;
  error?: string;
}> {
  try {
    const resendApiKey = (process.env.RESEND_API_KEY || "").trim();
    if (!resendApiKey) {
      return {
        success: false,
        error:
          "Falta configurar la variable de entorno RESEND_API_KEY en el servidor.",
      };
    }

    let destinatarios = normalizeEmails(destinatariosCustom);

    if (destinatarios.length === 0) {
      const configRes = await obtenerConfigReportePolizasAction();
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

    const { items: polizas } = await getPolizasGarantiasAction();
    const ahora = new Date();
    const {
      html,
      totalPorVencer,
      montoPorVencerUfFormatted,
    } = construirReportePolizasPorVencer(polizas, ahora);

    if (options?.skipIfEmpty && totalPorVencer === 0) {
      return {
        success: true,
        skipped: true,
        totalPolizas: 0,
        reason:
          "No existen pólizas próximas a vencer en los próximos 30 días.",
      };
    }

    const fechaTitulo = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(ahora);

    const fromEmail =
      (process.env.REPORTES_FROM_EMAIL || "").trim() ||
      "Finanzas Core Tensacon <onboarding@resend.dev>";

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: destinatarios,
        subject: `[TENSACON] Alerta Pólizas Por Vencer — ${totalPorVencer} Documentos (UF ${montoPorVencerUfFormatted}) | ${fechaTitulo}`,
        html,
      }),
    });

    if (!resendRes.ok) {
      let detail = `HTTP ${resendRes.status}`;
      try {
        const errJson = await resendRes.json();
        detail = errJson?.message || errJson?.error || JSON.stringify(errJson);
      } catch {
        // ignore JSON parse error
      }
      return {
        success: false,
        error: `Error en envío vía Resend: ${detail}`,
      };
    }

    const ultimoEnvioIso = ahora.toISOString();

    if (isServerSupabaseConfigured()) {
      const supabase = await createServerSupabaseClient();
      const { data: existing } = await supabase
        .from("configuracion_reportes_correo")
        .select("id")
        .eq("modulo", MODULO_POLIZAS)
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
          modulo: MODULO_POLIZAS,
          activo: false,
          destinatarios,
          ultimo_envio: ultimoEnvioIso,
          updated_at: ultimoEnvioIso,
        });
      }
    }

    revalidatePath("/gestion-garantias/polizas-garantias");

    return {
      success: true,
      destinatarios,
      totalPolizas: totalPorVencer,
      ultimo_envio: ultimoEnvioIso,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Error inesperado al enviar el reporte de pólizas.",
    };
  }
}
