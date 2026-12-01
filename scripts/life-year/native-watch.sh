#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo 'Usage: bash scripts/life-year/native-watch.sh <run-directory> <simulator-udid> [interval-seconds]' >&2
  exit 2
fi
run_dir="$1"
simulator="$2"
interval="${3:-300}"
[[ "$simulator" =~ ^[a-fA-F0-9-]{36}$ ]]
[[ "$interval" =~ ^[0-9]+$ && "$interval" -ge 10 ]]
test -s "$run_dir/progress.json"
test -s "$run_dir/simulator-launch.log"
umask 077
mkdir -p "$run_dir/screenshots"

last_capture=0
last_month=
while :; do
  snapshot="$(jq -c '{status, step, gameAt, month: .lifetime.month, petId}' "$run_dir/progress.json")"
  status="$(jq -r '.status' <<< "$snapshot")"
  month="$(jq -r '.month // 0' <<< "$snapshot")"
  now="$(date +%s)"
  terminal=false
  case "$status" in complete|ended_early|failed) terminal=true ;; esac
  if [[ "$last_month" != "$month" || "$((now - last_capture))" -ge "$interval" || "$terminal" == true ]]; then
    stamp="$(date -u +%Y%m%dT%H%M%SZ)"
    file="screenshots/$stamp-step-$(jq -r '.step' <<< "$snapshot").png"
    if xcrun simctl io "$simulator" screenshot "$run_dir/$file" >> "$run_dir/screenshot.log" 2>&1; then
      jq -c --arg file "$file" --arg observedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)"         '. + {$file, $observedAt}' <<< "$snapshot" >> "$run_dir/screenshots.jsonl"
      last_capture="$now"
      last_month="$month"
    fi
  fi
  if [[ "$terminal" == true ]]; then break; fi
  sleep 15
done
