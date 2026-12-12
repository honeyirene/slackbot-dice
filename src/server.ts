/** HTTP 수신부. 표준 Slack 슬래시 명령 요청(form + v0 서명)을 받아 즉시 응답한다. */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { handleCommand } from "./format.ts";
import type { Rng } from "./dice.ts";

export interface ServerOptions {
  signingSecret: string;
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

export function createDiceServer(o: ServerOptions): Server {
  const rng: Rng = o.rng ?? ((n) => randomInt(1, n + 1));
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const log = o.log ?? ((l) => console.log(JSON.stringify({ t: new Date().toISOString(), ...l })));

  return createServer(async (req, res) => {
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
      // 본문(식·결과)은 남기지 않는다
      log({ path, command, ok: true, response_type: body.response_type, ms: Date.now() - started });
      return send(200, body);
    } catch (e) {
      log({ path, command, ok: false, error: (e as Error).message });
      return send(200, { response_type: "ephemeral", text: "주사위를 굴리다 문제가 생겼어요. 잠시 뒤 다시 해 주세요." });
    }
  });
}
