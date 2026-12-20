"use client";

// Pagina de usuarios: gestion de miembros del equipo (alta, edicion, baja y exportacion).
import { useMemo, useState, useDeferredValue } from "react";
import { mensajeDeError } from "@/lib/error-message";
import { mutate } from "swr";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorDeCarga } from "@/components/ui/error-de-carga";
import { useToast } from "@/components/ui/toast";
import { Plus, Search, Users, UserCircle } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/lib/store";
import { canDo } from "@/lib/permissions";
import { useApi } from "@/lib/swr";
import { useCrudResource } from "@/lib/use-crud-resource";
import { logger } from "@/lib/logger";
import { MemberTable } from "./member-table";
import { CreateMemberDialog } from "./create-member-dialog";
import { EditMemberDialog } from "./edit-member-dialog";
import {
  createMember,
  enviarResetPassword,
  filterAndSortStaff,
  saveMemberChanges,
} from "./use-staff-mutations";
import {
  emptyCreateForm,
  emptyEditForm,
  professionalSchema,
  staffMemberSchema,
  STAFF_ROLES,
  type Professional,
  type SortDir,
  type SortField,
  type StaffMember,
} from "./schemas";

const STAFF_KEY = "/auth/users/business";
const PROFESSIONALS_KEY = "/core/professionals";

