// 把 Grok Bot 一批卡片推进网站：走 Bot 以后直接推送用的同一个口子 POST /api/intake/cards，带 INTAKE_TOKEN。
// 第一周 Bot 只在聊天里出卡片，把它回复里的 JSON 代码块存成文件，用这个脚本推。整段回复存进来也行，脚本会取出代码块。
//   node --env-file=.env modules/desk/scripts/push-run.ts <批次.json> [网站地址，默认 http://127.0.0.1:3001]
import { readFileSync } from "node:fs";

const [file, base = "http://127.0.0.1:3001"] = process.argv.slice(2);
if (!file) {
  console.error("用法：node --env-file=.env modules/desk/scripts/push-run.ts <批次.json> [网站地址]");
  process.exit(2);
}
const token = process.env.INTAKE_TOKEN ?? "";
if (token.length < 32) {
  console.error("INTAKE_TOKEN 没设或不到 32 位，先写进 .env");
  process.exit(2);
}

let text = readFileSync(file, "utf8").trim();
const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
if (fenced) text = fenced[1]!.trim();
let body: unknown;
try {
  body = JSON.parse(text);
} catch (error) {
  console.error(`JSON 解析失败：${(error as Error).message}`);
  process.exit(1);
}

const response = await fetch(new URL("/api/intake/cards", base), {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify(body),
});
console.log(response.status, await response.text());
process.exit(response.ok ? 0 : 1);
