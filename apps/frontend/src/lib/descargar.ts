// Descarga de ficheros binarios del gateway.
import { ApiError } from "./api-error";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

/**
 * Lo que se mantiene viva la URL del blob tras pedir la descarga: Safari y
 * Firefox la leen después del clic, y revocarla en el acto la cancela.
 */
export const VIDA_DE_LA_URL_MS = 60_000;

/** Pide un PDF al gateway y lo guarda con el nombre indicado. */
export async function descargarPdf(
  path: string,
  filename: string
): Promise<void> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    headers: { Accept: "application/pdf" },
  });

  const tipo = res.headers.get("content-type") ?? "";
  if (!res.ok || !tipo.includes("application/pdf")) {
    throw new ApiError(res.status, "No se pudo descargar el documento");
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = filename;
  // Firefox no sigue un enlace que no está en el documento.
  enlace.style.display = "none";
  document.body.appendChild(enlace);
  try {
    enlace.click();
  } finally {
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), VIDA_DE_LA_URL_MS);
  }
}
