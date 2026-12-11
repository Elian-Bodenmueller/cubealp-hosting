FROM node:22-slim AS build
WORKDIR /repo
COPY package.json ./
COPY shared/package.json shared/
COPY agent/package.json agent/
COPY panel/api/package.json panel/api/
COPY panel/web/package.json panel/web/
RUN npm install
COPY shared shared
COPY panel/web panel/web
ARG VITE_API_BASE=/api
ENV VITE_API_BASE=$VITE_API_BASE
RUN npm run build -w shared && npm run build -w @mc-hosting/panel-web

FROM nginx:1.27-alpine
COPY --from=build /repo/panel/web/dist /usr/share/nginx/html
COPY panel/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
