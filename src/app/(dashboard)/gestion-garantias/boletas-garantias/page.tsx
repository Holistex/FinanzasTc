import {
  getBoletasGarantiasAction,
  upsertBoletaGarantiaAction,
  renovarGarantiaAction,
  getHistorialRenovacionesAction,
} from "@/actions/garantias.actions";
import {
  getMandantesAction,
  getCompaniasAction,
  getEstadosGarantiasAction,
} from "@/actions/garantias-mantenedores.actions";
import { getMantenedorOnAction } from "@/actions/mantenedor-on.actions";
import { getBancosAction } from "@/actions/mantenedores.actions";
import { GarantiasModuleView } from "@/components/garantias/garantias-module-view";
import { getServerUserSession } from "@/lib/auth/session";
import { getModuleAccess, getAllowedTabsForModule } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function BoletasGarantiasPage() {
  const [
    session,
    { items, kpis },
    mandantes,
    companias,
    catalogoOn,
    bancos,
    estadosGestion,
  ] = await Promise.all([
    getServerUserSession(),
    getBoletasGarantiasAction(),
    getMandantesAction(),
    getCompaniasAction(),
    getMantenedorOnAction(undefined, "Activos"),
    getBancosAction(undefined, true),
    getEstadosGarantiasAction({ tipoDocumento: "BOLETA", onlyActive: true }),
  ]);

  const { canManage } = getModuleAccess(session, ["garantias_boletas"]);
  const allowedTabs = getAllowedTabsForModule(session, "garantias_boletas", [
    "gestion_garantias",
  ]);
  const esAdministrador =
    String(
      (session as any)?.tipo_perfil ||
        session?.perfil ||
        (session as any)?.role ||
        ""
    )
      .trim()
      .toUpperCase() === "ADMINISTRADOR";

  return (
    <GarantiasModuleView
      tipo="BOLETA"
      initialItems={items}
      initialKpis={kpis}
      mandantes={mandantes}
      companias={companias}
      catalogoOn={catalogoOn}
      bancos={bancos}
      estadosGestion={estadosGestion}
      onFetchAction={getBoletasGarantiasAction}
      onUpsertAction={upsertBoletaGarantiaAction}
      onRenovarAction={renovarGarantiaAction}
      onGetHistorialAction={getHistorialRenovacionesAction}
      canManage={canManage}
      isAdmin={esAdministrador}
      allowedTabs={allowedTabs}
    />
  );
}
