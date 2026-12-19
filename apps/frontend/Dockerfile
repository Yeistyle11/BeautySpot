# @beautyspot/frontend (Next.js 16) — build multi-stage desde la RAÍZ del monorepo.
# Construir con:
#   docker build -f apps/frontend/Dockerfile #     --build-arg NEXT_PUBLIC_SITE_URL=https://appbeautyspot.com -t frontend .

FROM node:26.12.1-alpine AS builder
# Next las escribe en el build: el rewrite de /api hacia GATEWAY_URL queda en el
# manifiesto de rutas y las NEXT_PUBLIC_* en el JavaScript del navegador, así
# que el env_file del contenedor llega tarde para ellas.
ARG GATEWAY_URL=http://api-gateway:3000
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_IMAGE_HOSTS=
ENV GATEWAY_URL=$GATEWAY_URL     NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL     NEXT_PUBLIC_IMAGE_HOSTS=$NEXT_PUBLIC_IMAGE_HOSTS
WORKDIR /app
COPY . .
# npm ci: las versiones exactas del lockfile, las mismas que validó CI.
RUN npm ci --legacy-peer-deps
RUN npx turbo run build --filter=@beautyspot/frontend

FROM node:26.12.1-alpine
# Solo el servidor que traza Next (output: "standalone"): sus módulos, no el
# node_modules entero del monorepo con las herramientas de build y de test.
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/apps/frontend/.next/standalone ./
# Lo que standalone deja fuera a propósito: los estáticos del build y public/.
COPY --from=builder /app/apps/frontend/.next/static ./apps/frontend/.next/static
COPY --from=builder /app/apps/frontend/public ./apps/frontend/public
# Next escribe en .next en marcha (caché de imágenes y la revalidación de las
# páginas del marketplace), así que esa carpeta es del usuario que lo ejecuta.
RUN chown -R node:node /app/apps/frontend/.next
WORKDIR /app/apps/frontend
EXPOSE 8080

# Sin privilegios: una ejecución remota de código no da root dentro del
# contenedor. Todo lo copiado es de root y solo lectura para este usuario.
USER node

# El frontend no expone /health: basta con que Next sirva la portada.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
