"use client";

import React, { useState, useMemo, useTransition, useEffect } from "react";
import { fetchCartolasTesoreriaBrowser } from "@/lib/supabaseBrowserData";
import {
  Calendar,
  Clock,
  Building2,
  Search,
  RotateCcw,
  TrendingDown,
  Award,
  Hash,
  X,
  Layers,
  Banknote,
  FileDown,
} from "lucide-react";
import {
  CartolaLinea,
  MantenedorBanco,
  MantenedorTipoPago,
} from "@/types/database.types";
import {
  CartolasTesoreriaResponse,
  getCartolasBancariasAction,
} from "@/actions/tesoreria.actions";
import { cn, formatCLP } from "@/lib/utils";

interface PagosTesoreriaClientProps {
  initialData: CartolasTesoreriaResponse;
  bancos?: MantenedorBanco[];
}

export interface SemanaPago {
  id: string;        // Ej: "2026-12-04" (fecha del viernes inicio)
  label: string;     // Ej: "04/12 al 10/12"
  inicioStr: string; // Ej: "2026-12-04"
  finStr: string;    // Ej: "2026-12-10"
}

export type SemanaPeriodo = SemanaPago;
export type SemanaMesInfo = SemanaPago;

interface MonthOption {
  key: string; // "YYYY-MM"
  year: number;
  month: number; // 1-12
  label: string; // "Octubre 2026"
}

const NOMBRES_MESES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

// Normaliza cualquier fecha a string estricto "YYYY-MM-DD" sin usar new Date() (evita desfase UTC)
function normalizarFechaISO(raw: unknown): string {
  const str = String(raw || "").trim();
  if (!str) return "";

  const matchDMY = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (matchDMY) {
    return `${matchDMY[3]}-${matchDMY[2].padStart(2, "0")}-${matchDMY[1].padStart(2, "0")}`;
  }

  return str.slice(0, 10);
}

export function generarSemanasPagoMes(anio: number, mes: number): SemanaPago[] {
  const pad = (n: number) => String(n).padStart(2, "0");
  const toISO = (d: Date) =>
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const toDDMM = (d: Date) =>
    `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}`;

  // 1. Partir desde el día 1 del mes seleccionado
  const primerDiaMes = new Date(Date.UTC(anio, mes - 1, 1));
  // getUTCDay(): 0=Dom, 1=Lun, 2=Mar, 3=Mié, 4=Jue, 5=Vie, 6=Sáb
  const diaSemana = primerDiaMes.getUTCDay();

  // Retroceder al Viernes que contiene el día 1 del mes (offset 0 si ya es Viernes)
  const diasDesdeViernes = (diaSemana + 2) % 7;
  let cursorViernes = new Date(Date.UTC(anio, mes - 1, 1 - diasDesdeViernes));

  const semanas: SemanaPago[] = [];

  while (true) {
    const finJueves = new Date(
      Date.UTC(
        cursorViernes.getUTCFullYear(),
        cursorViernes.getUTCMonth(),
        cursorViernes.getUTCDate() + 6
      )
    );

    // Criterio de pertenencia: la semana pertenece al mes si su Jueves de cierre
    // cae dentro del mes (garantiza continuidad exacta sin huecos ni solapamientos)
    const juevesMes = finJueves.getUTCMonth() + 1;
    const juevesAnio = finJueves.getUTCFullYear();

    if (juevesAnio > anio || (juevesAnio === anio && juevesMes > mes)) {
      break;
    }

    if (juevesAnio === anio && juevesMes === mes) {
      const inicioStr = toISO(cursorViernes);
      const finStr = toISO(finJueves);
      semanas.push({
        id: inicioStr,
        label: `${toDDMM(cursorViernes)} al ${toDDMM(finJueves)}`,
        inicioStr,
        finStr,
      });
    }

    // Avanzar al siguiente Viernes (+7 días)
    cursorViernes = new Date(
      Date.UTC(
        cursorViernes.getUTCFullYear(),
        cursorViernes.getUTCMonth(),
        cursorViernes.getUTCDate() + 7
      )
    );
  }

  return semanas;
}

