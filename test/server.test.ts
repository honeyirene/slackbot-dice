import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createDiceServer } from "../src/server.ts";

const SECRET = "a".repeat(64);
const logs: Record<string, unknown>[] = [];
const server = createDiceServer({ signingSecret: SECRET, rng: () => 4, log: (l) => logs.push(l) });
let base = "";

before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

function sign(body: string, ts = Math.floor(Date.now() / 1000), secret = SECRET) {
  return {
    "content-type": "application/x-www-form-urlencoded",
    "x-slack-request-timestamp": String(ts),
    "x-slack-signature": "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex"),
  };
}

const cmd = (text: string) => new URLSearchParams({ command: "/dice", text, user_id: "U123", response_url: "https://example/x" }).toString();

test("healthz", async () => {
  const r = await fetch(`${base}/healthz`);
  assert.equal(r.status, 200);
});

test("서명된 명령 → 즉시 in_channel 응답", async () => {
  const body = cmd("2d6+1");
  const r = await fetch(`${base}/slack/events`, { method: "POST", headers: sign(body), body });
  assert.equal(r.status, 200);
  const j = (await r.json()) as { response_type: string; attachments: { text: string }[] };
  assert.equal(j.response_type, "in_channel");
  assert.equal(j.attachments[0]!.text, "<@U123> rolled *8* + *1* = *9*");
});

test("서명이 틀리거나 오래되면 401", async () => {
  const body = cmd("2d6");
  const bad = await fetch(`${base}/slack/events`, { method: "POST", headers: sign(body, undefined, "b".repeat(64)), body });
  assert.equal(bad.status, 401);
  const old = await fetch(`${base}/slack/events`, { method: "POST", headers: sign(body, Math.floor(Date.now() / 1000) - 600), body });
  assert.equal(old.status, 401);
  const none = await fetch(`${base}/slack/events`, { method: "POST", body });
  assert.equal(none.status, 401);
});

test("로그에 식·결과를 남기지 않는다", () => {
  assert.ok(logs.length > 0);
  for (const l of logs) assert.ok(!JSON.stringify(l).includes("2d6"));
});
