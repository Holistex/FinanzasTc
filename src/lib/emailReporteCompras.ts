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
  <title>Resumen Ejecutivo — Facturas de Compras (SII)</title>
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
                      RESUMEN EJECUTIVO — FACTURAS DE COMPRAS (SII)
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

          <!-- Cuadrícula Dashboard (6 Tarjetas KPI en 2 Columnas) -->
          <tr>
            <td style="padding:24px 28px 16px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;">
                <tr>
                  <!-- Columna Izquierda: 2 Tarjetas Grandes Apiladas -->
                  <td width="46%" valign="top" style="padding-right:12px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <!-- Tarjeta 1: TOTAL COMPRAS -->
                      <tr>
                        <td style="background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:16px 18px;">
                          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748B;margin-bottom:8px;">
                            TOTAL COMPRAS
                          </div>
                          <div style="font-size:24px;font-weight:800;color:#0F172A;font-family:monospace;line-height:1.2;">
                            $ ${escapeHtml(formatClp(metrics.totalCompras))}
                          </div>
                          <div style="font-size:11px;color:#64748B;margin-top:8px;">
                            ${metrics.totalDocsCompras} facturas DTE 33/34 · RCV SII
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <td style="height:12px;font-size:1px;line-height:1px;">&nbsp;</td>
                      </tr>
                      <!-- Tarjeta 2: DEUDA PROVEEDOR -->
                      <tr>
                        <td style="background-color:#EFF6FF;border:2px solid #3B82F6;border-radius:10px;padding:16px 18px;">
                          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#1D4ED8;margin-bottom:8px;">
                            DEUDA PROVEEDOR
                          </div>
                          <div style="font-size:24px;font-weight:800;color:#1D4ED8;font-family:monospace;line-height:1.2;">
                            $ ${escapeHtml(formatClp(metrics.deudaProveedor))}
                          </div>
                          <div style="font-size:11px;font-weight:600;color:#1D4ED8;margin-top:8px;">
                            ${metrics.docsDeudaProveedor} docs pendientes
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>

                  <!-- Columna Derecha: Cuadrícula 2x2 de 4 Tarjetas Compactas -->
                  <td width="54%" valign="top">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <!-- Fila 1 -->
                      <tr>
                        <td width="50%" valign="top" style="padding-right:6px;padding-bottom:12px;">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                            <tr>
                              <td style="background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:14px 15px;">
                                <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#64748B;margin-bottom:6px;">
                                  EMP. RELACIONADA
                                </div>
                                <div style="font-size:18px;font-weight:800;color:#0F172A;font-family:monospace;line-height:1.2;">
                                  $ ${escapeHtml(formatClp(metrics.empRelacionada))}
                                </div>
                                <div style="font-size:11px;color:#64748B;margin-top:6px;">
                                  ${metrics.docsRelacionada} docs internos
                                </div>
                              </td>
                            </tr>
                          </table>
                        </td>
                        <td width="50%" valign="top" style="padding-left:6px;padding-bottom:12px;">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                            <tr>
                              <td style="background-color:#FFFFFF;border:1px solid #DDD6FE;border-radius:10px;padding:14px 15px;">
                                <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#64748B;margin-bottom:6px;">
                                  EN FACTORING
                                </div>
                                <div style="font-size:18px;font-weight:800;color:#7C3AED;font-family:monospace;line-height:1.2;">
                                  $ ${escapeHtml(formatClp(metrics.enFactoring))}
                                </div>
                                <div style="font-size:11px;color:#64748B;margin-top:6px;">
                                  ${metrics.docsFactoring} docs cedidos
                                </div>
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>

                      <!-- Fila 2 -->
                      <tr>
                        <td width="50%" valign="top" style="padding-right:6px;">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                            <tr>
                              <td style="background-color:#FFFFFF;border:1px solid #A7F3D0;border-radius:10px;padding:14px 15px;">
                                <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#64748B;margin-bottom:6px;">
                                  EN CONFIRMING
                                </div>
                                <div style="font-size:18px;font-weight:800;color:#059669;font-family:monospace;line-height:1.2;">
                                  $ ${escapeHtml(formatClp(metrics.enConfirming))}
                                </div>
                                <div style="font-size:11px;color:#64748B;margin-top:6px;">
                                  ${metrics.docsConfirming} docs programados
                                </div>
                              </td>
                            </tr>
                          </table>
                        </td>
                        <td width="50%" valign="top" style="padding-left:6px;">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                            <tr>
                              <td style="background-color:#FFFFFF;border:1px solid #FDE68A;border-radius:10px;padding:14px 15px;">
                                <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#64748B;margin-bottom:6px;">
                                  CON CHEQUE
                                </div>
                                <div style="font-size:18px;font-weight:800;color:#B45309;font-family:monospace;line-height:1.2;">
                                  $ ${escapeHtml(formatClp(metrics.conCheque))}
                                </div>
                                <div style="font-size:11px;color:#64748B;margin-top:6px;">
                                  ${metrics.docsCheque} cheques emitidos
                                </div>
                              </td>
                            </tr>
                          </table>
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
