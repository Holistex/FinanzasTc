import jsPDF from "jspdf";
import autoTable, { RowInput } from "jspdf-autotable";
import { DatosInformeDirectorio } from "@/actions/directorio-reporte.actions";
import { LOGO_TENSACON_BASE64, LOGO_TENSACON_RATIO } from "@/lib/pdf/logo-tensacon";
import { formatCLP, formatDateCL } from "@/lib/utils";
import { FacturaVenta, GarantiaItemWithRelations } from "@/types/database.types";

// ============================================================================
// UTILIDADES DE FORMATO Y FECHA (HORA CHILE)
// ============================================================================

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

function formatFechaHoraSantiago(date: Date = new Date()): {
  fecha: string;
  hora: string;
  correlativo: string;
} {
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
    const iso = getSantiagoDateISO(date).replace(/-/g, "");
    const hhmm = hora.replace(":", "");
    return { fecha, hora, correlativo: `${iso}-${hhmm}` };
  } catch {
    const iso = date.toISOString().slice(0, 10);
    return {
      fecha: iso,
      hora: "09:00",
      correlativo: iso.replace(/-/g, ""),
    };
  }
}

function formatMillones(val: number, withSpace: boolean = true): string {
  const space = withSpace ? " " : "";
  if (Math.abs(val) >= 1_000_000) {
    return `$${space}${(val / 1_000_000).toFixed(1).replace(".", ",")}M`;
  }
  if (Math.abs(val) >= 1_000) {
    return `$${space}${Math.round(val / 1_000)}K`;
  }
  if (val !== 0) {
    return `$${space}${Math.round(val)}`;
  }
  return "$0";
}

