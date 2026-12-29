// 冒烟：验证 serve.mjs 的静态托管、/api 代理、/ws 代理（真实房间流程）
import WebSocket from 'ws';

const base = 'http://127.0.0.1:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const idx = await fetch(base + '/');
const html = await idx.text();
console.log('index', idx.status, idx.headers.get('content-type'), 'cocos=', html.includes('Cocos Creator'));

const health = await (await fetch(base + '/api/health')).json();
console.log('health', JSON.stringify(health));

class C {
  constructor() {
    this.msgs = [];
    this.ws = new WebSocket('ws://127.0.0.1:5173/ws');
    this.ws.on('message', (d, bin) => {
      if (!bin) this.msgs.push(JSON.parse(d.toString()));
    });
  }
  open() {
    return new Promise((res, rej) => {
      this.ws.once('open', res);
      this.ws.once('error', rej);
    });
  }
  send(m) {
    this.ws.send(JSON.stringify(m));
  }
  async wait(type, ms = 4000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const m = this.msgs.find((x) => x.t === type);
      if (m) return m;
      await sleep(20);
    }
    throw new Error('timeout ' + type + ' got ' + this.msgs.map((m) => m.t).join(','));
  }
  close() {
    this.ws.close();
  }
}

const a = new C();
await a.open();
const b = new C();
await b.open();
a.send({ t: 'hello', name: '甲' });
b.send({ t: 'hello', name: '乙' });
await a.wait('welcome');
await b.wait('welcome');
a.send({ t: 'create', name: '甲' });
const ra = await a.wait('room');
console.log('created', ra.room.code, ra.room.phase);
b.send({ t: 'join', code: ra.room.code, name: '乙' });
const rb = await b.wait('room');
console.log('joined slot', rb.room.you, rb.room.phase);
a.send({ t: 'ready', ready: true });
b.send({ t: 'ready', ready: true });
const sa = await a.wait('start');
const sb = await b.wait('start');
console.log('started', sa.matchId === sb.matchId, sa.arenaW + 'x' + sa.arenaH, JSON.stringify(sa.names));
await sleep(400);
console.log('msgs a', a.msgs.map((m) => m.t).join(','));
a.close();
b.close();
await sleep(200);
console.log('SMOKE OK');
