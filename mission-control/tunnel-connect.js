'use strict';
/* ProxyCommand untuk ssh: buka CONNECT lewat egress proxy (env https_proxy)
   ke localhost.run:22, lalu pipe stdin/stdout ssh ke socket itu. */
const net = require('net');
const u = new URL(process.env.https_proxy || process.env.HTTPS_PROXY || '');
const target = 'localhost.run:22';
const s = net.connect(Number(u.port), u.hostname, () => {
  const auth = Buffer.from(decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password)).toString('base64');
  s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`);
});
let buf = Buffer.alloc(0), established = false;
s.on('data', d => {
  if (established) { process.stdout.write(d); return; }
  buf = Buffer.concat([buf, d]);
  const idx = buf.indexOf('\r\n\r\n');
  if (idx === -1) return;
  const head = buf.slice(0, idx).toString();
  if (!/ 200 /.test(head)) { process.stderr.write('CONNECT gagal: ' + head.split('\r\n')[0] + '\n'); process.exit(1); }
  established = true;
  const rest = buf.slice(idx + 4);
  if (rest.length) process.stdout.write(rest);
  process.stdin.pipe(s);
});
process.stdin.on('end', () => s.end());
s.on('error', e => { process.stderr.write('socket error: ' + e.message + '\n'); process.exit(1); });
s.on('close', () => process.exit(0));
