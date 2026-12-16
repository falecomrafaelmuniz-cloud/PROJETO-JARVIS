# Tela do JARVIS (Next.js) em modo nuvem: so a pagina /mobile fica acessivel.
# Contexto de build: pasta frontend/ (veja docker-compose.yml).
FROM node:22-slim

ARG JARVIS_MODO_NUVEM=1
ENV JARVIS_MODO_NUVEM=${JARVIS_MODO_NUVEM} \
    NEXT_TELEMETRY_DISABLED=1 \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    NODE_ENV=production

RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
# NODE_ENV=production nao pode pular as devDependencies (o build precisa do tailwind/typescript).
RUN pnpm install --frozen-lockfile --prod=false

COPY . .
RUN pnpm build

EXPOSE 3000
CMD ["pnpm", "start", "-H", "0.0.0.0", "-p", "3000"]
