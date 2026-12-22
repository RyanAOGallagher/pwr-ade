#!/bin/bash
# claude-hub event relay. Called by Claude Code hooks (Notification / Stop).
# No-op unless this session was spawned by the claude-hub app (env vars injected).
[ -z "$CLAUDE_HUB_TAB" ] && exit 0
EVENT="${1:-unknown}"
IN=$(cat)
MSG=$(jq -r '.message // empty' <<<"$IN" 2>/dev/null)
REPLY=$(jq -r '(.last_assistant_message // "")[0:6000]' <<<"$IN" 2>/dev/null) # spoken by voice calls
curl -s -m 2 -X POST "http://127.0.0.1:${CLAUDE_HUB_PORT:-43917}/event" \
  -H 'Content-Type: application/json' \
  --data-binary "$(jq -n --arg tab "$CLAUDE_HUB_TAB" --arg event "$EVENT" --arg msg "$MSG" --arg reply "$REPLY" '{tab:$tab,event:$event,message:$msg,reply:$reply}')" \
  >/dev/null 2>&1
exit 0
