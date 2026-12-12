import assert from "node:assert/strict";
import { test } from "node:test";
import { DiceError, parse, roll, type Rng } from "../src/dice.ts";
import { formatRoll, handleCommand } from "../src/format.ts";

/** 정해진 값을 차례로 내놓는 난수 (n 을 넘으면 실패) */
function seq(...vals: number[]): Rng {
  let i = 0;
  return (n) => {
    const v = vals[i++ % vals.length]!;
    assert.ok(v >= 1 && v <= n, `rng ${v} > ${n}`);
    return v;
  };
}

const brief = (text: string) => parse(text).map((e) => `${e.op}${e.constant ? e.count : `${e.count}d${e.fudge ? "f" : e.sides}`}${e.label ? `[${e.label}]` : ""}`);

test("기본 문법", () => {
  assert.deepEqual(brief("2d6"), ["+2d6"]);
  assert.deepEqual(brief("d20 + 4"), ["+1d20", "+4"]);
  assert.deepEqual(brief("1d20 1d20"), ["+1d20", "+1d20"]);
  assert.deepEqual(brief("d%"), ["+1d100"]);
  assert.deepEqual(brief("4df"), ["+4df"]);
  assert.deepEqual(brief("5f"), ["+5df"]);
  assert.deepEqual(brief("2D6"), ["+2d6"]);
  assert.deepEqual(brief("1d4 * 1d6 ^ 1d8 v 1d10 / 2 - 1"), ["+1d4", "*1d6", "^1d8", "v1d10", "/2", "-1"]);
  assert.deepEqual(brief("1d4×2"), ["+1d4", "*2"]);
  assert.deepEqual(brief("1d4v1d6"), ["+1d4", "v1d6"]);
  assert.deepEqual(brief(""), ["+2d6"]);
  assert.deepEqual(brief("아무 말"), ["+2d6"]);
});

test("for 라벨", () => {
  assert.deepEqual(brief("1d8+1 for sword, +1d6 for fire"), ["+1d8", "+1[sword]", "+1d6[fire]"]);
  assert.deepEqual(brief("4d6k3 for 힘; 4d6k3 for 민첩"), ["+4d6[힘]", "+4d6[민첩]"]);
});

test("수정: 글자에 붙은 v 는 연산자가 아니다", () => {
  assert.deepEqual(brief("adv 1d20 + 3"), ["+1d20", "+3"]);
  assert.deepEqual(brief("1d20 vs 15"), ["+1d20", "+15"]);
});

test("수정: 글자에 붙은 숫자는 무시", () => {
  assert.deepEqual(brief("공격 2번 1d20"), ["+1d20"]);
  assert.deepEqual(brief("str2 1d20"), ["+1d20"]);
  assert.deepEqual(brief("1d20+5 공격"), ["+1d20", "+5"]);
  assert.deepEqual(brief("공격+5"), ["+5"]); // 연산자가 붙은 숫자는 식
});

test("수정: 한도를 넘으면 조용히 자르지 않고 알려 준다", () => {
  assert.throws(() => parse("101d6"), DiceError);
  assert.throws(() => parse("1d1001"), DiceError);
  assert.throws(() => parse("0d6"), DiceError);
  assert.throws(() => parse("100000"), DiceError);
  assert.throws(() => parse("1d6>6"), DiceError);
  assert.throws(() => parse("1d1!"), DiceError);
  assert.throws(() => parse(Array(21).fill("1").join(" ")), DiceError);
  assert.doesNotThrow(() => parse("100d1000"));
  assert.doesNotThrow(() => parse(Array(20).fill("1").join(" ")));
});

test("굴림: keep, 비교, Fudge, 고정값", () => {
  const k = roll(parse("4d6k3")[0]!, seq(1, 5, 3, 6));
  assert.deepEqual([k.rolls, k.removed, k.total], [[3, 5, 6], [1], 14]);
  const low = roll(parse("2d20k-1")[0]!, seq(17, 4));
  assert.deepEqual([low.rolls, low.removed, low.total], [[4], [17], 4]);
  const f = roll(parse("4df")[0]!, seq(1, 2, 3, 3));
  assert.deepEqual([f.rolls, f.total], [[-1, 0, 1, 1], 1]);
  assert.equal(roll(parse("7")[0]!, seq(1)).total, 7);
});

