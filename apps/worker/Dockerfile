FROM node:22-alpine AS build
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/worker/package.json apps/worker/
RUN npm install --include-workspace-root --workspace=@aav/shared --workspace=@aav/worker
COPY packages/shared packages/shared
COPY apps/worker apps/worker
RUN npm run build --workspace=@aav/shared && npm run build --workspace=@aav/worker

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
COPY --from=build /app/apps/worker/package.json ./apps/worker/
CMD ["node", "apps/worker/dist/index.js"]
