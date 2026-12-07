"use client";

import React, { useEffect, useMemo, useState, useTransition } from "react";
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
import { FacturaCompra } from "@/types/database.types";
import { emitirCanjeChequesLoteAction } from "@/actions/facturas-compras.actions";
import { formatCLP, formatDateCL, formatRutDisplay, getTodayDateCL, normalizeRut } from "@/lib/utils";

interface ChequeLoteRow {
  id: string;
  numeroCheque: string;
  bancoEmisor: string;
  fechaVencimiento: string;
  montoCheque: number;
}

interface CanjeChequesLoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  facturasIniciales: FacturaCompra[];
  allPendingFacturas: FacturaCompra[];
  getSaldoPendiente: (f: FacturaCompra) => number;
  bancosDisponibles?: string[];
}

const BANCOS_SUGERIDOS = [
  "GBV CAPITALES",
  "BANCO SANTANDER",
  "BANCO DE CHILE",
  "BANCO ITAU",
  "BANCO BCI",
  "SCOTIABANK",
  "BANCO ESTADO",
  "BANCO SECURITY",
  "BANCO BICE",
  "BANCO CONSORCIO",
];

function formatMilesInput(val: number): string {
  if (!val || val <= 0) return "0";
  return Math.round(val).toLocaleString("es-CL");
}

function parseMilesInput(raw: string): number {
  const digits = raw.replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

function addDaysISO(dateIso: string, days: number): string {
  if (!dateIso) return getTodayDateCL();
  const [y, m, d] = dateIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function addMonthsISO(dateIso: string, months: number): string {
  if (!dateIso) return getTodayDateCL();
  const [y, m, d] = dateIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + months, d || 1));
  return dt.toISOString().slice(0, 10);
}

