#!/bin/bash
# Starts a private server, runs the network lab against it, stops it. Usage: net-test.sh <latency ms> <players> [seconds] [track]
PORT=2571 COLYSEUS_LATENCY=$1 npx tsx src/server/index.ts & 
until curl -sf localhost:2571/health >/dev/null; do sleep 0.3; done
npx tsx tools/net-lab.ts "$2" http://localhost:2571 "${3:-220}" "${4:-coastal}"
kill $(lsof -ti tcp:2571 -s tcp:listen)
