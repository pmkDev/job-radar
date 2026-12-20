# The Node runtime of the job-radar proxy (apps/proxy). Build from the repository root:
#   docker build -f docker/proxy.Dockerfile -t job-radar-proxy .
# Settings are environment variables: PORT (8787), ALLOWED_ORIGINS, SAME_ORIGIN, TRUST_PROXY. See apps/proxy/README.md.

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
COPY . .
RUN npm ci
RUN npm run build --workspace @job-radar/proxy

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
WORKDIR /app
# The proxy has no dependencies of its own: its package.json says "type": "module", and dist is all it needs.
COPY --from=build /app/apps/proxy/package.json ./package.json
COPY --from=build /app/apps/proxy/dist ./dist
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/healthz').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/node.js"]
