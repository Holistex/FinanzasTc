"use client";

import React, { useState, useTransition, useEffect } from "react";
import {
  TablePagination,
  GLOBAL_PAGE_SIZE,
  paginateArray,
} from "@/components/ui/TablePagination";
import { useRouter } from "next/navigation";
import {
  FolderKanban,
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  Loader2,
  CheckCircle2,
  XCircle,
  Hash,
  AlertTriangle,
  User,
} from "lucide-react";
import { MantenedorON } from "@/types/database.types";
import {
  fetchAllAuthenticated,
  waitForAuthenticatedSession,
} from "@/lib/fetchAllAuthenticated";
import { fetchUsuariosSistemaBrowser } from "@/lib/supabaseBrowserData";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import {
  type ComercialOption,
  getMantenedorOnAction,
  upsertMantenedorOnAction,
  toggleMantenedorOnStatusAction,
  deleteMantenedorOnAction,
} from "@/actions/mantenedor-on.actions";
import { cn } from "@/lib/utils";

interface MantenedorOnClientProps {
  initialData: MantenedorON[];
  initialComerciales?: ComercialOption[];
  canManage?: boolean;
}

export function MantenedorOnClient({
  initialData,
  initialComerciales = [],
  canManage = false,
}: MantenedorOnClientProps) {
  const router = useRouter();
  const [allData, setAllData] = useState<MantenedorON[]>(initialData);
  const [data, setData] = useState<MantenedorON[]>(initialData);
  const [comerciales, setComerciales] = useState<ComercialOption[]>(initialComerciales);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (initialComerciales.length > 0) {
      setComerciales(initialComerciales);
    }
  }, [initialComerciales]);

  useEffect(() => {
    if (initialComerciales.length > 0) return;
    let active = true;
    (async () => {
      try {
        const res = await fetchUsuariosSistemaBrowser();
        if (!res || !active) return;
        const perfilMap = new Map(
          res.perfiles.map((p) => [p.id, (p.nombre_perfil || "").toUpperCase()])
        );
        const list: ComercialOption[] = res.usuarios
          .filter((u) => {
            if (u.estado === "Inactivo") return false;
            const pName =
              (u.perfil_id ? perfilMap.get(u.perfil_id) : "") ||
              (u.perfil_nombre || "").toUpperCase();
            return pName.includes("COMERCIAL");
          })
          .map((u) => ({
            id: u.id,
            nombre: u.nombre,
            usuario: u.usuario,
            correo: u.correo || "",
            perfil_nombre:
              (u.perfil_id ? perfilMap.get(u.perfil_id) : undefined) ||
              u.perfil_nombre ||
              "COMERCIAL",
          }))
          .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
        if (active) setComerciales(list);
      } catch {
        // Silencioso
      }
    })();
    return () => {
      active = false;
    };
  }, [initialComerciales.length]);

  useEffect(() => {
    if (initialData.length > 0) {
      setAllData(initialData);
      setData(initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (initialData.length > 0) return;
    let active = true;
    (async () => {
      try {
        const rows = await fetchAllAuthenticated<MantenedorON>("mantenedor_on", {
          select: "*",
        });
        if (rows.length > 0 && active) {
          const sorted = [...rows].sort((a, b) =>
            String(a.codigo_on || "").localeCompare(String(b.codigo_on || ""), "es", {
              numeric: true,
            })
          );
          setAllData(sorted);
          setData(sorted);
        }
      } catch {
        // Silencioso
      }
    })();
    return () => {
      active = false;
    };
  }, [initialData.length]);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVO" | "INACTIVO">("ALL");
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter]);
  const [isPending, startTransition] = useTransition();

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MantenedorON | null>(null);
  const [formCodigo, setFormCodigo] = useState("");
  const [formNombre, setFormNombre] = useState("");
  const [formDescripcion, setFormDescripcion] = useState("");
  const [formActivo, setFormActivo] = useState(true);
  const [formComercialId, setFormComercialId] = useState<string>("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Delete Confirm State
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleSearch = (q: string) => {
    setSearchTerm(q);
    startTransition(async () => {
      const res = await getMantenedorOnAction(q);
      if (res.length > 0 || allData.length === 0) {
        if (res.length > 0) {
          setData(res);
          return;
        }
      }
      const term = q.trim().toLowerCase();
      if (!term) {
        setData(allData);
      } else {
        setData(
          allData.filter(
            (o) =>
              o.codigo_on.toLowerCase().includes(term) ||
              (o.nombre_proyecto || "").toLowerCase().includes(term) ||
              (o.cliente_mandante || "").toLowerCase().includes(term) ||
              (o.descripcion || "").toLowerCase().includes(term) ||
              (o.comercial_nombre || "").toLowerCase().includes(term) ||
              (o.comercial_usuario || "").toLowerCase().includes(term)
          )
        );
      }
    });
  };

  const openCreateModal = () => {
    setEditingItem(null);
    setFormCodigo("");
    setFormNombre("");
    setFormDescripcion("");
    setFormActivo(true);
    setFormComercialId("");
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (item: MantenedorON) => {
    setEditingItem(item);
    setFormCodigo(item.codigo_on);
    setFormNombre(item.nombre_proyecto);
    setFormDescripcion(item.descripcion || "");
    setFormActivo(item.activo !== false);
    const matchedComercial =
      (item.comercial_id && comerciales.find((c) => c.id === item.comercial_id)?.id) ||
      (item.comercial_usuario &&
        comerciales.find(
          (c) => c.usuario.toLowerCase() === item.comercial_usuario?.toLowerCase()
        )?.id) ||
      (item.comercial_correo &&
        comerciales.find(
          (c) => c.correo?.toLowerCase() === item.comercial_correo?.toLowerCase()
        )?.id) ||
      item.comercial_id ||
      "";
    setFormComercialId(matchedComercial);
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleToggleStatus = async (item: MantenedorON) => {
    const currentStatus = item.activo !== false;
    const newStatus = !currentStatus;
    setActionError(null);
    // Optimistic update
    setData((prev) =>
      prev.map((o) =>
        o.id === item.id || o.codigo_on === item.codigo_on
          ? { ...o, activo: newStatus }
          : o
      )
    );
    try {
      const res = await toggleMantenedorOnStatusAction(item.id, newStatus);
      if (!res.success) {
        throw new Error(res.error || "Error al actualizar estado");
      }
      router.refresh();
    } catch (err: unknown) {
      // Revert on error
      setData((prev) =>
        prev.map((o) =>
          o.id === item.id || o.codigo_on === item.codigo_on
            ? { ...o, activo: currentStatus }
            : o
        )
      );
      setActionError(
        err instanceof Error ? err.message : "Error al actualizar estado de ON."
      );
    }
  };

  const handleDelete = async (id: string, codigoOn?: string) => {
    if (!confirm("¿Está seguro de que desea eliminar este código ON?")) return;
    setActionError(null);
    setDeletingId(id);
    try {
      const res = await deleteMantenedorOnAction(id, codigoOn);
      if (!res.success) {
        setActionError(res.error || "Error al eliminar el código ON.");
        return;
      }
      setData((prev) => prev.filter((o) => o.id !== id));
      router.refresh();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Error al eliminar");
    } finally {
      setDeletingId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanCode = formCodigo.trim();
    if (!/^[0-9]{3}$/.test(cleanCode)) {
      setFormError("El Código ON debe tener exactamente 3 dígitos numéricos (ej. 701, 740).");
      return;
    }

    if (!formNombre.trim()) {
      setFormError("El Nombre del Proyecto / Obra es obligatorio.");
      return;
    }

    // Si es nuevo registro y el código ya existe, confirmar si desea actualizar/activar
    if (!editingItem) {
      const existing = data.find((d) => d.codigo_on === cleanCode);
      if (existing) {
        const confirmUpsert = confirm(
          `El código ON "${cleanCode}" ya existe (${existing.nombre_proyecto}). ¿Desea actualizar y guardar los datos de este proyecto?`
        );
        if (!confirmUpsert) {
          return;
        }
      }
    }

    const selectedComercial = formComercialId
      ? comerciales.find((c) => c.id === formComercialId) || null
      : null;

    setIsSubmitting(true);
    try {
      let saved: MantenedorON | null = null;
      const session = await waitForAuthenticatedSession();

      if (session?.access_token) {
        const payloadWithComercial: Record<string, unknown> = {
          codigo_on: cleanCode,
          nombre_proyecto: formNombre.trim(),
          descripcion: formDescripcion.trim() || null,
          activo: formActivo,
          comercial_id: selectedComercial ? selectedComercial.id : null,
          comercial_nombre: selectedComercial ? selectedComercial.nombre : null,
          comercial_usuario: selectedComercial ? selectedComercial.usuario : null,
          comercial_correo: selectedComercial ? selectedComercial.correo : null,
          updated_at: new Date().toISOString(),
        };

        const runBrowserWrite = async (payload: Record<string, unknown>) => {
          if (editingItem?.id) {
            return supabaseBrowser
              .from("mantenedor_on")
              .update(payload)
              .eq("id", editingItem.id)
              .select("*")
              .single();
          }
          const existing = allData.find((d) => d.codigo_on === cleanCode);
          if (existing?.id) {
            return supabaseBrowser
              .from("mantenedor_on")
              .update(payload)
              .eq("id", existing.id)
              .select("*")
              .single();
          }
          return supabaseBrowser
            .from("mantenedor_on")
            .insert(payload)
            .select("*")
            .single();
        };

        let { data: browserSaved, error: browserErr } = await runBrowserWrite(
          payloadWithComercial
        );

        if (
          browserErr &&
          /comercial_id|comercial_nombre|comercial_usuario|comercial_correo|column/i.test(
            browserErr.message || ""
          )
        ) {
          const fallbackPayload: Record<string, unknown> = {
            codigo_on: cleanCode,
            nombre_proyecto: formNombre.trim(),
            descripcion: formDescripcion.trim() || null,
            activo: formActivo,
            updated_at: new Date().toISOString(),
          };
          const retry = await runBrowserWrite(fallbackPayload);
          browserSaved = retry.data;
          browserErr = retry.error;
        }

        if (!browserErr && browserSaved) {
          saved = browserSaved as MantenedorON;
        }
      }

      if (!saved) {
        const res = await upsertMantenedorOnAction({
          id: editingItem?.id,
          codigo_on: cleanCode,
          nombre_proyecto: formNombre.trim(),
          descripcion: formDescripcion.trim() || null,
          activo: formActivo,
          comercial_id: selectedComercial ? selectedComercial.id : null,
          comercial_nombre: selectedComercial ? selectedComercial.nombre : null,
          comercial_usuario: selectedComercial ? selectedComercial.usuario : null,
          comercial_correo: selectedComercial ? selectedComercial.correo : null,
        });

        if (!res.success || !res.data) {
          setFormError(res.error || "Error al guardar el código ON.");
          return;
        }
        saved = res.data;
      }

      const updateList = (prev: MantenedorON[]) => {
        const idx = prev.findIndex(
          (o) =>
            o.codigo_on === saved!.codigo_on ||
            (editingItem && o.id === editingItem.id)
        );
        if (idx !== -1) {
          const next = [...prev];
          next[idx] = saved!;
          return next;
        }
        return [...prev, saved!].sort((a, b) =>
          a.codigo_on.localeCompare(b.codigo_on, "es", { numeric: true })
        );
      };
      setAllData(updateList);
      setData(updateList);
      setIsModalOpen(false);
      router.refresh();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Error al guardar el código ON.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filtered view con valor 'activo' seguro
  const filteredData = data.filter((item) => {
    const isActivo = item.activo !== false;
    if (statusFilter === "ACTIVO" && !isActivo) return false;
    if (statusFilter === "INACTIVO" && isActivo) return false;
    return true;
  });

  const totalCount = data.length;
  const activeCount = data.filter((d) => d.activo !== false).length;
  const inactiveCount = data.filter((d) => d.activo === false).length;

  return (
    <div className="w-full min-h-screen space-y-6 p-6 bg-[#F8FAFC] text-slate-900">
      {/* Header Corporativo Ejecutivo */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-50 border border-orange-200 text-[#E05A10]">
            <FolderKanban className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
              Mantenedor de ON
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-[#E05A10]">
                3 Dígitos
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Catálogo maestro de proyectos y obras (ON) para asignación obligatoria en Facturas de Ventas y Garantías.
            </p>
          </div>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#E05A10] px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#c84e0c] transition-colors"
          >
            <Plus className="h-4 w-4" />
            Nueva ON
          </button>
        )}
      </div>

      {/* Alerta roja visible de error */}
      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-rose-400 hover:text-rose-700"
            aria-label="Cerrar error"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Cards Superiores (3 Columnas Equilibradas) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Total Proyectos ON
            </span>
            <div className="p-1.5 rounded-lg bg-slate-100 border border-slate-200">
              <Hash className="h-4 w-4 text-slate-500" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 font-mono">{totalCount}</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              ONs Habilitadas
            </span>
            <div className="p-1.5 rounded-lg bg-emerald-50 border border-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 font-mono">{activeCount}</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              ONs Inactivas
            </span>
            <div className="p-1.5 rounded-lg bg-slate-100 border border-slate-200">
              <XCircle className="h-4 w-4 text-slate-400" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 font-mono">{inactiveCount}</div>
        </div>
      </div>

      {/* Toolbar / Search & Filter Pills */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white border border-slate-200 p-3 rounded-xl shadow-xs">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por código ON o nombre de proyecto..."
            value={searchTerm}
            onChange={(e) => handleSearch(e.target.value)}
            className="w-full rounded-lg bg-white border border-slate-300 pl-9 pr-8 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E05A10] focus:ring-1 focus:ring-[#E05A10]"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => handleSearch("")}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 self-end sm:self-auto bg-slate-100 p-1 rounded-lg border border-slate-200">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider px-2">
            Estado:
          </span>
          {(["ALL", "ACTIVO", "INACTIVO"] as const).map((filter) => (
            <button
              key={filter}
              type="button"
              onClick={() => setStatusFilter(filter)}
              className={cn(
                "px-3 py-1 text-xs font-medium rounded-md transition-all",
                statusFilter === filter
                  ? "bg-[#E05A10] text-white font-semibold shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
              )}
            >
              {filter === "ALL" ? "Todos" : filter === "ACTIVO" ? "Activos" : "Inactivos"}
            </button>
          ))}
        </div>
      </div>

      {/* Tabla Corporativa de Registros */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="min-w-[650px] lg:min-w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold tracking-wider text-slate-500 uppercase">
                <th className="py-3 px-4 w-36">CÓDIGO ON</th>
                <th className="py-3 px-4">PROYECTO / OBRA</th>
                <th className="py-3 px-4">COMERCIAL A CARGO</th>
                <th className="py-3 px-4 text-center w-36">ESTADO</th>
                <th className="py-3 px-4 text-right w-28">ACCIONES</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredData.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-500">
                    No se encontraron códigos ON con los criterios de búsqueda actuales.
                  </td>
                </tr>
              ) : (
                paginateArray(filteredData, currentPage, GLOBAL_PAGE_SIZE).map((item) => (
                  <tr
                    key={item.id}
                    className="bg-white hover:bg-slate-50 border-b border-slate-100 transition-colors group"
                  >
                    {/* Código ON Badge */}
                    <td className="py-3 px-4 font-mono">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-bold text-xs bg-orange-50 text-[#E05A10] border border-orange-200">
                        <Hash className="h-3 w-3" />
                        ON {item.codigo_on}
                      </span>
                    </td>

                    {/* Proyecto / Obra */}
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 text-sm">
                        {item.nombre_proyecto}
                      </div>
                      {item.descripcion && (
                        <div className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                          {item.descripcion}
                        </div>
                      )}
                    </td>

                    {/* Comercial a Cargo */}
                    <td className="py-3 px-4">
                      {item.comercial_nombre ? (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-800">
                          <User className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <div className="leading-tight">
                            <div className="font-semibold text-xs text-slate-900">
                              {item.comercial_nombre}
                            </div>
                            {item.comercial_usuario && (
                              <div className="text-[10px] text-slate-500 font-mono">
                                @{item.comercial_usuario}
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 italic">
                          Sin asignar
                        </span>
                      )}
                    </td>

                    {/* Estado con Toggle */}
                    <td className="py-3 px-4 text-center">
                      {canManage ? (
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(item)}
                          title="Haga clic para cambiar estado"
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border transition-all cursor-pointer",
                            item.activo !== false
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                              : "bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200"
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              item.activo !== false ? "bg-emerald-500" : "bg-slate-400"
                            )}
                          />
                          {item.activo !== false ? "ACTIVO" : "INACTIVO"}
                        </button>
                      ) : (
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border",
                            item.activo !== false
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-500 border-slate-200"
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              item.activo !== false ? "bg-emerald-500" : "bg-slate-400"
                            )}
                          />
                          {item.activo !== false ? "ACTIVO" : "INACTIVO"}
                        </span>
                      )}
                    </td>

                    {/* Acciones */}
                    <td className="py-3 px-4 text-right">
                      {canManage ? (
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-[#E05A10] hover:bg-orange-50 transition-colors"
                            title="Editar ON"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item.id, item.codigo_on)}
                            disabled={deletingId === item.id}
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-50"
                            title="Eliminar ON"
                          >
                            {deletingId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          Solo lectura
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          currentPage={currentPage}
          totalItems={filteredData.length}
          pageSize={GLOBAL_PAGE_SIZE}
          onPageChange={setCurrentPage}
        />
      </div>

      {/* Modal Crear / Editar */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-[95vw] sm:w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-slate-800 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 border border-orange-200 text-[#E05A10]">
                  <FolderKanban className="h-5 w-5" />
                </div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingItem ? "Editar Proyecto / Código ON" : "Registrar Nueva ON"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Formulario */}
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              {formError && (
                <div className="flex items-center gap-2 rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Código ON */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Código ON <span className="text-[#E05A10]">*</span>
                </label>
                <div className="bg-white border border-slate-300 rounded-lg px-3 py-2 flex items-center gap-2 focus-within:border-[#E05A10] focus-within:ring-1 focus-within:ring-[#E05A10]">
                  <span className="text-xs font-bold text-[#E05A10] uppercase font-mono">
                    ON
                  </span>
                  <input
                    type="text"
                    maxLength={3}
                    placeholder="740"
                    value={formCodigo}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9]/g, "");
                      setFormCodigo(val);
                    }}
                    className="w-full text-sm font-mono font-bold text-slate-900 bg-transparent focus:outline-none"
                    required
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Debe estar compuesto por exactamente 3 dígitos numéricos (ej. 701, 719, 740).
                </p>
              </div>

              {/* Nombre Proyecto / Obra */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nombre del Proyecto / Obra <span className="text-[#E05A10]">*</span>
                </label>
                <input
                  type="text"
                  placeholder="Ej. Línea 2 Metro de Santiago / Puente Chacao / CD Imolog"
                  value={formNombre}
                  onChange={(e) => setFormNombre(e.target.value)}
                  className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E05A10] focus:ring-1 focus:ring-[#E05A10]"
                  required
                />
              </div>

              {/* Descripción / Observación */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Descripción / Observación <span className="text-slate-400 font-normal">(Opcional)</span>
                </label>
                <textarea
                  rows={2}
                  placeholder="Detalle de obras, frentes de trabajo o alcances..."
                  value={formDescripcion}
                  onChange={(e) => setFormDescripcion(e.target.value)}
                  className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#E05A10] focus:ring-1 focus:ring-[#E05A10] resize-none"
                />
              </div>

              {/* Comercial a Cargo (Opcional) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Comercial a Cargo <span className="text-slate-400 font-normal">(Opcional)</span>
                </label>
                {comerciales.length === 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                    No hay usuarios con perfil Comercial en Maestro Usuarios (cree el perfil Comercial y asigne usuarios primero).
                  </div>
                ) : (
                  <select
                    value={formComercialId}
                    onChange={(e) => setFormComercialId(e.target.value)}
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-[#E05A10] focus:ring-1 focus:ring-[#E05A10]"
                  >
                    <option value="">— Sin Comercial asignado —</option>
                    {comerciales.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre} ({c.usuario})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Estado Activo / Inactivo */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="formActivo"
                  checked={formActivo}
                  onChange={(e) => setFormActivo(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#E05A10] focus:ring-[#E05A10]"
                />
                <label htmlFor="formActivo" className="text-xs text-slate-700 cursor-pointer font-medium">
                  Habilitar ON inmediatamente para asignación y operaciones
                </label>
              </div>

              {/* Footer Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSubmitting}
                  className="rounded-lg bg-white border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E05A10] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#c84e0c] transition-colors disabled:opacity-50"
                >
                  {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {editingItem ? "Actualizar ON" : "Guardar ON"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
