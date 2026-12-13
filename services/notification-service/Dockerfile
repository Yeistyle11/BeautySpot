# @beautyspot/notification-service — build multi-stage desde la RAÍZ del monorepo.
# Construir con:  docker build -f services/notification-service/Dockerfile -t notification-service .
# El contexto debe ser la raíz del repo para acceder a los workspaces @beautyspot/*.

FROM node:26.12.1-alpine AS builder
WORKDIR /app
COPY . .
# npm ci: las versiones exactas del lockfile, las mismas que validó CI.
RUN npm ci --legacy-peer-deps
# turbo construye el servicio y, por dependsOn ^build, sus paquetes compartidos.
RUN npx turbo run build --filter=@beautyspot/notification-service
# Fuera las dependencias de desarrollo (compilador, jest, eslint…): la imagen
# solo ejecuta dist/, también para migrar (migration:run:dist).
RUN npm prune --omit=dev --legacy-peer-deps

FROM node:26.12.1-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/services/notification-service ./services/notification-service
WORKDIR /app/services/notification-service
EXPOSE 3005

# Sin privilegios: una ejecución remota de código no da root dentro del
# contenedor. Todo lo copiado es de root y solo lectura para este usuario.
USER node

# El orquestador necesita saber si el proceso atiende, no solo si vive.
# Se usa el /health del propio servicio (node, para no depender de curl,
# que la imagen alpine no trae).
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3005/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
