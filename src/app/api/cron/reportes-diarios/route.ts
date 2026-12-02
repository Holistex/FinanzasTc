import { NextRequest, NextResponse } from "next/server";
import {
  createServerSupabaseClient,
  isServerSupabaseConfigured,
} from "@/lib/supabase/server";
import {
  enviarReporteComprasPendientesAction,
  enviarReporteConsolidadoGarantiasAction,
} from "@/actions/reportes-correo.actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function normalizeEmailsList(input: unknown): string[] {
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

function getSantiagoDayOfWeek(date: Date = new Date()): number {
  try {
    const weekday = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Santiago",
      weekday: "short",
    })
      .format(date)
      .toLowerCase();
    const map: Record<string, number> = {
      sun: 0,
      mon: 1,
      tue: 2,
      wed: 3,
      thu: 4,
      fri: 5,
      sat: 6,
    };
    if (weekday in map) return map[weekday];
  } catch {
    // fallback
  }
  return date.getDay();
}

function getTimestampChile(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

async function handleCronReportesDiarios(request: NextRequest) {
  const ahora = new Date();
  const timestampChile = getTimestampChile(ahora);

  try {
    const cronSecret = (process.env.CRON_SECRET || "").trim();
    if (cronSecret) {
      const authHeader = (request.headers.get("authorization") || "").trim();
      const querySecret = (
        request.nextUrl.searchParams.get("secret") || ""
      ).trim();

      if (
        authHeader !== `Bearer ${cronSecret}` &&
        querySecret !== cronSecret
      ) {
        return NextResponse.json(
          { ok: false, error: "No autorizado", timestampChile },
          { status: 401 }
        );
      }
    }

    const force = request.nextUrl.searchParams.get("force") === "true";
    const dayOfWeek = getSantiagoDayOfWeek(ahora);
    if (!force && (dayOfWeek === 0 || dayOfWeek === 6)) {
      return NextResponse.json(
        { ok: true, skipped: "Fin de semana", timestampChile },
        { status: 200 }
      );
    }

    if (!isServerSupabaseConfigured()) {
      return NextResponse.json(
        {
          ok: false,
          error: "Supabase no está configurado en el servidor.",
          timestampChile,
        },
        { status: 500 }
      );
    }

    const supabase = await createServerSupabaseClient();
    const { data: configs, error: fetchErr } = await supabase
      .from("configuracion_reportes_correo")
      .select("*")
      .eq("activo", true);

    if (fetchErr) {
      return NextResponse.json(
        {
          ok: false,
          error: `Error leyendo configuracion_reportes_correo: ${fetchErr.message}`,
          timestampChile,
        },
        { status: 500 }
      );
    }

    const enviados: Array<Record<string, unknown>> = [];
    const errores: Array<{ modulo: string; error: string }> = [];

    for (const row of configs || []) {
      const modulo = String(row.modulo || "").trim();
      const destinatarios = normalizeEmailsList(row.destinatarios);

      if (destinatarios.length === 0) {
        continue;
      }

      if (modulo === "GARANTIAS_CONSOLIDADO") {
        const res = await enviarReporteConsolidadoGarantiasAction(
          destinatarios,
          { bypassAuth: true }
        );
        if (res.success) {
          enviados.push({
            modulo,
            destinatarios: res.destinatarios || destinatarios,
            totalPolizas: res.totalPolizas ?? 0,
            totalBoletas: res.totalBoletas ?? 0,
            ultimo_envio: res.ultimo_envio,
          });
        } else {
          errores.push({
            modulo,
            error: res.error || "Error desconocido enviando GARANTIAS_CONSOLIDADO",
          });
        }
      } else if (modulo === "FACTURAS_COMPRAS_PENDIENTES") {
        const res = await enviarReporteComprasPendientesAction(destinatarios, {
          bypassAuth: true,
        });
        if (res.success) {
          enviados.push({
            modulo,
            destinatarios: res.destinatarios || destinatarios,
            totalDocumentos: res.totalDocumentos ?? 0,
            ultimo_envio: res.ultimo_envio,
          });
        } else {
          errores.push({
            modulo,
            error:
              res.error ||
              "Error desconocido enviando FACTURAS_COMPRAS_PENDIENTES",
          });
        }
      }
    }

    return NextResponse.json(
      {
        ok: errores.length === 0,
        enviados,
        errores,
        timestampChile,
      },
      { status: errores.length === 0 ? 200 : 207 }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err?.message ||
          "Error ejecutando el cron maestro de reportes diarios.",
        timestampChile,
      },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return handleCronReportesDiarios(request);
}

export async function POST(request: NextRequest) {
  return handleCronReportesDiarios(request);
}
