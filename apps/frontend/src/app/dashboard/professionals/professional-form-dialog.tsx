"use client";

// Formulario de alta/edicion de un profesional.
import { rutaDeAlta } from "@/lib/alta-por-url";
import { UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { CampoDeImagen } from "@/components/ui/campo-de-imagen";
import { SelectorDeEntidad } from "@/components/ui/selector-de-entidad";
import { BotonDeCancelar, Dialog } from "@/components/ui/dialog";
import { AvisoDeConflicto } from "@/components/ui/aviso-de-conflicto";
import type { Category, ProfessionalForm } from "./schemas";

interface ProfessionalFormDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  form: ProfessionalForm;
  onChange: (form: ProfessionalForm) => void;
  categories: Category[];
  /** Recarga el catalogo de categorias tras crear una desde aqui. */
  onRecargarCategorias?: () => Promise<unknown>;
  title: string;
  submitLabel: string;
  /** Motivo del 409 cuando otra persona guardó la ficha mientras tanto. */
  conflicto?: string;
  /** Cambia lo escrito por la ficha guardada. */
  onRecargar?: () => void;
  recargando?: boolean;
}

/**
 * Formulario de alta y edicion de un profesional: los campos son los mismos en
 * los dos casos, solo cambian el titulo y la etiqueta del boton.
 */
export function ProfessionalFormDialog({
  open,
  onClose,
  onSubmit,
  form,
  onChange,
  categories,
  onRecargarCategorias,
  title,
  submitLabel,
  conflicto,
  onRecargar,
  recargando,
}: ProfessionalFormDialogProps) {
  const set = (patch: Partial<ProfessionalForm>) =>
    onChange({ ...form, ...patch });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      icono={UserRound}
      wide
      pie={
        <>
          <BotonDeCancelar />
          <Button type="submit" form="profesional">
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id="profesional" onSubmit={onSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre *">
            <Input
              placeholder="Carlos Professional"
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              required
            />
          </Field>
          <Field label="Categoría">
            <SelectorDeEntidad
              opciones={categories
                .filter((c) => c.active)
                .map((c) => ({ id: c.id, nombre: c.name }))}
              value={form.categoryId}
              onChange={(id) => set({ categoryId: id })}
              etiquetaDeVacio="Sin categoría"
              placeholder="Buscar categoría..."
              etiquetaDeAlta="Crear categoría"
              rutaDeAlta={rutaDeAlta("/dashboard/categories")}
              onRecargarOpciones={onRecargarCategorias}
            />
          </Field>
          <Field label="Especialidades" hint="Separadas por comas">
            <Input
              placeholder="cortes, barba, tintes"
              value={form.specialties}
              onChange={(e) => set({ specialties: e.target.value })}
            />
          </Field>
          <Field label="Experiencia (años)">
            <Input
              type="number"
              min={0}
              value={form.yearsExp}
              onChange={(e) => set({ yearsExp: e.target.value })}
            />
          </Field>
          <div className="sm:col-span-2">
            <CampoDeImagen
              etiqueta="Foto de perfil"
              proposito="profesional"
              forma="cuadrada"
              valor={form.photo}
              alCambiar={(photo) => set({ photo: photo ?? "" })}
              ayuda="Cuadrada, con la cara centrada."
            />
          </div>
          <Field label="Biografia" className="sm:col-span-2">
            <Input
              placeholder="Breve descripción profesional..."
              value={form.bio}
              onChange={(e) => set({ bio: e.target.value })}
            />
          </Field>
        </div>
        {conflicto && onRecargar && (
          <AvisoDeConflicto
            mensaje={conflicto}
            onRecargar={onRecargar}
            recargando={recargando}
          />
        )}
      </form>
    </Dialog>
  );
}