export function CanjeChequesLoteModal({
  isOpen,
  onClose,
  onSuccess,
  facturasIniciales,
  allPendingFacturas,
  getSaldoPendiente,
  bancosDisponibles = [],
}: CanjeChequesLoteModalProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [interesTotal, setInteresTotal] = useState<number>(0);

  // Asistente rápido
  const [cantCheques, setCantCheques] = useState<number>(4);
  const [folioInicial, setFolioInicial] = useState<string>("");
  const [bancoAsistente, setBancoAsistente] = useState<string>("GBV CAPITALES");
  const [fechaPrimerCheque, setFechaPrimerCheque] = useState<string>(getTodayDateCL());
  const [frecuencia, setFrecuencia] = useState<"SEMANAL" | "MENSUAL">("SEMANAL");

  // Grilla editable
  const [cheques, setCheques] = useState<ChequeLoteRow[]>([]);
  const [addFacturaId, setAddFacturaId] = useState<string>("");

  const bancosList = useMemo(() => {
    const set = new Set<string>([...BANCOS_SUGERIDOS, ...bancosDisponibles]);
    return Array.from(set).filter(Boolean);
  }, [bancosDisponibles]);

  // Inicializar al abrir
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setInteresTotal(0);
    setSelectedIds(facturasIniciales.map((f) => f.id));
    const today = getTodayDateCL();
    setFechaPrimerCheque(today);
    setAddFacturaId("");

    const capInit = facturasIniciales.reduce((s, f) => s + getSaldoPendiente(f), 0);
    setCheques([
      {
        id: `row-${Date.now()}-0`,
        numeroCheque: "",
        bancoEmisor: bancosList[0] || "GBV CAPITALES",
        fechaVencimiento: today,
        montoCheque: capInit,
      },
    ]);
  }, [isOpen, facturasIniciales, getSaldoPendiente, bancosList]);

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

  const handleGenerarIguales = () => {
    setErrorMsg(null);
    const n = Math.max(1, Math.min(36, Math.round(Number(cantCheques) || 1)));
    const total = totalOperacion;
    if (total <= 0) {
      setErrorMsg("El Total Operación a Documentar debe ser mayor a $0.");
      return;
    }

    const baseMonto = Math.floor(total / n);
    const resto = total - baseMonto * n;
    const folioNum = Number(folioInicial.replace(/\D/g, ""));
    const hasNumericFolio = folioInicial.trim() !== "" && !Number.isNaN(folioNum);

    const rows: ChequeLoteRow[] = [];
    for (let i = 0; i < n; i++) {
      const monto = i === n - 1 ? baseMonto + resto : baseMonto;
      const fecha =
        frecuencia === "SEMANAL"
          ? addDaysISO(fechaPrimerCheque, i * 7)
          : addMonthsISO(fechaPrimerCheque, i);
      const folioStr = hasNumericFolio
        ? String(folioNum + i)
        : folioInicial.trim()
        ? `${folioInicial.trim()}-${i + 1}`
        : "";
      rows.push({
        id: `row-${Date.now()}-${i}`,
        numeroCheque: folioStr,
        bancoEmisor: bancoAsistente.trim() || "GBV CAPITALES",
        fechaVencimiento: fecha,
        montoCheque: monto,
      });
    }
    setCheques(rows);
  };

  const handleAddRow = () => {
    const last = cheques[cheques.length - 1];
    const lastFolioNum = last ? Number(last.numeroCheque.replace(/\D/g, "")) : NaN;
    const nextFolio =
      last && last.numeroCheque.trim() !== "" && !Number.isNaN(lastFolioNum)
        ? String(lastFolioNum + 1)
        : "";
    const nextFecha = last
      ? addDaysISO(last.fechaVencimiento, frecuencia === "SEMANAL" ? 7 : 30)
      : fechaPrimerCheque;
    const restante = Math.max(0, totalOperacion - totalChequesGirados);

    setCheques((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}-${prev.length}`,
        numeroCheque: nextFolio,
        bancoEmisor: last?.bancoEmisor || bancoAsistente || "GBV CAPITALES",
        fechaVencimiento: nextFecha,
        montoCheque: restante,
      },
    ]);
  };

  const handleRemoveRow = (id: string) => {
    if (cheques.length <= 1) return;
    setCheques((prev) => prev.filter((r) => r.id !== id));
  };

  const handleUpdateRow = (id: string, patch: Partial<ChequeLoteRow>) => {
    setCheques((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleAddFacturaAlLote = () => {
    if (!addFacturaId) return;
    if (!selectedIds.includes(addFacturaId)) {
      setSelectedIds((prev) => [...prev, addFacturaId]);
    }
    setAddFacturaId("");
  };

  const handleRemoveFacturaDelLote = (fid: string) => {
    if (selectedIds.length <= 1) return;
    setSelectedIds((prev) => prev.filter((id) => id !== fid));
  };

  const exceso = totalChequesGirados > totalOperacion;
  const menorQueInteres = totalChequesGirados < interesTotal;
  const cuadreExacto = totalChequesGirados === totalOperacion && totalOperacion > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (facturasSeleccionadas.length === 0) {
      setErrorMsg("Debe incluir al menos una factura.");
      return;
    }
    if (exceso) {
      setErrorMsg(
        `El Total Cheques Girados (${formatCLP(totalChequesGirados)}) excede el Total a Documentar (${formatCLP(totalOperacion)}). Ajuste los montos o el campo de intereses.`
      );
      return;
    }
    if (menorQueInteres) {
      setErrorMsg(
        `El Total Cheques Girados (${formatCLP(totalChequesGirados)}) no cubre los Intereses por Mora (${formatCLP(interesTotal)}).`
      );
      return;
    }
    for (const c of cheques) {
      if (!c.numeroCheque.trim() || !c.bancoEmisor.trim() || !c.fechaVencimiento || c.montoCheque <= 0) {
        setErrorMsg("Complete N° Cheque, Banco Emisor, Fecha Cobro y Monto > $0 en todas las filas.");
        return;
      }
    }

    startTransition(async () => {
      const res = await emitirCanjeChequesLoteAction({
        facturas: facturasSeleccionadas.map((f) => ({
          facturaId: f.id,
          saldoPendiente: getSaldoPendiente(f),
        })),
        interesTotal,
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
    });
  };

  if (!isOpen || !proveedorInfo) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-4 backdrop-blur-xs">
      <div className="w-[96vw] max-w-5xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-600 text-white shadow-xs">
              <CreditCard className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Documentación / Canje Agrupado con Cheques (Estilo Flexline)
              </h3>
              <p className="text-xs text-slate-500">
                {proveedorInfo.razon_social} ({formatRutDisplay(proveedorInfo.rut_proveedor)}) ·{" "}
                <span className="font-semibold text-amber-700">
                  {facturasSeleccionadas.length} factura(s) en lote FIFO
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors"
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

            {/* Selector opcional para sumar más facturas pendientes del mismo proveedor */}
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

          {/* 2. Campo Global Intereses por Mora Total */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 items-center">
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                2. Intereses por Mora Total ($ CLP)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
                  $
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatMilesInput(interesTotal)}
                  onChange={(e) => setInteresTotal(parseMilesInput(e.target.value))}
                  className="h-9 w-full rounded-lg border border-amber-300 bg-white pl-7 pr-3 text-sm font-mono font-bold text-slate-900 focus:border-amber-500 focus:outline-none"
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

          {/* 3. Asistente Rápido de Generación de Cuotas / Cheques */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
              <Sparkles className="h-3.5 w-3.5 text-[#E05A10]" />
              3. Asistente Rápido de Generación de Cheques
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Cant. Cheques
                </label>
                <input
                  type="number"
                  min={1}
                  max={36}
                  value={cantCheques}
                  onChange={(e) => setCantCheques(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  N° Cheque Inicial
                </label>
                <input
                  type="text"
                  placeholder="Ej: 7963"
                  value={folioInicial}
                  onChange={(e) => setFolioInicial(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-mono"
                />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Banco Emisor
                </label>
                <input
                  type="text"
                  list="bancos-canje-list"
                  value={bancoAsistente}
                  onChange={(e) => setBancoAsistente(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Fecha 1er Cheque
                </label>
                <input
                  type="date"
                  value={fechaPrimerCheque}
                  onChange={(e) => setFechaPrimerCheque(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Frecuencia
                </label>
                <select
                  value={frecuencia}
                  onChange={(e) => setFrecuencia(e.target.value as "SEMANAL" | "MENSUAL")}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs"
                >
                  <option value="SEMANAL">Semanal (7 días)</option>
                  <option value="MENSUAL">Mensual (30 días)</option>
                </select>
              </div>
              <div>
                <button
                  type="button"
                  onClick={handleGenerarIguales}
                  className="h-8 w-full inline-flex items-center justify-center gap-1 rounded-md bg-slate-900 hover:bg-slate-800 px-2.5 text-xs font-bold text-white transition-colors"
                >
                  <Banknote className="h-3.5 w-3.5" />
                  Generar Cheques Iguales
                </button>
              </div>
            </div>
            <datalist id="bancos-canje-list">
              {bancosList.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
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
                    <th className="py-2 px-3">N° Cheque *</th>
                    <th className="py-2 px-3">Banco / Entidad Emisora *</th>
                    <th className="py-2 px-3">Fecha Cobro *</th>
                    <th className="py-2 px-3 text-right">Monto Total Cheque ($ CLP) *</th>
                    <th className="py-2 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cheques.map((row, idx) => (
                    <tr key={row.id} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 font-mono text-slate-400">{idx + 1}</td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          required
                          placeholder="Ej: 7963"
                          value={row.numeroCheque}
                          onChange={(e) =>
                            handleUpdateRow(row.id, { numeroCheque: e.target.value })
                          }
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs font-mono font-semibold"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          required
                          list="bancos-canje-list"
                          placeholder="Banco o Institución"
                          value={row.bancoEmisor}
                          onChange={(e) =>
                            handleUpdateRow(row.id, { bancoEmisor: e.target.value })
                          }
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <div className="relative">
                          <Calendar className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="date"
                            required
                            value={row.fechaVencimiento}
                            onChange={(e) =>
                              handleUpdateRow(row.id, { fechaVencimiento: e.target.value })
                            }
                            className="h-8 w-full rounded border border-slate-300 bg-white pl-7 pr-2 text-xs font-mono"
                          />
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          value={formatMilesInput(row.montoCheque)}
                          onChange={(e) =>
                            handleUpdateRow(row.id, {
                              montoCheque: parseMilesInput(e.target.value),
                            })
                          }
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-right text-xs font-mono font-bold text-slate-900"
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          disabled={cheques.length <= 1}
                          onClick={() => handleRemoveRow(row.id)}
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

          {/* Botones */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isPending || exceso || menorQueInteres || totalChequesGirados <= 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Confirmar Canje Agrupado ({cheques.length} cheque{cheques.length === 1 ? "" : "s"})
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
