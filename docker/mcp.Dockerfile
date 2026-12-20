# The job-radar MCP server over HTTP (apps/mcp, dist/mcp-http.js). Build from the repository root:
#   docker build -f docker/mcp.Dockerfile -t job-radar-mcp .
#
# JOB_RADAR_MCP_TOKEN is required (at least 32 characters, for example `openssl rand -hex 32`): every request to /mcp
# has to carry `Authorization: Bearer <token>`, and the server refuses to start without one. Pass it in the environment
# (--env-file), never as a build argument: an image must hold no key. Keys of sources are passed the same way.
# Listens on PORT (8788) inside the container; TLS is the job of the reverse proxy in front.

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
COPY . .
RUN npm ci
RUN npm run build --workspace @job-radar/mcp

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8788
WORKDIR /app
# Only what the MCP server needs: the lock file and the manifests of the workspaces (npm checks them against it),
# the server's own dependencies (the MCP SDK and zod), and the built code of the three workspaces it uses.
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/packages/core/package.json packages/core/package.json
COPY --from=build /app/packages/sources/package.json packages/sources/package.json
COPY --from=build /app/apps/cli/package.json apps/cli/package.json
COPY --from=build /app/apps/eval/package.json apps/eval/package.json
COPY --from=build /app/apps/mcp/package.json apps/mcp/package.json
COPY --from=build /app/apps/proxy/package.json apps/proxy/package.json
COPY --from=build /app/apps/web/package.json apps/web/package.json
RUN npm ci --omit=dev --ignore-scripts --workspace @job-radar/mcp && npm cache clean --force
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/sources/dist packages/sources/dist
COPY --from=build /app/apps/mcp/dist apps/mcp/dist
USER node
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8788)+'/healthz').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/apps/mcp
CMD ["node", "dist/mcp-http.js"]
