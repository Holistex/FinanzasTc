import { GarantiaItemWithRelations } from "@/types/database.types";
import { formatDateCL } from "@/lib/utils";

function escapeHtml(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatUf(value: number | null | undefined): string {
  return Number(value || 0).toLocaleString("es-CL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatClp(value: number | null | undefined): string {
  return Math.round(Number(value || 0)).toLocaleString("es-CL");
}

function formatMontoBoleta(item: GarantiaItemWithRelations): string {
  if (item.moneda === "CLP") {
    return `$ ${formatClp(item.monto)}`;
  }
  if (item.moneda === "USD") {
    return `US$ ${Number(item.monto || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `UF ${formatUf(item.monto_uf ?? item.monto)}`;
}

function formatFechaHoraSantiago(fecha: Date): string {
  try {
    return new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(fecha);
  } catch {
    return fecha.toISOString();
  }
}

export function calcularDiasRestantesSantiago(
  fechaVencimiento: string | null | undefined,
  fechaReferencia: Date = new Date()
): number {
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
    }).format(fechaReferencia);
    const [y, m, d] = santiagoDate.split("-").map((n) => parseInt(n, 10));
    todayYear = y;
    todayMonth = m;
    todayDay = d;
  } catch {
    todayYear = fechaReferencia.getFullYear();
    todayMonth = fechaReferencia.getMonth() + 1;
    todayDay = fechaReferencia.getDate();
  }

  const targetUtc = Date.UTC(targetYear, targetMonth - 1, targetDay);
  const todayUtc = Date.UTC(todayYear, todayMonth - 1, todayDay);
  return Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

export type GarantiaConDias = GarantiaItemWithRelations & {
  diasRestantesSantiago: number;
};

export function filtrarGarantiasPorVencer(
  items: GarantiaItemWithRelations[],
  fechaReferencia: Date = new Date()
): GarantiaConDias[] {
  return items
    .map((item) => ({
      ...item,
      diasRestantesSantiago: calcularDiasRestantesSantiago(
        item.fecha_vencimiento,
        fechaReferencia
      ),
    }))
    .filter(
      (item) =>
        item.diasRestantesSantiago >= 1 && item.diasRestantesSantiago <= 30
    )
    .sort((a, b) =>
      (a.fecha_vencimiento || "").localeCompare(b.fecha_vencimiento || "")
    );
}

export function generarHtmlReporteConsolidadoGarantias({
  polizasPorVencer,
  boletasPorVencer,
  fechaReporte = new Date(),
}: {
  polizasPorVencer: GarantiaItemWithRelations[];
  boletasPorVencer: GarantiaItemWithRelations[];
  fechaReporte?: Date;
}): string {
  const polizasSorted = [...polizasPorVencer]
    .map((p) => ({
      ...p,
      dias: calcularDiasRestantesSantiago(p.fecha_vencimiento, fechaReporte),
      montoUf: Number(p.monto_uf ?? p.monto ?? 0),
    }))
    .sort((a, b) =>
      (a.fecha_vencimiento || "").localeCompare(b.fecha_vencimiento || "")
    );

  const boletasSorted = [...boletasPorVencer]
    .map((b) => ({
      ...b,
      dias: calcularDiasRestantesSantiago(b.fecha_vencimiento, fechaReporte),
    }))
    .sort((a, b) =>
      (a.fecha_vencimiento || "").localeCompare(b.fecha_vencimiento || "")
    );

  let sumaPolizasUF = 0;
  for (const p of polizasSorted) {
    sumaPolizasUF += p.montoUf;
  }

  let sumaBoletasUF = 0;
  let sumaBoletasCLP = 0;
  for (const b of boletasSorted) {
    if (b.moneda === "CLP") {
      sumaBoletasCLP += Number(b.monto || 0);
    } else if (b.moneda !== "USD") {
      sumaBoletasUF += Number(b.monto_uf ?? b.monto ?? 0);
    }
  }

  const fechaFormateada = formatFechaHoraSantiago(fechaReporte);

  const polizasRowsHtml =
    polizasSorted.length === 0
      ? `<tr>
          <td colspan="11" style="padding:20px;text-align:center;color:#64748B;font-size:12px;border-bottom:1px solid #E2E8F0;background-color:#F8FAFC;">
            No existen pólizas próximas a vencer en los próximos 30 días.
          </td>
        </tr>`
      : polizasSorted
          .map((p, idx) => {
            const rowBg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
            const contrafianzaText = p.contrafianza
              ? p.contrafianza_compania
                ? `${p.contrafianza} (${p.contrafianza_compania})`
                : p.contrafianza
              : "—";
            const ultimaGestionText = p.ultima_gestion_estado
              ? p.ultima_gestion_fecha
                ? `${p.ultima_gestion_estado} (${formatDateCL(p.ultima_gestion_fecha)})`
                : p.ultima_gestion_estado
              : "Sin gestión";

            return `<tr style="background-color:${rowBg};">
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F172A;font-size:11px;white-space:nowrap;">${escapeHtml(p.nro_folio || "—")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#334155;font-size:11px;white-space:nowrap;">${escapeHtml(p.on_proyecto || "—")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#0F172A;font-size:11px;font-weight:600;">${escapeHtml(p.mandante_razon_social || "No asignado")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#475569;font-size:11px;">${escapeHtml(p.motivo || "—")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#334155;font-size:11px;">${escapeHtml(p.compania_razon_social || "No asignada")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F172A;font-size:11px;text-align:right;white-space:nowrap;">UF ${escapeHtml(formatUf(p.montoUf))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#475569;font-size:11px;white-space:nowrap;text-align:center;">${escapeHtml(formatDateCL(p.fecha_emision))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:600;color:#0F172A;font-size:11px;white-space:nowrap;text-align:center;">${escapeHtml(formatDateCL(p.fecha_vencimiento))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#334155;font-size:11px;">${escapeHtml(contrafianzaText)}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:center;white-space:nowrap;">
                <span style="display:inline-block;padding:3px 8px;border-radius:12px;background-color:#FEF3C7;color:#D97706;font-size:10px;font-weight:700;">
                  Por Vencer (${p.dias} d)
                </span>
              </td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#334155;font-size:11px;">${escapeHtml(ultimaGestionText)}</td>
            </tr>`;
          })
          .join("");

  const boletasRowsHtml =
    boletasSorted.length === 0
      ? `<tr>
          <td colspan="10" style="padding:20px;text-align:center;color:#64748B;font-size:12px;border-bottom:1px solid #E2E8F0;background-color:#F8FAFC;">
            No existen boletas próximas a vencer en los próximos 30 días.
          </td>
        </tr>`
      : boletasSorted
          .map((b, idx) => {
            const rowBg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
            const ultimaGestionText = b.ultima_gestion_estado
              ? b.ultima_gestion_fecha
                ? `${b.ultima_gestion_estado} (${formatDateCL(b.ultima_gestion_fecha)})`
                : b.ultima_gestion_estado
              : "Sin gestión";

            return `<tr style="background-color:${rowBg};">
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F172A;font-size:11px;white-space:nowrap;">${escapeHtml(b.nro_folio || "—")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#334155;font-size:11px;white-space:nowrap;">${escapeHtml(b.on_proyecto || "—")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#0F172A;font-size:11px;font-weight:600;">${escapeHtml(b.mandante_razon_social || "No asignado")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#475569;font-size:11px;">${escapeHtml(b.motivo || "—")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#334155;font-size:11px;">${escapeHtml(b.compania_razon_social || "No asignado")}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F172A;font-size:11px;text-align:right;white-space:nowrap;">${escapeHtml(formatMontoBoleta(b))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#475569;font-size:11px;white-space:nowrap;text-align:center;">${escapeHtml(formatDateCL(b.fecha_emision))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:600;color:#0F172A;font-size:11px;white-space:nowrap;text-align:center;">${escapeHtml(formatDateCL(b.fecha_vencimiento))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:center;white-space:nowrap;">
                <span style="display:inline-block;padding:3px 8px;border-radius:12px;background-color:#FEF3C7;color:#D97706;font-size:10px;font-weight:700;">
                  Por Vencer (${b.dias} d)
                </span>
              </td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#334155;font-size:11px;">${escapeHtml(ultimaGestionText)}</td>
            </tr>`;
          })
          .join("");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Reporte Ejecutivo Consolidado de Garantías Por Vencer</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F1F5F9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:1180px;background-color:#FFFFFF;border-radius:10px;overflow:hidden;border:1px solid #E2E8F0;">
          <!-- Encabezado Corporativo -->
          <tr>
            <td style="background-color:#0F172A;padding:22px 28px;border-bottom:4px solid #E05A10;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#FDBA74;margin-bottom:4px;">
                      TENSACON S.A. — Gerencia de Administración y Finanzas
                    </div>
                    <div style="font-size:18px;font-weight:800;color:#FFFFFF;letter-spacing:0.2px;">
                      REPORTE EJECUTIVO CONSOLIDADO DE GARANTÍAS POR VENCER (1 - 30 DÍAS)
                    </div>
                  </td>
                  <td align="right" style="vertical-align:bottom;">
                    <div style="font-size:11px;color:#CBD5E1;">
                      Fecha de emisión (Chile):
                    </div>
                    <div style="font-size:12px;font-weight:700;color:#FFFFFF;font-family:monospace;">
                      ${escapeHtml(fechaFormateada)}
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Resumen Ejecutivo (5 Tarjetas KPI) -->
          <tr>
            <td style="padding:20px 28px 14px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:10px 0;">
                <tr>
                  <td width="20%" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:12px 14px;text-align:center;">
                    <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#B45309;margin-bottom:4px;">Pólizas Por Vencer</div>
                    <div style="font-size:20px;font-weight:800;color:#D97706;font-family:monospace;">${polizasSorted.length} <span style="font-size:11px;font-weight:600;">docs</span></div>
                  </td>
                  <td width="20%" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 14px;text-align:center;">
                    <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748B;margin-bottom:4px;">Monto Pólizas (UF)</div>
                    <div style="font-size:17px;font-weight:800;color:#0F172A;font-family:monospace;">UF ${escapeHtml(formatUf(sumaPolizasUF))}</div>
                  </td>
                  <td width="20%" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:12px 14px;text-align:center;">
                    <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#B45309;margin-bottom:4px;">Boletas Por Vencer</div>
                    <div style="font-size:20px;font-weight:800;color:#D97706;font-family:monospace;">${boletasSorted.length} <span style="font-size:11px;font-weight:600;">docs</span></div>
                  </td>
                  <td width="20%" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 14px;text-align:center;">
                    <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748B;margin-bottom:4px;">Monto Boletas (UF)</div>
                    <div style="font-size:17px;font-weight:800;color:#0F172A;font-family:monospace;">UF ${escapeHtml(formatUf(sumaBoletasUF))}</div>
                  </td>
                  <td width="20%" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 14px;text-align:center;">
                    <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748B;margin-bottom:4px;">Monto Boletas (CLP)</div>
                    <div style="font-size:17px;font-weight:800;color:#0F172A;font-family:monospace;">$ ${escapeHtml(formatClp(sumaBoletasCLP))}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Sección 1: Pólizas de Garantía -->
          <tr>
            <td style="padding:10px 28px 8px 28px;">
              <div style="font-size:12px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;color:#B45309;border-left:4px solid #E05A10;padding-left:10px;">
                1. DETALLE DE PÓLIZAS DE GARANTÍA POR VENCER (PRÓXIMOS 1 A 30 DÍAS)
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:6px 28px 20px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
                <thead>
                  <tr style="background-color:#0F172A;color:#FFFFFF;">
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">N° FOLIO</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">ON</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">MANDANTE</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">MOTIVO</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">COMPAÑÍA</th>
                    <th style="padding:10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">MONTO (UF)</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">EMISIÓN</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">VENCIMIENTO</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">CONTRAFIANZA</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">ESTADO / DÍAS</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">ÚLTIMA GESTIÓN</th>
                  </tr>
                </thead>
                <tbody>
                  ${polizasRowsHtml}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- Sección 2: Boletas de Garantía -->
          <tr>
            <td style="padding:4px 28px 8px 28px;">
              <div style="font-size:12px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;color:#B45309;border-left:4px solid #E05A10;padding-left:10px;">
                2. DETALLE DE BOLETAS DE GARANTÍA POR VENCER (PRÓXIMOS 1 A 30 DÍAS)
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:6px 28px 24px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
                <thead>
                  <tr style="background-color:#0F172A;color:#FFFFFF;">
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">N° FOLIO</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">ON</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">MANDANTE</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">MOTIVO</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">BANCO EMISOR</th>
                    <th style="padding:10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">MONTO</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">EMISIÓN</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">VENCIMIENTO</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">ESTADO / DÍAS</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">ÚLTIMA GESTIÓN</th>
                  </tr>
                </thead>
                <tbody>
                  ${boletasRowsHtml}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- Pie de Correo -->
          <tr>
            <td style="background-color:#F8FAFC;padding:18px 28px;border-top:1px solid #E2E8F0;text-align:center;">
              <p style="margin:0 0 12px 0;font-size:12px;color:#475569;">
                Para gestionar renovaciones, bitácora o descargar respaldos, ingresa directamente a los módulos de Garantías:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
                <tr>
                  <td style="padding:0 6px;">
                    <a href="https://finanzastc.holistex.cl/gestion-garantias/polizas-garantias" style="display:inline-block;padding:9px 16px;background-color:#E05A10;color:#FFFFFF;text-decoration:none;font-size:12px;font-weight:700;border-radius:6px;">
                      Ir a Pólizas de Garantía
                    </a>
                  </td>
                  <td style="padding:0 6px;">
                    <a href="https://finanzastc.holistex.cl/gestion-garantias/boletas-garantias" style="display:inline-block;padding:9px 16px;background-color:#0F172A;color:#FFFFFF;text-decoration:none;font-size:12px;font-weight:700;border-radius:6px;">
                      Ir a Boletas de Garantía
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:12px 0 0 0;font-size:10px;color:#94A3B8;">
                Enviado automáticamente por Finanzas Core Tensacon · https://finanzastc.holistex.cl
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
