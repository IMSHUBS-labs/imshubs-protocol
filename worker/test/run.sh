#!/bin/sh
# Starts a local Hardhat node, runs the worker end-to-end check, stops the node.
set -e
CONFIG=${HH_CONFIG:-hardhat.config.ts}
npx hardhat --config "$CONFIG" compile >/dev/null
npx hardhat --config "$CONFIG" node >/tmp/node.log 2>&1 &
NODE=$!
trap "kill $NODE" EXIT
sleep 6
node worker/test/e2e.mjs
