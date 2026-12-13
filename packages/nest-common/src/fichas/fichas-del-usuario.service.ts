import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { InternalHttpClient } from "../http/internal-http.client";

/** Lo que interesa de `/internal/clients/by-user`: el id de cada ficha. */
interface FichaDeCliente {
  id?: unknown;
}

/** Resuelve las fichas de cliente que pertenecen a un usuario. */
@Injectable()
export class FichasDelUsuarioService {
  constructor(private readonly http: InternalHttpClient) {}

  /** Ids de las fichas del usuario. Falla si core no responde. */
  async de(userId: string): Promise<string[]> {
    const fichas = await this.http.pedir<FichaDeCliente[]>(
      "core",
      `/internal/clients/by-user/${userId}`
    );

    // Un usuario sin fichas llega como lista vacía (o sin datos). Otra cosa es
    // un contrato roto, y responder "no tienes citas" lo ocultaría.
    if (fichas === null) return [];
    if (!Array.isArray(fichas)) {
      throw new ServiceUnavailableException(
        "core-service devolvió las fichas del usuario en un formato no válido"
      );
    }
    return fichas
      .map((ficha) => ficha.id)
      .filter((id): id is string => typeof id === "string");
  }
}
