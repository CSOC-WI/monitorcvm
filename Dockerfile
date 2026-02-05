# 1. Build Stage
FROM node:20-slim AS build

WORKDIR /app

# คัดลอกเฉพาะไฟล์ที่จำเป็นสำหรับติดตั้ง dependencies
COPY package*.json ./

# --- สำคัญ: อย่าเพิ่งตั้ง NODE_ENV=production ที่นี่ ---
# ติดตั้ง dependencies ทั้งหมดรวมถึง devDependencies เพื่อให้มีคำสั่ง vite
RUN npm install --no-audit --no-fund

# คัดลอกซอร์สโค้ดทั้งหมด
COPY . .

# รับค่า ARG จาก docker-compose
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_STORAGE_BUCKET
ARG VITE_FIREBASE_MESSAGING_SENDER_ID
ARG VITE_FIREBASE_APP_ID
ARG VITE_APP_ID
ARG VITE_USE_LOCAL_API
ARG VITE_API_BASE_URL

# ฝังค่าลงใน Env ตอน Build
ENV VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY
ENV VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN
ENV VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID
ENV VITE_FIREBASE_STORAGE_BUCKET=$VITE_FIREBASE_STORAGE_BUCKET
ENV VITE_FIREBASE_MESSAGING_SENDER_ID=$VITE_FIREBASE_MESSAGING_SENDER_ID
ENV VITE_FIREBASE_APP_ID=$VITE_FIREBASE_APP_ID
ENV VITE_APP_ID=$VITE_APP_ID
ENV VITE_USE_LOCAL_API=$VITE_USE_LOCAL_API
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

# รัน build (ตอนนี้จะมีคำสั่ง vite แล้ว)
RUN npm run build

# 2. Production Stage
FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]