import { FacturaCompra } from "@/types/database.types";

export interface ComprasKpisInput {
  totalCompras: number;
  cantidadTotal: number;
  totalDeudaProveedor: number;
  cantidadDeudaProveedor: number;
  totalFactoring: number;
  cantidadFactoring: number;
  totalConfirming: number;
  cantidadConfirming: number;
  totalCheque: number;
  cantidadCheque: number;
}

const RUTS_RELACIONADOS = new Set(["761735799", "761669389"]);

function escapeHtml(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeRutDigits(rut: string | null | undefined): string {
  return String(rut || "")
    .replace(/[^0-9kK]/g, "")
    .toUpperCase();
}

export function formatClp(value: number | null | undefined): string {
  return Math.round(Number(value || 0)).toLocaleString("es-CL");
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

export interface DashboardComprasEmailMetrics {
  totalCompras: number;
  totalDocsCompras: number;
  deudaProveedor: number;
  docsDeudaProveedor: number;
  empRelacionada: number;
  docsRelacionada: number;
  enFactoring: number;
  docsFactoring: number;
  enConfirming: number;
  docsConfirming: number;
  conCheque: number;
  docsCheque: number;
}

export function calcularMetricasDashboardCompras(
  facturas: FacturaCompra[],
  kpis: ComprasKpisInput
): DashboardComprasEmailMetrics {
  let empRelacionada = 0;
  let docsRelacionada = 0;

  for (const f of facturas) {
    if (f.tipo_doc === 61) continue;
    if (!RUTS_RELACIONADOS.has(normalizeRutDigits(f.rut_proveedor))) continue;

    const mods = [
      f.estado,
      (f as unknown as Record<string, unknown>).modalidad_pago as
        | string
        | undefined,
      (f as unknown as Record<string, unknown>).modalidad as string | undefined,
    ].map((v) => String(v || "").toUpperCase());

    if (
      mods.includes("PAGADA") ||
      mods.includes("COMPRA_TC") ||
      mods.includes("NETEO_NC")
    ) {
      continue;
    }

    const saldoPendiente = Number(f.saldo_pendiente ?? f.monto_saldo ?? 0);
    if (saldoPendiente > 0) {
      empRelacionada += saldoPendiente;
      docsRelacionada += 1;
    }
  }

  return {
    totalCompras: Number(kpis.totalCompras || 0),
    totalDocsCompras: Number(kpis.cantidadTotal || 0),
    deudaProveedor: Number(kpis.totalDeudaProveedor || 0),
    docsDeudaProveedor: Number(kpis.cantidadDeudaProveedor || 0),
    empRelacionada,
    docsRelacionada,
    enFactoring: Number(kpis.totalFactoring || 0),
    docsFactoring: Number(kpis.cantidadFactoring || 0),
    enConfirming: Number(kpis.totalConfirming || 0),
    docsConfirming: Number(kpis.cantidadConfirming || 0),
    conCheque: Number(kpis.totalCheque || 0),
    docsCheque: Number(kpis.cantidadCheque || 0),
  };
}

export function generarHtmlReporteComprasDashboard({
  metrics,
  fechaReporte = new Date(),
}: {
  metrics: DashboardComprasEmailMetrics;
  fechaReporte?: Date;
}): string {
  const fechaFormateada = formatFechaHoraSantiago(fechaReporte);

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Resumen Facturas de Compras pendientes</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F1F5F9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:920px;background-color:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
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
                      RESUMEN FACTURAS DE COMPRAS PENDIENTES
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

          <!-- Cuadrícula Simétrica 3x2 de 6 Tarjetas KPI -->
          <tr>
            <td style="padding:18px 18px 10px 18px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="10" style="border-collapse:separate;border-spacing:10px;">
                <!-- Fila 1 -->
                <tr>
                  <!-- Columna 1: TOTAL COMPRAS -->
                  <td width="33.33%" valign="top" style="background-color:#FFFFFF;border:1px solid #CBD5E1;border-radius:10px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" height="84">
                      <tr>
                        <td valign="top" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748B;">
                          TOTAL COMPRAS
                        </td>
                      </tr>
                      <tr>
                        <td valign="middle" style="font-size:21px;font-weight:800;color:#0F172A;font-family:monospace;padding:6px 0;">
                          $ ${escapeHtml(formatClp(metrics.totalCompras))}
                        </td>
                      </tr>
                      <tr>
                        <td valign="bottom" style="font-size:11px;color:#64748B;">
                          ${metrics.totalDocsCompras} facturas DTE 33/34 · RCV SII
                        </td>
                      </tr>
                    </table>
                  </td>

                  <!-- Columna 2: DEUDA PROVEEDOR -->
                  <td width="33.33%" valign="top" style="background-color:#EFF6FF;border:2px solid #2563EB;border-radius:10px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" height="84">
                      <tr>
                        <td valign="top" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#1D4ED8;">
                          DEUDA PROVEEDOR
                        </td>
                      </tr>
                      <tr>
                        <td valign="middle" style="font-size:21px;font-weight:800;color:#1D4ED8;font-family:monospace;padding:6px 0;">
                          $ ${escapeHtml(formatClp(metrics.deudaProveedor))}
                        </td>
                      </tr>
                      <tr>
                        <td valign="bottom" style="font-size:11px;font-weight:600;color:#1D4ED8;">
                          ${metrics.docsDeudaProveedor} docs pendientes
                        </td>
                      </tr>
                    </table>
                  </td>

                  <!-- Columna 3: EMP. RELACIONADA -->
                  <td width="33.33%" valign="top" style="background-color:#FFFFFF;border:1px solid #CBD5E1;border-radius:10px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" height="84">
                      <tr>
                        <td valign="top" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748B;">
                          EMP. RELACIONADA
                        </td>
                      </tr>
                      <tr>
                        <td valign="middle" style="font-size:21px;font-weight:800;color:#0F172A;font-family:monospace;padding:6px 0;">
                          $ ${escapeHtml(formatClp(metrics.empRelacionada))}
                        </td>
                      </tr>
                      <tr>
                        <td valign="bottom" style="font-size:11px;color:#64748B;">
                          ${metrics.docsRelacionada} docs internos
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <!-- Fila 2 -->
                <tr>
                  <!-- Columna 1: EN FACTORING -->
                  <td width="33.33%" valign="top" style="background-color:#FAF5FF;border:1px solid #D8B4FE;border-radius:10px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" height="84">
                      <tr>
                        <td valign="top" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#7C3AED;">
                          EN FACTORING
                        </td>
                      </tr>
                      <tr>
                        <td valign="middle" style="font-size:21px;font-weight:800;color:#7C3AED;font-family:monospace;padding:6px 0;">
                          $ ${escapeHtml(formatClp(metrics.enFactoring))}
                        </td>
                      </tr>
                      <tr>
                        <td valign="bottom" style="font-size:11px;color:#64748B;">
                          ${metrics.docsFactoring} docs cedidos
                        </td>
                      </tr>
                    </table>
                  </td>

                  <!-- Columna 2: EN CONFIRMING -->
                  <td width="33.33%" valign="top" style="background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" height="84">
                      <tr>
                        <td valign="top" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#059669;">
                          EN CONFIRMING
                        </td>
                      </tr>
                      <tr>
                        <td valign="middle" style="font-size:21px;font-weight:800;color:#059669;font-family:monospace;padding:6px 0;">
                          $ ${escapeHtml(formatClp(metrics.enConfirming))}
                        </td>
                      </tr>
                      <tr>
                        <td valign="bottom" style="font-size:11px;color:#64748B;">
                          ${metrics.docsConfirming} docs programados
                        </td>
                      </tr>
                    </table>
                  </td>

                  <!-- Columna 3: CON CHEQUE -->
                  <td width="33.33%" valign="top" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" height="84">
                      <tr>
                        <td valign="top" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#B45309;">
                          CON CHEQUE
                        </td>
                      </tr>
                      <tr>
                        <td valign="middle" style="font-size:21px;font-weight:800;color:#B45309;font-family:monospace;padding:6px 0;">
                          $ ${escapeHtml(formatClp(metrics.conCheque))}
                        </td>
                      </tr>
                      <tr>
                        <td valign="bottom" style="font-size:11px;color:#64748B;">
                          ${metrics.docsCheque} cheques emitidos
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Llamado a la Acción -->
          <tr>
            <td style="background-color:#F8FAFC;padding:22px 28px;border-top:1px solid #E2E8F0;text-align:center;">
              <p style="margin:0 0 16px 0;font-size:13px;color:#475569;line-height:1.5;">
                Para revisar el detalle documento por documento, fechas de vencimiento, modalidades de pago o descargar respaldos, ingresa directamente a la plataforma:
              </p>
              <a href="https://finanzastc.holistex.cl/compras-tensacon/facturas-compras" style="display:inline-block;background-color:#E05A10;color:#FFFFFF;font-weight:bold;font-size:13px;padding:12px 24px;border-radius:8px;text-decoration:none;">
                Revisar Detalle 1 a 1 en Facturas de Compras
              </a>
              <p style="margin:14px 0 0 0;font-size:10px;color:#94A3B8;">
                Enviado automáticamente por Finanzas Core Tensacon · https://finanzastc.holistex.cl/compras-tensacon/facturas-compras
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
