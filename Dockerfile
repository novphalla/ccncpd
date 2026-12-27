FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG PUBLIC_SUPABASE_URL=http://localhost:8000
ARG PUBLIC_SUPABASE_ANON_KEY=
ARG PUBLIC_R2_PUBLIC_URL=https://pub-e777109627c14b1cae763475813e7d65.r2.dev
ARG PUBLIC_VAPID_PUBLIC_KEY=

ENV SVELTEKIT_ADAPTER=node
ENV PUBLIC_SUPABASE_URL=$PUBLIC_SUPABASE_URL
ENV PUBLIC_SUPABASE_ANON_KEY=$PUBLIC_SUPABASE_ANON_KEY
ENV PUBLIC_R2_PUBLIC_URL=$PUBLIC_R2_PUBLIC_URL
ENV PUBLIC_VAPID_PUBLIC_KEY=$PUBLIC_VAPID_PUBLIC_KEY

RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app

COPY --from=builder /app/build ./build
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json

RUN mkdir -p /app/storage-data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV LOCAL_STORAGE_DIR=/app/storage-data
ENV BODY_SIZE_LIMIT=536870912

EXPOSE 3000

CMD ["node", "build"]
