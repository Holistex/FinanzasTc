/**
 * Helper centralizado de control de acceso basado en roles y permisos (RBAC).
 * Usado en Server Components, Client Components y Server Actions.
 */

export type AccessLevel = "GESTION" | "LECTURA" | "SIN_ACCESO";

export interface ModuleAccessResult {
  canView: boolean;
  canManage: boolean;
  isReadOnly: boolean;
}

export interface UserAccessSubject {
  tipo_perfil?: string;
  perfil?: string;
  esAdmin?: boolean;
  permisos?: Record<string, string>;
}

const KEY_ALIASES: Record<string, string[]> = {
  ventas_global: ["ventas_tensacon"],
  ventas_tensacon: ["ventas_global"],
  reportes_ventas: ["ventas_global", "ventas_tensacon", "facturas_ventas", "gestion_cobranza"],
  compras_global: ["compras_tensacon"],
  compras_tensacon: ["compras_global"],
  historico_pagos_compras: ["historico_pagos"],
  historico_pagos: ["historico_pagos_compras"],
  garantias_boletas: ["boletas_garantias", "gestion_garantias"],
  boletas_garantias: ["garantias_boletas", "gestion_garantias"],
  garantias_polizas: ["polizas_garantias", "gestion_garantias"],
  polizas_garantias: ["garantias_polizas", "gestion_garantias"],
  garantias_reportes: ["reportes_garantias", "gestion_garantias"],
  reportes_garantias: ["garantias_reportes", "gestion_garantias"],
  mantenedor_factoring: ["mantenedores"],
  mantenedores: ["mantenedor_factoring"],
  mantenedor_mandantes_companias: ["mandantes_companias"],
  mandantes_companias: ["mantenedor_mandantes_companias"],
  maestro_usuarios: ["configuracion_adm"],
  adm_perfiles: ["configuracion_adm"],
  configuracion_adm: ["adm_perfiles", "maestro_usuarios"],
};

function classifyRawPermission(rawValue?: string | null): AccessLevel {
  if (!rawValue) return "SIN_ACCESO";
  const raw = String(rawValue).trim().toUpperCase();
  if (
    raw === "GESTION" ||
    raw === "EDICION" ||
    raw === "EDICION_ESCRITURA" ||
    raw === "ESCRITURA" ||
    raw === "ADMIN" ||
    raw === "TOTAL"
  ) {
    return "GESTION";
  }
  if (
    raw === "LECTURA" ||
    raw === "SOLO_LECTURA" ||
    raw === "SOLO LECTURA" ||
    raw === "CONSULTA" ||
    raw === "VER"
  ) {
    return "LECTURA";
  }
  return "SIN_ACCESO";
}

export function getModulePermission(
  user: UserAccessSubject | null | undefined,
  moduleKey: string
): AccessLevel {
  if (!user || !moduleKey) return "SIN_ACCESO";

  const perfil = String(user.tipo_perfil || user.perfil || "")
    .trim()
    .toUpperCase();
  if (user.esAdmin || perfil === "ADMINISTRADOR") {
    return "GESTION";
  }

  const permisos = user.permisos || {};
  const rawValue = permisos[moduleKey];
  if (rawValue === undefined || rawValue === null || rawValue === "") {
    return "SIN_ACCESO";
  }
  return classifyRawPermission(rawValue);
}

export function getModuleAccess(
  user: UserAccessSubject | null | undefined,
  moduleKeys: string[]
): ModuleAccessResult {
  if (!user) return { canView: false, canManage: false, isReadOnly: false };

  const perfil = String(user.tipo_perfil || user.perfil || "")
    .trim()
    .toUpperCase();
  if (user.esAdmin || perfil === "ADMINISTRADOR") {
    return { canView: true, canManage: true, isReadOnly: false };
  }

  const permisos = user.permisos || {};
  let highest: AccessLevel = "SIN_ACCESO";

  for (const key of moduleKeys) {
    const candidates = [key, ...(KEY_ALIASES[key] || [])];
    for (const candidate of candidates) {
      const level = classifyRawPermission(permisos[candidate]);
      if (level === "GESTION") {
        highest = "GESTION";
        break;
      }
      if (level === "LECTURA") {
        highest = "LECTURA";
      }
    }
    if (highest === "GESTION") break;
  }

  return {
    canView: highest === "GESTION" || highest === "LECTURA",
    canManage: highest === "GESTION",
    isReadOnly: highest === "LECTURA",
  };
}

export interface SubmoduleTabDef {
  id: string;
  label: string;
}

