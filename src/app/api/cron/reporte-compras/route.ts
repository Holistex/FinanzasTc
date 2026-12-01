import { NextRequest, NextResponse } from "next/server";
import {
  obtenerConfigReporteComprasAction,
  enviarReporteComprasPendientesAction,
} from "@/actions/reportes-correo.actions";

export const dynamic = "force-dynamic";

function isMondayInSantiago(date: Date = new Date()): boolean {
  try {
    const weekday = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Santiago",
      weekday: "short",
    }).format(date);
    return weekday.toLowerCase() === "mon";
  } catch {
    return date.getDay() === 1;
  }
}

export async function GET(request: NextRequest) {
  try {
    const cronSecret = (process.env.CRON_SECRET || "").trim();
    if (cronSecret) {
      const authHeader = request.headers.get("authorization") || "";
      if (authHeader !== `Bearer ${cronSecret}`) {
        return NextResponse.json(
          { success: false, error: "No autorizado" },
          { status: 401 }
        );
      }
    }

    const configRes = await obtenerConfigReporteComprasAction();
    if (!configRes.success || !configRes.data) {
      return NextResponse.json(
        {
          success: false,
          error:
            configRes.error || "No se pudo leer la configuración del reporte.",
        },
        { status: 500 }
      );
    }

    if (!configRes.data.activo) {
      return NextResponse.json(
        {
          success: true,
          skipped: true,
          reason: "El envío automático está pausado (activo = false).",
        },
        { status: 200 }
      );
    }

    if (
      configRes.data.frecuencia === "SEMANAL_LUNES" &&
      !isMondayInSantiago()
    ) {
      return NextResponse.json(
        {
          success: true,
          skipped: true,
          reason:
            "Configuración semanal (Lunes): hoy no corresponde envío automático.",
        },
        { status: 200 }
      );
    }

    if (configRes.data.destinatarios.length === 0) {
      return NextResponse.json(
        {
          success: true,
          skipped: true,
          reason: "No hay destinatarios configurados para el envío automático.",
        },
        { status: 200 }
      );
    }

    const sendRes = await enviarReporteComprasPendientesAction(
      configRes.data.destinatarios,
      { skipIfEmpty: true, isCron: true }
    );

    if (!sendRes.success) {
      return NextResponse.json(
        { success: false, error: sendRes.error },
        { status: 500 }
      );
    }

    if (sendRes.skipped) {
      return NextResponse.json(
        {
          success: true,
          skipped: true,
          reason: sendRes.reason,
        },
        { status: 200 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        destinatarios: sendRes.destinatarios,
        totalDocumentos: sendRes.totalDocumentos,
        ultimo_envio: sendRes.ultimo_envio,
      },
      { status: 200 }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error:
          err?.message ||
          "Error ejecutando el cron de reporte de facturas de compras.",
      },
      { status: 500 }
    );
  }
}
