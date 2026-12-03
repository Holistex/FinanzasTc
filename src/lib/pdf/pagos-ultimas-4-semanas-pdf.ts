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

function formatMillones(val: number, withSpace: boolean = true): string {
  const space = withSpace ? " " : "";
  if (val >= 1_000_000) {
    return `$${space}${(val / 1_000_000).toFixed(1).replace(".", ",")}M`;
  }
  if (val >= 1_000) {
    return `$${space}${Math.round(val / 1_000)}K`;
  }
  if (val > 0) {
    return `$${space}${Math.round(val)}`;
  }
  return "$0";
}

function getConceptoColor(categoria: string): [number, number, number] {
  const up = categoria.toUpperCase();
  if (up.includes("PROVEEDOR")) return [15, 23, 42]; // #0F172A
  if (up.includes("IMPUESTO") || up.includes("SII")) return [224, 90, 16]; // #E05A10
  if (up.includes("FACTORING") || up.includes("CONFIRMING")) return [37, 99, 235]; // #2563EB
  if (up.includes("REMUNERACION")) return [16, 185, 129]; // #10B981
  if (up.includes("PASIVO")) return [124, 58, 237]; // #7C3AED
  if (up.includes("CAJA CHICA")) return [245, 158, 11]; // #F59E0B
  return [148, 163, 184]; // #94A3B8
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function drawCorporateHeader(
  doc: jsPDF,
  margin: number,
  pageWidth: number,
  subtitleDept: string,
  fechaEmision: string,
  horaEmision: string
): number {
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
  doc.text(subtitleDept, sepX + 3.5, headerTopY + 8);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Emisión: ${fechaEmision}, ${horaEmision} hrs · Santiago de Chile`,
    pageWidth - margin,
    headerTopY + 6,
    { align: "right" }
  );

  return headerTopY + logoHeight;
}

function drawSignatureBlock(
  doc: jsPDF,
  margin: number,
  pageWidth: number,
  sigY: number
) {
  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    "Consolidado extraído desde FINANZAS CORE Tensacon · Departamento de Tesorería.",
    margin,
    sigY
  );

  const sigLineW = 64;
  const sigLineX = pageWidth - margin - sigLineW;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.line(sigLineX, sigY - 4.5, pageWidth - margin, sigY - 4.5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text("Gerencia de Administración y Finanzas", pageWidth - margin, sigY, {
    align: "right",
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text("TENSACON S.A.", pageWidth - margin, sigY + 3.5, { align: "right" });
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

  const categoriasMap = new Map<
    string,
    { semanas: Record<string, number>; total: number }
  >();

  const totalesSemanales: Record<string, number> = {};
  semanas.forEach((s) => {
    totalesSemanales[s.id] = 0;
  });

  let totalMovimientosMatched = 0;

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
    totalMovimientosMatched += 1;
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

  // =========================================================================
  // GENERACIÓN PDF (1 PÁGINA EJECUTIVA — Estándar Corporativo Claro Tensacon)
  // =========================================================================
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // 1. Membrete Corporativo Claro Tensacon (Página 1)
  const { fecha: fechaEmision, hora: horaEmision } = formatFechaHoraSantiago(ahora);
  const headerBottomY = drawCorporateHeader(
    doc,
    margin,
    pageWidth,
    "Departamento de Tesorería · Matriz Analítica de Pagos",
    fechaEmision,
    horaEmision
  );

  // Título Principal
  const titleY = headerBottomY + 6;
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
      value: `${totalMovimientosMatched} movimientos en ${matrizFilas.length} conceptos`,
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

  // 3. Tabla Única: Matriz Comparativa por Concepto
  const currentY = kpiY + kpiH + 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "MATRIZ COMPARATIVA DE EGRESOS POR CONCEPTO (ÚLTIMAS 4 SEMANAS)",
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
    margin: { left: margin, right: margin, bottom: 24 },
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
      cellPadding: 2,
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

  // 4. Pie Institucional y Firma debajo de la tabla (Página 1)
  const finalYMatrix =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || currentY + 40;
  const sigY1 = Math.min(finalYMatrix + 12, pageHeight - 16);
  drawSignatureBlock(doc, margin, pageWidth, sigY1);

  // =========================================================================
  // PÁGINA 2: ANÁLISIS GRÁFICO SEMANAL POR CONCEPTO (SVG / VECTORIAL NATIVO)
  // =========================================================================
  doc.addPage();

  const headerBottomY2 = drawCorporateHeader(
    doc,
    margin,
    pageWidth,
    "Departamento de Tesorería · Análisis Gráfico Semanal",
    fechaEmision,
    horaEmision
  );

  const title2Y = headerBottomY2 + 5.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "EVOLUCIÓN Y COMPORTAMIENTO DE EGRESOS SEMANA A SEMANA POR ÍTEM",
    margin,
    title2Y
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Período: ${formatDateCL(fechaInicioStr)} al ${formatDateCL(
      fechaFinStr
    )} | Filtro Banco: ${bancoLabel}`,
    margin,
    title2Y + 4
  );

  // B. Bloque Superior — Gráfico General de Barras Apiladas + Tendencia
  const blockTopY = title2Y + 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "TOTAL EGRESOS SEMANALES Y COMPOSICIÓN POR CONCEPTO (4 SEMANAS)",
    margin,
    blockTopY
  );

  const chartBoxY = blockTopY + 2;
  const chartBoxH = 54;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, chartBoxY, contentWidth, chartBoxH, 1.5, 1.5, "FD");

  // Preparar top 6 conceptos + OTROS CONCEPTOS
  const topConcepts = matrizFilas.slice(0, 6);
  const otherConcepts = matrizFilas.slice(6);

  interface StackedSeries {
    label: string;
    color: [number, number, number];
    semanas: Record<string, number>;
    total: number;
  }

  const seriesList: StackedSeries[] = topConcepts.map((c) => ({
    label: c.categoria,
    color: getConceptoColor(c.categoria),
    semanas: c.semanas,
    total: c.total,
  }));

  if (otherConcepts.length > 0) {
    const otherSem: Record<string, number> = {};
    semanas.forEach((s) => {
      otherSem[s.id] = otherConcepts.reduce(
        (acc, c) => acc + (c.semanas[s.id] || 0),
        0
      );
    });
    const otherTotal = otherConcepts.reduce((acc, c) => acc + c.total, 0);
    if (otherTotal > 0) {
      seriesList.push({
        label: "OTROS CONCEPTOS",
        color: [148, 163, 184],
        semanas: otherSem,
        total: otherTotal,
      });
    }
  }

  const plotX = margin + 15;
  const plotY = chartBoxY + 7.5;
  const plotW = 166;
  const plotH = 38;

  const maxSemTotal = Math.max(
    1,
    ...semanas.map((s) => totalesSemanales[s.id] || 0)
  );
  const yScaleMax = maxSemTotal * 1.15;

  // Líneas de grilla horizontales
  for (let i = 0; i <= 3; i++) {
    const ratio = i / 3;
    const gy = plotY + plotH - ratio * plotH;
    doc.setDrawColor(241, 245, 249);
    doc.setLineWidth(0.25);
    doc.line(plotX, gy, plotX + plotW, gy);

    const valAxis = yScaleMax * ratio;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text(formatMillones(valAxis, false), plotX - 2, gy + 1, {
      align: "right",
    });
  }

  // Eje X base
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);

  // Dibujar 4 columnas apiladas
  const slotW = plotW / 4;
  const barW = 22;
  const trendPoints: Array<{ x: number; y: number }> = [];

  semanas.forEach((sem, sIdx) => {
    const centerX = plotX + sIdx * slotW + slotW / 2;
    const barX = centerX - barW / 2;
    let currentBottomY = plotY + plotH;

    seriesList.forEach((serie) => {
      const val = serie.semanas[sem.id] || 0;
      if (val <= 0) return;
      const segH = (val / yScaleMax) * plotH;
      const segY = currentBottomY - segH;

      doc.setFillColor(...serie.color);
      doc.rect(barX, segY, barW, segH, "F");

      // Etiqueta interna si el segmento es suficientemente alto
      if (segH >= 4.8) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(5.5);
        doc.setTextColor(255, 255, 255);
        doc.text(formatMillones(val, false), centerX, segY + segH / 2 + 1, {
          align: "center",
        });
      }

      currentBottomY = segY;
    });

    const semTotal = totalesSemanales[sem.id] || 0;
    trendPoints.push({ x: centerX, y: currentBottomY });

    // Etiqueta total semanal sobre cada barra
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    doc.setTextColor(15, 23, 42);
    doc.text(formatMillones(semTotal), centerX, currentBottomY - 2, {
      align: "center",
    });

    // Etiqueta X (rango semanal)
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(71, 85, 105);
    doc.text(sem.label, centerX, plotY + plotH + 4.5, { align: "center" });
  });

  // Curva / línea de tendencia sobre totales semanales
  if (trendPoints.length > 1) {
    doc.setDrawColor(224, 90, 16);
    doc.setLineWidth(0.5);
    for (let i = 0; i < trendPoints.length - 1; i++) {
      doc.line(
        trendPoints[i].x,
        trendPoints[i].y,
        trendPoints[i + 1].x,
        trendPoints[i + 1].y
      );
    }
    trendPoints.forEach((pt) => {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(224, 90, 16);
      doc.setLineWidth(0.5);
      doc.circle(pt.x, pt.y, 1.1, "FD");
    });
  }

  // Leyenda compacta al costado derecho
  const legX = plotX + plotW + 8;
  const legY = chartBoxY + 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text("COMPOSICIÓN (TOTAL 4 SEM.)", legX, legY);

  seriesList.forEach((serie, idx) => {
    const rowY = legY + 5.5 + idx * 5.6;
    doc.setFillColor(...serie.color);
    doc.roundedRect(legX, rowY - 2.3, 3, 3, 0.5, 0.5, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6);
    doc.setTextColor(30, 41, 59);
    doc.text(truncateText(serie.label, 25), legX + 4.5, rowY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text(formatMillones(serie.total), margin + contentWidth - 4, rowY, {
      align: "right",
    });
  });

  // C. Bloque Inferior — Grid de Mini-Gráficos por Ítem (Small Multiples 3x4 = 12 Tarjetas)
  const gridTitleY = chartBoxY + chartBoxH + 5.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "COMPORTAMIENTO INDIVIDUAL POR CONCEPTO (ESCALA PROPIA POR ÍTEM)",
    margin,
    gridTitleY
  );

  const gridStartY = gridTitleY + 2;
  const cols = 3;
  const gapX = 3.5;
  const gapY = 2.6;
  const cardW = (contentWidth - gapX * (cols - 1)) / cols;
  const cardH = 19.5;
  const itemsToPlot = matrizFilas.slice(0, 12);
  const shortDates = semanas.map((s) => s.label.slice(0, 5));

  itemsToPlot.forEach((item, idx) => {
    const colIdx = idx % cols;
    const rowIdx = Math.floor(idx / cols);
    const cardX = margin + colIdx * (cardW + gapX);
    const cardY = gridStartY + rowIdx * (cardH + gapY);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.28);
    doc.roundedRect(cardX, cardY, cardW, cardH, 1.2, 1.2, "FD");

    // Cabecera de la tarjeta
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(truncateText(item.categoria, 28), cardX + 2.8, cardY + 3.8);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    doc.setTextColor(224, 90, 16);
    doc.text(formatMillones(item.total), cardX + cardW - 2.8, cardY + 3.8, {
      align: "right",
    });

    // Mini-gráfico interno de 4 puntos/barras con escala propia
    const mX = cardX + 7;
    const mY = cardY + 7;
    const mW = cardW - 14;
    const mH = 8;

    const vals = semanas.map((s) => item.semanas[s.id] || 0);
    const maxItemVal = Math.max(1, ...vals);
    const itemColor = getConceptoColor(item.categoria);

    // Línea base
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(mX, mY + mH, mX + mW, mY + mH);

    const pts: Array<{ x: number; y: number; val: number }> = [];
    const stepX = mW / 3;

    vals.forEach((v, i) => {
      const px = mX + i * stepX;
      const barMiniW = 6;
      const barMiniH = v > 0 ? Math.max(0.8, (v / maxItemVal) * mH) : 0;
      const py = mY + mH - barMiniH;

      // Barra de fondo suave
      if (barMiniH > 0) {
        doc.setFillColor(241, 245, 249);
        doc.rect(px - barMiniW / 2, py, barMiniW, barMiniH, "F");
      }

      pts.push({ x: px, y: py, val: v });
    });

    // Línea conectada
    doc.setDrawColor(...itemColor);
    doc.setLineWidth(0.45);
    for (let i = 0; i < pts.length - 1; i++) {
      doc.line(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
    }

    // Puntos, montos abreviados arriba y fechas abajo
    pts.forEach((pt, i) => {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...itemColor);
      doc.setLineWidth(0.45);
      doc.circle(pt.x, pt.y, 0.85, "FD");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(5.3);
      doc.setTextColor(51, 65, 85);
      doc.text(formatMillones(pt.val, false), pt.x, pt.y - 1.3, {
        align: "center",
      });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(5.2);
      doc.setTextColor(100, 116, 139);
      doc.text(shortDates[i], pt.x, cardY + cardH - 1.4, { align: "center" });
    });
  });

  // D. Pie Institucional y Firma en Página 2
  drawSignatureBlock(doc, margin, pageWidth, pageHeight - 14);

  // Pie de página corporativo en todas las páginas (Página 1 de 2, Página 2 de 2)
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(
      "Finanzas Core Tensacon · Tesorería Pagos (Últimas 4 Semanas Viernes a Jueves)",
      margin,
      pageHeight - 6
    );
    doc.text(
      `Página ${i} de ${totalPages}`,
      pageWidth - margin,
      pageHeight - 6,
      { align: "right" }
    );
  }

  doc.save(`Reporte_Pagos_Ultimas_4_Semanas_${hoyStr}.pdf`);
}
