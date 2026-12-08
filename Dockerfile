# Plon целиком: React-интерфейс + API в одном образе.
# Сборка из корня репозитория: docker compose up --build

FROM node:24-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:24-alpine AS backend
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=backend /app/backend/dist ./dist
COPY backend/migrations ./migrations
COPY backend/admin-ui ./admin-ui
COPY backend/seed ./seed
COPY backend/samples ./samples
# Сервер ищет сборку интерфейса в ../frontend/dist (переменная FRONTEND_DIST).
COPY --from=frontend /app/frontend/dist /app/frontend/dist
EXPOSE 3000
CMD ["node", "dist/server.js"]
