"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  Search,
  Building2,
  Clock,
  FileDown,
  FileText,
  TrendingDown,
  X,
  UserSearch,
  Layers,
  ChevronDown,
  ArrowRight,
  CreditCard,
  Receipt,
  AlertTriangle,
  CheckCircle2,
  Banknote,
  Landmark,
} from "lucide-react";
import { LOGO_TENSACON_BASE64 } from "@/lib/pdf/logo-tensacon";
import {
  clasificarEstratosDeudaSync,
  type AgingColor,
} from "@/lib/data/deuda-proveedores.shared";
import { FacturaCompra } from "@/types/database.types";
import {
  esEmpresaRelacionada,
  formatCLP,
  formatDateCL,
  formatRutDisplay,
  normalizeRut,
} from "@/lib/utils";

interface AnalisisProveedorTabProps {
  todosLosDocumentos: FacturaCompra[];
}

interface ProveedorResumen {
  rutKey: string;
  rutDisplay: string;
  rutRaw: string;
  razonSocial: string;
  esRelacionada: boolean;
  deudaTotal: number;
  saldoNcDisponible: number;
  cantidadFacturas: number;
  cantidadNcs: number;
  docs: FacturaCompra[];
}

interface ModalidadRow {
  id: string;
  label: string;
  sublabel?: string;
  colorClass: string;
  barClass: string;
  badgeClass: string;
  docs: number;
  monto: number;
  porcentaje: number;
  esFavor?: boolean;
}

function getDocSaldo(fc: FacturaCompra): number {
  if (Number(fc.tipo_doc) === 61) {
    if (fc.saldo_restante_nc !== undefined && fc.saldo_restante_nc !== null) {
      return Math.max(0, Number(fc.saldo_restante_nc));
    }
    const est = String(fc.estado || "").toUpperCase();
    if (["APLICADA", "NETEO_NC", "ANULADA"].includes(est)) return 0;
    const fcRec = fc as unknown as Record<string, unknown>;
    if (est === "PARCIAL") {
      return Math.max(0, Number(fcRec.saldo_pendiente ?? fc.monto_saldo ?? 0));
    }
    return Math.max(
      0,
      Math.abs(
        Number(
          fcRec.saldo_pendiente ||
            fc.monto_saldo ||
            Math.abs(Number(fc.monto_total || 0))
        )
      )
    );
  }

  const est = String(fc.estado || "").toUpperCase();
  if (est === "PAGADA" || est === "COMPRA_TC" || est === "NETEO_NC") return 0;

  if (
    fc.condicion_pago === "CONTADO" &&
    fc.deuda_proveedor === 0 &&
    (!fc.monto_saldo || fc.monto_saldo <= 0)
  ) {
    return 0;
  }

  const saldo =
    fc.monto_saldo !== undefined && fc.monto_saldo !== null
      ? Number(fc.monto_saldo)
      : fc.deuda_proveedor !== undefined && fc.deuda_proveedor !== null
      ? Number(fc.deuda_proveedor)
      : Number(fc.monto_total || 0);

  return Math.max(0, saldo);
}

function getDocModalidad(fc: FacturaCompra): {
  tipo: "CARTERA" | "CHEQUE" | "FACTORING" | "CONFIRMING" | "NC";
  badgeLabel: string;
  referencia: string;
  badgeStyle: string;
  entidad?: string;
} {
  if (Number(fc.tipo_doc) === 61) {
    return {
      tipo: "NC",
      badgeLabel: "NC Disponible",
      referencia: "Saldo a favor",
      badgeStyle: "bg-rose-50 text-rose-700 border-rose-200",
    };
  }

  const est = String(fc.estado || "").toUpperCase();
  const modPago = String(fc.modalidad_pago || "").toUpperCase();
  const mod = String(fc.modalidad || "").toUpperCase();
  const activeCheques = (fc.cheques || []).filter((c) => {
    const ce = String(c.estado || "EMITIDO").toUpperCase();
    return ce === "EMITIDO" || ce === "PENDIENTE";
  });

  if (
    est === "CHEQUE" ||
    modPago === "CHEQUE" ||
    mod === "CHEQUE" ||
    activeCheques.length > 0
  ) {
    const ch = activeCheques[0];
    const nro = ch?.numero_cheque || fc.numero_cheque || "";
    const banco = ch?.banco_emisor || fc.banco_emisor || "";
    const ref = [nro ? `Cheque #${nro}` : "Cheque", banco].filter(Boolean).join(" — ");
    return {
      tipo: "CHEQUE",
      badgeLabel: nro ? `Cheque #${nro}` : "Con Cheque",
      referencia: banco || ref,
      badgeStyle: "bg-sky-50 text-sky-700 border-sky-200",
      entidad: banco || undefined,
    };
  }

  if (est === "FACTORING" || modPago === "FACTORING" || mod === "FACTORING") {
    const nombre =
      fc.factoring_nombre ||
      fc.empresa_factoring_proveedor?.razon_social ||
      "Sin entidad";
    return {
      tipo: "FACTORING",
      badgeLabel: `Factoring`,
      referencia: nombre,
      badgeStyle: "bg-purple-50 text-purple-700 border-purple-200",
      entidad: nombre !== "Sin entidad" ? nombre : undefined,
    };
  }

  if (est === "CONFIRMING" || modPago === "CONFIRMING" || mod === "CONFIRMING") {
    const nombre = fc.empresa_confirming?.razon_social || "Sin entidad";
    return {
      tipo: "CONFIRMING",
      badgeLabel: "Confirming",
      referencia: nombre,
      badgeStyle: "bg-indigo-50 text-indigo-700 border-indigo-200",
      entidad: nombre !== "Sin entidad" ? nombre : undefined,
    };
  }

  return {
    tipo: "CARTERA",
    badgeLabel: "Cartera",
    referencia: "Deuda Directa",
    badgeStyle: "bg-amber-50 text-amber-800 border-amber-200",
  };
}

