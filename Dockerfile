FROM docker.io/oven/bun:debian AS lastools-builder

## Prepare LAStools ##
WORKDIR /opt/
RUN apt-get update && apt-get -y install git build-essential cmake libjpeg62 libpng-dev libtiff-dev libjpeg-dev libz-dev libproj-dev liblzma-dev libjbig-dev libzstd-dev libgeotiff-dev libwebp-dev liblzma-dev libsqlite3-dev && \
    git clone https://github.com/LAStools/LAStools.git && \
    cd LAStools && \
    cmake -DCMAKE_BUILD_TYPE=Release . && cmake --build . --parallel $(nproc) && \
    apt-get remove -y build-essential cmake git && \
    apt-get autoremove -y && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

FROM ghcr.io/kompakkt/gsbox-release AS gsbox-builder

## Test gsbox ##
RUN gsbox --version

## Prepare Processing Server ##
FROM docker.io/oven/bun:debian

RUN apt-get update && apt-get -y install \
    libjpeg62 libpng16-16 libtiff6 libz1 \
    libproj25 liblzma5 libjbig0 libzstd1 \
    libgeotiff5 libwebp7 libsqlite3-0 ffmpeg curl ca-certificates && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

COPY --from=lastools-builder /opt/LAStools /opt/LAStools
COPY --from=gsbox-builder /usr/local/bin/gsbox /usr/local/bin/gsbox

ENV PATH="/opt/LAStools/bin64:${PATH}"

WORKDIR /app
COPY bun.lock /app/bun.lock
COPY package.json /app/package.json
RUN bun install --production && bun pm cache rm

COPY . /app

ARG O2G_VERSION=v0.2.0
ARG O2G_SHA256=56a2dcdc7c6a306c1e00d04ac662b5a6a7b135af0322476faf9c4f81de4b58a1

RUN mkdir -p /app/wasm \
 && curl -fsSL -o /app/wasm/obj2gltf_rs.wasm \
      "https://github.com/Kompakkt/obj2gltf-rs/releases/download/${O2G_VERSION}/obj2gltf_rs.wasm" \
 && echo "${O2G_SHA256}  /app/wasm/obj2gltf_rs.wasm" | sha256sum -c -

ENV OBJ2GLTF_WASM_PATH=/app/wasm/obj2gltf_rs.wasm

EXPOSE 7999
ENTRYPOINT []
CMD ["bun", "run", "--watch", "index.ts"]
