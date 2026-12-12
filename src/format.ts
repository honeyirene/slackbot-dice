/** 슬래시 명령 응답 만들기. 출력 모양은 원본 dicebot(roll.go formatRoll)과 같다. */
import { apply, DiceError, parse, roll, type RolledExpr, type Rng } from "./dice.ts";

type Json = Record<string, unknown>;

export const HELP_TEXT = [
  "*주사위* — `/hive dice [식]` (별칭 `/hive 주사위`)",
  "",
  "• `2d6` 6면 주사위 2개 · `d20` = `1d20` · `d%` 100면 · `4df` / `4f` Fudge(-1·0·+1)",
  "• `!` 최댓값이면 하나 더 굴림 — `5d10!`",
  "• `>N` / `<N` N 초과·미만 개수 — `5d10!>7`",
  "• `kN` 높은 N개 · `k-N` 낮은 N개만 — `2d20k1+5` 유리, `2d20k-1+5` 불리, `4d6k3 for 힘`",
  "• 연산자 `+ - * / ^`(큰 값) `v`(작은 값). 우선순위 없이 왼쪽부터 계산",
  "• `for 라벨` 은 다음 `,` `;` 까지 — `1d8+3 for 검, 1d6 for 불`",
  "• 맨 앞 `mini` 한 줄만 · `silent` 나만 보기",
  "• 식이 없으면 `2d6`",
].join("\n");

function ephemeral(text: string): Json {
  return { response_type: "ephemeral", text };
}

export interface CommandOptions {
  rng: Rng;
}

/** 슬래시 명령 text 와 user_id 로 응답 본문(JSON)을 만든다 */
export function handleCommand(rawText: string, userId: string, o: CommandOptions): Json {
  let text = rawText.trim();
  if (/^(help|도움말|\?)$/i.test(text)) return ephemeral(HELP_TEXT);

  let mini = false;
  let silent = false;
  for (;;) {
    const m = /^(mini|silent)(?:\s+|$)/i.exec(text);
    if (!m) break;
    if (m[1]!.toLowerCase() === "mini") mini = true;
    else silent = true;
    text = text.slice(m[0].length);
  }

  let results: RolledExpr[];
  try {
    results = parse(text).map((e) => roll(e, o.rng));
  } catch (e) {
    if (e instanceof DiceError) return ephemeral(`${e.message}\n사용법은 \`/hive dice help\``);
    throw e;
  }
  return formatRoll(userId, mini, silent, results);
}

const OP_SHOWN: Record<string, string> = { "*": "×" };

export function formatRoll(userId: string, mini: boolean, silent: boolean, results: RolledExpr[]): Json {
  let color = "";
  const fields: Json[] = [];
  let final = 0;
  let text = "";
  let fallback = "";
  let rollCount = 0;
  let finalSum = 0;
  let forCount = 0;

  results.forEach((r, i) => {
    final = apply(r.op, final, r.total);
    const op = OP_SHOWN[r.op] ?? r.op;
    if (i !== 0) {
      text += ` ${op} `;
      fallback += ` ${op} `;
    }
    text += `*${r.total}*`;
    fallback += `${r.total}`;
    rollCount++;
    if (r.label) {
      forCount++;
      if (rollCount > 1) {
        text += ` = *${final}*`;
        fallback += ` = ${final}`;
      }
      finalSum += final;
      final = 0;
      rollCount = 0;
      text += ` for *${r.label}*`;
      fallback += ` for ${r.label}`;
    }
    if (i === results.length - 1 && i > 0 && (forCount !== 1 || rollCount > 0)) {
      text += ` = *${finalSum + final}*`;
      fallback += ` = ${finalSum + final}`;
    }
    if (r.constant) return;

    if (r.fudge) {
      color = r.total > 0 ? "good" : r.total === 0 ? "warning" : "danger";
    } else {
      const single = Math.trunc((r.count * r.sides) / 3);
      color = r.total > single * 2 ? "good" : r.total > single + r.count - 1 ? "warning" : "danger";
    }
    const dice = r.fudge ? `${r.count}df` : `${r.count}d${r.sides}${r.explode ? "!" : ""}`;
    fields.push(
      { title: "Dice", value: dice, short: true },
      { title: "Rolls", value: r.rolls.join(" ") + (r.explodeCapped ? " (explosion cap)" : ""), short: true },
    );
    if (r.over !== undefined) {
      fields.push(
        { title: "Minimum", value: String(r.over), short: true },
        { title: "Over", value: String(r.rolls.filter((n) => n > r.over!).length), short: true },
      );
    }
    if (r.under !== undefined) {
      fields.push(
        { title: "Maximum", value: String(r.under), short: true },
        { title: "Under", value: String(r.rolls.filter((n) => n < r.under!).length), short: true },
      );
    }
    if (r.keep !== 0) {
      fields.push(
        { title: "Keep", value: String(r.keep), short: true },
        { title: "Removed", value: r.removed.join(" "), short: true },
      );
    }
  });

  const attachment: Json = {
    fallback: `<@${userId}> rolled ${fallback}`,
    text: `<@${userId}> rolled ${text}`,
    mrkdwn_in: ["text"],
  };
  if (color) attachment.color = color; // 원본처럼 마지막 주사위의 색
  if (!mini && fields.length) attachment.fields = fields;
  return { response_type: silent ? "ephemeral" : "in_channel", attachments: [attachment] };
}
