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
import {
  pagarChequeIndividualAction,
  revalidateComprasRoutesAction,
} from "@/actions/facturas-compras.actions";
import { waitForAuthenticatedSession } from "@/lib/fetchAllAuthenticated";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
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
  facturas: Array<{
    id: string;
    folio: number;
    montoCapital: number;
    montoInteres: number;
    montoTotal: number;
  }>;
  primaryFacturaId: string;
}

interface PagarChequeIndividualModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (info?: { numeroCheque: string; facturasSaldadasIds: string[] }) => void;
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
      const session = await waitForAuthenticatedSession();

      if (session?.access_token) {
        const nowIso = new Date().toISOString();
        const usuarioNombre =
          session.user?.user_metadata?.nombre ||
          session.user?.email ||
          "Sistema";

        // Resolver IDs de tramos activos (usando chequeIds agrupados o respaldo en vivo por numero_cheque sin exigir banco_emisor exacto)
        let effectiveChequeIds = cheque.chequeIds.filter(Boolean);
        if (effectiveChequeIds.length === 0) {
          const { data: liveTramos } = await supabaseBrowser
            .from("cheques_compras")
            .select("id, estado")
            .eq("numero_cheque", String(cheque.numeroCheque).trim());

          effectiveChequeIds = (liveTramos || [])
            .filter((r) =>
              ["EMITIDO", "PENDIENTE"].includes(
                String((r as Record<string, unknown>).estado || "EMITIDO")
                  .trim()
                  .toUpperCase()
              )
            )
            .map((r) => String((r as Record<string, unknown>).id));
        }

        const numChequeClean = String(cheque.numeroCheque || "").trim();
        const compRef = `Cheque #${numChequeClean} (${cheque.bancoEmisor})`;

        // Paso 1: Actualizar cheques_compras ANTES de insertar en pagos_facturas_compras (columnas seguras)
        if (numChequeClean) {
          const { error: errChkNum } = await supabaseBrowser
            .from("cheques_compras")
            .update({
              estado: "COBRADO",
              fecha_pago_real: fechaPagoReal,
            })
            .eq("numero_cheque", numChequeClean)
            .in("estado", ["EMITIDO", "PENDIENTE"]);

          if (errChkNum) {
            const retryChkNum = await supabaseBrowser
              .from("cheques_compras")
              .update({ estado: "COBRADO" })
              .eq("numero_cheque", numChequeClean)
              .in("estado", ["EMITIDO", "PENDIENTE"]);
            if (retryChkNum.error) {
              setErrorMsg(
                `No se pudo actualizar el cheque #${numChequeClean} en cheques_compras: ${retryChkNum.error.message}`
              );
              return;
            }
          }
        }

        if (effectiveChequeIds.length > 0) {
          const { error: errChk } = await supabaseBrowser
            .from("cheques_compras")
            .update({
              estado: "COBRADO",
              fecha_pago_real: fechaPagoReal,
            })
            .in("id", effectiveChequeIds);

          if (errChk) {
            const retryChk = await supabaseBrowser
              .from("cheques_compras")
              .update({ estado: "COBRADO" })
              .in("id", effectiveChequeIds);
            if (retryChk.error) {
              setErrorMsg(
                `No se pudo actualizar los tramos del cheque: ${retryChk.error.message}`
              );
              return;
            }
          }
        }

        // Paso 2: Actualizar facturas asociadas en facturas_compras ANTES de insertar en pagos_facturas_compras
        const facturasSaldadasIds: string[] = [];
        for (const fac of cheque.facturas) {
          const { data: remRows } = await supabaseBrowser
            .from("cheques_compras")
            .select("id, monto_capital, monto_cheque, fecha_vencimiento, estado, numero_cheque")
            .eq("factura_id", fac.id)
            .in("estado", ["EMITIDO", "PENDIENTE"]);

          const remaining = (remRows || []).filter(
            (r) =>
              String((r as Record<string, unknown>).numero_cheque || "").trim() !==
              numChequeClean
          );

          if (remaining.length === 0) {
            facturasSaldadasIds.push(fac.id);
            const fullUpd: Record<string, unknown> = {
              estado: "PAGADA",
              saldo_pendiente: 0,
              monto_saldo: 0,
              fecha_pago_real: fechaPagoReal,
              updated_at: nowIso,
            };
            const { error: errFac } = await supabaseBrowser
              .from("facturas_compras")
              .update(fullUpd)
              .eq("id", fac.id);
            if (errFac) {
              delete fullUpd.saldo_pendiente;
              delete fullUpd.fecha_pago_real;
              const { error: errFac2 } = await supabaseBrowser
                .from("facturas_compras")
                .update(fullUpd)
                .eq("id", fac.id);
              if (errFac2) {
                const { error: errFacMin } = await supabaseBrowser
                  .from("facturas_compras")
                  .update({
                    estado: "PAGADA",
                    monto_saldo: 0,
                    updated_at: nowIso,
                  })
                  .eq("id", fac.id);
                if (errFacMin) {
                  setErrorMsg(
                    `No se pudo actualizar la factura #${fac.folio} a PAGADA: ${errFacMin.message}`
                  );
                  return;
                }
              }
            }
          } else {
            const nextFecha = remaining
              .map((r) => String((r as Record<string, unknown>).fecha_vencimiento || ""))
              .filter(Boolean)
              .sort()[0];
            const saldoRestante = remaining.reduce(
              (s, r) =>
                s +
                Math.round(
                  Number(
                    (r as Record<string, unknown>).monto_capital ??
                      (r as Record<string, unknown>).monto_cheque ??
                      0
                  )
                ),
              0
            );
            const partUpd: Record<string, unknown> = {
              estado: "CHEQUE",
              saldo_pendiente: saldoRestante,
              monto_saldo: saldoRestante,
              updated_at: nowIso,
            };
            if (nextFecha) {
              partUpd.fecha_vencimiento_cheque = nextFecha;
              partUpd.fecha_vencimiento = nextFecha;
            }
            const { error: errPart } = await supabaseBrowser
              .from("facturas_compras")
              .update(partUpd)
              .eq("id", fac.id);
            if (errPart) {
              delete partUpd.saldo_pendiente;
              const { error: errPart2 } = await supabaseBrowser
                .from("facturas_compras")
                .update(partUpd)
                .eq("id", fac.id);
              if (errPart2) {
                setErrorMsg(
                  `No se pudo actualizar saldo restante de factura #${fac.folio}: ${errPart2.message}`
                );
                return;
              }
            }
          }
        }

        // Seguridad adicional contra registros legacy sin vínculo en cheques_compras
        if (numChequeClean) {
          const { error: errLegacy } = await supabaseBrowser
            .from("facturas_compras")
            .update({
              estado: "PAGADA",
              saldo_pendiente: 0,
              monto_saldo: 0,
              fecha_pago_real: fechaPagoReal,
              updated_at: nowIso,
            })
            .eq("numero_cheque", numChequeClean)
            .neq("estado", "PAGADA");

          if (errLegacy) {
            await supabaseBrowser
              .from("facturas_compras")
              .update({
                estado: "PAGADA",
                monto_saldo: 0,
                updated_at: nowIso,
              })
              .eq("numero_cheque", numChequeClean)
              .neq("estado", "PAGADA");
          }
        }

        // Paso 3: Inserción Idempotente (Anti-Duplicados) en pagos_facturas_compras
        let dupRows: Array<Record<string, unknown>> | null = null;
        const dupByOr = await supabaseBrowser
          .from("pagos_facturas_compras")
          .select("*")
          .eq("modalidad", "CHEQUE")
          .or(
            `numero_cheque.eq.${numChequeClean},comprobante_ref.ilike.%#${numChequeClean}%,comprobante_ref.ilike.%CHK-${numChequeClean}%`
          )
          .limit(10);

        if (!dupByOr.error && dupByOr.data) {
          dupRows = dupByOr.data as Array<Record<string, unknown>>;
        } else {
          const dupByRef = await supabaseBrowser
            .from("pagos_facturas_compras")
            .select("*")
            .eq("comprobante_ref", compRef)
            .limit(10);
          if (dupByRef.data) {
            dupRows = dupByRef.data as Array<Record<string, unknown>>;
          }
        }

        const foliosLista = cheque.facturas.map((f) => f.folio);
        const foliosStr = foliosLista.join(", ");
        const facturasDetalle = cheque.facturas.map((f) => ({
          folio: f.folio,
          factura_id: f.id,
          monto_capital: f.montoCapital,
          monto_interes: f.montoInteres,
          monto_total: f.montoTotal,
        }));
        const beneficiarioPago =
          cheque.esFactoring && cheque.factoringNombre
            ? cheque.factoringNombre
            : cheque.razonSocialProveedor;
        const obsFinal =
          observacion.trim() ||
          `Cheque #${numChequeClean} cobrado — ${cheque.facturas.length} factura(s): FAC #${foliosLista.join(", #")}`;

        let skipInsertPago = false;
        if (dupRows && dupRows.length > 0) {
          const existingPago = dupRows[0];
          const existingFacIds = new Set<string>(
            [
              existingPago.factura_id,
              ...(Array.isArray(existingPago.facturas_ids)
                ? existingPago.facturas_ids
                : []),
            ]
              .filter(Boolean)
              .map(String)
          );
          const existingFolios = new Set<string>(
            String(existingPago.folios_asociados || "")
              .split(",")
              .map((s) => s.trim().replace(/^#/, ""))
              .filter(Boolean)
          );
          const obsMatch = String(existingPago.observacion || "").match(/#\d+/g);
          if (obsMatch) {
            for (const m of obsMatch) existingFolios.add(m.replace("#", ""));
          }

          const nuevasFacturas = cheque.facturas.filter(
            (f) => !existingFacIds.has(f.id) && !existingFolios.has(String(f.folio))
          );

          if (nuevasFacturas.length === 0) {
            skipInsertPago = true;
          } else {
            const montoNuevo = nuevasFacturas.reduce((s, f) => s + f.montoTotal, 0);
            const capNuevo = nuevasFacturas.reduce((s, f) => s + f.montoCapital, 0);
            const intNuevo = nuevasFacturas.reduce((s, f) => s + f.montoInteres, 0);

            const mergedIds = Array.from(
              new Set([...Array.from(existingFacIds), ...cheque.facturas.map((f) => f.id)])
            );
            const mergedFolios = Array.from(
              new Set([
                ...Array.from(existingFolios),
                ...foliosLista.map((f) => String(f)),
              ])
            );
            const prevDetalle = Array.isArray(existingPago.facturas_detalle)
              ? (existingPago.facturas_detalle as Array<Record<string, unknown>>)
              : [];
            const mergedDetalle = [
              ...prevDetalle,
              ...nuevasFacturas.map((f) => ({
                folio: f.folio,
                factura_id: f.id,
                monto_capital: f.montoCapital,
                monto_interes: f.montoInteres,
                monto_total: f.montoTotal,
              })),
            ];

            const updPagoFull: Record<string, unknown> = {
              facturas_ids: mergedIds,
              folios_asociados: mergedFolios.join(", "),
              facturas_detalle: mergedDetalle,
              monto_pago: Math.round(Number(existingPago.monto_pago || 0)) + montoNuevo,
              monto_capital:
                Math.round(Number(existingPago.monto_capital || 0)) + capNuevo,
              monto_interes:
                Math.round(Number(existingPago.monto_interes || 0)) + intNuevo,
              observacion: `Cheque #${numChequeClean} cobrado — ${mergedFolios.length} factura(s): FAC #${mergedFolios.join(", #")}`,
            };

            const { error: updPagoErr } = await supabaseBrowser
              .from("pagos_facturas_compras")
              .update(updPagoFull)
              .eq("id", String(existingPago.id));

            if (updPagoErr) {
              const { error: updMinErr } = await supabaseBrowser
                .from("pagos_facturas_compras")
                .update({
                  monto_pago: updPagoFull.monto_pago,
                  observacion: updPagoFull.observacion,
                })
                .eq("id", String(existingPago.id));
              if (updMinErr) {
                setErrorMsg(
                  `No se pudo actualizar el pago histórico existente: ${updMinErr.message}`
                );
                return;
              }
            }
            skipInsertPago = true;
          }
        }

        const pagoPayloadFull: Record<string, unknown> = {
          id: crypto.randomUUID(),
          factura_id: cheque.primaryFacturaId,
          facturas_ids: cheque.facturas.map((f) => f.id),
          folios_asociados: foliosStr,
          facturas_detalle: facturasDetalle,
          monto_pago: cheque.montoTotal,
          monto_capital: cheque.montoCapital,
          monto_interes: cheque.montoInteres,
          fecha_pago: fechaPagoReal,
          modalidad: "CHEQUE",
          numero_cheque: numChequeClean,
          banco_emisor: cheque.bancoEmisor,
          beneficiario_pago: beneficiarioPago,
          comprobante_ref: compRef,
          observacion: obsFinal,
          usuario_nombre: usuarioNombre,
          pagado_por: usuarioNombre,
          created_at: nowIso,
        };

        let pagoErrMsg: string | null = null;
        if (!skipInsertPago) {
          const { error: errPago1 } = await supabaseBrowser
            .from("pagos_facturas_compras")
            .insert(pagoPayloadFull);

          if (errPago1) {
            const pagoCompat: Record<string, unknown> = {
              id: pagoPayloadFull.id,
              factura_id: cheque.primaryFacturaId,
              monto_pago: cheque.montoTotal,
              monto_capital: cheque.montoCapital,
              monto_interes: cheque.montoInteres,
              fecha_pago: fechaPagoReal,
              modalidad: "CHEQUE",
              numero_cheque: numChequeClean,
              banco_emisor: cheque.bancoEmisor,
              beneficiario_pago: beneficiarioPago,
              comprobante_ref: compRef,
              observacion: obsFinal,
              pagado_por: usuarioNombre,
              created_at: nowIso,
            };
            const retryPago1 = await supabaseBrowser
              .from("pagos_facturas_compras")
              .insert(pagoCompat);
            if (retryPago1.error) {
              const pagoMinimal = {
                id: pagoPayloadFull.id,
                factura_id: cheque.primaryFacturaId,
                monto_pago: cheque.montoTotal,
                fecha_pago: fechaPagoReal,
                modalidad: "CHEQUE",
                comprobante_ref: compRef,
                observacion: obsFinal,
                created_at: nowIso,
              };
              const retryMin = await supabaseBrowser
                .from("pagos_facturas_compras")
                .insert(pagoMinimal);
              if (retryMin.error) {
                pagoErrMsg = retryMin.error.message;
              }
            }
          }
        }

        if (pagoErrMsg) {
          setErrorMsg(`No se pudo registrar el pago en histórico: ${pagoErrMsg}`);
          return;
        }

        await revalidateComprasRoutesAction().catch(() => null);
        onSuccess({ numeroCheque: numChequeClean, facturasSaldadasIds });
        onClose();
        return;
      }

      const res = await pagarChequeIndividualAction({
        chequeIds: cheque.chequeIds,
        facturaIds: cheque.facturas.map((f) => f.id),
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

      onSuccess({
        numeroCheque: String(cheque.numeroCheque || "").trim(),
        facturasSaldadasIds: cheque.facturas.map((f) => f.id),
      });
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
              <span className="text-slate-500">Documento a Pagar:</span>
              <strong className="font-mono text-slate-900">
                Cheque #{cheque.numeroCheque} — {cheque.bancoEmisor}
              </strong>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Beneficiario:</span>
              <strong className="text-slate-900 text-right">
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

            <div className="border-t border-slate-200 pt-2 space-y-1">
              <div className="text-[11px] font-bold text-slate-600">
                Facturas impactadas ({cheque.facturas.length}):
              </div>
              <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                {cheque.facturas.map((fac) => (
                  <div
                    key={fac.id}
                    className="flex items-center justify-between px-2.5 py-1 text-[11px]"
                  >
                    <span className="font-mono font-bold text-slate-800">
                      FAC #{fac.folio}
                    </span>
                    <span className="font-mono text-slate-700">
                      {formatCLP(fac.montoTotal)}
                    </span>
                  </div>
                ))}
              </div>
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
              <span>Monto Total Cheque (Cargo Bancario):</span>
              <span className="font-mono">{formatCLP(cheque.montoTotal)}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Fecha Real de Cobro en Banco *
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
