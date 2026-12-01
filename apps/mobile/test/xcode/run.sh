#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../../../.."
if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo 'Usage: bash apps/mobile/test/xcode/run.sh <booted-simulator-udid> [test-method]' >&2
  exit 2
fi
simulator="$1"
node -e 'if (Number(process.versions.node.split(".")[0]) !== 24) throw Error("Use Node.js 24")'

run_id="$(uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]')"
audit_db="wanpet_test_xcode${run_id}"
artifacts="$PWD/.tools/xcode-regression"
mkdir -p "$artifacts"
run_dir="$(mktemp -d "$artifacts/run.XXXXXX")"
echo "Xcode artifacts: $run_dir"
fixture_pid=
database_created=
cleanup() {
  if [[ -n "$fixture_pid" ]]; then
    kill "$fixture_pid" 2>/dev/null || true
    wait "$fixture_pid" 2>/dev/null || true
  fi
  if [[ -n "$database_created" ]]; then
    mysql --protocol=socket -u root -e "DROP DATABASE \`$audit_db\`"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

port="$(node -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });')"
base="http://127.0.0.1:$port"
export DATABASE_URL="mysql://root@localhost/$audit_db?socket=%2Ftmp%2Fmysql.sock&connection_limit=5"
mysql --protocol=socket -u root -e "CREATE DATABASE \`$audit_db\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin"
database_created=yes
node node_modules/prisma/build/index.js migrate deploy --schema apps/server/prisma/schema.prisma > "$run_dir/migrations.log" 2>&1
npm run build -w @wanpet/contracts > "$run_dir/build-contracts.log" 2>&1
npm run test:compile -w @wanpet/server > "$run_dir/build-fixtures.log" 2>&1
[[ -s apps/mobile/ios/WanpetMobile/wanpet.pck ]] || {
  echo 'Run npm run mobile:prepare-game to create the iOS Godot resource pack.' >&2
  exit 2
}

export WANPET_QA_DIRECTORY="$run_dir"
export WANPET_QA_PORT="$port"
export WANPET_QA_KEY="$(uuidgen | tr '[:upper:]' '[:lower:]')"
node apps/mobile/test/xcode/fixture.cjs > "$run_dir/fixture.log" 2>&1 &
fixture_pid=$!
for (( attempt = 0; attempt < 60; attempt++ )); do
  if curl --noproxy '*' --fail --silent --max-time 2 "$base/v1/ready" >/dev/null; then break; fi
  kill -0 "$fixture_pid"
  sleep 1
done
curl --noproxy '*' --fail --silent --max-time 2 "$base/v1/ready" >/dev/null

xcode_flags=(
  -workspace apps/mobile/ios/WanpetMobile.xcworkspace
  -scheme WanpetMobile
  -configuration Debug
  -destination "platform=iOS Simulator,id=$simulator"
  -parallel-testing-enabled NO
  -derivedDataPath "$artifacts/DerivedData"
  "WANPET_API_BASE_URL=$base/v1"
  WANPET_APP_BUNDLE_IDENTIFIER=com.wanpetmobile.regression
  CODE_SIGN_IDENTITY=-
)
if ! FORCE_BUNDLING=1 RCT_NO_LAUNCH_PACKAGER=1 xcodebuild "${xcode_flags[@]}" build-for-testing > "$run_dir/build.log" 2>&1; then
  tail -40 "$run_dir/build.log" >&2
  exit 1
fi

test_rc=0
test_flags=()
if [[ $# -eq 2 ]]; then test_flags+=("-only-testing:WanpetUITests/WanpetUITests/$2"); fi
TEST_RUNNER_WANPET_QA_CONTROL_URL="$base" TEST_RUNNER_WANPET_QA_KEY="$WANPET_QA_KEY" \
  xcodebuild "${xcode_flags[@]}" test-without-building ${test_flags[@]+"${test_flags[@]}"} -resultBundlePath "$run_dir/WanpetUITests.xcresult" > "$run_dir/test.log" 2>&1 || test_rc=$?
tail -25 "$run_dir/test.log"
exit "$test_rc"
