FROM node:22-slim AS build
WORKDIR /repo
COPY package.json ./
COPY shared/package.json shared/
COPY agent/package.json agent/
COPY panel/api/package.json panel/api/
COPY panel/web/package.json panel/web/
RUN npm install
COPY shared shared
COPY panel/api panel/api
RUN npm run build -w shared && npm run build -w @mc-hosting/panel-api

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/shared/dist ./node_modules/@mc-hosting/shared/dist
COPY --from=build /repo/shared/package.json ./node_modules/@mc-hosting/shared/package.json
COPY --from=build /repo/panel/api/dist ./dist
COPY --from=build /repo/panel/api/db ./db
COPY panel/api/package.json ./package.json
EXPOSE 8080
CMD ["node", "dist/index.js"]
