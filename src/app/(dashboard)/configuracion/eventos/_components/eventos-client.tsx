"use client";

import React, { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  Mail,
  MailCheck,
  Megaphone,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Radio,
  Send,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  EventoPlataforma,
  PerfilUsuario,
  TipoEventoPlataforma,
} from "@/types/database.types";
import {
  eliminarEventoPlataformaAction,
  guardarEventoPlataformaAction,
  toggleEventoPlataformaAction,
} from "@/actions/eventos.actions";
import {
  ConfigReporteCorreoRow,
  enviarReporteComprasPendientesAction,
  enviarReporteConsolidadoGarantiasAction,
  guardarDestinatariosReporteCorreoAction,
  toggleReporteCorreoAction,
} from "@/actions/reportes-correo.actions";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { renderMensajeConNegritas } from "@/components/layout/global-event-banner";
import { cn } from "@/lib/utils";
import { fetchAllAuthenticated } from "@/lib/fetchAllAuthenticated";

const TIPO_CONFIG: Record<
  TipoEventoPlataforma,
  {
    label: string;
    desc: string;
    bannerClass: string;
    badgeClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  ADVERTENCIA: {
    label: "Advertencia",
    desc: "Mantenimientos programados, pausas o avisos operativos",
    bannerClass: "bg-amber-400 text-slate-950 border border-amber-500",
    badgeClass: "bg-amber-100 text-amber-900 border border-amber-300",
    icon: AlertTriangle,
  },
  INFORME_VERDE: {
    label: "Informe / Novedad",
    desc: "Actualizaciones completadas, nuevas funcionalidades o resultados",
    bannerClass: "bg-emerald-600 text-white border border-emerald-700",
    badgeClass: "bg-emerald-100 text-emerald-800 border border-emerald-300",
    icon: CheckCircle2,
  },
  INFORMATIVO: {
    label: "Informativo",
    desc: "Comunicados generales o recordatorios de cierre",
    bannerClass: "bg-[#0F172A] text-white border border-slate-800",
    badgeClass: "bg-blue-100 text-blue-800 border border-blue-300",
    icon: Info,
  },
  CRITICO: {
    label: "Crítico",
    desc: "Alertas urgentes inmediatas para los usuarios",
    bannerClass: "bg-red-600 text-white border border-red-700",
    badgeClass: "bg-rose-100 text-rose-800 border border-rose-300",
    icon: AlertOctagon,
  },
};

