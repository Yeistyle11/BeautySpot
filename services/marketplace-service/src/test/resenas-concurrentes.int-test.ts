import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import { insertarFila } from "@beautyspot/database";
import { entities } from "../orm-entities";
import { ReviewEntity } from "../entities/review.entity";
import { ReviewHelpfulEntity } from "../entities/review-helpful.entity";
import { ReviewReportEntity } from "../entities/review-report.entity";
import { BusinessProfileEntity } from "../entities/business-profile.entity";
import { ProfessionalProfileEntity } from "../entities/professional-profile.entity";
import { ReviewsService } from "../modules/reviews/reviews.service";
import { BusinessProfilesService } from "../modules/business-profiles/business-profiles.service";
import { ProfessionalProfilesService } from "../modules/professional-profiles/professional-profiles.service";

const NEGOCIO = randomUUID();
const PROFESIONAL = randomUUID();
const AUTOR = randomUUID();

/**
 * Votos, borrado y medias de las reseñas contra Postgres real: los contadores
 * no se desfasan con peticiones simultáneas (`npm run test:int`).
 */
describe("Integración: reseñas con peticiones simultáneas", () => {
  let dataSource: DataSource;
  let reviews: ReviewsService;

  const fila = async (tabla: string, valores: Record<string, unknown>) => {
    const id = randomUUID();
    const error = await insertarFila(dataSource, tabla, { id, ...valores });
    if (error) throw new Error(`${tabla}: ${JSON.stringify(error)}`);
    return id;
  };

  const resena = (rating: number, extra: Record<string, unknown> = {}) =>
    fila("reviews", {
      business_id: NEGOCIO,
      professional_id: PROFESIONAL,
      client_id: AUTOR,
      appointment_id: randomUUID(),
      status: "PUBLICADA",
      rating,
      comment: "Comentario",
      helpful_count: 0,
      report_count: 0,
      ...extra,
    });

  const utiles = async (id: string) =>
    (await dataSource.getRepository(ReviewEntity).findOneByOrFail({ id }))
      .helpfulCount;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
    });
    await dataSource.initialize();

    // Las medias, con el código real de cada servicio sobre su repositorio.
    const perfiles = {
      updateRating: (...args: unknown[]) =>
        BusinessProfilesService.prototype.updateRating.apply(
          { repo: dataSource.getRepository(BusinessProfileEntity) },
          args as never
        ),
      invalidarCache: async () => undefined,
    };
    const profesionales = {
      updateRating: (...args: unknown[]) =>
        ProfessionalProfilesService.prototype.updateRating.apply(
          { repo: dataSource.getRepository(ProfessionalProfileEntity) },
          args as never
        ),
    };
    reviews = new ReviewsService(
      dataSource.getRepository(ReviewEntity),
      dataSource,
      perfiles as never,
      profesionales as never,
      null as never,
      null as never
    );
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(
      `TRUNCATE TABLE "review_helpful", "review_reports", "reviews",
         "business_profiles", "professional_profiles" CASCADE`
    );
    await fila("business_profiles", { business_id: NEGOCIO });
    await fila("professional_profiles", {
      business_id: NEGOCIO,
      professional_id: PROFESIONAL,
    });
  });

  it("un doble clic en «útil» cuenta un voto", async () => {
    const id = await resena(5);

    const resultados = await Promise.allSettled([
      reviews.markHelpful(id, AUTOR),
      reviews.markHelpful(id, AUTOR),
      reviews.markHelpful(id, AUTOR),
    ]);

    expect(resultados.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await utiles(id)).toBe(1);
    expect(
      await dataSource.getRepository(ReviewHelpfulEntity).countBy({
        reviewId: id,
      })
    ).toBe(1);
  });

  it("quitar el voto dos veces a la vez resta uno", async () => {
    const id = await resena(5);
    await reviews.markHelpful(id, AUTOR);
    await reviews.markHelpful(id, randomUUID());

    await Promise.all([
      reviews.unmarkHelpful(id, AUTOR),
      reviews.unmarkHelpful(id, AUTOR),
    ]);

    expect(await utiles(id)).toBe(1);
  });

  it("votar una reseña que no existe no deja el voto", async () => {
    await expect(reviews.markHelpful(randomUUID(), AUTOR)).rejects.toThrow(
      "Reseña no encontrada"
    );
    expect(await dataSource.getRepository(ReviewHelpfulEntity).count()).toBe(0);
  });

  it("borrar la reseña se lleva sus votos y denuncias", async () => {
    const id = await resena(2);
    await reviews.markHelpful(id, randomUUID());
    await fila("review_reports", {
      review_id: id,
      user_id: randomUUID(),
      reason: "SPAM",
    });

    await reviews.remove(id, AUTOR);

    expect(
      await dataSource.getRepository(ReviewHelpfulEntity).countBy({
        reviewId: id,
      })
    ).toBe(0);
    expect(
      await dataSource.getRepository(ReviewReportEntity).countBy({
        reviewId: id,
      })
    ).toBe(0);
  });

  it("las medias cuentan todas las reseñas, también las ocultas", async () => {
    await resena(5);
    await resena(4);
    await resena(2, { status: "OCULTA" });

    await reviews["recalcularMedias"](
      { businessId: NEGOCIO, professionalId: PROFESIONAL } as ReviewEntity,
      dataSource.manager
    );

    const negocio = await dataSource
      .getRepository(BusinessProfileEntity)
      .findOneByOrFail({ businessId: NEGOCIO });
    const profesional = await dataSource
      .getRepository(ProfessionalProfileEntity)
      .findOneByOrFail({ professionalId: PROFESIONAL });
    expect(Number(negocio.rating)).toBe(3.67);
    expect(negocio.totalReviews).toBe(3);
    expect(Number(profesional.rating)).toBe(3.67);
    expect(profesional.totalReviews).toBe(3);
  });

  it("sin reseñas la media queda en cero", async () => {
    const id = await resena(5);
    await reviews.remove(id, AUTOR);

    const negocio = await dataSource
      .getRepository(BusinessProfileEntity)
      .findOneByOrFail({ businessId: NEGOCIO });
    expect(Number(negocio.rating)).toBe(0);
    expect(negocio.totalReviews).toBe(0);
  });
});
