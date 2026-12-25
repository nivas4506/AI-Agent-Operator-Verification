FROM node:26-alpine AS build
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/verifier-api/package.json apps/verifier-api/
RUN npm install --include-workspace-root --workspace=@aav/shared --workspace=@aav/verifier-api
COPY packages/shared packages/shared
COPY apps/verifier-api apps/verifier-api
RUN npm run build --workspace=@aav/shared && npm run build --workspace=@aav/verifier-api && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
ENV PORT=80
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/apps/verifier-api/dist ./apps/verifier-api/dist
COPY --from=build /app/apps/verifier-api/src/db/migrations ./apps/verifier-api/dist/db/migrations
COPY --from=build /app/apps/verifier-api/package.json ./apps/verifier-api/
USER node
EXPOSE 80
CMD ["node", "apps/verifier-api/dist/index.js"]
