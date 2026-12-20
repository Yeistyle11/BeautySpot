"use client";

// Dialogo para editar un miembro: datos, rol, estado y vinculo con un profesional.
import { rutaDeAlta } from "@/lib/alta-por-url";
import { Link2 } from "lucide-react";
import { UserCog } from "lucide-react";
import { SubmitButton } from "@/components/ui/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Field } from "@/components/ui/field";
import { SelectorDeEntidad } from "@/components/ui/selector-de-entidad";
import { BotonDeCancelar, Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import type { EditForm, Professional, StaffMember } from "./schemas";

/** Grupo de campos del formulario, con su titulo. */
function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      {children}
    </div>
  );
}

interface EditMemberDialogProps {
  member: StaffMember | null;
  onClose: () => void;
  form: EditForm;
  onChange: (form: EditForm) => void;
  onSubmit: (e: React.FormEvent) => void;
  /** Profesional ya vinculado a esta cuenta, si lo hay. */
  linkedPro: Professional | undefined;
  unlinkedPros: Professional[];
  /** Recarga el equipo tras dar de alta un profesional desde aqui. */
  onRecargarProfesionales?: () => Promise<unknown>;
  /** Envía al titular un enlace para restablecer su contraseña. */
  onResetPassword: () => void;
  /** El enlace de restablecimiento se está enviando. */
  resetSending: boolean;
  saving: boolean;
  error: string;
}

/**
 * Edicion de una cuenta en un solo formulario: datos personales, contrasena,
 * estado y vinculo con el perfil profesional. Se guarda todo junto porque cada
 * seccion pega contra un endpoint distinto y separarlo pediria cuatro pasos.
 */
export function EditMemberDialog({
  member,
  onClose,
  form,
  onChange,
  onSubmit,
  linkedPro,
  unlinkedPros,
  onRecargarProfesionales,
  onResetPassword,
  resetSending,
  saving,
  error,
}: EditMemberDialogProps) {
  const set = (patch: Partial<EditForm>) => onChange({ ...form, ...patch });

  return (
    <Dialog
      open={!!member}
      onClose={onClose}
      title={member ? `Editar: ${member.name}` : "Editar cuenta"}
      icono={UserCog}
      wide
      pie={
        member && (
          <>
            <BotonDeCancelar />
            <SubmitButton
              form="cuenta-de-usuario"
              label="Guardar todos los cambios"
              pendingLabel="Guardando..."
              pending={saving}
            />
          </>
        )
      }
    >
      {member && (
        <form id="cuenta-de-usuario" onSubmit={onSubmit} className="space-y-6">
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
            >
              {error}
            </p>
          )}

          <Section title="Datos personales">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nombre">
                <Input
                  value={form.name}
                  onChange={(e) => set({ name: e.target.value })}
                />
              </Field>
              <Field label="Email">
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => set({ email: e.target.value })}
                />
              </Field>
              <Field label="Teléfono" className="sm:col-span-2">
                <Input
                  value={form.phone}
                  onChange={(e) => set({ phone: e.target.value })}
                />
              </Field>
            </div>
          </Section>

          {/* El dueño no se resetea desde aqui: conserva el control del negocio. */}
          {member.role !== "OWNER" && (
            <Section title="Contraseña">
              <div className="space-y-3 rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">
                  Se enviará un enlace al correo del usuario para que
                  restablezca su contraseña. Tú no la defines.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={onResetPassword}
                  disabled={resetSending}
                >
                  {resetSending
                    ? "Enviando..."
                    : "Enviar enlace de restablecimiento"}
                </Button>
              </div>
            </Section>
          )}

          {/* El dueño del negocio no puede desactivarse: se quedaria sin acceso. */}
          {member.role !== "OWNER" && (
            <Section title="Estado de la cuenta">
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center gap-3">
                  <Switch
                    id="member-active"
                    checked={form.active}
                    onCheckedChange={(checked) => set({ active: checked })}
                  />
                  <Label htmlFor="member-active" className="text-sm">
                    {form.active ? "Cuenta activa" : "Cuenta inactiva"}
                  </Label>
                </div>
                <p className="text-xs text-muted-foreground">
                  {form.active
                    ? "El usuario puede iniciar sesión y usar la plataforma."
                    : "El usuario no podra iniciar sesión, pero su perfil profesional seguira activo en el equipo."}
                </p>
              </div>
            </Section>
          )}

          {member.role === "PROFESSIONAL" && (
            <Section title="Perfil profesional">
              {linkedPro ? (
                <div className="flex items-center gap-3 rounded-lg border border-success-soft bg-success-soft p-3">
                  <Link2 className="h-4 w-4 text-success" />
                  <div className="flex-1">
                    <p className="text-sm font-medium">
                      Vinculado a: {linkedPro.name || "Sin nombre"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Este usuario esta asociado al perfil profesional
                    </p>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="rounded-sm border-input"
                      checked={form.unlinkProfessional}
                      onChange={(e) =>
                        set({
                          unlinkProfessional: e.target.checked,
                          professionalId: "",
                        })
                      }
                    />
                    <span className="text-xs font-medium text-destructive">
                      Desvincular
                    </span>
                  </label>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="edit-link-professional">
                    Vincular a profesional
                  </Label>
                  {unlinkedPros.length > 0 ? (
                    <SelectorDeEntidad
                      id="edit-link-professional"
                      opciones={unlinkedPros.map((p) => ({
                        id: p.id,
                        nombre: p.name || "Sin nombre",
                      }))}
                      value={form.professionalId}
                      onChange={(id) => set({ professionalId: id })}
                      etiquetaDeVacio="Sin vincular"
                      placeholder="Buscar profesional..."
                      etiquetaDeAlta="Crear profesional"
                      rutaDeAlta={rutaDeAlta("/dashboard/professionals")}
                      onRecargarOpciones={onRecargarProfesionales}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No hay profesionales disponibles para vincular.
                    </p>
                  )}
                </div>
              )}
            </Section>
          )}
        </form>
      )}
    </Dialog>
  );
}
