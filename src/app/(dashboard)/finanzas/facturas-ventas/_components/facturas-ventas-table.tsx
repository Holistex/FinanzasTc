"use client";

import React, { useState, useTransition, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import {
  Search,
  Filter,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ArrowRightLeft,
  Landmark,
  Loader2,
  Banknote,
  CheckCircle2,
  Clock,
  FileDiff,
  Hash,
  AlertTriangle,
  FileText,
  Paperclip,
  Upload,
  ShieldAlert,
  BarChart3,
  CalendarDays,
  X,
} from "lucide-react";
import { EmitidasMesPanel } from "./emitidas-mes-panel";
import { classifyDocumentoTab } from "@/lib/data/facturas-ventas.shared";
import {
  EmpresaFactoringCliente,
  EstadoDeudaTab,
  FacturasVentasFilterParams,
  FacturaVenta,
  MantenedorON,
  PaginatedFacturasResponse,
} from "@/types/database.types";
import {
  getFacturasVentasAction,
  getFacturasVentasResumenAction,
} from "@/actions/facturas-ventas.actions";
import { fetchFacturasVentasBrowser } from "@/lib/supabaseBrowserData";
import {
  calculateDueDateInfo,
  cn,
  formatCLP,
  formatDateCL,
  formatRutDisplay,
  getTipoDocLabel,
  normalizeRut,
} from "@/lib/utils";
import {
  TablePagination,
  GLOBAL_PAGE_SIZE,
  paginateArray,
} from "@/components/ui/TablePagination";
import dynamic from "next/dynamic";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QUERY_KEYS } from "@/lib/prefetch-helpers";
import { AssignOnModal } from "./assign-on-modal";

// Code-splitting y carga diferida (lazy loading) de modales pesados que usan PapaParse y formularios extensos
const CsvImportDropzoneModal = dynamic(
  () => import("./csv-import-dropzone-modal").then((m) => m.CsvImportDropzoneModal),
  { ssr: false }
);
const ImportarVencimientosModal = dynamic(
  () => import("./importar-vencimientos-modal").then((m) => m.ImportarVencimientosModal),
  { ssr: false }
);
const AssignFactoringModal = dynamic(
  () => import("./assign-factoring-modal").then((m) => m.AssignFactoringModal),
  { ssr: false }
);
const RegisterPaymentModal = dynamic(
  () => import("./register-payment-modal").then((m) => m.RegisterPaymentModal),
  { ssr: false }
);
const UploadRespaldoModal = dynamic(
  () => import("./upload-respaldo-modal").then((m) => m.UploadRespaldoModal),
  { ssr: false }
);

interface FacturasVentasTableProps {
  initialResponse: PaginatedFacturasResponse;
  factoringClientes: EmpresaFactoringCliente[];
  catalogoOn?: MantenedorON[];
  isAdmin?: boolean;
  canManage?: boolean;
  allowedTabs?: string[];
}

type VentasViewTab = EstadoDeudaTab | "RESUMEN" | "EMITIDAS_MES";

const VENTAS_TAB_PERM_MAP: Record<VentasViewTab, string> = {
  PENDIENTES: "pendientes",
  PAGADAS: "pagadas",
  FAC_NC: "fac_nc",
  RESUMEN: "resumen",
  EMITIDAS_MES: "emitidas_mes",
};