function toLocalDateTimeInputValue(isoOrDate?: string | Date): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatFechaHoraCL(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || "—";
  return d.toLocaleString("es-CL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function getEstadoEvento(ev: EventoPlataforma, nowMs: number) {
  if (!ev.activo) {
    return {
      key: "PAUSADO" as const,
      label: "PAUSADO",
      dotClass: "bg-slate-400",
      badgeClass: "bg-slate-100 text-slate-600 border border-slate-200",
    };
  }
  const desde = new Date(ev.fecha_desde).getTime();
  const hasta = new Date(ev.fecha_hasta).getTime();
  if (nowMs >= desde && nowMs <= hasta) {
    return {
      key: "EN_VIVO" as const,
      label: "EN VIVO",
      dotClass: "bg-emerald-500 animate-pulse",
      badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200",
    };
  }
  if (desde > nowMs) {
    return {
      key: "PROGRAMADO" as const,
      label: "PROGRAMADO",
      dotClass: "bg-amber-500",
      badgeClass: "bg-amber-50 text-amber-800 border border-amber-200",
    };
  }
  return {
    key: "FINALIZADO" as const,
    label: "FINALIZADO",
    dotClass: "bg-slate-400",
    badgeClass: "bg-slate-100 text-slate-600 border border-slate-200",
  };
}

function formatFechaSantiago(iso: string | null | undefined): string {
  if (!iso) return "Sin envíos";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Sin envíos";
  try {
    return new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  } catch {
    return formatFechaHoraCL(iso);
  }
}

function getReporteMetadata(row: ConfigReporteCorreoRow): {
  titulo: string;
  descripcion: string;
  programacion: string;
} {
  const progLabel = "Lunes a Viernes · 08:30 AM (Chile)";

  if (row.modulo === "GARANTIAS_CONSOLIDADO") {
    return {
      titulo:
        row.nombre_reporte ||
        "Reporte Consolidado Garantías Por Vencer (Pólizas y Boletas)",
      descripcion:
        row.descripcion ||
        "Detalle tabular de pólizas y boletas con vencimiento entre 1 y 30 días.",
      programacion: progLabel,
    };
  }
  if (row.modulo === "FACTURAS_COMPRAS_PENDIENTES") {
    return {
      titulo:
        row.nombre_reporte || "Reporte Facturas de Compras Pendientes",
      descripcion:
        row.descripcion ||
        "Detalle de facturas vencidas, próximas a vencer y resumen de deuda por proveedor.",
      programacion: progLabel,
    };
  }
  if (row.modulo === "POLIZAS_GARANTIA") {
    return {
      titulo: row.nombre_reporte || "Reporte Pólizas de Garantía (Legado)",
      descripcion:
        row.descripcion ||
        "Configuración histórica migrada al reporte consolidado de garantías.",
      programacion: progLabel,
    };
  }
  return {
    titulo: row.nombre_reporte || row.modulo,
    descripcion: row.descripcion || "Reporte automático programado.",
    programacion: progLabel,
  };
}

export function EventosClient({
  initialEventos,
  perfiles: initialPerfiles,
  initialReportesCorreo = [],
}: {
  initialEventos: EventoPlataforma[];
  perfiles: PerfilUsuario[];
  initialReportesCorreo?: ConfigReporteCorreoRow[];
}) {
  const [activeTab, setActiveTab] = useState<"EVENTOS" | "CORREOS">("EVENTOS");
  const [eventos, setEventos] = useState<EventoPlataforma[]>(initialEventos);
  const [perfiles, setPerfiles] = useState<PerfilUsuario[]>(initialPerfiles);
  const [reportesCorreo, setReportesCorreo] =
    useState<ConfigReporteCorreoRow[]>(initialReportesCorreo);

  useEffect(() => {
    if (initialEventos.length > 0 && initialPerfiles.length > 0) return;
    let active = true;
    (async () => {
      try {
        const [evRows, perfRows] = await Promise.all([
          initialEventos.length === 0
            ? fetchAllAuthenticated<EventoPlataforma>("eventos_plataforma", {
                select: "*",
              })
            : Promise.resolve([]),
          initialPerfiles.length === 0
            ? fetchAllAuthenticated<Record<string, unknown>>("perfiles_acceso", {
                select: "*",
              })
            : Promise.resolve([]),
        ]);
        if (!active) return;
        if (evRows.length > 0) {
          setEventos(
            [...evRows].sort((a, b) =>
              String(b.fecha_desde || "").localeCompare(String(a.fecha_desde || ""))
            )
          );
        }
        if (perfRows.length > 0) {
          setPerfiles(
            perfRows.map((row) => ({
              id: String(row.id),
              nombre_perfil: String(
                row.nombre_perfil || row.tipo_perfil || row.nombre || ""
              ),
              descripcion:
                row.descripcion !== null && row.descripcion !== undefined
                  ? String(row.descripcion)
                  : null,
              permisos: (row.permisos as Record<string, any>) || {},
              created_at: String(row.created_at || new Date().toISOString()),
            }))
          );
        }
      } catch {
        // Silencioso
      }
    })();
    return () => {
      active = false;
    };
  }, [initialEventos.length, initialPerfiles.length]);
  const [isPending, startTransition] = useTransition();

  // Correos Automáticos state
  const [sendingModulo, setSendingModulo] = useState<string | null>(null);
  const [togglingModulo, setTogglingModulo] = useState<string | null>(null);
  const [editingReporte, setEditingReporte] =
    useState<ConfigReporteCorreoRow | null>(null);
  const [editDestinatarios, setEditDestinatarios] = useState<string[]>([]);
  const [editFrecuencia, setEditFrecuencia] = useState<
    "LUNES_A_VIERNES" | "SEMANAL_LUNES"
  >("LUNES_A_VIERNES");
  const [nuevoEmailInput, setNuevoEmailInput] = useState("");
  const [destinatariosError, setDestinatariosError] = useState<string | null>(
    null
  );
  const [savingDestinatarios, setSavingDestinatarios] = useState(false);

  const reportesKpis = useMemo(() => {
    const total = reportesCorreo.length;
    const activos = reportesCorreo.filter((r) => r.activo).length;
    const pausados = reportesCorreo.filter((r) => !r.activo).length;
    return { total, activos, pausados };
  }, [reportesCorreo]);

  const handleToggleReporte = async (row: ConfigReporteCorreoRow) => {
    const nuevoEstado = !row.activo;
    setTogglingModulo(row.modulo);
    try {
      const res = await toggleReporteCorreoAction(row.modulo, nuevoEstado);
      if (!res.success) {
        setActionMsg(res.error || "Error al cambiar estado del reporte.");
        return;
      }
      setReportesCorreo((prev) =>
        prev.map((r) =>
          r.modulo === row.modulo
            ? { ...r, activo: nuevoEstado, updated_at: new Date().toISOString() }
            : r
        )
      );
      setActionMsg(
        `Automatización ${nuevoEstado ? "activada" : "pausada"} correctamente.`
      );
    } finally {
      setTogglingModulo(null);
    }
  };

  const openEditarDestinatarios = (row: ConfigReporteCorreoRow) => {
    setEditingReporte(row);
    setEditDestinatarios([...row.destinatarios]);
    setEditFrecuencia(
      row.frecuencia === "SEMANAL_LUNES" ? "SEMANAL_LUNES" : "LUNES_A_VIERNES"
    );
    setNuevoEmailInput("");
    setDestinatariosError(null);
  };

  const handleAgregarEmail = () => {
    const clean = nuevoEmailInput.trim().toLowerCase();
    if (!clean) return;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(clean)) {
      setDestinatariosError("Ingresa un correo electrónico válido.");
      return;
    }
    setDestinatariosError(null);
    if (!editDestinatarios.includes(clean)) {
      setEditDestinatarios((prev) => [...prev, clean]);
    }
    setNuevoEmailInput("");
  };

  const handleQuitarEmail = (email: string) => {
    setEditDestinatarios((prev) => prev.filter((item) => item !== email));
  };

  const handleGuardarDestinatarios = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReporte) return;
    setDestinatariosError(null);
    setSavingDestinatarios(true);
    try {
      const res = await guardarDestinatariosReporteCorreoAction(
        editingReporte.modulo,
        editDestinatarios,
        editFrecuencia
      );
      if (!res.success) {
        setDestinatariosError(
          res.error || "No se pudieron guardar los destinatarios."
        );
        return;
      }
      const saved = res.destinatarios || editDestinatarios;
      const savedFreq = res.frecuencia || editFrecuencia;
      setReportesCorreo((prev) =>
        prev.map((r) =>
          r.modulo === editingReporte.modulo
            ? {
                ...r,
                destinatarios: saved,
                frecuencia: savedFreq,
                updated_at: new Date().toISOString(),
              }
            : r
        )
      );
      setEditingReporte(null);
      setActionMsg("Destinatarios y programación actualizados correctamente.");
    } finally {
      setSavingDestinatarios(false);
    }
  };

  const handleEnviarAhora = async (row: ConfigReporteCorreoRow) => {
    if (row.destinatarios.length === 0) {
      setActionMsg(
        "Agrega al menos un destinatario antes de enviar el reporte."
      );
      return;
    }
    setSendingModulo(row.modulo);
    try {
      if (row.modulo === "FACTURAS_COMPRAS_PENDIENTES") {
        const res = await enviarReporteComprasPendientesAction(
          row.destinatarios
        );
        if (!res.success) {
          setActionMsg(res.error || "Error al enviar el reporte.");
          return;
        }
        const nowIso = res.ultimo_envio || new Date().toISOString();
        setReportesCorreo((prev) =>
          prev.map((r) =>
            r.modulo === row.modulo ? { ...r, ultimo_envio: nowIso } : r
          )
        );
        setActionMsg(
          `Reporte de Compras Pendientes enviado (${
            res.totalDocumentos ?? 0
          } documentos) a ${row.destinatarios.join(", ")}.`
        );
      } else {
        const res = await enviarReporteConsolidadoGarantiasAction(
          row.destinatarios
        );
        if (!res.success) {
          setActionMsg(res.error || "Error al enviar el reporte.");
          return;
        }
        const nowIso = res.ultimo_envio || new Date().toISOString();
        setReportesCorreo((prev) =>
          prev.map((r) =>
            r.modulo === row.modulo ? { ...r, ultimo_envio: nowIso } : r
          )
        );
        setActionMsg(
          `Reporte enviado (${res.totalPolizas ?? 0} pólizas y ${
            res.totalBoletas ?? 0
          } boletas por vencer) a ${row.destinatarios.join(", ")}.`
        );
      }
    } finally {
      setSendingModulo(null);
    }
  };

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tipoEvento, setTipoEvento] = useState<TipoEventoPlataforma>("ADVERTENCIA");
  const [titulo, setTitulo] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");
  const [perfilDestino, setPerfilDestino] = useState("TODOS");
  const [activo, setActivo] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const nowMs = Date.now();

  const kpis = useMemo(() => {
    let vigentes = 0;
    let programados = 0;
    let finalizados = 0;
    const now = Date.now();
    for (const ev of eventos) {
      const st = getEstadoEvento(ev, now).key;
      if (st === "EN_VIVO") vigentes++;
      else if (st === "PROGRAMADO") programados++;
      else finalizados++;
    }
    return { vigentes, programados, finalizados };
  }, [eventos]);

  const abrirNuevoModal = () => {
    const ahora = new Date();
    const en24h = new Date(ahora.getTime() + 24 * 60 * 60 * 1000);
    setEditingId(null);
    setTipoEvento("ADVERTENCIA");
    setTitulo("");
    setMensaje("");
    setFechaDesde(toLocalDateTimeInputValue(ahora));
    setFechaHasta(toLocalDateTimeInputValue(en24h));
    setPerfilDestino("TODOS");
    setActivo(true);
    setFormError(null);
    setModalOpen(true);
  };

  const abrirEditarModal = (ev: EventoPlataforma) => {
    setEditingId(ev.id);
    setTipoEvento(ev.tipo_evento);
    setTitulo(ev.titulo || "");
    setMensaje(ev.mensaje);
    setFechaDesde(toLocalDateTimeInputValue(ev.fecha_desde));
    setFechaHasta(toLocalDateTimeInputValue(ev.fecha_hasta));
    setPerfilDestino(ev.perfil_destino || "TODOS");
    setActivo(ev.activo);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!mensaje.trim()) {
      setFormError("Debes ingresar el comentario o mensaje del aviso.");
      return;
    }
    if (!fechaDesde || !fechaHasta) {
      setFormError("Debes definir las fechas 'Informar Desde' e 'Informar Hasta'.");
      return;
    }

    const desdeIso = new Date(fechaDesde).toISOString();
    const hastaIso = new Date(fechaHasta).toISOString();

    startTransition(async () => {
      const res = await guardarEventoPlataformaAction({
        id: editingId || undefined,
        tipo_evento: tipoEvento,
        titulo: titulo.trim() || null,
        mensaje: mensaje.trim(),
        fecha_desde: desdeIso,
        fecha_hasta: hastaIso,
        perfil_destino: perfilDestino,
        activo,
      });

      if (!res.success || !res.data) {
        setFormError(res.error || "No se pudo guardar el evento.");
        return;
      }

      if (editingId) {
        setEventos((prev) =>
          prev.map((item) => (item.id === editingId ? res.data! : item))
        );
        setActionMsg("Evento actualizado correctamente.");
      } else {
        setEventos((prev) => [res.data!, ...prev]);
        setActionMsg("Evento programado correctamente.");
      }
      setModalOpen(false);
    });
  };

  const handleToggle = (ev: EventoPlataforma) => {
    const nuevoEstado = !ev.activo;
    startTransition(async () => {
      const res = await toggleEventoPlataformaAction(ev.id, nuevoEstado);
      if (res.success) {
        setEventos((prev) =>
          prev.map((item) =>
            item.id === ev.id
              ? { ...item, activo: nuevoEstado, updated_at: new Date().toISOString() }
              : item
          )
        );
      } else {
        setActionMsg(res.error || "Error al cambiar estado.");
      }
    });
  };

  const handleDelete = (ev: EventoPlataforma) => {
    if (!window.confirm("¿Eliminar este evento global permanentemente?")) return;
    startTransition(async () => {
      const res = await eliminarEventoPlataformaAction(ev.id);
      if (res.success) {
        setEventos((prev) => prev.filter((item) => item.id !== ev.id));
        setActionMsg("Evento eliminado.");
      } else {
        setActionMsg(res.error || "Error al eliminar.");
      }
    });
  };

  const previewStyle = TIPO_CONFIG[tipoEvento];
  const PreviewIcon = previewStyle.icon;

  return (
    <div className="space-y-5">
      {/* Header Ejecutivo */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#E05A10] shrink-0">
            <Megaphone className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
              Eventos y Avisos Globales
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Programación de comunicados, alertas de actualización y novedades en plataforma.
            </p>
          </div>
        </div>

        {activeTab === "EVENTOS" && (
          <button
            type="button"
            onClick={abrirNuevoModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#E05A10] hover:bg-[#c84e0c] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo Evento</span>
          </button>
        )}
      </div>

      {/* Barra de Pestañas */}
      <SegmentedTabs
        ariaLabel="Secciones de eventos y correos automáticos"
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: "EVENTOS",
            label: "Eventos y Avisos",
            icon: Megaphone,
            count: kpis.vigentes,
          },
          {
            id: "CORREOS",
            label: "Correos Automáticos",
            icon: MailCheck,
            count: reportesCorreo.length,
          },
        ]}
      />

      {actionMsg && (
        <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-medium">
          <span>{actionMsg}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeTab === "EVENTOS" && (
        <>
          {/* 3 Tarjetas KPI */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              EVENTOS VIGENTES AHORA
            </p>
            <p className="text-2xl font-extrabold text-emerald-700 mt-1">
              {kpis.vigentes}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
            <Radio className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              PROGRAMADOS PRÓXIMOS
            </p>
            <p className="text-2xl font-extrabold text-amber-600 mt-1">
              {kpis.programados}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
            <CalendarClock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              HISTORIAL / FINALIZADOS
            </p>
            <p className="text-2xl font-extrabold text-slate-700 mt-1">
              {kpis.finalizados}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500">
            <Clock className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Tabla de Eventos Registrados */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">TIPO</th>
                <th className="py-3 px-4">MENSAJE / COMENTARIO</th>
                <th className="py-3 px-4 whitespace-nowrap">DESDE</th>
                <th className="py-3 px-4 whitespace-nowrap">HASTA</th>
                <th className="py-3 px-4">AUDIENCIA</th>
                <th className="py-3 px-4 text-center">ESTADO</th>
                <th className="py-3 px-4 text-right">ACCIONES</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {eventos.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    No hay eventos o avisos programados aún. Haz clic en{" "}
                    <strong className="text-slate-600">+ Nuevo Evento</strong> para crear el primero.
                  </td>
                </tr>
              ) : (
                eventos.map((ev) => {
                  const tipoCfg = TIPO_CONFIG[ev.tipo_evento] || TIPO_CONFIG.INFORMATIVO;
                  const TipoIcon = tipoCfg.icon;
                  const estado = getEstadoEvento(ev, nowMs);

                  return (
                    <tr key={ev.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold",
                            tipoCfg.badgeClass
                          )}
                        >
                          <TipoIcon className="w-3.5 h-3.5" />
                          {tipoCfg.label}
                        </span>
                      </td>

                      <td className="py-3 px-4 max-w-md">
                        {ev.titulo && (
                          <div className="font-bold text-slate-900 mb-0.5">{ev.titulo}</div>
                        )}
                        <div className="text-slate-700 leading-snug">
                          {renderMensajeConNegritas(ev.mensaje)}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatFechaHoraCL(ev.fecha_desde)}
                      </td>

                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatFechaHoraCL(ev.fecha_hasta)}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                          <Users className="w-3 h-3 text-slate-500" />
                          {ev.perfil_destino === "TODOS" ? "Todos" : ev.perfil_destino}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold",
                            estado.badgeClass
                          )}
                        >
                          <span className={cn("w-2 h-2 rounded-full", estado.dotClass)} />
                          {estado.label}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleToggle(ev)}
                            title={ev.activo ? "Pausar aviso" : "Activar aviso"}
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {ev.activo ? (
                              <PauseCircle className="w-4 h-4 text-amber-600" />
                            ) : (
                              <PlayCircle className="w-4 h-4 text-emerald-600" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => abrirEditarModal(ev)}
                            title="Editar evento"
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleDelete(ev)}
                            title="Eliminar evento"
                            className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* PESTAÑA 2: CORREOS AUTOMÁTICOS */}
      {activeTab === "CORREOS" && (
        <div className="space-y-5">
          {/* 3 Tarjetas KPI */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  REPORTES CONFIGURADOS
                </p>
                <p className="text-2xl font-extrabold text-slate-900 mt-1">
                  {reportesKpis.total}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700">
                <Mail className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  AUTOMATIZACIÓN ACTIVA
                </p>
                <p className="text-2xl font-extrabold text-emerald-700 mt-1">
                  {reportesKpis.activos}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  PAUSADOS
                </p>
                <p className="text-2xl font-extrabold text-amber-600 mt-1">
                  {reportesKpis.pausados}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
                <PauseCircle className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Tabla de Correos Automáticos */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3.5 px-4">REPORTE / MÓDULO</th>
                    <th className="py-3.5 px-4">PROGRAMACIÓN</th>
                    <th className="py-3.5 px-4">DESTINATARIOS</th>
                    <th className="py-3.5 px-4">ÚLTIMO ENVÍO</th>
                    <th className="py-3.5 px-4 text-center">ESTADO</th>
                    <th className="py-3.5 px-4 text-center">ACCIONES</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {reportesCorreo.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-12 text-center text-slate-400"
                      >
                        No hay reportes automáticos configurados.
                      </td>
                    </tr>
                  ) : (
                    reportesCorreo.map((row) => {
                      const meta = getReporteMetadata(row);
                      const isSending = sendingModulo === row.modulo;
                      const isToggling = togglingModulo === row.modulo;
                      const isConsolidado =
                        row.modulo === "GARANTIAS_CONSOLIDADO" ||
                        row.modulo === "POLIZAS_GARANTIA" ||
                        row.modulo === "FACTURAS_COMPRAS_PENDIENTES";

                      return (
                        <tr
                          key={row.modulo}
                          className="hover:bg-slate-50/70 transition-colors"
                        >
                          <td className="py-3.5 px-4 max-w-xs">
                            <div className="font-bold text-slate-900">
                              {meta.titulo}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {meta.descripcion}
                            </div>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap text-slate-700 font-medium">
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold">
                              <CalendarClock className="w-3.5 h-3.5 text-[#E05A10]" />
                              <span>{meta.programacion}</span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 max-w-sm">
                            <div className="flex flex-wrap gap-1.5 items-center">
                              {row.destinatarios.length === 0 ? (
                                <span className="text-[11px] text-slate-400 italic">
                                  Sin destinatarios
                                </span>
                              ) : (
                                row.destinatarios.map((email) => (
                                  <span
                                    key={email}
                                    className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium"
                                  >
                                    {email}
                                  </span>
                                ))
                              )}
                              <span className="text-[11px] font-semibold text-slate-500 ml-1">
                                ({row.destinatarios.length}{" "}
                                {row.destinatarios.length === 1
                                  ? "destinatario"
                                  : "destinatarios"}
                                )
                              </span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap font-mono text-slate-600 text-[11px]">
                            {formatFechaSantiago(row.ultimo_envio)}
                          </td>

                          <td className="py-3.5 px-4 text-center whitespace-nowrap">
                            <button
                              type="button"
                              disabled={isToggling}
                              onClick={() => handleToggleReporte(row)}
                              className={cn(
                                "inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-50",
                                row.activo
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                  : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200"
                              )}
                            >
                              <span
                                className={cn(
                                  "w-2 h-2 rounded-full",
                                  row.activo ? "bg-emerald-500" : "bg-slate-400"
                                )}
                              />
                              {row.activo ? "Activo" : "Pausado"}
                            </button>
                          </td>

                          <td className="py-3.5 px-4 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditarDestinatarios(row)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Editar Destinatarios
                              </button>

                              {isConsolidado && (
                                <button
                                  type="button"
                                  disabled={isSending}
                                  onClick={() => handleEnviarAhora(row)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#E05A10] hover:bg-[#c84e0c] text-white text-[11px] font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                  {isSending ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Send className="w-3.5 h-3.5" />
                                  )}
                                  {isSending ? "Enviando..." : "Enviar Ahora"}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal Editar Destinatarios */}
      {editingReporte && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <MailCheck className="w-5 h-5 text-[#E05A10]" />
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Editar Destinatarios
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {getReporteMetadata(editingReporte).titulo}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingReporte(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleGuardarDestinatarios} className="p-6 space-y-4">
              {destinatariosError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                  {destinatariosError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Agregar correo electrónico
                </label>
                <div className="flex gap-2">
                  <input
                    type="email"
                    placeholder="ej. finanzas@tensacon.cl"
                    value={nuevoEmailInput}
                    onChange={(e) => setNuevoEmailInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAgregarEmail();
                      }
                    }}
                    className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E05A10]/20 focus:border-[#E05A10]"
                  />
                  <button
                    type="button"
                    onClick={handleAgregarEmail}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs font-bold text-slate-700 mb-2">
                  Destinatarios configurados ({editDestinatarios.length})
                </p>
                <div className="flex flex-wrap gap-1.5 min-h-[36px] p-3 rounded-xl bg-slate-50 border border-slate-200">
                  {editDestinatarios.length === 0 ? (
                    <span className="text-[11px] text-slate-400 italic">
                      No hay destinatarios configurados.
                    </span>
                  ) : (
                    editDestinatarios.map((email) => (
                      <span
                        key={email}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700 text-[11px] font-medium"
                      >
                        {email}
                        <button
                          type="button"
                          onClick={() => handleQuitarEmail(email)}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Quitar correo"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">
                  Programación automática
                </span>
                <span className="text-xs font-semibold text-slate-600">
                  Lunes a Viernes · 08:30 AM (Chile)
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingReporte(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingDestinatarios}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#E05A10] hover:bg-[#c84e0c] rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {savingDestinatarios && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  Guardar Destinatarios
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Crear / Editar Evento */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <Megaphone className="w-5 h-5 text-[#E05A10]" />
                <h2 className="text-base font-extrabold text-slate-900">
                  {editingId ? "Editar Evento Global" : "Nuevo Evento Global"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
              {/* Vista previa en tiempo real */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Vista previa en barra superior
                </p>
                <div
                  className={cn(
                    "w-full px-4 py-2.5 rounded-xl flex items-center justify-between gap-3 text-sm font-medium shadow-xs",
                    previewStyle.bannerClass
                  )}
                >
                  <PreviewIcon className="w-4 h-4 shrink-0" />
                  <div className="text-center flex-1 leading-snug">
                    {titulo.trim() && (
                      <span className="font-extrabold mr-1.5">{titulo.trim()}:</span>
                    )}
                    {mensaje.trim()
                      ? renderMensajeConNegritas(mensaje.trim())
                      : "Escribe el mensaje del aviso para previsualizar cómo lo verán los usuarios..."}
                  </div>
                  <X className="w-4 h-4 opacity-70 shrink-0" />
                </div>
              </div>

              {/* Tipo de Aviso */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Tipo de Aviso *
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(Object.keys(TIPO_CONFIG) as TipoEventoPlataforma[]).map((key) => {
                    const cfg = TIPO_CONFIG[key];
                    const Icon = cfg.icon;
                    const selected = tipoEvento === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTipoEvento(key)}
                        className={cn(
                          "p-2.5 rounded-xl border text-left transition-all cursor-pointer",
                          selected
                            ? "border-[#E05A10] ring-2 ring-[#E05A10]/20 bg-orange-50/40"
                            : "border-slate-200 hover:border-slate-300 bg-white"
                        )}
                      >
                        <div className="flex items-center gap-1.5 font-bold text-xs text-slate-900">
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{cfg.label}</span>
                        </div>
                        <p className="text-[10px] text-slate-500 mt-1 leading-tight">
                          {cfg.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Vigencia */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Informar Desde *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={fechaDesde}
                    onChange={(e) => setFechaDesde(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E05A10]/30 focus:border-[#E05A10]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Informar Hasta *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={fechaHasta}
                    onChange={(e) => setFechaHasta(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E05A10]/30 focus:border-[#E05A10]"
                  />
                </div>
              </div>

              {/* Audiencia y Título */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Audiencia
                  </label>
                  <select
                    value={perfilDestino}
                    onChange={(e) => setPerfilDestino(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#E05A10]/30 focus:border-[#E05A10]"
                  >
                    <option value="TODOS">Todos los Usuarios</option>
                    {perfiles.map((p) => (
                      <option key={p.id} value={p.nombre_perfil}>
                        {p.nombre_perfil}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Título corto (Opcional)
                  </label>
                  <input
                    type="text"
                    value={titulo}
                    onChange={(e) => setTitulo(e.target.value)}
                    placeholder="ej. Mantenimiento Programado"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E05A10]/30 focus:border-[#E05A10]"
                  />
                </div>
              </div>

              {/* Comentario / Mensaje */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Comentario / Mensaje del Aviso *
                </label>
                <textarea
                  rows={3}
                  required
                  value={mensaje}
                  onChange={(e) => setMensaje(e.target.value)}
                  placeholder="Puedes usar **negritas** para destacar fechas u horarios. Ej: Mañana **viernes 18:00 hrs** realizaremos actualización de plataforma."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E05A10]/30 focus:border-[#E05A10]"
                />
              </div>

              {/* Estado Activo / Pausado */}
              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-xs font-bold text-slate-800">Estado del Evento</p>
                  <p className="text-[11px] text-slate-500">
                    {activo
                      ? "Activo: se mostrará automáticamente dentro del rango de vigencia."
                      : "Pausado: permanecerá oculto aunque esté dentro de fecha."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivo((v) => !v)}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer",
                    activo
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-200 text-slate-700"
                  )}
                >
                  {activo ? "Activo" : "Pausado"}
                </button>
              </div>

              {formError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#E05A10] hover:bg-[#c84e0c] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingId ? "Guardar Cambios" : "Programar Evento"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
