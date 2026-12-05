#!/bin/bash
# Watchdog Mission Control: pastikan server hidup + tunnel publik hidup.
# Dipanggil cron tiap 5 menit. Setiap kejadian dicatat ke watchdog-history.jsonl.
# Catatan jaringan VM ini: bore.pub tidak terjangkau (DNS fake-IP + koneksi di-reset,
# terverifikasi 2026-12-05), jadi tunnel aktif memakai ssh localhost.run lewat
# ProxyCommand tunnel-connect.js (CONNECT via egress proxy). bore tetap terpasang
# di bin/bore dan dicoba lebih dulu; bila suatu saat bore.pub terjangkau, ia dipakai.
set -u
cd "$(dirname "$0")"
URL_FILE="PUBLIC_URL.txt"
HIST="watchdog-history.jsonl"
TS=$(TZ=Asia/Jakarta date +%Y-%m-%dT%H:%M:%S+07:00)
log_event() { printf '{"ts":"%s","event":"%s","url":"%s"}\n' "$TS" "$1" "${2:-}" >> "$HIST"; }

# 1) server lokal harus hidup
if ! curl -s -o /dev/null --max-time 4 http://127.0.0.1:3001/api/state; then
  nohup node server.js >> server.log 2>&1 &
  sleep 2
  log_event "server restarted"
fi

# 2) URL tersimpan harus balas HTTP 200
CUR=$(cat "$URL_FILE" 2>/dev/null | tr -d '[:space:]')
CODE=000
[ -n "$CUR" ] && CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "$CUR" 2>/dev/null || echo 000)
if [ "$CODE" = "200" ]; then
  log_event "ok" "$CUR"
  exit 0
fi

# 3) coba bore dulu (cepat); kalau gagal, pakai ssh localhost.run
pkill -x bore 2>/dev/null
timeout 10 ./bin/bore local 3001 --to bore.pub > bore.log 2>&1 &
sleep 9
BPORT=$(grep -oE 'bore\.pub:[0-9]+' bore.log | tail -1)
if [ -n "$BPORT" ] && [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 "http://$BPORT" || echo 000)" = "200" ]; then
  echo "http://$BPORT" > "$URL_FILE"
  log_event "tunnel restarted (bore)" "http://$BPORT"
  exit 0
fi
pkill -x bore 2>/dev/null

# 4) tunnel ssh localhost.run
pkill -f "nokey@localhost" 2>/dev/null; sleep 1
nohup ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes \
  -o ProxyCommand="node $(pwd)/tunnel-connect.js" \
  -R 80:127.0.0.1:3001 nokey@localhost.run > tunnel.log 2>&1 &
# Tunggu URL baru muncul di log (hingga 25 dtk) — grep langsung sering kalah cepat
NEWURL=""
for i in $(seq 1 25); do
  NEWURL=$(grep -oE 'https://[a-z0-9]+\.app\.lhr\.life' tunnel.log | tail -1)
  [ -n "$NEWURL" ] && break
  sleep 1
done
if [ -n "$NEWURL" ]; then
  echo "$NEWURL" > "$URL_FILE"
  log_event "tunnel restarted (localhost.run)" "$NEWURL"
else
  log_event "tunnel FAILED - cek tunnel.log" "$CUR"
fi
