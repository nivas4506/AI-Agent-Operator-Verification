FROM node:26-alpine AS build
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/sdk/package.json packages/sdk/
COPY apps/demo-catalogue/package.json apps/demo-catalogue/
RUN npm install --include-workspace-root --workspace=@aav/shared --workspace=@aav/sdk --workspace=@aav/demo-catalogue
COPY packages/shared packages/shared
COPY packages/sdk packages/sdk
COPY apps/demo-catalogue apps/demo-catalogue
RUN npm run build --workspace=@aav/shared && npm run build --workspace=@aav/sdk && npm run build --workspace=@aav/demo-catalogue && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
ENV PORT=80
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/packages/sdk/dist ./packages/sdk/dist
COPY --from=build /app/packages/sdk/package.json ./packages/sdk/
COPY --from=build /app/apps/demo-catalogue/dist ./apps/demo-catalogue/dist
COPY --from=build /app/apps/demo-catalogue/package.json ./apps/demo-catalogue/
USER node
EXPOSE 80
CMD ["node", "apps/demo-catalogue/dist/index.js"]
