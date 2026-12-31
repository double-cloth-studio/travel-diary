FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    TRAVEL_RUNTIME_DIR=/var/lib/travel-diary \
    PORT=9000 \
    TRAVEL_LOCAL=false \
    TRAVEL_MAX_PORT_RETRIES=1 \
    TRAVEL_BROWSER_PATH=/usr/bin/chromium

# Debian 启动器从配置目录读取参数。Chromium 使用容器隔离和默认共享内存。
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium \
    && rm -rf /var/lib/apt/lists/* \
    && echo 'export CHROMIUM_FLAGS="--no-sandbox --disable-dev-shm-usage"' > /etc/chromium.d/travel-diary \
    && install -d -m 700 -o node -g node /var/lib/travel-diary

WORKDIR /opt/travel-diary
COPY LICENSE package.json index.html ./
COPY js/ ./js/
COPY css/ ./css/
COPY assets/ ./assets/
COPY scripts/ ./scripts/

ARG VCS_REF=unknown
LABEL org.opencontainers.image.source="https://github.com/double-cloth-studio/travel-diary" \
      org.opencontainers.image.description="Travel Diary" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.revision="${VCS_REF}"
USER node
EXPOSE 9000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.TRAVEL_PORT||process.env.PORT)+'/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "js/server.js"]
