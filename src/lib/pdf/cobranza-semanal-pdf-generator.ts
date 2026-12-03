import jsPDF from "jspdf";
import autoTable, { RowInput } from "jspdf-autotable";
import { ResumenSemanaCobranza } from "@/actions/gestion-cobranza.actions";
import { LOGO_TENSACON_BASE64, LOGO_TENSACON_RATIO } from "@/lib/pdf/logo-tensacon";
import { formatDateCL, formatRutDisplay } from "@/lib/utils";

type GestionEnriquecida = ResumenSemanaCobranza["gestiones"][number];

function getSantiagoDateISO(date: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function formatFechaHoraSantiago(iso: string): { fecha: string; hora: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { fecha: "—", hora: "" };
  try {
    const fecha = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(d);
    const hora = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
    return { fecha, hora };
  } catch {
    return {
      fecha: d.toLocaleDateString("es-CL"),
      hora: d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" }),
    };
  }
}

function getUltimas4SemanasWindow(ahora: Date = new Date()): {
  fechaInicioStr: string;
  fechaFinStr: string;
} {
  const hoyStr = getSantiagoDateISO(ahora);
  const [y, m, d] = hoyStr.split("-").map((n) => parseInt(n, 10));
  const hoyUtc = new Date(Date.UTC(y, m - 1, d));
  // getUTCDay(): 0=Dom, 1=Lun, ..., 6=Sáb -> offset desde Lunes
  const diaSem = hoyUtc.getUTCDay();
  const offsetDesdeLunes = (diaSem + 6) % 7;
  // Lunes de la semana actual menos 21 días = inicio de las últimas 4 semanas corridas
  const inicioUtc = new Date(
    Date.UTC(y, m - 1, d - offsetDesdeLunes - 21)
  );
  const pad = (n: number) => String(n).padStart(2, "0");
  const fechaInicioStr = `${inicioUtc.getUTCFullYear()}-${pad(
    inicioUtc.getUTCMonth() + 1
  )}-${pad(inicioUtc.getUTCDate())}`;

  return { fechaInicioStr, fechaFinStr: hoyStr };
}

export function exportUltimas4SemanasCobranzaToPdf({
  resumenSemanas,
}: {
  resumenSemanas: ResumenSemanaCobranza[];
}) {
  const ahora = new Date();
  const { fechaInicioStr, fechaFinStr } = getUltimas4SemanasWindow(ahora);

  // Deduplicar gestiones y filtrar últimas 4 semanas corridas
  const gestionesMap = new Map<string, GestionEnriquecida>();
  for (const sem of resumenSemanas || []) {
    for (const g of sem.gestiones || []) {
      if (!g.created_at) continue;
      const gDate = new Date(g.created_at);
      if (Number.isNaN(gDate.getTime())) continue;
      const gDateStr = getSantiagoDateISO(gDate);
      if (gDateStr >= fechaInicioStr && gDateStr <= fechaFinStr) {
        if (!gestionesMap.has(g.id)) {
          gestionesMap.set(g.id, g);
        }
      }
    }
  }

  const gestionesPeriodo = Array.from(gestionesMap.values());

  // Agrupar por usuario gestor
  interface ResumenUsuario {
    usuario: string;
    total: number;
    llamadas: number;
    correos: number;
    whatsapp: number;
    compromisos: number;
    folios: Set<number>;
  }

  const usuariosMap = new Map<string, ResumenUsuario>();
  let totalLlamadas = 0;
  let totalCorreos = 0;
  let totalWhatsapp = 0;
  let totalCompromisos = 0;

  for (const g of gestionesPeriodo) {
    const usuario = (g.usuario_nombre || "Sin usuario asignado").trim();
    let entry = usuariosMap.get(usuario);
    if (!entry) {
      entry = {
        usuario,
        total: 0,
        llamadas: 0,
        correos: 0,
        whatsapp: 0,
        compromisos: 0,
        folios: new Set<number>(),
      };
      usuariosMap.set(usuario, entry);
    }

    entry.total += 1;
    if (g.tipo_gestion === "LLAMADA") {
      entry.llamadas += 1;
      totalLlamadas += 1;
    } else if (g.tipo_gestion === "CORREO") {
      entry.correos += 1;
      totalCorreos += 1;
    } else if (g.tipo_gestion === "WHATSAPP") {
      entry.whatsapp += 1;
      totalWhatsapp += 1;
    }
    if (g.fecha_compromiso_pago) {
      entry.compromisos += 1;
      totalCompromisos += 1;
    }
    if (g.factura_folio) {
      entry.folios.add(Number(g.factura_folio));
    }
  }

  const resumenUsuarios = Array.from(usuariosMap.values()).sort(
    (a, b) => b.total - a.total || a.usuario.localeCompare(b.usuario, "es")
  );
  const rankMap = new Map<string, number>(
    resumenUsuarios.map((u, idx) => [u.usuario, idx])
  );

  // Ordenar detalle: por ranking de usuario (más activo arriba), luego fecha descendente
  const detalleOrdenado = [...gestionesPeriodo].sort((a, b) => {
    const uA = (a.usuario_nombre || "Sin usuario asignado").trim();
    const uB = (b.usuario_nombre || "Sin usuario asignado").trim();
    const rA = rankMap.get(uA) ?? 999;
    const rB = rankMap.get(uB) ?? 999;
    if (rA !== rB) return rA - rB;
    return (b.created_at || "").localeCompare(a.created_at || "");
  });

  // =========================================================================
  // GENERACIÓN PDF (Estándar Corporativo Claro Tensacon)
  // =========================================================================
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // 1. Membrete Corporativo Claro Tensacon
  const headerTopY = 10;
  const logoHeight = 9.5;
  const logoWidth = logoHeight * LOGO_TENSACON_RATIO;

  try {
    doc.addImage(
      LOGO_TENSACON_BASE64,
      "PNG",
      margin,
      headerTopY,
      logoWidth,
      logoHeight
    );
  } catch {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(224, 90, 16);
    doc.text("TENSACON S.A.", margin, headerTopY + 7);
  }

  const sepX = margin + logoWidth + 3.5;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(sepX, headerTopY + 0.5, sepX, headerTopY + logoHeight - 0.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text("Gerencia de Administración y Finanzas", sepX + 3.5, headerTopY + 4);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 41, 59);
  doc.text(
    "Departamento de Crédito & Gestión de Cobranza",
    sepX + 3.5,
    headerTopY + 8
  );

  const { fecha: fechaEmision, hora: horaEmision } = formatFechaHoraSantiago(
    ahora.toISOString()
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Emisión: ${fechaEmision}, ${horaEmision} hrs · Santiago de Chile`,
    pageWidth - margin,
    headerTopY + 6,
    { align: "right" }
  );

  // Título Principal
  const titleY = headerTopY + logoHeight + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "REPORTE EJECUTIVO DE GESTIONES DE COBRANZA — ÚLTIMAS 4 SEMANAS",
    margin,
    titleY
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Período auditado: ${formatDateCL(fechaInicioStr)} al ${formatDateCL(
      fechaFinStr
    )} (4 semanas corridas incluyendo semana actual)`,
    margin,
    titleY + 4.5
  );

  // 2. Barra de 4 Tarjetas KPI
  const kpiY = titleY + 8;
  const kpiGap = 4;
  const kpiW = (contentWidth - kpiGap * 3) / 4;
  const kpiH = 14;

  const kpis = [
    {
      label: "TOTAL GESTIONES (4 SEM.)",
      value: String(gestionesPeriodo.length),
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      valColor: [15, 23, 42] as [number, number, number],
    },
    {
      label: "USUARIOS GESTORES ACTIVOS",
      value: String(resumenUsuarios.length),
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      valColor: [15, 23, 42] as [number, number, number],
    },
    {
      label: "LLAMADAS / CORREOS / WA",
      value: `${totalLlamadas} / ${totalCorreos} / ${totalWhatsapp}`,
      bg: [255, 247, 237] as [number, number, number],
      border: [253, 186, 116] as [number, number, number],
      valColor: [194, 65, 12] as [number, number, number],
    },
    {
      label: "COMPROMISOS AGENDADOS",
      value: String(totalCompromisos),
      bg: [236, 253, 245] as [number, number, number],
      border: [167, 243, 208] as [number, number, number],
      valColor: [4, 120, 87] as [number, number, number],
    },
  ];

  kpis.forEach((kpi, idx) => {
    const x = margin + idx * (kpiW + kpiGap);
    doc.setFillColor(...kpi.bg);
    doc.setDrawColor(...kpi.border);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, kpiY, kpiW, kpiH, 1.5, 1.5, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + 3.5, kpiY + 4.8);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...kpi.valColor);
    doc.text(kpi.value, x + 3.5, kpiY + 11);
  });

  // 3. Tabla 1: Resumen de Desempeño por Usuario
  let currentY = kpiY + kpiH + 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "1. RESUMEN DE DESEMPEÑO POR USUARIO (ÚLTIMAS 4 SEMANAS)",
    margin,
    currentY
  );

  const summaryBody: RowInput[] =
    resumenUsuarios.length === 0
      ? [
          [
            {
              content:
                "No existen gestiones de cobranza registradas en las últimas 4 semanas.",
              colSpan: 7,
              styles: { halign: "center" as const, textColor: [100, 116, 139] as [number, number, number] },
            },
          ],
        ]
      : resumenUsuarios.map((u) => [
          u.usuario,
          String(u.total),
          String(u.llamadas),
          String(u.correos),
          String(u.whatsapp),
          String(u.compromisos),
          String(u.folios.size),
        ]);

  if (resumenUsuarios.length > 0) {
    const totalFoliosUnicos = new Set(
      gestionesPeriodo.map((g) => Number(g.factura_folio)).filter(Boolean)
    ).size;
    summaryBody.push([
      "TOTAL GENERAL",
      String(gestionesPeriodo.length),
      String(totalLlamadas),
      String(totalCorreos),
      String(totalWhatsapp),
      String(totalCompromisos),
      String(totalFoliosUnicos),
    ]);
  }

  autoTable(doc, {
    startY: currentY + 2.5,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [
      [
        "USUARIO / GESTOR",
        "TOTAL GESTIONES",
        "LLAMADAS",
        "CORREOS",
        "WHATSAPP",
        "COMPROMISOS PAGO",
        "FACTURAS DISTINTAS",
      ],
    ],
    body: summaryBody,
    theme: "grid",
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.5,
      halign: "center",
    },
    styles: {
      fontSize: 7.5,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { halign: "left", fontStyle: "bold" },
      1: { halign: "center", fontStyle: "bold" },
      2: { halign: "center" },
      3: { halign: "center" },
      4: { halign: "center" },
      5: { halign: "center" },
      6: { halign: "center" },
    },
    didParseCell: (hookData) => {
      if (
        resumenUsuarios.length > 0 &&
        hookData.section === "body" &&
        hookData.row.index === summaryBody.length - 1
      ) {
        hookData.cell.styles.fillColor = [241, 245, 249];
        hookData.cell.styles.fontStyle = "bold";
        hookData.cell.styles.textColor = [15, 23, 42];
      }
    },
  });

  // 4. Tabla 2: Detalle de Gestiones por Usuario
  const finalYSummary =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || currentY + 30;
  currentY = finalYSummary + 8;

  if (currentY > pageHeight - 35) {
    doc.addPage();
    currentY = 16;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "2. DETALLE DE GESTIONES REGISTRADAS POR USUARIO",
    margin,
    currentY
  );

  const detailBody: RowInput[] =
    detalleOrdenado.length === 0
      ? [
          [
            {
              content:
                "No existen registros detallados en el período seleccionado.",
              colSpan: 7,
              styles: { halign: "center" as const, textColor: [100, 116, 139] as [number, number, number] },
            },
          ],
        ]
      : detalleOrdenado.map((g) => {
          const { fecha, hora } = formatFechaHoraSantiago(g.created_at);
          const clienteStr = `${g.factura_razon_social || "—"}\n${
            formatRutDisplay(g.factura_rut_cliente) || ""
          }`.trim();
          const obsStr = g.contacto_nombre
            ? `${g.observaciones || ""}\nContacto: ${g.contacto_nombre}${
                g.contacto_telefono_email
                  ? ` (${g.contacto_telefono_email})`
                  : ""
              }`
            : g.observaciones || "—";

          return [
            (g.usuario_nombre || "Sin usuario asignado").trim(),
            `${fecha}\n${hora} hrs`,
            `#${g.factura_folio}`,
            clienteStr,
            g.tipo_gestion || "—",
            g.fecha_compromiso_pago
              ? formatDateCL(g.fecha_compromiso_pago)
              : "Sin compromiso",
            obsStr,
          ];
        });

  autoTable(doc, {
    startY: currentY + 2.5,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [
      [
        "USUARIO / GESTOR",
        "FECHA / HORA",
        "FOLIO",
        "CLIENTE / RUT",
        "CANAL",
        "COMPROMISO",
        "OBSERVACIONES",
      ],
    ],
    body: detailBody,
    theme: "striped",
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.2,
    },
    styles: {
      fontSize: 7,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      valign: "top",
    },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: "bold" },
      1: { cellWidth: 24, halign: "center" },
      2: { cellWidth: 18, halign: "center", fontStyle: "bold" },
      3: { cellWidth: 50 },
      4: { cellWidth: 22, halign: "center", fontStyle: "bold" },
      5: { cellWidth: 25, halign: "center" },
      6: { cellWidth: "auto" },
    },
  });

  // Pie de página corporativo en todas las páginas
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(
      "Finanzas Core Tensacon · Reporte de Gestión de Cobranza (Últimas 4 Semanas)",
      margin,
      pageHeight - 7
    );
    doc.text(
      `Página ${i} de ${totalPages}`,
      pageWidth - margin,
      pageHeight - 7,
      { align: "right" }
    );
  }

  doc.save(`Reporte_Cobranza_Ultimas_4_Semanas_${fechaFinStr}.pdf`);
}
