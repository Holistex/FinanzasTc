"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  Search,
  Landmark,
  Clock,
  FileDown,
  FileText,
  TrendingDown,
  X,
  Layers,
  ChevronDown,
  CreditCard,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { LOGO_TENSACON_BASE64 } from "@/lib/pdf/logo-tensacon";
import {
  clasificarEstratosDeudaSync,
  type AgingColor,
} from "@/lib/data/deuda-proveedores.shared";
import { FacturaCompra } from "@/types/database.types";
import { formatCLP, formatDateCL, formatRutDisplay } from "@/lib/utils";

interface FactoringConfirmingTabProps {
  todosLosDocumentos: FacturaCompra[];
}

interface DocFinanciero {
  fc: FacturaCompra;
  modalidad: "FACTORING" | "CONFIRMING";
  entidadKey: string;
  entidadNombre: string;
  fechaVencimientoEfectiva: string;
  diasMora: number;
  esVencida: boolean;
  saldoPendiente: number;
}

interface EntidadOption {
  key: string;
  nombre: string;
  tieneFactoring: boolean;
  tieneConfirming: boolean;
  totalDeuda: number;
  docsCount: number;
}

function getAgingBadgeStyle(color: AgingColor): string {
  switch (color) {
    case "emerald":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "amber":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "orange":
      return "bg-orange-50 text-orange-700 border-orange-200";
    case "rose":
      return "bg-rose-50 text-rose-700 border-rose-200";
    case "purple":
      return "bg-purple-50 text-purple-700 border-purple-200";
  }
}

function getAgingProgressColor(color: AgingColor): string {
  switch (color) {
    case "emerald":
      return "bg-emerald-500";
    case "amber":
      return "bg-amber-500";
    case "orange":
      return "bg-orange-500";
    case "rose":
      return "bg-rose-500";
    case "purple":
      return "bg-purple-600";
  }
}

function getTipoDocBadge(tipoDoc: number): { label: string; style: string } {
  switch (Number(tipoDoc)) {
    case 33:
      return { label: "FAC 33", style: "bg-slate-100 text-slate-800 border-slate-300" };
    case 34:
      return { label: "FAC 34", style: "bg-slate-100 text-slate-700 border-slate-300" };
    case 56:
      return { label: "ND 56", style: "bg-amber-100 text-amber-800 border-amber-300" };
    default:
      return {
        label: `DTE ${tipoDoc}`,
        style: "bg-slate-100 text-slate-700 border-slate-300",
      };
  }
}

function normalizeEntityKey(name: string): string {
  return name.trim().toUpperCase().replace(/\s+/g, " ");
}

function calcDiasMora(fechaVencStr: string, timeHoy: number): number {
  if (!fechaVencStr) return 0;
  const parts = fechaVencStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return 0;
  const timeVenc = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
  return Math.floor((timeHoy - timeVenc) / (1000 * 3600 * 24));
}

