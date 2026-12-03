FROM public.ecr.aws/docker/library/node:26.14.0-alpine3.23@sha256:b8c56f4bf34a261b6f580d6b0bc56cee3bd0271208a8457935d47d5778b411cc AS base

RUN apk add --no-cache \
    ca-certificates=20260909-r0 \
    chromium=149.0.7827.53-r0 \
    dbus=1.16.2-r1 \
    freetype=2.14.3-r0 \
    harfbuzz=12.2.0-r0 \
    libx11=1.8.12-r1 \
    libxcomposite=0.4.6-r5 \
    libxdamage=1.1.6-r5 \
    libxext=1.3.6-r2 \
    nss=3.123.1-r0 \
    ttf-freefont=20120503-r4 \
    xvfb=21.1.23-r0 \
    && npm install -g bun@1.3.5

ENV DISPLAY=:99 \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    NEXT_PUBLIC_MAIN_LANGUAGE=uk \
    NEXT_PUBLIC_FALLBACK_LANGUAGE=en

WORKDIR /app


FROM base AS build

COPY package.json bun.lock checkNodeVersion.js ./
RUN bun install --frozen-lockfile


FROM base AS final

WORKDIR /app
COPY --from=build /app/node_modules ./node_modules

COPY src/test/memory-leak ./src/test/memory-leak
COPY scripts/localizationGenerator.js ./scripts/localizationGenerator.js
COPY src/features ./src/features

# localization.json is a gitignored build artifact (#328), so generate it in the
# image from the per-feature i18n sources instead of copying a committed file.
RUN node -e "new (require('./scripts/localizationGenerator'))().generateLocalizationFile()"

CMD ["sleep","infinity"]
