#!/bin/sh
# Starts a local Hardhat node, runs the server check, and stops the node.
#   ./worker/test/run.sh            server end-to-end check
#   ./worker/test/run.sh browser    the web app in a real browser (needs Python and Playwright)
set -e
CONFIG=${HH_CONFIG:-hardhat.config.ts}
HARDHAT=node_modules/.bin/hardhat # called directly, so stopping it really stops it
"$HARDHAT" --config "$CONFIG" compile >/dev/null
rm -f /tmp/imshubs-node.log /tmp/imshubs-serve.log
"$HARDHAT" --config "$CONFIG" node >/tmp/imshubs-node.log 2>&1 &
PIDS=$!
trap 'kill $PIDS 2>/dev/null || true' EXIT
for _ in $(seq 60); do grep -q "Started HTTP" /tmp/imshubs-node.log && break; sleep 0.5; done
if [ "$1" = "browser" ]; then
  shift
  node worker/test/serve.mjs >/tmp/imshubs-serve.log 2>&1 &
  PIDS="$PIDS $!"
  for _ in $(seq 60); do grep -q READY /tmp/imshubs-serve.log && break; sleep 0.5; done
  python3 worker/test/browser.py "$@"
else
  node worker/test/e2e.mjs
fi
