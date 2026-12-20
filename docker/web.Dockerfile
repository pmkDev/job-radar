# The web app as static files behind nginx, for a self-hosted page. Build from the repository root:
#   docker build -f docker/web.Dockerfile -t job-radar-web .
#
# The build arguments are settings of the page, not secrets: they end up in the page's code and in `docker history`.
# Never put a key into them. Unset, the page is the one GitHub Pages serves.
#   VITE_JOB_RADAR_PROXY_URL    the proxy: an https URL, or a path such as /proxy that this nginx forwards to the proxy container
#   VITE_JOB_RADAR_AI_ENDPOINTS comma-separated OpenAI-compatible endpoints the page may call, besides OpenAI and localhost:11434

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
COPY . .
RUN npm ci
ARG VITE_JOB_RADAR_PROXY_URL=
ARG VITE_JOB_RADAR_AI_ENDPOINTS=
RUN npm run build --workspace @job-radar/web

FROM nginxinc/nginx-unprivileged:1.31.7-alpine3.24@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
# The image's own user (uid 101), listening on 8080.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
