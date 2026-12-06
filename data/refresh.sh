#!/bin/bash
# Basis Radar data refresh — run from anywhere; appends one funding-rate
# point per market per hour to funding-history.json and rewrites snapshot.json.
# All traffic via the sandbox egress proxy (required in this VM).
set -e
cd "$(dirname "$0")"
export HTTPS_PROXY=http://hatch-egress-proxy:3128
export HTTP_PROXY=http://hatch-egress-proxy:3128
export NODE_USE_ENV_PROXY=1
npm run fetch
