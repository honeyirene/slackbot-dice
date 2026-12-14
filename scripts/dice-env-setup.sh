#!/bin/zsh
# slackbot-dice 비밀값 파일 만들기. Mac 의 largehoney 계정에서 실행한다.
# slack-hive 컨테이너에서 dice 앱의 서명 키·봇 토큰을 뽑아 ~/projects/combee-deploy/slackbot-dice/secrets.env 에 쓴다.
# 값은 화면에 나오지 않는다.
set -euo pipefail
umask 077

HIVE_CONTAINER="${HIVE_CONTAINER:-combee-slack-hive-app-1}"
DIR="${DICE_DEPLOY_DIR:-$HOME/projects/combee-deploy/slackbot-dice}"
OUT="$DIR/secrets.env"

creds="$(docker exec "$HIVE_CONTAINER" node src/cli/creds.ts dice)" || {
  echo "실패: $HIVE_CONTAINER 에서 dice 자격 증명을 못 뽑았어요 (hive 에 dice 가 등록·배포됐는지 확인)" >&2
  exit 1
}
secret="$(print -r -- "$creds" | sed -n 's/^SLACK_SIGNING_SECRET=//p')"
token="$(print -r -- "$creds" | sed -n 's/^SLACK_BOT_TOKEN=//p')"
if [[ ! "$secret" =~ '^[0-9a-f]{64}$' ]]; then
  echo "실패: 서명 키 형식이 예상(64자리 hex)과 달라요. 파일을 쓰지 않았어요." >&2
  exit 1
fi
if [[ ! "$token" =~ '^xoxb-waggle-dice-v[0-9]+-[0-9a-f]{32}$' ]]; then
  echo "실패: 봇 토큰 형식이 예상(xoxb-waggle-dice-v…)과 달라요. 파일을 쓰지 않았어요." >&2
  exit 1
fi

mkdir -p "$DIR"
{
  print -r -- "SLACK_SIGNING_SECRET=$secret"
  print -r -- "SLACK_BOT_TOKEN=$token"
} > "$OUT"
chmod 600 "$OUT"
echo "썼어요: $OUT"
cut -d= -f1 "$OUT"
