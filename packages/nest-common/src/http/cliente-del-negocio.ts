import { BadRequestException } from "@nestjs/common";
import type { InternalHttpClient } from "./internal-http.client";

/**
 * Exige que la ficha de cliente sea del negocio. Un id de cliente llega del
 * navegador: sin esta comprobación, una cita o un cobro podría colgarse de la
 * ficha de otro negocio y exponer sus datos en el aviso o en la factura.
 * Lo pregunta a core, que acota por negocio.
 */
export async function exigirClienteDelNegocio(
  http: InternalHttpClient,
  businessId: string,
  clientId: string
): Promise<void> {
  const fichas = await http.pedir<{ id: string }[]>(
    "core",
    `/internal/clients/names?businessId=${encodeURIComponent(businessId)}&ids=${encodeURIComponent(clientId)}`
  );
  if (!fichas?.some((ficha) => ficha.id === clientId)) {
    throw new BadRequestException("El cliente no es de este negocio");
  }
}