export const SUBMODULE_TABS: Record<string, SubmoduleTabDef[]> = {
  // A. VENTAS TENSACON
  facturas_ventas: [
    { id: "pendientes", label: "Facturas Pendientes / Deuda" },
    { id: "pagadas", label: "Facturas Pagadas" },
    { id: "fac_nc", label: "FAC / NC" },
    { id: "resumen", label: "Resumen" },
    { id: "emitidas_mes", label: "Emitidas del Mes" },
  ],
  gestion_cobranza: [
    { id: "pendientes", label: "Facturas Pendientes / Cartera" },
    { id: "historial", label: "Cobranzas / Historial" },
    { id: "semana", label: "Gestión por Semana" },
    { id: "cobranza_cliente", label: "Cobranza por Cliente" },
  ],
  reportes_ventas: [
    { id: "evolucion", label: "Evolución Deuda vs Recaudación" },
    { id: "deuda_clientes", label: "Deuda Clientes" },
  ],

  // B. COMPRAS TENSACON
  facturas_compras: [
    { id: "cartera", label: "Facturas Pendientes / Cartera" },
    { id: "relacionada", label: "Emp. Relacionada" },
    { id: "cheques", label: "Cheques" },
    { id: "factoring", label: "Factoring" },
    { id: "confirming", label: "Confirming" },
    { id: "fac_nc", label: "FAC/NC" },
  ],
  deuda_proveedores: [
    { id: "deuda_proveedores", label: "Deuda Proveedores" },
    { id: "analisis_proveedor", label: "Análisis Proveedor" },
    { id: "factoring_confirming", label: "Factoring/Confirming" },
  ],

  // C. TESORERÍA
  tesoreria_saldos: [
    { id: "por_clasificar", label: "Líneas por clasificar" },
    { id: "clasificados", label: "Movimientos Clasificados" },
    { id: "abonos", label: "Abonos" },
  ],

  // D. GESTIÓN GARANTÍAS
  garantias_boletas: [
    { id: "vigentes", label: "Vigentes / Por Renovar" },
    { id: "vencidas", label: "No Renovadas / Vencidas" },
  ],
  garantias_polizas: [
    { id: "vigentes", label: "Vigentes / Por Renovar" },
    { id: "vencidas", label: "No Renovadas / Vencidas" },
  ],
  garantias_reportes: [
    { id: "polizas", label: "Pólizas" },
    { id: "boletas", label: "Boletas" },
  ],

  // E. REG. LITIGIOS
  litigios_multas: [
    { id: "pendientes", label: "Pendientes" },
    { id: "pagadas", label: "Pagadas" },
  ],
  litigios_comparendos: [
    { id: "pendientes", label: "Pendientes" },
    { id: "pagadas", label: "Pagadas / Acuerdos Saldados" },
  ],
  litigios_juicios: [
    { id: "pendientes", label: "En Tramitación / Pendientes" },
    { id: "finalizados", label: "Finalizados / Concluidos" },
  ],

  // F. CONFIGURACIÓN
  mantenedor_factoring: [
    { id: "factoring_clientes", label: "Factoring Clientes" },
    { id: "factoring_proveedores", label: "Factoring Proveedores" },
    { id: "confirming", label: "Confirming" },
    { id: "bancos", label: "Bancos" },
  ],
  mantenedor_mandantes_companias: [
    { id: "mandantes", label: "Mandantes" },
    { id: "companias", label: "Compañías" },
    { id: "estados_boletas", label: "Estados Boletas" },
    { id: "estados_polizas", label: "Estados Pólizas" },
  ],
};

export function getModuleTabKey(moduleId: string): string {
  return `${moduleId}_tabs`;
}

/**
 * Extrae las pestañas permitidas para un submódulo desde un objeto `permisos`.
 * Regla Deny-by-Default: si la clave `<moduleId>_tabs` no existe (o es nueva), retorna []
 * hasta que el Administrador la habilite explícitamente.
 */
export function parseAllowedTabsFromPermisos(
  permisos: Record<string, unknown> | null | undefined,
  moduleId: string
): string[] {
  const tabsDef = SUBMODULE_TABS[moduleId];
  if (!tabsDef || tabsDef.length === 0) return [];

  const validIds = new Set(tabsDef.map((t) => t.id));
  const raw = permisos?.[getModuleTabKey(moduleId)];

  if (raw === undefined || raw === null) {
    return [];
  }

  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter((id) => validIds.has(id));
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "") return [];
    return trimmed
      .split(",")
      .map((s) => s.trim())
      .filter((id) => validIds.has(id));
  }

  return [];
}

/**
 * Devuelve los IDs de pestañas internas habilitadas para el usuario en un submódulo dado.
 */
export function getAllowedTabsForModule(
  user: UserAccessSubject | null | undefined,
  moduleId: string,
  fallbackModuleKeys: string[] = []
): string[] {
  const tabsDef = SUBMODULE_TABS[moduleId];
  if (!tabsDef || tabsDef.length === 0) return [];
  if (!user) return [];

  const perfil = String(user.tipo_perfil || user.perfil || "")
    .trim()
    .toUpperCase();
  if (user.esAdmin || perfil === "ADMINISTRADOR") {
    return tabsDef.map((t) => t.id);
  }

  const { canView } = getModuleAccess(user, [moduleId, ...fallbackModuleKeys]);
  if (!canView) return [];

  return parseAllowedTabsFromPermisos(user.permisos, moduleId);
}
