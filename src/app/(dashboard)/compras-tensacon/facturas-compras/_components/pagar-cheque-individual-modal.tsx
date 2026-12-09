"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  CreditCard,
  Loader2,
  X,
} from "lucide-react";
import { pagarChequeIndividualAction } from "@/actions/facturas-compras.actions";
import { formatCLP, formatDateCL, getTodayDateCL } from "@/lib/utils";

export interface ChequeConsolidadoItem {
  key: string;
  chequeIds: string[];
  canjeLoteId: string | null;
  numeroCheque: string;
  bancoEmisor: string;
  fechaVencimiento: string;
  createdAt: string;
  montoCapital: number;
  montoInteres: number;
  montoTotal: number;
  esFactoring: boolean;
  factoringNombre: string | null;
  razonSocialProveedor: string;
  rutProveedor: string;
  facturas: Array<{ id: string; folio: number }>;
  primaryFacturaId: string;
}

interface PagarChequeIndividualModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  cheque: ChequeConsolidadoItem | null;
}

export function PagarChequeIndividualModal({
  isOpen,
  onClose,
  onSuccess,
  cheque,
}: PagarChequeIndividualModalProps) {
  const [fechaPagoReal, setFechaPagoReal] = useState<string>(getTodayDateCL());
  const [observacion, setObservacion] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && cheque) {
      setFechaPagoReal(getTodayDateCL());
      setObservacion("");
      setErrorMsg(null);
    }
  }, [isOpen, cheque]);

  if (!isOpen || !cheque) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!fechaPagoReal) {
      setErrorMsg("Debe seleccionar la fecha real de cobro/pago.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await pagarChequeIndividualAction({
        chequeIds: cheque.chequeIds,
        numeroCheque: cheque.numeroCheque,
        bancoEmisor: cheque.bancoEmisor,
        fechaVencimiento: cheque.fechaVencimiento,
        canjeLoteId: cheque.canjeLoteId,
        fechaPagoReal,
        observacion: observacion.trim() || null,
      });

      if (!res.success) {
        setErrorMsg(res.error || "No fue posible registrar el pago del cheque.");
        return;
      }

      onSuccess();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Error inesperado al pagar cheque.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
      <div className="w-[95vw] max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-emerald-200 bg-linear-to-r from-emerald-600 to-emerald-700 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/20">
              <CreditCard className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold">
                Confirmar Cobro / Pago de Cheque #{cheque.numeroCheque}
              </h3>
              <p className="text-[11px] text-emerald-100">
                {cheque.bancoEmisor} · Vcto: {formatDateCL(cheque.fechaVencimiento)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-emerald-100 hover:bg-white/20 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Beneficiario:</span>
              <strong className="text-slate-900">
                {cheque.esFactoring && cheque.factoringNombre
                  ? `${cheque.factoringNombre} (Factoring)`
                  : cheque.razonSocialProveedor}
              </strong>
            </div>
            {cheque.esFactoring && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Proveedor Origen:</span>
                <span className="text-slate-700 font-medium">
                  {cheque.razonSocialProveedor}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Facturas Cubiertas:</span>
              <span className="font-mono font-semibold text-slate-800">
                {cheque.facturas.map((f) => `FAC #${f.folio}`).join(", ")}
              </span>
            </div>
            <div className="border-t border-slate-200 pt-2 flex items-center justify-between">
              <span className="text-slate-600">Capital:</span>
              <span className="font-mono font-semibold">{formatCLP(cheque.montoCapital)}</span>
            </div>
            {cheque.montoInteres > 0 && (
              <div className="flex items-center justify-between text-amber-700">
                <span>Interés Mora:</span>
                <span className="font-mono font-semibold">+{formatCLP(cheque.montoInteres)}</span>
              </div>
            )}
            <div className="border-t border-slate-200 pt-2 flex items-center justify-between text-sm font-extrabold text-emerald-800">
              <span>Monto Total Cheque a Pagar:</span>
              <span className="font-mono">{formatCLP(cheque.montoTotal)}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Fecha Real de Pago / Cobro en Banco *
            </label>
            <div className="relative">
              <Calendar className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                required
                value={fechaPagoReal}
                onChange={(e) => setFechaPagoReal(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs font-mono text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Observación (Opcional)
            </label>
            <input
              type="text"
              placeholder="Ej: Cobrado en cartola bancaria..."
              value={observacion}
              onChange={(e) => setObservacion(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-800"
            >
              <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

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
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Confirmar Pago ({formatCLP(cheque.montoTotal)})
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
