FROM node:22-alpine
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY app/package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY app/ ./
USER node
EXPOSE 3000
CMD ["node", "server.js"]
