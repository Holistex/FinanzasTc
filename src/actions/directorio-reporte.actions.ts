"use server";

import { getServerUserSession } from "@/lib/auth/session";
import {
  getFacturasVentasResumenAction,
  getFacturasFactoringClientesAction,
} from "@/actions/facturas-ventas.actions";
import {
  getDeudaProveedoresMensualAction,
  DeudaProveedoresResponse,
} from "@/actions/deuda-proveedores.actions";
import {
  getCartolasBancariasAction,
  CartolasTesoreriaResponse,
} from "@/actions/tesoreria.actions";
import {
  getPolizasGarantiasAction,
  getBoletasGarantiasAction,
} from "@/actions/garantias.actions";
import {
  FacturaVenta,
  GarantiaItemWithRelations,
  GarantiasKpiSummary,
} from "@/types/database.types";

export interface DatosInformeDirectorio {
  ventas: FacturaVenta[];
  factoringClientes: FacturaVenta[];
  deudaProveedores: DeudaProveedoresResponse;
  tesoreria: CartolasTesoreriaResponse;
  polizas: {
    items: GarantiaItemWithRelations[];
    kpis: GarantiasKpiSummary;
  };
  boletas: {
    items: GarantiaItemWithRelations[];
    kpis: GarantiasKpiSummary;
  };
  emittedBy: {
    nombre: string;
    perfil: string;
  };
}

export async function getDatosInformeDirectorioAction(): Promise<{
  success: boolean;
  data?: DatosInformeDirectorio;
  error?: string;
}> {
  try {
    const session = await getServerUserSession();
    const rawSession = session as unknown as Record<string, unknown> | null;
    const perfilNombre = String(
      rawSession?.tipo_perfil ||
        session?.perfil ||
        rawSession?.role ||
        ""
    )
      .trim()
      .toUpperCase();

    if (
      !session ||
      (perfilNombre !== "ADMINISTRADOR" && perfilNombre !== "LECTOR")
    ) {
      return {
        success: false,
        error:
          "Acceso denegado: Solo los perfiles ADMINISTRADOR y LECTOR pueden generar el Informe de Directorio.",
      };
    }

    const [
      ventas,
      factoringClientes,
      deudaProveedores,
      tesoreria,
      polizas,
      boletas,
    ] = await Promise.all([
      getFacturasVentasResumenAction(),
      getFacturasFactoringClientesAction(),
      getDeudaProveedoresMensualAction(),
      getCartolasBancariasAction(),
      getPolizasGarantiasAction(),
      getBoletasGarantiasAction(),
    ]);

    return {
      success: true,
      data: {
        ventas: ventas || [],
        factoringClientes: factoringClientes || [],
        deudaProveedores,
        tesoreria,
        polizas,
        boletas,
        emittedBy: {
          nombre: session.nombre || session.usuario || "Usuario Sistema",
          perfil: perfilNombre,
        },
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error:
        err?.message ||
        "Error inesperado al consolidar los datos del Informe de Directorio.",
    };
  }
}
