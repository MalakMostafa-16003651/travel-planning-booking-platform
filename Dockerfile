FROM node:24-bookworm-slim
WORKDIR /app

COPY backend/package*.json backend/
COPY frontend/package*.json frontend/
RUN npm --prefix backend ci --include=dev && npm --prefix frontend ci --include=dev

COPY backend/ backend/
COPY frontend/ frontend/
COPY scripts/start-render.mjs scripts/

ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_PLATFORM_CURRENCY=USD
RUN npm --prefix backend run build && npm --prefix frontend run build

USER node
CMD ["node", "scripts/start-render.mjs"]
