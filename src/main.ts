import { createDiceServer } from "./server.ts";

const signingSecret = process.env.SLACK_SIGNING_SECRET;
if (!signingSecret) {
  console.error("SLACK_SIGNING_SECRET 가 필요합니다 (slack-hive 에 붙일 때는 hive 가 준 서명 키)");
  process.exit(1);
}
const port = Number(process.env.PORT ?? 3000);

const server = createDiceServer({ signingSecret });
server.listen(port, () => console.log(JSON.stringify({ t: new Date().toISOString(), msg: `slackbot-dice listening on :${port}` })));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
