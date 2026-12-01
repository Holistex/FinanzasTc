import { FacturaCompra } from "@/types/database.types";
import { calcularDiasRestantesSantiago } from "@/lib/emailReporteGarantias";
import { formatDateCL, formatRutDisplay } from "@/lib/utils";

const RUTS_RELACIONADOS_EXCLUIDOS = new Set(["761735799", "761669389"]);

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

function formatClp(value: number | null | undefined): string {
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

function formatTipoDte(tipoDoc: number | null | undefined): string {
  const code = Number(tipoDoc || 33);
  switch (code) {
    case 33:
      return "33 - Factura";
    case 34:
      return "34 - Exenta";
    case 46:
      return "46 - Compra";
    case 56:
      return "56 - N. Débito";
    case 61:
      return "61 - N. Crédito";
    default:
      return `${code} - DTE`;
  }
}

export interface FacturaCompraPendienteEmail {
  id: string;
  tipo_doc: number;
  folio: number;
  rut_proveedor: string;
  razon_social: string;
  fecha_docto: string;
  fecha_vencimiento: string;
  modalidad: string;
  saldo_pendiente: number;
  diasRestantes: number;
}

export function filtrarFacturasComprasPendientes(
  facturas: FacturaCompra[],
  fechaReferencia: Date = new Date()
): FacturaCompraPendienteEmail[] {
  const result: FacturaCompraPendienteEmail[] = [];

  for (const f of facturas) {
    const saldo = Number(f.saldo_pendiente ?? f.monto_saldo ?? 0);
    if (saldo <= 0) continue;

    const estadoUpper = String(f.estado || "").trim().toUpperCase();
    const modUpper = String(f.modalidad || f.modalidad_pago || "")
      .trim()
      .toUpperCase();

    if (
      estadoUpper === "PAGADA" ||
      modUpper === "PAGADA" ||
      estadoUpper === "COMPRA_TC" ||
      modUpper === "COMPRA_TC"
    ) {
      continue;
    }

    const rutNorm = normalizeRutDigits(f.rut_proveedor);
    if (RUTS_RELACIONADOS_EXCLUIDOS.has(rutNorm)) {
      continue;
    }

    const fechaVenc = f.fecha_vencimiento || f.fecha_docto || "";
    const dias = calcularDiasRestantesSantiago(fechaVenc, fechaReferencia);

    result.push({
      id: f.id,
      tipo_doc: Number(f.tipo_doc || 33),
      folio: Number(f.folio || 0),
      rut_proveedor: f.rut_proveedor || "",
      razon_social: f.razon_social || "Proveedor sin razón social",
      fecha_docto: f.fecha_docto || "",
      fecha_vencimiento: fechaVenc,
      modalidad: modUpper || estadoUpper || "DEUDA_PROVEEDOR",
      saldo_pendiente: saldo,
      diasRestantes: dias,
    });
  }

  return result;
}

export function generarHtmlReporteComprasPendientes({
  facturasPendientes,
  fechaReporte = new Date(),
}: {
  facturasPendientes: FacturaCompraPendienteEmail[];
  fechaReporte?: Date;
}): string {
  const fechaFormateada = formatFechaHoraSantiago(fechaReporte);

  // Tabla 1: Vencidas y próximas a vencer (<= 30 días), ordenadas por fecha_vencimiento ASC
  const facturasUrgentes = facturasPendientes
    .filter((f) => f.diasRestantes <= 30)
    .sort((a, b) =>
      (a.fecha_vencimiento || "").localeCompare(b.fecha_vencimiento || "")
    );

  // Tabla 2: Resumen agrupado por proveedor (RUT + Razón Social), ordenado mayor a menor saldo
  const proveedoresMap = new Map<
    string,
    {
      rut: string;
      razonSocial: string;
      cantidad: number;
      subtotalSaldo: number;
    }
  >();

  for (const f of facturasPendientes) {
    const key = normalizeRutDigits(f.rut_proveedor) || f.razon_social;
    const existing = proveedoresMap.get(key);
    if (existing) {
      existing.cantidad += 1;
      existing.subtotalSaldo += f.saldo_pendiente;
    } else {
      proveedoresMap.set(key, {
        rut: f.rut_proveedor,
        razonSocial: f.razon_social,
        cantidad: 1,
        subtotalSaldo: f.saldo_pendiente,
      });
    }
  }

  const resumenProveedores = Array.from(proveedoresMap.values()).sort(
    (a, b) => b.subtotalSaldo - a.subtotalSaldo
  );

  const tabla1RowsHtml =
    facturasUrgentes.length === 0
      ? `<tr>
          <td colspan="9" style="padding:20px;text-align:center;color:#64748B;font-size:12px;border-bottom:1px solid #E2E8F0;background-color:#F8FAFC;">
            No existen facturas vencidas ni próximas a vencer en los próximos 30 días.
          </td>
        </tr>`
      : facturasUrgentes
          .map((f, idx) => {
            const rowBg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
            const isVencida = f.diasRestantes < 1;
            const estadoTexto = isVencida
              ? `Vencida (${f.diasRestantes} d)`
              : `Por Vencer (${f.diasRestantes} d)`;
            const estadoColor = isVencida ? "#DC2626" : "#D97706";
            const estadoBg = isVencida ? "#FEE2E2" : "#FEF3C7";

            return `<tr style="background-color:${rowBg};">
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#334155;font-size:11px;white-space:nowrap;">${escapeHtml(formatTipoDte(f.tipo_doc))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F172A;font-size:11px;white-space:nowrap;">${escapeHtml(f.folio)}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#475569;font-size:11px;white-space:nowrap;">${escapeHtml(formatRutDisplay(f.rut_proveedor) || f.rut_proveedor)}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#0F172A;font-size:11px;font-weight:600;">${escapeHtml(f.razon_social)}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#475569;font-size:11px;white-space:nowrap;text-align:center;">${escapeHtml(formatDateCL(f.fecha_docto))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:600;color:#0F172A;font-size:11px;white-space:nowrap;text-align:center;">${escapeHtml(formatDateCL(f.fecha_vencimiento))}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:center;white-space:nowrap;">
                <span style="display:inline-block;padding:3px 8px;border-radius:12px;background-color:${estadoBg};color:${estadoColor};font-size:10px;font-weight:700;">
                  ${escapeHtml(estadoTexto)}
                </span>
              </td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#334155;font-size:10px;font-weight:600;white-space:nowrap;">${escapeHtml(f.modalidad)}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F172A;font-size:11px;text-align:right;white-space:nowrap;">$ ${escapeHtml(formatClp(f.saldo_pendiente))}</td>
            </tr>`;
          })
          .join("");

  const tabla2RowsHtml =
    resumenProveedores.length === 0
      ? `<tr>
          <td colspan="4" style="padding:20px;text-align:center;color:#64748B;font-size:12px;border-bottom:1px solid #E2E8F0;background-color:#F8FAFC;">
            No existen saldos pendientes con proveedores externos.
          </td>
        </tr>`
      : resumenProveedores
          .map((prov, idx) => {
            const rowBg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
            return `<tr style="background-color:${rowBg};">
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#475569;font-size:11px;white-space:nowrap;">${escapeHtml(formatRutDisplay(prov.rut) || prov.rut)}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;color:#0F172A;font-size:11px;font-weight:600;">${escapeHtml(prov.razonSocial)}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#334155;font-size:11px;text-align:center;">${prov.cantidad}</td>
              <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F172A;font-size:11px;text-align:right;white-space:nowrap;">$ ${escapeHtml(formatClp(prov.subtotalSaldo))}</td>
            </tr>`;
          })
          .join("");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Reporte Ejecutivo de Facturas de Compras Pendientes</title>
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
                      REPORTE EJECUTIVO DE FACTURAS DE COMPRAS PENDIENTES / POR VENCER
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

          <!-- Tabla 1: Facturas Vencidas y Próximas a Vencer -->
          <tr>
            <td style="padding:20px 28px 8px 28px;">
              <div style="font-size:12px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;color:#B45309;border-left:4px solid #E05A10;padding-left:10px;">
                1. FACTURAS VENCIDAS Y PRÓXIMAS A VENCER (≤ 30 DÍAS)
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:6px 28px 20px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
                <thead>
                  <tr style="background-color:#0F172A;color:#FFFFFF;">
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">TIPO DTE</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">FOLIO</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">RUT PROVEEDOR</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">PROVEEDOR / RAZÓN SOCIAL</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">EMISIÓN</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">VENCIMIENTO</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">ESTADO / DÍAS</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">MODALIDAD</th>
                    <th style="padding:10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">SALDO PENDIENTE ($ CLP)</th>
                  </tr>
                </thead>
                <tbody>
                  ${tabla1RowsHtml}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- Tabla 2: Resumen de Deuda Pendiente por Proveedor -->
          <tr>
            <td style="padding:4px 28px 8px 28px;">
              <div style="font-size:12px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;color:#0F172A;border-left:4px solid #0F172A;padding-left:10px;">
                2. RESUMEN DE DEUDA PENDIENTE POR PROVEEDOR
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:6px 28px 24px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;">
                <thead>
                  <tr style="background-color:#0F172A;color:#FFFFFF;">
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">RUT PROVEEDOR</th>
                    <th style="padding:10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">PROVEEDOR / RAZÓN SOCIAL</th>
                    <th style="padding:10px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">CANT. DOCUMENTOS</th>
                    <th style="padding:10px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">SALDO PENDIENTE ($ CLP)</th>
                  </tr>
                </thead>
                <tbody>
                  ${tabla2RowsHtml}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- Pie de Correo -->
          <tr>
            <td style="background-color:#F8FAFC;padding:18px 28px;border-top:1px solid #E2E8F0;text-align:center;">
              <p style="margin:0 0 12px 0;font-size:12px;color:#475569;">
                Para gestionar modalidades de pago, neteos o registrar abonos, ingresa al módulo de Facturas de Compras:
              </p>
              <a href="https://finanzastc.holistex.cl/compras-tensacon/facturas-compras" style="display:inline-block;padding:9px 18px;background-color:#E05A10;color:#FFFFFF;text-decoration:none;font-size:12px;font-weight:700;border-radius:6px;">
                Ir a Facturas de Compras (SII)
              </a>
              <p style="margin:12px 0 0 0;font-size:10px;color:#94A3B8;">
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
