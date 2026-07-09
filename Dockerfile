# --- Stage 1: build the frontend ---
FROM node:20-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- Stage 2: backend runtime (serves the API + built UI) ---
FROM node:20-bookworm-slim
ENV NODE_ENV=production
# Build tools for better-sqlite3's native addon (used only if no prebuilt binary matches).
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/ ./
# Bring in the compiled frontend so the backend serves it single-origin.
COPY --from=frontend /app/frontend/dist /app/frontend/dist

# Persist the SQLite database on a mounted volume (see docker run -v below).
ENV DATABASE_PATH=/data/data.sqlite
VOLUME ["/data"]
ENV PORT=8090
EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||8090)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/index.js"]