test("수정: 폭발 + keep 은 폭발한 주사위까지 포함해서 고른다", () => {
  // 2d6! → 6(폭발) 2 6(폭발) 1 = 4개, k2 → 6 6
  const r = roll(parse("2d6!k2")[0]!, seq(6, 2, 6, 1));
  assert.deepEqual([r.rolls, r.removed, r.total], [[6, 6], [1, 2], 12]);
});

test("수정: 폭발 상한", () => {
  const r = roll(parse("100d2!")[0]!, () => 2);
  assert.equal(r.rolls.length, 500);
  assert.equal(r.explodeCapped, true);
});

const textOf = (body: Record<string, unknown>) => (body.attachments as { text: string }[])[0]!.text;

test("출력: 원본과 같은 문장", () => {
  assert.equal(textOf(handleCommand("2d6", "U1", { rng: seq(3, 4) })), "<@U1> rolled *7*");
  assert.equal(textOf(handleCommand("1d20 + 4", "U1", { rng: seq(15) })), "<@U1> rolled *15* + *4* = *19*");
  assert.equal(
    textOf(handleCommand("1d8+1 for sword, +1d6 for fire", "U1", { rng: seq(5, 1) })),
    "<@U1> rolled *5* + *1* = *6* for *sword* + *1* for *fire* = *7*",
  );
  assert.equal(textOf(handleCommand("4d6k3 for Str", "U1", { rng: seq(1, 5, 3, 6) })), "<@U1> rolled *14* for *Str*");
  assert.equal(textOf(handleCommand("1d4 * 1d6 ^ 1d8 + 1d10", "U1", { rng: seq(1, 5, 3, 8) })), "<@U1> rolled *1* × *5* ^ *3* + *8* = *13*");
});

test("출력: 필드·색·응답 종류", () => {
  const b = handleCommand("5d10!>7", "U1", { rng: seq(10, 8, 3, 2, 9, 1) });
  assert.equal(b.response_type, "in_channel");
  const a = (b.attachments as Record<string, unknown>[])[0]!;
  assert.deepEqual(a.fields, [
    { title: "Dice", value: "5d10!", short: true },
    { title: "Rolls", value: "10 8 3 2 9 1", short: true },
    { title: "Minimum", value: "7", short: true },
    { title: "Over", value: "3", short: true },
  ]);
  assert.equal(a.color, "good"); // 합 33, single=16 → 33 > 32
});

test("출력: 색 기준은 원본 식 그대로", () => {
  const color = (total: number, count: number, sides: number) => {
    const rolls = [total];
    const r = { op: "+" as const, count, sides, fudge: false, constant: false, explode: false, keep: 0, total, rolls, removed: [], explodeCapped: false };
    return (formatRoll("U", false, false, [r]).attachments as { color: string }[])[0]!.color;
  };
  // 2d6: single=4 → >8 good, >5 warning, 그 밖 danger
  assert.equal(color(9, 2, 6), "good");
  assert.equal(color(8, 2, 6), "warning");
  assert.equal(color(6, 2, 6), "warning");
  assert.equal(color(5, 2, 6), "danger");
});

test("mini · silent · help · 오류", () => {
  const m = handleCommand("mini 3d6", "U1", { rng: seq(1, 2, 3) });
  assert.equal((m.attachments as Record<string, unknown>[])[0]!.fields, undefined);
  assert.equal(m.response_type, "in_channel");
  assert.equal(handleCommand("silent 1d20", "U1", { rng: seq(4) }).response_type, "ephemeral");
  const both = handleCommand("silent mini 1d20", "U1", { rng: seq(4) });
  assert.equal(both.response_type, "ephemeral");
  assert.equal((both.attachments as Record<string, unknown>[])[0]!.fields, undefined);
  assert.equal(textOf(handleCommand("minimum 1d20", "U1", { rng: seq(4) })), "<@U1> rolled *4*"); // mini 접두어로 오인하지 않음
  assert.equal(handleCommand("help", "U1", { rng: seq(1) }).response_type, "ephemeral");
  const err = handleCommand("1000d6", "U1", { rng: seq(1) });
  assert.equal(err.response_type, "ephemeral");
  assert.match(String(err.text), /1~100/);
});
