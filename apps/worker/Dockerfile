FROM node:26-alpine AS build
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/worker/package.json apps/worker/
RUN npm install --include-workspace-root --workspace=@aav/shared --workspace=@aav/worker
COPY packages/shared packages/shared
COPY apps/worker apps/worker
RUN npm run build --workspace=@aav/shared && npm run build --workspace=@aav/worker && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
COPY --from=build /app/apps/worker/package.json ./apps/worker/
USER node
CMD ["node", "apps/worker/dist/index.js"]
