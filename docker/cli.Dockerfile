# The job-radar CLI (apps/cli), built. Build from the repository root:
#   docker build -f docker/cli.Dockerfile -t job-radar-cli .
#
#   docker run --rm -v job-radar-data:/data -v job-radar-cache:/cache --env-file .job-radar/.env job-radar-cli            snapshot (the default)
#   docker run --rm ... job-radar-cli status
#   docker run -d  ... -e JOB_RADAR_SCHEDULE=6h job-radar-cli schedule       a snapshot now and every 6 hours
#
# /data is the working directory: the CLI keeps its company list, environment file and snapshot in /data/.job-radar
# (the snapshot is /data/.job-radar/snapshot.json). /cache is JOB_RADAR_CACHE_DIR. The image holds no keys: pass them
# in the environment (--env-file) or put the file into /data/.job-radar/.env.

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
COPY . .
RUN npm ci
RUN npm run build --workspace @job-radar/cli

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
ENV NODE_ENV=production JOB_RADAR_CACHE_DIR=/cache
WORKDIR /app
# The CLI and the two packages it uses have no dependencies besides each other; node finds them through node_modules/@job-radar.
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/core/package.json packages/core/package.json
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/sources/package.json packages/sources/package.json
COPY --from=build /app/packages/sources/dist packages/sources/dist
COPY --from=build /app/apps/cli/package.json apps/cli/package.json
COPY --from=build /app/apps/cli/dist apps/cli/dist
RUN mkdir -p node_modules/@job-radar \
 && ln -s ../../packages/core node_modules/@job-radar/core \
 && ln -s ../../packages/sources node_modules/@job-radar/sources \
 && mkdir -p /data /cache \
 && chown node:node /data /cache
COPY docker/cli-entrypoint.sh /usr/local/bin/job-radar-entrypoint
USER node
WORKDIR /data
VOLUME ["/data", "/cache"]
ENTRYPOINT ["/usr/local/bin/job-radar-entrypoint"]
CMD ["snapshot"]
