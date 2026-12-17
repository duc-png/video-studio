ARG BASE=studio-p0a-api:local
FROM ${BASE}
USER root
WORKDIR /app
RUN node --input-type=module -e '\
    import { readFileSync, writeFileSync } from "node:fs"; \
    import { createHash } from "node:crypto"; \
    const name = "node_modules/@img/sharp-libvips-linux-x64"; \
    const locked = JSON.parse(readFileSync("/app/package-lock.json", "utf8")).packages[name]; \
    const response = await fetch(locked.resolved); \
    if (!response.ok) throw new Error(`Registry status ${response.status}`); \
    const bytes = Buffer.from(await response.arrayBuffer()); \
    const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64"); \
    if (integrity !== locked.integrity) throw new Error("libvips lockfile integrity mismatch"); \
    writeFileSync("/tmp/studio-libvips.tgz", bytes);' \
  && mkdir -p /app/node_modules/@img/sharp-libvips-linux-x64 \
  && tar -xzf /tmp/studio-libvips.tgz --strip-components=1 -C /app/node_modules/@img/sharp-libvips-linux-x64 \
  && rm /tmp/studio-libvips.tgz
USER node
RUN node -e 'require("sharp");'
