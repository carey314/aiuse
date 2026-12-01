#!/usr/bin/env bash
# 新代码同步到 /opt/aiuse/app 以后，在服务器上以 aiuse 用户执行：迁移数据库、导入种子、重启三个进程、等接口起来。
set -euo pipefail
NODE=/opt/node24/bin/node
cd /opt/aiuse/app
"$NODE" --env-file=/opt/aiuse/.env scripts/migrate.ts
"$NODE" --env-file=/opt/aiuse/.env scripts/seed.ts
pm2 startOrReload deploy/aiuse/ecosystem.config.cjs --update-env
pm2 save
api_port=$(grep -E '^API_PORT=' /opt/aiuse/.env | cut -d= -f2)
web_port=$(grep -E '^WEB_PORT=' /opt/aiuse/.env | cut -d= -f2)
for i in $(seq 1 30); do
  if curl -fsS -m 3 -o /dev/null "http://127.0.0.1:${api_port}/api/health" && curl -fsS -m 3 -o /dev/null "http://127.0.0.1:${web_port}/"; then
    echo "接口和网页都起来了（${i} 秒）"
    exit 0
  fi
  sleep 1
done
echo "30 秒内没起来，看 pm2 logs aiuse-api / aiuse-web" >&2
pm2 ls >&2
exit 1
