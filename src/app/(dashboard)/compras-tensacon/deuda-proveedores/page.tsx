import React from "react";
import { redirect } from "next/navigation";
import { getDeudaProveedoresMensualAction } from "@/actions/deuda-proveedores.actions";
import { getServerUserSession } from "@/lib/auth/session";
import { getModulePermission, getAllowedTabsForModule } from "@/lib/permissions";
import { DeudaProveedoresClient } from "./_components/deuda-proveedores-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DeudaProveedoresPage() {
  const userSession = await getServerUserSession();
  const permission = getModulePermission(userSession, "deuda_proveedores");
  if (permission === "SIN_ACCESO") {
    redirect("/bienvenida");
  }

  const allowedTabs = getAllowedTabsForModule(userSession, "deuda_proveedores");
  const data = await getDeudaProveedoresMensualAction();

  return <DeudaProveedoresClient initialData={data} allowedTabs={allowedTabs} />;
}
