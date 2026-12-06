# Stage 1: Build bundled Three.js frontend
FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json build.mjs ./
RUN npm ci
COPY frontend ./frontend
RUN npm run build

# Stage 2: Lightweight Nginx static server with Gzip
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/frontend /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
