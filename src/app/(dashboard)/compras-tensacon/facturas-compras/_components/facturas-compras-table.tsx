"use client";

import React, { useState, useTransition, useMemo, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  TablePagination,
  GLOBAL_PAGE_SIZE,
  paginateArray,
} from "@/components/ui/TablePagination";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { fetchFacturasComprasBrowser } from "@/lib/supabaseBrowserData";
import {
  Search,
  Filter,
  UploadCloud,
  RotateCcw,
  Building2,
  Layers,
  CreditCard,
  Banknote,
  Calendar,
  AlertCircle,
  FileSpreadsheet,
  CalendarClock,
  Clock,
  CheckCircle2,
  FileText,
  SlidersHorizontal,
  ChevronRight,
  Sparkles,
  FileDiff,
  Receipt,
  ArrowRight,
  TrendingDown,
  History,
  X,
  Calculator,
  Coins,
  DollarSign,
  Mail,
  Send,
  Plus,
  Loader2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import {
  obtenerConfigReporteComprasAction,
  guardarConfigReporteComprasAction,
  enviarReporteComprasPendientesAction,
} from "@/actions/reportes-correo.actions";
import {
  EmpresaConfirming,
  EmpresaFactoringProveedor,
  EstadoFacturaCompra,
  FacturaCompra,
  NeteoCompra,
  MantenedorColaborador,
  MantenedorON,
} from "@/types/database.types";
import {
  formatPeriodoLibroLabel,
  formatPeriodoLibroShort,
  normalizePeriodoLibro,
} from "@/lib/match-flexline-utils";
import {
  ComprasKPIs,
  getFacturasComprasAction,
  reversarChequeCompraAction,
} from "@/actions/facturas-compras.actions";
import {
  calculateDueDateInfo,
  cn,
  esEmpresaRelacionada,
  formatCLP,
  formatDateCL,
  formatRutDisplay,
  getTipoDocLabel,
  normalizeRut,
} from "@/lib/utils";
import dynamic from "next/dynamic";
import { TensaconUserSession } from "@/lib/auth/session";
import { getModuleAccess, getAllowedTabsForModule } from "@/lib/permissions";

// Code-splitting y carga diferida (lazy loading) de modales pesados que usan PapaParse
const CsvImportComprasModal = dynamic(
  () => import("./csv-import-compras-modal").then((m) => m.CsvImportComprasModal),
  { ssr: false }
);
const CambiarEstadoCompraModal = dynamic(
  () => import("./cambiar-estado-compra-modal").then((m) => m.CambiarEstadoCompraModal),
  { ssr: false }
);
const RegistrarPagoCompraModal = dynamic(
  () => import("./registrar-pago-compra-modal").then((m) => m.RegistrarPagoCompraModal),
  { ssr: false }
);
const ProrrogarChequeModal = dynamic(
  () => import("./prorrogar-cheque-modal").then((m) => m.ProrrogarChequeModal),
  { ssr: false }
);
const CanjeChequesLoteModal = dynamic(
  () => import("./canje-cheques-lote-modal").then((m) => m.CanjeChequesLoteModal),
  { ssr: false }
);
const CederFactoringLoteModal = dynamic(
  () => import("./ceder-factoring-lote-modal").then((m) => m.CederFactoringLoteModal),
  { ssr: false }
);
const PagarChequeIndividualModal = dynamic(
  () => import("./pagar-cheque-individual-modal").then((m) => m.PagarChequeIndividualModal),
  { ssr: false }
);
import type { ChequeConsolidadoItem } from "./pagar-cheque-individual-modal";

export type TabCompras =
  | "CARTERA"
  | "EMP_RELACIONADA"
  | "CHEQUES"
  | "FACTORING"
  | "CONFIRMING"
  | "FAC_NC";
export type SubTabFacNc = "TODOS" | "SOLO_NC" | "SOLO_FAC" | "HISTORIAL_NETEOS";

type SortVencimientoOrder = "none" | "asc" | "desc";

function getFechaVencimientoOficial(
  factura: FacturaCompra,
  activeTab?: string
): string | null | undefined {
  const esCheque =
    factura.estado === "CHEQUE" ||
    factura.modalidad_pago === "CHEQUE" ||
    activeTab === "CHEQUES";
  const chequeActivo =
    (factura.cheques || []).find(
      (c) => c.estado !== "COBRADO" && c.estado !== "ANULADO"
    ) || factura.cheques?.[0];
  return (
    (esCheque &&
      (chequeActivo?.fecha_vencimiento || factura.fecha_vencimiento_cheque)) ||
    factura.fecha_vencimiento
  );
}

function getDueTimestamp(fechaStr?: string | null): number | null {
  if (!fechaStr) return null;
  const clean = fechaStr.split("T")[0];
  const ts = Date.parse(`${clean}T00:00:00Z`);
  return Number.isNaN(ts) ? null : ts;
}

function sortFacturasByVencimiento(
  items: FacturaCompra[],
  order: SortVencimientoOrder,
  activeTab?: string
): FacturaCompra[] {
  if (order === "none") return items;
  return [...items].sort((a, b) => {
    const tsA = getDueTimestamp(getFechaVencimientoOficial(a, activeTab));
    const tsB = getDueTimestamp(getFechaVencimientoOficial(b, activeTab));
    if (tsA === null && tsB === null) return 0;
    if (tsA === null) return 1;
    if (tsB === null) return -1;
    return order === "asc" ? tsA - tsB : tsB - tsA;
  });
}

interface FacturasComprasTableProps {
  initialData: FacturaCompra[];
  initialKpis: ComprasKPIs;
  factoringProveedores: EmpresaFactoringProveedor[];
  empresasConfirming: EmpresaConfirming[];
  colaboradores?: MantenedorColaborador[];
  catalogoOn?: MantenedorON[];
  initialNeteos?: NeteoCompra[];
  initialFacNcCount?: number;
  userSession?: TensaconUserSession;
}

function getTabName(tab: TabCompras): string {
  switch (tab) {
    case "CARTERA":
      return "Cartera";
    case "EMP_RELACIONADA":
      return "Emp. Relacionada";
    case "CHEQUES":
      return "Cheques";
    case "FACTORING":
      return "Factoring";
    case "CONFIRMING":
      return "Confirming";
    case "FAC_NC":
      return "FAC/NC";
  }
}

function getEmptyMessage(tab: TabCompras) {
  switch (tab) {
    case "CARTERA":
      return {
        title: "No hay facturas pendientes en Cartera / Deuda Directa.",
        subtitle: "Todas las facturas están al día o asignadas a otras modalidades.",
      };
    case "EMP_RELACIONADA":
      return {
        title: "No hay facturas de Empresas Relacionadas.",
        subtitle: "Las facturas emitidas por RUT 76.173.579-9 y 76.166.938-9 aparecerán aquí.",
      };
    case "CHEQUES":
      return {
        title: "No hay facturas registradas en modalidad Cheques.",
        subtitle: "Asigne facturas a Cheque o emita cuotas para gestionarlas aquí.",
      };
    case "FACTORING":
      return {
        title: "No hay facturas cedidas a Factoring de Proveedores.",
        subtitle: "Las facturas en cesión financiera aparecerán en esta sección.",
      };
    case "CONFIRMING":
      return {
        title: "No hay facturas programadas en Confirming Bancario.",
        subtitle: "Las operaciones bancarias de Confirming se listarán aquí.",
      };
    default:
      return {
        title: "No se encontraron documentos.",
        subtitle: "Intente modificando los filtros de búsqueda.",
      };
  }
}

export function FacturasComprasTable({
  initialData,
  initialKpis,
  factoringProveedores: initialFactoringProveedores,
  empresasConfirming: initialEmpresasConfirming,
  colaboradores: initialColaboradores = [],
  catalogoOn: initialCatalogoOn = [],
  initialNeteos = [],
  initialFacNcCount = 0,
  userSession,
}: FacturasComprasTableProps) {
  const { canManage } = getModuleAccess(userSession, [
    "facturas_compras",
    "compras_global",
  ]);
  const esAdministrador =
    String(
      (userSession as any)?.tipo_perfil ||
        userSession?.perfil ||
        (userSession as any)?.role ||
        ""
    )
      .trim()
      .toUpperCase() === "ADMINISTRADOR";
  const isAdmin = Boolean(userSession?.esAdmin || esAdministrador);

  // Reporte Correo Modal State (solo ADMINISTRADOR)
  const [isReporteCorreoOpen, setIsReporteCorreoOpen] = useState(false);
  const [reporteLoadingConfig, setReporteLoadingConfig] = useState(false);
  const [reporteSavingConfig, setReporteSavingConfig] = useState(false);
  const [reporteSendingNow, setReporteSendingNow] = useState(false);
  const [reporteActivo, setReporteActivo] = useState(false);
  const [reporteFrecuencia, setReporteFrecuencia] = useState<
    "LUNES_A_VIERNES" | "SEMANAL_LUNES"
  >("LUNES_A_VIERNES");
  const [reporteDestinatarios, setReporteDestinatarios] = useState<string[]>([]);
  const [reporteNuevoEmail, setReporteNuevoEmail] = useState("");
  const [reporteUltimoEnvio, setReporteUltimoEnvio] = useState<string | null>(
    null
  );
  const [reporteError, setReporteError] = useState<string | null>(null);
  const [reporteFeedback, setReporteFeedback] = useState<string | null>(null);

  const formatFechaSantiago = (iso: string | null) => {
    if (!iso) return "Sin envíos registrados";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "Sin envíos registrados";
    try {
      return new Intl.DateTimeFormat("es-CL", {
        timeZone: "America/Santiago",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(d);
    } catch {
      return iso;
    }
  };

  const openReporteCorreoModal = async () => {
    if (!esAdministrador) return;
    setIsReporteCorreoOpen(true);
    setReporteError(null);
    setReporteFeedback(null);
    setReporteLoadingConfig(true);
    try {
      const res = await obtenerConfigReporteComprasAction();
      if (!res.success || !res.data) {
        setReporteError(res.error || "No se pudo cargar la configuración.");
      } else {
        setReporteActivo(res.data.activo);
        setReporteDestinatarios(res.data.destinatarios);
        setReporteFrecuencia(
          res.data.frecuencia === "SEMANAL_LUNES"
            ? "SEMANAL_LUNES"
            : "LUNES_A_VIERNES"
        );
        setReporteUltimoEnvio(res.data.ultimo_envio);
      }
    } catch (err: any) {
      setReporteError(err?.message || "Error cargando configuración.");
    } finally {
      setReporteLoadingConfig(false);
    }
  };

  const handleAddReporteEmail = () => {
    const clean = reporteNuevoEmail.trim().toLowerCase();
    if (!clean) return;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(clean)) {
      setReporteError("Ingresa un correo electrónico válido.");
      return;
    }
    setReporteError(null);
    if (!reporteDestinatarios.includes(clean)) {
      setReporteDestinatarios((prev) => [...prev, clean]);
    }
    setReporteNuevoEmail("");
  };

  const handleRemoveReporteEmail = (email: string) => {
    setReporteDestinatarios((prev) => prev.filter((item) => item !== email));
  };

  const handleGuardarConfigReporte = async () => {
    setReporteError(null);
    setReporteFeedback(null);
    setReporteSavingConfig(true);
    try {
      const res = await guardarConfigReporteComprasAction({
        activo: reporteActivo,
        destinatarios: reporteDestinatarios,
        frecuencia: reporteFrecuencia,
      });
      if (!res.success) {
        setReporteError(res.error || "No se pudo guardar la configuración.");
        return;
      }
      if (res.data) {
        setReporteActivo(res.data.activo);
        setReporteDestinatarios(res.data.destinatarios);
        setReporteUltimoEnvio(res.data.ultimo_envio);
      }
      setReporteFeedback("Configuración guardada correctamente.");
    } catch (err: any) {
      setReporteError(err?.message || "Error al guardar la configuración.");
    } finally {
      setReporteSavingConfig(false);
    }
  };

  const handleEnviarReporteAhora = async () => {
    setReporteError(null);
    setReporteFeedback(null);
    if (reporteDestinatarios.length === 0) {
      setReporteError("Agrega al menos un destinatario antes de enviar.");
      return;
    }
    setReporteSendingNow(true);
    try {
      const res = await enviarReporteComprasPendientesAction(
        reporteDestinatarios
      );
      if (!res.success) {
        setReporteError(res.error || "No se pudo enviar el reporte.");
        return;
      }
      if (res.ultimo_envio) {
        setReporteUltimoEnvio(res.ultimo_envio);
      }
      const lista = (res.destinatarios || reporteDestinatarios).join(", ");
      setReporteFeedback(
        `Reporte enviado exitosamente (${res.totalDocumentos ?? 0} documentos pendientes) a: ${lista}`
      );
    } catch (err: any) {
      setReporteError(err?.message || "Error al enviar el reporte.");
    } finally {
      setReporteSendingNow(false);
    }
  };
  const [data, setData] = useState<FacturaCompra[]>(initialData);
  const [kpis, setKpis] = useState<ComprasKPIs>(initialKpis);
  const [neteos, setNeteos] = useState<NeteoCompra[]>(initialNeteos);
  const [facNcCount, setFacNcCount] = useState<number>(initialFacNcCount);
  const [factoringProveedores, setFactoringProveedores] = useState<
    EmpresaFactoringProveedor[]
  >(initialFactoringProveedores);
  const [empresasConfirming, setEmpresasConfirming] = useState<
    EmpresaConfirming[]
  >(initialEmpresasConfirming);
  const [colaboradores, setColaboradores] =
    useState<MantenedorColaborador[]>(initialColaboradores);
  const [catalogoOn, setCatalogoOn] = useState<MantenedorON[]>(initialCatalogoOn);

  useEffect(() => {
    if (initialData.length > 0) return;
    let active = true;
    (async () => {
      try {
        const browserRes = await fetchFacturasComprasBrowser();
        if (browserRes && active) {
          setData(browserRes.data);
          setKpis(browserRes.kpis);
          setNeteos(browserRes.neteos);
          setFacNcCount(browserRes.facNcCount);
          if (browserRes.factoringProveedores.length > 0) {
            setFactoringProveedores(browserRes.factoringProveedores);
          }
          if (browserRes.empresasConfirming.length > 0) {
            setEmpresasConfirming(browserRes.empresasConfirming);
          }
          if (browserRes.colaboradores.length > 0) {
            setColaboradores(browserRes.colaboradores);
          }
          if (browserRes.catalogoOn.length > 0) {
            setCatalogoOn(browserRes.catalogoOn);
          }
        }
      } catch {
        // Silencioso
      }
    })();
    return () => {
      active = false;
    };
  }, [initialData.length]);
  const [isPending, startTransition] = useTransition();
  const [reversingFacturaId, setReversingFacturaId] = useState<string | null>(null);

  // Pestañas Principales: 6 Pestañas segmentadas por estado de pago
  const allowedTabs = useMemo(
    () =>
      userSession
        ? getAllowedTabsForModule(userSession, "facturas_compras", [
            "compras_global",
          ])
        : undefined,
    [userSession]
  );

  const COMPRAS_TAB_PERM_MAP: Record<TabCompras, string> = {
    CARTERA: "cartera",
    EMP_RELACIONADA: "relacionada",
    CHEQUES: "cheques",
    FACTORING: "factoring",
    CONFIRMING: "confirming",
    FAC_NC: "fac_nc",
  };

  const initialComprasTab: TabCompras =
    (
      [
        "CARTERA",
        "EMP_RELACIONADA",
        "CHEQUES",
        "FACTORING",
        "CONFIRMING",
        "FAC_NC",
      ] as TabCompras[]
    ).find((t) => !allowedTabs || allowedTabs.includes(COMPRAS_TAB_PERM_MAP[t])) ||
    "CARTERA";

  const [activeTab, setActiveTab] = useState<TabCompras>(initialComprasTab);

  useEffect(() => {
    if (!allowedTabs) return;
    const firstAllowed = (
      [
        "CARTERA",
        "EMP_RELACIONADA",
        "CHEQUES",
        "FACTORING",
        "CONFIRMING",
        "FAC_NC",
      ] as TabCompras[]
    ).find((t) => allowedTabs.includes(COMPRAS_TAB_PERM_MAP[t]));
    if (firstAllowed && !allowedTabs.includes(COMPRAS_TAB_PERM_MAP[activeTab])) {
      setActiveTab(firstAllowed);
    }
  }, [allowedTabs, activeTab]);
  const [subTabFacNc, setSubTabFacNc] = useState<SubTabFacNc>("TODOS");

  // Filtros
  const [search, setSearch] = useState("");
  const [tipoDocFilter, setTipoDocFilter] = useState<"TODOS" | "33" | "61">("TODOS");
  const [periodoLibroFilter, setPeriodoLibroFilter] = useState<string>("TODOS");
  const [sortVencimiento, setSortVencimiento] = useState<SortVencimientoOrder>("none");
  const [selectedFacturaIds, setSelectedFacturaIds] = useState<Set<string>>(new Set());
  const [canjeLoteFacturas, setCanjeLoteFacturas] = useState<FacturaCompra[] | null>(null);
  const [cederFactoringFacturas, setCederFactoringFacturas] = useState<FacturaCompra[] | null>(null);
  const [selectedChequeForPago, setSelectedChequeForPago] = useState<ChequeConsolidadoItem | null>(null);
  const [selectedChequeForProrroga, setSelectedChequeForProrroga] = useState<ChequeConsolidadoItem | null>(null);
  const [chequeAReversar, setChequeAReversar] = useState<ChequeConsolidadoItem | null>(null);
  const [reversingChequeKey, setReversingChequeKey] = useState<string | null>(null);
  const [expandedChequeKeys, setExpandedChequeKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSelectedFacturaIds(new Set());
  }, [activeTab]);

  const toggleSortVencimiento = () => {
    setSortVencimiento((prev) =>
      prev === "none" ? "asc" : prev === "asc" ? "desc" : "none"
    );
    setCurrentPage(1);
  };
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, subTabFacNc, search, tipoDocFilter, periodoLibroFilter]);

  const getFacturaPeriodoLibro = (f: FacturaCompra): string => {
    if (f.periodo_libro) {
      return normalizePeriodoLibro(f.periodo_libro);
    }
    return f.fecha_docto ? f.fecha_docto.slice(0, 7) : "";
  };

  const periodosLibroDisponibles = useMemo(() => {
    const conteo = new Map<string, number>();
    for (const f of data) {
      const p = getFacturaPeriodoLibro(f);
      if (p) conteo.set(p, (conteo.get(p) || 0) + 1);
    }
    return Array.from(conteo.entries())
      .filter(([, total]) => total > 0)
      .map(([p]) => p)
      .sort((a, b) => b.localeCompare(a));
  }, [data]);

  useEffect(() => {
    if (
      periodoLibroFilter !== "TODOS" &&
      !periodosLibroDisponibles.includes(periodoLibroFilter)
    ) {
      setPeriodoLibroFilter("TODOS");
    }
  }, [periodosLibroDisponibles, periodoLibroFilter]);

  // Modales
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [selectedFacturaForState, setSelectedFacturaForState] = useState<FacturaCompra | null>(null);
  const router = useRouter();
  const [selectedFacturaForPago, setSelectedFacturaForPago] = useState<FacturaCompra | null>(null);
  const [selectedFacturaForProrroga, setSelectedFacturaForProrroga] = useState<FacturaCompra | null>(null);
  const [canjeSuccessToast, setCanjeSuccessToast] = useState<string | null>(null);

  useEffect(() => {
    if (!canjeSuccessToast) return;
    const t = setTimeout(() => setCanjeSuccessToast(null), 4500);
    return () => clearTimeout(t);
  }, [canjeSuccessToast]);

  // Recargar datos (priorizando cliente Supabase autenticado en producción)
  const handleRefresh = useCallback(() => {
    startTransition(async () => {
      try {
        const browserRes = await fetchFacturasComprasBrowser();
        if (browserRes) {
          setData(browserRes.data);
          setKpis(browserRes.kpis);
          setNeteos(browserRes.neteos);
          setFacNcCount(browserRes.facNcCount);
          if (browserRes.factoringProveedores.length > 0) {
            setFactoringProveedores(browserRes.factoringProveedores);
          }
          if (browserRes.empresasConfirming.length > 0) {
            setEmpresasConfirming(browserRes.empresasConfirming);
          }
          if (browserRes.colaboradores.length > 0) {
            setColaboradores(browserRes.colaboradores);
          }
          if (browserRes.catalogoOn.length > 0) {
            setCatalogoOn(browserRes.catalogoOn);
          }
          return;
        }
      } catch {
        // Fallback a Server Action
      }

      const response = await getFacturasComprasAction();
      if (response.data.length > 0) {
        setData(response.data);
        setKpis(response.kpis);
        setNeteos(response.neteos || []);
        setFacNcCount(response.facNcCount || 0);
        if (response.factoringProveedores?.length > 0) {
          setFactoringProveedores(response.factoringProveedores);
        }
        if (response.empresasConfirming?.length > 0) {
          setEmpresasConfirming(response.empresasConfirming);
        }
        if (response.colaboradores?.length > 0) {
          setColaboradores(response.colaboradores);
        }
        if (response.catalogoOn?.length > 0) {
          setCatalogoOn(response.catalogoOn);
        }
      }
    });
  }, []);

  // Consolidado por folio de cheque (soporte de reutilización de folio en múltiples facturas)
  const folioChequesTotals = useMemo(() => {
    const map = new Map<string, { totalMonto: number; facturasIds: Set<string> }>();
    for (const f of data) {
      if (f.cheques && f.cheques.length > 0) {
        for (const ch of f.cheques) {
          const key = String(ch.numero_cheque || "").trim().toUpperCase();
          if (!key) continue;
          const prev = map.get(key) || { totalMonto: 0, facturasIds: new Set<string>() };
          prev.totalMonto += Number(ch.monto_cheque || 0);
          prev.facturasIds.add(f.id);
          map.set(key, prev);
        }
      } else if (f.estado === "CHEQUE" && f.numero_cheque) {
        const key = String(f.numero_cheque).trim().toUpperCase();
        const prev = map.get(key) || { totalMonto: 0, facturasIds: new Set<string>() };
        prev.totalMonto += Number(f.total_cheques_emitidos || f.monto_total || 0);
        prev.facturasIds.add(f.id);
        map.set(key, prev);
      }
    }
    return map;
  }, [data]);

  const handleReversarCheque = async (factura: FacturaCompra) => {
    if (!isAdmin) return;
    const chequesFac = factura.cheques || [];
    const tieneLote =
      chequesFac.some(
        (c) =>
          Boolean(c.canje_lote_id) ||
          String(c.observacion || "").includes("[LOTE:")
      ) ||
      chequesFac.some((c) => {
        const info = folioChequesTotals.get(String(c.numero_cheque || "").trim().toUpperCase());
        return Boolean(info && info.facturasIds.size > 1);
      });

    const foliosLabel =
      chequesFac.length > 0
        ? chequesFac.map((c) => `#${c.numero_cheque}`).join(", ")
        : factura.numero_cheque
        ? `#${factura.numero_cheque}`
        : "emitido";

    const confirmed = window.confirm(
      tieneLote
        ? `Los cheques ${foliosLabel} forman parte de un CANJE AGRUPADO multi-factura.\n\n¿Confirmas REVERSAR todo el Canje Agrupado? Se eliminarán los cheques del lote y se restaurarán TODAS las facturas vinculadas a Facturas Pendientes / Cartera.`
        : `¿Confirmas REVERSAR el cheque ${foliosLabel} de la factura Folio #${factura.folio} (${factura.razon_social})?\n\nEsta acción eliminará el cheque de Cheques emitidos y devolverá la factura a Facturas Pendientes / Cartera.`
    );
    if (!confirmed) return;

    setReversingFacturaId(factura.id);
    try {
      const res = await reversarChequeCompraAction({
        facturaId: factura.id,
        reversarLote: tieneLote,
      });
      if (!res.success) {
        window.alert(res.error || "No se pudo reversar el cheque.");
        return;
      }
      handleRefresh();
    } finally {
      setReversingFacturaId(null);
    }
  };

  const getSaldoPendienteFactura = (f: FacturaCompra): number => {
    if (
      f.estado === "PAGADA" ||
      f.estado === "COMPRA_TC" ||
      f.estado === "NETEO_NC" ||
      f.condicion_pago === "CONTADO"
    ) {
      return 0;
    }

    const totalNeteado = (f.neteos || []).reduce(
      (sum, n) => sum + Number(n.monto_neteado || 0),
      0
    );
    const totalChequesCobrados = (f.cheques || [])
      .filter((c) => c.estado === "COBRADO")
      .reduce((sum, c) => sum + Number(c.monto_cheque || 0), 0);

    if (Number(f.tipo_doc) !== 61 && totalNeteado > 0) {
      return Math.max(
        0,
        Number(f.monto_total || 0) - totalNeteado - totalChequesCobrados
      );
    }

    const rec = f as unknown as Record<string, unknown>;
    const sp = rec.saldo_pendiente;
    const ms = f.monto_saldo;
    const useFallback =
      sp === null ||
      sp === undefined ||
      (Number(sp) === 0 && Number(ms ?? f.monto_total ?? 0) > 0);
    const raw = useFallback ? (ms ?? f.monto_total) : sp;
    return Math.max(0, Number(raw || 0));
  };

  // 1. Facturas Cartera / Deuda Directa con Proveedor (saldo > 0 y no modalidades especiales ni empresas relacionadas)
  const facturasCartera = useMemo(() => {
    return data.filter((f) => {
      if (f.tipo_doc === 61) return false;
      if (esEmpresaRelacionada(f.rut_proveedor)) return false;
      const saldoPendiente = getSaldoPendienteFactura(f);
      if (saldoPendiente <= 0) return false;
      if (f.condicion_pago === "CONTADO") return false;

      const mods = [
        f.estado,
        (f as unknown as Record<string, unknown>).modalidad_pago as string | undefined,
        (f as unknown as Record<string, unknown>).modalidad as string | undefined,
      ].map((v) => v?.toUpperCase() || "");

      const tieneModalidadEspecial =
        mods.includes("FACTORING") ||
        mods.includes("CONFIRMING") ||
        mods.includes("CHEQUE") ||
        mods.includes("COMPRA_TC") ||
        mods.includes("NETEO_NC") ||
        mods.includes("PAGADA");

      return !tieneModalidadEspecial;
    });
  }, [data]);

  // 1.5 Facturas de Empresas Relacionadas (RUT 76.173.579-9 y 76.166.938-9)
  const facturasEmpRelacionada = useMemo(() => {
    return data.filter((f) => {
      if (f.tipo_doc === 61) return false;
      if (!esEmpresaRelacionada(f.rut_proveedor)) return false;
      const mods = [
        f.estado,
        (f as unknown as Record<string, unknown>).modalidad_pago as string | undefined,
        (f as unknown as Record<string, unknown>).modalidad as string | undefined,
      ].map((v) => v?.toUpperCase() || "");
      if (mods.includes("PAGADA") || mods.includes("COMPRA_TC") || mods.includes("NETEO_NC")) {
        return false;
      }
      const saldoPendiente = getSaldoPendienteFactura(f);
      return saldoPendiente > 0;
    });
  }, [data]);

  const totalEmpRelacionada = useMemo(
    () =>
      facturasEmpRelacionada.reduce(
        (acc, f) => acc + getSaldoPendienteFactura(f),
        0
      ),
    [facturasEmpRelacionada]
  );

  // 2. Cheques Consolidados por Documento Físico (1 fila = 1 cheque por pagar)
  const chequesConsolidados = useMemo<ChequeConsolidadoItem[]>(() => {
    const map = new Map<
      string,
      ChequeConsolidadoItem & {
        _facMap: Map<
          string,
          { id: string; folio: number; montoCapital: number; montoInteres: number; montoTotal: number }
        >;
      }
    >();

    const extractTag = (obs: string | null | undefined, tag: string): string | null => {
      const m = String(obs || "").match(new RegExp(`\\[${tag}:([^\\]]+)\\]`));
      return m ? m[1] : null;
    };

    for (const f of data) {
      if (
        f.tipo_doc === 61 ||
        String(f.estado || "").trim().toUpperCase() === "PAGADA"
      ) {
        continue;
      }
      const activeCheques = (f.cheques || []).filter((c) =>
        ["EMITIDO", "PENDIENTE"].includes(
          String(c.estado || "EMITIDO").trim().toUpperCase()
        )
      );

      if (activeCheques.length > 0) {
        for (const ch of activeCheques) {
          const nro = String(ch.numero_cheque || "").trim();
          const banco = String(ch.banco_emisor || f.banco_emisor || "Banco").trim();
          const fecha = String(
            ch.fecha_vencimiento || f.fecha_vencimiento_cheque || f.fecha_vencimiento || ""
          ).slice(0, 10);

          const cap = Math.round(Number(ch.monto_capital ?? ch.monto_cheque ?? 0));
          const intr = Math.round(Number(ch.monto_interes ?? 0));
          const tot = Math.round(Number(ch.monto_cheque || cap + intr));

          const factNombre =
            ch.factoring_nombre ||
            extractTag(ch.observacion, "FACT") ||
            f.factoring_nombre ||
            f.empresa_factoring_proveedor?.razon_social ||
            null;
          const origPrev =
            ch.origen_previo ||
            extractTag(ch.observacion, "ORIG") ||
            f.origen_previo ||
            (factNombre ? "FACTORING" : "DEUDA_PROVEEDOR");
          const esFact = origPrev === "FACTORING" || Boolean(factNombre);
          const loteId =
            ch.canje_lote_id || extractTag(ch.observacion, "LOTE") || f.canje_lote_id || null;

          // Clave única estricta por cheque físico + beneficiario/proveedor
          const holder = String(factNombre || f.rut_proveedor || "")
            .replace(/\./g, "")
            .trim()
            .toUpperCase();
          const key = `${nro.toUpperCase()}__${holder}`;

          const existing = map.get(key);
          if (existing) {
            existing.chequeIds.push(ch.id);
            existing.montoCapital += cap;
            existing.montoInteres += intr;
            existing.montoTotal += tot;
            if (!existing.canjeLoteId && loteId) existing.canjeLoteId = loteId;
            if (!existing.factoringNombre && factNombre) {
              existing.factoringNombre = factNombre;
              existing.esFactoring = true;
            }
            if (fecha && (!existing.fechaVencimiento || fecha < existing.fechaVencimiento)) {
              existing.fechaVencimiento = fecha;
            }
            const prevFac = existing._facMap.get(f.id);
            if (prevFac) {
              prevFac.montoCapital += cap;
              prevFac.montoInteres += intr;
              prevFac.montoTotal += tot;
            } else {
              existing._facMap.set(f.id, {
                id: f.id,
                folio: f.folio,
                montoCapital: cap,
                montoInteres: intr,
                montoTotal: tot,
              });
            }
          } else {
            const _facMap = new Map([
              [
                f.id,
                {
                  id: f.id,
                  folio: f.folio,
                  montoCapital: cap,
                  montoInteres: intr,
                  montoTotal: tot,
                },
              ],
            ]);
            map.set(key, {
              key,
              chequeIds: [ch.id],
              canjeLoteId: loteId,
              numeroCheque: nro || String(f.folio),
              bancoEmisor: banco,
              fechaVencimiento: fecha,
              createdAt: ch.created_at || f.created_at,
              montoCapital: cap,
              montoInteres: intr,
              montoTotal: tot,
              esFactoring: esFact,
              factoringNombre: factNombre,
              razonSocialProveedor: f.razon_social,
              rutProveedor: f.rut_proveedor,
              facturas: [],
              primaryFacturaId: f.id,
              _facMap,
            });
          }
        }
      } else {
        const mods = [
          f.estado,
          (f as unknown as Record<string, unknown>).modalidad_pago as string | undefined,
          (f as unknown as Record<string, unknown>).modalidad as string | undefined,
        ];
        const esCheque = mods.some((v) => v?.toUpperCase() === "CHEQUE");
        const saldo = getSaldoPendienteFactura(f);
        const hasCobradoCheque = (f.cheques || []).some(
          (c) => String(c.estado || "").trim().toUpperCase() === "COBRADO"
        );
        if (
          esCheque &&
          saldo > 0 &&
          !hasCobradoCheque &&
          String(f.estado || "").trim().toUpperCase() !== "PAGADA"
        ) {
          const nro = String(f.numero_cheque || f.folio).trim();
          const banco = String(f.banco_emisor || "Banco").trim();
          const fecha = String(
            f.fecha_vencimiento_cheque || f.fecha_vencimiento || ""
          ).slice(0, 10);
          const key = `LEGACY-${f.id}`;
          const factNombre =
            f.factoring_nombre || f.empresa_factoring_proveedor?.razon_social || null;
          map.set(key, {
            key,
            chequeIds: [],
            canjeLoteId: f.canje_lote_id || null,
            numeroCheque: nro,
            bancoEmisor: banco,
            fechaVencimiento: fecha,
            createdAt: f.created_at,
            montoCapital: saldo,
            montoInteres: 0,
            montoTotal: saldo,
            esFactoring: Boolean(factNombre || f.origen_previo === "FACTORING"),
            factoringNombre: factNombre,
            razonSocialProveedor: f.razon_social,
            rutProveedor: f.rut_proveedor,
            facturas: [],
            primaryFacturaId: f.id,
            _facMap: new Map([
              [
                f.id,
                {
                  id: f.id,
                  folio: f.folio,
                  montoCapital: saldo,
                  montoInteres: 0,
                  montoTotal: saldo,
                },
              ],
            ]),
          });
        }
      }
    }

    return Array.from(map.values())
      .map(({ _facMap, ...rest }) => ({
        ...rest,
        facturas: Array.from(_facMap.values()).sort((a, b) => b.folio - a.folio),
      }))
      .sort((a, b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento));
  }, [data]);

  const filteredChequesConsolidados = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = chequesConsolidados.filter((c) => {
      if (!q) return true;
      return (
        c.numeroCheque.toLowerCase().includes(q) ||
        c.bancoEmisor.toLowerCase().includes(q) ||
        c.razonSocialProveedor.toLowerCase().includes(q) ||
        c.rutProveedor.toLowerCase().includes(q) ||
        (c.factoringNombre || "").toLowerCase().includes(q) ||
        c.facturas.some((f) => String(f.folio).includes(q))
      );
    });
    if (sortVencimiento === "desc") {
      return [...list].sort((a, b) => b.fechaVencimiento.localeCompare(a.fechaVencimiento));
    }
    if (sortVencimiento === "asc") {
      return [...list].sort((a, b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento));
    }
    return list;
  }, [chequesConsolidados, search, sortVencimiento]);

  const facturasCheques = useMemo(() => {
    return data.filter((f) => {
      if (f.tipo_doc === 61) return false;
      const mods = [
        f.estado,
        (f as unknown as Record<string, unknown>).modalidad_pago as string | undefined,
        (f as unknown as Record<string, unknown>).modalidad as string | undefined,
      ];
      const esCheque = mods.some((v) => v?.toUpperCase() === "CHEQUE");
      const tieneCheques =
        (f.cheques && f.cheques.some((c) => c.estado === "EMITIDO")) ||
        Boolean(f.total_cheques_emitidos && f.total_cheques_emitidos > 0);

      return esCheque || tieneCheques;
    });
  }, [data]);

  // 3. Facturas en Factoring: excluye facturas ya documentadas con CHEQUE o PAGADA/NETEO_NC/COMPRA_TC
  const facturasFactoring = useMemo(() => {
    return data.filter((f) => {
      if (f.tipo_doc === 61) return false;
      const mods = [
        f.estado,
        (f as unknown as Record<string, unknown>).modalidad_pago as string | undefined,
        (f as unknown as Record<string, unknown>).modalidad as string | undefined,
      ].map((v) => v?.toUpperCase() || "");
      const tieneChequeActivo = (f.cheques || []).some(
        (c) => c.estado === "EMITIDO" || (c.estado as string) === "PENDIENTE"
      );
      if (
        mods.includes("CHEQUE") ||
        mods.includes("PAGADA") ||
        mods.includes("NETEO_NC") ||
        mods.includes("COMPRA_TC") ||
        tieneChequeActivo
      ) {
        return false;
      }
      return mods.includes("FACTORING");
    });
  }, [data]);

  // 4. Facturas en Confirming: [f.estado, f.modalidad_pago, f.modalidad].some(v => v?.toUpperCase() === 'CONFIRMING')
  const facturasConfirming = useMemo(() => {
    return data.filter((f) => {
      if (f.tipo_doc === 61) return false;
      const mods = [
        f.estado,
        (f as unknown as Record<string, unknown>).modalidad_pago as string | undefined,
        (f as unknown as Record<string, unknown>).modalidad as string | undefined,
      ];
      return mods.some((v) => v?.toUpperCase() === "CONFIRMING");
    });
  }, [data]);

  // 5. Facturas y NCs pertenecientes a la Pestaña FAC / NC: [f.estado, f.modalidad_pago, f.modalidad].some(v => v?.toUpperCase() === 'NETEO_NC') o tipo_doc === 61
  const facturasFacNc = useMemo(() => {
    return data.filter((f) => {
      if (f.tipo_doc === 61) return true;
      const mods = [
        f.estado,
        (f as unknown as Record<string, unknown>).modalidad_pago as string | undefined,
        (f as unknown as Record<string, unknown>).modalidad as string | undefined,
      ];
      return (
        mods.some((v) => v?.toUpperCase() === "NETEO_NC") ||
        (f.neteos && f.neteos.length > 0)
      );
    });
  }, [data]);

  // Lista base según la pestaña activa
  const currentTabFacturas = useMemo(() => {
    switch (activeTab) {
      case "CARTERA":
        return facturasCartera;
      case "EMP_RELACIONADA":
        return facturasEmpRelacionada;
      case "CHEQUES":
        return facturasCheques;
      case "FACTORING":
        return facturasFactoring;
      case "CONFIRMING":
        return facturasConfirming;
      default:
        return [];
    }
  }, [activeTab, facturasCartera, facturasEmpRelacionada, facturasCheques, facturasFactoring, facturasConfirming]);

  // Filtrado de la pestaña de facturas activa
  const filteredCurrentTab = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = currentTabFacturas.filter((f) => {
      if (q) {
        const matchFolio = f.folio.toString().includes(q);
        const matchRut = f.rut_proveedor.toLowerCase().includes(q);
        const matchRazon = f.razon_social.toLowerCase().includes(q);
        const matchColab =
          f.colaborador?.nombre.toLowerCase().includes(q) ||
          f.colaborador?.rut.toLowerCase().includes(q);
        if (!matchFolio && !matchRut && !matchRazon && !matchColab) return false;
      }
      if (tipoDocFilter !== "TODOS" && f.tipo_doc.toString() !== tipoDocFilter) return false;
      if (
        periodoLibroFilter !== "TODOS" &&
        getFacturaPeriodoLibro(f) !== periodoLibroFilter
      ) {
        return false;
      }
      return true;
    });
    return sortFacturasByVencimiento(filtered, sortVencimiento, activeTab);
  }, [currentTabFacturas, search, tipoDocFilter, periodoLibroFilter, sortVencimiento, activeTab]);

  // Filtrado de FAC / NC según subpestaña y búsqueda
  const filteredFacNc = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = facturasFacNc.filter((f) => {
      if (q) {
        const matchFolio = f.folio.toString().includes(q);
        const matchRut = f.rut_proveedor.toLowerCase().includes(q);
        const matchRazon = f.razon_social.toLowerCase().includes(q);
        if (!matchFolio && !matchRut && !matchRazon) return false;
      }
      if (subTabFacNc === "SOLO_NC" && f.tipo_doc !== 61) return false;
      if (subTabFacNc === "SOLO_FAC" && f.tipo_doc === 61) return false;
      if (
        periodoLibroFilter !== "TODOS" &&
        getFacturaPeriodoLibro(f) !== periodoLibroFilter
      ) {
        return false;
      }
      return true;
    });
    return sortFacturasByVencimiento(filtered, sortVencimiento, "FAC_NC");
  }, [facturasFacNc, search, subTabFacNc, periodoLibroFilter, sortVencimiento]);

  // Filtrado de Historial de Neteos
  const filteredNeteos = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return neteos;
    return neteos.filter((n) => {
      const matchFactura = n.factura_folio?.toString().includes(q);
      const matchNC = n.nota_credito_folio?.toString().includes(q);
      const matchRut = n.rut_proveedor?.toLowerCase().includes(q);
      const matchRazon = n.razon_social?.toLowerCase().includes(q);
      return matchFactura || matchNC || matchRut || matchRazon;
    });
  }, [neteos, search]);

  // Subtotal dinámico de la vista activa (reacciona en tiempo real a filtros y búsquedas)
  const subtotalInfo = useMemo(() => {
    if (activeTab === "CHEQUES") {
      const total = filteredChequesConsolidados.reduce((s, c) => s + c.montoTotal, 0);
      const totalCapital = filteredChequesConsolidados.reduce((s, c) => s + c.montoCapital, 0);
      const totalInteres = filteredChequesConsolidados.reduce((s, c) => s + c.montoInteres, 0);
      const count = filteredChequesConsolidados.length;
      const providers = Array.from(
        new Set(
          filteredChequesConsolidados
            .map((c) => (c.esFactoring && c.factoringNombre ? c.factoringNombre : c.razonSocialProveedor))
            .filter(Boolean)
        )
      ) as string[];
      return { total, totalCapital, totalInteres, count, providers };
    }
    if (activeTab === "FAC_NC") {
      if (subTabFacNc === "HISTORIAL_NETEOS") {
        const total = filteredNeteos.reduce((s, n) => s + Number(n.monto_neteado || 0), 0);
        const count = filteredNeteos.length;
        const providers = Array.from(
          new Set(filteredNeteos.map((n) => n.razon_social?.trim()).filter(Boolean))
        ) as string[];
        return { total, totalCapital: total, totalInteres: 0, count, providers };
      }
      const total = filteredFacNc.reduce(
        (s, item) => s + getSaldoPendienteFactura(item),
        0
      );
      const count = filteredFacNc.length;
      const providers = Array.from(
        new Set(filteredFacNc.map((item) => item.razon_social?.trim()).filter(Boolean))
      ) as string[];
      return { total, totalCapital: total, totalInteres: 0, count, providers };
    }

    const total = filteredCurrentTab.reduce(
      (s, item) => s + getSaldoPendienteFactura(item),
      0
    );
    const count = filteredCurrentTab.length;
    const providers = Array.from(
      new Set(filteredCurrentTab.map((item) => item.razon_social?.trim()).filter(Boolean))
    ) as string[];
    return { total, totalCapital: total, totalInteres: 0, count, providers };
  }, [activeTab, subTabFacNc, filteredChequesConsolidados, filteredCurrentTab, filteredFacNc, filteredNeteos]);

  return (
    <div className="space-y-6">
      {/* 1. KPIs Superiores (2 Tarjetas Grandes + Cuadrícula 2x2 Compacta) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* A. Mitad Izquierda: 2 Tarjetas Principales de Altura Completa */}
        <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* KPI 1: Total Compras */}
          <div className="h-full flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm hover:shadow-md transition-all">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Total Compras</span>
              <FileSpreadsheet className="h-4 w-4 text-[#E05A10]" />
            </div>
            <div className="text-2xl font-bold text-slate-900 tracking-tight font-mono">
              {formatCLP(kpis.totalCompras)}
            </div>
            <div className="text-[11px] text-slate-500 mt-2 flex items-center justify-between">
              <span>{kpis.cantidadTotal} facturas DTE 33/34</span>
              <span className="font-mono text-slate-400">RCV SII</span>
            </div>
          </div>

          {/* KPI 2: Deuda Proveedor */}
          <div
            onClick={() => setActiveTab("CARTERA")}
            className={cn(
              "h-full flex flex-col justify-between rounded-xl border border-blue-200/80 bg-blue-50/40 p-4 shadow-sm hover:shadow-md transition-all cursor-pointer",
              activeTab === "CARTERA" && "ring-2 ring-blue-500/80 bg-blue-50/80 shadow-md"
            )}
          >
            <div className="flex items-center justify-between text-blue-700 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Deuda Proveedor</span>
              <Building2 className="h-4 w-4 text-blue-600" />
            </div>
            <div className="text-2xl font-bold text-blue-900 tracking-tight font-mono">
              {formatCLP(kpis.totalDeudaProveedor)}
            </div>
            <div className="text-[11px] text-blue-700/80 mt-2 flex items-center justify-between">
              <span>{kpis.cantidadDeudaProveedor} docs pendientes</span>
              <span className="font-medium underline decoration-blue-300">Ver Cartera</span>
            </div>
          </div>
        </div>

        {/* B. Mitad Derecha: Cuadrícula 2x2 Compacta */}
        <div className="lg:col-span-6 grid grid-cols-2 grid-rows-2 gap-2.5">
          {/* Celda 1: EMP. RELACIONADA */}
          <div
            onClick={() => setActiveTab("EMP_RELACIONADA")}
            className={cn(
              "px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white shadow-2xs flex flex-col justify-between hover:shadow-sm transition-all cursor-pointer",
              activeTab === "EMP_RELACIONADA" && "ring-2 ring-indigo-500/80 bg-indigo-50/30"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                EMP. RELACIONADA
              </span>
              <Building2 className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
            </div>
            <div className="text-base sm:text-lg font-black text-slate-900 font-mono leading-tight my-0.5">
              {formatCLP(totalEmpRelacionada)}
            </div>
            <div className="flex items-center justify-between gap-1 text-[11px]">
              <span className="text-slate-400 truncate">
                {facturasEmpRelacionada.length} docs internos
              </span>
              <span className="font-semibold text-indigo-600 hover:underline shrink-0">
                Ver Relacionadas
              </span>
            </div>
          </div>

          {/* Celda 2: EN FACTORING */}
          <div
            onClick={() => setActiveTab("FACTORING")}
            className={cn(
              "px-3.5 py-2.5 rounded-xl border border-purple-200/80 bg-white shadow-2xs flex flex-col justify-between hover:shadow-sm transition-all cursor-pointer",
              activeTab === "FACTORING" && "ring-2 ring-purple-500/80 bg-purple-50/40"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                EN FACTORING
              </span>
              <Layers className="h-3.5 w-3.5 text-purple-600 shrink-0" />
            </div>
            <div className="text-base sm:text-lg font-black text-purple-700 font-mono leading-tight my-0.5">
              {formatCLP(kpis.totalFactoring)}
            </div>
            <div className="flex items-center justify-between gap-1 text-[11px]">
              <span className="text-slate-400 truncate">
                {kpis.cantidadFactoring} docs cedidos
              </span>
              <span className="font-semibold text-purple-600 hover:underline shrink-0">
                Ver Factoring
              </span>
            </div>
          </div>

          {/* Celda 3: EN CONFIRMING */}
          <div
            onClick={() => setActiveTab("CONFIRMING")}
            className={cn(
              "px-3.5 py-2.5 rounded-xl border border-emerald-200/80 bg-white shadow-2xs flex flex-col justify-between hover:shadow-sm transition-all cursor-pointer",
              activeTab === "CONFIRMING" && "ring-2 ring-emerald-500/80 bg-emerald-50/40"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                EN CONFIRMING
              </span>
              <CreditCard className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            </div>
            <div className="text-base sm:text-lg font-black text-emerald-700 font-mono leading-tight my-0.5">
              {formatCLP(kpis.totalConfirming)}
            </div>
            <div className="flex items-center justify-between gap-1 text-[11px]">
              <span className="text-slate-400 truncate">
                {kpis.cantidadConfirming} docs programados
              </span>
              <span className="font-semibold text-emerald-600 hover:underline shrink-0">
                Ver Confirming
              </span>
            </div>
          </div>

          {/* Celda 4: CON CHEQUE */}
          <div
            onClick={() => setActiveTab("CHEQUES")}
            className={cn(
              "px-3.5 py-2.5 rounded-xl border border-amber-200/80 bg-white shadow-2xs flex flex-col justify-between hover:shadow-sm transition-all cursor-pointer",
              activeTab === "CHEQUES" && "ring-2 ring-amber-500/80 bg-amber-50/40"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                CON CHEQUE
              </span>
              <Banknote className="h-3.5 w-3.5 text-amber-600 shrink-0" />
            </div>
            <div className="text-base sm:text-lg font-black text-amber-700 font-mono leading-tight my-0.5">
              {formatCLP(kpis.totalCheque)}
            </div>
            <div className="flex items-center justify-between gap-1 text-[11px]">
              <span className="text-slate-400 truncate">
                {kpis.cantidadCheque} cheques emitidos
              </span>
              <span className="font-semibold text-amber-600 hover:underline shrink-0">
                Ver Cheques
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Pestañas de Navegación del Módulo */}
      {(() => {
        const allTabs = [
          {
            id: "CARTERA" as TabCompras,
            label: "Facturas Pendientes / Cartera",
            icon: Building2,
            count: facturasCartera.length,
          },
          {
            id: "EMP_RELACIONADA" as TabCompras,
            label: "Emp. Relacionada",
            icon: Building2,
            count: facturasEmpRelacionada.length,
          },
          {
            id: "CHEQUES" as TabCompras,
            label: "Cheques",
            icon: Banknote,
            count: chequesConsolidados.length,
          },
          {
            id: "FACTORING" as TabCompras,
            label: "Factoring",
            icon: Layers,
            count: facturasFactoring.length,
          },
          {
            id: "CONFIRMING" as TabCompras,
            label: "Confirming",
            icon: CreditCard,
            count: facturasConfirming.length,
          },
          {
            id: "FAC_NC" as TabCompras,
            label: "FAC/NC",
            icon: FileDiff,
            count: facturasFacNc.length,
          },
        ].filter(
          (t) => !allowedTabs || allowedTabs.includes(COMPRAS_TAB_PERM_MAP[t.id])
        );

        if (allTabs.length === 0) {
          return (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-center text-xs font-medium text-amber-800">
              No tiene pestañas habilitadas en este submódulo según su perfil de acceso.
            </div>
          );
        }

        return (
          <SegmentedTabs
            ariaLabel="Vistas de facturas de compras"
            activeTab={activeTab}
            onChange={setActiveTab}
            tabs={allTabs}
            rightSlot={
          esAdministrador ? (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openReporteCorreoModal}
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-all whitespace-nowrap cursor-pointer"
                title="Configurar y enviar reporte ejecutivo de facturas pendientes por correo"
              >
                <Mail className="h-3.5 w-3.5 text-[#E05A10]" />
                <span>Reporte Correo</span>
              </button>
              <button
                onClick={() => setIsImportModalOpen(true)}
                className="flex items-center gap-1.5 rounded-lg bg-[#E05A10] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#c94f0e] transition-all whitespace-nowrap"
                title="Importar archivo CSV del Registro de Compras SII"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                <span>Importar CSV SII</span>
              </button>
            </div>
          ) : undefined
        }
      />
        );
      })()}

      {/* 3. Barra de Herramientas y Filtros */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          {/* Buscador */}
          <div className="relative min-w-[240px] flex-1">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por Folio, RUT o Proveedor..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 pl-8 pr-8 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-[#E05A10] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#E05A10] transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                title="Limpiar búsqueda"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Filtro Período Libro SII */}
          <div className="relative flex items-center">
            <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
            <select
              value={periodoLibroFilter}
              onChange={(e) => setPeriodoLibroFilter(e.target.value)}
              aria-label="Filtrar por Período del Libro SII"
              className="rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-7 py-1.5 text-xs font-semibold text-slate-700 focus:border-[#E05A10] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#E05A10] transition-colors"
            >
              <option value="TODOS">Libro: Todos los Períodos</option>
              {periodosLibroDisponibles.map((p) => (
                <option key={p} value={p}>
                  Libro: {formatPeriodoLibroLabel(p)}
                </option>
              ))}
            </select>
          </div>

          {/* Subpestañas para FAC / NC */}
          {activeTab === "FAC_NC" && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSubTabFacNc("TODOS")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors",
                  subTabFacNc === "TODOS"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-500 hover:text-slate-900"
                )}
              >
                Todos
              </button>
              <button
                type="button"
                onClick={() => setSubTabFacNc("SOLO_NC")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors",
                  subTabFacNc === "SOLO_NC"
                    ? "bg-rose-100 text-rose-800 shadow-xs"
                    : "text-slate-500 hover:text-slate-900"
                )}
              >
                Solo NC (61)
              </button>
              <button
                type="button"
                onClick={() => setSubTabFacNc("SOLO_FAC")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors",
                  subTabFacNc === "SOLO_FAC"
                    ? "bg-emerald-100 text-emerald-800 shadow-xs"
                    : "text-slate-500 hover:text-slate-900"
                )}
              >
                Facturas Neteadas (33)
              </button>
              <button
                type="button"
                onClick={() => setSubTabFacNc("HISTORIAL_NETEOS")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors flex items-center gap-1",
                  subTabFacNc === "HISTORIAL_NETEOS"
                    ? "bg-[#E05A10] text-white shadow-xs"
                    : "text-slate-500 hover:text-slate-900"
                )}
              >
                <History className="h-3 w-3" />
                Historial Neteos
              </button>
            </div>
          )}

          {/* Chip de Subtotal en Barra de Herramientas */}
          <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <span className="text-slate-500 font-medium">Subtotal {getTabName(activeTab)}:</span>
            <span className="font-bold text-slate-900 font-mono">{formatCLP(subtotalInfo.total)}</span>
            <span className="text-[11px] text-slate-400">({subtotalInfo.count})</span>
          </div>

          {/* Botón Refrescar */}
          <button
            onClick={handleRefresh}
            disabled={isPending}
            title="Recargar datos"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* 3.1 Banner Prominente de Subtotal Dinámico por Filtro / Proveedor / Cheques */}
      {(search.trim() !== "" || activeTab === "CHEQUES") && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-[#E05A10]/30 bg-gradient-to-r from-orange-50/90 via-amber-50/60 to-white shadow-xs animate-in fade-in slide-in-from-top-1 duration-150">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-[#E05A10] flex items-center justify-center text-white shadow-xs shrink-0">
              {activeTab === "CHEQUES" ? (
                <Banknote className="h-5 w-5" />
              ) : (
                <Building2 className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-orange-950 flex items-center gap-1.5 flex-wrap">
                <span>
                  {activeTab === "CHEQUES"
                    ? "SUBTOTAL CHEQUES POR PAGAR"
                    : subtotalInfo.providers.length === 1
                    ? `Subtotal Proveedor [${subtotalInfo.providers[0]}]`
                    : `Subtotal Filtrado [${search.trim()}]`}
                </span>
                {activeTab !== "CHEQUES" && subtotalInfo.providers.length === 1 && (
                  <span className="bg-orange-200/90 text-orange-950 text-[10px] px-2 py-0.5 rounded font-bold normal-case">
                    Proveedor Único
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2.5 mt-0.5 flex-wrap">
                <span className="text-2xl font-bold font-mono text-slate-900 tracking-tight">
                  {formatCLP(subtotalInfo.total)}
                </span>
                {activeTab === "CHEQUES" ? (
                  <span className="text-xs text-slate-700 font-medium">
                    ({subtotalInfo.count} {subtotalInfo.count === 1 ? "cheque" : "cheques"} — Capital:{" "}
                    <strong className="font-mono">{formatCLP(subtotalInfo.totalCapital)}</strong>
                    {subtotalInfo.totalInteres > 0 && (
                      <>
                        {" "}
                        + Intereses:{" "}
                        <strong className="font-mono text-amber-700">
                          {formatCLP(subtotalInfo.totalInteres)}
                        </strong>
                      </>
                    )}
                    )
                  </span>
                ) : (
                  <span className="text-xs text-slate-600 font-medium">
                    ({subtotalInfo.count} {subtotalInfo.count === 1 ? "factura" : "facturas"} en {getTabName(activeTab)})
                  </span>
                )}
              </div>
            </div>
          </div>

          {search.trim() !== "" && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-orange-900 hover:text-white bg-white hover:bg-[#E05A10] border border-orange-300 hover:border-[#E05A10] rounded-lg transition-all shadow-xs self-start sm:self-center"
              title="Limpiar búsqueda y mostrar todo"
            >
              <X className="h-3.5 w-3.5" />
              <span>Limpiar Filtro</span>
            </button>
          )}
        </div>
      )}

      {/* 4. Contenido según Pestaña Activa */}

      {/* === VISTA DEDICADA: CHEQUES (1 FILA = 1 CHEQUE CONSOLIDADO POR PAGAR) === */}
      {activeTab === "CHEQUES" && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-[920px] lg:min-w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="py-3 px-4">CHEQUE / BANCO</th>
                  <th className="py-3 px-4">BENEFICIARIO / ORIGEN</th>
                  <th className="py-3 px-4">FACTURAS ASOCIADAS</th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={toggleSortVencimiento}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 uppercase tracking-wider transition-colors hover:bg-slate-200/70 hover:text-slate-900",
                        sortVencimiento !== "none" && "bg-orange-50 text-[#E05A10]"
                      )}
                    >
                      <span>EMISIÓN / VENCIMIENTO</span>
                      {sortVencimiento === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5 shrink-0" />
                      ) : sortVencimiento === "desc" ? (
                        <ArrowDown className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">DESGLOSE (CAP + INT)</th>
                  <th className="py-3 px-4 text-right">MONTO POR PAGAR</th>
                  <th className="py-3 px-4 text-center">ACCIONES</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredChequesConsolidados.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      <Banknote className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                      <p className="font-medium text-slate-600">
                        {search.trim()
                          ? `No hay cheques que coincidan con "${search.trim()}".`
                          : getEmptyMessage("CHEQUES").title}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {getEmptyMessage("CHEQUES").subtitle}
                      </p>
                    </td>
                  </tr>
                ) : (
                  paginateArray(
                    filteredChequesConsolidados,
                    currentPage,
                    GLOBAL_PAGE_SIZE
                  ).map((chk) => {
                    const dueInfo = chk.fechaVencimiento
                      ? calculateDueDateInfo(
                          chk.createdAt.slice(0, 10),
                          chk.fechaVencimiento
                        )
                      : null;
                    return (
                      <tr
                        key={chk.key}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        {/* 1. CHEQUE / BANCO */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-200">
                              CHEQUE
                            </span>
                            <span className="font-mono font-extrabold text-sm text-slate-900">
                              #{chk.numeroCheque}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 font-medium">
                            {chk.bancoEmisor}
                          </div>
                        </td>

                        {/* 2. BENEFICIARIO / ORIGEN */}
                        <td className="py-3 px-4">
                          {chk.esFactoring && chk.factoringNombre ? (
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-900">
                                  {chk.factoringNombre}
                                </span>
                                <span className="inline-flex items-center rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-800 border border-purple-200">
                                  Factoring
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Origen: {chk.razonSocialProveedor} (
                                <span className="font-mono">
                                  {formatRutDisplay(chk.rutProveedor)}
                                </span>
                                )
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div className="font-bold text-slate-900">
                                {chk.razonSocialProveedor}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {formatRutDisplay(chk.rutProveedor)}
                              </div>
                            </div>
                          )}
                        </td>

                        {/* 3. FACTURAS ASOCIADAS */}
                        <td className="py-3 px-4">
                          {(() => {
                            const totalFacs = chk.facturas.length;
                            const isExpanded = expandedChequeKeys.has(chk.key);
                            const visibleFacs =
                              totalFacs <= 3 || isExpanded
                                ? chk.facturas
                                : chk.facturas.slice(0, 2);
                            return (
                              <div className="space-y-1.5 max-w-[260px]">
                                <div className="flex flex-wrap gap-1 items-center">
                                  {visibleFacs.map((fac) => (
                                    <span
                                      key={fac.id}
                                      className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-700 border border-slate-200"
                                      title={`FAC #${fac.folio}: ${formatCLP(fac.montoTotal)}`}
                                    >
                                      FAC #{fac.folio}
                                    </span>
                                  ))}
                                  {totalFacs > 3 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setExpandedChequeKeys((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(chk.key)) next.delete(chk.key);
                                          else next.add(chk.key);
                                          return next;
                                        });
                                      }}
                                      className="inline-flex items-center rounded bg-sky-50 hover:bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800 border border-sky-200 transition-colors cursor-pointer"
                                    >
                                      {isExpanded
                                        ? "Ocultar detalle"
                                        : `+${totalFacs - 2} facturas (${totalFacs} total)`}
                                    </button>
                                  )}
                                </div>
                                {isExpanded && totalFacs > 3 && (
                                  <div className="rounded-lg border border-slate-200 bg-slate-50/90 p-2 text-[10px] space-y-1 max-h-36 overflow-y-auto">
                                    {chk.facturas.map((fac) => (
                                      <div
                                        key={fac.id}
                                        className="flex items-center justify-between gap-2 font-mono"
                                      >
                                        <span className="font-bold text-slate-700">
                                          FAC #{fac.folio}
                                        </span>
                                        <span className="text-slate-900 font-semibold">
                                          {formatCLP(fac.montoTotal)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>

                        {/* 4. EMISIÓN / VENCIMIENTO */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="text-[11px] text-slate-500">
                            Emitido: {formatDateCL(chk.createdAt.slice(0, 10))}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-xs font-bold text-amber-800 font-mono">
                              Se cobrará el: {formatDateCL(chk.fechaVencimiento)}
                            </span>
                            {dueInfo && (
                              <span
                                className={cn(
                                  "rounded px-1.5 py-0.5 text-[10px] font-bold border",
                                  dueInfo.diasRestantes < 0
                                    ? "bg-red-50 text-red-700 border-red-200"
                                    : dueInfo.diasRestantes <= 7
                                    ? "bg-amber-50 text-amber-700 border-amber-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                )}
                              >
                                {dueInfo.diasRestantes}d
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 5. DESGLOSE (CAP + INT) */}
                        <td className="py-3 px-4 text-right whitespace-nowrap font-mono">
                          <div className="text-xs text-slate-700">
                            Capital: <strong>{formatCLP(chk.montoCapital)}</strong>
                          </div>
                          {chk.montoInteres > 0 && (
                            <div className="text-[11px] font-semibold text-amber-700">
                              + Interés: {formatCLP(chk.montoInteres)}
                            </div>
                          )}
                        </td>

                        {/* 6. MONTO POR PAGAR */}
                        <td className="py-3 px-4 text-right whitespace-nowrap font-mono">
                          <span className="text-sm font-extrabold text-slate-900">
                            {formatCLP(chk.montoTotal)}
                          </span>
                        </td>

                        {/* 7. ACCIONES */}
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          {canManage ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedChequeForPago(chk)}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs transition-colors"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Pagar
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedChequeForProrroga(chk)}
                                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800 transition-colors"
                              >
                                <CalendarClock className="h-3 w-3" />
                                Prorrogar
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={reversingChequeKey === chk.key}
                                  onClick={() => {
                                    if (chk.esFactoring && chk.factoringNombre) {
                                      setChequeAReversar(chk);
                                    } else {
                                      const ok = window.confirm(
                                        chk.canjeLoteId
                                          ? `El Cheque #${chk.numeroCheque} forma parte de un Canje Agrupado.\n\n¿Confirmas REVERSAR todo el Canje y restaurar las facturas vinculadas a Cartera?`
                                          : chk.facturas.length > 1
                                          ? `El Cheque #${chk.numeroCheque} cubre ${chk.facturas.length} facturas.\n\n¿Confirmas REVERSAR este cheque y restaurar las ${chk.facturas.length} facturas a Cartera?`
                                          : `¿Confirmas REVERSAR el Cheque #${chk.numeroCheque} por ${formatCLP(chk.montoTotal)}?`
                                      );
                                      if (!ok) return;
                                      setReversingChequeKey(chk.key);
                                      reversarChequeCompraAction({
                                        facturaId: chk.primaryFacturaId,
                                        chequeIds: chk.chequeIds,
                                        reversarLote: Boolean(chk.canjeLoteId),
                                        destinoReversa: "CARTERA",
                                      })
                                        .then((res) => {
                                          if (!res.success) {
                                            window.alert(res.error || "No se pudo reversar.");
                                            return;
                                          }
                                          handleRefresh();
                                        })
                                        .finally(() => setReversingChequeKey(null));
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-700 transition-colors disabled:opacity-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Reversar
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Solo lectura</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
            <span className="text-slate-600">
              Total cheques por pagar:{" "}
              <strong className="text-slate-900">{filteredChequesConsolidados.length}</strong>
            </span>
            <span className="font-mono font-bold text-slate-900">
              {formatCLP(subtotalInfo.total)}
            </span>
          </div>
          <TablePagination
            currentPage={currentPage}
            totalItems={filteredChequesConsolidados.length}
            pageSize={GLOBAL_PAGE_SIZE}
            onPageChange={setCurrentPage}
          />
        </div>
      )}

      {/* === VISTA: FACTURAS (CARTERA, EMP_RELACIONADA, FACTORING, CONFIRMING) === */}
      {activeTab !== "FAC_NC" && activeTab !== "CHEQUES" && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-[850px] lg:min-w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  {(activeTab === "CARTERA" || activeTab === "FACTORING") && (
                    <th className="py-3 pl-4 pr-2 w-10 text-center">
                      <input
                        type="checkbox"
                        aria-label="Seleccionar todas las facturas visibles"
                        checked={
                          filteredCurrentTab.length > 0 &&
                          filteredCurrentTab.every((f) => selectedFacturaIds.has(f.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedFacturaIds(
                              new Set(filteredCurrentTab.map((f) => f.id))
                            );
                          } else {
                            setSelectedFacturaIds(new Set());
                          }
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="py-3 px-4">TIPO DTE</th>
                  <th className="py-3 px-4">FOLIO</th>
                  <th className="py-3 px-3 text-center">COND.</th>
                  <th className="py-3 px-4">PROVEEDOR / RAZÓN SOCIAL</th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={toggleSortVencimiento}
                      title={
                        sortVencimiento === "none"
                          ? "Ordenar por fecha de vencimiento (más atrasado primero)"
                          : sortVencimiento === "asc"
                          ? "Ordenado: más atrasado primero (clic para invertir)"
                          : "Ordenado: más lejano primero (clic para restablecer)"
                      }
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 uppercase tracking-wider transition-colors hover:bg-slate-200/70 hover:text-slate-900",
                        sortVencimiento !== "none" && "bg-orange-50 text-[#E05A10]"
                      )}
                    >
                      <span>EMISIÓN / VENCIMIENTO</span>
                      {sortVencimiento === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5 shrink-0" />
                      ) : sortVencimiento === "desc" ? (
                        <ArrowDown className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-3">MODALIDAD</th>
                  <th className="py-3 px-4 text-right">SALDO PENDIENTE</th>
                  <th className="py-3 px-4 text-center">ACCIONES</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCurrentTab.length === 0 ? (
                  <tr>
                    <td
                      colSpan={
                        activeTab === "CARTERA" || activeTab === "FACTORING" ? 9 : 8
                      }
                      className="py-12 text-center text-slate-400"
                    >
                      <FileText className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                      <p className="font-medium text-slate-600">
                        {search.trim()
                          ? `No hay facturas que coincidan con "${search.trim()}" en ${getTabName(activeTab)}.`
                          : getEmptyMessage(activeTab).title}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {search.trim()
                          ? "Intente con otro término de búsqueda o limpie el filtro."
                          : getEmptyMessage(activeTab).subtitle}
                      </p>
                    </td>
                  </tr>
                ) : (
                  paginateArray(filteredCurrentTab, currentPage, GLOBAL_PAGE_SIZE).map((factura) => {
                    const docInfo = getTipoDocLabel(factura.tipo_doc);
                    const saldo = getSaldoPendienteFactura(factura);
                    const totalNeteado = (factura.neteos || []).reduce((sum, n) => sum + Number(n.monto_neteado || 0), 0);
                    const totalCheques = (factura.cheques || []).reduce((sum, c) => sum + Number(c.monto_cheque || 0), 0);
                    const tieneAjusteParcial = saldo < factura.monto_total;

                    // Cálculos de vencimiento (priorizar fecha de cheque cuando la modalidad es CHEQUE)
                    const esCheque =
                      factura.estado === "CHEQUE" ||
                      factura.modalidad_pago === "CHEQUE";
                    const chequeActivo =
                      (factura.cheques || []).find(
                        (c) => c.estado !== "COBRADO" && c.estado !== "ANULADO"
                      ) || factura.cheques?.[0];
                    const fechaVencimientoOficial =
                      (esCheque &&
                        (chequeActivo?.fecha_vencimiento ||
                          factura.fecha_vencimiento_cheque)) ||
                      factura.fecha_vencimiento;
                    const dueDateInfo = fechaVencimientoOficial
                      ? calculateDueDateInfo(
                          factura.fecha_docto,
                          fechaVencimientoOficial
                        )
                      : null;

                    return (
                      <tr
                        key={factura.id}
                        className={cn(
                          "hover:bg-slate-50/80 transition-colors group",
                          (activeTab === "CARTERA" || activeTab === "FACTORING") &&
                            selectedFacturaIds.has(factura.id) &&
                            "bg-amber-50/50"
                        )}
                      >
                        {(activeTab === "CARTERA" || activeTab === "FACTORING") && (
                          <td className="py-3 pl-4 pr-2 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Seleccionar factura #${factura.folio}`}
                              checked={selectedFacturaIds.has(factura.id)}
                              onChange={(e) => {
                                setSelectedFacturaIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(factura.id);
                                  else next.delete(factura.id);
                                  return next;
                                });
                              }}
                              className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                            />
                          </td>
                        )}
                        {/* 1. Tipo DTE */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            {docInfo.shortName}
                          </span>
                        </td>

                        {/* 2. Folio */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-bold text-slate-900 group-hover:text-[#E05A10] transition-colors font-mono">
                            #{factura.folio}
                          </span>
                        </td>

                        {/* 2.1 COND. */}
                        <td className="py-3 px-3 whitespace-nowrap text-center">
                          {factura.condicion_pago === "CONTADO" ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              CONTADO
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                              CRÉDITO
                            </span>
                          )}
                        </td>

                        {/* 3. Proveedor */}
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800 line-clamp-1" title={factura.razon_social}>
                            {factura.razon_social}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {formatRutDisplay(factura.rut_proveedor)}
                          </div>
                        </td>

                        {/* 4. Emisión / Vencimiento */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div>
                              <div className="text-slate-800 font-medium">
                                {formatDateCL(factura.fecha_docto)}
                              </div>
                              <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                                {esCheque ? (
                                  <span className="text-[11px] font-semibold text-amber-700">
                                    Se cobrará el:{" "}
                                    <span className="text-amber-900 font-mono font-bold">
                                      {fechaVencimientoOficial
                                        ? formatDateCL(fechaVencimientoOficial)
                                        : "—"}
                                    </span>
                                  </span>
                                ) : (
                                  <>
                                    <span className="text-slate-400">Venc:</span>
                                    <span className="font-semibold text-slate-700">
                                      {fechaVencimientoOficial
                                        ? formatDateCL(fechaVencimientoOficial)
                                        : "—"}
                                    </span>
                                  </>
                                )}
                              </div>
                              {factura.periodo_libro &&
                                factura.fecha_docto &&
                                factura.periodo_libro !== factura.fecha_docto.slice(0, 7) && (
                                  <div className="mt-1">
                                    <span
                                      className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 border border-slate-200"
                                      title={`Documento emitido en ${factura.fecha_docto.slice(0, 7)} con acuse de recibo en Libro ${formatPeriodoLibroLabel(factura.periodo_libro)}`}
                                    >
                                      Libro: {formatPeriodoLibroShort(factura.periodo_libro)}
                                    </span>
                                  </div>
                                )}
                            </div>

                            {dueDateInfo && (
                              <span
                                className={cn(
                                  "inline-flex items-center justify-center rounded-full px-2 py-0.5 text-[10px] font-bold shadow-xs",
                                  dueDateInfo.diasRestantes > 15 &&
                                    "bg-emerald-50 text-emerald-700 border border-emerald-200",
                                  dueDateInfo.diasRestantes >= 1 &&
                                    dueDateInfo.diasRestantes <= 15 &&
                                    "bg-amber-50 text-amber-700 border border-amber-200",
                                  dueDateInfo.diasRestantes <= 0 &&
                                    "bg-rose-50 text-rose-700 border border-rose-200"
                                )}
                                title={
                                  dueDateInfo.diasRestantes > 0
                                    ? `Faltan ${dueDateInfo.diasRestantes} días`
                                    : dueDateInfo.diasRestantes === 0
                                    ? "Vence hoy"
                                    : `Vencida hace ${Math.abs(dueDateInfo.diasRestantes)} días`
                                }
                              >
                                {dueDateInfo.badgeLabel}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 5. Modalidad (Compacta) */}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {(factura.estado === "DEUDA_PROVEEDOR" ||
                              (factura.estado as string) === "PENDIENTE") && (
                              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                <span className="h-1.5 w-1.5 rounded-full bg-blue-500"></span>
                                Directo
                              </span>
                            )}

                            {factura.estado === "COMPRA_TC" && (() => {
                              const colabAsignado =
                                factura.colaborador ||
                                colaboradores.find((c) => c.id === factura.colaborador_id);
                              return (
                                <div
                                  className="flex flex-col items-start gap-0.5"
                                  title={[
                                    colabAsignado
                                      ? `Colaborador: ${colabAsignado.nombre} (${formatRutDisplay(colabAsignado.rut)})`
                                      : "Compra TC",
                                    factura.on_proyecto ? `Proyecto: ON ${factura.on_proyecto}` : null,
                                    factura.observacion_tc ? `Obs: ${factura.observacion_tc}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" | ")}
                                >
                                  <div className="inline-flex items-center gap-1">
                                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-orange-50 text-orange-700 border border-orange-200">
                                      <CreditCard className="h-2.5 w-2.5 text-orange-600" />
                                      Compra TC
                                    </span>
                                    {factura.on_proyecto && (
                                      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                                        ON {factura.on_proyecto}
                                      </span>
                                    )}
                                  </div>
                                  {colabAsignado && (
                                    <span className="text-[10px] text-slate-600 font-medium truncate max-w-[165px] pl-0.5">
                                      {colabAsignado.nombre}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}

                            {factura.estado === "FACTORING" && (
                              <div className="inline-flex items-center gap-1">
                                <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                                  <span className="h-1.5 w-1.5 rounded-full bg-purple-500"></span>
                                  Factoring
                                </span>
                                {factura.empresa_factoring_proveedor && (
                                  <span
                                    className="text-[10px] text-purple-700 font-medium truncate max-w-[105px]"
                                    title={factura.empresa_factoring_proveedor.razon_social}
                                  >
                                    {factura.empresa_factoring_proveedor.razon_social}
                                  </span>
                                )}
                              </div>
                            )}

                            {factura.estado === "CONFIRMING" && (
                              <div className="inline-flex items-center gap-1">
                                <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
                                  Confirming
                                </span>
                                {factura.empresa_confirming && (
                                  <span
                                    className="text-[10px] text-emerald-700 font-medium truncate max-w-[105px]"
                                    title={factura.empresa_confirming.razon_social}
                                  >
                                    {factura.empresa_confirming.razon_social}
                                  </span>
                                )}
                              </div>
                            )}

                            {factura.estado === "CHEQUE" && (() => {
                              const chequesFactura = factura.cheques || [];
                              const totalInteres = chequesFactura.reduce(
                                (acc, c) => acc + Number(c.monto_interes || 0),
                                0
                              );
                              const totalCapital = chequesFactura.reduce(
                                (acc, c) => acc + Number(c.monto_capital ?? c.monto_cheque ?? 0),
                                0
                              );
                              const foliosUnicos = Array.from(
                                new Set(
                                  [
                                    ...chequesFactura.map((c) => String(c.numero_cheque || "").trim()),
                                    String(factura.numero_cheque || "").trim(),
                                  ].filter(Boolean)
                                )
                              );
                              const foliosCompartidos = foliosUnicos
                                .map((folioStr) => {
                                  const info = folioChequesTotals.get(folioStr.toUpperCase());
                                  return info && info.facturasIds.size > 1
                                    ? { folio: folioStr, ...info }
                                    : null;
                                })
                                .filter(Boolean) as Array<{
                                folio: string;
                                totalMonto: number;
                                facturasIds: Set<string>;
                              }>;

                              return (
                                <div className="inline-flex flex-col items-start gap-0.5">
                                  <div className="inline-flex items-center gap-1">
                                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
                                      Cheque
                                    </span>
                                    {chequesFactura.length > 1 ? (
                                      <span
                                        className="text-[10px] text-amber-700 font-medium"
                                        title={chequesFactura
                                          .map(
                                            (c) =>
                                              `#${c.numero_cheque}: ${formatCLP(c.monto_cheque)} (${c.banco_emisor} - ${c.fecha_vencimiento})`
                                          )
                                          .join("\n")}
                                      >
                                        ({chequesFactura.length} cuotas)
                                      </span>
                                    ) : factura.numero_cheque ? (
                                      <span className="text-[10px] text-amber-700 font-mono">
                                        #{factura.numero_cheque}
                                      </span>
                                    ) : null}
                                  </div>
                                  {totalInteres > 0 && (
                                    <span
                                      className="text-[9px] text-slate-600 font-medium"
                                      title="Desglose del cheque: Capital aplicado + Intereses por mora"
                                    >
                                      Cap: {formatCLP(totalCapital)} + Int: {formatCLP(totalInteres)}
                                    </span>
                                  )}
                                  {foliosCompartidos.map((fc) => (
                                    <span
                                      key={fc.folio}
                                      className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-semibold text-sky-800 border border-sky-200"
                                      title={`Folio #${fc.folio} compartido entre ${fc.facturasIds.size} facturas`}
                                    >
                                      Folio compartido ({fc.facturasIds.size}) · Total: {formatCLP(fc.totalMonto)}
                                    </span>
                                  ))}
                                </div>
                              );
                            })()}

                            {/* Abono Parcial por Cheque (si la factura aún tiene saldo en Deuda Directa u otro estado) */}
                            {factura.estado !== "CHEQUE" && totalCheques > 0 && (
                              <span
                                className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 border border-amber-200"
                                title={`Abono en Cheque (${factura.cheques?.length || 1} emitido${(factura.cheques?.length || 1) > 1 ? "s" : ""}): -${formatCLP(totalCheques)}`}
                              >
                                <Banknote className="h-2.5 w-2.5 text-amber-600" />
                                -{formatCLP(totalCheques)}
                              </span>
                            )}

                            {/* Descuento por Neteo de Nota de Crédito */}
                            {totalNeteado > 0 && (
                              <span
                                className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[9px] font-semibold text-rose-700 border border-rose-200"
                                title={`Neteo NC: -${formatCLP(totalNeteado)}`}
                              >
                                <TrendingDown className="h-2.5 w-2.5 text-rose-600" />
                                -{formatCLP(totalNeteado)}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 6. Saldo Pendiente */}
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="font-bold text-xs tracking-tight text-slate-900 font-mono">
                            {formatCLP(saldo)}
                          </div>
                          {saldo < Number(factura.monto_total) &&
                            factura.estado !== "CHEQUE" &&
                            factura.estado !== "COMPRA_TC" && (
                              <div className="text-[10px] text-slate-400 font-mono">
                                Total orig: {formatCLP(factura.monto_total)}
                              </div>
                            )}
                        </td>

                        {/* 7. Acciones */}
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          {canManage ? (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                onClick={() => setSelectedFacturaForPago(factura)}
                                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-xs"
                                title="Registrar pago directo o confirmar cobro de cheque"
                              >
                                <Banknote className="h-3 w-3" />
                                <span>Pagar</span>
                              </button>
                              {factura.estado === "CHEQUE" && (
                                <button
                                  onClick={() => setSelectedFacturaForProrroga(factura)}
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 transition-colors shadow-xs"
                                  title="Prorrogar o modificar fecha de vencimiento/cobro del cheque"
                                >
                                  <CalendarClock className="h-3 w-3 text-amber-700" />
                                  <span>Prorrogar</span>
                                </button>
                              )}
                              {isAdmin && factura.estado === "CHEQUE" && (
                                <button
                                  onClick={() => handleReversarCheque(factura)}
                                  disabled={reversingFacturaId === factura.id || isPending}
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors shadow-xs disabled:opacity-50"
                                  title="Reversar cheque emitido y devolver factura a Cartera Pendiente (Solo Administrador)"
                                >
                                  <RotateCcw className="h-3 w-3 text-rose-600" />
                                  <span>
                                    {reversingFacturaId === factura.id ? "Reversando..." : "Reversar"}
                                  </span>
                                </button>
                              )}
                              <button
                                onClick={() => setSelectedFacturaForState(factura)}
                                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:text-white bg-slate-100 hover:bg-[#E05A10] border border-slate-300 hover:border-[#E05A10] transition-all shadow-xs"
                                title="Cambiar modalidad o estado"
                              >
                                <span>Modalidad</span>
                                <ChevronRight className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              Solo lectura
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Footer de la Pestaña Activa */}
          <div className="flex flex-col gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between text-xs text-slate-600">
            <div>
              Total filtrado: <span className="font-bold text-slate-800">{filteredCurrentTab.length}</span> de{" "}
              <span className="font-bold text-slate-800">{currentTabFacturas.length}</span> facturas en {getTabName(activeTab)}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-500">Saldo Total de la Pestaña:</span>
              <span className="font-bold text-slate-900 text-sm font-mono">{formatCLP(subtotalInfo.total)}</span>
            </div>
          </div>
          <TablePagination
            currentPage={currentPage}
            totalItems={filteredCurrentTab.length}
            pageSize={GLOBAL_PAGE_SIZE}
            onPageChange={setCurrentPage}
          />
        </div>
      )}

      {/* === VISTA 2: PESTAÑA DEDICADA "FAC/NC" (Al final) === */}
      {activeTab === "FAC_NC" && (
        <div className="space-y-4">
          {/* Subvista: Documentos (NC 61 y Facturas Neteadas) */}
          {subTabFacNc !== "HISTORIAL_NETEOS" ? (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="min-w-[850px] lg:min-w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      <th className="py-3 px-4">TIPO DTE</th>
                      <th className="py-3 px-4">FOLIO</th>
                      <th className="py-3 px-4">PROVEEDOR / RAZÓN SOCIAL</th>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={toggleSortVencimiento}
                          title={
                            sortVencimiento === "none"
                              ? "Ordenar por fecha de vencimiento (más atrasado primero)"
                              : sortVencimiento === "asc"
                              ? "Ordenado: más atrasado primero (clic para invertir)"
                              : "Ordenado: más lejano primero (clic para restablecer)"
                          }
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 uppercase tracking-wider transition-colors hover:bg-slate-200/70 hover:text-slate-900",
                            sortVencimiento !== "none" && "bg-orange-50 text-[#E05A10]"
                          )}
                        >
                          <span>EMISIÓN / VENCIMIENTO</span>
                          {sortVencimiento === "asc" ? (
                            <ArrowUp className="h-3.5 w-3.5 shrink-0" />
                          ) : sortVencimiento === "desc" ? (
                            <ArrowDown className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                        </button>
                      </th>
                      <th className="py-3 px-4">ESTADO / DETALLE NETEO</th>
                      <th className="py-3 px-4 text-right">MONTO DTE</th>
                      <th className="py-3 px-4 text-right">SALDO DISPONIBLE / DEUDOR</th>
                      <th className="py-3 px-4 text-center">ACCIONES</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredFacNc.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-400">
                          <FileText className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                          <p className="font-medium text-slate-600">No hay documentos en esta subpestaña de FAC / NC.</p>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Aquí se muestran las Notas de Crédito y Facturas con saldos neteados.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      paginateArray(filteredFacNc, currentPage, GLOBAL_PAGE_SIZE).map((doc) => {
                        const docInfo = getTipoDocLabel(doc.tipo_doc);
                        const isNC = doc.tipo_doc === 61;
                        const saldoNC = doc.saldo_restante_nc !== undefined ? doc.saldo_restante_nc : doc.monto_total;
                        const saldoFactura = getSaldoPendienteFactura(doc);
                        const totalNeteadoDoc = (doc.neteos || []).reduce(
                          (sum, n) => sum + Number(n.monto_neteado || 0),
                          0
                        );
                        const montoNeteadoMostrado =
                          totalNeteadoDoc > 0
                            ? totalNeteadoDoc
                            : Math.max(0, Number(doc.monto_total || 0) - saldoFactura);

                        return (
                          <tr key={doc.id} className="hover:bg-slate-50/80 transition-colors group">
                            {/* 1. Tipo DTE */}
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold border",
                                  isNC
                                    ? "bg-rose-50 text-rose-700 border-rose-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                )}
                              >
                                {docInfo.shortName}
                              </span>
                            </td>

                            {/* 2. Folio */}
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className="font-bold text-slate-900 font-mono">#{doc.folio}</span>
                            </td>

                            {/* 3. Proveedor */}
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-800 line-clamp-1" title={doc.razon_social}>
                                {doc.razon_social}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {formatRutDisplay(doc.rut_proveedor)}
                              </div>
                            </td>

                            {/* 4. Emisión */}
                            <td className="py-3 px-4 whitespace-nowrap text-slate-600">
                              <div>{formatDateCL(doc.fecha_docto)}</div>
                              {doc.fecha_vencimiento && (
                                <div className="text-[11px] text-slate-400">
                                  Venc: {formatDateCL(doc.fecha_vencimiento)}
                                </div>
                              )}
                            </td>

                            {/* 5. Estado / Detalle Neteo */}
                            <td className="py-3 px-4">
                              {isNC ? (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-rose-100 text-rose-800">
                                    Nota de Crédito
                                  </span>
                                  {saldoNC === 0 ? (
                                    <span className="text-[10px] text-slate-400 block">Totalmente aplicada</span>
                                  ) : saldoNC < doc.monto_total ? (
                                    <span className="text-[10px] text-amber-700 block font-medium">
                                      Saldo disponible: {formatCLP(saldoNC)}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-emerald-700 block font-medium">Disponible 100%</span>
                                  )}
                                </div>
                              ) : (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                                    {doc.estado === "NETEO_NC" ? "Neteo Total ($0)" : "Neteo Parcial"}
                                  </span>
                                  {doc.neteos && doc.neteos.length > 0 && (
                                    <div className="text-[10px] text-slate-500">
                                      Aplicada con {doc.neteos.length} NC:{" "}
                                      {doc.neteos.map((n) => `NC #${n.nota_credito_folio}`).join(", ")}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* 6. Monto DTE Original */}
                            <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-medium text-slate-700">
                              {formatCLP(doc.monto_total)}
                            </td>

                            {/* 7. Saldo Disponible (NC) o Deudor Restante (Factura) */}
                            <td className="py-3 px-4 text-right whitespace-nowrap font-mono">
                              {isNC ? (
                                <div>
                                  <span className={cn("font-bold text-xs", saldoNC > 0 ? "text-rose-600" : "text-slate-400")}>
                                    {formatCLP(saldoNC)}
                                  </span>
                                  {saldoNC < doc.monto_total && (
                                    <div className="text-[10px] text-slate-400">
                                      Usado: {formatCLP(doc.monto_total - saldoNC)}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div>
                                  <span className={cn("font-bold text-xs", saldoFactura === 0 ? "text-emerald-600" : "text-amber-700")}>
                                    {formatCLP(saldoFactura)}
                                  </span>
                                  <div className="text-[10px] text-slate-400">
                                    Neteado: -{formatCLP(montoNeteadoMostrado)}
                                  </div>
                                </div>
                              )}
                            </td>

                            {/* 8. Acciones */}
                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {!isNC && (
                                canManage ? (
                                  <div className="flex items-center justify-center gap-1.5">
                                    {saldoFactura > 0 && (
                                      <button
                                        onClick={() => setSelectedFacturaForPago(doc)}
                                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-xs"
                                        title="Registrar pago directo o abono parcial"
                                      >
                                        <Banknote className="h-3 w-3" />
                                        <span>Pagar</span>
                                      </button>
                                    )}
                                    <button
                                      onClick={() => setSelectedFacturaForState(doc)}
                                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-700 hover:text-white bg-slate-100 hover:bg-[#E05A10] border border-slate-300 hover:border-[#E05A10] transition-all shadow-xs"
                                    >
                                      <span>Gestionar</span>
                                      <ChevronRight className="h-3 w-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">
                                    Solo lectura
                                  </span>
                                )
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Footer FAC/NC */}
              <div className="flex flex-col gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between text-xs text-slate-600">
                <div>
                  Total filtrado: <span className="font-bold text-slate-800">{filteredFacNc.length}</span> documentos en FAC / NC
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">Monto Subtotal:</span>
                  <span className="font-bold text-slate-900 text-sm font-mono">{formatCLP(subtotalInfo.total)}</span>
                </div>
              </div>
              <TablePagination
                currentPage={currentPage}
                totalItems={filteredFacNc.length}
                pageSize={GLOBAL_PAGE_SIZE}
                onPageChange={setCurrentPage}
              />
            </div>
          ) : (
            /* Subvista: Historial de Neteos */
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="min-w-[850px] lg:min-w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      <th className="py-3 px-4">FECHA OPERACIÓN</th>
                      <th className="py-3 px-4">FOLIO FACTURA (33)</th>
                      <th className="py-3 px-4">FOLIO NOTA CRÉDITO (61)</th>
                      <th className="py-3 px-4">PROVEEDOR</th>
                      <th className="py-3 px-4 text-right">MONTO NETEADO</th>
                      <th className="py-3 px-4 text-right">SALDO FACTURA RESTANTE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredNeteos.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-400">
                          <History className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                          <p className="font-medium text-slate-600">No se registran operaciones de neteo aún.</p>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Al vincular una factura con una nota de crédito, la trazabilidad aparecerá en esta tabla.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      paginateArray(filteredNeteos, currentPage, GLOBAL_PAGE_SIZE).map((neteo) => (
                        <tr key={neteo.id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-3 px-4 whitespace-nowrap text-slate-600">
                            {formatDateCL(neteo.created_at)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap font-mono font-bold text-slate-900">
                            #{neteo.factura_folio || "—"}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap font-mono font-bold text-rose-700">
                            NC #{neteo.nota_credito_folio || "—"}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800 line-clamp-1">{neteo.razon_social || "—"}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {formatRutDisplay(neteo.rut_proveedor || "")}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-bold text-rose-600">
                            -{formatCLP(neteo.monto_neteado)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-semibold">
                            <span className={neteo.saldo_restante === 0 ? "text-emerald-600" : "text-slate-800"}>
                              {formatCLP(neteo.saldo_restante)}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <TablePagination
                currentPage={currentPage}
                totalItems={filteredNeteos.length}
                pageSize={GLOBAL_PAGE_SIZE}
                onPageChange={setCurrentPage}
              />
            </div>
          )}
        </div>
      )}

      {/* Modal de Importación CSV General SII */}
      <CsvImportComprasModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportSuccess={() => {
          handleRefresh();
        }}
      />

      {/* Modal de Gestión de Estado, Vencimiento y Neteo NC */}
      <CambiarEstadoCompraModal
        isOpen={Boolean(selectedFacturaForState)}
        onClose={() => setSelectedFacturaForState(null)}
        onSuccess={() => {
          handleRefresh();
        }}
        factura={selectedFacturaForState}
        factoringProveedores={factoringProveedores}
        empresasConfirming={empresasConfirming}
        colaboradores={colaboradores}
        catalogoOn={catalogoOn}
        todasLasFacturas={data}
        onOpenCanjeLote={(fac) => setCanjeLoteFacturas([fac])}
      />

      {/* Modal de Canje Agrupado Multi-Factura -> Multi-Cheque */}
      <CanjeChequesLoteModal
        isOpen={Boolean(canjeLoteFacturas && canjeLoteFacturas.length > 0)}
        onClose={() => setCanjeLoteFacturas(null)}
        onSuccess={(result) => {
          if (result && result.facturasActualizadas.length > 0) {
            const updMap = new Map(
              result.facturasActualizadas.map((u) => [u.facturaId, u])
            );
            setData((prev) =>
              prev.map((fac) => {
                const upd = updMap.get(fac.id);
                if (!upd) return fac;
                const tramosFac = result.tramos.filter(
                  (t) => t.factura_id === fac.id
                );
                const chequesMerged = [...(fac.cheques || []), ...tramosFac];
                const totalChequesEmitidos = chequesMerged.reduce(
                  (s, c) => s + Number(c.monto_cheque || 0),
                  0
                );
                if (upd.cubiertaTotal) {
                  return {
                    ...fac,
                    estado: "CHEQUE",
                    modalidad: "CHEQUE",
                    modalidad_pago: "CHEQUE",
                    origen_previo: result.origenPrevio,
                    factoring_id: result.factoringId || fac.factoring_id || null,
                    factoring_nombre:
                      result.factoringNombre || fac.factoring_nombre || null,
                    numero_cheque: upd.numeroCheque,
                    banco_emisor: upd.bancoEmisor,
                    fecha_vencimiento_cheque: upd.fechaVencimientoCheque,
                    fecha_vencimiento: upd.fechaVencimientoCheque,
                    cheques: chequesMerged,
                    total_cheques_emitidos: totalChequesEmitidos,
                  };
                }
                return {
                  ...fac,
                  monto_saldo: upd.saldoRemanente,
                  saldo_pendiente: upd.saldoRemanente,
                  deuda_proveedor: upd.saldoRemanente,
                  cheques: chequesMerged,
                  total_cheques_emitidos: totalChequesEmitidos,
                };
              })
            );
            const cubiertas = result.facturasActualizadas.filter(
              (u) => u.cubiertaTotal
            ).length;
            const totalChequesMonto = result.tramos.reduce(
              (s, t) => s + Number(t.monto_cheque || 0),
              0
            );
            const chequesUnicosCount = new Set(
              result.tramos.map((t) => `${t.numero_cheque}|${t.banco_emisor}|${t.fecha_vencimiento}`)
            ).size;
            if (cubiertas > 0) {
              setKpis((prev) => ({
                ...prev,
                totalDeudaProveedor:
                  result.origenPrevio === "DEUDA_PROVEEDOR"
                    ? Math.max(0, prev.totalDeudaProveedor - totalChequesMonto)
                    : prev.totalDeudaProveedor,
                cantidadDeudaProveedor:
                  result.origenPrevio === "DEUDA_PROVEEDOR"
                    ? Math.max(0, prev.cantidadDeudaProveedor - cubiertas)
                    : prev.cantidadDeudaProveedor,
                totalFactoring:
                  result.origenPrevio === "FACTORING"
                    ? Math.max(0, prev.totalFactoring - totalChequesMonto)
                    : prev.totalFactoring,
                cantidadFactoring:
                  result.origenPrevio === "FACTORING"
                    ? Math.max(0, prev.cantidadFactoring - cubiertas)
                    : prev.cantidadFactoring,
                totalCheque: prev.totalCheque + totalChequesMonto,
                cantidadCheque: prev.cantidadCheque + chequesUnicosCount,
              }));
            }
          }
          setSelectedFacturaIds(new Set());
          setCanjeLoteFacturas(null);
          setCanjeSuccessToast("Canje agrupado registrado exitosamente");
          handleRefresh();
          router.refresh();
        }}
        facturasIniciales={canjeLoteFacturas || []}
        allPendingFacturas={
          activeTab === "FACTORING" ? facturasFactoring : facturasCartera
        }
        getSaldoPendiente={getSaldoPendienteFactura}
        factoringProveedores={factoringProveedores}
      />

      {/* Modal para Ceder Facturas en Lote a Factoring */}
      <CederFactoringLoteModal
        isOpen={Boolean(cederFactoringFacturas && cederFactoringFacturas.length > 0)}
        onClose={() => setCederFactoringFacturas(null)}
        onSuccess={(res) => {
          const idSet = new Set(res.facturaIds);
          setData((prev) =>
            prev.map((fac) =>
              idSet.has(fac.id)
                ? {
                    ...fac,
                    estado: "FACTORING",
                    modalidad: "FACTORING",
                    modalidad_pago: "FACTORING",
                    factoring_id: res.factoringId,
                    factoring_proveedor_id: res.factoringId,
                    factoring_nombre: res.factoringNombre,
                    fecha_vencimiento_factoring: res.fechaVencimientoFactoring,
                    fecha_vencimiento:
                      res.fechaVencimientoFactoring || fac.fecha_vencimiento,
                  }
                : fac
            )
          );
          setSelectedFacturaIds(new Set());
          setCederFactoringFacturas(null);
          setCanjeSuccessToast(
            `${res.facturaIds.length} factura(s) cedida(s) a ${res.factoringNombre}`
          );
          handleRefresh();
          router.refresh();
        }}
        facturas={cederFactoringFacturas || []}
        factoringProveedores={factoringProveedores}
        getSaldoPendiente={getSaldoPendienteFactura}
      />

      {/* Modal para Pagar Cheque Individual */}
      <PagarChequeIndividualModal
        isOpen={Boolean(selectedChequeForPago)}
        onClose={() => setSelectedChequeForPago(null)}
        onSuccess={(info) => {
          setSelectedChequeForPago(null);
          if (info?.numeroCheque) {
            const paidFolio = String(info.numeroCheque).trim();
            const saldadasSet = new Set(info.facturasSaldadasIds || []);
            setData((prev) =>
              prev.map((fac) => {
                const updatedCheques = (fac.cheques || []).map((c) =>
                  String(c.numero_cheque || "").trim() === paidFolio
                    ? { ...c, estado: "COBRADO" as const }
                    : c
                );
                if (saldadasSet.has(fac.id)) {
                  return {
                    ...fac,
                    estado: "PAGADA",
                    monto_saldo: 0,
                    saldo_pendiente: 0,
                    cheques: updatedCheques,
                  };
                }
                return { ...fac, cheques: updatedCheques };
              })
            );
          }
          setCanjeSuccessToast("Pago de cheque registrado exitosamente");
          handleRefresh();
          router.refresh();
        }}
        cheque={selectedChequeForPago}
      />

      {/* Modal de Reversa Segura para Cheques provenientes de Factoring (Solo ADMINISTRADOR) */}
      {isAdmin && chequeAReversar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
          <div className="w-[95vw] max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600 shrink-0">
                <RotateCcw className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Reversar Cheque #{chequeAReversar.numeroCheque}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {chequeAReversar.canjeLoteId
                    ? "Este cheque pertenece a un Canje Agrupado vinculado a Factoring. Se reversará el lote completo de cheques no cobrados."
                    : "Este cheque proviene de una cesión a Factoring."}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
              <div>
                Beneficiario:{" "}
                <strong className="text-purple-800">
                  {chequeAReversar.factoringNombre}
                </strong>
              </div>
              <div>
                Facturas:{" "}
                <strong className="font-mono">
                  {chequeAReversar.facturas.map((f) => `#${f.folio}`).join(", ")}
                </strong>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={reversingChequeKey === chequeAReversar.key}
                onClick={() => {
                  const target = chequeAReversar;
                  setChequeAReversar(null);
                  setReversingChequeKey(target.key);
                  reversarChequeCompraAction({
                    facturaId: target.primaryFacturaId,
                    chequeIds: target.chequeIds,
                    reversarLote: Boolean(target.canjeLoteId),
                    destinoReversa: "FACTORING",
                  })
                    .then((res) => {
                      if (!res.success) {
                        window.alert(res.error || "No se pudo reversar.");
                        return;
                      }
                      setCanjeSuccessToast(
                        `Facturas devueltas a Factoring (${target.factoringNombre})`
                      );
                      handleRefresh();
                      router.refresh();
                    })
                    .finally(() => setReversingChequeKey(null));
                }}
                className="w-full rounded-lg bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white transition-colors"
              >
                Devolver a Factoring ({chequeAReversar.factoringNombre})
              </button>
              <button
                type="button"
                disabled={reversingChequeKey === chequeAReversar.key}
                onClick={() => {
                  const target = chequeAReversar;
                  setChequeAReversar(null);
                  setReversingChequeKey(target.key);
                  reversarChequeCompraAction({
                    facturaId: target.primaryFacturaId,
                    chequeIds: target.chequeIds,
                    reversarLote: Boolean(target.canjeLoteId),
                    destinoReversa: "CARTERA",
                  })
                    .then((res) => {
                      if (!res.success) {
                        window.alert(res.error || "No se pudo reversar.");
                        return;
                      }
                      setCanjeSuccessToast("Facturas devueltas a Cartera (Deuda Proveedor)");
                      handleRefresh();
                      router.refresh();
                    })
                    .finally(() => setReversingChequeKey(null));
                }}
                className="w-full rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700 transition-colors"
              >
                Devolver a Cartera (Deuda Proveedor)
              </button>
              <button
                type="button"
                onClick={() => setChequeAReversar(null)}
                className="w-full rounded-lg px-4 py-1.5 text-xs font-semibold text-slate-500 hover:text-slate-700"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast flotante de confirmación */}
      {canjeSuccessToast && (
        <div
          role="status"
          className="fixed right-4 top-4 z-50 flex items-center gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900 shadow-xl"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{canjeSuccessToast}</span>
          <button
            type="button"
            onClick={() => setCanjeSuccessToast(null)}
            className="ml-1 rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Barra Flotante de Acción Masiva en Cartera y Factoring */}
      {(activeTab === "CARTERA" || activeTab === "FACTORING") &&
        selectedFacturaIds.size > 0 &&
        (() => {
          const sourceList =
            activeTab === "FACTORING" ? facturasFactoring : facturasCartera;
          const selectedList = sourceList.filter((f) =>
            selectedFacturaIds.has(f.id)
          );
          if (selectedList.length === 0) return null;
          const sumaSaldos = selectedList.reduce(
            (s, f) => s + getSaldoPendienteFactura(f),
            0
          );
          const rutsSet = new Set(
            selectedList.map((f) => normalizeRut(f.rut_proveedor))
          );
          const factoringNamesSet = new Set(
            selectedList
              .map(
                (f) =>
                  f.factoring_nombre ||
                  f.empresa_factoring_proveedor?.razon_social ||
                  ""
              )
              .filter(Boolean)
              .map((s) => s.toUpperCase())
          );

          const invalidoCartera = activeTab === "CARTERA" && rutsSet.size > 1;
          const invalidoFactoring =
            activeTab === "FACTORING" &&
            factoringNamesSet.size > 1 &&
            rutsSet.size > 1;
          const isBlocked = invalidoCartera || invalidoFactoring;

          return (
            <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[95vw] max-w-4xl rounded-2xl border border-slate-800 bg-slate-900 text-white px-4 py-3 shadow-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-bold">
                  {selectedList.length} factura
                  {selectedList.length === 1 ? "" : "s"} seleccionada
                  {selectedList.length === 1 ? "" : "s"} — Capital Total:{" "}
                  <span className="font-mono text-amber-300">
                    $ {sumaSaldos.toLocaleString("es-CL")}
                  </span>
                </div>
                {invalidoCartera && (
                  <div className="text-[11px] text-amber-300 font-medium">
                    Selecciona facturas de un mismo proveedor para documentar con cheques en lote
                  </div>
                )}
                {invalidoFactoring && (
                  <div className="text-[11px] text-amber-300 font-medium">
                    Selecciona facturas del mismo Factoring o del mismo proveedor
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedFacturaIds(new Set())}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors"
                >
                  Limpiar selección
                </button>
                <button
                  type="button"
                  disabled={isBlocked}
                  onClick={() => setCanjeLoteFacturas(selectedList)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  {activeTab === "FACTORING"
                    ? `Documentar Factoring con Cheques (${selectedList.length})`
                    : `Documentar con Cheques (${selectedList.length})`}
                </button>
              </div>
            </div>
          );
        })()}

      {/* Modal para Registrar Pago Directo */}
      <RegistrarPagoCompraModal
        isOpen={Boolean(selectedFacturaForPago)}
        onClose={() => setSelectedFacturaForPago(null)}
        onSuccess={() => {
          handleRefresh();
        }}
        factura={selectedFacturaForPago}
      />

      {/* Modal para Prórroga de Cheques */}
      <ProrrogarChequeModal
        isOpen={Boolean(selectedFacturaForProrroga || selectedChequeForProrroga)}
        onClose={() => {
          setSelectedFacturaForProrroga(null);
          setSelectedChequeForProrroga(null);
        }}
        onSuccess={() => {
          setCanjeSuccessToast("Fecha de cobro del cheque prorrogada exitosamente");
          handleRefresh();
          router.refresh();
        }}
        factura={selectedFacturaForProrroga}
        chequeConsolidado={selectedChequeForProrroga}
      />

      {/* Modal Reporte Correo Facturas de Compras Pendientes (Solo ADMINISTRADOR) */}
      {esAdministrador && isReporteCorreoOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-[95vw] sm:w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white rounded-xl shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/60">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded bg-orange-100 text-[#E05A10] flex items-center justify-center">
                  <Mail className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Reporte Ejecutivo por Correo — Compras Pendientes
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Cartera externa vencida / por vencer y resumen por proveedor vía Google Workspace
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsReporteCorreoOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {reporteLoadingConfig ? (
                <div className="flex items-center justify-center py-8 gap-2 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-[#E05A10]" />
                  Cargando configuración...
                </div>
              ) : (
                <>
                  {reporteError && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                      {reporteError}
                    </div>
                  )}

                  {reporteFeedback && (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{reporteFeedback}</span>
                    </div>
                  )}

                  {/* Destinatarios */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Destinatarios del Reporte
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="email"
                        placeholder="ej. finanzas@tensacon.cl"
                        value={reporteNuevoEmail}
                        onChange={(e) => setReporteNuevoEmail(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddReporteEmail();
                          }
                        }}
                        className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E05A10]/20 focus:border-[#E05A10]"
                      />
                      <button
                        type="button"
                        onClick={handleAddReporteEmail}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Agregar
                      </button>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-1.5 min-h-[32px]">
                      {reporteDestinatarios.length === 0 ? (
                        <span className="text-[11px] text-slate-400 italic">
                          No hay correos agregados todavía.
                        </span>
                      ) : (
                        reporteDestinatarios.map((email) => (
                          <span
                            key={email}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-medium"
                          >
                            {email}
                            <button
                              type="button"
                              onClick={() => handleRemoveReporteEmail(email)}
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                              title="Quitar destinatario"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Programación Lunes a Viernes */}
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-800">
                        Envío Automático (Lunes a Viernes)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        De Lunes a Viernes a las 08:30 AM (hora Chile)
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={reporteActivo}
                        onChange={(e) => setReporteActivo(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-[#E05A10] focus:ring-[#E05A10]"
                      />
                      <span className="text-xs font-semibold text-slate-700">
                        {reporteActivo ? "Activo" : "Pausado"}
                      </span>
                    </label>
                  </div>

                  {/* Último envío */}
                  <div className="flex items-center gap-2 text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
                    <Clock className="h-4 w-4 text-slate-400 shrink-0" />
                    <span>
                      Último envío registrado:{" "}
                      <strong className="font-mono text-slate-800">
                        {formatFechaSantiago(reporteUltimoEnvio)}
                      </strong>
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleGuardarConfigReporte}
                disabled={
                  reporteLoadingConfig || reporteSavingConfig || reporteSendingNow
                }
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
              >
                {reporteSavingConfig && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                Guardar Configuración
              </button>

              <button
                type="button"
                onClick={handleEnviarReporteAhora}
                disabled={
                  reporteLoadingConfig || reporteSendingNow || reporteSavingConfig
                }
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#E05A10] hover:bg-[#c94e0d] rounded-lg transition-colors disabled:opacity-50 shadow-sm cursor-pointer"
              >
                {reporteSendingNow ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {reporteSendingNow ? "Enviando..." : "Enviar Reporte Ahora"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
