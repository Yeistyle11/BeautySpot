// Seccion de historia/presentacion del perfil publico.
import Image from "next/image";
import { Clock, Quote } from "lucide-react";
import { imageUnoptimized } from "@/lib/image";

/** Presentacion del negocio: su texto y su foto. */
export function StorySection({
  title,
  storyTitle,
  storyText,
  storyImage,
  foundedYear,
  founders,
}: {
  title: string;
  storyTitle: string | null;
  storyText: string;
  storyImage: string | null;
  foundedYear: number | null;
  founders: string | null;
}) {
  return (
    <section className="mb-12">
      <h2 className="mb-6 flex items-center gap-2 text-2xl font-bold">
        <Quote className="h-5 w-5 text-primary" />
        {title}
      </h2>
      <div className="flex flex-col gap-6 sm:flex-row">
        {storyImage && (
          <div className="shrink-0 sm:w-1/3">
            <Image
              src={storyImage}
              alt={storyTitle || "Historia"}
              width={400}
              height={300}
              unoptimized={imageUnoptimized(storyImage)}
              className="h-48 w-full rounded-xl object-cover sm:h-full"
            />
          </div>
        )}
        <div className="flex-1">
          {storyTitle && (
            <h3 className="mb-3 text-xl font-semibold text-primary">
              {storyTitle}
            </h3>
          )}
          <p className="whitespace-pre-line leading-relaxed text-muted-foreground">
            {storyText}
          </p>
          {(foundedYear || founders) && (
            <div className="mt-4 flex flex-wrap gap-4 text-sm text-muted-foreground">
              {foundedYear && (
                <span className="flex items-center gap-1">
                  <Clock className="h-4 w-4" />
                  Fundado en {foundedYear}
                </span>
              )}
              {founders && <span>Fundadores: {founders}</span>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
