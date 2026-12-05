# Mission Control

Dashboard web untuk memantau tim AI Peju dari ledger data nyata.

- `server.js` — backend Node tanpa dependensi eksternal, jalan di `127.0.0.1:3001`
- `index.html` — UI dashboard + Virtual Office 3D (Three.js lokal di `vendor/`)
- `data/` — ledger nyata: `tasks.jsonl`, `queue.jsonl`, `dispatch.json`, `agent-pause.json`
- `watchdog.sh` — menjaga server + tunnel publik tetap hidup (dijalankan cron tiap 5 menit)
- `tunnel-connect.js` — ProxyCommand untuk tunnel publik via localhost.run

## Menjalankan

```bash
node server.js
# buka http://127.0.0.1:3001
```

## Catatan

- File runtime tidak disimpan di repo: log (`*.log`), `PUBLIC_URL.txt` (URL tunnel bisa berganti), `watchdog-history.jsonl`, dan binary `bin/bore`.
- Token Status masih placeholder jujur: sambungkan dengan menulis `data/token.json` berisi `{"used":…,"limit":…,"resets":"…"}`.
