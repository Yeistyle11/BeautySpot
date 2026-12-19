import { Role } from "@beautyspot/shared-types";
import { AuthEventListeners } from "./auth-event-listeners.service";

describe("AuthEventListeners", () => {
  const asegurar = jest.fn().mockResolvedValue({ id: "mem-1" });
  const listeners = new AuthEventListeners({ asegurar } as never);

  const evento = (ownerId: string) =>
    ({
      eventId: "evt-1",
      payload: {
        businessId: "biz-1",
        slug: "salon",
        name: "Salón",
        businessType: "BARBERIA",
        ownerId,
      },
    }) as never;

  beforeEach(() => asegurar.mockClear());

  it("deja al dueño del negocio nuevo como OWNER", async () => {
    await listeners.handleBusinessCreated(evento("user-1"));

    expect(asegurar).toHaveBeenCalledWith({
      userId: "user-1",
      businessId: "biz-1",
      role: Role.OWNER,
      invitedBy: "user-1",
    });
  });

  it("no hace nada con un alta sin dueño", async () => {
    await listeners.handleBusinessCreated(evento(""));

    expect(asegurar).not.toHaveBeenCalled();
  });
});
