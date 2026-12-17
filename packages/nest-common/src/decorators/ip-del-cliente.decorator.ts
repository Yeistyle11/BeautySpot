import { createParamDecorator, ExecutionContext } from "@nestjs/common";

/**
 * Cabecera con la IP del cliente, que escribe el gateway según `TRUST_PROXY`
 * sobre la que mande el cliente.
 */
export const CLIENT_IP_HEADER = "x-client-ip";

/** Lo que vale la IP cuando no llega o no parece una. */
export const IP_DESCONOCIDA = "desconocida";

/** IPv4, IPv6 o IPv4 mapeada en IPv6: dígitos hexadecimales, `.` y `:`. */
const PATRON_IP = /^[0-9A-Fa-f:.]{2,45}$/;

/** IP de la cabecera, o `IP_DESCONOCIDA` si falta o no tiene forma de IP. */
export function ipDeLaCabecera(valor: unknown): string {
  return typeof valor === "string" && PATRON_IP.test(valor)
    ? valor
    : IP_DESCONOCIDA;
}

/** Inyecta la IP del cliente que reenvía el gateway. */
export const IpDelCliente = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string =>
    ipDeLaCabecera(ctx.switchToHttp().getRequest().headers?.[CLIENT_IP_HEADER])
);
