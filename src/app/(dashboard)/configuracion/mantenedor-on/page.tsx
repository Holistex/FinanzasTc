import React from "react";
import {
  getComercialesDisponiblesAction,
  getMantenedorOnAction,
} from "@/actions/mantenedor-on.actions";
import { getServerUserSession } from "@/lib/auth/session";
import { getModuleAccess } from "@/lib/permissions";
import { MantenedorOnClient } from "./_components/mantenedor-on-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MantenedorOnPage() {
  const [onList, comercialesList, session] = await Promise.all([
    getMantenedorOnAction(),
    getComercialesDisponiblesAction(),
    getServerUserSession(),
  ]);

  const { canManage } = getModuleAccess(session, [
    "mantenedor_on",
    "configuracion_adm",
  ]);

  return (
    <MantenedorOnClient
      initialData={onList}
      initialComerciales={comercialesList}
      canManage={canManage}
    />
  );
}
