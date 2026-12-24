#!/bin/sh
# Synthetic DVR on container loopback + collector agent outbound.
# Killing the mock (docker compose exec simulated-client pkill -f
# mock_intelbras_dvr) simulates DVR/network failure; restarting the
# service simulates reconnection. Revocation is tested from the PSOP
# side by rotating the ingestion key: the next cycle must fail 401.
set -eu
python3 mock_intelbras_dvr.py --port "${PSOP_INTELBRAS_PORT:-18080}" &
MOCK_PID=$!
trap 'kill "$MOCK_PID" 2>/dev/null || true' INT TERM
sleep 1
exec python3 intelbras_collector.py --watch \
  --interval "${PSOP_COLLECT_INTERVAL:-60}"
