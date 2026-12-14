# slackbot-dice

Slack 주사위 봇. [idkclub/dicebot](https://github.com/idkclub/dicebot) (`/roll`) 과 같은 일을 하는 커스텀 봇.

- slack-hive 와 **독립된 프로그램**이다. 자체 컨테이너로 돌고, slack-hive 에는 다른 친구 앱과 같은 방식(등록 YAML + hive 가 준 서명 키)으로 붙는다.
- 표준 Slack 슬래시 명령 앱이라 Slack 에 직접 설치해도 서명 키만 바꾸면 그대로 동작한다.
- 런타임 의존성 없음. Node 23.6+ 가 TypeScript 를 바로 실행한다.

```
/hive dice 2d6            /hive 주사위 1d20+5 for 공격       /hive roll 4d6k3 for 힘
/hive dice help           /hive dice silent 1d20            /hive dice mini 8d6
```

문법·원본과의 차이: [docs/dice.md](docs/dice.md)

## 구조

```
src/dice.ts      식 파서·굴림 (crypto.randomInt)
src/format.ts    응답 본문 (원본과 같은 attachment 모양)
src/server.ts    HTTP 수신, Slack v0 서명 검증, /healthz
src/main.ts      실행 진입점
src/cli/roll.ts  로컬 확인: npm run roll -- 2d20k1+5
deploy/hive/dice.yaml       slack-hive 등록 YAML
scripts/dice-env-setup.sh   hive 에서 서명 키를 뽑아 secrets.env 작성 (Mac 에서 실행)
```

## 개발

```sh
npm install
npm run check                    # tsc + 테스트
npm run roll -- 5d10!>7
```

## 실행·배포

| 환경 변수 | 뜻 |
|---|---|
| `SLACK_SIGNING_SECRET` | 요청 서명 키. hive 뒤에서는 hive 가 준 dice 서명 키 (필수) |
| `PORT` | 기본 3000 |

받는 곳: `POST /slack/events` (경로는 상관없음, 모든 POST 를 슬래시 명령으로 처리). 이벤트·인터랙션은 쓰지 않는다.
Web API 를 부르지 않으므로 봇 토큰은 필요 없다.

배포(OrbStack): `compose.yaml` — 컨테이너 `combee-slackbot-dice-app-1`, `127.0.0.1:3201` → `https://slackbot-dice.largehoney.app`.
비밀값은 Mac 의 `~/projects/combee-deploy/slackbot-dice/secrets.env` (`scripts/dice-env-setup.sh` 가 작성).

로그는 한 줄 JSON 으로 stdout 에 남긴다. 식과 결과는 남기지 않는다.
