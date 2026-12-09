"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Banknote,
  Calendar,
  CheckCircle2,
  CreditCard,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  ChequeCompra,
  EmpresaFactoringProveedor,
  FacturaCompra,
  MantenedorBanco,
} from "@/types/database.types";
import { emitirCanjeChequesLoteAction } from "@/actions/facturas-compras.actions";
import { fetchAllAuthenticated, waitForAuthenticatedSession } from "@/lib/fetchAllAuthenticated";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { formatCLP, formatDateCL, formatRutDisplay, normalizeRut } from "@/lib/utils";

interface ChequeLoteRow {
  tempId: string;
  numeroCheque: string;
  bancoEmisor: string;
  fechaVencimiento: string; // YYYY-MM-DD
  montoCheque: number;
  montoInput: string;
  montoManual?: boolean;
}

type FrecuenciaCuotas = "SEMANAL" | "QUINCENAL" | "MENSUAL";

export interface CanjeLoteSuccessResult {
  canjeLoteId: string;
  origenPrevio: "DEUDA_PROVEEDOR" | "FACTORING";
  factoringId: string | null;
  factoringNombre: string | null;
  tramos: ChequeCompra[];
  facturasActualizadas: Array<{
    facturaId: string;
    cubiertaTotal: boolean;
    saldoRemanente: number;
    numeroCheque: string;
    bancoEmisor: string;
    fechaVencimientoCheque: string;
  }>;
}

interface CanjeChequesLoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (result?: CanjeLoteSuccessResult) => void;
  facturasIniciales: FacturaCompra[];
  allPendingFacturas: FacturaCompra[];
  getSaldoPendiente: (f: FacturaCompra) => number;
  factoringProveedores?: EmpresaFactoringProveedor[];
  bancosDisponibles?: string[];
}

const BANCOS_SUGERIDOS = [
  "BANCO DE CHILE",
  "BANCO SANTANDER",
  "BANCO BCI",
  "BANCO ITAU",
  "SCOTIABANK",
  "BANCO ESTADO",
  "BANCO SECURITY",
  "BANCO BICE",
  "BANCO CONSORCIO",
];

function getTodayChileISO(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
}

function formatMilesOrEmpty(val: number): string {
  const rounded = Math.round(Number(val || 0));
  if (rounded <= 0) return "";
  return rounded.toLocaleString("es-CL");
}

function parseMilesInput(raw: string): number {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

function isValidISODate(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function addDaysISO(dateIso: string, days: number): string {
  const base = isValidISODate(dateIso) ? dateIso : getTodayChileISO();
  const [y, m, d] = base.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function addMonthsISO(dateIso: string, months: number): string {
  const base = isValidISODate(dateIso) ? dateIso : getTodayChileISO();
  const [y, m, d] = base.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + months, d || 1));
  return dt.toISOString().slice(0, 10);
}

function calcFechaCuota(
  fechaInicio: string,
  index: number,
  frecuencia: FrecuenciaCuotas
): string {
  if (frecuencia === "SEMANAL") return addDaysISO(fechaInicio, index * 7);
  if (frecuencia === "QUINCENAL") return addDaysISO(fechaInicio, index * 15);
  return addMonthsISO(fechaInicio, index);
}

function buildFolioCorrelativo(folioInicial: string, index: number): string {
  const trimmed = folioInicial.trim();
  if (!trimmed) return "";
  if (/^\d+$/.test(trimmed)) {
    return String(Number(trimmed) + index);
  }
  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (match) {
    const prefix = match[1];
    const num = Number(match[2]) + index;
    return `${prefix}${String(num).padStart(match[2].length, "0")}`;
  }
  return index === 0 ? trimmed : `${trimmed}-${index + 1}`;
}

function splitEqualMontos(total: number, count: number): number[] {
  const n = Math.max(1, count);
  const cleanTotal = Math.max(0, Math.round(total));
  const base = Math.floor(cleanTotal / n);
  const resto = cleanTotal - base * n;
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? base + resto : base));
}

