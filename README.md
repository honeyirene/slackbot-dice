# slackbot-dice

Slack 주사위 봇. [dicebot](https://github.com/idkclub/dicebot) (`/roll`) 의 역할을 하는 커스텀 봇.

- slack-hive 와 **독립된 프로그램**이다. 자체 컨테이너로 돌고, slack-hive 에는 다른 친구 앱과 같은 방식(등록 YAML + hive 가 준 자격 증명)으로 붙는다.
- slack-hive 쪽 연결 규격: slack-hive 저장소의 `docs/connect-your-app.md`

## 상태

설계 중. 기능 분석과 결정 사항은 `docs/` 에 정리한다.
