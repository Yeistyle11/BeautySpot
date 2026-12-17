import { ValidateBy, buildMessage } from "class-validator";
import { claveDeImagenPropia } from "./imagen-propia";

/** Acepta solo una imagen subida a la app, o la cadena vacía para quitarla. */
export function EsImagenSubida(): PropertyDecorator {
  return ValidateBy({
    name: "esImagenSubida",
    validator: {
      validate: (valor: unknown) =>
        valor === "" ||
        (typeof valor === "string" && claveDeImagenPropia(valor) !== null),
      defaultMessage: buildMessage(
        () => "La imagen tiene que subirse desde el panel"
      ),
    },
  });
}
