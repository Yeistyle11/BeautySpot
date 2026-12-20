"use client";

// Aviso de que lo que se esta editando cambio mientras tanto.
import { Button } from "@/components/ui/button";

interface AvisoDeConflictoProps {
  /** Motivo, tal como lo redacta el servidor. */
  mensaje: string;
  onRecargar: () => void;
  recargando?: boolean;
}

/**
 * Va dentro del formulario y no en un aviso efimero: aqui hay algo que decidir,
 * y lo escrito sigue en pantalla hasta que se pulsa Recargar, que es lo que lo
 * cambia por la version guardada.
 */
export function AvisoDeConflicto({
  mensaje,
  onRecargar,
  recargando,
}: AvisoDeConflictoProps) {
  return (
    <div
      role="alert"
      className="space-y-2 rounded-lg border border-warning/40 bg-warning-soft/40 p-3"
    >
      <p className="text-sm">{mensaje}</p>
      <p className="text-xs text-muted-foreground">
        Al recargar veras lo que hay guardado y se descartara lo que has
        escrito.
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onRecargar}
        disabled={recargando}
      >
        {recargando ? "Recargando..." : "Recargar"}
      </Button>
    </div>
  );
}
