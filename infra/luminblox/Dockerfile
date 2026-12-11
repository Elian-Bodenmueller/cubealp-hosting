# Builds github.com/Elian-Bodenmueller/LuminBlox for the Hetzner box.
# Build context = a checkout of that repo (see deploy-luminblox.sh).
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Deployment patches (the repo stays untouched):
# - listen on all interfaces inside the container so Caddy can reach it;
# - the database runs on a private Docker network without TLS, so make the
#   hard-coded ssl:'require' switchable (DATABASE_SSL=disable).
RUN sed -i 's/host: "127.0.0.1"/host: process.env.HOST || "127.0.0.1"/' server/index.ts \
 && sed -i -E "s/ssl: ['\"]require['\"]/ssl: process.env.DATABASE_SSL === 'disable' ? false : 'require'/g" server/*.ts \
 && grep -q 'process.env.HOST' server/index.ts \
 && ! grep -nE "ssl: ['\"]require['\"]" server/*.ts
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5000 DATABASE_SSL=disable
COPY --from=build /app /app
EXPOSE 5000
# Run DB migrations, then the app. Unlike the repo's `npm start` this does NOT
# set NODE_TLS_REJECT_UNAUTHORIZED=0 (that would disable certificate checks for
# every outgoing connection, including Stripe).
CMD ["sh", "-c", "npx tsx server/migrate.ts && exec node --enable-source-maps --import tsx dist/index.js"]