export function FactoringConfirmingTab({
  todosLosDocumentos,
}: FactoringConfirmingTabProps) {
  const [selectedEntityKey, setSelectedEntityKey] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isDropdownOpen, setIsDropdownOpen] = useState<boolean>(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const { hoyStr, timeHoy } = useMemo(() => {
    const now = new Date();
    const hStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      "0"
    )}-${String(now.getDate()).padStart(2, "0")}`;
    const tHoy = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return { hoyStr: hStr, timeHoy: tHoy };
  }, []);

  // Regla de filtrado de cartera activa (FACTORING / CONFIRMING no pagada ni anulada)
  const todosDocsFinancieros = useMemo<DocFinanciero[]>(() => {
    const result: DocFinanciero[] = [];

    for (const fc of todosLosDocumentos) {
      if (Number(fc.tipo_doc) === 61) continue;

      const fcRec = fc as unknown as Record<string, unknown>;
      const rawEstado = String(fc.estado || "").trim().toUpperCase();
      if (rawEstado === "PAGADA" || rawEstado === "ANULADA") continue;

      const mods = [
        rawEstado,
        String(fc.modalidad || "").trim().toUpperCase(),
        String(fc.modalidad_pago || "").trim().toUpperCase(),
      ];

      let modalidad: "FACTORING" | "CONFIRMING" | null = null;
      if (mods.includes("FACTORING")) {
        modalidad = "FACTORING";
      } else if (mods.includes("CONFIRMING")) {
        modalidad = "CONFIRMING";
      }

      if (!modalidad) continue;

      const sp = Number(fcRec.saldo_pendiente ?? fc.monto_saldo ?? 0);
      const saldoPendiente = sp > 0 ? sp : Math.max(0, Number(fc.monto_total || 0));
      if (saldoPendiente <= 0) continue;

      const rawNombre =
        modalidad === "FACTORING"
          ? String(
              fc.factoring_nombre ||
                fc.empresa_factoring_proveedor?.razon_social ||
                "SIN ENTIDAD ASIGNADA"
            )
          : String(
              fcRec.confirming_nombre ||
                fc.empresa_confirming?.razon_social ||
                "SIN ENTIDAD ASIGNADA"
            );

      const entidadNombre = rawNombre.trim() || "SIN ENTIDAD ASIGNADA";
      const entidadKey = normalizeEntityKey(entidadNombre);

      const fechaVencimientoEfectiva =
        modalidad === "FACTORING"
          ? String(fc.fecha_vencimiento_factoring || fc.fecha_vencimiento || fc.fecha_docto || hoyStr)
          : String(fcRec.fecha_vencimiento_confirming || fc.fecha_vencimiento || fc.fecha_docto || hoyStr);

      const diasMora = calcDiasMora(fechaVencimientoEfectiva, timeHoy);

      result.push({
        fc,
        modalidad,
        entidadKey,
        entidadNombre,
        fechaVencimientoEfectiva,
        diasMora,
        esVencida: diasMora > 0,
        saldoPendiente,
      });
    }

    return result.sort((a, b) => {
      const cmp = a.fechaVencimientoEfectiva.localeCompare(b.fechaVencimientoEfectiva);
      if (cmp !== 0) return cmp;
      return Number(a.fc.folio || 0) - Number(b.fc.folio || 0);
    });
  }, [todosLosDocumentos, hoyStr, timeHoy]);

  // Lista única y normalizada de entidades financieras
  const entidadesCatalog = useMemo<EntidadOption[]>(() => {
    const map = new Map<string, EntidadOption>();

    for (const d of todosDocsFinancieros) {
      if (!map.has(d.entidadKey)) {
        map.set(d.entidadKey, {
          key: d.entidadKey,
          nombre: d.entidadNombre,
          tieneFactoring: false,
          tieneConfirming: false,
          totalDeuda: 0,
          docsCount: 0,
        });
      }
      const entry = map.get(d.entidadKey)!;
      if (d.modalidad === "FACTORING") entry.tieneFactoring = true;
      if (d.modalidad === "CONFIRMING") entry.tieneConfirming = true;
      entry.totalDeuda += d.saldoPendiente;
      entry.docsCount += 1;
    }

    return Array.from(map.values()).sort((a, b) => b.totalDeuda - a.totalDeuda);
  }, [todosDocsFinancieros]);

  const opcionesFiltradas = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    if (!q) return entidadesCatalog;
    return entidadesCatalog.filter((e) => e.key.includes(q));
  }, [entidadesCatalog, searchQuery]);

  const entidadSeleccionada = useMemo(() => {
    if (!selectedEntityKey) return null;
    return entidadesCatalog.find((e) => e.key === selectedEntityKey) || null;
  }, [entidadesCatalog, selectedEntityKey]);

  const docsActivos = useMemo(() => {
    if (!selectedEntityKey) return todosDocsFinancieros;
    return todosDocsFinancieros.filter((d) => d.entidadKey === selectedEntityKey);
  }, [todosDocsFinancieros, selectedEntityKey]);

  // Cálculos consolidados para KPIs y resumen por modalidad
  const consolidado = useMemo(() => {
    let totalDeuda = 0;
    let totalVencido = 0;
    let docsVencidos = 0;
    let totalPorVencer = 0;
    let docsPorVencer = 0;

    let facDocs = 0;
    let facVencido = 0;
    let facPorVencer = 0;
    let facTotal = 0;

    let confDocs = 0;
    let confVencido = 0;
    let confPorVencer = 0;
    let confTotal = 0;

    for (const d of docsActivos) {
      totalDeuda += d.saldoPendiente;
      if (d.esVencida) {
        totalVencido += d.saldoPendiente;
        docsVencidos += 1;
      } else {
        totalPorVencer += d.saldoPendiente;
        docsPorVencer += 1;
      }

      if (d.modalidad === "FACTORING") {
        facDocs += 1;
        facTotal += d.saldoPendiente;
        if (d.esVencida) facVencido += d.saldoPendiente;
        else facPorVencer += d.saldoPendiente;
      } else {
        confDocs += 1;
        confTotal += d.saldoPendiente;
        if (d.esVencida) confVencido += d.saldoPendiente;
        else confPorVencer += d.saldoPendiente;
      }
    }

    const pctVencido = totalDeuda > 0 ? (totalVencido / totalDeuda) * 100 : 0;
    const pctPorVencer = totalDeuda > 0 ? (totalPorVencer / totalDeuda) * 100 : 0;
    const pctFactoring = totalDeuda > 0 ? (facTotal / totalDeuda) * 100 : 0;
    const pctConfirming = totalDeuda > 0 ? (confTotal / totalDeuda) * 100 : 0;

    const facturasParaAging: FacturaCompra[] = docsActivos.map((d) => ({
      ...d.fc,
      fecha_vencimiento: d.fechaVencimientoEfectiva,
      monto_saldo: d.saldoPendiente,
    }));

    const estratificacion = clasificarEstratosDeudaSync(facturasParaAging);

    return {
      totalDeuda,
      totalVencido,
      docsVencidos,
      pctVencido,
      totalPorVencer,
      docsPorVencer,
      pctPorVencer,
      facDocs,
      facVencido,
      facPorVencer,
      facTotal,
      pctFactoring,
      confDocs,
      confVencido,
      confPorVencer,
      confTotal,
      pctConfirming,
      estratificacion,
      tieneFactoring: facDocs > 0,
      tieneConfirming: confDocs > 0,
    };
  }, [docsActivos]);

  const handleSelectEntity = (key: string, label: string) => {
    setSelectedEntityKey(key);
    setSearchQuery(key ? label : "");
    setIsDropdownOpen(false);
  };

  const handleClearEntity = () => {
    setSelectedEntityKey("");
    setSearchQuery("");
    setIsDropdownOpen(false);
  };

  const handleExportarConsolidadoPDF = () => {
    const doc = new jsPDF({
      orientation: "landscape",
      unit: "mm",
      format: "a4",
    });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const marginX = 12;
    const contentW = pageW - marginX * 2;
    const now = new Date();
    const fechaEmision = now.toLocaleDateString("es-CL");
    const correlativo = `${String(now.getMonth() + 1).padStart(2, "0")}${String(
      now.getDate()
    ).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(
      now.getMinutes()
    ).padStart(2, "0")}`;
    const controlCode = `REP-FC-${correlativo}`;
    const tituloEntidad = entidadSeleccionada
      ? entidadSeleccionada.nombre.toUpperCase()
      : "TODAS LAS ENTIDADES (FACTORING / CONFIRMING)";

    // Membrete blanco ejecutivo Tensacon
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageW, 25, "F");
    try {
      doc.addImage(LOGO_TENSACON_BASE64, "PNG", marginX, 6, 38, 9.5);
    } catch {
      // Fallback sin logo
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(
      "TENSACON S.A. — Consolidado Deuda Factoring / Confirming",
      marginX + 42,
      10
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Entidad: ${tituloEntidad}  |  Emisión: ${fechaEmision}`,
      marginX + 42,
      16
    );

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(224, 90, 16);
    doc.text(controlCode, pageW - marginX, 10, { align: "right" });

    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, 21.5, pageW - marginX, 21.5);

    // 4 Tarjetas KPI
    const cardW = (contentW - 9) / 4;
    const kpiCards = [
      {
        title: "DEUDA TOTAL CONSOLIDADA",
        val: formatCLP(consolidado.totalDeuda),
        sub: `${docsActivos.length} documento(s) activo(s)`,
        color: [15, 23, 42] as [number, number, number],
      },
      {
        title: "TOTAL VENCIDO",
        val: formatCLP(consolidado.totalVencido),
        sub: `${consolidado.docsVencidos} doc(s) · ${consolidado.pctVencido.toFixed(1)}% del total`,
        color: [239, 68, 68] as [number, number, number],
      },
      {
        title: "TOTAL POR VENCER",
        val: formatCLP(consolidado.totalPorVencer),
        sub: `${consolidado.docsPorVencer} doc(s) · ${consolidado.pctPorVencer.toFixed(1)}% del total`,
        color: [16, 185, 129] as [number, number, number],
      },
      {
        title: "FACTORING / CONFIRMING",
        val: `F: ${formatCLP(consolidado.facTotal)}`,
        sub: `C: ${formatCLP(consolidado.confTotal)}`,
        color: [99, 102, 241] as [number, number, number],
      },
    ];

    kpiCards.forEach((c, idx) => {
      const x = marginX + idx * (cardW + 3);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, 25, cardW, 18, 2, 2, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(c.title, x + 3, 30);
      doc.setFontSize(10.5);
      doc.setTextColor(c.color[0], c.color[1], c.color[2]);
      doc.text(c.val, x + 3, 36.5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(c.sub, x + 3, 41);
    });

    // Resumen por Modalidad
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text("RESUMEN POR MODALIDAD", marginX, 49);

    autoTable(doc, {
      startY: 51,
      head: [["Modalidad", "Docs", "Vencido ($)", "Por Vencer ($)", "Total ($ CLP)"]],
      body: [
        [
          "Factoring",
          String(consolidado.facDocs),
          formatCLP(consolidado.facVencido),
          formatCLP(consolidado.facPorVencer),
          formatCLP(consolidado.facTotal),
        ],
        [
          "Confirming",
          String(consolidado.confDocs),
          formatCLP(consolidado.confVencido),
          formatCLP(consolidado.confPorVencer),
          formatCLP(consolidado.confTotal),
        ],
      ],
      foot: [
        [
          "TOTAL ENTIDAD",
          String(docsActivos.length),
          formatCLP(consolidado.totalVencido),
          formatCLP(consolidado.totalPorVencer),
          formatCLP(consolidado.totalDeuda),
        ],
      ],
      theme: "grid",
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7 },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: "bold",
      },
      columnStyles: {
        1: { halign: "center", cellWidth: 20 },
        2: { halign: "right", cellWidth: 38 },
        3: { halign: "right", cellWidth: 38 },
        4: { halign: "right", fontStyle: "bold", cellWidth: 40 },
      },
      margin: { left: marginX, right: marginX },
    });

    const afterSummaryY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY ?? 85;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      "DOCUMENTOS COMPROMETIDOS (ORDENADOS POR FECHA DE VENCIMIENTO ASC)",
      marginX,
      afterSummaryY + 7
    );

    autoTable(doc, {
      startY: afterSummaryY + 9,
      head: [
        [
          "Folio / DTE",
          "Proveedor Original",
          "Modalidad / Entidad",
          "Fecha Vencimiento",
          "Estado",
          "Saldo Pendiente ($ CLP)",
        ],
      ],
      body: docsActivos.map((d) => [
        `${getTipoDocBadge(d.fc.tipo_doc).label} #${d.fc.folio}`,
        `${d.fc.razon_social} (${formatRutDisplay(d.fc.rut_proveedor)})`,
        `${d.modalidad === "FACTORING" ? "Factoring" : "Confirming"} — ${d.entidadNombre}`,
        `${formatDateCL(d.fechaVencimientoEfectiva)} (${
          d.esVencida ? `Vencido ${d.diasMora}d` : `En plazo ${Math.abs(d.diasMora)}d`
        })`,
        d.esVencida ? "Vencida" : "Por Vencer",
        formatCLP(d.saldoPendiente),
      ]),
      foot: [
        [
          "TOTAL DEUDA FINANCIERA",
          "",
          `${docsActivos.length} documento(s)`,
          "",
          "",
          formatCLP(consolidado.totalDeuda),
        ],
      ],
      theme: "grid",
      styles: { fontSize: 7.2, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7 },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: "bold",
      },
      columnStyles: {
        0: { cellWidth: 26, fontStyle: "bold" },
        3: { cellWidth: 42 },
        4: { halign: "center", cellWidth: 22 },
        5: { halign: "right", fontStyle: "bold", cellWidth: 34 },
      },
      margin: { left: marginX, right: marginX, bottom: 16 },
    });

    const totalPagesPdf = doc.getNumberOfPages();
    for (let i = 1; i <= totalPagesPdf; i++) {
      doc.setPage(i);
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, pageH - 12, pageW - marginX, pageH - 12);
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        "Gerencia de Administración y Finanzas — TENSACON S.A.",
        marginX,
        pageH - 7
      );
      doc.setFont("helvetica", "normal");
      doc.text(
        `Página ${i} de ${totalPagesPdf} · ${controlCode}`,
        pageW - marginX,
        pageH - 7,
        { align: "right" }
      );
    }

    const safeFile = selectedEntityKey
      ? selectedEntityKey.replace(/[^A-Z0-9]+/g, "_")
      : "TODAS_ENTIDADES";
    doc.save(`Consolidado_Factoring_Confirming_${safeFile}_${now.toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-5">
      {/* A. Buscador / Selector de Entidad Financiera */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="flex-1 min-w-0" ref={dropdownRef}>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Buscar Entidad Financiera (Factoring / Confirming)
            </label>
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setIsDropdownOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setIsDropdownOpen(true);
                  if (!e.target.value.trim()) setSelectedEntityKey("");
                }}
                placeholder="Todas las Entidades (Consolidado) — o escribe para filtrar..."
                className="w-full pl-9 pr-16 py-2.5 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:bg-white transition-all"
              />
              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {(searchQuery || selectedEntityKey) && (
                  <button
                    type="button"
                    onClick={handleClearEntity}
                    className="p-1 rounded hover:bg-slate-200 text-slate-500 transition-colors"
                    title="Ver todas las entidades"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsDropdownOpen((v) => !v)}
                  className="p-1 rounded hover:bg-slate-200 text-slate-500 transition-colors"
                  title="Desplegar entidades"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
              </div>

              {isDropdownOpen && (
                <div className="absolute z-40 mt-1.5 w-full bg-white border border-slate-200 rounded-xl shadow-xl max-h-72 overflow-y-auto divide-y divide-slate-100">
                  <button
                    type="button"
                    onClick={() => handleSelectEntity("", "")}
                    className={`w-full px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 ${
                      !selectedEntityKey ? "bg-slate-100/80" : ""
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Todas las Entidades (Consolidado)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {entidadesCatalog.length} entidad(es) · {todosDocsFinancieros.length} doc(s)
                      </div>
                    </div>
                    <span className="text-xs font-black font-mono text-slate-900">
                      {formatCLP(
                        todosDocsFinancieros.reduce((s, d) => s + d.saldoPendiente, 0)
                      )}
                    </span>
                  </button>

                  {opcionesFiltradas.length === 0 ? (
                    <div className="px-4 py-5 text-center text-xs text-slate-500">
                      No se encontraron entidades que coincidan con &ldquo;{searchQuery}&rdquo;.
                    </div>
                  ) : (
                    opcionesFiltradas.map((ent) => (
                      <button
                        key={ent.key}
                        type="button"
                        onClick={() => handleSelectEntity(ent.key, ent.nombre)}
                        className={`w-full px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 ${
                          selectedEntityKey === ent.key ? "bg-slate-100/80" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {ent.nombre}
                            </span>
                            {ent.tieneFactoring && (
                              <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-purple-100 text-purple-700 uppercase">
                                Factoring
                              </span>
                            )}
                            {ent.tieneConfirming && (
                              <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-blue-100 text-blue-700 uppercase">
                                Confirming
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                            {ent.docsCount} doc(s) activo(s)
                          </div>
                        </div>
                        <span className="text-xs font-black font-mono text-red-600 shrink-0">
                          {formatCLP(ent.totalDeuda)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 shrink-0 pb-2">
            <span className="font-mono font-semibold text-slate-700">
              {entidadesCatalog.length}
            </span>{" "}
            entidades financieras activas
          </div>
        </div>
      </div>

      {/* Banner Oscuro de la Entidad Seleccionada */}
      <div className="bg-[#0F172A] text-white rounded-xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Landmark className="h-4 w-4 text-[#E05A10] shrink-0" />
            <h2 className="text-base sm:text-lg font-bold tracking-tight uppercase">
              {entidadSeleccionada
                ? entidadSeleccionada.nombre
                : "TODAS LAS ENTIDADES (FACTORING / CONFIRMING)"}
            </h2>
            {consolidado.tieneFactoring && (
              <span className="px-2 py-0.5 text-[10px] font-bold rounded uppercase tracking-wider bg-purple-500/20 text-purple-200 border border-purple-400/30">
                Factoring
              </span>
            )}
            {consolidado.tieneConfirming && (
              <span className="px-2 py-0.5 text-[10px] font-bold rounded uppercase tracking-wider bg-blue-500/20 text-blue-200 border border-blue-400/30">
                Confirming
              </span>
            )}
          </div>
          <p className="text-xs text-slate-300 mt-1">
            {entidadSeleccionada
              ? `Estado consolidado de deuda frente a ${entidadSeleccionada.nombre} · ${docsActivos.length} documento(s) activo(s)`
              : `Consolidado global ante ${entidadesCatalog.length} entidad(es) financiera(s) · ${docsActivos.length} documento(s) activo(s)`}
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportarConsolidadoPDF}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#E05A10] hover:bg-[#c84e0c] text-white font-semibold text-xs shadow-sm transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <FileDown className="w-4 h-4" />
          Exportar Consolidado PDF
        </button>
      </div>

      {/* B. Fila de 4 Tarjetas KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* KPI 1: Deuda Total Consolidada */}
        <div className="min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 border-l-slate-900">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
              Deuda Total Consolidada
            </span>
            <div className="h-7 w-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 shrink-0">
              <TrendingDown className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-1.5">
            <span className="text-xl xl:text-2xl font-black font-mono tracking-tight tabular-nums whitespace-nowrap text-slate-900">
              {formatCLP(consolidado.totalDeuda)}
            </span>
          </div>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {docsActivos.length} doc(s) activos (Factoring + Confirming)
          </p>
        </div>

        {/* KPI 2: Total Vencido */}
        <div className="min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 border-l-[#EF4444]">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
              Total Vencido
            </span>
            <div className="h-7 w-7 rounded-lg bg-rose-50 flex items-center justify-center text-[#EF4444] shrink-0">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-1.5">
            <span className="text-xl xl:text-2xl font-black font-mono tracking-tight tabular-nums whitespace-nowrap text-[#EF4444]">
              {formatCLP(consolidado.totalVencido)}
            </span>
          </div>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {consolidado.docsVencidos} doc(s) ·{" "}
            <span className="font-mono font-bold text-rose-600">
              {consolidado.pctVencido.toFixed(1)}%
            </span>{" "}
            del total
          </p>
        </div>

        {/* KPI 3: Total Por Vencer */}
        <div className="min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 border-l-[#10B981]">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
              Total Por Vencer
            </span>
            <div className="h-7 w-7 rounded-lg bg-emerald-50 flex items-center justify-center text-[#10B981] shrink-0">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-1.5">
            <span className="text-xl xl:text-2xl font-black font-mono tracking-tight tabular-nums whitespace-nowrap text-[#10B981]">
              {formatCLP(consolidado.totalPorVencer)}
            </span>
          </div>
          <p className="text-[10px] text-slate-500 mt-0.5">
            {consolidado.docsPorVencer} doc(s) ·{" "}
            <span className="font-mono font-bold text-emerald-600">
              {consolidado.pctPorVencer.toFixed(1)}%
            </span>{" "}
            del total
          </p>
        </div>

        {/* KPI 4: Desglose por Modalidad */}
        <div className="min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 border-l-indigo-500">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
              Desglose por Modalidad
            </span>
            <div className="h-7 w-7 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-600 shrink-0">
              <CreditCard className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-1.5 space-y-0.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-purple-700 font-medium">Factoring:</span>
              <span className="font-bold text-purple-800 font-mono tabular-nums whitespace-nowrap">
                {formatCLP(consolidado.facTotal)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-blue-700 font-medium">Confirming:</span>
              <span className="font-bold text-blue-800 font-mono tabular-nums whitespace-nowrap">
                {formatCLP(consolidado.confTotal)}
              </span>
            </div>
          </div>
          <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
            {consolidado.totalDeuda > 0 && (
              <>
                <div
                  className="h-full bg-purple-500"
                  style={{ width: `${consolidado.pctFactoring}%` }}
                />
                <div
                  className="h-full bg-blue-500"
                  style={{ width: `${consolidado.pctConfirming}%` }}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {/* C. Resumen por Modalidad y Antigüedad */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Columna Izquierda (6): Resumen por Modalidad */}
        <div className="lg:col-span-6 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2">
            <div className="h-6 w-6 rounded-md bg-slate-900 flex items-center justify-center text-white">
              <Clock className="h-3.5 w-3.5 text-[#E05A10]" />
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-tight">
                Resumen por Modalidad
              </h3>
              <p className="text-[10px] text-slate-500">
                Comparativa Factoring vs Confirming (Vencido y Por Vencer)
              </p>
            </div>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100/80 text-slate-600 font-semibold border-b border-slate-200 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="py-2.5 px-3.5">Modalidad</th>
                  <th className="py-2.5 px-2 text-center">Docs</th>
                  <th className="py-2.5 px-3 text-right">Vencido ($)</th>
                  <th className="py-2.5 px-3 text-right">Por Vencer ($)</th>
                  <th className="py-2.5 px-3.5 text-right">Total ($ CLP)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr className="hover:bg-slate-50/70">
                  <td className="py-3 px-3.5">
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                      Factoring
                    </span>
                  </td>
                  <td className="py-3 px-2 text-center font-mono font-bold text-slate-700">
                    {consolidado.facDocs}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-rose-600 whitespace-nowrap">
                    {formatCLP(consolidado.facVencido)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-emerald-700 whitespace-nowrap">
                    {formatCLP(consolidado.facPorVencer)}
                  </td>
                  <td className="py-3 px-3.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                    {formatCLP(consolidado.facTotal)}
                  </td>
                </tr>
                <tr className="hover:bg-slate-50/70">
                  <td className="py-3 px-3.5">
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                      Confirming
                    </span>
                  </td>
                  <td className="py-3 px-2 text-center font-mono font-bold text-slate-700">
                    {consolidado.confDocs}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-rose-600 whitespace-nowrap">
                    {formatCLP(consolidado.confVencido)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-emerald-700 whitespace-nowrap">
                    {formatCLP(consolidado.confPorVencer)}
                  </td>
                  <td className="py-3 px-3.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                    {formatCLP(consolidado.confTotal)}
                  </td>
                </tr>
              </tbody>
              <tfoot className="bg-slate-100/90 font-bold text-slate-900 border-t-2 border-slate-300">
                <tr>
                  <td className="py-2.5 px-3.5 uppercase text-[11px] font-black">
                    Total Entidad
                  </td>
                  <td className="py-2.5 px-2 text-center font-mono font-black">
                    {docsActivos.length}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-black text-rose-600 whitespace-nowrap">
                    {formatCLP(consolidado.totalVencido)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                    {formatCLP(consolidado.totalPorVencer)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono font-black text-sm text-slate-900 whitespace-nowrap">
                    {formatCLP(consolidado.totalDeuda)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Columna Derecha (6): Antigüedad de Vencimiento */}
        <div className="lg:col-span-6 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2">
            <div className="h-6 w-6 rounded-md bg-slate-900 flex items-center justify-center text-white">
              <Layers className="h-3.5 w-3.5 text-[#E05A10]" />
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-tight">
                Antigüedad de Vencimiento
              </h3>
              <p className="text-[10px] text-slate-500">
                5 tramos de vencimiento de la cartera financiera seleccionada
              </p>
            </div>
          </div>
          <div className="p-3.5 space-y-2.5 flex-1">
            {consolidado.estratificacion.map((e) => (
              <div key={e.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs select-none">{e.badgeIcon}</span>
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border ${getAgingBadgeStyle(
                        e.color
                      )}`}
                    >
                      {e.tramo}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      ({e.docs})
                    </span>
                  </div>
                  <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                    {formatCLP(e.total)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex-1 bg-slate-200/80 rounded-full h-1.5 overflow-hidden">
                    <div
                      className={`h-1.5 rounded-full ${getAgingProgressColor(e.color)}`}
                      style={{ width: `${Math.min(100, e.porcentaje)}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10px] font-semibold text-slate-600 w-9 text-right">
                    {e.porcentaje.toFixed(1)}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* D. Tabla de Documentos Comprometidos con la Financiera */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg bg-slate-900 flex items-center justify-center text-white">
              <FileText className="h-4 w-4 text-[#E05A10]" />
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-tight">
                Documentos Comprometidos con la Financiera
              </h3>
              <p className="text-[11px] text-slate-500">
                Ordenado por Fecha de Vencimiento ascendente (lo más atrasado primero)
              </p>
            </div>
          </div>
          <span className="text-[11px] font-semibold text-slate-600 font-mono">
            {docsActivos.length} documento(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[860px] w-full text-xs text-left">
            <thead className="bg-slate-100/90 text-slate-600 font-semibold border-b border-slate-200 uppercase text-[10px] tracking-wider">
              <tr>
                <th className="py-2.5 px-3.5">Folio / DTE</th>
                <th className="py-2.5 px-3">Proveedor Original</th>
                <th className="py-2.5 px-3">Modalidad</th>
                <th className="py-2.5 px-3">Fecha Vencimiento</th>
                <th className="py-2.5 px-3 text-center">Estado</th>
                <th className="py-2.5 px-3.5 text-right">Saldo Pendiente ($ CLP)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80">
              {docsActivos.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                    No hay documentos activos en Factoring o Confirming para la selección actual.
                  </td>
                </tr>
              ) : (
                docsActivos.map((d) => {
                  const tipoBadge = getTipoDocBadge(d.fc.tipo_doc);
                  return (
                    <tr
                      key={d.fc.id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      {/* 1. FOLIO / DTE */}
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border ${tipoBadge.style}`}
                          >
                            {tipoBadge.label}
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            #{d.fc.folio}
                          </span>
                        </div>
                      </td>

                      {/* 2. PROVEEDOR ORIGINAL */}
                      <td className="py-2.5 px-3 max-w-[260px]">
                        <div className="font-semibold text-slate-800 truncate">
                          {d.fc.razon_social}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {formatRutDisplay(d.fc.rut_proveedor)}
                        </div>
                      </td>

                      {/* 3. MODALIDAD */}
                      <td className="py-2.5 px-3">
                        <div className="flex flex-col items-start gap-0.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border ${
                              d.modalidad === "FACTORING"
                                ? "bg-purple-50 text-purple-700 border-purple-200"
                                : "bg-blue-50 text-blue-700 border-blue-200"
                            }`}
                          >
                            {d.modalidad === "FACTORING" ? "Factoring" : "Confirming"}
                          </span>
                          {!selectedEntityKey && (
                            <span className="text-[10px] text-slate-500 truncate max-w-[180px]">
                              {d.entidadNombre}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 4. FECHA VENCIMIENTO */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-slate-800">
                            {formatDateCL(d.fechaVencimientoEfectiva)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              d.esVencida
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : "bg-emerald-50 text-emerald-700 border-emerald-200"
                            }`}
                          >
                            {d.esVencida
                              ? `Vencido ${d.diasMora}d`
                              : `En plazo ${Math.abs(d.diasMora)}d`}
                          </span>
                        </div>
                      </td>

                      {/* 5. ESTADO */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            d.esVencida
                              ? "bg-rose-100 text-rose-700"
                              : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {d.esVencida ? "Vencida" : "Por Vencer"}
                        </span>
                      </td>

                      {/* 6. SALDO PENDIENTE */}
                      <td className="py-2.5 px-3.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatCLP(d.saldoPendiente)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {docsActivos.length > 0 && (
              <tfoot className="bg-slate-100/90 font-bold text-slate-900 border-t-2 border-slate-300">
                <tr>
                  <td
                    colSpan={5}
                    className="py-2.5 px-3.5 uppercase text-[11px] font-black"
                  >
                    Total Deuda Financiera ({docsActivos.length} documento(s))
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono font-black text-sm text-red-600 whitespace-nowrap">
                    {formatCLP(consolidado.totalDeuda)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
