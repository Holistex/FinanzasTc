import {
  EstadoGarantia,
  MonedaGarantia,
  GarantiaItemWithRelations,
  GarantiasKpiSummary,
} from "@/types/database.types";
import { formatCLP } from "@/lib/utils";

export function calculateDiasRestantes(fechaVencimiento: string): number {
  if (!fechaVencimiento) return 0;
  const parts = fechaVencimiento.split("-");
  if (parts.length < 3) return 0;
  const targetYear = parseInt(parts[0], 10);
  const targetMonth = parseInt(parts[1], 10);
  const targetDay = parseInt(parts[2], 10);
  if (isNaN(targetYear) || isNaN(targetMonth) || isNaN(targetDay)) return 0;

  let todayYear: number;
  let todayMonth: number;
  let todayDay: number;

  try {
    const santiagoDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const [y, m, d] = santiagoDate.split("-").map((n) => parseInt(n, 10));
    todayYear = y;
    todayMonth = m;
    todayDay = d;
  } catch {
    const now = new Date();
    todayYear = now.getFullYear();
    todayMonth = now.getMonth() + 1;
    todayDay = now.getDate();
  }

  const targetUtc = Date.UTC(targetYear, targetMonth - 1, targetDay);
  const todayUtc = Date.UTC(todayYear, todayMonth - 1, todayDay);
  return Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

export function calculateEstadoGarantia(
  fechaVencimiento: string,
  umbralPorVencer: number = 30
): {
  estado: EstadoGarantia;
  diasRestantes: number;
} {
  const diasRestantes = calculateDiasRestantes(fechaVencimiento);
  if (diasRestantes > umbralPorVencer) {
    return { estado: "VIGENTE", diasRestantes };
  } else if (diasRestantes >= 1) {
    return { estado: "PROXIMA_A_VENCER", diasRestantes };
  } else {
    return { estado: "VENCIDA", diasRestantes };
  }
}

export function computeGarantiasKpis(items: GarantiaItemWithRelations[]): GarantiasKpiSummary {
  const summary: GarantiasKpiSummary = {
    totalDocumentos: items.length,
    totalMontoClp: 0,
    totalMontoUf: 0,
    totalMontoUsd: 0,
    vigentesCount: 0,
    proximasVencerCount: 0,
    vencidasCount: 0,
    renovacionesCount: 0,
  };

  for (const item of items) {
    if (item.moneda === "CLP") {
      summary.totalMontoClp += Number(item.monto || 0);
    } else if (item.moneda === "USD") {
      summary.totalMontoUsd += Number(item.monto || 0);
    } else {
      summary.totalMontoUf += Number(item.monto_uf ?? item.monto ?? 0);
    }

    if (item.estado === "VIGENTE") summary.vigentesCount++;
    else if (item.estado === "PROXIMA_A_VENCER") summary.proximasVencerCount++;
    else if (item.estado === "VENCIDA") summary.vencidasCount++;

    summary.renovacionesCount = (summary.renovacionesCount || 0) + (item.contador_renovaciones || 0);
  }

  return summary;
}

export function formatMonedaGarantia(monto: number, moneda: MonedaGarantia): string {
  if (moneda === "CLP") return formatCLP(monto);
  if (moneda === "UF") {
    return `UF ${Number(monto || 0).toLocaleString("es-CL", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (moneda === "USD") {
    return `US$ ${Number(monto || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `${monto} ${moneda}`;
}
