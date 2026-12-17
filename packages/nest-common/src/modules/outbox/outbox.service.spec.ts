import { EventNames } from "@beautyspot/event-types";
import { OutboxService } from "./outbox.service";
import { OutboxMessageEntity } from "./outbox-message.entity";
import { conContextoPeticion } from "../../observability/request-context";

describe("OutboxService", () => {
  let service: OutboxService;
  let mockRepo: any;
  let mockManager: any;

  beforeEach(() => {
    mockRepo = {
      create: jest.fn((entity: any) => ({ ...entity })),
      save: jest.fn((entity: any) =>
        Promise.resolve({ id: "uuid-generado", ...entity })
      ),
    };
    mockManager = {
      getRepository: jest.fn().mockReturnValue(mockRepo),
    };
    service = new OutboxService();
  });

  it("debería crear y guardar el mensaje con el repositorio del manager", async () => {
    const result = await service.enqueue(mockManager, {
      eventType: EventNames.PAYMENT_PAYMENT_REGISTERED,
      aggregateType: "payment",
      aggregateId: "pay-123",
      payload: { amount: 100 },
    });

    expect(mockManager.getRepository).toHaveBeenCalledWith(OutboxMessageEntity);
    expect(mockRepo.create).toHaveBeenCalledWith({
      eventType: EventNames.PAYMENT_PAYMENT_REGISTERED,
      aggregateType: "payment",
      aggregateId: "pay-123",
      payload: { amount: 100 },
      correlationId: null,
    });
    expect(mockRepo.save).toHaveBeenCalled();
    expect(result.id).toBe("uuid-generado");
  });

  it("debería usar exclusivamente el manager provisto (misma transacción que el caller)", async () => {
    await service.enqueue(mockManager, {
      eventType: EventNames.PAYMENT_PAYMENT_REGISTERED,
      aggregateType: "y",
      aggregateId: "z",
      payload: {},
    });

    expect(mockManager.getRepository).toHaveBeenCalledTimes(1);
  });

  it("guarda el id de la petición que escribe el evento", async () => {
    await conContextoPeticion({ requestId: "id-de-la-peticion" }, () =>
      service.enqueue(mockManager, {
        eventType: EventNames.PAYMENT_PAYMENT_REGISTERED,
        aggregateType: "payment",
        aggregateId: "pay-123",
        payload: {},
      })
    );

    expect(mockRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ correlationId: "id-de-la-peticion" })
    );
  });
});