function calcDiasMora(fechaVencStr: string | null | undefined, timeHoy: number): number {
  if (!fechaVencStr) return 0;
  const parts = fechaVencStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return 0;
  const timeVenc = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
  return Math.floor((timeHoy - timeVenc) / (1000 * 3600 * 24));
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
    case 61:
      return { label: "NC 61", style: "bg-rose-100 text-rose-700 border-rose-300" };
    default:
      return {
        label: `DTE ${tipoDoc}`,
        style: "bg-slate-100 text-slate-700 border-slate-300",
      };
  }
}

export function AnalisisProveedorTab({ todosLosDocumentos }: AnalisisProveedorTabProps) {
  const [selectedRutKey, setSelectedRutKey] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [incluirSinDeuda, setIncluirSinDeuda] = useState<boolean>(false);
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

  // Agrupar todos los documentos por proveedor (RUT normalizado)
  const proveedoresCatalog = useMemo<ProveedorResumen[]>(() => {
    const map = new Map<string, ProveedorResumen>();

    for (const fc of todosLosDocumentos) {
      const rutKey = normalizeRut(fc.rut_proveedor);
      if (!rutKey) continue;

      if (!map.has(rutKey)) {
        map.set(rutKey, {
          rutKey,
          rutRaw: fc.rut_proveedor,
          rutDisplay: formatRutDisplay(fc.rut_proveedor),
          razonSocial: fc.razon_social || "Sin Razón Social",
          esRelacionada: esEmpresaRelacionada(fc.rut_proveedor),
          deudaTotal: 0,
          saldoNcDisponible: 0,
          cantidadFacturas: 0,
          cantidadNcs: 0,
          docs: [],
        });
      }

      const entry = map.get(rutKey)!;
      if (
        (!entry.razonSocial || entry.razonSocial === "Sin Razón Social") &&
        fc.razon_social
      ) {
        entry.razonSocial = fc.razon_social;
      }

      const saldo = getDocSaldo(fc);
      entry.docs.push(fc);

      if (Number(fc.tipo_doc) === 61) {
        if (saldo > 0) {
          entry.saldoNcDisponible += saldo;
          entry.cantidadNcs += 1;
        }
      } else {
        if (saldo > 0) {
          entry.deudaTotal += saldo;
          entry.cantidadFacturas += 1;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.deudaTotal !== a.deudaTotal) return b.deudaTotal - a.deudaTotal;
      return a.razonSocial.localeCompare(b.razonSocial, "es");
    });
  }, [todosLosDocumentos]);

  // Top 5 proveedores con mayor deuda (para estado vacío)
  const top5Proveedores = useMemo(() => {
    return proveedoresCatalog.filter((p) => p.deudaTotal > 0).slice(0, 5);
  }, [proveedoresCatalog]);

  // Opciones del combobox según búsqueda y toggle "Incluir sin deuda"
  const opcionesFiltradas = useMemo(() => {
    const base = incluirSinDeuda
      ? proveedoresCatalog
      : proveedoresCatalog.filter((p) => p.deudaTotal > 0 || p.saldoNcDisponible > 0);

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;

    const qRut = normalizeRut(q);
    return base.filter((p) => {
      const matchNombre = p.razonSocial.toLowerCase().includes(q);
      const matchRutDisplay = p.rutDisplay.toLowerCase().includes(q);
      const matchRutClean = qRut.length > 0 && p.rutKey.includes(qRut);
      return matchNombre || matchRutDisplay || matchRutClean;
    });
  }, [proveedoresCatalog, incluirSinDeuda, searchQuery]);

  const proveedorActivo = useMemo(() => {
    if (!selectedRutKey) return null;
    return proveedoresCatalog.find((p) => p.rutKey === selectedRutKey) || null;
  }, [proveedoresCatalog, selectedRutKey]);

  // Analítico contable del proveedor seleccionado
  const analitico = useMemo(() => {
    if (!proveedorActivo) return null;

    const facturasActivas: FacturaCompra[] = [];
    const ncsDisponibles: FacturaCompra[] = [];

    let deudaTotal = 0;
    let deudaVencida = 0;
    let deudaPorVencer = 0;
    let moraMaxima = 0;

    // Buckets por modalidad
    let carteraDocs = 0;
    let carteraMonto = 0;
    let chequeDocs = 0;
    let chequeMonto = 0;
    let factoringDocs = 0;
    let factoringMonto = 0;
    const factoringEntidades = new Set<string>();
    let confirmingDocs = 0;
    let confirmingMonto = 0;
    const confirmingEntidades = new Set<string>();
    let ncMontoDisponible = 0;

    for (const fc of proveedorActivo.docs) {
      const saldo = getDocSaldo(fc);
      if (saldo <= 0) continue;

      if (Number(fc.tipo_doc) === 61) {
        ncsDisponibles.push({ ...fc, saldo_restante_nc: saldo });
        ncMontoDisponible += saldo;
        continue;
      }

      facturasActivas.push({ ...fc, monto_saldo: saldo });
      deudaTotal += saldo;

      const fVenc = fc.fecha_vencimiento || fc.fecha_docto || hoyStr;
      const diasMora = calcDiasMora(fVenc, timeHoy);
      if (diasMora > 0) {
        deudaVencida += saldo;
        if (diasMora > moraMaxima) moraMaxima = diasMora;
      } else {
        deudaPorVencer += saldo;
      }

      const mod = getDocModalidad(fc);
      if (mod.tipo === "CHEQUE") {
        chequeDocs += 1;
        chequeMonto += saldo;
      } else if (mod.tipo === "FACTORING") {
        factoringDocs += 1;
        factoringMonto += saldo;
        if (mod.entidad) factoringEntidades.add(mod.entidad);
      } else if (mod.tipo === "CONFIRMING") {
        confirmingDocs += 1;
        confirmingMonto += saldo;
        if (mod.entidad) confirmingEntidades.add(mod.entidad);
      } else {
        carteraDocs += 1;
        carteraMonto += saldo;
      }
    }

    const calcPct = (m: number) =>
      deudaTotal > 0 ? Math.round((m / deudaTotal) * 1000) / 10 : 0;

    const modalidades: ModalidadRow[] = [
      {
        id: "cartera",
        label: "Deuda Directa (Cartera)",
        sublabel: "Facturas pendientes pago directo",
        colorClass: "text-amber-700",
        barClass: "bg-amber-500",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
        docs: carteraDocs,
        monto: carteraMonto,
        porcentaje: calcPct(carteraMonto),
      },
      {
        id: "cheque",
        label: "Con Cheque",
        sublabel: "Cheques emitidos / pendientes de cobro",
        colorClass: "text-sky-700",
        barClass: "bg-sky-500",
        badgeClass: "bg-sky-50 text-sky-700 border-sky-200",
        docs: chequeDocs,
        monto: chequeMonto,
        porcentaje: calcPct(chequeMonto),
      },
      {
        id: "factoring",
        label: "En Factoring",
        sublabel:
          factoringEntidades.size > 0
            ? Array.from(factoringEntidades).join(", ")
            : "Cesiones a terceros",
        colorClass: "text-purple-700",
        barClass: "bg-purple-500",
        badgeClass: "bg-purple-50 text-purple-700 border-purple-200",
        docs: factoringDocs,
        monto: factoringMonto,
        porcentaje: calcPct(factoringMonto),
      },
      {
        id: "confirming",
        label: "En Confirming",
        sublabel:
          confirmingEntidades.size > 0
            ? Array.from(confirmingEntidades).join(", ")
            : "Operaciones confirming",
        colorClass: "text-indigo-700",
        barClass: "bg-indigo-500",
        badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
        docs: confirmingDocs,
        monto: confirmingMonto,
        porcentaje: calcPct(confirmingMonto),
      },
    ];

    if (ncMontoDisponible > 0 || ncsDisponibles.length > 0) {
      modalidades.push({
        id: "nc",
        label: "Saldo Notas de Crédito (DTE 61)",
        sublabel: "Saldo a favor disponible para netear",
        colorClass: "text-rose-700",
        barClass: "bg-rose-500",
        badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
        docs: ncsDisponibles.length,
        monto: ncMontoDisponible,
        porcentaje: 0,
        esFavor: true,
      });
    }

    // Aging de las facturas activas del proveedor (5 tramos)
    const estratificacionProveedor = clasificarEstratosDeudaSync(facturasActivas);

    // Documentos ordenados por Fecha de Vencimiento ASC (más atrasado primero)
    const documentosOrdenados = [...facturasActivas, ...ncsDisponibles].sort((a, b) => {
      const fA = a.fecha_vencimiento || a.fecha_docto || "9999-12-31";
      const fB = b.fecha_vencimiento || b.fecha_docto || "9999-12-31";
      const cmp = fA.localeCompare(fB);
      if (cmp !== 0) return cmp;
      return Number(a.folio || 0) - Number(b.folio || 0);
    });

    // Totales del pie de tabla
    let totalMontoOriginal = 0;
    let totalAbonosNeteos = 0;
    let totalSaldoPendiente = 0;

    for (const d of documentosOrdenados) {
      const isNC = Number(d.tipo_doc) === 61;
      const orig = Math.abs(Number(d.monto_total || 0));
      const saldo = getDocSaldo(d);
      const abono = Math.max(0, orig - saldo);

      if (isNC) {
        totalMontoOriginal -= orig;
        totalAbonosNeteos += abono;
        totalSaldoPendiente -= saldo;
      } else {
        totalMontoOriginal += orig;
        totalAbonosNeteos += abono;
        totalSaldoPendiente += saldo;
      }
    }

    return {
      facturasActivas,
      ncsDisponibles,
      documentosOrdenados,
      deudaTotal,
      deudaVencida,
      deudaPorVencer,
      moraMaxima,
      ncMontoDisponible,
      modalidades,
      estratificacionProveedor,
      totalMontoOriginal,
      totalAbonosNeteos,
      totalSaldoPendiente,
    };
  }, [proveedorActivo, hoyStr, timeHoy]);

  const handleSelectProveedor = (prov: ProveedorResumen) => {
    setSelectedRutKey(prov.rutKey);
    setSearchQuery(`${prov.razonSocial} (${prov.rutDisplay})`);
    setIsDropdownOpen(false);
  };

  const handleClearSelection = () => {
    setSelectedRutKey("");
    setSearchQuery("");
    setIsDropdownOpen(false);
  };

  const handleExportarAnaliticoPDF = () => {
    if (!proveedorActivo || !analitico) return;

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
    const controlCode = `ANL-PRV-${correlativo}`;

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
      "TENSACON S.A. — Analítico Contable de Proveedor (Estado de Cuenta)",
      marginX + 42,
      10
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `${proveedorActivo.razonSocial}  |  RUT: ${proveedorActivo.rutDisplay}  |  ${
        proveedorActivo.esRelacionada ? "Empresa Relacionada" : "Proveedor Externo"
      }  |  Emisión: ${fechaEmision}`,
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
        val: formatCLP(analitico.deudaTotal),
        sub: "Exigible todas las modalidades",
        color: [220, 38, 38] as [number, number, number],
      },
      {
        title: "VENCIDA / POR VENCER",
        val: formatCLP(analitico.deudaVencida),
        sub: `Por vencer: ${formatCLP(analitico.deudaPorVencer)}`,
        color: [239, 68, 68] as [number, number, number],
      },
      {
        title: "DOCUMENTOS ACTIVOS",
        val: `${analitico.facturasActivas.length} FAC`,
        sub:
          analitico.ncsDisponibles.length > 0
            ? `+ ${analitico.ncsDisponibles.length} NC (${formatCLP(analitico.ncMontoDisponible)})`
            : "Sin NC disponibles",
        color: [15, 23, 42] as [number, number, number],
      },
      {
        title: "MORA MÁXIMA / ANTIGÜEDAD",
        val: analitico.moraMaxima > 0 ? `${analitico.moraMaxima} días mora` : "Sin mora",
        sub: analitico.moraMaxima > 0 ? "Documento más atrasado" : "Cartera al día",
        color:
          analitico.moraMaxima > 0
            ? ([220, 38, 38] as [number, number, number])
            : ([16, 185, 129] as [number, number, number]),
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
      doc.setFontSize(11);
      doc.setTextColor(c.color[0], c.color[1], c.color[2]);
      doc.text(c.val, x + 3, 36.5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(c.sub, x + 3, 41);
    });

    // Tabla compacta: Desglose por Modalidad
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text("DESGLOSE POR MODALIDAD DE DEUDA", marginX, 49);

    autoTable(doc, {
      startY: 51,
      head: [["Modalidad", "Referencia", "Docs", "Monto ($ CLP)", "% Part."]],
      body: analitico.modalidades.map((m) => [
        m.label,
        m.sublabel || "-",
        String(m.docs),
        m.esFavor ? `-${formatCLP(m.monto)}` : formatCLP(m.monto),
        m.esFavor ? "A favor" : `${m.porcentaje.toFixed(1)}%`,
      ]),
      theme: "grid",
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7 },
      columnStyles: {
        2: { halign: "center", cellWidth: 16 },
        3: { halign: "right", fontStyle: "bold", cellWidth: 34 },
        4: { halign: "right", cellWidth: 20 },
      },
      margin: { left: marginX, right: marginX },
    });

    const afterModalidadY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY ?? 85;

    // Tabla Principal: Analítico Contable de Documentos Pendientes
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      "ANALÍTICO CONTABLE DE DOCUMENTOS PENDIENTES (ORDENADO POR VENCIMIENTO)",
      marginX,
      afterModalidadY + 7
    );

    autoTable(doc, {
      startY: afterModalidadY + 9,
      head: [
        [
          "Folio / DTE",
          "Emisión",
          "Vencimiento / Estado",
          "Modalidad / Referencia",
          "Monto Original",
          "Abonos / Neteos",
          "Saldo Pendiente",
        ],
      ],
      body: analitico.documentosOrdenados.map((d) => {
        const isNC = Number(d.tipo_doc) === 61;
        const tipoBadge = getTipoDocBadge(d.tipo_doc).label;
        const fVenc = d.fecha_vencimiento || d.fecha_docto || "";
        const dias = calcDiasMora(fVenc, timeHoy);
        const mod = getDocModalidad(d);
        const orig = Math.abs(Number(d.monto_total || 0));
        const saldo = getDocSaldo(d);
        const abono = Math.max(0, orig - saldo);

        return [
          `${tipoBadge} #${d.folio}`,
          formatDateCL(d.fecha_docto),
          `${formatDateCL(fVenc)} (${
            isNC
              ? "A favor"
              : dias > 0
              ? `Vencido ${dias}d`
              : `En plazo ${Math.abs(dias)}d`
          })`,
          `${mod.badgeLabel}${mod.referencia ? ` — ${mod.referencia}` : ""}`,
          isNC ? `-${formatCLP(orig)}` : formatCLP(orig),
          formatCLP(abono),
          isNC ? `-${formatCLP(saldo)}` : formatCLP(saldo),
        ];
      }),
      foot: [
        [
          "TOTAL GENERAL ANALÍTICO",
          "",
          `${analitico.documentosOrdenados.length} documento(s)`,
          "",
          formatCLP(analitico.totalMontoOriginal),
          formatCLP(analitico.totalAbonosNeteos),
          formatCLP(analitico.totalSaldoPendiente),
        ],
      ],
      theme: "grid",
      styles: { fontSize: 7.2, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7 },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: "bold",
        fontSize: 7.5,
      },
      columnStyles: {
        0: { cellWidth: 28, fontStyle: "bold" },
        1: { cellWidth: 22, halign: "center" },
        2: { cellWidth: 42 },
        4: { halign: "right", cellWidth: 30 },
        5: { halign: "right", cellWidth: 28 },
        6: { halign: "right", fontStyle: "bold", cellWidth: 32 },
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

    const safeName = proveedorActivo.rutKey.replace(/[^0-9kK]/g, "");
    doc.save(`Analitico_Proveedor_${safeName}_${now.toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-5">
      {/* A. Buscador / Selector Predictivo de Proveedor */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="flex-1 min-w-0" ref={dropdownRef}>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Buscar Proveedor por RUT o Razón Social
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
                  if (!e.target.value.trim()) setSelectedRutKey("");
                }}
                placeholder="Ej: 76.123.456-7, 761234567 o Razón Social..."
                className="w-full pl-9 pr-16 py-2.5 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:bg-white transition-all"
              />
              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {(searchQuery || selectedRutKey) && (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="p-1 rounded hover:bg-slate-200 text-slate-500 transition-colors"
                    title="Limpiar selección"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsDropdownOpen((v) => !v)}
                  className="p-1 rounded hover:bg-slate-200 text-slate-500 transition-colors"
                  title="Desplegar proveedores"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
              </div>

              {isDropdownOpen && (
                <div className="absolute z-40 mt-1.5 w-full bg-white border border-slate-200 rounded-xl shadow-xl max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {opcionesFiltradas.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-500">
                      No se encontraron proveedores que coincidan con &ldquo;{searchQuery}&rdquo;.
                    </div>
                  ) : (
                    opcionesFiltradas.slice(0, 60).map((p) => (
                      <button
                        key={p.rutKey}
                        type="button"
                        onClick={() => handleSelectProveedor(p)}
                        className={`w-full px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 ${
                          selectedRutKey === p.rutKey ? "bg-slate-100/80" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {p.razonSocial}
                            </span>
                            {p.esRelacionada && (
                              <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-blue-100 text-blue-700 uppercase shrink-0">
                                Relacionada
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {p.rutDisplay} · {p.cantidadFacturas} doc(s)
                            {p.cantidadNcs > 0 ? ` · ${p.cantidadNcs} NC` : ""}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`text-xs font-black font-mono ${
                              p.deudaTotal > 0 ? "text-red-600" : "text-slate-400"
                            }`}
                          >
                            {formatCLP(p.deudaTotal)}
                          </div>
                          {p.saldoNcDisponible > 0 && (
                            <div className="text-[10px] font-mono font-semibold text-rose-600">
                              NC -{formatCLP(p.saldoNcDisponible)}
                            </div>
                          )}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          <label className="inline-flex items-center gap-2 px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer select-none hover:bg-slate-100 transition-colors shrink-0">
            <input
              type="checkbox"
              checked={incluirSinDeuda}
              onChange={(e) => setIncluirSinDeuda(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <span className="text-xs font-medium text-slate-700">
              Incluir sin deuda
            </span>
          </label>
        </div>
      </div>

      {/* Estado Vacío: Invitación + Top 5 proveedores */}
      {!proveedorActivo || !analitico ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 sm:p-8">
          <div className="max-w-xl mx-auto text-center">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-slate-900 flex items-center justify-center text-white shadow-sm mb-3">
              <UserSearch className="h-6 w-6 text-[#E05A10]" />
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Analítico Contable por Proveedor
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Selecciona un proveedor en el buscador superior para visualizar su deuda consolidada por modalidad, antigüedad de vencimiento y el detalle cronológico de documentos pendientes.
            </p>
          </div>

          {top5Proveedores.length > 0 && (
            <div className="mt-6 max-w-3xl mx-auto">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2.5 flex items-center gap-1.5">
                <TrendingDown className="h-3.5 w-3.5 text-red-500" />
                Top 5 Proveedores con Mayor Deuda Activa
              </div>
              <div className="grid grid-cols-1 gap-2">
                {top5Proveedores.map((p, idx) => (
                  <button
                    key={p.rutKey}
                    type="button"
                    onClick={() => handleSelectProveedor(p)}
                    className="w-full text-left px-3.5 py-2.5 rounded-lg border border-slate-200 hover:border-slate-900/40 hover:bg-slate-50 transition-all flex items-center justify-between gap-3 group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="h-6 w-6 rounded-md bg-slate-100 text-slate-700 font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {p.razonSocial}
                          </span>
                          {p.esRelacionada && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-blue-100 text-blue-700 uppercase shrink-0">
                              Empresa Relacionada
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {p.rutDisplay} · {p.cantidadFacturas} doc(s) pendiente(s)
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-xs sm:text-sm font-black font-mono text-red-600">
                        {formatCLP(p.deudaTotal)}
                      </span>
                      <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Ficha Resumen del Proveedor Seleccionado */}
          <div className="bg-slate-900 text-white rounded-xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Building2 className="h-4 w-4 text-[#E05A10] shrink-0" />
                <h2 className="text-base sm:text-lg font-bold tracking-tight">
                  {proveedorActivo.razonSocial}
                </h2>
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold rounded uppercase tracking-wider border ${
                    proveedorActivo.esRelacionada
                      ? "bg-blue-500/20 text-blue-200 border-blue-400/30"
                      : "bg-slate-700 text-slate-200 border-slate-600"
                  }`}
                >
                  {proveedorActivo.esRelacionada
                    ? "Empresa Relacionada"
                    : "Proveedor Externo"}
                </span>
              </div>
              <p className="text-xs text-slate-300 font-mono mt-1">
                RUT: {proveedorActivo.rutDisplay}
              </p>
            </div>

            <button
              type="button"
              onClick={handleExportarAnaliticoPDF}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#E05A10] hover:bg-[#c84e0c] text-white font-semibold text-xs shadow-sm transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
            >
              <FileDown className="w-4 h-4" />
              Exportar Analítico PDF
            </button>
          </div>

          {/* B. Fila de 4 Tarjetas KPI del Proveedor */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {/* KPI 1: Deuda Total Consolidada */}
            <div className="min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 border-l-red-600">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
                  Deuda Total Consolidada
                </span>
                <div className="h-7 w-7 rounded-lg bg-red-50 flex items-center justify-center text-red-600 shrink-0">
                  <TrendingDown className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-1.5">
                <span className="text-xl xl:text-2xl font-black font-mono tracking-tight tabular-nums whitespace-nowrap text-red-600">
                  {formatCLP(analitico.deudaTotal)}
                </span>
              </div>
              <p className="text-[10px] text-slate-500 mt-0.5">
                Exigible en todas las modalidades activas
              </p>
            </div>

            {/* KPI 2: Estado de Vencimientos */}
            <div className="min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 border-l-rose-500">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
                  Estado de Vencimientos
                </span>
                <div className="h-7 w-7 rounded-lg bg-rose-50 flex items-center justify-center text-rose-600 shrink-0">
                  <Clock className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-1.5 space-y-0.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-rose-600 font-medium">Vencida:</span>
                  <span className="font-bold text-rose-700 font-mono tabular-nums whitespace-nowrap">
                    {formatCLP(analitico.deudaVencida)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-emerald-600 font-medium">Por Vencer:</span>
                  <span className="font-bold text-emerald-700 font-mono tabular-nums whitespace-nowrap">
                    {formatCLP(analitico.deudaPorVencer)}
                  </span>
                </div>
              </div>
              <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
                {analitico.deudaTotal > 0 ? (
                  <>
                    <div
                      className="h-full bg-[#EF4444]"
                      style={{
                        width: `${(analitico.deudaVencida / analitico.deudaTotal) * 100}%`,
                      }}
                    />
                    <div
                      className="h-full bg-[#10B981]"
                      style={{
                        width: `${(analitico.deudaPorVencer / analitico.deudaTotal) * 100}%`,
                      }}
                    />
                  </>
                ) : null}
              </div>
            </div>

            {/* KPI 3: Documentos Activos */}
            <div className="min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 border-l-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
                  Documentos Activos
                </span>
                <div className="h-7 w-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 shrink-0">
                  <FileText className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-1.5">
                <span className="text-xl xl:text-2xl font-black font-mono tracking-tight text-slate-900">
                  {analitico.facturasActivas.length}
                </span>
                <span className="text-xs text-slate-500 font-medium ml-1.5">
                  factura(s)
                </span>
              </div>
              <p className="text-[10px] mt-0.5 font-medium">
                {analitico.ncsDisponibles.length > 0 ? (
                  <span className="text-rose-600">
                    +{analitico.ncsDisponibles.length} NC disponible(s): -{formatCLP(analitico.ncMontoDisponible)}
                  </span>
                ) : (
                  <span className="text-slate-400">Sin Notas de Crédito DTE 61 disponibles</span>
                )}
              </p>
            </div>

            {/* KPI 4: Mora Máxima / Antigüedad */}
            <div
              className={`min-w-0 bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm border-l-4 ${
                analitico.moraMaxima > 0
                  ? "border-l-red-500"
                  : "border-l-emerald-500"
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase tracking-wider text-slate-600 text-[10px]">
                  Mora Máxima / Antigüedad
                </span>
                <div
                  className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 ${
                    analitico.moraMaxima > 0
                      ? "bg-red-50 text-red-600"
                      : "bg-emerald-50 text-emerald-600"
                  }`}
                >
                  {analitico.moraMaxima > 0 ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                </div>
              </div>
              <div className="mt-1.5">
                <span
                  className={`text-xl xl:text-2xl font-black font-mono tracking-tight ${
                    analitico.moraMaxima > 0 ? "text-red-600" : "text-emerald-600"
                  }`}
                >
                  {analitico.moraMaxima > 0
                    ? `${analitico.moraMaxima} días mora`
                    : "Sin mora"}
                </span>
              </div>
              <p className="text-[10px] text-slate-500 mt-0.5">
                {analitico.moraMaxima > 0
                  ? "Atraso de la factura más vencida"
                  : "Todos los documentos dentro de plazo"}
              </p>
            </div>
          </div>

          {/* C. Sección Analítica en 2 Columnas */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Columna Izquierda (7): Desglose por Modalidad de Deuda */}
            <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2">
                <div className="h-6 w-6 rounded-md bg-slate-900 flex items-center justify-center text-white">
                  <Receipt className="h-3.5 w-3.5 text-[#E05A10]" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-tight">
                    Desglose por Modalidad de Deuda
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    Distribución del saldo exigible por instrumento de pago
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-100/80 text-slate-600 font-semibold border-b border-slate-200 uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="py-2 px-3.5">Modalidad</th>
                      <th className="py-2 px-2 text-center">Docs</th>
                      <th className="py-2 px-3 text-right">Monto ($ CLP)</th>
                      <th className="py-2 px-3.5 text-center w-36">% Participación</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analitico.modalidades.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-2.5 px-3.5">
                          <div className="flex items-center gap-2">
                            {m.id === "cheque" ? (
                              <Banknote className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                            ) : m.id === "factoring" ? (
                              <Landmark className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                            ) : m.id === "confirming" ? (
                              <CreditCard className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                            ) : m.id === "nc" ? (
                              <Receipt className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 text-xs">
                                {m.label}
                              </div>
                              {m.sublabel && (
                                <div className="text-[10px] text-slate-500 truncate max-w-[260px]">
                                  {m.sublabel}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold text-slate-700">
                          {m.docs}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-bold whitespace-nowrap ${
                            m.esFavor
                              ? "text-rose-600"
                              : m.monto > 0
                              ? "text-slate-900"
                              : "text-slate-400"
                          }`}
                        >
                          {m.esFavor ? `-${formatCLP(m.monto)}` : formatCLP(m.monto)}
                        </td>
                        <td className="py-2.5 px-3.5">
                          {m.esFavor ? (
                            <div className="text-center">
                              <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                                Saldo a favor
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <div className="flex-1 bg-slate-200/80 rounded-full h-1.5 overflow-hidden">
                                <div
                                  className={`h-1.5 rounded-full ${m.barClass}`}
                                  style={{ width: `${Math.min(100, m.porcentaje)}%` }}
                                />
                              </div>
                              <span className="font-mono font-bold text-[10px] text-slate-700 w-9 text-right">
                                {m.porcentaje.toFixed(1)}%
                              </span>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Columna Derecha (5): Antigüedad de Vencimiento (5 tramos) */}
            <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2">
                <div className="h-6 w-6 rounded-md bg-slate-900 flex items-center justify-center text-white">
                  <Layers className="h-3.5 w-3.5 text-[#E05A10]" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-tight">
                    Antigüedad de Vencimiento
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    5 tramos de vencimiento del proveedor
                  </p>
                </div>
              </div>
              <div className="p-3.5 space-y-2.5 flex-1">
                {analitico.estratificacionProveedor.map((e) => (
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
                          className={`h-1.5 rounded-full ${getAgingProgressColor(
                            e.color
                          )}`}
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

          {/* D. Tabla Principal: Analítico Contable de Documentos Pendientes */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="h-7 w-7 rounded-lg bg-slate-900 flex items-center justify-center text-white">
                  <FileText className="h-4 w-4 text-[#E05A10]" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-tight">
                    Analítico Contable de Documentos Pendientes
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Ordenado cronológicamente por Fecha de Vencimiento ascendente (lo más atrasado primero)
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold text-slate-600 font-mono">
                {analitico.documentosOrdenados.length} documento(s)
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-[900px] w-full text-xs text-left">
                <thead className="bg-slate-100/90 text-slate-600 font-semibold border-b border-slate-200 uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3.5">Folio / DTE</th>
                    <th className="py-2.5 px-3 text-center">Fecha Emisión</th>
                    <th className="py-2.5 px-3">Fecha Vencimiento</th>
                    <th className="py-2.5 px-3">Modalidad / Referencia</th>
                    <th className="py-2.5 px-3 text-right">Monto Original</th>
                    <th className="py-2.5 px-3 text-right">Abonos / Neteos</th>
                    <th className="py-2.5 px-3.5 text-right">Saldo Pendiente</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {analitico.documentosOrdenados.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 text-center text-xs text-slate-500"
                      >
                        Este proveedor no registra documentos pendientes ni Notas de Crédito disponibles.
                      </td>
                    </tr>
                  ) : (
                    analitico.documentosOrdenados.map((d) => {
                      const isNC = Number(d.tipo_doc) === 61;
                      const tipoBadge = getTipoDocBadge(d.tipo_doc);
                      const fVenc = d.fecha_vencimiento || d.fecha_docto || "";
                      const dias = calcDiasMora(fVenc, timeHoy);
                      const mod = getDocModalidad(d);
                      const orig = Math.abs(Number(d.monto_total || 0));
                      const saldo = getDocSaldo(d);
                      const abono = Math.max(0, orig - saldo);

                      return (
                        <tr
                          key={d.id}
                          className={`hover:bg-slate-50/80 transition-colors ${
                            isNC ? "bg-rose-50/25" : ""
                          }`}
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
                                #{d.folio}
                              </span>
                            </div>
                          </td>

                          {/* 2. FECHA EMISIÓN */}
                          <td className="py-2.5 px-3 text-center font-mono text-slate-600 whitespace-nowrap">
                            {formatDateCL(d.fecha_docto)}
                          </td>

                          {/* 3. FECHA VENCIMIENTO */}
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-slate-800">
                                {formatDateCL(fVenc)}
                              </span>
                              {!isNC ? (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                    dias > 0
                                      ? "bg-rose-50 text-rose-700 border-rose-200"
                                      : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  }`}
                                >
                                  {dias > 0
                                    ? `Vencido ${dias}d`
                                    : `En plazo ${Math.abs(dias)}d`}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold border bg-rose-50 text-rose-700 border-rose-200">
                                  NC DTE 61
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 4. MODALIDAD / REFERENCIA */}
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border ${mod.badgeStyle}`}
                              >
                                {mod.badgeLabel}
                              </span>
                              {mod.referencia && (
                                <span className="text-[11px] text-slate-600 truncate max-w-[200px]">
                                  {mod.referencia}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 5. MONTO ORIGINAL */}
                          <td
                            className={`py-2.5 px-3 text-right font-mono whitespace-nowrap ${
                              isNC ? "text-rose-600" : "text-slate-700"
                            }`}
                          >
                            {isNC ? `-${formatCLP(orig)}` : formatCLP(orig)}
                          </td>

                          {/* 6. ABONOS / NETEOS */}
                          <td className="py-2.5 px-3 text-right font-mono text-slate-600 whitespace-nowrap">
                            {abono > 0 ? (
                              <span className="text-emerald-700 font-semibold">
                                -{formatCLP(abono)}
                              </span>
                            ) : (
                              <span className="text-slate-400">$0</span>
                            )}
                          </td>

                          {/* 7. SALDO PENDIENTE */}
                          <td
                            className={`py-2.5 px-3.5 text-right font-mono font-black whitespace-nowrap ${
                              isNC ? "text-rose-600" : "text-slate-900"
                            }`}
                          >
                            {isNC ? `-${formatCLP(saldo)}` : formatCLP(saldo)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {analitico.documentosOrdenados.length > 0 && (
                  <tfoot className="bg-slate-100/90 font-bold text-slate-900 border-t-2 border-slate-300">
                    <tr>
                      <td
                        colSpan={4}
                        className="py-2.5 px-3.5 uppercase text-[11px] font-black"
                      >
                        Total General Analítico
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-black text-xs whitespace-nowrap">
                        {formatCLP(analitico.totalMontoOriginal)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-black text-xs text-emerald-700 whitespace-nowrap">
                        {analitico.totalAbonosNeteos > 0
                          ? `-${formatCLP(analitico.totalAbonosNeteos)}`
                          : "$0"}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-black text-sm text-red-600 whitespace-nowrap">
                        {formatCLP(analitico.totalSaldoPendiente)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