function formatUF(val: number): string {
  return `UF ${Number(val || 0).toLocaleString("es-CL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function truncateText(text: string, maxLen: number): string {
  const s = String(text || "").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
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

function diffDiasCalendario(fechaObjetivo: string, hoyStr: string): number {
  if (!fechaObjetivo) return 0;
  const pObj = fechaObjetivo.slice(0, 10).split("-").map(Number);
  const pHoy = hoyStr.split("-").map(Number);
  if (pObj.length < 3 || pHoy.length < 3) return 0;
  const tObj = Date.UTC(pObj[0], pObj[1] - 1, pObj[2]);
  const tHoy = Date.UTC(pHoy[0], pHoy[1] - 1, pHoy[2]);
  return Math.round((tObj - tHoy) / 86_400_000);
}

function resolveDeudaVenta(f: FacturaVenta): number {
  if (Number(f.tipo_doc) === 61) return 0;
  if (f.deuda_cliente !== null && f.deuda_cliente !== undefined) {
    return Math.max(0, Number(f.deuda_cliente));
  }
  return Math.max(0, Number(f.monto_neto_saldo ?? f.monto_total ?? 0));
}

function getConceptoColor(categoria: string): [number, number, number] {
  const up = categoria.toUpperCase();
  if (up.includes("PROVEEDOR")) return [15, 23, 42];
  if (up.includes("IMPUESTO") || up.includes("SII")) return [224, 90, 16];
  if (up.includes("FACTORING") || up.includes("CONFIRMING")) return [37, 99, 235];
  if (up.includes("REMUNERACION")) return [16, 185, 129];
  if (up.includes("PASIVO")) return [124, 58, 237];
  if (up.includes("CAJA CHICA")) return [245, 158, 11];
  return [148, 163, 184];
}

// ============================================================================
// GENERADOR PRINCIPAL DEL INFORME EJECUTIVO CONSOLIDADO
// ============================================================================

export function exportInformeDirectorioConsolidadoToPdf(
  datos: DatosInformeDirectorio
) {
  const ahora = new Date();
  const hoyISO = getSantiagoDateISO(ahora);
  const { fecha: fechaCorte, hora: horaCorte, correlativo } =
    formatFechaHoraSantiago(ahora);

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const headerReserveTop = 24;
  const footerReserveBottom = 14;

  // Mapa de capítulo activo por número de página (para encabezado uniforme)
  const chapterByPage = new Map<number, string>();
  const addChapterPage = (chapterName: string) => {
    doc.addPage();
    chapterByPage.set(doc.getNumberOfPages(), chapterName);
  };
  const markCurrentPageChapter = (chapterName: string) => {
    chapterByPage.set(doc.getNumberOfPages(), chapterName);
  };

  // =========================================================================
  // CÁLCULO DE MÉTRICAS CONSOLIDADAS DE LOS 6 MÓDULOS
  // =========================================================================

  // 1. Ventas
  let ventasEmitido = 0;
  let ventasRecaudado = 0;
  let ventasDeudaTotal = 0;
  let ventasNotasCredito = 0;
  const ventasMensualMap = new Map<
    string,
    { mes: string; recaudado: number; deuda: number; emitido: number }
  >();
  const ventasAging = {
    alDia: { label: "Al día / Por vencer", docs: 0, monto: 0 },
    d1_30: { label: "Mora 1 a 30 días", docs: 0, monto: 0 },
    d31_60: { label: "Mora 31 a 60 días", docs: 0, monto: 0 },
    d60plus: { label: "Mora +60 días", docs: 0, monto: 0 },
  };

  for (const f of datos.ventas) {
    const tipo = Number(f.tipo_doc);
    if (tipo === 46) continue;
    const montoTotal = Number(f.monto_total || 0);
    if (tipo === 61) {
      ventasNotasCredito += montoTotal;
      continue;
    }
    const deuda = resolveDeudaVenta(f);
    const pagosReales = (f.pagos_facturas || []).reduce(
      (acc, p) => acc + Number(p.monto_pago || 0),
      0
    );
    ventasEmitido += montoTotal;
    ventasRecaudado += pagosReales;
    ventasDeudaTotal += deuda;

    const mesKey = (f.fecha_docto || "").slice(0, 7);
    if (mesKey && mesKey.length === 7) {
      const curr = ventasMensualMap.get(mesKey) || {
        mes: mesKey,
        recaudado: 0,
        deuda: 0,
        emitido: 0,
      };
      curr.emitido += montoTotal;
      curr.recaudado += pagosReales;
      curr.deuda += deuda;
      ventasMensualMap.set(mesKey, curr);
    }

    if (deuda > 0) {
      const refVenc = f.fecha_vencimiento || f.fecha_docto || hoyISO;
      const dias = diffDiasCalendario(refVenc, hoyISO);
      if (dias >= 0) {
        ventasAging.alDia.docs += 1;
        ventasAging.alDia.monto += deuda;
      } else if (dias >= -30) {
        ventasAging.d1_30.docs += 1;
        ventasAging.d1_30.monto += deuda;
      } else if (dias >= -60) {
        ventasAging.d31_60.docs += 1;
        ventasAging.d31_60.monto += deuda;
      } else {
        ventasAging.d60plus.docs += 1;
        ventasAging.d60plus.monto += deuda;
      }
    }
  }
  const pctRecaudacion =
    ventasEmitido > 0
      ? ((ventasRecaudado / ventasEmitido) * 100).toFixed(1).replace(".", ",")
      : "0,0";
  const ventasUltimos6Meses = Array.from(ventasMensualMap.values())
    .sort((a, b) => a.mes.localeCompare(b.mes))
    .slice(-6);

  // 2. Deuda Clientes Factorizada
  const factoringPendientes = datos.factoringClientes.filter(
    (f) => resolveDeudaVenta(f) > 0
  );
  const totalFactoringClientes = factoringPendientes.reduce(
    (acc, f) => acc + resolveDeudaVenta(f),
    0
  );
  const rankingFactoringMap = new Map<
    string,
    { entidad: string; docs: number; monto: number }
  >();
  for (const f of factoringPendientes) {
    const entidad =
      f.empresa_factoring_cliente?.razon_social ||
      f.entidad_factoring ||
      "Factoring Sin Asignar";
    const curr = rankingFactoringMap.get(entidad) || {
      entidad,
      docs: 0,
      monto: 0,
    };
    curr.docs += 1;
    curr.monto += resolveDeudaVenta(f);
    rankingFactoringMap.set(entidad, curr);
  }
  const rankingFactoring = Array.from(rankingFactoringMap.values()).sort(
    (a, b) => b.monto - a.monto
  );
  const entidadLiderFactoring = rankingFactoring[0]?.entidad || "Sin cartera";

  // 3. Deuda Proveedores
  const dpKpis = datos.deudaProveedores.kpis;
  const dpMeses = datos.deudaProveedores.datosMensuales || [];
  const dpEstrat = datos.deudaProveedores.estratificacion || [];

  // 4. Tesorería Pagos (Últimas 4 Semanas Viernes a Jueves)
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const toISO = (d: Date) =>
    `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const toDDMM = (d: Date) =>
    `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
  const [hy, hm, hd] = hoyISO.split("-").map(Number);
  const hoyUtc = new Date(Date.UTC(hy, hm - 1, hd));
  const diasDesdeVie = (hoyUtc.getUTCDay() + 2) % 7;
  const semanas4: Array<{
    id: string;
    label: string;
    inicioStr: string;
    finStr: string;
  }> = [];
  for (let offset = 3; offset >= 0; offset--) {
    const ini = new Date(Date.UTC(hy, hm - 1, hd - diasDesdeVie - offset * 7));
    const fin = new Date(
      Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), ini.getUTCDate() + 6)
    );
    const inicioStr = toISO(ini);
    const finStr = toISO(fin);
    semanas4.push({
      id: inicioStr,
      label: `${toDDMM(ini)} al ${toDDMM(fin)}`,
      inicioStr,
      finStr,
    });
  }
  const tiposMap = new Map(
    (datos.tesoreria.tiposPago || []).map((t) => [t.id, t])
  );
  const tesCatMap = new Map<
    string,
    { semanas: Record<string, number>; total: number }
  >();
  const tesTotSem: Record<string, number> = {};
  semanas4.forEach((s) => (tesTotSem[s.id] = 0));
  let tesTotalMovs = 0;

  for (const l of datos.tesoreria.lineas || []) {
    if (!l.tipo_pago_id) continue;
    const g = Math.abs(Number(l.giro || 0));
    const a = Math.abs(Number(l.abono || 0));
    const monto = g > 0 ? g : a;
    if (monto <= 0) continue;
    const fStr = normalizarFechaISO(l.fecha);
    const sem = semanas4.find((s) => fStr >= s.inicioStr && fStr <= s.finStr);
    if (!sem) continue;
    const cat = (
      l.tipo_pago?.nombre ||
      tiposMap.get(l.tipo_pago_id)?.nombre ||
      "SIN CLASIFICAR"
    ).toUpperCase();
    let entry = tesCatMap.get(cat);
    if (!entry) {
      entry = { semanas: {}, total: 0 };
      semanas4.forEach((s) => (entry!.semanas[s.id] = 0));
      tesCatMap.set(cat, entry);
    }
    entry.semanas[sem.id] += monto;
    entry.total += monto;
    tesTotSem[sem.id] += monto;
    tesTotalMovs += 1;
  }
  const tesMatriz = Array.from(tesCatMap.entries())
    .map(([categoria, v]) => ({ categoria, ...v }))
    .sort((a, b) => b.total - a.total);
  const tesTotal4Sem = tesMatriz.reduce((acc, r) => acc + r.total, 0);
  const tesConceptoPrincipal = tesMatriz[0]?.categoria || "Sin egresos";

  // 5 & 6. Garantías (Pólizas y Boletas activas: VIGENTE o PROXIMA_A_VENCER)
  const polizasActivas = (datos.polizas.items || []).filter(
    (p) => p.estado === "VIGENTE" || p.estado === "PROXIMA_A_VENCER"
  );
  const polizasTotalUF = polizasActivas.reduce(
    (acc, p) => acc + Number(p.monto_uf ?? p.monto ?? 0),
    0
  );
  const boletasActivas = (datos.boletas.items || []).filter(
    (b) => b.estado === "VIGENTE" || b.estado === "PROXIMA_A_VENCER"
  );
  const boletasTotalUF = boletasActivas
    .filter((b) => b.moneda !== "CLP" && b.moneda !== "USD")
    .reduce((acc, b) => acc + Number(b.monto_uf ?? b.monto ?? 0), 0);
  const boletasTotalCLP = boletasActivas
    .filter((b) => b.moneda === "CLP")
    .reduce((acc, b) => acc + Number(b.monto || 0), 0);

  // =========================================================================
  // PÁGINA 1: PORTADA INSTITUCIONAL E ÍNDICE DEL INFORME
  // =========================================================================
  chapterByPage.set(1, "Portada");

  // Banda lateral izquierda institucional
  doc.setFillColor(15, 23, 42); // #0F172A
  doc.rect(0, 0, 16, pageHeight, "F");
  doc.setFillColor(224, 90, 16); // #E05A10
  doc.rect(16, 0, 2.5, pageHeight, "F");

  const coverX = 28;
  const coverW = pageWidth - coverX - margin;

  // Logo Tensacon en gran formato
  const coverLogoH = 15;
  const coverLogoW = coverLogoH * LOGO_TENSACON_RATIO;
  try {
    doc.addImage(LOGO_TENSACON_BASE64, "PNG", coverX, 18, coverLogoW, coverLogoH);
  } catch {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(224, 90, 16);
    doc.text("TENSACON S.A.", coverX, 28);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(224, 90, 16);
  doc.text(
    "DIRECCIÓN DE ADMINISTRACIÓN Y FINANZAS — TENSACON S.A.",
    coverX,
    40
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(26);
  doc.setTextColor(15, 23, 42);
  doc.text("INFORME DE FINANZAS TENSACON", coverX, 53);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(12);
  doc.setTextColor(71, 85, 105);
  doc.text(
    "Presentación Ejecutiva Consolidada para Sesión de Directorio",
    coverX,
    61
  );

  doc.setDrawColor(224, 90, 16);
  doc.setLineWidth(0.8);
  doc.line(coverX, 66, coverX + 55, 66);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const descLines = doc.splitTextToSize(
    "Documento consolidado de gestión financiera, comercial, tesorería y exposición de garantías de Sociedad de Constructores Tensacon S.A., emitido con información en tiempo real desde FINANZAS CORE.",
    coverW
  );
  doc.text(descLines, coverX, 74);

  // Recuadro de Metadatos de Emisión (Izquierda) + Índice de Secciones (Derecha)
  const metaY = 90;
  const metaW = 104;
  const metaH = 92;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.roundedRect(coverX, metaY, metaW, metaH, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text("METADATOS DE EMISIÓN", coverX + 6, metaY + 9);
  doc.setDrawColor(226, 232, 240);
  doc.line(coverX + 6, metaY + 12, coverX + metaW - 6, metaY + 12);

  const metaItems = [
    { label: "Código de Documento", value: `DIR-FIN-2026-${correlativo}` },
    {
      label: "Fecha y Hora de Corte",
      value: `${fechaCorte}, ${horaCorte} hrs · Santiago de Chile`,
    },
    {
      label: "Emitido por",
      value: `${datos.emittedBy.nombre} (${datos.emittedBy.perfil})`,
    },
    {
      label: "Clasificación",
      value: "CONFIDENCIAL — USO EXCLUSIVO DIRECTORIO",
    },
  ];

  metaItems.forEach((m, idx) => {
    const iy = metaY + 21 + idx * 17;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(m.label.toUpperCase(), coverX + 6, iy);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(idx === 3 ? 224 : 15, idx === 3 ? 90 : 23, idx === 3 ? 16 : 42);
    doc.text(truncateText(m.value, 44), coverX + 6, iy + 5.5);
  });

  // Tabla de Contenidos (Derecha)
  const idxX = coverX + metaW + 8;
  const idxW = coverW - metaW - 8;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(idxX, metaY, idxW, metaH, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text("ÍNDICE DE SECCIONES DEL INFORME DE FINANZAS", idxX + 6, metaY + 9);
  doc.setDrawColor(226, 232, 240);
  doc.line(idxX + 6, metaY + 12, idxX + idxW - 6, metaY + 12);

  const tocItems = [
    "1. Resumen Ejecutivo Global (Panorama Consolidado)",
    "2. Ventas Tensacon — Evolución de Facturación, Recaudación y Deuda",
    "3. Ventas Tensacon — Cartera de Deuda Clientes (Factoring)",
    "4. Compras Tensacon — Deuda Proveedores y Vencimientos Mensuales",
    "5. Tesorería — Matriz Analítica de Pagos (Últimas 4 Semanas y Gráficos)",
    "6. Gestión de Garantías — Consolidado de Pólizas de Seguro Activas (UF)",
    "7. Gestión de Garantías — Consolidado de Boletas de Garantía Activas (UF / CLP)",
  ];

  tocItems.forEach((item, idx) => {
    const ty = metaY + 21 + idx * 9.8;
    doc.setFillColor(255, 247, 237);
    doc.circle(idxX + 8.5, ty - 1, 2.2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(224, 90, 16);
    doc.text(String(idx + 1), idxX + 8.5, ty, { align: "center" });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    doc.setTextColor(30, 41, 59);
    doc.text(item.replace(/^\d+\.\s*/, ""), idxX + 13.5, ty);
  });

  // =========================================================================
  // PÁGINA 2: RESUMEN EJECUTIVO GLOBAL ("ONE-PAGE SNAPSHOT")
  // =========================================================================
  addChapterPage("Resumen Ejecutivo Global");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text("RESUMEN EJECUTIVO GLOBAL — PANORAMA CONSOLIDADO", margin, 31);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    "Síntesis de los 6 pilares financieros de Tensacon S.A. con datos en tiempo real.",
    margin,
    36
  );

  const snapCards = [
    {
      title: "1. FACTURACIÓN & RECAUDACIÓN VENTAS",
      main: formatCLP(ventasEmitido),
      sub1: `Recaudado: ${formatCLP(ventasRecaudado)} (${pctRecaudacion}%)`,
      sub2: `Deuda Total Clientes: ${formatCLP(ventasDeudaTotal)}`,
      bg: [255, 255, 255] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      accent: [15, 23, 42] as [number, number, number],
    },
    {
      title: "2. DEUDA CLIENTES FACTORIZADA",
      main: formatCLP(totalFactoringClientes),
      sub1: `Documentos cedidos pendientes: ${factoringPendientes.length} docs`,
      sub2: `Entidad Líder: ${truncateText(entidadLiderFactoring, 34)}`,
      bg: [250, 245, 255] as [number, number, number],
      border: [216, 180, 254] as [number, number, number],
      accent: [124, 58, 237] as [number, number, number],
    },
    {
      title: "3. DEUDA TOTAL PROVEEDORES",
      main: formatCLP(dpKpis.totalDeudaProveedores),
      sub1: `Vencida: ${formatCLP(dpKpis.deudaVencida)} | Por Vencer: ${formatCLP(dpKpis.deudaPorVencer)}`,
      sub2: `Mes Mayor Vencimiento: ${dpKpis.mesMayorDeuda?.mesNombre || "—"}`,
      bg: [239, 246, 255] as [number, number, number],
      border: [147, 197, 253] as [number, number, number],
      accent: [29, 78, 216] as [number, number, number],
    },
    {
      title: "4. EGRESOS TESORERÍA (ÚLT. 4 SEMANAS)",
      main: formatCLP(tesTotal4Sem),
      sub1: `Giros clasificados: ${tesTotalMovs} movimientos`,
      sub2: `Concepto Principal: ${truncateText(tesConceptoPrincipal, 32)}`,
      bg: [255, 247, 237] as [number, number, number],
      border: [253, 186, 116] as [number, number, number],
      accent: [194, 65, 12] as [number, number, number],
    },
    {
      title: "5. EXPOSICIÓN PÓLIZAS DE GARANTÍA",
      main: formatUF(polizasTotalUF),
      sub1: `Pólizas Activas: ${polizasActivas.length} documentos`,
      sub2: `Por Vencer (1-30d): ${datos.polizas.kpis.proximasVencerCount} pólizas`,
      bg: [236, 253, 245] as [number, number, number],
      border: [167, 243, 208] as [number, number, number],
      accent: [4, 120, 87] as [number, number, number],
    },
    {
      title: "6. EXPOSICIÓN BOLETAS DE GARANTÍA",
      main: `${formatUF(boletasTotalUF)} + ${formatCLP(boletasTotalCLP)}`,
      sub1: `Boletas Activas: ${boletasActivas.length} documentos`,
      sub2: `Por Vencer (1-30d): ${datos.boletas.kpis.proximasVencerCount} boletas`,
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      accent: [15, 23, 42] as [number, number, number],
    },
  ];

  const sCols = 3;
  const sGapX = 5;
  const sGapY = 5;
  const sCardW = (contentWidth - sGapX * 2) / sCols;
  const sCardH = 48;

  snapCards.forEach((c, idx) => {
    const col = idx % sCols;
    const row = Math.floor(idx / sCols);
    const x = margin + col * (sCardW + sGapX);
    const y = 42 + row * (sCardH + sGapY);

    doc.setFillColor(...c.bg);
    doc.setDrawColor(...c.border);
    doc.setLineWidth(0.4);
    doc.roundedRect(x, y, sCardW, sCardH, 2, 2, "FD");

    doc.setFillColor(...c.accent);
    doc.rect(x, y + 3, 1.8, sCardH - 6, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(c.title, x + 5.5, y + 8.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(...c.accent);
    doc.text(truncateText(c.main, 28), x + 5.5, y + 21);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(x + 5.5, y + 26.5, x + sCardW - 5, y + 26.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(c.sub1, x + 5.5, y + 34);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text(c.sub2, x + 5.5, y + 41.5);
  });

  // Firma y V°B° Oficial en Página 2
  const sig2Y = 178;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    "V°B° Oficial — Resumen consolidado emitido desde FINANZAS CORE Tensacon.",
    margin,
    sig2Y
  );
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.line(pageWidth - margin - 68, sig2Y - 5, pageWidth - margin, sig2Y - 5);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text("Dirección de Administración y Finanzas", pageWidth - margin, sig2Y, {
    align: "right",
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text("TENSACON S.A.", pageWidth - margin, sig2Y + 4, { align: "right" });

  // =========================================================================
  // CAPÍTULO 1: VENTAS TENSACON — EVOLUCIÓN Y DEUDA
  // =========================================================================
  addChapterPage("Capítulo 1 · Ventas y Cobranza");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "CAPÍTULO 1 — VENTAS TENSACON: FACTURACIÓN, RECAUDACIÓN Y DEUDA",
    margin,
    30
  );

  // 4 KPIs Ventas
  drawKpiRow(doc, margin, 34, contentWidth, [
    { label: "TOTAL EMITIDO", value: formatCLP(ventasEmitido), color: [15, 23, 42] },
    {
      label: "RECAUDADO ACUMULADO",
      value: `${formatCLP(ventasRecaudado)} (${pctRecaudacion}%)`,
      color: [4, 120, 87],
    },
    { label: "DEUDA PENDIENTE CLIENTES", value: formatCLP(ventasDeudaTotal), color: [224, 90, 16] },
    { label: "NOTAS DE CRÉDITO (DTE 61)", value: formatCLP(ventasNotasCredito), color: [100, 116, 139] },
  ]);

  // Gráfico Barras Apiladas Mensuales (Recaudado vs Deuda)
  const vChartY = 53;
  const vChartH = 62;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "EVOLUCIÓN MENSUAL DE FACTURACIÓN (RECAUDADO VS. DEUDA PENDIENTE)",
    margin,
    vChartY
  );
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, vChartY + 2, contentWidth, vChartH, 1.5, 1.5, "FD");

  const vpX = margin + 16;
  const vpY = vChartY + 9;
  const vpW = contentWidth - 26;
  const vpH = 42;
  const maxVMes = Math.max(
    1,
    ...ventasUltimos6Meses.map((m) => m.recaudado + m.deuda)
  );
  doc.setDrawColor(203, 213, 225);
  doc.line(vpX, vpY + vpH, vpX + vpW, vpY + vpH);

  if (ventasUltimos6Meses.length > 0) {
    const vSlotW = vpW / ventasUltimos6Meses.length;
    const vBarW = Math.min(22, vSlotW * 0.55);
    ventasUltimos6Meses.forEach((m, idx) => {
      const cx = vpX + idx * vSlotW + vSlotW / 2;
      const bx = cx - vBarW / 2;
      const hRec = (m.recaudado / (maxVMes * 1.15)) * vpH;
      const hDeu = (m.deuda / (maxVMes * 1.15)) * vpH;

      if (hRec > 0) {
        doc.setFillColor(16, 185, 129);
        doc.rect(bx, vpY + vpH - hRec, vBarW, hRec, "F");
      }
      if (hDeu > 0) {
        doc.setFillColor(224, 90, 16);
        doc.rect(bx, vpY + vpH - hRec - hDeu, vBarW, hDeu, "F");
      }

      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        formatMillones(m.recaudado + m.deuda),
        cx,
        vpY + vpH - hRec - hDeu - 1.5,
        { align: "center" }
      );
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(71, 85, 105);
      doc.text(m.mes, cx, vpY + vpH + 4.5, { align: "center" });
    });
  }

  // Leyenda Ventas
  doc.setFillColor(16, 185, 129);
  doc.rect(margin + contentWidth - 78, vChartY + 5, 3, 3, "F");
  doc.setFontSize(6.5);
  doc.setTextColor(51, 65, 85);
  doc.text("Recaudado", margin + contentWidth - 73.5, vChartY + 7.5);
  doc.setFillColor(224, 90, 16);
  doc.rect(margin + contentWidth - 45, vChartY + 5, 3, 3, "F");
  doc.text("Deuda Pendiente", margin + contentWidth - 40.5, vChartY + 7.5);

  // Tabla Estado de Deuda Pendiente por Tramo
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text("ESTADO DE DEUDA PENDIENTE POR TRAMO DE MORA", margin, 125);

  const vAgingRows: RowInput[] = [
    ventasAging.alDia,
    ventasAging.d1_30,
    ventasAging.d31_60,
    ventasAging.d60plus,
  ].map((t) => [
    t.label,
    String(t.docs),
    formatCLP(t.monto),
    ventasDeudaTotal > 0
      ? `${((t.monto / ventasDeudaTotal) * 100).toFixed(1).replace(".", ",")}%`
      : "0,0%",
  ]);

  autoTable(doc, {
    startY: 127.5,
    margin: { left: margin, right: margin, top: headerReserveTop, bottom: footerReserveBottom },
    head: [["TRAMO DE MORA", "DOCUMENTOS", "MONTO PENDIENTE ($ CLP)", "% PARTICIPACIÓN"]],
    body: vAgingRows,
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.5 },
    styles: { fontSize: 7.5, cellPadding: 2.3 },
    columnStyles: {
      1: { halign: "center" },
      2: { halign: "right", fontStyle: "bold" },
      3: { halign: "center" },
    },
    didDrawPage: () => markCurrentPageChapter("Capítulo 1 · Ventas y Cobranza"),
  });

  // =========================================================================
  // CAPÍTULO 2: DEUDA CLIENTES FACTORING
  // =========================================================================
  addChapterPage("Capítulo 2 · Deuda Clientes Factoring");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "CAPÍTULO 2 — VENTAS TENSACON: CARTERA DE DEUDA CLIENTES (FACTORING)",
    margin,
    30
  );

  drawKpiRow(doc, margin, 34, contentWidth, [
    { label: "TOTAL CARTERA FACTORIZADA", value: formatCLP(totalFactoringClientes), color: [124, 58, 237] },
    { label: "DOCUMENTOS CEDIDOS PENDIENTES", value: `${factoringPendientes.length} documentos`, color: [15, 23, 42] },
    { label: "ENTIDADES FACTORING ACTIVAS", value: `${rankingFactoring.length} entidades`, color: [15, 23, 42] },
    { label: "ENTIDAD LÍDER", value: truncateText(entidadLiderFactoring, 24), color: [224, 90, 16] },
  ]);

  // Gráfico Horizontal en Millones (Izquierda 46%) + Tabla Ranking (Derecha 52%) en 1 sola página
  const fSectionY = 53;
  const fLeftW = contentWidth * 0.46;
  const fGapW = contentWidth * 0.02;
  const fRightX = margin + fLeftW + fGapW;
  const fRightW = contentWidth * 0.52;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "DISTRIBUCIÓN DE DEUDA POR ENTIDAD FACTORING (MILLONES $)",
    margin,
    fSectionY
  );
  doc.text(
    "RANKING CONSOLIDADO POR EMPRESA DE FACTORING",
    fRightX,
    fSectionY
  );

  const topFactoring = rankingFactoring.slice(0, 10);
  const barStepY = 10.5;
  const fBoxH = Math.max(40, topFactoring.length * barStepY + 10);
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, fSectionY + 2.5, fLeftW, fBoxH, 1.5, 1.5, "FD");

  const maxFactMonto = Math.max(1, ...topFactoring.map((r) => r.monto));
  const labelColW = 42;
  const barMaxW = fLeftW - labelColW - 22;

  topFactoring.forEach((r, idx) => {
    const ry = fSectionY + 9 + idx * barStepY;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(30, 41, 59);
    doc.text(truncateText(r.entidad, 24), margin + 3.5, ry + 3);

    const bw = Math.max(2, (r.monto / maxFactMonto) * barMaxW);
    doc.setFillColor(124, 58, 237);
    doc.roundedRect(margin + labelColW, ry - 0.5, bw, 4.5, 0.8, 0.8, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(formatMillones(r.monto), margin + labelColW + bw + 2, ry + 3);
  });

  const factRows: RowInput[] =
    rankingFactoring.length === 0
      ? [
          [
            {
              content: "No hay documentos en factoring pendientes.",
              colSpan: 4,
              styles: { halign: "center" as const },
            },
          ],
        ]
      : [
          ...rankingFactoring.map((r, i) => [
            `${i + 1}. ${r.entidad}`,
            String(r.docs),
            formatCLP(r.monto),
            totalFactoringClientes > 0
              ? `${((r.monto / totalFactoringClientes) * 100)
                  .toFixed(1)
                  .replace(".", ",")}%`
              : "0,0%",
          ]),
          [
            "TOTAL GENERAL",
            `${factoringPendientes.length} docs`,
            formatCLP(totalFactoringClientes),
            "100,0%",
          ],
        ];

  autoTable(doc, {
    startY: fSectionY + 2.5,
    margin: {
      left: fRightX,
      right: margin,
      top: headerReserveTop,
      bottom: footerReserveBottom,
    },
    tableWidth: fRightW,
    head: [["EMPRESA FACTORING", "DOCS", "MONTO ($ CLP)", "%"]],
    body: factRows,
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7 },
    styles: { fontSize: 6.9, cellPadding: 1.6 },
    columnStyles: {
      0: { cellWidth: fRightW - 56 },
      1: { halign: "center", cellWidth: 16 },
      2: { halign: "right", fontStyle: "bold", cellWidth: 26 },
      3: { halign: "center", cellWidth: 14 },
    },
    didParseCell: (hookData) => {
      if (
        rankingFactoring.length > 0 &&
        hookData.section === "body" &&
        hookData.row.index === factRows.length - 1
      ) {
        hookData.cell.styles.fillColor = [15, 23, 42];
        hookData.cell.styles.textColor = [255, 255, 255];
        hookData.cell.styles.fontStyle = "bold";
      }
    },
    didDrawPage: () =>
      markCurrentPageChapter("Capítulo 2 · Deuda Clientes Factoring"),
  });

  // =========================================================================
  // CAPÍTULO 3: COMPRAS — DEUDA PROVEEDORES
  // =========================================================================
  addChapterPage("Capítulo 3 · Deuda Proveedores");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "CAPÍTULO 3 — COMPRAS TENSACON: DEUDA PROVEEDORES Y VENCIMIENTOS MENSUALES",
    margin,
    30
  );

  drawKpiRow(doc, margin, 34, contentWidth, [
    { label: "DEUDA TOTAL PROVEEDORES", value: formatCLP(dpKpis.totalDeudaProveedores), color: [29, 78, 216] },
    { label: "DEUDA VENCIDA", value: formatCLP(dpKpis.deudaVencida), color: [220, 38, 38] },
    { label: "DEUDA POR VENCER", value: formatCLP(dpKpis.deudaPorVencer), color: [4, 120, 87] },
    {
      label: "MES MAYOR VENCIMIENTO",
      value: dpKpis.mesMayorDeuda
        ? `${dpKpis.mesMayorDeuda.mesNombre} (${formatMillones(dpKpis.mesMayorDeuda.monto)})`
        : "—",
      color: [224, 90, 16],
    },
  ]);

  // Gráfico Curva/Barras Mensual de Vencimientos
  const dpChartY = 53;
  const dpChartH = 56;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text("CURVA MENSUAL DE VENCIMIENTOS PROVEEDORES ($ CLP)", margin, dpChartY);
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, dpChartY + 2, contentWidth, dpChartH, 1.5, 1.5, "FD");

  const dpSlice = dpMeses.slice(-10);
  const dppX = margin + 16;
  const dppY = dpChartY + 9;
  const dppW = contentWidth - 24;
  const dppH = 37;
  const maxDpMes = Math.max(1, ...dpSlice.map((m) => m.totalDeuda));
  doc.setDrawColor(203, 213, 225);
  doc.line(dppX, dppY + dppH, dppX + dppW, dppY + dppH);

  if (dpSlice.length > 0) {
    const slotDp = dppW / dpSlice.length;
    const barDpW = Math.min(16, slotDp * 0.55);
    const ptsDp: Array<{ x: number; y: number }> = [];

    dpSlice.forEach((m, i) => {
      const cx = dppX + i * slotDp + slotDp / 2;
      const bh = (m.totalDeuda / (maxDpMes * 1.15)) * dppH;
      const by = dppY + dppH - bh;
      doc.setFillColor(m.esVencido ? 220 : 37, m.esVencido ? 38 : 99, m.esVencido ? 38 : 235);
      doc.rect(cx - barDpW / 2, by, barDpW, bh, "F");
      ptsDp.push({ x: cx, y: by });

      doc.setFont("helvetica", "bold");
      doc.setFontSize(6);
      doc.setTextColor(15, 23, 42);
      doc.text(formatMillones(m.totalDeuda, false), cx, by - 2, { align: "center" });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(6);
      doc.setTextColor(71, 85, 105);
      doc.text(m.mesCorto, cx, dppY + dppH + 4, { align: "center" });
    });

    doc.setDrawColor(224, 90, 16);
    doc.setLineWidth(0.5);
    for (let i = 0; i < ptsDp.length - 1; i++) {
      doc.line(ptsDp[i].x, ptsDp[i].y, ptsDp[i + 1].x, ptsDp[i + 1].y);
    }
  }

  // Estratificación 5 Tramos
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text("ESTRATIFICACIÓN DE DEUDA POR TRAMOS DE MORA (5 TRAMOS)", margin, 118);

  const estratRows: RowInput[] = dpEstrat.map((e) => [
    e.tramo,
    e.rangoMora,
    String(e.docs),
    String(e.proveedoresCount),
    formatCLP(e.total),
    `${e.porcentaje.toFixed(1).replace(".", ",")}%`,
  ]);

  autoTable(doc, {
    startY: 120.5,
    margin: { left: margin, right: margin, top: headerReserveTop, bottom: footerReserveBottom },
    head: [["TRAMO", "RANGO DE MORA", "FACTURAS", "PROVEEDORES", "MONTO ($ CLP)", "% TOTAL"]],
    body: estratRows,
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.5 },
    styles: { fontSize: 7.5, cellPadding: 2.2 },
    columnStyles: {
      2: { halign: "center" },
      3: { halign: "center" },
      4: { halign: "right", fontStyle: "bold" },
      5: { halign: "center" },
    },
    didDrawPage: () => markCurrentPageChapter("Capítulo 3 · Deuda Proveedores"),
  });

  // =========================================================================
  // CAPÍTULO 4: TESORERÍA — MATRIZ PAGOS ÚLTIMAS 4 SEMANAS + GRÁFICOS
  // =========================================================================
  addChapterPage("Capítulo 4 · Tesorería Pagos (4 Semanas)");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "CAPÍTULO 4 — TESORERÍA: MATRIZ ANALÍTICA DE PAGOS (ÚLTIMAS 4 SEMANAS)",
    margin,
    30
  );

  drawKpiRow(doc, margin, 34, contentWidth, [
    { label: "TOTAL EGRESOS (4 SEMANAS)", value: formatCLP(tesTotal4Sem), color: [224, 90, 16] },
    { label: "CONCEPTO PRINCIPAL", value: truncateText(tesConceptoPrincipal, 26), color: [15, 23, 42] },
    { label: "GIROS CLASIFICADOS", value: `${tesTotalMovs} movimientos`, color: [15, 23, 42] },
    {
      label: "CICLO SEMANAL",
      value: `${formatDateCL(semanas4[0].inicioStr)} al ${formatDateCL(semanas4[3].finStr)}`,
      color: [71, 85, 105],
    },
  ]);

  const tesBody: RowInput[] =
    tesMatriz.length === 0
      ? [[{ content: "Sin egresos clasificados en las últimas 4 semanas.", colSpan: 6, styles: { halign: "center" as const } }]]
      : tesMatriz.map((r) => [
          r.categoria,
          ...semanas4.map((s) => formatCLP(r.semanas[s.id] || 0)),
          formatCLP(r.total),
        ]);

  if (tesMatriz.length > 0) {
    tesBody.push([
      "TOTAL EGRESOS SEMANALES",
      ...semanas4.map((s) => formatCLP(tesTotSem[s.id] || 0)),
      formatCLP(tesTotal4Sem),
    ]);
  }

  autoTable(doc, {
    startY: 53,
    margin: { left: margin, right: margin, top: headerReserveTop, bottom: footerReserveBottom },
    head: [["CONCEPTO / TIPO DE PAGO", ...semanas4.map((s) => s.label), "TOTAL 4 SEMANAS"]],
    body: tesBody,
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.5, halign: "center" },
    styles: { fontSize: 7.3, cellPadding: 2 },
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
        tesMatriz.length > 0 &&
        hookData.section === "body" &&
        hookData.row.index === tesBody.length - 1
      ) {
        hookData.cell.styles.fillColor = [241, 245, 249];
        hookData.cell.styles.fontStyle = "bold";
      }
    },
    didDrawPage: () => markCurrentPageChapter("Capítulo 4 · Tesorería Pagos (4 Semanas)"),
  });

  // Hoja Gráfica de Pagos (Capítulo 4 - Parte Gráfica)
  addChapterPage("Capítulo 4 · Tesorería Pagos (Gráficos)");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "EVOLUCIÓN Y COMPORTAMIENTO DE EGRESOS SEMANA A SEMANA POR ÍTEM",
    margin,
    29
  );

  // Barras apiladas superiores
  const tBoxY = 33;
  const tBoxH = 54;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, tBoxY, contentWidth, tBoxH, 1.5, 1.5, "FD");

  const top6Tes = tesMatriz.slice(0, 6);
  const otherTes = tesMatriz.slice(6);
  const tesSeries = top6Tes.map((c) => ({
    label: c.categoria,
    color: getConceptoColor(c.categoria),
    semanas: c.semanas,
    total: c.total,
  }));
  if (otherTes.length > 0) {
    const oSem: Record<string, number> = {};
    semanas4.forEach(
      (s) =>
        (oSem[s.id] = otherTes.reduce(
          (acc, c) => acc + (c.semanas[s.id] || 0),
          0
        ))
    );
    const oTot = otherTes.reduce((acc, c) => acc + c.total, 0);
    if (oTot > 0) {
      tesSeries.push({
        label: "OTROS CONCEPTOS",
        color: [148, 163, 184],
        semanas: oSem,
        total: oTot,
      });
    }
  }

  const tpX = margin + 15;
  const tpY = tBoxY + 7;
  const tpW = 165;
  const tpH = 38;
  const maxTesSem = Math.max(1, ...semanas4.map((s) => tesTotSem[s.id] || 0));
  const yTesMax = maxTesSem * 1.15;
  doc.setDrawColor(203, 213, 225);
  doc.line(tpX, tpY + tpH, tpX + tpW, tpY + tpH);

  const slotTes = tpW / 4;
  const barTesW = 22;
  const tesPts: Array<{ x: number; y: number }> = [];

  semanas4.forEach((sem, sIdx) => {
    const cx = tpX + sIdx * slotTes + slotTes / 2;
    let curBot = tpY + tpH;
    tesSeries.forEach((ser) => {
      const val = ser.semanas[sem.id] || 0;
      if (val <= 0) return;
      const sh = (val / yTesMax) * tpH;
      const sy = curBot - sh;
      doc.setFillColor(...ser.color);
      doc.rect(cx - barTesW / 2, sy, barTesW, sh, "F");
      curBot = sy;
    });
    tesPts.push({ x: cx, y: curBot });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(formatMillones(tesTotSem[sem.id] || 0), cx, curBot - 2, {
      align: "center",
    });
    doc.setFontSize(6.3);
    doc.setTextColor(71, 85, 105);
    doc.text(sem.label, cx, tpY + tpH + 4.5, { align: "center" });
  });

  if (tesPts.length > 1) {
    doc.setDrawColor(224, 90, 16);
    doc.setLineWidth(0.5);
    for (let i = 0; i < tesPts.length - 1; i++) {
      doc.line(tesPts[i].x, tesPts[i].y, tesPts[i + 1].x, tesPts[i + 1].y);
    }
  }

  // Leyenda derecha
  const tlX = tpX + tpW + 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text("COMPOSICIÓN (4 SEM.)", tlX, tBoxY + 7);
  tesSeries.forEach((s, idx) => {
    const ry = tBoxY + 12.5 + idx * 5.6;
    doc.setFillColor(...s.color);
    doc.roundedRect(tlX, ry - 2.3, 3, 3, 0.4, 0.4, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6);
    doc.setTextColor(30, 41, 59);
    doc.text(truncateText(s.label, 24), tlX + 4.5, ry);
    doc.setTextColor(100, 116, 139);
    doc.text(formatMillones(s.total), margin + contentWidth - 4, ry, {
      align: "right",
    });
  });

  // Grid Small Multiples 3x4
  const smStartY = tBoxY + tBoxH + 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "COMPORTAMIENTO INDIVIDUAL POR CONCEPTO (ESCALA PROPIA POR ÍTEM)",
    margin,
    smStartY - 2
  );

  const smCols = 3;
  const smGapX = 3.5;
  const smGapY = 2.6;
  const smCardW = (contentWidth - smGapX * 2) / smCols;
  const smCardH = 21;
  const smDates = semanas4.map((s) => s.label.slice(0, 5));

  tesMatriz.slice(0, 12).forEach((item, idx) => {
    const col = idx % smCols;
    const row = Math.floor(idx / smCols);
    const cx = margin + col * (smCardW + smGapX);
    const cy = smStartY + row * (smCardH + smGapY);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(cx, cy, smCardW, smCardH, 1.2, 1.2, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(truncateText(item.categoria, 27), cx + 2.8, cy + 3.8);
    doc.setTextColor(224, 90, 16);
    doc.text(formatMillones(item.total), cx + smCardW - 2.8, cy + 3.8, {
      align: "right",
    });

    const mx = cx + 7;
    const my = cy + 7.2;
    const mw = smCardW - 14;
    const mh = 8.5;
    const vals = semanas4.map((s) => item.semanas[s.id] || 0);
    const maxV = Math.max(1, ...vals);
    const ic = getConceptoColor(item.categoria);
    doc.setDrawColor(226, 232, 240);
    doc.line(mx, my + mh, mx + mw, my + mh);

    const pts: Array<{ x: number; y: number; v: number }> = [];
    vals.forEach((v, i) => {
      const px = mx + (i * mw) / 3;
      const bh = v > 0 ? Math.max(0.8, (v / maxV) * mh) : 0;
      const py = my + mh - bh;
      if (bh > 0) {
        doc.setFillColor(241, 245, 249);
        doc.rect(px - 3, py, 6, bh, "F");
      }
      pts.push({ x: px, y: py, v });
    });

    doc.setDrawColor(...ic);
    doc.setLineWidth(0.45);
    for (let i = 0; i < pts.length - 1; i++) {
      doc.line(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
    }
    pts.forEach((pt, i) => {
      doc.setFillColor(255, 255, 255);
      doc.circle(pt.x, pt.y, 0.8, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(5.2);
      doc.setTextColor(51, 65, 85);
      doc.text(formatMillones(pt.v, false), pt.x, pt.y - 1.3, { align: "center" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(5.2);
      doc.setTextColor(100, 116, 139);
      doc.text(smDates[i], pt.x, cy + smCardH - 1.4, { align: "center" });
    });
  });

  // =========================================================================
  // CAPÍTULO 5: GARANTÍAS — PÓLIZAS DE SEGURO ACTIVAS (UF)
  // =========================================================================
  renderGarantiasChapter(doc, {
    chapterTitle: "Capítulo 5 · Pólizas de Garantía",
    heading:
      "CAPÍTULO 5 — GESTIÓN DE GARANTÍAS: PÓLIZAS DE SEGURO ACTIVAS (UF)",
    emisorLabel: "COMPAÑÍA ASEGURADORA",
    items: polizasActivas,
    isBoleta: false,
    margin,
    contentWidth,
    headerReserveTop,
    footerReserveBottom,
    addChapterPage,
    markCurrentPageChapter,
  });

  // =========================================================================
  // CAPÍTULO 6: GARANTÍAS — BOLETAS DE GARANTÍA ACTIVAS (UF / CLP)
  // =========================================================================
  renderGarantiasChapter(doc, {
    chapterTitle: "Capítulo 6 · Boletas de Garantía",
    heading:
      "CAPÍTULO 6 — GESTIÓN DE GARANTÍAS: BOLETAS DE GARANTÍA ACTIVAS (UF / CLP)",
    emisorLabel: "BANCO EMISOR",
    items: boletasActivas,
    isBoleta: true,
    margin,
    contentWidth,
    headerReserveTop,
    footerReserveBottom,
    addChapterPage,
    markCurrentPageChapter,
  });

  // =========================================================================
  // ESTAMPADO DE ENCABEZADO Y PIE DE PÁGINA UNIFORME EN TODAS LAS HOJAS
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  const logoH = 7.5;
  const logoW = logoH * LOGO_TENSACON_RATIO;

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);

    // Encabezado uniforme desde Página 2 en adelante
    if (i >= 2) {
      try {
        doc.addImage(LOGO_TENSACON_BASE64, "PNG", margin, 7, logoW, logoH);
      } catch {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(224, 90, 16);
        doc.text("TENSACON", margin, 12);
      }

      const sepX = margin + logoW + 3;
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.35);
      doc.line(sepX, 7.5, sepX, 14);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(30, 41, 59);
      doc.text(
        "Dirección de Administración y Finanzas · Informe de Finanzas Tensacon",
        sepX + 3,
        11.5
      );

      const capName = chapterByPage.get(i) || "Informe Consolidado";
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Corte: ${fechaCorte} · ${capName}`,
        pageWidth - margin,
        11.5,
        { align: "right" }
      );

      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.line(margin, 17, pageWidth - margin, 17);
    }

    // Pie de página uniforme en TODAS las páginas (incluida Portada)
    const footStartX = i === 1 ? 28 : margin;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(footStartX, pageHeight - 10.5, pageWidth - margin, pageHeight - 10.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      "Dirección de Administración y Finanzas — TENSACON S.A. · Documento Confidencial de Directorio",
      footStartX,
      pageHeight - 6
    );

    doc.setFont("helvetica", "bold");
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Página ${i} de ${totalPages}`,
      pageWidth - margin,
      pageHeight - 6,
      { align: "right" }
    );
  }

  doc.save(`Informe_Finanzas_Tensacon_${hoyISO}.pdf`);
}

// ============================================================================
// HELPERS INTERNOS DE RENDERIZADO
// ============================================================================

function drawKpiRow(
  doc: jsPDF,
  margin: number,
  y: number,
  contentWidth: number,
  items: Array<{
    label: string;
    value: string;
    color: [number, number, number];
  }>
) {
  const gap = 4;
  const w = (contentWidth - gap * (items.length - 1)) / items.length;
  const h = 13.5;

  items.forEach((item, idx) => {
    const x = margin + idx * (w + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, w, h, 1.5, 1.5, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.2);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label, x + 3, y + 4.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...item.color);
    doc.text(truncateText(item.value, 28), x + 3, y + 10.5);
  });
}

function renderGarantiasChapter(
  doc: jsPDF,
  params: {
    chapterTitle: string;
    heading: string;
    emisorLabel: string;
    items: GarantiaItemWithRelations[];
    isBoleta: boolean;
    margin: number;
    contentWidth: number;
    headerReserveTop: number;
    footerReserveBottom: number;
    addChapterPage: (name: string) => void;
    markCurrentPageChapter: (name: string) => void;
  }
) {
  const {
    chapterTitle,
    heading,
    emisorLabel,
    items,
    isBoleta,
    margin,
    contentWidth,
    headerReserveTop,
    footerReserveBottom,
    addChapterPage,
    markCurrentPageChapter,
  } = params;

  addChapterPage(chapterTitle);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(heading, margin, 30);

  const vigentes = items.filter((i) => i.estado === "VIGENTE").length;
  const porVencer = items.filter((i) => i.estado === "PROXIMA_A_VENCER").length;
  const totalUF = items
    .filter((i) => i.moneda !== "CLP" && i.moneda !== "USD")
    .reduce((acc, i) => acc + Number(i.monto_uf ?? i.monto ?? 0), 0);
  const totalCLP = items
    .filter((i) => i.moneda === "CLP")
    .reduce((acc, i) => acc + Number(i.monto || 0), 0);

  drawKpiRow(doc, margin, 34, contentWidth, [
    {
      label: isBoleta ? "BOLETAS ACTIVAS" : "PÓLIZAS ACTIVAS",
      value: `${items.length} documentos`,
      color: [15, 23, 42],
    },
    {
      label: isBoleta ? "EXPOSICIÓN EN UF" : "MONTO TOTAL COMPROMETIDO (UF)",
      value: formatUF(totalUF),
      color: [224, 90, 16],
    },
    isBoleta
      ? {
          label: "EXPOSICIÓN EN $ CLP",
          value: formatCLP(totalCLP),
          color: [29, 78, 216],
        }
      : {
          label: "VIGENTES (> 30 DÍAS)",
          value: `${vigentes} pólizas`,
          color: [4, 120, 87],
        },
    {
      label: "POR VENCER (1 - 30 DÍAS)",
      value: `${porVencer} documentos`,
      color: [180, 83, 9],
    },
  ]);

  // Tabla 1: Resumen por Emisor (Compañía o Banco)
  const emisorMap = new Map<
    string,
    { nombre: string; docs: number; uf: number; clp: number }
  >();
  for (const item of items) {
    const nombre = item.compania_razon_social || "No asignada";
    const curr = emisorMap.get(nombre) || { nombre, docs: 0, uf: 0, clp: 0 };
    curr.docs += 1;
    if (item.moneda === "CLP") {
      curr.clp += Number(item.monto || 0);
    } else if (item.moneda !== "USD") {
      curr.uf += Number(item.monto_uf ?? item.monto ?? 0);
    }
    emisorMap.set(nombre, curr);
  }
  const emisoresSorted = Array.from(emisorMap.values()).sort(
    (a, b) => b.uf - a.uf || b.clp - a.clp
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`RESUMEN POR ${emisorLabel}`, margin, 53);

  const emisorRows: RowInput[] =
    emisoresSorted.length === 0
      ? [
          [
            {
              content: "No existen documentos activos registrados.",
              colSpan: isBoleta ? 4 : 3,
              styles: { halign: "center" as const },
            },
          ],
        ]
      : emisoresSorted.map((e) =>
          isBoleta
            ? [e.nombre, String(e.docs), formatUF(e.uf), formatCLP(e.clp)]
            : [e.nombre, String(e.docs), formatUF(e.uf)]
        );

  autoTable(doc, {
    startY: 55.5,
    margin: {
      left: margin,
      right: margin,
      top: headerReserveTop,
      bottom: footerReserveBottom,
    },
    head: [
      isBoleta
        ? [emisorLabel, "CANTIDAD", "MONTO UF", "MONTO $ CLP"]
        : [emisorLabel, "CANTIDAD", "MONTO UF"],
    ],
    body: emisorRows,
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.5 },
    styles: { fontSize: 7.3, cellPadding: 2 },
    columnStyles: isBoleta
      ? {
          1: { halign: "center" },
          2: { halign: "right", fontStyle: "bold" },
          3: { halign: "right", fontStyle: "bold" },
        }
      : {
          1: { halign: "center" },
          2: { halign: "right", fontStyle: "bold" },
        },
    didDrawPage: () => markCurrentPageChapter(chapterTitle),
  });

  // Tabla 2: Desglose por Motivo / Documento Activo
  const yAfterEmisor =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || 100;
  let nextY = yAfterEmisor + 7;
  if (nextY > doc.internal.pageSize.getHeight() - 35) {
    addChapterPage(chapterTitle);
    nextY = 28;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`DESGLOSE DE DOCUMENTOS ACTIVOS POR MOTIVO Y ${emisorLabel}`, margin, nextY);

  const detailRows: RowInput[] =
    items.length === 0
      ? [
          [
            {
              content: "No existen documentos activos.",
              colSpan: 7,
              styles: { halign: "center" as const },
            },
          ],
        ]
      : items.map((item) => [
          item.nro_folio || "—",
          item.on_proyecto || "—",
          truncateText(item.mandante_razon_social || "No asignado", 28),
          truncateText(item.motivo || "—", 32),
          truncateText(item.compania_razon_social || "No asignada", 26),
          item.moneda === "CLP"
            ? formatCLP(item.monto)
            : formatUF(Number(item.monto_uf ?? item.monto ?? 0)),
          `${formatDateCL(item.fecha_vencimiento)} (${item.dias_restantes ?? 0}d)`,
        ]);

  autoTable(doc, {
    startY: nextY + 2.5,
    margin: {
      left: margin,
      right: margin,
      top: headerReserveTop,
      bottom: footerReserveBottom,
    },
    head: [
      [
        "N° FOLIO",
        "ON",
        "MANDANTE",
        "MOTIVO",
        emisorLabel,
        "MONTO",
        "VENCIMIENTO / DÍAS",
      ],
    ],
    body: detailRows,
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.2 },
    styles: { fontSize: 6.9, cellPadding: 1.8 },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 24 },
      1: { cellWidth: 18 },
      5: { halign: "right", fontStyle: "bold", cellWidth: 28 },
      6: { halign: "center", cellWidth: 32 },
    },
    didDrawPage: () => markCurrentPageChapter(chapterTitle),
  });
}
