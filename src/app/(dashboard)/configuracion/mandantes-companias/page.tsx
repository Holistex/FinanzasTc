import {
  getMandantesAction,
  getCompaniasAction,
  getEstadosGarantiasAction,
} from "@/actions/garantias-mantenedores.actions";
import { getServerUserSession } from "@/lib/auth/session";
import { MandantesCompaniasClient } from "./_components/mandantes-companias-client";

export const dynamic = "force-dynamic";

export default async function MandantesCompaniasPage() {
  const [mandantes, companias, estadosBoletas, estadosPolizas, session] =
    await Promise.all([
      getMandantesAction(),
      getCompaniasAction(),
      getEstadosGarantiasAction({ tipoDocumento: "BOLETA" }),
      getEstadosGarantiasAction({ tipoDocumento: "POLIZA" }),
      getServerUserSession(),
    ]);

  const role = (session?.perfil || "").toLowerCase();
  const canManage = role.includes("admin") || role.includes("editor");

  return (
    <MandantesCompaniasClient
      initialMandantes={mandantes}
      initialCompanias={companias}
      initialEstadosBoletas={estadosBoletas}
      initialEstadosPolizas={estadosPolizas}
      canManage={canManage}
    />
  );
}
