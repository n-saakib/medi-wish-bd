# Build in Linux; Windows node_modules and .next are excluded from the context.
FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# The Node image bundles an older npm; install the pinned one from its checksummed registry tarball.
ADD --checksum=sha256:fa0711dd513fa1386bbad3962a292cb813461cb57dedf07d6eb7efe76dffe897 https://registry.npmjs.org/npm/-/npm-12.2.3.tgz /tmp/npm.tgz
RUN dir="$(npm root -g)/npm" && rm -rf "$dir" && mkdir "$dir" && tar -xzf /tmp/npm.tgz -C "$dir" --strip-components=1 && rm /tmp/npm.tgz
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Built into the pages, so there is no default: a forgotten address fails the build.
ARG NEXT_PUBLIC_MEDI_WISH_API_URL
ENV NEXT_PUBLIC_MEDI_WISH_API_URL=${NEXT_PUBLIC_MEDI_WISH_API_URL}
RUN test -n "$NEXT_PUBLIC_MEDI_WISH_API_URL"
RUN mkdir -p public && npm run build && test -f .next/standalone/server.js

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# The server runs with node alone, so the bundled npm is left out of the running image.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
# hosted.sh refuses to deploy an image built for another address.
ARG NEXT_PUBLIC_MEDI_WISH_API_URL
LABEL medi-wish.api-url=${NEXT_PUBLIC_MEDI_WISH_API_URL}
USER node
EXPOSE 3000
CMD ["node", "server.js"]
