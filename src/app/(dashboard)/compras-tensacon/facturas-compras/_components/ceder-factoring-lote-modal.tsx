"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  Layers,
  Loader2,
  X,
} from "lucide-react";
import {
  EmpresaFactoringProveedor,
  FacturaCompra,
} from "@/types/database.types";
import { cederLoteAFactoringAction } from "@/actions/facturas-compras.actions";
import { waitForAuthenticatedSession } from "@/lib/fetchAllAuthenticated";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { formatCLP, formatDateCL, formatRutDisplay } from "@/lib/utils";

export interface CederFactoringLoteResult {
  facturaIds: string[];
  factoringId: string;
  factoringNombre: string;
  fechaVencimientoFactoring: string | null;
}

interface CederFactoringLoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (result: CederFactoringLoteResult) => void;
  facturas: FacturaCompra[];
  factoringProveedores: EmpresaFactoringProveedor[];
  getSaldoPendiente: (f: FacturaCompra) => number;
}

export function CederFactoringLoteModal({
  isOpen,
  onClose,
  onSuccess,
  facturas,
  factoringProveedores,
  getSaldoPendiente,
}: CederFactoringLoteModalProps) {
  const [factoringId, setFactoringId] = useState<string>("");
  const [fechaVcto, setFechaVcto] = useState<string>("");
  const [isPending, setIsPending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setFactoringId(factoringProveedores[0]?.id || "");
    const firstDate = facturas[0]?.fecha_vencimiento || "";
    setFechaVcto(firstDate ? firstDate.slice(0, 10) : "");
  }, [isOpen, factoringProveedores, facturas]);

  if (!isOpen || facturas.length === 0) return null;

  const capitalTotal = facturas.reduce((s, f) => s + getSaldoPendiente(f), 0);
  const selectedFactoring = factoringProveedores.find((f) => f.id === factoringId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!factoringId || !selectedFactoring) {
      setErrorMsg("Debe seleccionar una entidad de Factoring.");
      return;
    }

    setIsPending(true);
    try {
      const facturaIds = facturas.map((f) => f.id);
      const factoringNombre = selectedFactoring.razon_social;
      const fechaVencimientoFactoring = fechaVcto.trim() || null;

      const session = await waitForAuthenticatedSession();
      if (session?.access_token) {
        const nowIso = new Date().toISOString();
        const updatePayload: Record<string, unknown> = {
          estado: "FACTORING",
          modalidad: "FACTORING",
          modalidad_pago: "FACTORING",
          factoring_id: factoringId,
          factoring_nombre: factoringNombre,
          updated_at: nowIso,
        };
        if (fechaVencimientoFactoring) {
          updatePayload.fecha_vencimiento_factoring = fechaVencimientoFactoring;
          updatePayload.fecha_vencimiento = fechaVencimientoFactoring;
        }

        let { error: updErr } = await supabaseBrowser
          .from("facturas_compras")
          .update(updatePayload)
          .in("id", facturaIds);

        if (updErr) {
          delete updatePayload.modalidad;
          delete updatePayload.factoring_nombre;
          delete updatePayload.fecha_vencimiento_factoring;
          const retry = await supabaseBrowser
            .from("facturas_compras")
            .update(updatePayload)
            .in("id", facturaIds);
          updErr = retry.error;
        }

        if (updErr) {
          setErrorMsg(`Error al ceder facturas a Factoring: ${updErr.message}`);
          return;
        }
      } else {
        const res = await cederLoteAFactoringAction({
          facturaIds,
          factoringId,
          factoringNombre,
          fechaVencimientoFactoring,
        });
        if (!res.success) {
          setErrorMsg(res.error || "No fue posible ceder las facturas a Factoring.");
          return;
        }
      }

      onSuccess({
        facturaIds,
        factoringId,
        factoringNombre,
        fechaVencimientoFactoring,
      });
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error inesperado al ceder a Factoring."
      );
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-xs">
      <div className="w-[95vw] max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-slate-200 bg-purple-50/70 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-600 text-white shadow-xs">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Ceder Facturas en Lote a Factoring
              </h3>
              <p className="text-xs text-slate-600">
                {facturas[0].razon_social} ({formatRutDisplay(facturas[0].rut_proveedor)}) ·{" "}
                <strong className="text-purple-700">{facturas.length} factura(s)</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span>Facturas Seleccionadas</span>
              <span className="font-mono text-purple-700">{formatCLP(capitalTotal)}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {facturas.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px]"
                >
                  <strong className="font-mono">#{f.folio}</strong>
                  <span className="text-slate-400">({formatDateCL(f.fecha_vencimiento)})</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {formatCLP(getSaldoPendiente(f))}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Entidad de Factoring Cesionario *
            </label>
            <div className="relative">
              <Building2 className="h-4 w-4 text-purple-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                required
                value={factoringId}
                onChange={(e) => setFactoringId(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs font-semibold text-slate-900 focus:border-purple-500 focus:outline-none"
              >
                <option value="">Seleccionar Factoring...</option>
                {factoringProveedores.map((fp) => (
                  <option key={fp.id} value={fp.id}>
                    {fp.razon_social} ({formatRutDisplay(fp.rut_proveedor)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Fecha Vencimiento Factoring (Opcional)
            </label>
            <div className="relative">
              <Calendar className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                value={fechaVcto}
                onChange={(e) => setFechaVcto(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs font-mono text-slate-900 focus:border-purple-500 focus:outline-none"
              />
            </div>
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
              disabled={isPending || !factoringId}
              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Ceder {facturas.length} Factura(s) a Factoring
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
