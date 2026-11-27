# C2 web app image: production build served by nginx (ADR-0012 section 6). Build context: the repository root.
#   docker build -f apps/c2-web/Dockerfile -t sar-c2-web .
# VITE_ values are public and baked into the bundle at build time (see apps/c2-web/.env.example); never pass secrets.

FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/ packages/
COPY tools/ tools/
COPY apps/c2-web/ apps/c2-web/
COPY contracts/ contracts/
RUN npm ci --no-audit --no-fund
ARG VITE_FEED=live
ARG VITE_API_BASE_URL=http://localhost:5000
ARG VITE_HUB_URL=http://localhost:5000/hubs/c2
ARG VITE_DEV_ACCESS_TOKEN=
ARG VITE_OIDC_AUTHORITY=
ARG VITE_OIDC_CLIENT_ID=c2-web
ARG VITE_INCIDENT_ID=
ARG VITE_MAP_VECTOR_TILEJSON=https://tiles.openfreemap.org/planet
ARG VITE_MAP_TERRAIN_TILEJSON=https://tiles.mapterhorn.com/tilejson.json
ARG VITE_MAP_GLYPHS=https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf
ENV VITE_FEED=$VITE_FEED \
    VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_HUB_URL=$VITE_HUB_URL \
    VITE_DEV_ACCESS_TOKEN=$VITE_DEV_ACCESS_TOKEN \
    VITE_OIDC_AUTHORITY=$VITE_OIDC_AUTHORITY \
    VITE_OIDC_CLIENT_ID=$VITE_OIDC_CLIENT_ID \
    VITE_INCIDENT_ID=$VITE_INCIDENT_ID \
    VITE_MAP_VECTOR_TILEJSON=$VITE_MAP_VECTOR_TILEJSON \
    VITE_MAP_TERRAIN_TILEJSON=$VITE_MAP_TERRAIN_TILEJSON \
    VITE_MAP_GLYPHS=$VITE_MAP_GLYPHS
RUN npm run build -w @sar/c2-web

FROM nginx:1.27-alpine AS runtime
COPY apps/c2-web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/apps/c2-web/dist /usr/share/nginx/html
EXPOSE 80
