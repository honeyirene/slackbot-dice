import { createDiceServer } from "./server.ts";
import { httpResponder, webClient } from "./slack.ts";

const log = (l: Record<string, unknown>) => console.log(JSON.stringify({ t: new Date().toISOString(), ...l }));

const env = process.env;
const signingSecret = env.SLACK_SIGNING_SECRET;
if (!signingSecret) {
  console.error("SLACK_SIGNING_SECRET 가 필요합니다 (slack-hive 에 붙일 때는 hive 가 준 서명 키)");
  process.exit(1);
}
const port = Number(env.PORT ?? 3000);

// 봇 토큰이 있으면 공개 굴림을 chat.postMessage 로 올린다 (hive 뒤에서 주사위봇 이름·아이콘으로 보임)
const token = env.SLACK_BOT_TOKEN;
const slack = token ? webClient(env.SLACK_API_URL ?? "https://slack.com/api/", token) : undefined;
if (!slack) log({ msg: "SLACK_BOT_TOKEN 없음: 공개 굴림을 in_channel 즉시 응답으로 보냅니다 (hive 뒤에서는 slack-hive 이름으로 보임)" });

const server = createDiceServer({ signingSecret, slack, respond: httpResponder(), log });
server.listen(port, () => log({ msg: `slackbot-dice listening on :${port}`, post: slack ? "chat.postMessage" : "ack" }));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    void server.drain().finally(() => server.close(() => process.exit(0)));
  });
}
