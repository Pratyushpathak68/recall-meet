# The server only. Keys are never in here: AWS gives them when it starts.
FROM node:24-alpine
LABEL org.opencontainers.image.source=https://github.com/Pratyushpathak68/recall-meet
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
WORKDIR /app
COPY server/package.json server/package-lock.json server/
RUN npm ci --prefix server --omit=dev --ignore-scripts
COPY server server
COPY src/shared src/shared
USER node
EXPOSE 8787
CMD ["node", "server/main.ts"]
