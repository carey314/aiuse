// AIUSE 在 qxju.shop 那台服务器上的三个进程，由 aiuse 用户自己的 pm2 守护（不和机器上 root 的 pm2 混在一起）。
// 系统自带的 Node 是 20，给别的服务用；AIUSE 用单独装在 /opt/node24 的 Node 24。密钥都在 /opt/aiuse/.env，不进仓库。
const node = "/opt/node24/bin/node";
const app = "/opt/aiuse/app";
const common = { interpreter: node, node_args: "--env-file=/opt/aiuse/.env", env: { NODE_ENV: "production" }, max_memory_restart: "700M" };

module.exports = {
  apps: [
    { ...common, name: "aiuse-api", cwd: app, script: "apps/api/src/main.ts" },
    // 停 worker 给足 515 秒，让队列排空、正在跑的备份做完（docs/deploy.md「不用 Docker」）。
    { ...common, name: "aiuse-worker", cwd: app, script: "apps/worker/src/main.ts", kill_timeout: 515000, treekill: false },
    { ...common, name: "aiuse-web", cwd: `${app}/apps/web`, script: "server.ts" },
  ],
};
