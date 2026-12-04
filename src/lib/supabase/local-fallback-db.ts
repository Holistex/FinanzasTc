import fs from "fs";
import path from "path";
import {
  EmpresaConfirming,
  EmpresaFactoringCliente,
  EmpresaFactoringProveedor,
  FacturaCompra,
  FacturaVenta,
  GestionCobranza,
  NeteoCompra,
  ChequeCompra,
  PagoFactura,
  PerfilUsuario,
  UsuarioSistema,
  PagoCompraHistorico,
  MantenedorMandante,
  MantenedorCompania,
  BoletaGarantia,
  PolizaGarantia,
  HistorialRenovacionGarantia,
  GestionGarantia,
  LitigioMulta,
  LitigioMultaEnunciado,
  LitigioJuicio,
  LitigioAudienciaJuicio,
  LitigioComparendo,
  CuotaComparendo,
  MantenedorON,
  MantenedorBanco,
  MantenedorColaborador,
  MantenedorTipoPago,
  CartolaBancaria,
  CartolaLinea,
  EventoPlataforma,
} from "@/types/database.types";

export interface LocalDatabaseSchema {
  eventos_plataforma?: EventoPlataforma[];
  mantenedor_on?: MantenedorON[];
  mantenedor_bancos?: MantenedorBanco[];
  mantenedor_colaboradores?: MantenedorColaborador[];
  mantenedor_tipos_pago?: MantenedorTipoPago[];
  cartolas_bancarias?: CartolaBancaria[];
  cartolas_lineas?: CartolaLinea[];
  empresa_factoring_cliente: EmpresaFactoringCliente[];
  empresa_factoring_proveedores: EmpresaFactoringProveedor[];
  empresa_confirming: EmpresaConfirming[];
  facturas_ventas: FacturaVenta[];
  facturas_compras: FacturaCompra[];
  neteos_compras: NeteoCompra[];
  cheques_compras: ChequeCompra[];
  pagos_compras?: PagoCompraHistorico[];
  pagos_facturas: PagoFactura[];
  gestiones_cobranza: GestionCobranza[];
  perfiles: PerfilUsuario[];
  usuarios: UsuarioSistema[];
  mantenedor_mandantes?: MantenedorMandante[];
  mantenedor_companias?: MantenedorCompania[];
  boletas_garantias?: BoletaGarantia[];
  polizas_garantias?: PolizaGarantia[];
  historial_renovaciones_garantias?: HistorialRenovacionGarantia[];
  gestiones_garantias?: GestionGarantia[];
  litigios_multas?: LitigioMulta[];
  litigios_multas_enunciados?: LitigioMultaEnunciado[];
  litigios_juicios?: LitigioJuicio[];
  litigios_audiencias_juicio?: LitigioAudienciaJuicio[];
  litigios_comparendos?: LitigioComparendo[];
  litigios_cuotas_comparendo?: CuotaComparendo[];
}

const IS_READONLY_FS = process.env.VERCEL === "1";
const DB_DIR = path.join(process.cwd(), ".data");
const DB_FILE = path.join(DB_DIR, "finanzas-local-db.json");

const EMPTY_LOCAL_DB: LocalDatabaseSchema = {
  eventos_plataforma: [],
  mantenedor_on: [],
  mantenedor_bancos: [],
  mantenedor_colaboradores: [],
  mantenedor_tipos_pago: [],
  cartolas_bancarias: [],
  cartolas_lineas: [],
  empresa_factoring_cliente: [],
  empresa_factoring_proveedores: [],
  empresa_confirming: [],
  facturas_ventas: [],
  facturas_compras: [],
  neteos_compras: [],
  cheques_compras: [],
  pagos_compras: [],
  pagos_facturas: [],
  gestiones_cobranza: [],
  perfiles: [],
  usuarios: [],
  mantenedor_mandantes: [],
  mantenedor_companias: [],
  boletas_garantias: [],
  polizas_garantias: [],
  historial_renovaciones_garantias: [],
  gestiones_garantias: [],
  litigios_multas: [],
  litigios_multas_enunciados: [],
  litigios_juicios: [],
  litigios_audiencias_juicio: [],
  litigios_comparendos: [],
  litigios_cuotas_comparendo: [],
};

export function readLocalDb(): LocalDatabaseSchema {
  if (IS_READONLY_FS) {
    return structuredClone(EMPTY_LOCAL_DB);
  }
  try {
    if (!fs.existsSync(DB_FILE)) {
      return structuredClone(EMPTY_LOCAL_DB);
    }
    const raw = fs.readFileSync(DB_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Partial<LocalDatabaseSchema>;
    return {
      ...structuredClone(EMPTY_LOCAL_DB),
      ...parsed,
    };
  } catch {
    return structuredClone(EMPTY_LOCAL_DB);
  }
}

export function writeLocalDb(data: LocalDatabaseSchema): void {
  if (IS_READONLY_FS) {
    return;
  }
  try {
    if (!fs.existsSync(DB_DIR)) {
      fs.mkdirSync(DB_DIR, { recursive: true });
    }
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("Error writing local fallback DB:", err);
  }
}