export function PagosTesoreriaClient({
  initialData,
  bancos = [],
}: PagosTesoreriaClientProps) {
  const [lineas, setLineas] = useState<CartolaLinea[]>(initialData.lineas);
  const [tiposPago, setTiposPago] = useState<MantenedorTipoPago[]>(
    initialData.tiposPago
  );
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setLineas(initialData.lineas);
    setTiposPago(initialData.tiposPago);
  }, [initialData]);

  useEffect(() => {
    if (initialData.lineas.length > 0) return;
    let active = true;
    (async () => {
      try {
        const browserData = await fetchCartolasTesoreriaBrowser();
        if (browserData && active) {
          setLineas(browserData.lineas);
          if (browserData.tiposPago.length > 0) {
            setTiposPago(browserData.tiposPago);
          }
          const fechas = browserData.lineas
            .map((l) => normalizarFechaISO(l.fecha))
            .filter(Boolean)
            .sort();
          const ultima = fechas[fechas.length - 1];
          if (ultima && ultima.length >= 7) {
            setSelectedMonth(ultima.slice(0, 7));
          }
        }
      } catch {
        // Silencioso
      }
    })();
    return () => {
      active = false;
    };
  }, [initialData.lineas.length]);

  // Filtros Superiores
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    // Si hay líneas, tomar el mes del movimiento más reciente o el mes actual
    if (initialData.lineas.length > 0) {
      const fechas = initialData.lineas
        .map((l) => normalizarFechaISO(l.fecha))
        .filter(Boolean)
        .sort();
      const ultima = fechas[fechas.length - 1];
      if (ultima && ultima.length >= 7) {
        return ultima.slice(0, 7); // "YYYY-MM"
      }
    }
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  });

  // Selector de Semana: "TODAS" o el id unívoco estricto de la semana (ej: "sem-1", "sem-2")
  const [selectedSemanaId, setSelectedSemanaId] = useState<string>("TODAS");
  const [selectedBanco, setSelectedBanco] = useState<string>("TODOS");
  const [searchTerm, setSearchTerm] = useState<string>("");

  const tiposMap = useMemo(
    () => new Map(tiposPago.map((t) => [t.id, t])),
    [tiposPago]
  );

  // Lista de meses disponibles para el selector a partir de los datos o rango actual
  const mesesDisponibles = useMemo<MonthOption[]>(() => {
    const setMeses = new Set<string>();

    lineas.forEach((l) => {
      const fechaStr = normalizarFechaISO(l.fecha);
      if (fechaStr.length >= 7) {
        setMeses.add(fechaStr.slice(0, 7));
      }
    });

    const now = new Date();
    const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    setMeses.add(cur);

    const sorted = Array.from(setMeses).sort((a, b) => b.localeCompare(a));
    return sorted.map((key) => {
      const [yStr, mStr] = key.split("-");
      const year = parseInt(yStr, 10);
      const month = parseInt(mStr, 10);
      return {
        key,
        year,
        month,
        label: `${NOMBRES_MESES[month - 1]} ${year}`,
      };
    });
  }, [lineas]);

  // Semanas dinámicas generadas para el mes seleccionado
  const semanasDelMes = useMemo(() => {
    const [yStr, mStr] = selectedMonth.split("-");
    const year = parseInt(yStr, 10) || new Date().getFullYear();
    const month = parseInt(mStr, 10) || new Date().getMonth() + 1;
    return generarSemanasPagoMes(year, month);
  }, [selectedMonth]);

  // Movimientos bancarios clasificados (considera giro o abono cuando giro === 0)
  const lineasEgresosClasificados = useMemo(() => {
    return lineas.filter((l) => {
      if (!l.tipo_pago_id) return false;
      if (selectedBanco !== "TODOS" && l.banco !== selectedBanco) return false;
      const giro = Math.abs(Number(l.giro || 0));
      const abono = Math.abs(Number(l.abono || 0));
      return (giro > 0 ? giro : abono) > 0;
    });
  }, [lineas, selectedBanco]);

  // Objeto de la semana activa si se seleccionó una en particular por comparación unívoca estricta de id
  const activeSemanaObj = useMemo(() => {
    if (selectedSemanaId === "TODAS") return null;
    return semanasDelMes.find((s) => s.id === selectedSemanaId) || null;
  }, [selectedSemanaId, semanasDelMes]);

  // CONSTRUCCIÓN DE LA MATRIZ PIVOT TABLE
  const { matrizFilas, totalesSemanales, granTotalMes, topCategoria } = useMemo(() => {
    const categoriasSet = new Set<string>();

    tiposPago.forEach((tp) => {
      if (tp.activo !== false) {
        categoriasSet.add(tp.nombre.toUpperCase());
      }
    });

    lineasEgresosClasificados.forEach((l) => {
      const nombre =
        l.tipo_pago?.nombre ||
        (l.tipo_pago_id ? tiposMap.get(l.tipo_pago_id)?.nombre : null);
      if (nombre) {
        categoriasSet.add(nombre.toUpperCase());
      }
    });

    const matriz: Record<
      string,
      { semanas: Record<string, number>; totalCategoria: number }
    > = {};

    categoriasSet.forEach((cat) => {
      matriz[cat] = {
        semanas: {},
        totalCategoria: 0,
      };
      semanasDelMes.forEach((sem) => {
        matriz[cat].semanas[sem.id] = 0;
      });
    });

    lineasEgresosClasificados.forEach((l) => {
      const cat = (
        l.tipo_pago?.nombre ||
        (l.tipo_pago_id ? tiposMap.get(l.tipo_pago_id)?.nombre : null) ||
        ""
      ).toUpperCase();

      if (!cat || !matriz[cat]) return;

      const giro = Math.abs(Number(l.giro || 0));
      const abono = Math.abs(Number(l.abono || 0));
      const monto = giro > 0 ? giro : abono;
      if (monto <= 0) return;

      // Asignar a la semana correspondiente usando comparación estricta de string YYYY-MM-DD
      const fechaStr = normalizarFechaISO(l.fecha);
      const semanaMatch = semanasDelMes.find(
        (sem) => fechaStr >= sem.inicioStr && fechaStr <= sem.finStr
      );

      if (semanaMatch) {
        matriz[cat].semanas[semanaMatch.id] =
          (matriz[cat].semanas[semanaMatch.id] || 0) + monto;
        matriz[cat].totalCategoria += monto;
      }
    });

    const totalesSem: Record<string, number> = {};
    semanasDelMes.forEach((sem) => {
      totalesSem[sem.id] = 0;
    });

    let granTotal = 0;
    Object.values(matriz).forEach((data) => {
      semanasDelMes.forEach((sem) => {
        totalesSem[sem.id] += data.semanas[sem.id] || 0;
      });
      granTotal += data.totalCategoria;
    });

    const filas = Array.from(categoriasSet)
      .map((cat) => ({
        categoria: cat,
        semanas: matriz[cat].semanas,
        totalCategoria: matriz[cat].totalCategoria,
      }))
      .sort((a, b) => {
        if (b.totalCategoria !== a.totalCategoria) {
          return b.totalCategoria - a.totalCategoria;
        }
        return a.categoria.localeCompare(b.categoria, "es");
      });

    const top = filas.find((f) => f.totalCategoria > 0) || null;

    return {
      matrizFilas: filas,
      totalesSemanales: totalesSem,
      granTotalMes: granTotal,
      topCategoria: top,
    };
  }, [tiposPago, lineasEgresosClasificados, semanasDelMes, tiposMap]);

  // Filtrado de filas por buscador de texto
  const filasFiltradas = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return matrizFilas;
    return matrizFilas.filter((f) => f.categoria.toLowerCase().includes(q));
  }, [matrizFilas, searchTerm]);

  // KPI Dinámico: Total egresos según si hay una semana elegida o el consolidado mensual
  const totalEgresosPeriodo = useMemo(() => {
    if (activeSemanaObj) {
      return totalesSemanales[activeSemanaObj.id] || 0;
    }
    return granTotalMes;
  }, [activeSemanaObj, totalesSemanales, granTotalMes]);

  // Recuento de movimientos del mes o de la semana elegida
  const movimientosPeriodoCount = useMemo(() => {
    if (semanasDelMes.length === 0) return 0;

    if (activeSemanaObj) {
      return lineasEgresosClasificados.filter((l) => {
        const fechaStr = normalizarFechaISO(l.fecha);
        return fechaStr >= activeSemanaObj.inicioStr && fechaStr <= activeSemanaObj.finStr;
      }).length;
    }

    const minFecha = semanasDelMes[0].inicioStr;
    const maxFecha = semanasDelMes[semanasDelMes.length - 1].finStr;
    return lineasEgresosClasificados.filter((l) => {
      const fechaStr = normalizarFechaISO(l.fecha);
      return fechaStr >= minFecha && fechaStr <= maxFecha;
    }).length;
  }, [lineasEgresosClasificados, semanasDelMes, activeSemanaObj]);

  const handleRefresh = () => {
    startTransition(async () => {
      const fresh = await getCartolasBancariasAction();
      setLineas(fresh.lineas);
      setTiposPago(fresh.tiposPago);
    });
  };

  const handleExportarPagosUltimas4SemanasPDF = async () => {
    const { exportPagosUltimas4SemanasToPdf } = await import(
      "@/lib/pdf/pagos-ultimas-4-semanas-pdf"
    );
    exportPagosUltimas4SemanasToPdf({
      lineas,
      tiposPago,
      selectedBanco,
    });
  };

  const mesLabelActual =
    mesesDisponibles.find((m) => m.key === selectedMonth)?.label ||
    selectedMonth;

  return (
    <div className="bg-[#F8FAFC] min-h-screen space-y-5">
      {/* 1. ENCABEZADO EJECUTIVO (Esquina superior derecha limpia sin botones) */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-[#0B1528] flex items-center justify-center text-white shadow-sm">
            <Layers className="h-5 w-5 text-[#E05A10]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-black text-xl text-slate-900 tracking-tight uppercase">
                PAGOS: MATRIZ ANALÍTICA SEMANAL
              </h1>
              <span className="bg-orange-50 border border-orange-200 text-orange-600 text-xs font-semibold px-2.5 py-0.5 rounded-md">
                Pivot Table Egresos
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Consolidación comparativa de egresos bancarios clasificados por concepto semana tras semana
            </p>
          </div>
        </div>

        {/* Botón Exportar PDF (Últimas 4 Semanas) en esquina superior derecha */}
        <button
          type="button"
          onClick={handleExportarPagosUltimas4SemanasPDF}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#E05A10] hover:bg-[#c84e0c] text-white font-semibold text-xs shadow-sm transition-colors cursor-pointer shrink-0"
        >
          <FileDown className="w-4 h-4" />
          Exportar PDF (Últimas 4 Semanas)
        </button>
      </div>

      {/* 2. MÉTRICAS SUPERIORES KPI */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {/* KPI 1: TOTAL EGRESOS DEL PERÍODO (Recalcula según semana seleccionada o mes) */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              {activeSemanaObj
                ? `TOTAL EGRESOS (${activeSemanaObj.label})`
                : "TOTAL EGRESOS DEL PERÍODO"}
            </span>
            <div className="h-7 w-7 rounded-lg bg-rose-50 border border-rose-100 flex items-center justify-center">
              <TrendingDown className="h-4 w-4 text-rose-600" />
            </div>
          </div>
          <span className="text-2xl font-black text-slate-900 font-mono mt-2">
            {formatCLP(totalEgresosPeriodo)}
          </span>
          <span className="text-[11px] text-slate-400 mt-1">
            {activeSemanaObj
              ? `Sumatoria de giros exclusivamente del período ${activeSemanaObj.label}`
              : `Suma acumulada de todas las semanas en ${mesLabelActual}`}
          </span>
        </div>

        {/* KPI 2: CATEGORÍA PRINCIPAL */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              CATEGORÍA PRINCIPAL
            </span>
            <div className="h-7 w-7 rounded-lg bg-orange-50 border border-orange-100 flex items-center justify-center">
              <Award className="h-4 w-4 text-[#E05A10]" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-lg font-black text-slate-900 truncate">
              {topCategoria ? topCategoria.categoria : "—"}
            </span>
            {topCategoria && topCategoria.totalCategoria > 0 && (
              <span className="text-xs font-mono font-bold text-[#E05A10] shrink-0">
                {formatCLP(topCategoria.totalCategoria)}
              </span>
            )}
          </div>
          <span className="text-[11px] text-slate-400 mt-1">
            Concepto con mayor volumen de egreso en el mes
          </span>
        </div>

        {/* KPI 3: N° MOVIMIENTOS Y ENFOQUE */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              {activeSemanaObj ? "ENFOQUE SEMANAL" : "SEMANAS & MOVIMIENTOS"}
            </span>
            <div className="h-7 w-7 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center">
              <Hash className="h-4 w-4 text-slate-700" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900 font-mono">
              {activeSemanaObj ? activeSemanaObj.label : semanasDelMes.length}
            </span>
            <span className="text-xs font-bold text-slate-400">
              {activeSemanaObj
                ? `— ${movimientosPeriodoCount} giros en este rango`
                : `semanas / ${movimientosPeriodoCount} giros clasificados`}
            </span>
          </div>
          <span className="text-[11px] text-slate-400 mt-1">
            {activeSemanaObj
              ? `Rango auditado: ${activeSemanaObj.inicioStr} al ${activeSemanaObj.finStr}`
              : `Período analítico seleccionado: ${mesLabelActual}`}
          </span>
        </div>
      </div>

      {/* 3. FILTROS Y CONTROLES SUPERIORES */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          {/* Selector 1: Mes de Análisis */}
          <div className="flex items-center gap-2 min-w-[210px]">
            <Calendar className="h-4 w-4 text-[#E05A10] shrink-0" />
            <div className="flex flex-col flex-1">
              <span className="text-[9px] font-bold uppercase text-slate-400 leading-none mb-1">
                Mes de Análisis
              </span>
              <select
                value={selectedMonth}
                onChange={(e) => {
                  setSelectedMonth(e.target.value);
                  setSelectedSemanaId("TODAS"); // Reset de semana al cambiar mes
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 focus:border-[#E05A10] focus:outline-none"
              >
                {mesesDisponibles.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Selector 2: Semana (Inmediatamente al lado de Mes) */}
          <div className="flex items-center gap-2 min-w-[240px]">
            <Clock className="h-4 w-4 text-[#E05A10] shrink-0" />
            <div className="flex flex-col flex-1">
              <span className="text-[9px] font-bold uppercase text-slate-400 leading-none mb-1">
                Semana
              </span>
              <select
                value={selectedSemanaId}
                onChange={(e) => setSelectedSemanaId(e.target.value)}
                className={cn(
                  "w-full rounded-lg border px-3 py-1.5 text-xs font-bold focus:border-[#E05A10] focus:outline-none transition-colors",
                  selectedSemanaId !== "TODAS"
                    ? "border-[#E05A10] bg-orange-50/50 text-[#E05A10]"
                    : "border-slate-300 bg-white text-slate-900"
                )}
              >
                <option value="TODAS">Todas las Semanas (Consolidado Mensual)</option>
                {semanasDelMes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Selector 3: Banco Emisor */}
          <div className="flex items-center gap-2 shrink-0">
            <Building2 className="h-4 w-4 text-slate-400 shrink-0" />
            <div className="flex flex-col">
              <span className="text-[9px] font-bold uppercase text-slate-400 leading-none mb-1">
                Banco Emisor
              </span>
              <select
                value={selectedBanco}
                onChange={(e) => setSelectedBanco(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 focus:border-[#E05A10] focus:outline-none"
              >
                <option value="TODOS">Todos los Bancos</option>
                {bancos.length > 0 ? (
                  bancos.map((b) => (
                    <option key={b.id} value={b.nombre}>
                      {b.nombre}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="Banco Itaú">Banco Itaú</option>
                    <option value="Banco Santander">Banco Santander</option>
                  </>
                )}
              </select>
            </div>
          </div>

          {/* Buscador de Clasificación */}
          <div className="relative flex-1 min-w-[200px]">
            <span className="text-[9px] font-bold uppercase text-slate-400 leading-none mb-1 block">
              Filtrar por Concepto
            </span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar clasificación..."
                className="w-full rounded-lg border border-slate-300 bg-[#F8FAFC] pl-8 pr-8 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#E05A10] focus:outline-none transition-colors"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Refrescar */}
          <div className="flex items-end shrink-0 pt-3 lg:pt-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isPending}
              className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
              title="Actualizar datos"
            >
              <RotateCcw
                className={cn("h-4 w-4", isPending && "animate-spin text-[#E05A10]")}
              />
            </button>
          </div>
        </div>
      </div>

      {/* 4. TABLA PRINCIPAL: MATRIZ ANALÍTICA PIVOT TABLE */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-[850px] lg:min-w-full text-left border-collapse">
            <thead>
              <tr>
                {/* Columna 1: Clasificación (Fijada a la izquierda con ancho cómodo) */}
                <th className="py-3.5 px-4 whitespace-nowrap min-w-[220px] text-slate-800 font-extrabold text-xs uppercase tracking-wider bg-slate-100/80 border-b border-slate-200">
                  1. CLASIFICACIÓN
                </th>

                {/* Columnas Dinámicas por Semana (Encabezado con rango de fechas sin la palabra "Semana") */}
                {semanasDelMes.map((sem) => {
                  // Comparación ESTRICTA de igualdad por id único
                  const isHighlighted = selectedSemanaId !== "TODAS" && selectedSemanaId === sem.id;
                  return (
                    <th
                      key={sem.id}
                      className={cn(
                        "py-3.5 px-4 text-right text-xs font-bold uppercase tracking-wider border-b transition-colors whitespace-nowrap font-mono",
                        isHighlighted
                          ? "bg-[#E05A10] text-white border-[#E05A10]"
                          : "bg-slate-100/80 text-slate-700 border-slate-200"
                      )}
                    >
                      {sem.label}
                    </th>
                  );
                })}

                {/* Columna Final: Total Fila */}
                <th className="py-3.5 px-4 text-right whitespace-nowrap font-mono text-xs bg-[#0B1528] text-amber-400 font-extrabold uppercase tracking-wider border-b border-[#0B1528] min-w-[150px]">
                  TOTAL CATEGORÍA
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200/80 text-xs bg-white">
              {filasFiltradas.length === 0 ? (
                <tr>
                  <td
                    colSpan={semanasDelMes.length + 2}
                    className="py-14 text-center text-slate-500"
                  >
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Banknote className="h-9 w-9 text-slate-300" />
                      <p className="text-sm font-bold text-slate-700">
                        No se encontraron registros de egresos para {mesLabelActual}
                      </p>
                      <p className="text-xs text-slate-400 max-w-md">
                        Verifica que existan movimientos clasificados con giros bancarios en este mes o selecciona otro período.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filasFiltradas.map((fila) => {
                  const tieneMovimientos = fila.totalCategoria > 0;

                  return (
                    <tr
                      key={fila.categoria}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      {/* Columna 1: CLASIFICACIÓN */}
                      <td className="py-3 px-4 whitespace-nowrap font-bold text-slate-900">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "h-2 w-2 rounded-full shrink-0",
                              tieneMovimientos ? "bg-[#E05A10]" : "bg-slate-300"
                            )}
                          />
                          <span className="truncate">{fila.categoria}</span>
                        </div>
                      </td>

                      {/* Celdas Semanales con resalto estricto de semana única */}
                      {semanasDelMes.map((sem) => {
                        const monto = fila.semanas[sem.id] || 0;
                        // Comparación ESTRICTA de igualdad por id único
                        const isHighlighted = selectedSemanaId !== "TODAS" && selectedSemanaId === sem.id;

                        return (
                          <td
                            key={sem.id}
                            className={cn(
                              "py-3 px-3.5 text-right whitespace-nowrap font-mono transition-colors",
                              isHighlighted
                                ? "bg-orange-50/90 font-black text-orange-900 border-x-2 border-orange-300"
                                : ""
                            )}
                          >
                            {monto > 0 ? (
                              <span
                                className={cn(
                                  "font-bold",
                                  isHighlighted ? "text-[#E05A10]" : "text-slate-900"
                                )}
                              >
                                {formatCLP(monto)}
                              </span>
                            ) : (
                              <span className={cn(isHighlighted ? "text-orange-300 font-medium" : "text-slate-300")}>
                                —
                              </span>
                            )}
                          </td>
                        );
                      })}

                      {/* Columna Final: TOTAL CATEGORÍA */}
                      <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-black text-slate-900 bg-slate-50/90">
                        {fila.totalCategoria > 0 ? (
                          formatCLP(fila.totalCategoria)
                        ) : (
                          <span className="text-slate-400 font-normal">$ 0</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* C. Fila de Totales Semanales */}
            <tfoot>
              <tr className="bg-slate-100 text-slate-900 font-bold text-xs border-t-2 border-slate-300">
                <td className="py-3.5 px-4 whitespace-nowrap uppercase tracking-wider font-extrabold text-slate-800">
                  TOTAL EGRESOS SEMANALES
                </td>

                {semanasDelMes.map((sem) => {
                  const totalSem = totalesSemanales[sem.id] || 0;
                  // Comparación ESTRICTA de igualdad por id único
                  const isHighlighted = selectedSemanaId !== "TODAS" && selectedSemanaId === sem.id;

                  return (
                    <td
                      key={sem.id}
                      className={cn(
                        "py-3.5 px-3.5 text-right whitespace-nowrap font-mono font-black transition-colors",
                        isHighlighted
                          ? "bg-orange-50 text-[#E05A10] font-black border-x-2 border-orange-300"
                          : "text-slate-900"
                      )}
                    >
                      {totalSem > 0 ? (
                        formatCLP(totalSem)
                      ) : (
                        <span className="text-slate-400 font-normal">$ 0</span>
                      )}
                    </td>
                  );
                })}

                {/* Gran Total Consolidado */}
                <td className="py-3.5 px-4 text-right whitespace-nowrap font-mono font-black text-[#E05A10] bg-[#070D18] text-sm">
                  {formatCLP(granTotalMes)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Footer Informativo */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-t border-slate-200 bg-slate-50/80 px-4 py-3 text-xs text-slate-600">
          <div>
            Mostrando{" "}
            <span className="font-bold text-slate-900">
              {filasFiltradas.length}
            </span>{" "}
            conceptos analizados en{" "}
            <span className="font-bold text-slate-900">{mesLabelActual}</span>
            {activeSemanaObj && (
              <span className="text-orange-600 font-bold ml-1.5">
                (Enfoque activo: {activeSemanaObj.label})
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span>Gran Total Acumulado:</span>
            <span className="font-mono font-black text-slate-900 text-sm">
              {formatCLP(granTotalMes)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
