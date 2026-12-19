# GDGC MSIT — production container image.
# The app has zero npm dependencies, so there is no install or build step.
FROM node:24-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/data/gdgc.db \
    TRUST_PROXY=1

WORKDIR /app

COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

# SQLite lives on a mounted volume at /data. The app creates the file and
# seeds the organizer account on first boot.
RUN mkdir -p /data
VOLUME ["/data"]

EXPOSE 3000

CMD ["node", "server.js"]
