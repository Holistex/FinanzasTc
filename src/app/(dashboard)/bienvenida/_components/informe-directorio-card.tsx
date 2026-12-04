"use client";

import React, { useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { getDatosInformeDirectorioAction } from "@/actions/directorio-reporte.actions";

export function InformeDirectorioCard() {
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDescargarInforme = async () => {
    setErrorMsg(null);
    setIsGenerating(true);
    try {
      const res = await getDatosInformeDirectorioAction();
      if (!res.success || !res.data) {
        setErrorMsg(
          res.error || "No fue posible consolidar los datos del informe."
        );
        return;
      }

      const { exportInformeDirectorioConsolidadoToPdf } = await import(
        "@/lib/pdf/directorio-consolidado-pdf"
      );
      exportInformeDirectorioConsolidadoToPdf(res.data);
    } catch (err: any) {
      setErrorMsg(
        err?.message || "Ocurrió un error al generar el Informe de Directorio."
      );
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="bg-white border border-slate-200 border-l-4 border-l-[#E05A10] rounded-2xl p-5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-[#E05A10] bg-orange-50 px-2.5 py-0.5 rounded-full">
            DIRECCIÓN DE ADMINISTRACIÓN Y FINANZAS · BOARD REPORT
          </span>
          <h2 className="text-base font-extrabold text-slate-900">
            Informe Consolidado de Finanzas — Reunión de Directorio
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Genera en un solo archivo PDF la presentación ejecutiva completa:
            Ventas y Cobranza, Deuda Factorizada de Clientes, Deuda Proveedores,
            Pagos Semanales (Últimas 4 Semanas) y Reportes Consolidados de
            Garantías (Pólizas y Boletas).
          </p>
        </div>

        <button
          type="button"
          onClick={handleDescargarInforme}
          disabled={isGenerating}
          className="bg-[#0F172A] hover:bg-slate-800 text-white px-5 py-3 rounded-xl font-bold text-xs flex items-center gap-2.5 shadow-sm transition-colors disabled:opacity-60 cursor-pointer shrink-0"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-[#FB923C]" />
              <span>
                Consolidando reportes de Ventas, Compras, Tesorería y
                Garantías...
              </span>
            </>
          ) : (
            <>
              <FileDown className="w-4 h-4 text-[#FB923C]" />
              <span>Descargar Informe de Finanzas</span>
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
