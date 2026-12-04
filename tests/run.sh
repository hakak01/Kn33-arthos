#!/bin/bash
# Test runner. Run `bash tests/setup.sh` once first.
#   bash tests/run.sh node          all Node tests (tests/*.test.mjs, ~2 min)
#   bash tests/run.sh all           Node tests + every browser test (tests/*.test.cjs, ~60 min)
#   bash tests/run.sh acl disease   only these tests (tests/<name>.test.mjs and/or tests/<name>.test.cjs)
# One line per test: PASS/FAIL + seconds; a FAIL also shows the last 30 lines of its log.
# Full logs + pictures (*.png): $KNEE_TEST_DIR (default /tmp/knee-tests), logs in its logs/ folder.
REPO=$(cd "$(dirname "$0")/.." && pwd)
DIR=${KNEE_TEST_DIR:-/tmp/knee-tests}
URL=${KNEE_TEST_URL:-http://localhost:${KNEE_TEST_PORT:-8123}}
LOG="$DIR/logs"; mkdir -p "$LOG"
cd "$REPO" || exit 1
[ $# -eq 0 ] && { sed -n 2,7p "$0"; exit 1; }

# the test files to run
files=()
case "$1" in
  node) files=(tests/*.test.mjs) ;;
  all)  files=(tests/*.test.mjs tests/*.test.cjs) ;;
  *)    for n in "$@"; do
          found=0
          for f in "tests/$n.test.mjs" "tests/$n.test.cjs"; do [ -f "$f" ] && { files+=("$f"); found=1; }; done
          [ $found = 1 ] || { echo "no test called '$n' (tests/$n.test.mjs / .cjs)"; exit 1; }
        done ;;
esac

# browser tests need the packs + the web server
if printf '%s\n' "${files[@]}" | grep -q '\.cjs$'; then
  if [ ! -f "$DIR/pkgs/iwer-2.8.0/package/build/iwer.min.js" ] || \
     ! curl -s -o /dev/null -w "%{http_code}" "$URL/index.html" 2>/dev/null | grep -q 200; then
    echo "Browser tests need setup first: bash tests/setup.sh"; exit 1
  fi
fi

pass=0; fail=0; t0=$(date +%s)
for f in "${files[@]}"; do
  base=$(basename "$f")
  case "$base" in                                   # arguments, as each test expects them
    calibmath.test.mjs) args=("$REPO/js/calibmath.js") ;;
    regmath.test.mjs)   args=("$REPO/js/regmath.js") ;;
    *.mjs)              args=() ;;
    label.test.cjs)     args=("$DIR" "$URL/label.html") ;;
    tune.test.cjs)      args=("$DIR" "$URL/tune.html") ;;
    *.cjs)              args=("$DIR" "$URL/index.html") ;;
  esac
  s=$(date +%s)
  timeout 1500 node "$f" "${args[@]}" > "$LOG/$base.log" 2>&1; code=$?
  secs=$(( $(date +%s) - s ))
  if [ $code -eq 0 ] && ! grep -q '^FAIL' "$LOG/$base.log"; then
    printf 'PASS %-24s %5ss\n' "$base" "$secs"; pass=$((pass + 1))
  else
    printf 'FAIL %-24s %5ss  (exit %s; log %s)\n' "$base" "$secs" "$code" "$LOG/$base.log"
    tail -n 30 "$LOG/$base.log" | sed 's/^/     /'; fail=$((fail + 1))
  fi
done
echo "$pass passed, $fail failed ($(( $(date +%s) - t0 ))s)"
[ $fail -eq 0 ]
