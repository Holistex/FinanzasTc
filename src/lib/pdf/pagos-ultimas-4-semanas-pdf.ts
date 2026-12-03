import jsPDF from "jspdf";
import autoTable, { RowInput } from "jspdf-autotable";
import { CartolaLinea, MantenedorTipoPago } from "@/types/database.types";
import { LOGO_TENSACON_BASE64, LOGO_TENSACON_RATIO } from "@/lib/pdf/logo-tensacon";
import { formatCLP, formatDateCL } from "@/lib/utils";

interface Semana4Pagos {
  id: string;
  label: string;
  inicioStr: string;
  finStr: string;
}

function getSantiagoDateISO(date: Date = new Date()): string {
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

function formatFechaHoraSantiago(date: Date): { fecha: string; hora: string } {
  try {
    const fecha = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(date);
    const hora = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
    return { fecha, hora };
  } catch {
    return {
      fecha: date.toLocaleDateString("es-CL"),
      hora: date.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" }),
    };
  }
}

function normalizarFechaISO(raw: unknown): string {
  const str = String(raw || "").trim();
  if (!str) return "";
  const matchDMY = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (matchDMY) {
    return `${matchDMY[3]}-${matchDMY[2].padStart(2, "0")}-${matchDMY[1].padStart(2, "0")}`;
  }
  return str.slice(0, 10);
}

/**
 * Genera las últimas 4 semanas operativas corridas (Viernes a Jueves)
 * terminando en la semana actual.
 */
function getUltimas4SemanasViernesJueves(ahora: Date = new Date()): Semana4Pagos[] {
  const pad = (n: number) => String(n).padStart(2, "0");
  const toISO = (d: Date) =>
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const toDDMM = (d: Date) =>
    `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}`;

  const hoyStr = getSantiagoDateISO(ahora);
  const [y, m, d] = hoyStr.split("-").map((n) => parseInt(n, 10));
  const hoyUtc = new Date(Date.UTC(y, m - 1, d));

  // getUTCDay(): 0=Dom, 1=Lun, ..., 5=Vie, 6=Sáb
  const diasDesdeViernes = (hoyUtc.getUTCDay() + 2) % 7;

  const semanas: Semana4Pagos[] = [];
  for (let offset = 3; offset >= 0; offset--) {
    const inicio = new Date(
      Date.UTC(y, m - 1, d - diasDesdeViernes - offset * 7)
    );
    const fin = new Date(
      Date.UTC(
        inicio.getUTCFullYear(),
        inicio.getUTCMonth(),
        inicio.getUTCDate() + 6
      )
    );
    const inicioStr = toISO(inicio);
    const finStr = toISO(fin);
    semanas.push({
      id: inicioStr,
      label: `${toDDMM(inicio)} al ${toDDMM(fin)}`,
      inicioStr,
      finStr,
    });
  }

  return semanas;
}

export function exportPagosUltimas4SemanasToPdf({
  lineas,
  tiposPago,
  selectedBanco,
}: {
  lineas: CartolaLinea[];
  tiposPago: MantenedorTipoPago[];
  selectedBanco: string;
}) {
  const ahora = new Date();
  const hoyStr = getSantiagoDateISO(ahora);
  const semanas = getUltimas4SemanasViernesJueves(ahora);
  const fechaInicioStr = semanas[0].inicioStr;
  const fechaFinStr = semanas[semanas.length - 1].finStr;

  const tiposMap = new Map<string, MantenedorTipoPago>();
  tiposPago.forEach((tp) => tiposMap.set(tp.id, tp));

  // Filtrar egresos clasificados y asignarlos a las últimas 4 semanas
  interface MovimientoMatched {
    linea: CartolaLinea;
    fechaStr: string;
    categoria: string;
    monto: number;
    semana: Semana4Pagos;
  }

  const categoriasMap = new Map<
    string,
    { semanas: Record<string, number>; total: number }
  >();

  const totalesSemanales: Record<string, number> = {};
  semanas.forEach((s) => {
    totalesSemanales[s.id] = 0;
  });

  const movimientosMatched: MovimientoMatched[] = [];

  for (const l of lineas) {
    if (!l.tipo_pago_id) continue;
    if (selectedBanco !== "TODOS" && l.banco !== selectedBanco) continue;

    const giro = Math.abs(Number(l.giro || 0));
    const abono = Math.abs(Number(l.abono || 0));
    const monto = giro > 0 ? giro : abono;
    if (monto <= 0) continue;

    const fechaStr = normalizarFechaISO(l.fecha);
    const semMatch = semanas.find(
      (s) => fechaStr >= s.inicioStr && fechaStr <= s.finStr
    );
    if (!semMatch) continue;

    const cat = (
      l.tipo_pago?.nombre ||
      (l.tipo_pago_id ? tiposMap.get(l.tipo_pago_id)?.nombre : null) ||
      "SIN CLASIFICAR"
    ).toUpperCase();

    let entry = categoriasMap.get(cat);
    if (!entry) {
      entry = { semanas: {}, total: 0 };
      semanas.forEach((s) => {
        entry!.semanas[s.id] = 0;
      });
      categoriasMap.set(cat, entry);
    }

    entry.semanas[semMatch.id] = (entry.semanas[semMatch.id] || 0) + monto;
    entry.total += monto;
    totalesSemanales[semMatch.id] = (totalesSemanales[semMatch.id] || 0) + monto;

    movimientosMatched.push({
      linea: l,
      fechaStr,
      categoria: cat,
      monto,
      semana: semMatch,
    });
  }

  const matrizFilas = Array.from(categoriasMap.entries())
    .map(([categoria, data]) => ({
      categoria,
      semanas: data.semanas,
      total: data.total,
    }))
    .sort((a, b) => b.total - a.total || a.categoria.localeCompare(b.categoria, "es"));

  const granTotal4Semanas = matrizFilas.reduce((acc, f) => acc + f.total, 0);
  const topConcepto = matrizFilas[0] || null;

  const detalleOrdenado = [...movimientosMatched].sort((a, b) =>
    b.fechaStr.localeCompare(a.fechaStr)
  );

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
    "Departamento de Tesorería · Matriz Analítica de Pagos",
    sepX + 3.5,
    headerTopY + 8
  );

  const { fecha: fechaEmision, hora: horaEmision } = formatFechaHoraSantiago(ahora);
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
    "REPORTE EJECUTIVO DE PAGOS — ÚLTIMAS 4 SEMANAS (VIERNES A JUEVES)",
    margin,
    titleY
  );

  const bancoLabel =
    selectedBanco === "TODOS" ? "Todos los Bancos" : selectedBanco;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Período: ${formatDateCL(fechaInicioStr)} al ${formatDateCL(
      fechaFinStr
    )} | Filtro Banco: ${bancoLabel}`,
    margin,
    titleY + 4.5
  );

  // 2. Barra de 3 Tarjetas KPI
  const kpiY = titleY + 8;
  const kpiGap = 4;
  const kpiW = (contentWidth - kpiGap * 2) / 3;
  const kpiH = 14;

  const kpis = [
    {
      label: "TOTAL EGRESOS (ÚLTIMAS 4 SEMANAS)",
      value: formatCLP(granTotal4Semanas),
      bg: [255, 247, 237] as [number, number, number],
      border: [253, 186, 116] as [number, number, number],
      valColor: [194, 65, 12] as [number, number, number],
    },
    {
      label: "CONCEPTO PRINCIPAL",
      value: topConcepto
        ? `${topConcepto.categoria} (${formatCLP(topConcepto.total)})`
        : "Sin movimientos",
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      valColor: [15, 23, 42] as [number, number, number],
    },
    {
      label: "GIROS CLASIFICADOS (4 SEMANAS)",
      value: `${movimientosMatched.length} movimientos en ${matrizFilas.length} conceptos`,
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      valColor: [15, 23, 42] as [number, number, number],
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
    doc.setFontSize(10);
    doc.setTextColor(...kpi.valColor);
    doc.text(kpi.value, x + 3.5, kpiY + 11);
  });

  // 3. Tabla 1: Matriz Comparativa por Concepto
  let currentY = kpiY + kpiH + 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "1. MATRIZ COMPARATIVA DE EGRESOS POR CONCEPTO (ÚLTIMAS 4 SEMANAS)",
    margin,
    currentY
  );

  const matrixBody: RowInput[] =
    matrizFilas.length === 0
      ? [
          [
            {
              content:
                "No existen egresos bancarios clasificados en las últimas 4 semanas.",
              colSpan: 6,
              styles: {
                halign: "center" as const,
                textColor: [100, 116, 139] as [number, number, number],
              },
            },
          ],
        ]
      : matrizFilas.map((fila) => [
          fila.categoria,
          ...semanas.map((s) => formatCLP(fila.semanas[s.id] || 0)),
          formatCLP(fila.total),
        ]);

  if (matrizFilas.length > 0) {
    matrixBody.push([
      "TOTAL EGRESOS SEMANALES",
      ...semanas.map((s) => formatCLP(totalesSemanales[s.id] || 0)),
      formatCLP(granTotal4Semanas),
    ]);
  }

  autoTable(doc, {
    startY: currentY + 2.5,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [
      [
        "CONCEPTO / TIPO DE PAGO",
        ...semanas.map((s) => s.label),
        "TOTAL 4 SEMANAS",
      ],
    ],
    body: matrixBody,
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
      0: { halign: "left", fontStyle: "bold", cellWidth: 68 },
      1: { halign: "right" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right", fontStyle: "bold" },
    },
    didParseCell: (hookData) => {
      if (
        matrizFilas.length > 0 &&
        hookData.section === "body" &&
        hookData.row.index === matrixBody.length - 1
      ) {
        hookData.cell.styles.fillColor = [241, 245, 249];
        hookData.cell.styles.fontStyle = "bold";
        hookData.cell.styles.textColor = [15, 23, 42];
      }
    },
  });

  // 4. Tabla 2: Detalle de Giros / Pagos Clasificados
  const finalYMatrix =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || currentY + 30;
  currentY = finalYMatrix + 8;

  if (currentY > pageHeight - 35) {
    doc.addPage();
    currentY = 16;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "2. DETALLE DE GIROS / PAGOS CLASIFICADOS EN LAS ÚLTIMAS 4 SEMANAS",
    margin,
    currentY
  );

  const detailBody: RowInput[] =
    detalleOrdenado.length === 0
      ? [
          [
            {
              content:
                "No existen giros clasificados registrados en el período seleccionado.",
              colSpan: 6,
              styles: {
                halign: "center" as const,
                textColor: [100, 116, 139] as [number, number, number],
              },
            },
          ],
        ]
      : detalleOrdenado.map((m) => {
          const l = m.linea;
          const bancoOp = l.numero_operacion
            ? `${l.banco || "Banco"}\nOp: ${l.numero_operacion}`
            : l.banco || "—";
          return [
            m.semana.label,
            formatDateCL(m.fechaStr),
            bancoOp,
            m.categoria,
            l.descripcion || "—",
            formatCLP(m.monto),
          ];
        });

  autoTable(doc, {
    startY: currentY + 2.5,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [
      [
        "SEMANA",
        "FECHA",
        "BANCO / N° OP.",
        "CONCEPTO / TIPO DE PAGO",
        "DESCRIPCIÓN MOVIMIENTO",
        "MONTO ($ CLP)",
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
      0: { cellWidth: 28, halign: "center", fontStyle: "bold" },
      1: { cellWidth: 22, halign: "center" },
      2: { cellWidth: 34 },
      3: { cellWidth: 44, fontStyle: "bold" },
      4: { cellWidth: "auto" },
      5: { cellWidth: 30, halign: "right", fontStyle: "bold" },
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
      "Finanzas Core Tensacon · Tesorería Pagos (Últimas 4 Semanas Viernes a Jueves)",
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

  doc.save(`Reporte_Pagos_Ultimas_4_Semanas_${hoyStr}.pdf`);
}
