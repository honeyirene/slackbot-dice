/**
 * 주사위 식 파서·굴림. 원본 dicebot(idkclub/dicebot dice.go) 문법을 따르되 알려진 문제만 고쳤다.
 * 자세한 차이는 docs/dice.md.
 */

export type Op = "+" | "-" | "*" | "/" | "^" | "v";

export interface DiceExpr {
  op: Op;
  /** 굴릴 개수. 고정 숫자(constant)면 그 값 */
  count: number;
  /** 면 수. 고정 숫자면 1, Fudge 면 3 */
  sides: number;
  fudge: boolean;
  constant: boolean;
  explode: boolean;
  /** `>N`: N 보다 큰 주사위 개수를 센다 */
  over?: number;
  /** `<N`: N 보다 작은 주사위 개수를 센다 */
  under?: number;
  /** `kN`(높은 N개) / `k-N`(낮은 N개). 0 이면 전부 */
  keep: number;
  label?: string;
}

export interface RolledExpr extends DiceExpr {
  total: number;
  /** 결과에 들어간 주사위 (keep 후) */
  rolls: number[];
  /** keep 으로 버린 주사위 */
  removed: number[];
  /** 폭발이 상한에서 멈췄는지 */
  explodeCapped: boolean;
}

export const LIMITS = {
  expressions: 20,
  count: 100,
  sides: 1000,
  constant: 99999,
  /** 폭발 포함, 식 하나에서 굴리는 주사위 수 상한 */
  explodeRolls: 500,
};

export class DiceError extends Error {}

/**
 * 연산자 · 주사위식 · for 라벨.
 * - `v`(최솟값) 는 글자에 붙어 있으면 연산자가 아니다 (`adv` 의 v 를 잡던 문제).
 * - 연산자 없이 시작하는 식은 앞뒤가 글자·숫자에 붙어 있으면 무시한다 (`2번` 의 2 를 잡던 문제).
 * - 숫자는 길이 제한 없이 잡고 범위는 따로 검사한다 (조용히 자르지 않음).
 */
const EXPR_RE = new RegExp(
  String.raw`(?:(?<op>(?<!\p{L})v(?!\p{L})|[×*/^+\-])\s*|(?<![\p{L}\p{N}_]))` +
    String.raw`(?:(?<num>\d*)d(?<sides>[f%]|\d+)(?<explode>!)?(?<cmp>[<>]\d+)?(?<keep>k-?\d+)?|(?<alt>\d+)(?<fudge>f)?)` +
    // 뒤에 글자·숫자가 붙으면 무시. 단 `1d4v1d6` 처럼 바로 이어지는 v 연산자는 허용
    String.raw`(?![\p{N}_]|(?!v(?!\p{L}))\p{L})` +
    String.raw`(?:\s+for\s+(?<label>[^,;]+))?`,
  "giu",
);

function int(s: string): number {
  return Number.parseInt(s, 10);
}

function check(cond: boolean, msg: string): void {
  if (!cond) throw new DiceError(msg);
}

export function parse(text: string): DiceExpr[] {
  const out: DiceExpr[] = [];
  for (const m of text.matchAll(EXPR_RE)) {
    const g = m.groups ?? {};
    const rawOp = g.op?.toLowerCase();
    const op: Op = !rawOp ? "+" : rawOp === "×" ? "*" : (rawOp as Op);
    const label = g.label?.trim() || undefined;
    const src = m[0].trim();

    if (g.alt !== undefined) {
      const n = int(g.alt);
      if (g.fudge) {
        check(n >= 1 && n <= LIMITS.count, `\`${src}\`: 주사위 개수는 1~${LIMITS.count} 예요`);
        out.push({ op, count: n, sides: 3, fudge: true, constant: false, explode: false, keep: 0, label });
      } else {
        check(n <= LIMITS.constant, `\`${src}\`: 숫자는 ${LIMITS.constant} 까지예요`);
        out.push({ op, count: n, sides: 1, fudge: false, constant: true, explode: false, keep: 0, label });
      }
      continue;
    }

    const count = g.num ? int(g.num) : 1;
    check(count >= 1 && count <= LIMITS.count, `\`${src}\`: 주사위 개수는 1~${LIMITS.count} 예요`);
    const s = g.sides!.toLowerCase();
    const fudge = s === "f";
    const sides = fudge ? 3 : s === "%" ? 100 : int(s);
    check(sides >= 1 && sides <= LIMITS.sides, `\`${src}\`: 면 수는 1~${LIMITS.sides} 예요`);
    const explode = !!g.explode;
    check(!explode || (!fudge && sides >= 2), `\`${src}\`: 폭발(!)은 2면 이상 일반 주사위에만 쓸 수 있어요`);

    const e: DiceExpr = { op, count, sides, fudge, constant: false, explode, keep: 0, label };
    if (g.cmp) {
      const v = int(g.cmp.slice(1));
      if (g.cmp[0] === ">") {
        check(v >= 1 && v < sides, `\`${src}\`: \`>N\` 의 N 은 1~${sides - 1} 이에요`);
        e.over = v;
      } else {
        check(v >= 2 && v <= sides, `\`${src}\`: \`<N\` 의 N 은 2~${sides} 예요`);
        e.under = v;
      }
    }
    if (g.keep) {
      const k = int(g.keep.slice(1));
      check(Math.abs(k) <= LIMITS.count, `\`${src}\`: \`k\` 는 -${LIMITS.count}~${LIMITS.count} 예요`);
      e.keep = k;
    }
    out.push(e);
  }
  check(out.length <= LIMITS.expressions, `식은 한 번에 ${LIMITS.expressions}개까지예요`);
  if (out.length === 0) out.push({ op: "+", count: 2, sides: 6, fudge: false, constant: false, explode: false, keep: 0 });
  return out;
}

/** 1..n 균등 난수 */
export type Rng = (n: number) => number;

export function roll(e: DiceExpr, rng: Rng): RolledExpr {
  if (e.constant) return { ...e, total: e.count, rolls: [], removed: [], explodeCapped: false };
  let rolls: number[] = [];
  let toRoll = e.count;
  let explodeCapped = false;
  for (let i = 0; i < toRoll; i++) {
    let n = rng(e.sides);
    if (e.fudge) n -= 2;
    rolls.push(n);
    if (e.explode && n === e.sides) {
      if (toRoll < LIMITS.explodeRolls) toRoll++;
      else explodeCapped = true;
    }
  }
  let removed: number[] = [];
  if (e.keep !== 0) {
    // 폭발로 늘어난 주사위까지 포함해서 고른다 (원본은 폭발 전 개수로 잘라 어긋났음)
    const k = Math.min(Math.abs(e.keep), rolls.length);
    const sorted = [...rolls].sort((a, b) => a - b);
    if (e.keep > 0) {
      removed = sorted.slice(0, sorted.length - k);
      rolls = sorted.slice(sorted.length - k);
    } else {
      removed = sorted.slice(k);
      rolls = sorted.slice(0, k);
    }
  }
  const total = rolls.reduce((a, b) => a + b, 0);
  return { ...e, total, rolls, removed, explodeCapped };
}

export function apply(op: Op, acc: number, v: number): number {
  switch (op) {
    case "+":
      return acc + v;
    case "-":
      return acc - v;
    case "*":
      return acc * v;
    case "/":
      return v === 0 ? acc : Math.trunc(acc / v); // 0 으로 나누기는 건너뜀 (원본과 같음)
    case "^":
      return Math.max(acc, v);
    case "v":
      return Math.min(acc, v);
  }
}
