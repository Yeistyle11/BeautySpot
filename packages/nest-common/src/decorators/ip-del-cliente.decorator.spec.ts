import { IP_DESCONOCIDA, ipDeLaCabecera } from "./ip-del-cliente.decorator";

describe("ipDeLaCabecera", () => {
  it.each(["203.0.113.7", "2001:db8::1", "::ffff:203.0.113.7"])(
    "acepta %s",
    (ip) => {
      expect(ipDeLaCabecera(ip)).toBe(ip);
    }
  );

  // La IP es parte de una clave en la base: un valor arbitrario no entra.
  it.each([undefined, "", "1.2.3.4, 5.6.7.8", "<script>", "a".repeat(50), 42])(
    "sin una IP reconocible devuelve la desconocida (%p)",
    (valor) => {
      expect(ipDeLaCabecera(valor)).toBe(IP_DESCONOCIDA);
    }
  );
});
