"use server";

import { getFacturasComprasAction } from "@/actions/facturas-compras.actions";
import { FacturaCompra } from "@/types/database.types";
import {
  buildDeudaProveedoresResponse,
  clasificarEstratosDeudaSync,
  type AgingColor,
  type DeudaMensualItem,
  type DeudaProveedoresKPIs,
  type DeudaProveedoresResponse,
  type EstratoDeudaItem,
} from "@/lib/data/deuda-proveedores.shared";

export type {
  AgingColor,
  DeudaMensualItem,
  DeudaProveedoresKPIs,
  DeudaProveedoresResponse,
  EstratoDeudaItem,
};

export async function clasificarEstratosDeuda(
  facturasPendientes: FacturaCompra[],
  fechaHoy: Date = new Date()
): Promise<EstratoDeudaItem[]> {
  return clasificarEstratosDeudaSync(facturasPendientes, fechaHoy);
}

export async function getDeudaProveedoresMensualAction(): Promise<DeudaProveedoresResponse> {
  const { data: rawCompras } = await getFacturasComprasAction({});
  return buildDeudaProveedoresResponse(rawCompras);
}
