#!/bin/bash
# One-time test setup in a fresh cloud container. Quiet: prints only "SETUP OK" or the error.
#   bash tests/setup.sh
# Makes $KNEE_TEST_DIR (default /tmp/knee-tests)/pkgs/<name>-<version>/package from `npm pack` (the browser tests serve
# three + three-mesh-bvh from there instead of jsDelivr, and read IWER from there), installs tools/parts/node_modules (the
# Node tests read the atlas files with gltf-transform), checks Playwright + Chromium, and starts `python3 -m http.server 8123`
# on the repo in the background. Safe to run again (skips what is already there).
REPO=$(cd "$(dirname "$0")/.." && pwd)
DIR=${KNEE_TEST_DIR:-/tmp/knee-tests}
PORT=${KNEE_TEST_PORT:-8123}
ERR=$(mktemp)
fail() { echo "SETUP FAILED: $1"; tail -n 15 "$ERR"; rm -f "$ERR"; exit 1; }

# 1. npm packs (three, three-mesh-bvh, iwer)
mkdir -p "$DIR/pkgs" || fail "cannot make $DIR/pkgs"
for p in three@0.176.0 three-mesh-bvh@0.9.1 iwer@2.8.0; do
  name=${p%@*}; ver=${p#*@}; dest="$DIR/pkgs/$name-$ver"
  [ -f "$dest/package/package.json" ] && continue
  tmp=$(mktemp -d)
  (cd "$tmp" && npm pack "$p" --silent >/dev/null 2>>"$ERR") || fail "npm pack $p"
  mkdir -p "$dest" && tar -xzf "$tmp"/*.tgz -C "$dest" 2>>"$ERR" || fail "unpack $p"
  rm -rf "$tmp"
done
[ -f "$DIR/pkgs/iwer-2.8.0/package/build/iwer.min.js" ] || fail "iwer.min.js missing in $DIR/pkgs/iwer-2.8.0"

# 2. tools/parts packages (Node tests: atlas, parts, sdf, soft, acl)
if [ ! -d "$REPO/tools/parts/node_modules/@gltf-transform/core" ]; then
  (cd "$REPO/tools/parts" && npm ci --silent --no-audit --no-fund >/dev/null 2>>"$ERR") || fail "npm ci in tools/parts"
fi

# 3. Playwright + Chromium (pre-installed in Claude cloud containers; installed only if missing)
if ! node -e "require('playwright')" >/dev/null 2>&1; then
  npm install -g playwright --silent >/dev/null 2>>"$ERR" && npx playwright install chromium >/dev/null 2>>"$ERR" || fail "Playwright install"
fi
node -e "require('playwright').chromium.launch().then(b => b.close()).catch(e => { console.error(e.message); process.exit(1); })" \
  >/dev/null 2>>"$ERR" || fail "Chromium does not start"

# 4. web server on the repo (background)
up() { curl -s -o /dev/null -w "%{http_code}" "http://localhost:$PORT/index.html" 2>/dev/null | grep -q 200; }
if ! up; then
  (cd "$REPO" && nohup python3 -m http.server "$PORT" >/dev/null 2>&1 &)
  for i in $(seq 1 20); do up && break; sleep 0.5; done
  up || fail "http.server on port $PORT did not start"
fi

rm -f "$ERR"
echo "SETUP OK"
