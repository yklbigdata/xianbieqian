FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3012
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY dist ./dist
COPY dist-server ./dist-server
EXPOSE 3012
CMD ["node", "dist-server/index.js"]
