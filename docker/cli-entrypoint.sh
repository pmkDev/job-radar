#!/bin/sh
# Entrypoint of the job-radar CLI image.
#
#   job-radar-entrypoint <cli arguments>   runs the CLI once: snapshot (the default), status, setup, find, <posting URL>
#   job-radar-entrypoint schedule          runs `snapshot` now and then every JOB_RADAR_SCHEDULE, until the container stops
#
# JOB_RADAR_SCHEDULE is a number and a unit: 30m, 6h or 1d (5 minutes to 30 days). Failed runs are logged and the next one
# still happens. The snapshot file is replaced atomically by the CLI, so a reader never sees a half-written file.
set -u

CLI="node /app/apps/cli/dist/cli.js"

seconds_of() {
  spec=$1
  number=${spec%[mhd]}
  unit=${spec#"$number"}
  case $number in '' | *[!0-9]*) return 1 ;; esac
  [ "${#number}" -le 4 ] || return 1
  case $unit in
    m) seconds=$((number * 60)) ;;
    h) seconds=$((number * 3600)) ;;
    d) seconds=$((number * 86400)) ;;
    *) return 1 ;;
  esac
  [ "$seconds" -ge 300 ] && [ "$seconds" -le 2592000 ] || return 1
  echo "$seconds"
}

if [ "${1:-}" != "schedule" ]; then
  # shellcheck disable=SC2086
  exec $CLI "$@"
fi

if [ "$#" -ne 1 ]; then
  echo "job-radar: 'schedule' takes no arguments; set JOB_RADAR_SCHEDULE" >&2
  exit 2
fi
if ! interval=$(seconds_of "${JOB_RADAR_SCHEDULE:-}"); then
  echo "job-radar: JOB_RADAR_SCHEDULE must be a number and a unit from 5m to 30d, for example 6h (got '${JOB_RADAR_SCHEDULE:-}')" >&2
  exit 2
fi

# A signal ends the loop at once, also while a run or the pause is in progress.
trap 'kill "${child:-}" 2>/dev/null; exit 0' TERM INT

echo "job-radar: snapshot every ${JOB_RADAR_SCHEDULE}"
while :; do
  echo "job-radar: snapshot started $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  # shellcheck disable=SC2086
  $CLI snapshot &
  child=$!
  wait "$child"
  status=$?
  if [ "$status" -eq 0 ]; then
    echo "job-radar: snapshot finished"
  else
    echo "job-radar: snapshot failed with exit code $status; next run in ${JOB_RADAR_SCHEDULE}" >&2
  fi
  sleep "$interval" &
  child=$!
  wait "$child"
done
