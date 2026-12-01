#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
root="$PWD/.tools/life-year"
test -s "$root/shanghai-weather.json"
test -s "$root/usgs-world.json"
test -s .env
node -e 'if (process.versions.node.split(".")[0] !== "24") throw Error("Use Node.js 24")'
npm run check:scaffold
npm run build:backend

run_id="$(uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]')"
[[ "$run_id" =~ ^[a-f0-9]{32}$ ]]
observation_db="wanpet_test_year_$run_id"
umask 077
run_dir="$root/$run_id"
mkdir "$run_dir"
mysql --protocol=socket -u root -e "CREATE DATABASE \`$observation_db\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin"
export DATABASE_URL="mysql://root@localhost/$observation_db?socket=%2Ftmp%2Fmysql.sock&connection_limit=12"
node node_modules/prisma/build/index.js migrate deploy --schema apps/server/prisma/schema.prisma > "$run_dir/migrations.log" 2>&1
printf '%s\n' "$observation_db" > "$run_dir/database"
printf '%s\n' "$$" > "$run_dir/launcher.pid"
printf '%s\n' "$run_dir" > "$run_dir/current-dir"
mv "$run_dir/current-dir" "$root/current-dir"
printf 'Observation directory %s\n' "$run_dir"
export WANPET_YEAR_DIR="$run_dir"
export WANPET_YEAR_PORT="${WANPET_YEAR_PORT:-3198}"
exec /usr/bin/caffeinate -i node --env-file=.env scripts/life-year/live.cjs > "$run_dir/runtime.log" 2>&1
