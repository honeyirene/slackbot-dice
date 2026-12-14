import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createDiceServer } from "../src/server.ts";
import { SlackError, webClient, type SlackApi } from "../src/slack.ts";

const SECRET = "a".repeat(64);
const calls: { method: string; args: Record<string, unknown> }[] = [];
const responds: { url: string; body: Record<string, unknown> }[] = [];
let failWith: string | undefined;

const slack: SlackApi = {
  async call(method, args) {
    calls.push({ method, args });
    if (failWith) throw new SlackError(failWith, method);
    return { ok: true, ts: "1.2" };
  },
};
const server = createDiceServer({
  signingSecret: SECRET,
  slack,
  respond: async (url, body) => void responds.push({ url, body }),
  rng: () => 4,
  log: () => {},
});
let base = "";

before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

function sign(body: string) {
  const ts = Math.floor(Date.now() / 1000);
  return {
    "content-type": "application/x-www-form-urlencoded",
    "x-slack-request-timestamp": String(ts),
    "x-slack-signature": "v0=" + createHmac("sha256", SECRET).update(`v0:${ts}:${body}`).digest("hex"),
  };
}

async function command(text: string) {
  calls.length = 0;
  responds.length = 0;
  const body = new URLSearchParams({ command: "/dice", text, user_id: "U123", channel_id: "C9", response_url: "https://hooks/r1" }).toString();
  const r = await fetch(`${base}/slack/events`, { method: "POST", headers: sign(body), body });
  const raw = await r.text();
  await server.drain();
  return { status: r.status, raw };
}

test("공개 굴림: 빈 즉시 응답 + chat.postMessage 로 채널에 게시 (response_type 은 빼고)", async () => {
  failWith = undefined;
  const r = await command("2d6+1");
  assert.equal(r.status, 200);
  assert.equal(r.raw, "");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, "chat.postMessage");
  const args = calls[0]!.args as { channel: string; response_type?: string; attachments: { text: string }[] };
  assert.equal(args.channel, "C9");
  assert.equal(args.response_type, undefined);
  assert.equal(args.attachments[0]!.text, "<@U123> rolled *8* + *1* = *9*");
  assert.equal(responds.length, 0);
});

test("silent·help·오류는 예전처럼 ephemeral 즉시 응답, Web API 안 부름", async () => {
  failWith = undefined;
  for (const t of ["silent 1d20", "help", "1d0"]) {
    const r = await command(t);
    assert.equal((JSON.parse(r.raw) as { response_type: string }).response_type, "ephemeral", t);
    assert.equal(calls.length, 0, t);
  }
});

test("봇이 채널에 없으면 response_url 로 초대 안내 (나만 보기)", async () => {
  failWith = "not_in_channel";
  const r = await command("d20");
  assert.equal(r.raw, "");
  assert.equal(responds.length, 1);
  assert.equal(responds[0]!.url, "https://hooks/r1");
  assert.equal(responds[0]!.body.response_type, "ephemeral");
  assert.match(String(responds[0]!.body.text), /\/invite @slack-hive/);
});

test("그 밖의 실패도 안내", async () => {
  failWith = "waggle_method_not_allowed";
  await command("d20");
  assert.match(String(responds[0]!.body.text), /waggle_method_not_allowed/);
});

test("봇 토큰 없이 띄우면 예전처럼 in_channel 즉시 응답", async () => {
  const s = createDiceServer({ signingSecret: SECRET, rng: () => 4, log: () => {} });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  try {
    const body = new URLSearchParams({ command: "/dice", text: "2d6", user_id: "U1", channel_id: "C9" }).toString();
    const r = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/`, { method: "POST", headers: sign(body), body });
    assert.equal(((await r.json()) as { response_type: string }).response_type, "in_channel");
  } finally {
    s.close();
  }
});

test("webClient: Bearer 토큰·JSON 본문, ok:false 는 SlackError", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(seen.length === 1 ? { ok: true } : { ok: false, error: "not_in_channel" }));
  }) as unknown as typeof fetch;
  const c = webClient("https://hive.example/api", "xoxb-t", fake);
  await c.call("chat.postMessage", { channel: "C1" });
  assert.equal(seen[0]!.url, "https://hive.example/api/chat.postMessage");
  assert.equal((seen[0]!.init.headers as Record<string, string>).authorization, "Bearer xoxb-t");
  assert.deepEqual(JSON.parse(String(seen[0]!.init.body)), { channel: "C1" });
  await assert.rejects(c.call("chat.postMessage", {}), (e: unknown) => e instanceof SlackError && e.code === "not_in_channel");
});