export function CanjeChequesLoteModal({
  isOpen,
  onClose,
  onSuccess,
  facturasIniciales,
  allPendingFacturas,
  getSaldoPendiente,
  factoringProveedores = [],
  bancosDisponibles,
}: CanjeChequesLoteModalProps) {
  const [isPending, setIsPending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [interesInput, setInteresInput] = useState<string>("");
  const [interesTotal, setInteresTotal] = useState<number>(0);

  // Beneficiario / Factoring
  const [origenPrevio, setOrigenPrevio] = useState<"DEUDA_PROVEEDOR" | "FACTORING">(
    "DEUDA_PROVEEDOR"
  );
  const [selectedFactoringId, setSelectedFactoringId] = useState<string>("");

  // Catálogo de bancos (mantenedor_bancos + sugeridos)
  const [bancosCatalogo, setBancosCatalogo] = useState<string[]>(BANCOS_SUGERIDOS);

  // Asistente rápido
  const [cantCheques, setCantCheques] = useState<number>(1);
  const [folioInicial, setFolioInicial] = useState<string>("");
  const [bancoAsistente, setBancoAsistente] = useState<string>("");
  const [bancoAsistenteManual, setBancoAsistenteManual] = useState<boolean>(false);
  const [fechaPrimerCheque, setFechaPrimerCheque] = useState<string>(() =>
    getTodayChileISO()
  );
  const [frecuencia, setFrecuencia] = useState<FrecuenciaCuotas>("SEMANAL");

  // Grilla editable
  const [cheques, setCheques] = useState<ChequeLoteRow[]>([]);
  const [addFacturaId, setAddFacturaId] = useState<string>("");

  const wasOpenRef = useRef<boolean>(false);
  const prevBancoAsistenteRef = useRef<string>("");
  const rowCounterRef = useRef<number>(0);

  const nextTempId = () => {
    rowCounterRef.current += 1;
    return `chk-row-${Date.now()}-${rowCounterRef.current}`;
  };

  // Cargar bancos activos desde mantenedor_bancos al abrir
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    (async () => {
      try {
        const rows = await fetchAllAuthenticated<MantenedorBanco>("mantenedor_bancos", {
          select: "*",
        });
        if (!active) return;
        const activeNames = rows
          .filter((b) => b.activo !== false && b.nombre)
          .map((b) => String(b.nombre).trim().toUpperCase());
        const merged = Array.from(
          new Set([...activeNames, ...(bancosDisponibles || []), ...BANCOS_SUGERIDOS])
        ).filter(Boolean);
        setBancosCatalogo(merged);
      } catch {
        const merged = Array.from(
          new Set([...(bancosDisponibles || []), ...BANCOS_SUGERIDOS])
        ).filter(Boolean);
        if (active) setBancosCatalogo(merged);
      }
    })();
    return () => {
      active = false;
    };
  }, [isOpen, bancosDisponibles]);

  // Inicializar estado únicamente cuando el modal pasa de cerrado a abierto
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const todayIso = getTodayChileISO();
    const initIds = facturasIniciales.map((f) => f.id);
    const capInit = facturasIniciales.reduce((s, f) => s + getSaldoPendiente(f), 0);

    setErrorMsg(null);
    setSelectedIds(initIds);
    setInteresInput("");
    setInteresTotal(0);

    const cameFromFactoring = facturasIniciales.some(
      (f) => String(f.estado || "").toUpperCase() === "FACTORING"
    );
    const firstFactId =
      facturasIniciales.find((f) => f.factoring_id)?.factoring_id || "";
    const firstFactName =
      facturasIniciales.find((f) => f.factoring_nombre)?.factoring_nombre ||
      facturasIniciales.find((f) => f.empresa_factoring_proveedor?.razon_social)
        ?.empresa_factoring_proveedor?.razon_social ||
      "";
    const matchedFact =
      factoringProveedores.find((fp) => fp.id === firstFactId) ||
      factoringProveedores.find(
        (fp) =>
          firstFactName &&
          fp.razon_social.toUpperCase() === firstFactName.toUpperCase()
      );
    setOrigenPrevio(cameFromFactoring ? "FACTORING" : "DEUDA_PROVEEDOR");
    setSelectedFactoringId(
      cameFromFactoring ? matchedFact?.id || firstFactId || "" : ""
    );

    setCantCheques(1);
    setFolioInicial("");
    setBancoAsistente("");
    setBancoAsistenteManual(false);
    prevBancoAsistenteRef.current = "";
    setFechaPrimerCheque(todayIso);
    setFrecuencia("SEMANAL");
    setAddFacturaId("");

    setCheques([
      {
        tempId: nextTempId(),
        numeroCheque: "",
        bancoEmisor: "",
        fechaVencimiento: todayIso,
        montoCheque: capInit,
        montoInput: formatMilesOrEmpty(capInit),
        montoManual: false,
      },
    ]);
  }, [isOpen, facturasIniciales, getSaldoPendiente]);

  // Facturas seleccionadas ordenadas FIFO (vencimiento ascendente)
  const facturasSeleccionadas = useMemo(() => {
    const map = new Map<string, FacturaCompra>();
    for (const f of [...facturasIniciales, ...allPendingFacturas]) {
      map.set(f.id, f);
    }
    return selectedIds
      .map((id) => map.get(id))
      .filter((f): f is FacturaCompra => Boolean(f))
      .sort((a, b) => {
        const vA = String(a.fecha_vencimiento || a.fecha_docto || "");
        const vB = String(b.fecha_vencimiento || b.fecha_docto || "");
        const cmp = vA.localeCompare(vB);
        if (cmp !== 0) return cmp;
        return Number(a.folio) - Number(b.folio);
      });
  }, [selectedIds, facturasIniciales, allPendingFacturas]);

  const proveedorInfo = facturasSeleccionadas[0] || facturasIniciales[0];
  const rutProveedorNorm = proveedorInfo ? normalizeRut(proveedorInfo.rut_proveedor) : "";

  // Otras facturas pendientes del mismo proveedor disponibles para sumar
  const otrasFacturasProveedor = useMemo(() => {
    if (!rutProveedorNorm) return [];
    const selectedSet = new Set(selectedIds);
    return allPendingFacturas
      .filter(
        (f) =>
          !selectedSet.has(f.id) &&
          normalizeRut(f.rut_proveedor) === rutProveedorNorm &&
          getSaldoPendiente(f) > 0
      )
      .sort((a, b) =>
        String(a.fecha_vencimiento || "").localeCompare(String(b.fecha_vencimiento || ""))
      );
  }, [allPendingFacturas, rutProveedorNorm, selectedIds, getSaldoPendiente]);

  const capitalTotalFacturas = useMemo(
    () => facturasSeleccionadas.reduce((s, f) => s + getSaldoPendiente(f), 0),
    [facturasSeleccionadas, getSaldoPendiente]
  );

  const totalOperacion = capitalTotalFacturas + interesTotal;
  const totalChequesGirados = useMemo(
    () => cheques.reduce((s, c) => s + Math.round(Number(c.montoCheque || 0)), 0),
    [cheques]
  );
  const diferencia = totalOperacion - totalChequesGirados;

  // Simulación FIFO para documentación parcial
  const previewFifo = useMemo(() => {
    let capDisp = Math.max(0, totalChequesGirados - interesTotal);
    return facturasSeleccionadas.map((f) => {
      const saldo = getSaldoPendiente(f);
      const cubierto = Math.min(capDisp, saldo);
      capDisp = Math.max(0, capDisp - cubierto);
      const remanente = Math.max(0, saldo - cubierto);
      return {
        id: f.id,
        folio: f.folio,
        saldo,
        cubierto,
        remanente,
      };
    });
  }, [facturasSeleccionadas, totalChequesGirados, interesTotal, getSaldoPendiente]);

  // Regenerar toda la grilla según asistente
  const regenerarGrillaCompleta = (opts?: {
    count?: number;
    total?: number;
    folio?: string;
    banco?: string;
    fecha?: string;
    freq?: FrecuenciaCuotas;
  }) => {
    const n = Math.max(1, Math.min(24, Math.round(opts?.count ?? cantCheques)));
    const total = Math.max(0, Math.round(opts?.total ?? totalOperacion));
    const folio = opts?.folio ?? folioInicial;
    const banco = opts?.banco ?? bancoAsistente;
    const fecha = opts?.fecha ?? fechaPrimerCheque;
    const freq = opts?.freq ?? frecuencia;

    const montos = splitEqualMontos(total, n);
    const rows: ChequeLoteRow[] = montos.map((monto, idx) => ({
      tempId: nextTempId(),
      numeroCheque: buildFolioCorrelativo(folio, idx),
      bancoEmisor: banco.trim(),
      fechaVencimiento: calcFechaCuota(fecha, idx, freq),
      montoCheque: monto,
      montoInput: formatMilesOrEmpty(monto),
      montoManual: false,
    }));
    setCheques(rows);
  };

  // Handlers sincronizados entre Secciones 2, 3 y 4
  const handleInteresChange = (raw: string) => {
    const num = parseMilesInput(raw);
    setInteresTotal(num);
    setInteresInput(formatMilesOrEmpty(num));

    const nuevoTotal = capitalTotalFacturas + num;
    setCheques((prev) => {
      if (prev.length === 0) return prev;
      const anyManual = prev.some((r) => r.montoManual);
      if (!anyManual) {
        const montos = splitEqualMontos(nuevoTotal, prev.length);
        return prev.map((r, idx) => ({
          ...r,
          montoCheque: montos[idx],
          montoInput: formatMilesOrEmpty(montos[idx]),
        }));
      }
      // Si hay ediciones manuales, ajustar proporcionalmente sobre las filas no manuales o todas
      const sumPrev = prev.reduce((s, r) => s + r.montoCheque, 0);
      if (sumPrev <= 0) {
        const montos = splitEqualMontos(nuevoTotal, prev.length);
        return prev.map((r, idx) => ({
          ...r,
          montoCheque: montos[idx],
          montoInput: formatMilesOrEmpty(montos[idx]),
        }));
      }
      let acum = 0;
      return prev.map((r, idx) => {
        const nuevoMonto =
          idx === prev.length - 1
            ? Math.max(0, nuevoTotal - acum)
            : Math.round(nuevoTotal * (r.montoCheque / sumPrev));
        acum += nuevoMonto;
        return {
          ...r,
          montoCheque: nuevoMonto,
          montoInput: formatMilesOrEmpty(nuevoMonto),
        };
      });
    });
  };

  const handleCantChequesChange = (nextCount: number) => {
    const clean = Math.max(1, Math.min(24, Math.round(nextCount || 1)));
    setCantCheques(clean);
    setErrorMsg(null);
    regenerarGrillaCompleta({ count: clean });
  };

  const handleFolioInicialChange = (val: string) => {
    setFolioInicial(val);
    setCheques((prev) =>
      prev.map((r, idx) => ({
        ...r,
        numeroCheque: buildFolioCorrelativo(val, idx),
      }))
    );
  };

  const handleBancoAsistenteChange = (val: string) => {
    const prevBanco = prevBancoAsistenteRef.current.trim();
    setBancoAsistente(val);
    prevBancoAsistenteRef.current = val;
    setCheques((prev) =>
      prev.map((r) => {
        const current = r.bancoEmisor.trim();
        if (!current || current === prevBanco) {
          return { ...r, bancoEmisor: val };
        }
        return r;
      })
    );
  };

  const handleFechaPrimerChequeChange = (val: string) => {
    setFechaPrimerCheque(val);
    if (!isValidISODate(val)) return;
    setCheques((prev) =>
      prev.map((r, idx) => ({
        ...r,
        fechaVencimiento: calcFechaCuota(val, idx, frecuencia),
      }))
    );
  };

  const handleFrecuenciaChange = (nextFreq: FrecuenciaCuotas) => {
    setFrecuencia(nextFreq);
    if (!isValidISODate(fechaPrimerCheque)) return;
    setCheques((prev) =>
      prev.map((r, idx) => ({
        ...r,
        fechaVencimiento: calcFechaCuota(fechaPrimerCheque, idx, nextFreq),
      }))
    );
  };

  const handleAddRow = () => {
    const last = cheques[cheques.length - 1];
    const nextFolio = last?.numeroCheque
      ? buildFolioCorrelativo(last.numeroCheque, 1)
      : buildFolioCorrelativo(folioInicial, cheques.length);
    const nextFecha = last?.fechaVencimiento
      ? calcFechaCuota(last.fechaVencimiento, 1, frecuencia)
      : fechaPrimerCheque;
    const restante = Math.max(0, totalOperacion - totalChequesGirados);

    setCheques((prev) => {
      const next = [
        ...prev,
        {
          tempId: nextTempId(),
          numeroCheque: nextFolio,
          bancoEmisor: last?.bancoEmisor || bancoAsistente.trim(),
          fechaVencimiento: nextFecha,
          montoCheque: restante,
          montoInput: formatMilesOrEmpty(restante),
          montoManual: false,
        },
      ];
      setCantCheques(next.length);
      return next;
    });
  };

  const handleRemoveRow = (tempId: string) => {
    if (cheques.length <= 1) return;
    setCheques((prev) => {
      const next = prev.filter((r) => r.tempId !== tempId);
      setCantCheques(next.length);
      return next;
    });
  };

  const handleUpdateRow = (tempId: string, patch: Partial<ChequeLoteRow>) => {
    setCheques((prev) =>
      prev.map((r) => (r.tempId === tempId ? { ...r, ...patch } : r))
    );
  };

  const recalcularMontosConFacturas = (nextIds: string[]) => {
    const map = new Map<string, FacturaCompra>();
    for (const f of [...facturasIniciales, ...allPendingFacturas]) {
      map.set(f.id, f);
    }
    const nextCap = nextIds.reduce((s, id) => {
      const fac = map.get(id);
      return s + (fac ? getSaldoPendiente(fac) : 0);
    }, 0);
    const nextTotal = nextCap + interesTotal;
    setCheques((prev) => {
      if (prev.length === 0 || prev.some((r) => r.montoManual)) return prev;
      const montos = splitEqualMontos(nextTotal, prev.length);
      return prev.map((r, idx) => ({
        ...r,
        montoCheque: montos[idx],
        montoInput: formatMilesOrEmpty(montos[idx]),
      }));
    });
  };

  const handleAddFacturaAlLote = () => {
    if (!addFacturaId) return;
    if (!selectedIds.includes(addFacturaId)) {
      const nextIds = [...selectedIds, addFacturaId];
      setSelectedIds(nextIds);
      recalcularMontosConFacturas(nextIds);
    }
    setAddFacturaId("");
  };

  const handleRemoveFacturaDelLote = (fid: string) => {
    if (selectedIds.length <= 1) return;
    const nextIds = selectedIds.filter((id) => id !== fid);
    setSelectedIds(nextIds);
    recalcularMontosConFacturas(nextIds);
  };

  const exceso = totalChequesGirados > totalOperacion;
  const menorQueInteres = totalChequesGirados < interesTotal;
  const cuadreExacto = totalChequesGirados === totalOperacion && totalOperacion > 0;

  const missingFieldMessage = useMemo(() => {
    for (let i = 0; i < cheques.length; i++) {
      const c = cheques[i];
      if (!c.numeroCheque.trim()) {
        return `Falta ingresar el N° de Cheque en la fila #${i + 1}.`;
      }
      if (!c.bancoEmisor.trim()) {
        return `Falta seleccionar o escribir el Banco / Entidad Emisora en la fila #${i + 1}.`;
      }
      if (!isValidISODate(c.fechaVencimiento)) {
        return `Falta una Fecha de Cobro válida en la fila #${i + 1}.`;
      }
      if (c.montoCheque <= 0) {
        return `El Monto del Cheque en la fila #${i + 1} debe ser mayor a $0.`;
      }
    }
    return null;
  }, [cheques]);

  const canSubmit =
    !isPending &&
    facturasSeleccionadas.length > 0 &&
    !exceso &&
    !menorQueInteres &&
    totalChequesGirados > 0 &&
    !missingFieldMessage;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (facturasSeleccionadas.length === 0) {
      setErrorMsg("Debe incluir al menos una factura.");
      return;
    }
    if (exceso) {
      setErrorMsg(
        `El Total Cheques Girados (${formatCLP(totalChequesGirados)}) excede el Total a Documentar (${formatCLP(totalOperacion)}).`
      );
      return;
    }
    if (menorQueInteres) {
      setErrorMsg(
        `El Total Cheques Girados (${formatCLP(totalChequesGirados)}) no cubre los Intereses por Mora (${formatCLP(interesTotal)}).`
      );
      return;
    }
    if (missingFieldMessage) {
      setErrorMsg(missingFieldMessage);
      return;
    }

    const cameFromFactoring = facturasSeleccionadas.some(
      (f) => String(f.estado || "").toUpperCase() === "FACTORING"
    );
    const resolvedFactoring =
      factoringProveedores.find((fp) => fp.id === selectedFactoringId) || null;
    const fallbackFactNombre =
      facturasSeleccionadas.find((f) => f.factoring_nombre)?.factoring_nombre ||
      facturasSeleccionadas.find((f) => f.empresa_factoring_proveedor?.razon_social)
        ?.empresa_factoring_proveedor?.razon_social ||
      null;
    const resolvedFactoringId =
      origenPrevio === "FACTORING"
        ? resolvedFactoring?.id ||
          selectedFactoringId ||
          facturasSeleccionadas.find((f) => f.factoring_id)?.factoring_id ||
          null
        : null;
    const resolvedFactoringNombre =
      origenPrevio === "FACTORING"
        ? resolvedFactoring?.razon_social || fallbackFactNombre || null
        : null;

    if (origenPrevio === "FACTORING" && !resolvedFactoringNombre) {
      setErrorMsg("Debe seleccionar la entidad de Factoring beneficiaria de los cheques.");
      return;
    }

    setIsPending(true);
    try {
      const session = await waitForAuthenticatedSession();

      // Si hay sesión JWT activa en el navegador, persistir directamente con supabaseBrowser
      // para evitar cortes de safeSupabaseFetch / ENOTFOUND en SSR de Vercel
      if (session?.access_token) {
        const canjeLoteId = crypto.randomUUID();
        const nowIso = new Date().toISOString();

        const facturasPrep = [...facturasSeleccionadas]
          .map((fac) => {
            const saldo = Math.max(0, Math.round(getSaldoPendiente(fac)));
            return {
              fac,
              saldoFactura: saldo,
              saldoRemanente: saldo,
              capitalCubierto: 0,
              foliosCheques: new Set<string>(),
              bancosCheques: new Set<string>(),
              fechasCheques: [] as string[],
            };
          })
          .filter((item) => item.saldoFactura > 0)
          .sort((a, b) => {
            const vA = String(a.fac.fecha_vencimiento || a.fac.fecha_docto || "");
            const vB = String(b.fac.fecha_vencimiento || b.fac.fecha_docto || "");
            const cmpV = vA.localeCompare(vB);
            if (cmpV !== 0) return cmpV;
            return Number(a.fac.folio) - Number(b.fac.folio);
          });

        const chequesOrdenados = [...cheques].sort((a, b) =>
          a.fechaVencimiento.localeCompare(b.fechaVencimiento)
        );

        const totalChk = chequesOrdenados.reduce(
          (s, c) => s + Math.round(Number(c.montoCheque || 0)),
          0
        );
        const intGlobal = Math.max(0, Math.round(Number(interesTotal || 0)));

        let intAcum = 0;
        const chequesPrep = chequesOrdenados.map((c, idx) => {
          const montoTotal = Math.round(Number(c.montoCheque || 0));
          const intChk =
            idx === chequesOrdenados.length - 1
              ? Math.max(0, intGlobal - intAcum)
              : Math.min(
                  montoTotal,
                  Math.round(intGlobal * (montoTotal / (totalChk || 1)))
                );
          intAcum += intChk;
          return {
            numeroCheque: c.numeroCheque.trim(),
            bancoEmisor: c.bancoEmisor.trim(),
            fechaVencimiento: c.fechaVencimiento,
            montoTotal,
            interesCheque: intChk,
            capitalCheque: Math.max(0, montoTotal - intChk),
          };
        });

        const tramos: ChequeCompra[] = [];
        let fi = 0;
        let ci = 0;
        let facSalRem = facturasPrep[0]?.saldoRemanente ?? 0;
        let chkCapRem = chequesPrep[0]?.capitalCheque ?? 0;
        let chkIntRem = chequesPrep[0]?.interesCheque ?? 0;

        while (fi < facturasPrep.length && ci < chequesPrep.length) {
          if (facSalRem <= 0) {
            fi++;
            if (fi < facturasPrep.length) facSalRem = facturasPrep[fi].saldoRemanente;
            continue;
          }
          if (chkCapRem <= 0 && chkIntRem <= 0) {
            ci++;
            if (ci < chequesPrep.length) {
              chkCapRem = chequesPrep[ci].capitalCheque;
              chkIntRem = chequesPrep[ci].interesCheque;
            }
            continue;
          }

          const fTarget = facturasPrep[fi];
          const cSource = chequesPrep[ci];
          const capTramo = Math.min(chkCapRem, facSalRem);
          const esUltimoTramoCheque = chkCapRem - capTramo <= 0;
          const intTramo = esUltimoTramoCheque
            ? chkIntRem
            : cSource.capitalCheque > 0
            ? Math.min(
                chkIntRem,
                Math.round(cSource.interesCheque * (capTramo / cSource.capitalCheque))
              )
            : 0;
          const montoTramo = capTramo + intTramo;

          tramos.push({
            id: crypto.randomUUID(),
            factura_id: String(fTarget.fac.id),
            canje_lote_id: String(canjeLoteId),
            numero_cheque: cSource.numeroCheque,
            banco_emisor: cSource.bancoEmisor,
            fecha_vencimiento: cSource.fechaVencimiento,
            monto_capital: Math.round(capTramo),
            monto_interes: Math.round(intTramo),
            monto_cheque: Math.round(montoTramo),
            origen_previo: origenPrevio,
            factoring_id: resolvedFactoringId,
            factoring_nombre: resolvedFactoringNombre,
            estado: "EMITIDO",
            observacion: `[LOTE:${canjeLoteId}][ORIG:${origenPrevio}]${resolvedFactoringNombre ? `[FACT:${resolvedFactoringNombre}]` : ""}`,
            created_at: nowIso,
          });

          chkCapRem -= capTramo;
          chkIntRem -= intTramo;
          facSalRem -= capTramo;
          fTarget.saldoRemanente = facSalRem;
          fTarget.capitalCubierto += capTramo;
          fTarget.foliosCheques.add(cSource.numeroCheque);
          fTarget.bancosCheques.add(cSource.bancoEmisor);
          fTarget.fechasCheques.push(cSource.fechaVencimiento);
        }

        // Insertar tramos en cheques_compras (con fallback si alguna columna opcional no existe aún)
        const insertFull = tramos.map((t) => ({
          id: t.id,
          canje_lote_id: String(canjeLoteId),
          factura_id: String(t.factura_id),
          numero_cheque: t.numero_cheque,
          banco: t.banco_emisor,
          banco_emisor: t.banco_emisor,
          fecha_vencimiento: t.fecha_vencimiento,
          monto_capital: Math.round(Number(t.monto_capital ?? 0)),
          monto_interes: Math.round(Number(t.monto_interes ?? 0)),
          monto_cheque: Math.round(Number(t.monto_cheque)),
          origen_previo: t.origen_previo ?? null,
          factoring_id: t.factoring_id ?? null,
          factoring_nombre: t.factoring_nombre ?? null,
          estado: "EMITIDO",
          observacion: t.observacion ?? null,
          created_at: t.created_at,
        }));

        let { error: insErr } = await supabaseBrowser
          .from("cheques_compras")
          .insert(insertFull);

        if (insErr) {
          const insertCompat = tramos.map((t) => ({
            id: t.id,
            factura_id: String(t.factura_id),
            numero_cheque: t.numero_cheque,
            banco_emisor: t.banco_emisor,
            fecha_vencimiento: t.fecha_vencimiento,
            monto_capital: Math.round(Number(t.monto_capital ?? 0)),
            monto_interes: Math.round(Number(t.monto_interes ?? 0)),
            monto_cheque: Math.round(Number(t.monto_cheque)),
            estado: "EMITIDO",
            observacion: t.observacion ?? null,
            created_at: t.created_at,
          }));
          const retry1 = await supabaseBrowser
            .from("cheques_compras")
            .insert(insertCompat);
          insErr = retry1.error;

          if (insErr) {
            const insertMinimal = tramos.map((t) => ({
              id: t.id,
              factura_id: String(t.factura_id),
              numero_cheque: t.numero_cheque,
              banco_emisor: t.banco_emisor,
              fecha_vencimiento: t.fecha_vencimiento,
              monto_cheque: Math.round(Number(t.monto_cheque)),
              estado: "EMITIDO",
              observacion: t.observacion ?? null,
              created_at: t.created_at,
            }));
            const retry2 = await supabaseBrowser
              .from("cheques_compras")
              .insert(insertMinimal);
            insErr = retry2.error;
          }
        }

        if (insErr) {
          setErrorMsg(`Error al registrar cheques en base de datos: ${insErr.message}`);
          return;
        }

        const facturasActualizadas: CanjeLoteSuccessResult["facturasActualizadas"] = [];

        for (const item of facturasPrep) {
          if (item.capitalCubierto <= 0) continue;
          const cubiertaTotal = item.capitalCubierto >= item.saldoFactura || item.saldoRemanente <= 0;
          const foliosAsociados = Array.from(item.foliosCheques);
          const primerBanco = Array.from(item.bancosCheques)[0] || chequesPrep[0].bancoEmisor;
          const primeraFechaCobro =
            [...item.fechasCheques].sort()[0] || chequesPrep[0].fechaVencimiento;

          const updatePayload: Record<string, unknown> = cubiertaTotal
            ? {
                estado: "CHEQUE",
                modalidad: "CHEQUE",
                modalidad_pago: "CHEQUE",
                origen_previo: cameFromFactoring ? "FACTORING" : origenPrevio,
                factoring_id: resolvedFactoringId || item.fac.factoring_id || null,
                factoring_nombre:
                  resolvedFactoringNombre || item.fac.factoring_nombre || null,
                numero_cheque: foliosAsociados.join(", "),
                banco_emisor: primerBanco,
                fecha_vencimiento_cheque: primeraFechaCobro,
                fecha_vencimiento: primeraFechaCobro,
                canje_lote_id: String(canjeLoteId),
                updated_at: nowIso,
              }
            : {
                saldo_pendiente: item.saldoRemanente,
                monto_saldo: item.saldoRemanente,
                deuda_proveedor: item.saldoRemanente,
                updated_at: nowIso,
              };

          let { error: updErr } = await supabaseBrowser
            .from("facturas_compras")
            .update(updatePayload)
            .eq("id", item.fac.id);

          if (updErr) {
            delete updatePayload.canje_lote_id;
            delete updatePayload.modalidad;
            delete updatePayload.saldo_pendiente;
            delete updatePayload.deuda_proveedor;
            delete updatePayload.origen_previo;
            delete updatePayload.factoring_nombre;
            const retryUpd = await supabaseBrowser
              .from("facturas_compras")
              .update(updatePayload)
              .eq("id", item.fac.id);
            updErr = retryUpd.error;
          }

          if (updErr) {
            setErrorMsg(
              `Cheques creados, pero falló actualizar factura #${item.fac.folio}: ${updErr.message}`
            );
            return;
          }

          facturasActualizadas.push({
            facturaId: String(item.fac.id),
            cubiertaTotal,
            saldoRemanente: item.saldoRemanente,
            numeroCheque: foliosAsociados.join(", "),
            bancoEmisor: primerBanco,
            fechaVencimientoCheque: primeraFechaCobro,
          });
        }

        onSuccess({
          canjeLoteId,
          origenPrevio: cameFromFactoring ? "FACTORING" : origenPrevio,
          factoringId: resolvedFactoringId,
          factoringNombre: resolvedFactoringNombre,
          tramos,
          facturasActualizadas,
        });
        onClose();
        return;
      }

      // Fallback a Server Action cuando no hay sesión JWT en navegador (ej. entorno local sin Supabase)
      const res = await emitirCanjeChequesLoteAction({
        facturas: facturasSeleccionadas.map((f) => ({
          facturaId: f.id,
          saldoPendiente: getSaldoPendiente(f),
        })),
        interesTotal,
        origenPrevio: cameFromFactoring ? "FACTORING" : origenPrevio,
        factoringId: resolvedFactoringId,
        factoringNombre: resolvedFactoringNombre,
        cheques: cheques.map((c) => ({
          numeroCheque: c.numeroCheque.trim(),
          bancoEmisor: c.bancoEmisor.trim(),
          fechaVencimiento: c.fechaVencimiento,
          montoCheque: Math.round(c.montoCheque),
        })),
      });

      if (!res.success) {
        setErrorMsg(res.error || "Error al emitir el canje agrupado con cheques.");
        return;
      }

      onSuccess();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Error inesperado al confirmar el canje agrupado."
      );
    } finally {
      setIsPending(false);
    }
  };

  if (!isOpen || !proveedorInfo) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-4 backdrop-blur-xs">
      <div className="w-[96vw] max-w-5xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5 gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-600 text-white shadow-xs shrink-0 mt-0.5">
              <CreditCard className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Documentación / Canje Agrupado con Cheques (Estilo Flexline)
              </h3>
              <p className="text-xs text-slate-600">
                {proveedorInfo.razon_social} ({formatRutDisplay(proveedorInfo.rut_proveedor)}) ·{" "}
                <span className="font-semibold text-amber-700">
                  {facturasSeleccionadas.length} factura(s) en lote FIFO
                </span>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                1) Verifica facturas e ingresa intereses si aplica → 2) Elige cantidad de cheques, folio inicial, banco y 1ra fecha → 3) Ajusta cualquier fecha o monto en la tabla inferior y confirma.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 1. Resumen Superior de Facturas Incluidas (FIFO) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                1. Facturas Incluidas (Orden FIFO por Vencimiento)
              </span>
              <span className="text-xs font-bold text-slate-900 bg-white px-2.5 py-1 rounded-md border border-slate-200 font-mono">
                Capital Total Facturas: {formatCLP(capitalTotalFacturas)}
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {facturasSeleccionadas.map((f, idx) => {
                const saldo = getSaldoPendiente(f);
                return (
                  <div
                    key={f.id}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-2xs"
                  >
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-600">
                      {idx + 1}
                    </span>
                    <span className="font-mono font-bold text-slate-900">#{f.folio}</span>
                    <span className="text-[11px] text-slate-500">
                      Vcto: {formatDateCL(f.fecha_vencimiento)}
                    </span>
                    <span className="font-mono font-semibold text-emerald-700">
                      {formatCLP(saldo)}
                    </span>
                    {facturasSeleccionadas.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveFacturaDelLote(f.id)}
                        className="text-slate-400 hover:text-red-600 ml-0.5"
                        title="Quitar factura del lote"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {otrasFacturasProveedor.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200/80">
                <select
                  value={addFacturaId}
                  onChange={(e) => setAddFacturaId(e.target.value)}
                  className="h-8 flex-1 min-w-[220px] rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:border-[#E05A10] focus:outline-none"
                >
                  <option value="">
                    + Incluir otras facturas pendientes de este proveedor ({otrasFacturasProveedor.length} disponibles)...
                  </option>
                  {otrasFacturasProveedor.map((f) => (
                    <option key={f.id} value={f.id}>
                      FAC #{f.folio} — Vcto: {formatDateCL(f.fecha_vencimiento)} — Saldo: {formatCLP(getSaldoPendiente(f))}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!addFacturaId}
                  onClick={handleAddFacturaAlLote}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Incluir al Canje
                </button>
              </div>
            )}
          </div>

          {/* Beneficiario / Acreedor del Cheque */}
          <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-purple-900">
                Beneficiario / Acreedor del Cheque
              </span>
              {facturasSeleccionadas.some(
                (f) => String(f.estado || "").toUpperCase() === "FACTORING"
              ) && (
                <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-0.5 text-[10px] font-bold text-purple-800 border border-purple-300">
                  Origen: Factoring Cesionario
                </span>
              )}
            </div>

            {facturasSeleccionadas.some(
              (f) => String(f.estado || "").toUpperCase() === "FACTORING"
            ) ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-purple-200 bg-white px-3 py-2 text-xs">
                <div>
                  <span className="text-slate-500">Pagadero a (Acreedor): </span>
                  <strong className="text-purple-900 font-bold">
                    Factoring —{" "}
                    {factoringProveedores.find((fp) => fp.id === selectedFactoringId)
                      ?.razon_social ||
                      facturasSeleccionadas.find((f) => f.factoring_nombre)
                        ?.factoring_nombre ||
                      facturasSeleccionadas.find(
                        (f) => f.empresa_factoring_proveedor?.razon_social
                      )?.empresa_factoring_proveedor?.razon_social ||
                      "Factoring"}
                  </strong>
                </div>
                <div className="text-[11px] text-slate-500">
                  Proveedor Emisor: <strong>{proveedorInfo.razon_social}</strong> (
                  {formatRutDisplay(proveedorInfo.rut_proveedor)})
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    ¿Pago a Proveedor Directo o a Factoring Cesionario?
                  </label>
                  <select
                    value={origenPrevio}
                    onChange={(e) =>
                      setOrigenPrevio(
                        e.target.value as "DEUDA_PROVEEDOR" | "FACTORING"
                      )
                    }
                    className="h-8 w-full rounded-md border border-purple-300 bg-white px-2.5 text-xs font-semibold text-slate-900 focus:border-purple-500 focus:outline-none"
                  >
                    <option value="DEUDA_PROVEEDOR">
                      Proveedor Directo ({proveedorInfo.razon_social})
                    </option>
                    <option value="FACTORING">
                      Factoring Cesionario (Ceder y Documentar)
                    </option>
                  </select>
                </div>

                {origenPrevio === "FACTORING" && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Entidad de Factoring Beneficiaria *
                    </label>
                    <select
                      value={selectedFactoringId}
                      onChange={(e) => setSelectedFactoringId(e.target.value)}
                      className="h-8 w-full rounded-md border border-purple-300 bg-white px-2.5 text-xs font-semibold text-purple-900 focus:border-purple-500 focus:outline-none"
                    >
                      <option value="">Seleccionar Factoring...</option>
                      {factoringProveedores.map((fp) => (
                        <option key={fp.id} value={fp.id}>
                          {fp.razon_social} ({formatRutDisplay(fp.rut_proveedor)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Campo Global Intereses por Mora Total */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 items-center">
            <div>
              <label
                htmlFor="interes-mora-input"
                className="block text-xs font-bold text-slate-800 mb-1"
              >
                2. Intereses por Mora Total ($ CLP)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 pointer-events-none">
                  $
                </span>
                <input
                  id="interes-mora-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0"
                  value={interesInput}
                  onChange={(e) => handleInteresChange(e.target.value)}
                  className="h-9 w-full rounded-lg border border-amber-300 bg-white pl-7 pr-3 text-sm font-mono font-bold text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-white px-3.5 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Total Operación a Documentar (Capital + Intereses)
              </div>
              <div className="text-lg font-extrabold font-mono text-slate-900 mt-0.5">
                {formatCLP(totalOperacion)}
              </div>
            </div>
          </div>

          {/* 3. Asistente Rápido de Generación de Cheques */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                <Sparkles className="h-3.5 w-3.5 text-[#E05A10]" />
                3. Asistente Rápido de Generación de Cheques
              </div>
              <span className="text-[11px] text-slate-500">
                Actualiza la grilla automáticamente al instante
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Cant. Cheques
                </label>
                <select
                  value={cantCheques}
                  onChange={(e) => handleCantChequesChange(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs font-mono font-semibold text-slate-900 focus:border-[#E05A10] focus:outline-none"
                >
                  {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "cheque" : "cheques"}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  N° Cheque Inicial
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="Ej: Folio inicial"
                  value={folioInicial}
                  onChange={(e) => handleFolioInicialChange(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#E05A10] focus:outline-none"
                />
              </div>

              <div className="col-span-2 sm:col-span-1">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Banco Emisor (Cta. Cte. Tensacon)
                </label>
                {bancoAsistenteManual ? (
                  <div className="flex gap-1">
                    <input
                      type="text"
                      autoComplete="off"
                      placeholder="Escribir banco o entidad"
                      value={bancoAsistente}
                      onChange={(e) => handleBancoAsistenteChange(e.target.value)}
                      className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#E05A10] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setBancoAsistenteManual(false)}
                      title="Volver al listado de bancos"
                      className="h-8 px-1.5 rounded-md border border-slate-300 bg-white text-[10px] text-slate-600 hover:bg-slate-100 shrink-0"
                    >
                      Lista
                    </button>
                  </div>
                ) : (
                  <select
                    value={
                      bancosCatalogo.includes(bancoAsistente)
                        ? bancoAsistente
                        : bancoAsistente
                        ? "__MANUAL__"
                        : ""
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "__MANUAL__") {
                        setBancoAsistenteManual(true);
                        handleBancoAsistenteChange("");
                      } else {
                        handleBancoAsistenteChange(v);
                      }
                    }}
                    className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-[#E05A10] focus:outline-none"
                  >
                    <option value="">Seleccionar banco...</option>
                    {bancosCatalogo.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                    <option value="__MANUAL__">OTRA ENTIDAD / ESCRIBIR MANUAL...</option>
                  </select>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Fecha 1er Cheque
                </label>
                <input
                  type="date"
                  value={isValidISODate(fechaPrimerCheque) ? fechaPrimerCheque : getTodayChileISO()}
                  onChange={(e) => handleFechaPrimerChequeChange(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs font-mono text-slate-900 focus:border-[#E05A10] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Frecuencia
                </label>
                <select
                  value={frecuencia}
                  onChange={(e) =>
                    handleFrecuenciaChange(e.target.value as FrecuenciaCuotas)
                  }
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-[#E05A10] focus:outline-none"
                >
                  <option value="SEMANAL">Semanal (7 días)</option>
                  <option value="QUINCENAL">Quincenal (15 días)</option>
                  <option value="MENSUAL">Mensual (30 días)</option>
                </select>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => regenerarGrillaCompleta()}
                  className="h-8 w-full inline-flex items-center justify-center gap-1 rounded-md bg-slate-900 hover:bg-slate-800 px-2.5 text-xs font-bold text-white transition-colors"
                >
                  <Banknote className="h-3.5 w-3.5" />
                  Recalcular Cheques
                </button>
              </div>
            </div>
          </div>

          {/* 4. Grilla Editable de Cheques */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between bg-slate-50 px-3.5 py-2 border-b border-slate-200">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                4. Grilla Editable de Cheques ({cheques.length})
              </span>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Agregar Cheque
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/70 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 w-10">#</th>
                    <th className="py-2 px-3 min-w-[120px]">N° Cheque *</th>
                    <th className="py-2 px-3 min-w-[200px]">Banco Emisor (Cta. Cte. Tensacon) *</th>
                    <th className="py-2 px-3 min-w-[145px]">Fecha Cobro *</th>
                    <th className="py-2 px-3 text-right min-w-[155px]">Monto Total Cheque ($ CLP) *</th>
                    <th className="py-2 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cheques.map((row, idx) => (
                    <tr key={row.tempId} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 font-mono text-slate-400">{idx + 1}</td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          autoComplete="off"
                          placeholder="N° folio"
                          value={row.numeroCheque}
                          onChange={(e) =>
                            handleUpdateRow(row.tempId, { numeroCheque: e.target.value })
                          }
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs font-mono font-semibold text-slate-900 placeholder:text-slate-400 focus:border-[#E05A10] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          autoComplete="off"
                          list="bancos-canje-catalogo"
                          placeholder="Seleccionar o escribir entidad"
                          value={row.bancoEmisor}
                          onChange={(e) =>
                            handleUpdateRow(row.tempId, { bancoEmisor: e.target.value })
                          }
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#E05A10] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <div className="relative">
                          <Calendar className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="date"
                            value={
                              isValidISODate(row.fechaVencimiento)
                                ? row.fechaVencimiento
                                : getTodayChileISO()
                            }
                            onChange={(e) =>
                              handleUpdateRow(row.tempId, {
                                fechaVencimiento: e.target.value,
                              })
                            }
                            className="h-8 w-full rounded border border-slate-300 bg-white pl-7 pr-2 text-xs font-mono text-slate-900 focus:border-[#E05A10] focus:outline-none"
                          />
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="0"
                          value={row.montoInput}
                          onChange={(e) => {
                            const num = parseMilesInput(e.target.value);
                            handleUpdateRow(row.tempId, {
                              montoCheque: num,
                              montoInput: formatMilesOrEmpty(num),
                              montoManual: true,
                            });
                          }}
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-right text-xs font-mono font-bold text-slate-900 placeholder:text-slate-400 focus:border-[#E05A10] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          disabled={cheques.length <= 1}
                          onClick={() => handleRemoveRow(row.tempId)}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                          title="Eliminar fila"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <datalist id="bancos-canje-catalogo">
              {bancosCatalogo.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </div>

          {/* 5. Panel de Cuadre Financiero en Vivo */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Capital Facturas
                </div>
                <div className="text-sm font-bold font-mono text-slate-900 mt-0.5">
                  {formatCLP(capitalTotalFacturas)}
                </div>
              </div>
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Intereses Mora
                </div>
                <div className="text-sm font-bold font-mono text-amber-700 mt-0.5">
                  {formatCLP(interesTotal)}
                </div>
              </div>
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Total a Documentar
                </div>
                <div className="text-sm font-bold font-mono text-slate-900 mt-0.5">
                  {formatCLP(totalOperacion)}
                </div>
              </div>
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Total Cheques Girados
                </div>
                <div
                  className={`text-sm font-extrabold font-mono mt-0.5 ${
                    cuadreExacto
                      ? "text-emerald-700"
                      : exceso || menorQueInteres
                      ? "text-red-600"
                      : "text-amber-700"
                  }`}
                >
                  {formatCLP(totalChequesGirados)}
                </div>
              </div>
            </div>

            {cuadreExacto && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>
                  Cuadre Exacto (100% Documentado) — Las {facturasSeleccionadas.length} factura(s) pasarán a estado CHEQUE.
                </span>
              </div>
            )}

            {!cuadreExacto && !exceso && !menorQueInteres && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>
                    Documentación Parcial (diferencia: {formatCLP(diferencia)}) — Distribución FIFO:
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 pl-5 text-[11px]">
                  {previewFifo.map((p) => (
                    <span key={p.id} className="bg-white/80 px-2 py-0.5 rounded border border-amber-200">
                      #{p.folio}:{" "}
                      {p.remanente === 0 ? (
                        <strong className="text-emerald-700">100% Cubierta</strong>
                      ) : (
                        <strong className="text-amber-800">
                          Remanente {formatCLP(p.remanente)} en Deuda Proveedor
                        </strong>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {exceso && (
              <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  Exceso de {formatCLP(totalChequesGirados - totalOperacion)}: el Total Cheques Girados supera el Total a Documentar. Ajuste los montos o sume la diferencia en Intereses por Mora.
                </span>
              </div>
            )}

            {menorQueInteres && (
              <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  El Total Cheques Girados debe cubrir al menos los Intereses por Mora ({formatCLP(interesTotal)}).
                </span>
              </div>
            )}
          </div>

          {/* Alerta de error visible justo encima de los botones de acción */}
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-800 shadow-xs"
            >
              <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Botones */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <div className="text-[11px] text-amber-700 font-medium">
              {missingFieldMessage ? missingFieldMessage : ""}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                title={missingFieldMessage || undefined}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                Confirmar Canje Agrupado ({cheques.length} cheque{cheques.length === 1 ? "" : "s"})
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
