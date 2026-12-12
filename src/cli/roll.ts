/** 로컬 확인용: npm run roll -- 2d20k1+5 for 공격 */
import { randomInt } from "node:crypto";
import { handleCommand } from "../format.ts";

const text = process.argv.slice(2).join(" ");
console.log(JSON.stringify(handleCommand(text, "U_LOCAL", { rng: (n) => randomInt(1, n + 1) }), null, 2));
