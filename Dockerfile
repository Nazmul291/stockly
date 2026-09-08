FROM node:24-alpine
RUN apk add --no-cache openssl

WORKDIR /app

# Install ALL deps — tsx is required at runtime for the worker process.
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts && npm cache clean --force

COPY . .

# Generate Prisma client and build the Remix app at image-build time
RUN npx prisma generate
RUN npm run build

EXPOSE 3000

# Runs migrations and web server by default, or worker if PROCESS_TYPE=worker
CMD ["sh", "-c", "if [ \"$PROCESS_TYPE\" = \"worker\" ]; then npm run start:worker; else npm run docker-start; fi"]
