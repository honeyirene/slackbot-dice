/**
 * HTTP 수신부. 표준 Slack 슬래시 명령 요청(form + v0 서명)을 받는다.
 * - 나만 보기(도움말·오류·silent)는 즉시 응답(ephemeral)으로.
 * - 공개 굴림은 봇 토큰이 있으면 빈 응답으로 받고 chat.postMessage 로 채널에 올린다.
 *   (slack-hive 는 Web API 글에만 앱 이름·아이콘을 입힌다. 즉시 응답의 in_channel 글은 slack-hive 로 보인다.)
 *   봇 토큰이 없으면 예전처럼 in_channel 즉시 응답.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { handleCommand } from "./format.ts";
import type { Rng } from "./dice.ts";
import { SlackError, type Responder, type SlackApi } from "./slack.ts";

export interface ServerOptions {
  signingSecret: string;
  /** 있으면 공개 굴림을 chat.postMessage 로 올린다 */
  slack?: SlackApi;
  /** chat.postMessage 실패 안내를 response_url 로 보낼 때 */
  respond?: Responder;
  rng?: Rng;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
}

const MAX_BODY = 64 * 1024;
const MAX_SKEW_SEC = 60 * 5;

export function verifySignature(secret: string, ts: string | undefined, sig: string | undefined, body: string, nowSec: number): boolean {
  if (!ts || !sig || !/^\d+$/.test(ts)) return false;
  if (Math.abs(nowSec - Number(ts)) > MAX_SKEW_SEC) return false;
  const expected = "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body_too_large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** 봇이 그 채널에 글을 못 쓰는 경우 (초대 안 됨, 사람끼리 DM 등) */
const NOT_IN_CHANNEL = new Set(["not_in_channel", "channel_not_found", "is_archived", "restricted_action"]);

function failHint(code: string): string {
  if (NOT_IN_CHANNEL.has(code)) return "이 채널에 결과를 올리지 못했어요. 채널에 `/invite @slack-hive` 로 봇을 초대한 뒤 다시 굴려 주세요. (나만 보려면 `silent`)";
  return `결과를 올리지 못했어요 (${code}). 잠시 뒤 다시 굴려 주세요.`;
}

export type DiceServer = Server & {
  /** 진행 중인 채널 게시를 기다린다 (종료·테스트용) */
  drain(): Promise<void>;
};

export function createDiceServer(o: ServerOptions): DiceServer {
  const rng: Rng = o.rng ?? ((n) => randomInt(1, n + 1));
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const log = o.log ?? ((l) => console.log(JSON.stringify({ t: new Date().toISOString(), ...l })));

  const pending = new Set<Promise<void>>();
  const track = (p: Promise<void>) => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
  };

  /** 공개 굴림을 채널에 올린다. 실패하면 response_url 로 나만 보이는 안내 */
  const post = async (channel: string, body: Record<string, unknown>, responseUrl: string | null, command: string) => {
    const started = Date.now();
    const { response_type: _, ...msg } = body;
    try {
      await o.slack!.call("chat.postMessage", { channel, ...msg });
      log({ command, ok: true, action: "chat.postMessage", ms: Date.now() - started });
    } catch (e) {
      const code = e instanceof SlackError ? e.code : (e as Error).message;
      log({ command, ok: false, action: "chat.postMessage", error: code, ms: Date.now() - started });
      if (responseUrl && o.respond) {
        await o.respond(responseUrl, { response_type: "ephemeral", text: failHint(code) }).catch((err) =>
          log({ command, ok: false, action: "response_url", error: (err as Error).message }),
        );
      }
    }
  };

  const server = createServer(async (req, res) => {
    const send = (status: number, body: string | Record<string, unknown> = "") => {
      const isJson = typeof body !== "string";
      res.writeHead(status, isJson ? { "content-type": "application/json; charset=utf-8" } : {});
      res.end(isJson ? JSON.stringify(body) : body);
    };
    const path = (req.url ?? "/").split("?")[0];

    if (req.method === "GET" && path === "/healthz") return send(200, "ok");
    if (req.method !== "POST") return send(404);

    let raw: string;
    try {
      raw = await readBody(req);
    } catch {
      return send(413);
    }
    const ts = req.headers["x-slack-request-timestamp"];
    const sig = req.headers["x-slack-signature"];
    if (!verifySignature(o.signingSecret, typeof ts === "string" ? ts : undefined, typeof sig === "string" ? sig : undefined, raw, now())) {
      log({ path, ok: false, error: "bad_signature" });
      return send(401);
    }

    const form = new URLSearchParams(raw);
    if (form.get("ssl_check") === "1") return send(200);
    const command = form.get("command");
    if (!command) {
      log({ path, ok: false, error: "not_a_command" });
      return send(200); // 이벤트·인터랙션은 구독하지 않는다
    }
    const started = Date.now();
    try {
      const body = handleCommand(form.get("text") ?? "", form.get("user_id") ?? "", { rng });
      const channel = form.get("channel_id");
      const viaApi = body.response_type === "in_channel" && !!o.slack && !!channel;
      // 본문(식·결과)은 남기지 않는다
      log({ path, command, ok: true, response_type: body.response_type, via: viaApi ? "chat.postMessage" : "ack", ms: Date.now() - started });
      if (!viaApi) return send(200, body);
      send(200); // 빈 응답 = 명령 화면에 아무것도 남기지 않음. 결과는 봇 글로 올린다
      track(post(channel!, body, form.get("response_url"), command));
      return;
    } catch (e) {
      log({ path, command, ok: false, error: (e as Error).message });
      return send(200, { response_type: "ephemeral", text: "주사위를 굴리다 문제가 생겼어요. 잠시 뒤 다시 해 주세요." });
    }
  });
  return Object.assign(server, {
    async drain() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  });
}
