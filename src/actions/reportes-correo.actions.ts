"use server";

import { revalidatePath } from "next/cache";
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

const MODULO_CONSOLIDADO = "GARANTIAS_CONSOLIDADO";
const MODULO_LEGACY = "POLIZAS_GARANTIA";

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
        subject: `[TENSACON] Alerta Garantías Por Vencer — ${polizasPorVencer.length} Pólizas y ${boletasPorVencer.length} Boletas | ${fechaTitulo}`,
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