export function FacturasVentasTable({
  initialResponse,
  factoringClientes,
  catalogoOn = [],
  isAdmin = true,
  canManage = false,
  allowedTabs,
}: FacturasVentasTableProps) {
  const queryClient = useQueryClient();

  // Caché dinámico de TanStack Query con revalidación inmediata al montar y respaldo JWT
  const { data: cachedResponse } = useQuery({
    queryKey: QUERY_KEYS.facturasVentas(1, 30),
    queryFn: async () => {
      const res = await getFacturasVentasAction({ page: 1, pageSize: 30 });
      if (res.data.length > 0) return res;
      const browserRes = await fetchFacturasVentasBrowser();
      return browserRes?.paginated ?? res;
    },
    initialData: initialResponse,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const router = useRouter();
  const [response, setResponse] = useState<PaginatedFacturasResponse>(
    initialResponse.data.length > 0 ? initialResponse : cachedResponse ?? initialResponse
  );

  // Sincronizar estado local inmediatamente cuando cambian initialResponse o cachedResponse (navegación / router.refresh)
  useEffect(() => {
    setResponse(initialResponse);
    queryClient.setQueryData(QUERY_KEYS.facturasVentas(1, 30), initialResponse);
  }, [initialResponse, queryClient]);

  useEffect(() => {
    if (
      cachedResponse &&
      (cachedResponse.data.length > 0 ||
        cachedResponse.pendientesCount > 0 ||
        cachedResponse.pagadasCount > 0)
    ) {
      setResponse(cachedResponse);
    }
  }, [cachedResponse]);
  const [isPending, startTransition] = useTransition();

  // Pestaña activa: 1. PENDIENTES | 2. PAGADAS | 3. FAC_NC | 4. RESUMEN | 5. EMITIDAS_MES
  const initialVentasTab: VentasViewTab =
    (
      ["PENDIENTES", "PAGADAS", "FAC_NC", "RESUMEN", "EMITIDAS_MES"] as VentasViewTab[]
    ).find((t) => !allowedTabs || allowedTabs.includes(VENTAS_TAB_PERM_MAP[t])) ||
    "PENDIENTES";

  const [estadoDeudaTab, setEstadoDeudaTab] =
    useState<EstadoDeudaTab>(
      initialVentasTab === "PAGADAS" || initialVentasTab === "FAC_NC"
        ? initialVentasTab
        : "PENDIENTES"
    );
  const [activeViewTab, setActiveViewTab] =
    useState<VentasViewTab>(initialVentasTab);
  const [emitidasMesCount, setEmitidasMesCount] = useState<number | undefined>(
    undefined
  );

  // Estado y filtros para Pestaña 4: Resumen por Razón Social y caché completo para búsqueda instantánea
  const [allFacturas, setAllFacturas] = useState<FacturaVenta[] | null>(null);
  const [isLoadingAllFacturas, setIsLoadingAllFacturas] = useState<boolean>(true);
  const [resumenFacturas, setResumenFacturas] = useState<FacturaVenta[] | null>(null);
  const [isLoadingResumen, setIsLoadingResumen] = useState(false);

  const refreshAllFacturas = async () => {
    setIsLoadingAllFacturas(true);
    try {
      const all = await getFacturasVentasResumenAction();
      if (all.length > 0) {
        setAllFacturas(all);
        setResumenFacturas(all);
        return;
      }
      const browserRes = await fetchFacturasVentasBrowser();
      if (browserRes) {
        setAllFacturas(browserRes.allFacturas);
        setResumenFacturas(browserRes.allFacturas);
        setResponse(browserRes.paginated);
        queryClient.setQueryData(QUERY_KEYS.facturasVentas(1, 30), browserRes.paginated);
      }
    } catch {
      const browserRes = await fetchFacturasVentasBrowser().catch(() => null);
      if (browserRes) {
        setAllFacturas(browserRes.allFacturas);
        setResumenFacturas(browserRes.allFacturas);
        setResponse(browserRes.paginated);
        queryClient.setQueryData(QUERY_KEYS.facturasVentas(1, 30), browserRes.paginated);
      }
    } finally {
      setIsLoadingAllFacturas(false);
    }
  };

  useEffect(() => {
    refreshAllFacturas();
  }, []);
  const [resumenSearch, setResumenSearch] = useState("");
  const [isRazonDropdownOpen, setIsRazonDropdownOpen] = useState(false);
  const resumenComboboxRef = useRef<HTMLDivElement>(null);
  const [resumenOnFilter, setResumenOnFilter] = useState("TODAS");
  const [resumenPage, setResumenPage] = useState(1);
  const [expandedClienteKey, setExpandedClienteKey] = useState<string | null>(null);

  useEffect(() => {
    setResumenPage(1);
  }, [resumenSearch, resumenOnFilter]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        resumenComboboxRef.current &&
        !resumenComboboxRef.current.contains(event.target as Node)
      ) {
        setIsRazonDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const loadResumenData = async () => {
    setIsLoadingResumen(true);
    try {
      const all = await getFacturasVentasResumenAction();
      setResumenFacturas(all);
    } finally {
      setIsLoadingResumen(false);
    }
  };

  // Filter states
  const [rut, setRut] = useState("");
  const [folio, setFolio] = useState("");
  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");
  const [gestionPago, setGestionPago] =
    useState<FacturasVentasFilterParams["gestionPago"]>("TODOS");
  const [tipoDoc, setTipoDoc] =
    useState<FacturasVentasFilterParams["tipoDoc"]>("TODOS");
  const [pageSize, setPageSize] = useState<number>(30);
  const [selectedOnFilter, setSelectedOnFilter] = useState<string>("TODAS");

  // Lista única y ordenada de ONs asociadas exclusivamente a facturas con deuda pendiente
  const onDisponiblesConDeuda = React.useMemo(() => {
    if (response.onsConDeuda && response.onsConDeuda.length > 0) {
      return response.onsConDeuda;
    }
    const set = new Set<string>();
    response.data?.forEach((f) => {
      const deuda = Math.max(0, Number(f.deuda_cliente ?? f.monto_neto_saldo ?? 0));
      if (deuda > 0 && f.on_proyecto && f.on_proyecto.trim() !== "") {
        set.add(f.on_proyecto.trim());
      }
    });
    return Array.from(set).sort();
  }, [response.onsConDeuda, response.data]);

  // Modales: 1) Cesión Factoring | 2) Registro de Pago | 3) Asignar ON | 4) Carga Respaldo PDF
  const [facturaToAssignFactoring, setFacturaToAssignFactoring] =
    useState<FacturaVenta | null>(null);
  const [facturaToPay, setFacturaToPay] = useState<FacturaVenta | null>(null);
  const [facturaToAssignOn, setFacturaToAssignOn] = useState<FacturaVenta | null>(null);
  const [facturaToUploadPdf, setFacturaToUploadPdf] = useState<FacturaVenta | null>(null);

  const handleOnAssigned = (
    facturaId: string,
    assignedOn: string,
    nuevaFechaVencimiento?: string | null,
    plazoDias?: number
  ) => {
    setResponse((prev) => ({
      ...prev,
      data: prev.data.map((f) =>
        f.id === facturaId
          ? {
              ...f,
              on_proyecto: assignedOn,
              ...(nuevaFechaVencimiento
                ? { fecha_vencimiento: nuevaFechaVencimiento }
                : {}),
              ...(plazoDias ? { plazo_dias: plazoDias } : {}),
            }
          : f
      ),
    }));
    setAllFacturas((prev) =>
      prev
        ? prev.map((f) =>
            f.id === facturaId
              ? {
                  ...f,
                  on_proyecto: assignedOn,
                  ...(nuevaFechaVencimiento
                    ? { fecha_vencimiento: nuevaFechaVencimiento }
                    : {}),
                  ...(plazoDias ? { plazo_dias: plazoDias } : {}),
                }
              : f
          )
        : prev
    );
    queryClient.invalidateQueries({ queryKey: ["facturas_ventas"] });
  };

  const handleRespaldoPdfSuccess = (facturaId: string, urlPdf: string) => {
    setResponse((prev) => ({
      ...prev,
      data: prev.data.map((f) =>
        f.id === facturaId ? { ...f, url_pdf: urlPdf } : f
      ),
    }));
    setAllFacturas((prev) =>
      prev ? prev.map((f) => (f.id === facturaId ? { ...f, url_pdf: urlPdf } : f)) : prev
    );
    setResumenFacturas((prev) =>
      prev
        ? prev.map((f) => (f.id === facturaId ? { ...f, url_pdf: urlPdf } : f))
        : prev
    );
    queryClient.invalidateQueries({ queryKey: ["facturas_ventas"] });
  };

  const handleCesionSuccess = (updatedFactura?: FacturaVenta) => {
    if (updatedFactura) {
      setResponse((prev) => ({
        ...prev,
        data: prev.data.map((f) =>
          f.id === updatedFactura.id
            ? {
                ...f,
                ...updatedFactura,
                empresa_factoring_cliente:
                  updatedFactura.empresa_factoring_cliente ?? null,
              }
            : f
        ),
      }));
      setAllFacturas((prev) =>
        prev
          ? prev.map((f) =>
              f.id === updatedFactura.id
                ? {
                    ...f,
                    ...updatedFactura,
                    empresa_factoring_cliente:
                      updatedFactura.empresa_factoring_cliente ?? null,
                  }
                : f
            )
          : prev
      );
    }
    queryClient.invalidateQueries({ queryKey: ["facturas_ventas"] });
    router.refresh();
  };

  const fetchServerPage = (
    overrideParams?: Partial<FacturasVentasFilterParams>
  ) => {
    const queryParams: FacturasVentasFilterParams = {
      page: overrideParams?.page ?? response.page,
      pageSize: overrideParams?.pageSize ?? pageSize,
      rut: overrideParams?.rut !== undefined ? overrideParams.rut : rut,
      folio: overrideParams?.folio !== undefined ? overrideParams.folio : folio,
      onFilter:
        overrideParams?.onFilter !== undefined
          ? overrideParams.onFilter
          : selectedOnFilter,
      fechaDesde:
        overrideParams?.fechaDesde !== undefined
          ? overrideParams.fechaDesde
          : fechaDesde,
      fechaHasta:
        overrideParams?.fechaHasta !== undefined
          ? overrideParams.fechaHasta
          : fechaHasta,
      gestionPago:
        overrideParams?.gestionPago !== undefined
          ? overrideParams.gestionPago
          : gestionPago,
      tipoDoc:
        overrideParams?.tipoDoc !== undefined
          ? overrideParams.tipoDoc
          : tipoDoc,
      estadoDeuda:
        overrideParams?.estadoDeuda !== undefined
          ? overrideParams.estadoDeuda
          : estadoDeudaTab,
    };

    startTransition(async () => {
      const updatedLibro = await getFacturasVentasAction(queryParams);
      setResponse(updatedLibro);
    });
  };

  const handleSwitchTab = (tab: EstadoDeudaTab | "RESUMEN" | "EMITIDAS_MES") => {
    setActiveViewTab(tab);
    if (tab === "RESUMEN" || tab === "EMITIDAS_MES") {
      if (resumenFacturas === null) {
        loadResumenData();
      }
      return;
    }
    setEstadoDeudaTab(tab);
    setTipoDoc("TODOS");
    fetchServerPage({ page: 1, estadoDeuda: tab, tipoDoc: "TODOS" });
  };

  const resumenRazonesDisponibles = useMemo(() => {
    if (!resumenFacturas) return [];
    const set = new Set<string>();
    for (const f of resumenFacturas) {
      if (f.razon_social && f.razon_social.trim() !== "") {
        set.add(f.razon_social.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "es"));
  }, [resumenFacturas]);

  const normalizeText = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

  const resumenRazonesSugeridas = useMemo(() => {
    const qNorm = normalizeText(resumenSearch.trim());
    if (!qNorm) return resumenRazonesDisponibles;
    return resumenRazonesDisponibles.filter((rs) =>
      normalizeText(rs).includes(qNorm)
    );
  }, [resumenRazonesDisponibles, resumenSearch]);

  const resumenOnsDisponibles = useMemo(() => {
    if (!resumenFacturas) return [];
    const set = new Set<string>();
    for (const f of resumenFacturas) {
      if (f.on_proyecto && f.on_proyecto.trim() !== "") {
        set.add(f.on_proyecto.trim());
      }
    }
    return Array.from(set).sort();
  }, [resumenFacturas]);

  const resumenClientes = useMemo(() => {
    if (!resumenFacturas) return [];

    const qRaw = resumenSearch.trim();
    const qNorm = normalizeText(qRaw);
    const qCleanRut = normalizeRut(qRaw.toLowerCase());

    const filtered = resumenFacturas.filter((f) => {
      if (resumenOnFilter === "SIN_ON") {
        if (f.on_proyecto && f.on_proyecto.trim() !== "") return false;
      } else if (resumenOnFilter !== "TODAS") {
        if ((f.on_proyecto || "").trim() !== resumenOnFilter) return false;
      }

      if (qNorm) {
        const matchRazon = normalizeText(f.razon_social || "").includes(qNorm);
        const matchRut =
          (f.rut_cliente || "").toLowerCase().includes(qNorm) ||
          (qCleanRut.length >= 2 && normalizeRut(f.rut_cliente || "").includes(qCleanRut));
        if (!matchRazon && !matchRut) return false;
      }

      return true;
    });

    const groupMap = new Map<
      string,
      {
        key: string;
        rutCliente: string;
        razonSocial: string;
        docsEmitidos: number;
        sumFacturas: number;
        sumNC: number;
        saldoPendiente: number;
        facturas: FacturaVenta[];
      }
    >();

    for (const f of filtered) {
      const rutNorm = normalizeRut(f.rut_cliente || "");
      const key = rutNorm || (f.razon_social || "").trim().toUpperCase() || f.id;
      const isNC = Number(f.tipo_doc) === 61;
      const monto = Number(f.monto_total || 0);
      const deuda = isNC
        ? 0
        : Math.max(0, Number(f.deuda_cliente ?? f.monto_neto_saldo ?? 0));

      const existing = groupMap.get(key);
      if (!existing) {
        groupMap.set(key, {
          key,
          rutCliente: f.rut_cliente || "",
          razonSocial: (f.razon_social || "SIN RAZÓN SOCIAL").trim(),
          docsEmitidos: isNC ? 0 : 1,
          sumFacturas: isNC ? 0 : monto,
          sumNC: isNC ? monto : 0,
          saldoPendiente: deuda,
          facturas: [f],
        });
      } else {
        if (!isNC) existing.docsEmitidos += 1;
        if (isNC) {
          existing.sumNC += monto;
        } else {
          existing.sumFacturas += monto;
        }
        existing.saldoPendiente += deuda;
        existing.facturas.push(f);
      }
    }

    return Array.from(groupMap.values())
      .map((g) => {
        const totalEmitido = g.sumFacturas - g.sumNC;
        const totalPagado = Math.max(0, totalEmitido - g.saldoPendiente);
        const porcentajeRecaudacion =
          totalEmitido > 0
            ? Math.min(100, Math.max(0, Math.round((totalPagado / totalEmitido) * 100)))
            : g.saldoPendiente === 0
            ? 100
            : 0;
        g.facturas.sort((a, b) => {
          if (a.fecha_docto !== b.fecha_docto) {
            return b.fecha_docto.localeCompare(a.fecha_docto);
          }
          return b.folio - a.folio;
        });
        return {
          ...g,
          totalEmitido,
          totalPagado,
          porcentajeRecaudacion,
        };
      })
      .sort((a, b) => {
        if (b.saldoPendiente !== a.saldoPendiente) {
          return b.saldoPendiente - a.saldoPendiente;
        }
        return b.totalEmitido - a.totalEmitido;
      });
  }, [resumenFacturas, resumenOnFilter, resumenSearch]);

  const resumenTotales = useMemo(() => {
    return resumenClientes.reduce(
      (acc, c) => ({
        docsEmitidos: acc.docsEmitidos + c.docsEmitidos,
        totalEmitido: acc.totalEmitido + c.totalEmitido,
        totalPagado: acc.totalPagado + c.totalPagado,
        saldoPendiente: acc.saldoPendiente + c.saldoPendiente,
      }),
      { docsEmitidos: 0, totalEmitido: 0, totalPagado: 0, saldoPendiente: 0 }
    );
  }, [resumenClientes]);

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    fetchServerPage({ page: 1 });
  };

  const handleResetFilters = () => {
    setRut("");
    setFolio("");
    setSelectedOnFilter("TODAS");
    setFechaDesde("");
    setFechaHasta("");
    setGestionPago("TODOS");
    setTipoDoc("TODOS");
    fetchServerPage({
      page: 1,
      rut: "",
      folio: "",
      onFilter: "TODAS",
      fechaDesde: "",
      fechaHasta: "",
      gestionPago: "TODOS",
      tipoDoc: "TODOS",
    });
  };

  // Filtrado reactivo en memoria sobre el historial completo (o response.data mientras carga)
  const facturasFiltradas = React.useMemo(() => {
    const classifyTab = (f: FacturaVenta): EstadoDeudaTab => {
      if (Number(f.tipo_doc) === 61) return "FAC_NC";
      const deuda =
        f.deuda_cliente !== null && f.deuda_cliente !== undefined
          ? Math.max(0, Number(f.deuda_cliente))
          : Math.max(0, Number(f.monto_neto_saldo ?? f.monto_total ?? 0));
      if (deuda > 0) return "PENDIENTES";
      const hasPagosReales = Boolean(f.pagos_facturas && f.pagos_facturas.length > 0);
      return hasPagosReales ? "PAGADAS" : "FAC_NC";
    };

    const hasSearch = Boolean(rut.trim() || folio.trim());
    const sourceList =
      hasSearch && allFacturas !== null
        ? allFacturas.filter((item) => classifyTab(item) === estadoDeudaTab)
        : response.data;

    return sourceList.filter((item) => {
      if (rut.trim()) {
        const q = rut.toLowerCase().trim();
        const qFolio = q.replace(/\s+/g, "").replace(/^0+/, "");
        const itemFolioClean = String(item.folio || "")
          .trim()
          .replace(/^0+/, "");
        const matchRut = item.rut_cliente?.toLowerCase().includes(q);
        const matchRazon = item.razon_social?.toLowerCase().includes(q);
        const matchFolioEnTexto =
          qFolio.length > 0 && itemFolioClean.includes(qFolio);
        if (!matchRut && !matchRazon && !matchFolioEnTexto) return false;
      }
      if (folio.trim()) {
        const fNorm = folio.trim().replace(/\s+/g, "").replace(/^0+/, "");
        const matchFolioPropio = String(item.folio || "")
          .trim()
          .replace(/^0+/, "")
          .includes(fNorm);
        const matchFolioRef =
          item.folio_docto_ref !== null &&
          item.folio_docto_ref !== undefined &&
          String(item.folio_docto_ref)
            .trim()
            .replace(/^0+/, "")
            .includes(fNorm);
        const matchNcAsociada =
          item.nc_referenciada_folio !== null &&
          item.nc_referenciada_folio !== undefined &&
          String(item.nc_referenciada_folio)
            .trim()
            .replace(/^0+/, "")
            .includes(fNorm);
        if (!matchFolioPropio && !matchFolioRef && !matchNcAsociada) {
          return false;
        }
      }
      if (selectedOnFilter && selectedOnFilter !== "TODAS") {
        if (selectedOnFilter === "SIN_ON") {
          if (item.on_proyecto && item.on_proyecto.trim() !== "") return false;
        } else {
          if (item.on_proyecto !== selectedOnFilter) return false;
        }
      }
      if (fechaDesde && item.fecha_docto < fechaDesde) return false;
      if (fechaHasta && item.fecha_docto > fechaHasta) return false;
      if (gestionPago && gestionPago !== "TODOS" && item.gestion_pago !== gestionPago) return false;
      if (tipoDoc && tipoDoc !== "TODOS" && Number(item.tipo_doc) !== Number(tipoDoc)) return false;
      return true;
    });
  }, [
    allFacturas,
    response.data,
    estadoDeudaTab,
    rut,
    folio,
    selectedOnFilter,
    fechaDesde,
    fechaHasta,
    gestionPago,
    tipoDoc,
  ]);

  // Texto descriptivo del filtro activo
  const filtroTexto = React.useMemo(() => {
    const parts: string[] = [];
    if (rut.trim()) parts.push(rut.trim());
    if (folio.trim()) parts.push(`Folio #${folio.trim()}`);
    if (selectedOnFilter && selectedOnFilter !== "TODAS") {
      parts.push(selectedOnFilter === "SIN_ON" ? "Sin ON" : `ON ${selectedOnFilter}`);
    }
    if (fechaDesde && fechaHasta) parts.push(`${formatDateCL(fechaDesde)} a ${formatDateCL(fechaHasta)}`);
    else if (fechaDesde) parts.push(`Desde ${formatDateCL(fechaDesde)}`);
    else if (fechaHasta) parts.push(`Hasta ${formatDateCL(fechaHasta)}`);
    if (gestionPago && gestionPago !== "TODOS") parts.push(gestionPago === "FACTORING" ? "Factoring" : "Directo");
    if (tipoDoc && tipoDoc !== "TODOS") parts.push(`DTE ${tipoDoc}`);
    return parts.join(" · ");
  }, [rut, folio, selectedOnFilter, fechaDesde, fechaHasta, gestionPago, tipoDoc]);

  // Subtotales dinámicos reactivos sobre facturasFiltradas
  const subtotalMontoTotal = React.useMemo(() => {
    return facturasFiltradas.reduce(
      (acc, curr) => acc + (Number(curr.monto_total) || 0),
      0
    );
  }, [facturasFiltradas]);

  const subtotalDeudaCliente = React.useMemo(() => {
    return facturasFiltradas.reduce((acc, curr) => {
      const deuda = Math.max(
        0,
        Number(
          curr.deuda_cliente !== null && curr.deuda_cliente !== undefined
            ? curr.deuda_cliente
            : curr.monto_neto_saldo ?? 0
        )
      );
      return acc + deuda;
    }, 0);
  }, [facturasFiltradas]);

  return (
    <div className="space-y-3">
      {/* Compact Header & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-base font-bold tracking-tight text-[#0F172A]">
            VENTAS TENSACON
          </h1>
          <span className="text-xs font-semibold text-slate-500">
            · Facturas de Ventas (SII)
          </span>
          <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-orange-50 text-[#E05A10] border border-orange-200">
            {response.totalCount} DTEs en vista
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && (
            <>
              <ImportarVencimientosModal
                onSuccess={() => fetchServerPage({ page: 1 })}
                isAdmin={isAdmin}
              />
              <CsvImportDropzoneModal
                onImportSuccess={() => fetchServerPage({ page: 1 })}
                isAdmin={isAdmin}
              />
            </>
          )}
        </div>
      </div>

      {/* Compact KPI Strip with Tensacon Accent Lines */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-white border border-slate-200 border-l-4 border-l-slate-700 rounded-md px-3 py-2 shadow-sm flex items-center justify-between">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Total Facturado (33)
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-[#0F172A] mt-0.5">
              {formatCLP(response.kpis.totalFacturadoBruto)}
            </div>
          </div>
          <div className="text-right">
            <span className="inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200">
              NC: -{formatCLP(response.kpis.totalNotasCredito)}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 border-l-4 border-l-[#E05A10] rounded-md px-3 py-2 shadow-sm flex items-center justify-between">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Deuda Total Pendiente
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-[#0F172A] mt-0.5">
              {formatCLP(response.kpis.totalSaldoNeto)}
            </div>
          </div>
          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-orange-50 text-[#E05A10] border border-orange-200">
            Por Cobrar
          </span>
        </div>

        <Link
          href="/ventas-tensacon/reportes?tab=deuda_clientes"
          title="Ir a Reportes de Ventas / Deuda Clientes"
          className="bg-white hover:bg-orange-50/30 border border-slate-200 border-l-4 border-l-[#E05A10] rounded-md px-3 py-2 shadow-sm flex items-center justify-between transition-colors"
        >
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Cedido Factoring
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-[#E05A10] mt-0.5">
              {formatCLP(response.kpis.montoEnFactoring)}
            </div>
          </div>
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-50 text-[#E05A10] border border-orange-200">
            Ver Detalle →
          </span>
        </Link>

        <div className="bg-white border border-slate-200 border-l-4 border-l-slate-400 rounded-md px-3 py-2 shadow-sm flex items-center justify-between">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Directo Cliente
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-[#0F172A] mt-0.5">
              {formatCLP(response.kpis.montoDirectoCliente)}
            </div>
          </div>
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#F1F5F9] text-slate-700 border border-slate-200">
            Cartera Propia
          </span>
        </div>
      </div>

      {/* =====================================================================
          PESTAÑAS DE ESTADO DE COBRANZA Y AJUSTES COMERCIALES:
          Pestaña 1: Facturas Pendientes / Deuda (deuda_cliente > 0)
          Pestaña 2: Facturas Pagadas (deuda_cliente == $0 con registros reales en pagos_facturas)
          Pestaña 3: FAC / NC (DTE 61 + Facturas DTE 33 saldadas a $0 por Nota de Crédito sin flujo de caja)
      ===================================================================== */}
      {(() => {
        let pendientesTabCount = response.pendientesCount;
        let pagadasTabCount = response.pagadasCount;
        let facNcTabCount = response.facNcCount ?? 0;

        if (allFacturas !== null) {
          let p = 0;
          let g = 0;
          let fn = 0;
          for (const f of allFacturas) {
            const tab = classifyDocumentoTab(f);
            if (tab === "PENDIENTES") p += 1;
            else if (tab === "PAGADAS") g += 1;
            else fn += 1;
          }
          pendientesTabCount = p;
          pagadasTabCount = g;
          facNcTabCount = fn;
        }

        const allTabs = [
          {
            id: "PENDIENTES" as VentasViewTab,
            label: "Facturas Pendientes / Deuda",
            icon: Clock,
            count: pendientesTabCount,
          },
          {
            id: "PAGADAS" as VentasViewTab,
            label: "Facturas Pagadas",
            icon: CheckCircle2,
            count: pagadasTabCount,
          },
          {
            id: "FAC_NC" as VentasViewTab,
            label: "FAC / NC",
            icon: FileDiff,
            count: facNcTabCount,
          },
          {
            id: "RESUMEN" as VentasViewTab,
            label: "Resumen",
            icon: BarChart3,
            count: resumenFacturas !== null ? resumenClientes.length : undefined,
          },
          {
            id: "EMITIDAS_MES" as VentasViewTab,
            label: "Emitidas del Mes",
            icon: CalendarDays,
            count: emitidasMesCount,
          },
        ].filter(
          (t) => !allowedTabs || allowedTabs.includes(VENTAS_TAB_PERM_MAP[t.id])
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
            ariaLabel="Vistas de agrupación"
            activeTab={activeViewTab}
            onChange={handleSwitchTab}
            tabs={allTabs}
            rightSlot={
              isPending || isLoadingResumen ? (
                <span className="inline-flex items-center gap-1 text-xs text-[#E05A10] font-medium pr-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Sincronizando...
                </span>
              ) : undefined
            }
          />
        );
      })()}

      {/* PESTAÑA 4: RESUMEN POR RAZÓN SOCIAL */}
      {activeViewTab === "RESUMEN" ? (
        <div className="space-y-3">
          {/* Barra de Filtros Dedicada: Razón Social + ON */}
          <div className="bg-white border border-slate-200 rounded-md px-3 py-2 shadow-sm flex flex-wrap items-center gap-2">
            <div ref={resumenComboboxRef} className="relative flex-1 min-w-[260px] max-w-md">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={resumenSearch}
                onChange={(e) => {
                  setResumenSearch(e.target.value);
                  setIsRazonDropdownOpen(true);
                }}
                onFocus={() => setIsRazonDropdownOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setIsRazonDropdownOpen(false);
                }}
                placeholder="Buscar o seleccionar Razón Social o RUT..."
                className="w-full rounded border border-slate-300 bg-[#F8FAFC] pl-7 pr-12 py-1 text-xs text-[#0F172A] placeholder:text-slate-400 focus:bg-white focus:border-[#E05A10] focus:outline-none"
              />
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                {resumenSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setResumenSearch("");
                      setIsRazonDropdownOpen(true);
                    }}
                    title="Limpiar Razón Social"
                    className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsRazonDropdownOpen((prev) => !prev)}
                  title="Mostrar lista de Razones Sociales"
                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      isRazonDropdownOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
              </div>

              {isRazonDropdownOpen && (
                <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-md shadow-lg max-h-60 overflow-y-auto py-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setResumenSearch("");
                      setIsRazonDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 hover:bg-slate-100 flex items-center justify-between ${
                      resumenSearch === ""
                        ? "bg-orange-50 text-[#E05A10] font-semibold"
                        : "text-slate-700 font-medium"
                    }`}
                  >
                    <span>Todas las Razones Sociales</span>
                    <span className="text-[10px] text-slate-400">
                      ({resumenRazonesDisponibles.length})
                    </span>
                  </button>
                  <div className="border-t border-slate-100 my-0.5" />
                  {resumenRazonesSugeridas.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-slate-400 italic">
                      Sin coincidencias exactas — filtrando por texto libre
                    </div>
                  ) : (
                    resumenRazonesSugeridas.map((rs) => (
                      <button
                        key={rs}
                        type="button"
                        onClick={() => {
                          setResumenSearch(rs);
                          setIsRazonDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 hover:bg-orange-50 hover:text-[#E05A10] truncate ${
                          resumenSearch === rs
                            ? "bg-orange-50 text-[#E05A10] font-semibold"
                            : "text-slate-700"
                        }`}
                        title={rs}
                      >
                        {rs}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <select
              value={resumenOnFilter}
              onChange={(e) => setResumenOnFilter(e.target.value)}
              title="Filtrar por Proyecto (ON)"
              className="rounded border border-slate-300 bg-[#F8FAFC] px-2 py-1 text-xs font-semibold text-slate-700 max-w-[240px] focus:bg-white focus:border-[#E05A10] focus:outline-none"
            >
              <option value="TODAS">ON: Todas</option>
              <option value="SIN_ON">⚠️ Sin ON</option>
              {resumenOnsDisponibles.map((codigo) => {
                const matchCatalog = catalogoOn?.find((c) => c.codigo_on === codigo);
                const label = matchCatalog
                  ? `ON ${codigo} - ${matchCatalog.nombre_proyecto}`
                  : `ON ${codigo}`;
                return (
                  <option key={codigo} value={codigo}>
                    {label.length > 34 ? `${label.substring(0, 34)}...` : label}
                  </option>
                );
              })}
            </select>

            <button
              type="button"
              onClick={() => {
                setResumenSearch("");
                setResumenOnFilter("TODAS");
                setIsRazonDropdownOpen(false);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-[#F1F5F9]"
            >
              <RotateCcw className="h-3 w-3" />
              Limpiar
            </button>
          </div>

          {/* Tabla Consolidada de Balance por Razón Social */}
          <div className="bg-white border border-slate-200 rounded-md shadow-sm overflow-hidden w-full">
            <div className="w-full overflow-x-auto">
              <table className="min-w-[820px] lg:min-w-full table-auto text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 text-[10px] font-bold uppercase tracking-wider border-b border-slate-200">
                    <th className="py-2.5 px-3 w-[135px]">RUT Cliente</th>
                    <th className="py-2.5 px-3">Razón Social</th>
                    <th className="py-2.5 px-3 text-center w-[90px]">Docs.</th>
                    <th className="py-2.5 px-3 text-right w-[160px]">Total Emitido</th>
                    <th className="py-2.5 px-3 text-right w-[160px]">Total Pagado</th>
                    <th className="py-2.5 px-3 text-right w-[160px]">Saldo Pendiente</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 text-xs">
                  {isLoadingResumen && resumenFacturas === null ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        <Loader2 className="h-5 w-5 animate-spin text-[#E05A10] mx-auto mb-2" />
                        Calculando balance consolidado por Razón Social...
                      </td>
                    </tr>
                  ) : resumenClientes.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No se encontraron clientes para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    paginateArray(resumenClientes, resumenPage, GLOBAL_PAGE_SIZE).map((cli) => {
                      const isExpanded = expandedClienteKey === cli.key;
                      return (
                        <React.Fragment key={cli.key}>
                          <tr
                            onClick={() =>
                              setExpandedClienteKey(isExpanded ? null : cli.key)
                            }
                            className={cn(
                              "cursor-pointer transition-colors hover:bg-slate-50",
                              isExpanded && "bg-orange-50/40"
                            )}
                          >
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5 text-[#E05A10] shrink-0" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                )}
                                <span>{formatRutDisplay(cli.rutCliente)}</span>
                              </div>
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900 text-xs uppercase">
                                {cli.razonSocial}
                              </div>
                              <div className="flex items-center gap-2 mt-1">
                                <div className="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-500 rounded-full transition-all"
                                    style={{ width: `${cli.porcentajeRecaudacion}%` }}
                                  />
                                </div>
                                <span className="text-[10px] font-mono text-slate-500">
                                  {cli.porcentajeRecaudacion}% recaudado
                                </span>
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <span className="inline-flex items-center justify-center rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-mono font-semibold text-slate-700">
                                {cli.docsEmitidos}
                              </span>
                            </td>

                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-800 whitespace-nowrap">
                              {formatCLP(cli.totalEmitido)}
                            </td>

                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-600 whitespace-nowrap">
                              {formatCLP(cli.totalPagado)}
                            </td>

                            <td
                              className={cn(
                                "py-2.5 px-3 text-right font-mono font-bold whitespace-nowrap",
                                cli.saldoPendiente > 0
                                  ? "text-orange-600"
                                  : "text-emerald-600"
                              )}
                            >
                              {formatCLP(cli.saldoPendiente)}
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={6} className="px-6 py-3">
                                <div className="rounded border border-slate-200 bg-white overflow-hidden">
                                  <table className="w-full text-left text-[11px] border-collapse">
                                    <thead>
                                      <tr className="bg-slate-100 text-slate-600 uppercase text-[10px] font-semibold border-b border-slate-200">
                                        <th className="py-1.5 px-3">Folio / DTE</th>
                                        <th className="py-1.5 px-2 text-center">PDF</th>
                                        <th className="py-1.5 px-3">ON</th>
                                        <th className="py-1.5 px-3">Emisión</th>
                                        <th className="py-1.5 px-3 text-center">Estado</th>
                                        <th className="py-1.5 px-3 text-right">Monto DTE</th>
                                        <th className="py-1.5 px-3 text-right">Saldo</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {cli.facturas.map((doc) => {
                                        const isNC = Number(doc.tipo_doc) === 61;
                                        const saldoDoc = isNC
                                          ? 0
                                          : Math.max(
                                              0,
                                              Number(
                                                doc.deuda_cliente ??
                                                  doc.monto_neto_saldo ??
                                                  0
                                              )
                                            );
                                        return (
                                          <tr key={doc.id} className="hover:bg-slate-50">
                                            <td className="py-1.5 px-3 font-mono font-semibold text-slate-800">
                                              #{doc.folio}{" "}
                                              <span className="text-[10px] font-normal text-slate-500">
                                                ({getTipoDocLabel(doc.tipo_doc).shortName})
                                              </span>
                                            </td>
                                            <td className="py-1.5 px-2 text-center">
                                              {doc.url_pdf ? (
                                                <a
                                                  href={doc.url_pdf}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  onClick={(e) => e.stopPropagation()}
                                                  title="Ver / Descargar PDF"
                                                  className="inline-flex items-center justify-center bg-white border border-emerald-400 text-emerald-600 hover:bg-emerald-50 p-1 rounded-md shadow-sm transition-colors"
                                                >
                                                  <FileText className="h-3.5 w-3.5" />
                                                </a>
                                              ) : canManage ? (
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setFacturaToUploadPdf(doc);
                                                  }}
                                                  title="Sin PDF cargado (clic para subir)"
                                                  className="inline-flex items-center justify-center bg-white border border-red-300 text-red-500 hover:bg-red-50 p-1 rounded-md shadow-sm transition-colors"
                                                >
                                                  <FileText className="h-3.5 w-3.5" />
                                                </button>
                                              ) : (
                                                <span
                                                  title="Sin PDF cargado"
                                                  className="inline-flex items-center justify-center bg-white border border-red-200 text-red-400 p-1 rounded-md opacity-80"
                                                >
                                                  <FileText className="h-3.5 w-3.5" />
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-1.5 px-3 font-mono text-slate-600">
                                              {doc.on_proyecto || "Sin ON"}
                                            </td>
                                            <td className="py-1.5 px-3 font-mono text-slate-600">
                                              {formatDateCL(doc.fecha_docto)}
                                            </td>
                                            <td className="py-1.5 px-3 text-center">
                                              {isNC ? (
                                                <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                                                  NC
                                                </span>
                                              ) : saldoDoc === 0 ? (
                                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                                  Saldada
                                                </span>
                                              ) : (
                                                <span className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200 text-[10px] font-semibold">
                                                  Pendiente
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-1.5 px-3 text-right font-mono text-slate-700">
                                              {isNC
                                                ? `-${formatCLP(doc.monto_total)}`
                                                : formatCLP(doc.monto_total)}
                                            </td>
                                            <td
                                              className={cn(
                                                "py-1.5 px-3 text-right font-mono font-bold",
                                                saldoDoc > 0
                                                  ? "text-orange-600"
                                                  : "text-emerald-600"
                                              )}
                                            >
                                              {formatCLP(saldoDoc)}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
                {resumenClientes.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100 text-slate-900 text-xs font-bold border-t-2 border-slate-300">
                      <td colSpan={2} className="py-2.5 px-3 uppercase tracking-wider">
                        TOTAL GENERAL VISTA FILTRADA ({resumenClientes.length} clientes)
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono">
                        {resumenTotales.docsEmitidos}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {formatCLP(resumenTotales.totalEmitido)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-700">
                        {formatCLP(resumenTotales.totalPagado)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#E05A10]">
                        {formatCLP(resumenTotales.saldoPendiente)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <TablePagination
              currentPage={resumenPage}
              totalItems={resumenClientes.length}
              pageSize={GLOBAL_PAGE_SIZE}
              onPageChange={setResumenPage}
            />
          </div>
        </div>
      ) : activeViewTab === "EMITIDAS_MES" ? (
        <EmitidasMesPanel
          facturas={resumenFacturas}
          isLoading={isLoadingResumen}
          catalogoOn={catalogoOn}
          onCountChange={setEmitidasMesCount}
        />
      ) : (
        <>
      {/* Compact Single-Row Filter Bar */}
      <form
        onSubmit={handleApplyFilters}
        className="bg-white border border-slate-200 rounded-md px-3 py-2 shadow-sm flex flex-wrap items-center gap-2"
      >
        <div className="relative flex-1 min-w-[180px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={rut}
            onChange={(e) => setRut(e.target.value)}
            placeholder="RUT, Razón Social o Folio..."
            className="w-full rounded border border-slate-300 bg-[#F8FAFC] pl-7 pr-2 py-1 text-xs text-[#0F172A] placeholder:text-slate-400 focus:bg-white focus:border-[#E05A10] focus:outline-none"
          />
        </div>

        <input
          type="text"
          value={folio}
          onChange={(e) => setFolio(e.target.value)}
          placeholder="Folio #"
          className="w-24 rounded border border-slate-300 bg-[#F8FAFC] px-2 py-1 text-xs font-mono text-[#0F172A] placeholder:text-slate-400 focus:bg-white focus:border-[#E05A10] focus:outline-none"
        />

        {/* Selector de Filtro por ON Dinámico (Exclusivamente Facturas con Deuda Pendiente) */}
        <select
          value={selectedOnFilter}
          onChange={(e) => {
            const val = e.target.value;
            setSelectedOnFilter(val);
            fetchServerPage({ page: 1, onFilter: val });
          }}
          title="Filtrar por Proyecto (ON)"
          className="rounded border border-slate-300 bg-[#F8FAFC] px-2 py-1 text-xs font-semibold text-slate-700 focus:bg-white focus:border-[#E05A10] focus:outline-none"
        >
          <option value="TODAS">ON: Todas</option>
          <option value="SIN_ON">⚠️ Sin ON</option>
          {onDisponiblesConDeuda.map((codigo) => {
            const matchCatalog = catalogoOn?.find((c) => c.codigo_on === codigo);
            const label = matchCatalog ? `ON ${codigo} - ${matchCatalog.nombre_proyecto}` : `ON ${codigo}`;
            return (
              <option key={codigo} value={codigo}>
                {label.length > 32 ? `${label.substring(0, 32)}...` : label}
              </option>
            );
          })}
        </select>

        <div className="flex items-center gap-1">
          <input
            type="date"
            value={fechaDesde}
            onChange={(e) => setFechaDesde(e.target.value)}
            title="Fecha Emisión Desde"
            className="w-[118px] rounded border border-slate-300 bg-[#F8FAFC] px-1.5 py-1 text-xs font-mono text-slate-700 focus:bg-white focus:border-[#E05A10] focus:outline-none"
          />
          <span className="text-slate-400 text-xs">–</span>
          <input
            type="date"
            value={fechaHasta}
            onChange={(e) => setFechaHasta(e.target.value)}
            title="Fecha Emisión Hasta"
            className="w-[118px] rounded border border-slate-300 bg-[#F8FAFC] px-1.5 py-1 text-xs font-mono text-slate-700 focus:bg-white focus:border-[#E05A10] focus:outline-none"
          />
        </div>

        {estadoDeudaTab === "FAC_NC" && (
          <div className="inline-flex rounded border border-slate-300 bg-[#F1F5F9] p-0.5">
            {(
              [
                { value: "TODOS", label: "Todos" },
                { value: "33", label: "FAC 33" },
                { value: "61", label: "NC 61" },
              ] as const
            ).map((pill) => (
              <button
                key={pill.value}
                type="button"
                onClick={() => {
                  setTipoDoc(pill.value);
                  fetchServerPage({ page: 1, tipoDoc: pill.value });
                }}
                className={cn(
                  "px-2 py-0.5 rounded-[3px] text-[11px] font-semibold transition-colors",
                  tipoDoc === pill.value
                    ? "bg-[#E05A10] text-white shadow-sm"
                    : "text-slate-600 hover:text-[#0F172A]"
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}

        <select
          value={gestionPago}
          onChange={(e) => {
            const nextVal = e.target
              .value as FacturasVentasFilterParams["gestionPago"];
            setGestionPago(nextVal);
            fetchServerPage({ page: 1, gestionPago: nextVal });
          }}
          className="rounded border border-slate-300 bg-[#F8FAFC] px-2 py-1 text-xs text-slate-700 focus:bg-white focus:border-[#E05A10] focus:outline-none"
        >
          <option value="TODOS">Pago: Todos</option>
          <option value="DIRECTO_CLIENTE">Directo Cliente</option>
          <option value="FACTORING">Factoring</option>
        </select>

        <div className="flex items-center gap-1 ml-auto">
          <button
            type="button"
            onClick={handleResetFilters}
            title="Limpiar filtros"
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-[#F1F5F9]"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded bg-[#E05A10] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#C2410C] transition-colors"
          >
            <Filter className="h-3 w-3" />
            Filtrar
          </button>
        </div>
      </form>

      {/* Subtotal Dinámico por Filtros Aplicados */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/90 border border-slate-800 rounded-lg px-4 py-2.5 my-3 text-xs shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-300 uppercase tracking-wider">
            Subtotal Vista Filtrada:
          </span>
          <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 font-mono">
            {facturasFiltradas.length} {facturasFiltradas.length === 1 ? "documento" : "documentos"}
          </span>
          {filtroTexto && (
            <span className="text-slate-400">
              Filtro: <strong className="text-white">"{filtroTexto}"</strong>
            </span>
          )}
        </div>

        <div className="flex items-center gap-6 font-mono text-sm">
          <div className="flex items-center gap-2">
            <span className="text-slate-400 text-xs uppercase font-sans">Monto Total:</span>
            <span className="font-bold text-white">
              $ {subtotalMontoTotal.toLocaleString("es-CL")}
            </span>
          </div>

          <div className="flex items-center gap-2 pl-4 border-l border-slate-700">
            <span className="text-amber-400 text-xs uppercase font-sans font-medium">Deuda Pendiente:</span>
            <span className="font-bold text-amber-300">
              $ {subtotalDeudaCliente.toLocaleString("es-CL")}
            </span>
          </div>
        </div>
      </div>

      {/* High-Density Financial Table (Scroll horizontal en móvil, ancho completo en escritorio) */}
      <div className="bg-white border border-slate-200 rounded-md shadow-sm overflow-hidden">
        <div className="w-full overflow-x-auto">
          <table className="min-w-[850px] lg:min-w-full table-auto text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 text-slate-600 text-[10px] font-bold uppercase tracking-wider border-b border-slate-200">
              <th className="py-2 px-3 w-[135px]">Folio / Documento</th>
              <th className="py-2 px-3 w-[110px]">RUT Cliente</th>
              <th className="py-2 px-3">Razón Social</th>
              <th className="py-2 px-3 w-[165px]">Emisión / Vencimiento</th>
              <th className="py-2 px-3 text-right w-[130px]">Monto Total</th>
              <th className="py-2 px-3 text-right w-[140px]">Deuda Cliente</th>
              <th className="py-2 px-3 text-center w-[100px]">ON</th>
              <th className="py-2 px-3 text-center w-16">PDF</th>
              <th className="py-2 px-3 text-right w-[115px]">Cesión</th>
              <th className="py-2 px-3 text-right w-[85px]">Pagar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80 text-xs">
            {facturasFiltradas.length === 0 ? (
              <tr>
                <td
                  colSpan={10}
                  className="py-8 text-center text-slate-500 text-xs"
                >
                  {(rut.trim() || folio.trim()) && (isPending || isLoadingAllFacturas) ? (
                    <span className="inline-flex items-center gap-2 text-slate-600 font-medium">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E05A10]" />
                      Buscando en historial completo...
                    </span>
                  ) : estadoDeudaTab === "PAGADAS" ? (
                    "No hay facturas pagadas con ingreso real en tesorería (pagos_facturas) bajo los filtros actuales."
                  ) : estadoDeudaTab === "FAC_NC" ? (
                    "No se encontraron Notas de Crédito ni facturas saldadas por neteo comercial."
                  ) : (
                    "No se encontraron facturas con deuda pendiente."
                  )}
                </td>
              </tr>
            ) : (
              facturasFiltradas.map((row) => {
                const docBadge = getTipoDocLabel(row.tipo_doc);
                const isNotaCredito = Number(row.tipo_doc) === 61;
                const deudaActual = Math.max(
                  0,
                  Number(
                    row.deuda_cliente !== null &&
                      row.deuda_cliente !== undefined
                      ? row.deuda_cliente
                      : row.monto_neto_saldo
                  )
                );
                const hasPagosReales = Boolean(
                  row.pagos_facturas && row.pagos_facturas.length > 0
                );
                const isNeteadaTotalPorNC =
                  !isNotaCredito && deudaActual === 0 && !hasPagosReales;
                const hasNettingOrPaymentReduction =
                  !isNotaCredito && deudaActual < row.monto_total;
                const tieneOnValida = Boolean(
                  row.on_proyecto && row.on_proyecto.trim() !== ""
                );
                const tienePdfValido = Boolean(
                  row.url_pdf && row.url_pdf.trim() !== ""
                );
                const puedeGestionar = tieneOnValida && tienePdfValido;

                const getBloqueoTooltip = (accion: "ceder" | "pagar") => {
                  if (puedeGestionar) return "";
                  if (!tieneOnValida && !tienePdfValido) {
                    return "Documento bloqueado: Debe ingresar la ON correspondiente y cargar el respaldo PDF/Imagen antes de operar o ceder esta factura.";
                  }
                  if (!tieneOnValida) {
                    return "Documento bloqueado: Debe ingresar la ON correspondiente antes de operar o ceder esta factura.";
                  }
                  return "Documento bloqueado: Debe cargar el respaldo PDF/Imagen antes de operar o ceder esta factura.";
                };

                const factoringStr = String(
                  row.empresa_factoring_cliente?.razon_social ||
                    row.entidad_factoring ||
                    ""
                ).trim();
                const isFactoring =
                  row.gestion_pago === "FACTORING" ||
                  Boolean(row.factoring_cliente_id) ||
                  (factoringStr.length > 0 &&
                    !["DIRECTO", "DIRECTO CLIENTE"].includes(
                      factoringStr.toUpperCase()
                    ));
                const dueInfo = calculateDueDateInfo(
                  row.fecha_docto,
                  row.fecha_vencimiento
                );
                const ultimoPago = row.pagos_facturas?.[0] || null;

                return (
                  <tr
                    key={row.id}
                    className={cn(
                      "transition-colors hover:bg-[#F1F5F9]/70",
                      isNotaCredito && "bg-rose-50/30",
                      isNeteadaTotalPorNC && "bg-slate-50/70"
                    )}
                  >
                    {/* 1. COLUMNA COMBINADA: FOLIO / DOCUMENTO */}
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="font-mono font-bold text-[#0F172A] leading-tight">
                        #{row.folio}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1">
                        <span
                          className={cn(
                            "inline-flex items-center px-1.5 py-0 rounded text-[10px] font-semibold leading-4 border",
                            docBadge.variant === "emerald"
                              ? "bg-[#F8FAFC] text-[#0F172A] border-emerald-500/60"
                              : "bg-rose-50 text-rose-800 border-rose-200"
                          )}
                          title={docBadge.fullName}
                        >
                          {docBadge.shortName}
                        </span>
                        {row.folio_docto_ref && (
                          <span
                            className="text-[10px] font-mono text-rose-700 font-semibold"
                            title={`Anula / rebaja Factura Folio #${row.folio_docto_ref}`}
                          >
                            →#{row.folio_docto_ref}
                          </span>
                        )}
                        {!isNotaCredito && row.nc_referenciada_folio && (
                          <span
                            className="text-[10px] font-mono text-rose-700 font-semibold"
                            title={`Neteada con Nota de Crédito Folio #${row.nc_referenciada_folio}`}
                          >
                            ←NC #{row.nc_referenciada_folio}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* 2. RUT CLIENTE */}
                    <td className="py-2 px-3 whitespace-nowrap font-mono text-slate-700">
                      {formatRutDisplay(row.rut_cliente)}
                    </td>

                    {/* 3. RAZÓN SOCIAL (Truncado elegante + Tooltip nativo) */}
                    <td className="py-2 px-3">
                      <div
                        className="font-medium text-[#0F172A] truncate max-w-[180px] sm:max-w-[220px] lg:max-w-[270px]"
                        title={row.razon_social}
                      >
                        {row.razon_social}
                      </div>
                    </td>

                    {/* 4. EMISIÓN / VENCIMIENTO (+30 DÍAS) + BADGE SEMÁFORO DE DÍAS FALTANTES */}
                    <td className="py-2 px-3 whitespace-nowrap">
                      {isNotaCredito ? (
                        <div className="flex items-center justify-between gap-2">
                          <div className="leading-tight">
                            <div className="font-mono text-[#0F172A] font-medium">
                              {dueInfo.fechaEmisionCL}
                            </div>
                            {row.folio_docto_ref && (
                              <div className="text-[10px] font-mono text-rose-700 mt-0.5">
                                Ref FAC #{row.folio_docto_ref}
                              </div>
                            )}
                          </div>
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                            DTE 61
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="leading-tight">
                            <div className="font-mono text-[#0F172A] font-medium">
                              {dueInfo.fechaEmisionCL}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                              Venc: {dueInfo.fechaVencimientoCL}
                            </div>
                          </div>

                          {/* Contador de días restantes o indicador Pagada vs Neteada NC */}
                          {deudaActual === 0 ? (
                            hasPagosReales ? (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                                title={
                                  ultimoPago
                                    ? `Pagada en tesorería el ${formatDateCL(
                                        ultimoPago.fecha_pago
                                      )}`
                                    : "Pagada con ingreso real"
                                }
                              >
                                Pagada
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                                title={
                                  row.nc_referenciada_folio
                                    ? `Saldada por Nota de Crédito #${row.nc_referenciada_folio} (sin flujo de caja)`
                                    : "Saldada por Nota de Crédito (sin flujo de caja)"
                                }
                              >
                                Neteo NC
                              </span>
                            )
                          ) : (
                            <span
                              className={cn(
                                "inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border min-w-[38px] text-center",
                                dueInfo.badgeColor === "emerald" &&
                                  "bg-emerald-50 text-emerald-700 border-emerald-200",
                                dueInfo.badgeColor === "amber" &&
                                  "bg-amber-50 text-amber-800 border-amber-300",
                                dueInfo.badgeColor === "rose" &&
                                  "bg-rose-50 text-rose-700 border-rose-200"
                              )}
                              title={
                                dueInfo.diasRestantes > 0
                                  ? `Faltan ${dueInfo.diasRestantes} días para el vencimiento (${dueInfo.fechaVencimientoCL})`
                                  : dueInfo.diasRestantes === 0
                                  ? `Vence hoy (${dueInfo.fechaVencimientoCL})`
                                  : `Vencida hace ${Math.abs(
                                      dueInfo.diasRestantes
                                    )} días (${dueInfo.fechaVencimientoCL})`
                              }
                            >
                              {dueInfo.badgeLabel}
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* 5. MONTO TOTAL */}
                    <td className="py-2 px-3 whitespace-nowrap text-right font-mono tabular-nums">
                      <span
                        className={cn(
                          isNotaCredito
                            ? "text-rose-700 font-semibold"
                            : "text-slate-700"
                        )}
                      >
                        {isNotaCredito
                          ? `-${formatCLP(row.monto_total)}`
                          : formatCLP(row.monto_total)}
                      </span>
                    </td>

                    {/* 6. DEUDA CLIENTE */}
                    <td className="py-2 px-3 whitespace-nowrap text-right font-mono tabular-nums">
                      {isNotaCredito ? (
                        <span className="text-[10px] font-sans text-rose-800 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                          Deducción NC
                        </span>
                      ) : (
                        <div>
                          <div
                            className={cn(
                              "font-bold leading-tight",
                              deudaActual === 0
                                ? hasPagosReales
                                  ? "text-emerald-700"
                                  : "text-slate-600"
                                : hasNettingOrPaymentReduction
                                ? "text-[#E05A10]"
                                : "text-[#0F172A]"
                            )}
                          >
                            {formatCLP(deudaActual)}
                          </div>
                          {hasNettingOrPaymentReduction && (
                            <div
                              className="text-[10px] font-sans text-slate-500 leading-tight mt-0.5"
                              title={`Rebajada/Abonada en ${formatCLP(
                                row.monto_total - deudaActual
                              )}`}
                            >
                              {deudaActual === 0
                                ? hasPagosReales && ultimoPago
                                  ? `Pagada ${formatDateCL(
                                      ultimoPago.fecha_pago
                                    )}`
                                  : row.nc_referenciada_folio
                                  ? `Anulada por NC #${row.nc_referenciada_folio}`
                                  : "Saldada por NC"
                                : `Abono/NC -${formatCLP(
                                    row.monto_total - deudaActual
                                  )}`}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    {/* 7. COLUMNA: ON (ORDEN NÚMERO / PROYECTO - BICOLOR SIN # CON FONDO BLANCO) */}
                    <td className="py-2 px-3 whitespace-nowrap text-center">
                      {isNotaCredito ? (
                        <span className="text-[10px] text-slate-300 font-mono">
                          —
                        </span>
                      ) : tieneOnValida ? (
                        canManage ? (
                          <button
                            type="button"
                            onClick={() => setFacturaToAssignOn(row)}
                            title={`ON ${row.on_proyecto} asignada · Clic para modificar`}
                            className="inline-flex items-center justify-center bg-white border border-emerald-500 text-emerald-600 hover:bg-emerald-50 font-mono font-semibold text-xs px-2.5 py-1 rounded-md transition-colors shadow-sm cursor-pointer"
                          >
                            ON {row.on_proyecto}
                          </button>
                        ) : (
                          <span className="inline-flex items-center justify-center bg-white border border-emerald-500 text-emerald-600 font-mono font-semibold text-xs px-2.5 py-1 rounded-md">
                            ON {row.on_proyecto}
                          </span>
                        )
                      ) : canManage ? (
                        <button
                          type="button"
                          onClick={() => setFacturaToAssignOn(row)}
                          title="Documento sin ON · Clic para asignar y habilitar operaciones"
                          className="inline-flex items-center justify-center bg-white border border-red-400 text-red-500 hover:text-red-600 hover:bg-red-50 font-medium text-xs px-2.5 py-1 rounded-md transition-colors shadow-sm cursor-pointer"
                        >
                          Asignar ON
                        </button>
                      ) : (
                        <span className="inline-flex items-center justify-center bg-slate-50 border border-slate-200 text-slate-400 font-medium text-xs px-2.5 py-1 rounded-md">
                          Sin ON
                        </span>
                      )}
                    </td>

                    {/* 8. COLUMNA: PDF (REEMPLAZA A RESPALDO - ÍCONO BICOLOR ROJO/VERDE CON FONDO BLANCO) */}
                    <td className="py-2 px-2 whitespace-nowrap text-center w-16">
                      {isNotaCredito ? (
                        <span className="text-[10px] text-slate-300 font-mono">
                          —
                        </span>
                      ) : tienePdfValido ? (
                        <a
                          href={row.url_pdf!}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Respaldo disponible: Ver PDF"
                          className="inline-flex items-center justify-center p-1.5 rounded-lg bg-white border border-emerald-400 hover:border-emerald-500 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 transition-colors shadow-sm cursor-pointer"
                        >
                          <FileText className="h-4 w-4" />
                        </a>
                      ) : canManage ? (
                        <button
                          type="button"
                          onClick={() => setFacturaToUploadPdf(row)}
                          title="Pendiente: Subir PDF de la factura"
                          className="inline-flex items-center justify-center p-1.5 rounded-lg bg-white border border-red-300 hover:border-red-400 text-red-500 hover:text-red-600 hover:bg-red-50 transition-colors shadow-sm cursor-pointer"
                        >
                          <FileText className="h-4 w-4" />
                        </button>
                      ) : (
                        <span
                          title="Sin PDF adjunto"
                          className="inline-flex items-center justify-center p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-300"
                        >
                          <FileText className="h-4 w-4" />
                        </span>
                      )}
                    </td>

                    {/* 9. CESIÓN FACTORING */}
                    <td className="py-2 px-3 whitespace-nowrap text-right">
                      {isNotaCredito || isNeteadaTotalPorNC ? (
                        <span className="text-[10px] text-slate-300 font-mono">
                          —
                        </span>
                      ) : !isFactoring &&
                        (row.es_deuda_directa === true ||
                          ["DIRECTO", "DIRECTO CLIENTE"].includes(
                            String(row.tipo_cesion || row.modalidad_cobro || "")
                              .trim()
                              .toUpperCase()
                          )) ? (
                        canManage ? (
                          <button
                            type="button"
                            disabled={!puedeGestionar}
                            onClick={() => {
                              if (puedeGestionar) setFacturaToAssignFactoring(row);
                            }}
                            className={cn(
                              "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold text-xs shadow-2xs transition-colors whitespace-nowrap",
                              !puedeGestionar
                                ? "bg-slate-100 border border-slate-200 text-slate-400 cursor-not-allowed opacity-60"
                                : "bg-blue-50 hover:bg-blue-100 border border-blue-300 text-blue-700 cursor-pointer"
                            )}
                            title={
                              !puedeGestionar
                                ? getBloqueoTooltip("ceder")
                                : "Gestionada como Deuda Directa (clic para modificar)"
                            }
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                            Deuda Directa
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200 text-blue-700 font-semibold text-xs whitespace-nowrap">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                            Deuda Directa
                          </span>
                        )
                      ) : (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isFactoring && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-50 text-[#E05A10] border border-orange-200 max-w-[85px] truncate"
                              title={
                                row.empresa_factoring_cliente
                                  ? `Cedida a: ${
                                      row.empresa_factoring_cliente.razon_social
                                    } (RUT ${formatRutDisplay(
                                      row.empresa_factoring_cliente.rut_cliente
                                    )})`
                                  : "Cedida a Factoring"
                              }
                            >
                              <Landmark className="h-2.5 w-2.5 shrink-0 text-[#E05A10]" />
                              <span className="truncate">
                                {row.empresa_factoring_cliente?.razon_social.split(
                                  " "
                                )[0] || "Factoring"}
                              </span>
                            </span>
                          )}

                          {canManage && (
                            <button
                              type="button"
                              disabled={!puedeGestionar}
                              onClick={() => {
                                if (puedeGestionar) setFacturaToAssignFactoring(row);
                              }}
                                title={
                                  !puedeGestionar
                                    ? getBloqueoTooltip("ceder")
                                    : isFactoring
                                    ? `Factoring activo (${
                                        row.empresa_factoring_cliente
                                          ?.razon_social || "Asignado"
                                      }) · Clic para modificar cesión`
                                    : "Gestionar Cesión a Factoring o Pago Directo"
                                }
                                className={cn(
                                  "inline-flex items-center justify-center transition-colors",
                                  !puedeGestionar
                                    ? isFactoring
                                      ? "h-7 w-7 rounded-md border border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed opacity-50"
                                      : "p-1.5 rounded-lg text-slate-300 cursor-not-allowed opacity-50"
                                    : isFactoring
                                    ? "h-7 w-7 rounded-md border border-orange-300 bg-orange-50 text-[#E05A10] hover:bg-[#E05A10] hover:text-white cursor-pointer"
                                    : "p-1.5 rounded-lg text-slate-400 hover:text-[#E05A10] hover:bg-orange-50 cursor-pointer"
                                )}
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5" />
                              </button>
                          )}
                        </div>
                      )}
                    </td>

                    {/* 10. COLUMNA: PAGAR / ABONAR */}
                    <td className="py-2 px-3 whitespace-nowrap text-right">
                      {isNotaCredito || isNeteadaTotalPorNC ? (
                        <span className="text-[10px] text-slate-300 font-mono">
                          —
                        </span>
                      ) : deudaActual > 0 ? (
                        canManage ? (
                          <button
                            type="button"
                            disabled={!puedeGestionar}
                            onClick={() => {
                              if (puedeGestionar) setFacturaToPay(row);
                            }}
                            title={
                              !puedeGestionar
                                ? getBloqueoTooltip("pagar")
                                : `Registrar Pago o Abono para Factura #${row.folio}`
                            }
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors shadow-sm",
                              !puedeGestionar
                                ? "bg-slate-200 text-slate-400 cursor-not-allowed opacity-60"
                                : "bg-[#E05A10] text-white hover:bg-[#C2410C]"
                            )}
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            Pagar
                          </button>
                        ) : (
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-400">
                            Pendiente
                          </span>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => setFacturaToPay(row)}
                          title="Ver comprobante / historial de pago"
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Ver
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          </table>
        </div>

        {/* Compact Server-Side Pagination Footer */}
        <div className="px-3 py-2 bg-[#F8FAFC] border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <span>
              Página <strong className="text-[#0F172A]">{response.page}</strong>{" "}
              de{" "}
              <strong className="text-[#0F172A]">{response.totalPages}</strong>{" "}
              ·{" "}
              <span className="font-mono">{response.totalCount} registros</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-500">Filas:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  const nextSize = Number(e.target.value);
                  setPageSize(nextSize);
                  fetchServerPage({ page: 1, pageSize: nextSize });
                }}
                className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs font-mono"
              >
                <option value={15}>15</option>
                <option value={30}>30</option>
                <option value={50}>50</option>
              </select>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={response.page <= 1 || isPending}
                onClick={() => fetchServerPage({ page: response.page - 1 })}
                className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-[#F1F5F9] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Ant.
              </button>
              <button
                type="button"
                disabled={response.page >= response.totalPages || isPending}
                onClick={() => fetchServerPage({ page: response.page + 1 })}
                className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-[#F1F5F9] disabled:opacity-40"
              >
                Sig.
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
        </>
      )}

      {/* Modal de Cesión de Factura / Selección de Factoring */}
      <AssignFactoringModal
        factura={facturaToAssignFactoring}
        factoringClientes={factoringClientes}
        onClose={() => setFacturaToAssignFactoring(null)}
        onSuccess={handleCesionSuccess}
      />

      {/* Modal de Registro de Pago / Abono */}
      <RegisterPaymentModal
        factura={facturaToPay}
        onClose={() => setFacturaToPay(null)}
        onSuccess={() => fetchServerPage()}
      />

      {/* Modal de Asignación de ON */}
      {facturaToAssignOn && (
        <AssignOnModal
          factura={facturaToAssignOn}
          catalogoOn={catalogoOn}
          esAdmin={isAdmin}
          onClose={() => setFacturaToAssignOn(null)}
          onSuccess={handleOnAssigned}
        />
      )}

      {/* Modal de Carga de Respaldo PDF */}
      {facturaToUploadPdf && (
        <UploadRespaldoModal
          factura={facturaToUploadPdf}
          onClose={() => setFacturaToUploadPdf(null)}
          onSuccess={handleRespaldoPdfSuccess}
        />
      )}
    </div>
  );
}