/** Equipo con acceso al panel: invitacion, rol y baja. */
export default function StaffPage() {
  const role = useAuthStore((s) => s.role);
  const {
    items: staff,
    isLoading: loading,
    error: loadError,
    reload: reloadStaff,
  } = useCrudResource<StaffMember>({
    listKey: STAFF_KEY,
    basePath: "/auth/users/staff",
    schema: z.array(staffMemberSchema),
  });
  const { data: professionalsData, mutate: recargarProfesionales } = useApi<
    Professional[]
  >(PROFESSIONALS_KEY, undefined, z.array(professionalSchema));
  const professionals = useMemo(
    () => professionalsData ?? [],
    [professionalsData]
  );

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState(emptyCreateForm);

  const [editMember, setEditMember] = useState<StaffMember | null>(null);
  const [editForm, setEditForm] = useState(emptyEditForm);

  const [confirmId, setConfirmId] = useState<string | null>(null);

  const [resetSending, setResetSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const [error, setError] = useState("");

  const reload = () => Promise.all([reloadStaff(), mutate(PROFESSIONALS_KEY)]);

  const confirmMember = staff.find((s) => s.id === confirmId) ?? null;

  // Un profesional es vinculable solo si esta activo y todavia no tiene cuenta,
  // ni por su propio userId ni por una invitacion ya registrada en el equipo.
  const unlinkedPros = useMemo(() => {
    const yaVinculados = new Set(
      staff.map((s) => s.professionalId).filter(Boolean)
    );
    return professionals.filter(
      (p) => p.active && !p.userId && !yaVinculados.has(p.id)
    );
  }, [professionals, staff]);

  const getLinkedPro = (userId: string) =>
    professionals.find((p) => p.userId === userId);

  const filtered = useMemo(
    () => filterAndSortStaff(staff, deferredSearch, sortField, sortDir),
    [staff, deferredSearch, sortField, sortDir]
  );

  const teamMembers = useMemo(
    () => filtered.filter((s) => STAFF_ROLES.includes(s.role)),
    [filtered]
  );
  const clientMembers = useMemo(
    () => filtered.filter((s) => s.role === "CLIENT"),
    [filtered]
  );

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
      return;
    }
    setSortField(field);
    setSortDir("asc");
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await createMember(createForm);
      setShowCreate(false);
      setCreateForm(emptyCreateForm);
      toast.exito("Cuenta creada");
      await reload();
    } catch (err) {
      setError(mensajeDeError(err, "Error al crear la cuenta"));
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (member: StaffMember) => {
    setEditMember(member);
    setEditForm({
      name: member.name,
      email: member.email,
      phone: member.phone || "",
      role: member.role,
      active: member.active,
      professionalId: getLinkedPro(member.id)?.id || "",
      unlinkProfessional: false,
    });
    setError("");
  };

  const handleResetPassword = async () => {
    if (!editMember) return;
    setResetSending(true);
    try {
      await enviarResetPassword(editMember.id);
      toast.exito("Enlace de restablecimiento enviado al correo del usuario");
    } catch (err) {
      toast.error(mensajeDeError(err, "No se pudo enviar el enlace"));
    } finally {
      setResetSending(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editMember) return;
    setSaving(true);
    setError("");
    try {
      await saveMemberChanges(
        editMember,
        editForm,
        getLinkedPro(editMember.id)
      );
      setEditMember(null);
      toast.exito("Cambios guardados");
      await reload();
    } catch (err) {
      setError(mensajeDeError(err, "Error al guardar los cambios"));
      // Alguna de las llamadas puede haberse aplicado: se recargan los datos
      // para que la tabla refleje el estado real.
      await reload();
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmMember) return;
    setSaving(true);
    try {
      await api.patch(`/auth/users/${confirmMember.id}/status`, {
        active: !confirmMember.active,
      });
      setConfirmId(null);
      toast.exito(
        confirmMember.active ? "Cuenta desactivada" : "Cuenta activada"
      );
      await reload();
    } catch (err) {
      logger.error(mensajeDeError(err));
      toast.error(mensajeDeError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        titulo="Cuentas"
        descripcion="Gestiona las cuentas de tu equipo y clientes"
        accion={
          canDo(role, "staff_create") && (
            <Button
              onClick={() => {
                setShowCreate(true);
                setCreateForm(emptyCreateForm);
                setError("");
              }}
            >
              <Plus className="mr-2 h-4 w-4" /> Crear cuenta
            </Button>
          )
        }
      />

      <div className="mb-6">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Buscar por nombre, email o teléfono..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Buscar cuentas"
          />
        </div>
      </div>

      {loading ? (
        <LoadingState recurso="las cuentas" />
      ) : loadError ? (
        <ErrorDeCarga
          error={loadError}
          recurso="las cuentas de usuario"
          onReintentar={() => void reloadStaff()}
        />
      ) : staff.length === 0 ? (
        <EmptyState
          icon={Users}
          titulo="Aún no hay cuentas"
          descripcion="Crea la primera para dar acceso a tu equipo."
          accion={
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="mr-2 h-4 w-4" /> Crear primera cuenta
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <p className="py-8 text-center text-muted-foreground">
          No se encontraron resultados para &quot;{search}&quot;
        </p>
      ) : (
        <>
          <MemberTable
            members={teamMembers}
            title="Equipo del negocio"
            icon={<Users className="h-4 w-4 text-primary" />}
            dotColor="bg-primary"
            role={role}
            sortField={sortField}
            sortDir={sortDir}
            onToggleSort={toggleSort}
            onEdit={openEdit}
            onRequestToggle={setConfirmId}
          />
          <MemberTable
            members={clientMembers}
            title="Clientes"
            icon={<UserCircle className="h-4 w-4 text-success" />}
            dotColor="bg-success"
            role={role}
            sortField={sortField}
            sortDir={sortDir}
            onToggleSort={toggleSort}
            onEdit={openEdit}
            onRequestToggle={setConfirmId}
          />
        </>
      )}

      <CreateMemberDialog
        open={showCreate}
        onClose={() => setShowCreate(false)}
        form={createForm}
        onChange={setCreateForm}
        onSubmit={handleCreate}
        unlinkedPros={unlinkedPros}
        onRecargarProfesionales={recargarProfesionales}
        saving={saving}
        error={error}
      />

      <EditMemberDialog
        member={editMember}
        onClose={() => setEditMember(null)}
        form={editForm}
        onChange={setEditForm}
        onSubmit={handleSaveEdit}
        linkedPro={editMember ? getLinkedPro(editMember.id) : undefined}
        unlinkedPros={unlinkedPros}
        onRecargarProfesionales={recargarProfesionales}
        onResetPassword={handleResetPassword}
        resetSending={resetSending}
        saving={saving}
        error={error}
      />

      <ConfirmDialog
        open={!!confirmMember}
        onClose={() => setConfirmId(null)}
        onConfirm={handleConfirmToggle}
        title={confirmMember?.active ? "Desactivar cuenta" : "Activar cuenta"}
        confirmLabel={
          confirmMember?.active ? "Sí, desactivar cuenta" : "Sí, activar cuenta"
        }
        pending={saving}
        variant={confirmMember?.active ? "destructive" : "default"}
        registro={confirmMember?.name}
        consecuencias={
          confirmMember?.active
            ? "dejará de poder iniciar sesión en el panel."
            : "vuelve a poder iniciar sesión en el panel."
        }
        seConserva={
          confirmMember?.role === "PROFESSIONAL"
            ? "Su perfil profesional sigue activo en el equipo del negocio."
            : undefined
        }
      />
    </div>
  );
}
