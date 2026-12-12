FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app

# 런타임 의존성 없음 (Node 의 TypeScript 타입 제거 실행)
COPY package.json tsconfig.json ./
COPY src ./src

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/main.ts"]
