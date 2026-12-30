import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server/src/index';
import type { ServerHandle } from '../server/src/index';
import { decodeSnapshot } from '../assets/scripts/net/protocol';
import type { ClientMsg, ServerMsg, SnapshotData } from '../assets/scripts/net/protocol';
import { COOP } from '../assets/scripts/core/index';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type MsgOf<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

class Client {
  readonly ws: WebSocket;
  token = '';
  msgs: ServerMsg[] = [];
  snaps: SnapshotData[] = [];
  lastSnap: SnapshotData | null = null;
  private cursor = 0;
  private msgWaiters: Array<{
    test: (m: ServerMsg) => boolean;
    resolve: (m: ServerMsg) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private snapWaiters: Array<{
    pred: (s: SnapshotData) => boolean;
    resolve: (s: SnapshotData) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  private constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
  }

  static open(url: string): Promise<Client> {
    const c = new Client(url);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('ws open timeout')), 4000);
      c.ws.once('open', () => {
        clearTimeout(t);
        resolve(c);
      });
      c.ws.once('error', (err) => {
        clearTimeout(t);
        reject(err);
      });
    });
  }

  bind(): void {
    // 在 open 之后挂 message 监听，避免漏包（open 前不会发指令，服务端也不会主动推包）
    this.ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (isBinary) {
        let ab: ArrayBuffer;
        if (Array.isArray(data)) {
          const buf = Buffer.concat(data);
          ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
        } else if (Buffer.isBuffer(data)) {
          ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
        } else {
          ab = data as ArrayBuffer;
        }
        const snap = decodeSnapshot(ab);
        this.snaps.push(snap);
        this.lastSnap = snap;
        for (let i = this.snapWaiters.length - 1; i >= 0; i--) {
          const w = this.snapWaiters[i];
          if (w.pred(snap)) {
            clearTimeout(w.timer);
            this.snapWaiters.splice(i, 1);
            w.resolve(snap);
          }
        }
        return;
      }
      const raw = Buffer.isBuffer(data) ? data.toString('utf8') : Array.isArray(data) ? Buffer.concat(data).toString('utf8') : String(data);
      const msg = JSON.parse(raw) as ServerMsg;
      if (msg.t === 'welcome' && msg.token) this.token = msg.token;
      this.msgs.push(msg);
      for (let i = this.msgWaiters.length - 1; i >= 0; i--) {
        const w = this.msgWaiters[i];
        if (w.test(msg)) {
          clearTimeout(w.timer);
          this.msgWaiters.splice(i, 1);
          // 与同步扫描路径保持一致：消费掉的消息不能再被后续 waitType 重复读到
          this.cursor = Math.max(this.cursor, this.msgs.length);
          w.resolve(msg);
        }
      }
    });
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitType<T extends ServerMsg['t']>(
    type: T,
    pred?: (m: MsgOf<T>) => boolean,
    timeoutMs = 5000,
  ): Promise<MsgOf<T>> {
    const test = (m: ServerMsg): boolean => m.t === type && (!pred || pred(m as MsgOf<T>));
    for (let i = this.cursor; i < this.msgs.length; i++) {
      if (test(this.msgs[i])) {
        this.cursor = i + 1;
        return Promise.resolve(this.msgs[i] as MsgOf<T>);
      }
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.msgWaiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.msgWaiters.splice(idx, 1);
        reject(new Error(`timeout waiting for ${type}; got: ${this.msgs.slice(-6).map((m) => m.t).join(',')}`));
      }, timeoutMs);
      this.msgWaiters.push({
        test,
        resolve: (m) => resolve(m as MsgOf<T>),
        reject,
        timer,
      });
    });
  }

  waitSnap(pred: (s: SnapshotData) => boolean, timeoutMs = 5000): Promise<SnapshotData> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.snapWaiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.snapWaiters.splice(idx, 1);
        const ls = this.lastSnap;
        reject(new Error(`timeout waiting for snapshot; last=${ls ? JSON.stringify({ t: ls.t, phase: ls.phase, p0: ls.players[0], p1: ls.players[1] }) : 'none'}`));
      }, timeoutMs);
      this.snapWaiters.push({ pred, resolve, reject, timer });
    });
  }

  hasType<T extends ServerMsg['t']>(type: T, fromIndex = 0): boolean {
    return this.msgs.slice(fromIndex).some((m) => m.t === type);
  }

  close(): void {
    for (const w of this.msgWaiters) clearTimeout(w.timer);
    for (const w of this.snapWaiters) clearTimeout(w.timer);
    this.msgWaiters = [];
    this.snapWaiters = [];
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }

  terminate(): void {
    this.close();
    try {
      this.ws.terminate();
    } catch {
      // ignore
    }
  }
}

async function openClient(url: string): Promise<Client> {
  const c = await Client.open(url);
  c.bind();
  return c;
}

let server: ServerHandle;
let wsUrl = '';
let httpBase = '';

test.before(async () => {
  server = await startServer({ port: 0, dataFile: null, e2e: true, quiet: true });
  wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  httpBase = `http://127.0.0.1:${server.port}`;
});

test.after(async () => {
  await server.close();
});

function validSoloSummary(): any {
  const s = {
    kills: 120,
    level: 8,
    time: 90,
    hp: 80,
    victory: true,
    killScore: 4200,
    levelScore: 320,
    hpScore: 160,
    timeScore: 720,
    clearScore: 500,
    mode: 'solo',
    score: 0,
  };
  s.score = s.killScore + s.levelScore + s.hpScore + s.timeScore + s.clearScore;
  return s;
}

test('完整双人联机流程：建房→准备→走位→双人选卡→断线托管与重连→倒地救援→通关上榜→再来一局→离开', async () => {
  const A = await openClient(wsUrl);
  const B = await openClient(wsUrl);
  const C = await openClient(wsUrl);
  let A2: Client | null = null;
  try {
    A.send({ t: 'create', name: '阿青' });
    const wa = await A.waitType('welcome');
    assert.ok(wa.token.length >= 16);
    const ra = await A.waitType('room');
    const code = ra.room.code;
    assert.match(code, /^\d{4}$/);
    assert.equal(ra.room.you, 0);
    assert.equal(ra.room.phase, 'lobby');
    assert.equal(ra.room.isPublic, false);

    B.send({ t: 'join', code, name: '小白' });
    await B.waitType('welcome');
    const rb = await B.waitType('room');
    assert.equal(rb.room.you, 1);
    assert.equal(rb.room.players[0]?.name, '阿青');
    assert.equal(rb.room.players[1]?.name, '小白');
    await A.waitType('room', (m) => m.room.players[1]?.name === '小白');

    // 第三人进满房被拒绝
    C.send({ t: 'join', code, name: '路人' });
    await C.waitType('welcome');
    const ce = await C.waitType('error');
    assert.match(ce.message, /已满|位置/);

    // 单人准备不开局，双方准备才自动开局
    B.send({ t: 'ready', ready: true });
    await A.waitType('room', (m) => !!m.room.players[1]?.ready);
    await sleep(120);
    assert.equal(A.hasType('start'), false);
    A.send({ t: 'ready', ready: true });
    const sa = await A.waitType('start');
    const sb = await B.waitType('start');
    assert.equal(sa.matchId, sb.matchId);
    // 联机场地已放大到与单人大地图同尺寸，两端靠镜头跟随
    assert.equal(sa.arenaW, 1440);
    assert.equal(sa.arenaH, 2560);
    assert.equal(sa.arenaW, COOP.ARENA_W);
    assert.equal(sa.arenaH, COOP.ARENA_H);
    assert.deepEqual(sa.names, ['阿青', '小白']);
    const snap0 = await A.waitSnap(() => true);
    assert.equal(snap0.players.length, 2);
    assert.ok(snap0.players[0].x < 0 && snap0.players[1].x > 0);

    // A 向右移动，B 同步看到 A 移动而自己不动
    const x0 = snap0.players[0].x;
    const bx0 = snap0.players[1].x;
    A.send({ t: 'input', seq: 1, mx: 1, my: 0 });
    const movedA = await B.waitSnap((s) => s.players[0].x > x0 + 45);
    assert.ok(Math.abs(movedA.players[1].x - bx0) < 10);
    A.send({ t: 'input', seq: 2, mx: 0, my: 0 });

    // B 向上移动，A 保持不动
    const by0 = movedA.players[1].y;
    B.send({ t: 'input', seq: 1, mx: 0, my: 1 });
    const movedB = await A.waitSnap((s) => s.players[1].y > by0 + 40);
    assert.ok(Math.abs(movedB.players[0].y - movedA.players[0].y) < 10);
    B.send({ t: 'input', seq: 2, mx: 0, my: 0 });

    // 团队升级：双人各自收到 3 选 1，重置次数独立，都选完才继续
    A.send({ t: 'debug', op: 'xp', value: 160 });
    const ca = await A.waitType('choices', (m) => m.pending > 0 && m.choices.length === 3);
    const cb = await B.waitType('choices', (m) => m.pending > 0 && m.choices.length === 3);
    assert.equal(cb.rerolls, 2);
    A.send({ t: 'reroll' });
    const caRe = await A.waitType('choices', (m) => m.rerolls === ca.rerolls - 1);
    await sleep(100);
    assert.ok(B.msgs.filter((m) => m.t === 'choices').every((m) => m.t !== 'choices' || m.rerolls === 2));

    let pendA = caRe.pending;
    while (pendA > 0) {
      A.send({ t: 'choose', index: 0 });
      pendA--;
      const next = await A.waitType('choices', (m) => m.pending === pendA);
      if (pendA === 0) assert.equal(next.waiting, true);
    }
    await sleep(140);
    assert.equal(A.hasType('play'), false);
    assert.equal(B.hasType('play'), false);

    let pendB = cb.pending;
    while (pendB > 0) {
      B.send({ t: 'choose', index: 0 });
      pendB--;
      await B.waitType('choices', (m) => m.pending === pendB);
    }
    await A.waitType('play');
    await B.waitType('play');
    const resumed = await A.waitSnap((s) => s.phase === 0 && s.players[0].level > 1);
    assert.equal(resumed.players[0].level, resumed.players[1].level);

    // 断线：AI 接管、席位保留；用 token 重连恢复控制
    const aToken = A.token;
    A.terminate();
    const droppedRoom = await B.waitType('room', (m) => !!m.room.players[0] && !m.room.players[0].connected && m.room.players[0].ai);
    assert.equal(droppedRoom.room.players[0]?.name, '阿青');
    const snapAi = await B.waitSnap((s) => s.players[0].ai === true);
    const aiPos = { x: snapAi.players[0].x, y: snapAi.players[0].y };
    const aiMoved = await B.waitSnap((s) => Math.hypot(s.players[0].x - aiPos.x, s.players[0].y - aiPos.y) > 12, 3000);
    assert.equal(aiMoved.players[0].ai, true);

    A2 = await openClient(wsUrl);
    A2.send({ t: 'hello', token: aToken, name: '阿青' });
    const rw = await A2.waitType('welcome');
    assert.equal(rw.token, aToken);
    const rRe = await A2.waitType('room');
    assert.equal(rRe.room.you, 0);
    assert.equal(rRe.room.phase, 'playing');
    assert.equal(rRe.room.players[0]?.connected, true);
    const rs = await A2.waitType('start');
    assert.equal(rs.seed, sa.seed);
    const snapBack = await A2.waitSnap(() => true);
    assert.equal(snapBack.players[0].ai, false);
    await B.waitType('room', (m) => !!m.room.players[0]?.connected && !m.room.players[0]?.ai);

    // 重连后控制恢复
    const xb = snapBack.players[0].x;
    A2.send({ t: 'input', seq: 10, mx: -1, my: 0 });
    await B.waitSnap((s) => s.players[0].x < xb - 35);
    A2.send({ t: 'input', seq: 11, mx: 0, my: 0 });

    // 把两人移动到中央靠拢（以便触发近身救援）
    for (let step = 0; step < 45; step++) {
      const s = A2.lastSnap;
      if (!s) break;
      const p0 = s.players[0];
      const p1 = s.players[1];
      const d0 = Math.hypot(p0.x, p0.y);
      const d1 = Math.hypot(p1.x, p1.y);
      if (d0 < 22 && d1 < 22) break;
      A2.send({ t: 'input', seq: 30 + step, mx: d0 > 22 ? -p0.x / d0 : 0, my: d0 > 22 ? -p0.y / d0 : 0 });
      B.send({ t: 'input', seq: 30 + step, mx: d1 > 22 ? -p1.x / d1 : 0, my: d1 > 22 ? -p1.y / d1 : 0 });
      await sleep(65);
    }
    A2.send({ t: 'input', seq: 90, mx: 0, my: 0 });
    B.send({ t: 'input', seq: 90, mx: 0, my: 0 });
    const together = await B.waitSnap((s) => Math.hypot(s.players[0].x - s.players[1].x, s.players[0].y - s.players[1].y) < 70, 5000);
    assert.ok(together.players[0].ai === false);

    // 0 号倒地，1 号原地救援成功
    B.send({ t: 'debug', op: 'heal', slot: 1 });
    A2.send({ t: 'debug', op: 'hurt', slot: 0, value: 9999 });
    await A2.waitType('ev', (m) => m.events.some((e) => e.type === 'down' && e.slot === 0));
    const downedSnap = await B.waitSnap((s) => s.players[0].downed === true);
    assert.equal(downedSnap.players[0].eliminated, false);
    assert.equal(downedSnap.phase, 0);
    const revivedSnap = await B.waitSnap((s) => s.players[0].downed === false && s.players[0].hp > 30, 7000);
    const expectHp = Math.round(revivedSnap.players[0].maxHp * 0.45);
    // 取舍卡「狂战回路」会持续掉血，留 2 点容差
    assert.ok(revivedSnap.players[0].hp >= expectHp - 2 && revivedSnap.players[0].hp <= expectHp + 3, `hp=${revivedSnap.players[0].hp} max=${revivedSnap.players[0].maxHp}`);
    assert.ok(B.msgs.some((m) => m.t === 'ev' && m.events.some((e) => e.type === 'revive' && e.slot === 0)));

    // 快进到 90 秒 → 双方同时结算胜利，成绩自动进入双人榜
    A2.send({ t: 'debug', op: 'time', value: 89.95 });
    const oa = await A2.waitType('over', undefined, 6000);
    const ob = await B.waitType('over', undefined, 6000);
    assert.equal(oa.summary.victory, true);
    assert.equal(oa.summary.mode, 'coop');
    assert.equal(ob.summary.score, oa.summary.score);
    assert.ok(oa.rank >= 1);
    assert.equal(oa.players.length, 2);

    const board = await (await fetch(`${httpBase}/api/leaderboard?tab=coop&limit=10`)).json();
    assert.equal(board.ok, true);
    const row = board.entries.find((e: any) => e.mode === 'coop' && e.name.includes('阿青'));
    assert.ok(row, 'coop entry missing');
    assert.equal(row.verified, true);
    assert.deepEqual(row.partners, ['阿青', '小白']);

    // 再来一局：A 先点准备不立刻开局，B 也准备后新开一局（seed 变化、状态重置）
    const startCountBefore = A2.msgs.filter((m) => m.t === 'start').length;
    A2.send({ t: 'ready', ready: true });
    await B.waitType('room', (m) => m.room.phase === 'over' && !!m.room.players[0]?.ready);
    await sleep(150);
    assert.equal(A2.msgs.filter((m) => m.t === 'start').length, startCountBefore);
    B.send({ t: 'ready', ready: true });
    const sa2 = await A2.waitType('start');
    const sb2 = await B.waitType('start');
    assert.notEqual(sa2.matchId, sa.matchId);
    assert.equal(sa2.seed, sb2.seed);
    await A2.waitSnap((s) => s.t < 2 && s.players[0].hp === 100 && s.players[1].hp === 100);

    // A 主动退出：席位转为电脑搭档，B 的对局不受影响
    A2.send({ t: 'leave' });
    const leftRoom = await B.waitType('room', (m) => !!m.room.players[0]?.bot && m.room.players[0]?.name === '电脑搭档');
    assert.equal(leftRoom.room.phase, 'playing');
    const botSnap = await B.waitSnap((s) => s.players[0].ai === true);
    assert.equal(botSnap.players[0].eliminated, false);

    // B 也退出 -> 房间销毁
    B.send({ t: 'leave' });
    await sleep(160);
    const gone = await fetch(`${httpBase}/api/rooms/${code}`);
    assert.equal(gone.status, 404);
  } finally {
    A.close();
    A2?.close();
    B.close();
    C.close();
  }
});

test('快速匹配自动开局、错误房间码与对局中途补位', async () => {
  const E = await openClient(wsUrl);
  const F = await openClient(wsUrl);
  const G = await openClient(wsUrl);
  try {
    E.send({ t: 'join', code: '12', name: '偏码' });
    const bad = await E.waitType('error');
    assert.equal(bad.code, 'BAD_CODE');

    E.send({ t: 'join', code: '9876', name: '偏码' });
    const nf = await E.waitType('error');
    assert.equal(nf.code, 'ROOM_NOT_FOUND');

    E.send({ t: 'quick', name: '路人甲' });
    const r1 = await E.waitType('room');
    assert.equal(r1.room.isPublic, true);
    assert.equal(r1.room.phase, 'lobby');

    F.send({ t: 'quick', name: '路人乙' });
    const s1 = await E.waitType('start');
    const s2 = await F.waitType('start');
    assert.equal(s1.matchId, s2.matchId);

    // E 退出由电脑接管，G 用房号中途补位接管电脑位
    E.send({ t: 'leave' });
    const rDrop = await F.waitType('room', (m) => !!m.room.players[0]?.bot);
    assert.equal(rDrop.room.players[0]?.name, '电脑搭档');
    const roomCode = rDrop.room.code;

    G.send({ t: 'join', code: roomCode, name: '补位者' });
    const rIn = await G.waitType('room');
    assert.equal(rIn.room.you, 0);
    assert.equal(rIn.room.phase, 'playing');
    const gStart = await G.waitType('start');
    assert.equal(gStart.seed, s1.seed);
    const gSnap = await G.waitSnap(() => true);
    assert.equal(gSnap.players[0].ai, false);
    await F.waitType('room', (m) => m.room.players[0]?.name === '补位者' && m.room.players[0]?.connected === true);
  } finally {
    E.close();
    F.close();
    G.close();
  }
});

test('HTTP 健康检查、单人成绩校验/上榜，以及非 e2e 模式的提交限频', async () => {
  const healthRes = await fetch(`${httpBase}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('access-control-allow-origin'), '*');
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.tickRate, 30);

  const summary = validSoloSummary();
  const post = (base: string, body: unknown): Promise<Response> =>
    fetch(`${base}/api/scores`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  // 篡改总分被拒（且不占限频额度）
  const bad = await post(httpBase, { name: '作弊者', summary: { ...summary, score: summary.score + 100 } });
  assert.equal(bad.status, 400);
  const badJson = await bad.json();
  assert.equal(badJson.ok, false);

  const good = await post(httpBase, { name: '单人王', summary });
  assert.equal(good.status, 200);
  const gj = await good.json();
  assert.equal(gj.ok, true);
  assert.ok(gj.rank >= 1);

  const week = await (await fetch(`${httpBase}/api/leaderboard?tab=week&limit=10`)).json();
  assert.ok(week.entries.some((e: any) => e.name === '单人王' && e.score === summary.score && e.mode === 'solo'));
  const all = await (await fetch(`${httpBase}/api/leaderboard?tab=all&limit=10`)).json();
  assert.ok(all.entries.find((e: any) => e.name === '单人王'));

  const malformed = await fetch(`${httpBase}/api/scores`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
  assert.equal(malformed.status, 400);

  // 单独启动一个非 e2e 服务验证 2.5 秒限频
  const rl = await startServer({ port: 0, dataFile: null, quiet: true });
  try {
    const base = `http://127.0.0.1:${rl.port}`;
    const first = await post(base, { name: '限频测试', summary });
    assert.equal(first.status, 200);
    const second = await post(base, { name: '限频测试', summary });
    assert.equal(second.status, 429);
  } finally {
    await rl.close();
  }
});

test('结算后队友离开：已准备再战的玩家自动带电脑搭档开新局', async () => {
  const H = await openClient(wsUrl);
  const I = await openClient(wsUrl);
  try {
    H.send({ t: 'create', name: '留守者' });
    const r = await H.waitType('room');
    I.send({ t: 'join', code: r.room.code, name: '先走一步' });
    await I.waitType('room');
    await H.waitType('room', (m) => !!m.room.players[1]);
    H.send({ t: 'ready', ready: true });
    I.send({ t: 'ready', ready: true });
    await H.waitType('start');
    await I.waitType('start');
    await H.waitSnap(() => true);

    H.send({ t: 'debug', op: 'time', value: 89.95 });
    const overH = await H.waitType('over', undefined, 6000);
    await I.waitType('over', undefined, 6000);
    assert.equal(overH.summary.mode, 'coop');

    // H 点再来一局，I 直接离开 → H 应立刻与电脑搭档开新局
    H.send({ t: 'ready', ready: true });
    await sleep(120);
    I.send({ t: 'leave' });
    const startNew = await H.waitType('start', undefined, 5000);
    assert.deepEqual(startNew.names, ['留守者', '电脑搭档']);
    const snap = await H.waitSnap(() => true);
    // 0 号位是留守的人类玩家，1 号位由电脑搭档补位
    assert.equal(snap.players[0].ai, false);
    assert.equal(snap.players[1].ai, true);
  } finally {
    H.close();
    I.close();
  }
});

test('结算页队友断线超过保留期：已准备再战的玩家自动带电脑搭档开新局', async () => {
  const J = await openClient(wsUrl);
  const K = await openClient(wsUrl);
  try {
    J.send({ t: 'create', name: '留守者' });
    const r = await J.waitType('room');
    K.send({ t: 'join', code: r.room.code, name: '断线者' });
    await K.waitType('room');
    await J.waitType('room', (m) => !!m.room.players[1]);
    J.send({ t: 'ready', ready: true });
    K.send({ t: 'ready', ready: true });
    await J.waitType('start');
    await K.waitType('start');
    await J.waitSnap(() => true);

    J.send({ t: 'debug', op: 'time', value: 89.95 });
    const overJ = await J.waitType('over', undefined, 6000);
    await K.waitType('over', undefined, 6000);
    assert.equal(overJ.summary.mode, 'coop');

    // J 点再来一局；K 直接断线（不是 leave）。把断线时间拨到保留期之外，清理后应自动开新局
    J.send({ t: 'ready', ready: true });
    await sleep(120);
    K.terminate();
    await sleep(150);

    const room = server.rooms.rooms.get(r.room.code) as any;
    assert.ok(room, 'room missing');
    room.slots[1].disconnectAt = Date.now() - 61_000;
    room.checkExpirations();

    const startNew = await J.waitType('start', undefined, 5000);
    assert.deepEqual(startNew.names, ['留守者', '电脑搭档']);
  } finally {
    J.close();
    K.close();
  }
});

test('无尽房：建房/加入/开局都带 endless，90 秒后不结算，且不入双人榜', async () => {
  const A = await openClient(wsUrl);
  const B = await openClient(wsUrl);
  try {
    A.send({ t: 'create', name: '甲', endless: true });
    await A.waitType('welcome');
    const ra = await A.waitType('room');
    assert.equal(ra.room.endless, true);
    const code = ra.room.code;

    B.send({ t: 'join', code, name: '乙' });
    await B.waitType('welcome');
    const rb = await B.waitType('room');
    assert.equal(rb.room.endless, true);
    assert.equal(rb.room.players[0]?.name, '甲');

    B.send({ t: 'ready', ready: true });
    await A.waitType('room', (m) => !!m.room.players[1]?.ready);
    A.send({ t: 'ready', ready: true });
    const sa = await A.waitType('start');
    assert.equal(sa.endless, true);

    const room = server.rooms.rooms.get(code);
    assert.ok(room, 'room missing');
    assert.equal(room!.endless, true);
    assert.equal(room!.sim.mode, 'endless');
    assert.equal(room!.sim.endless, true);
    assert.ok(room!.sim.duration > 90, '无尽房时长应超过 90 秒');

    // 拨到 95 秒：限时房此时早已结算，无尽房应仍在进行
    room!.sim.t = 95;
    const snap = await A.waitSnap((s) => s.t > 95);
    assert.notEqual(snap.phase, 2, '无尽房 95 秒不应结算');
    assert.equal(room!.phase, 'playing');
  } finally {
    A.terminate();
    B.terminate();
  }
});

test('1v1 决斗房：建房→加入→开局，场地为单屏 720×1280，快照带 duel 字段且不含幻影对手', async () => {
  const A = await openClient(wsUrl);
  const B = await openClient(wsUrl);
  try {
    A.send({ t: 'create', name: '甲', duel: true });
    const wa = await A.waitType('welcome');
    assert.ok(wa.token.length >= 16);
    const ra = await A.waitType('room');
    assert.equal(ra.room.duel, true);
    assert.equal(ra.room.isPublic, false);
    const code = ra.room.code;
    B.send({ t: 'join', code, name: '乙' });
    await B.waitType('welcome');
    const rb = await B.waitType('room');
    assert.equal(rb.room.duel, true);
    assert.equal(rb.room.you, 1);
    await A.waitType('room', (m) => m.room.players[1]?.name === '乙');

    A.send({ t: 'ready', ready: true });
    B.send({ t: 'ready', ready: true });
    const sa = await A.waitType('start');
    const sb = await B.waitType('start');
    assert.equal(sa.duel, true);
    assert.equal(sb.duel, true);
    assert.equal(sa.arenaW, 720);
    assert.equal(sa.arenaH, 1280);
    assert.deepEqual(sa.names, ['甲', '乙']);
    const snap = await A.waitSnap((s) => s.duel.round >= 1 && s.t > 0);
    assert.equal(snap.players.length, 2);
    assert.equal(snap.duel.score0, 0);
    assert.equal(snap.duel.score1, 0);
    assert.equal(snap.enemies.some((e) => e.kind === 'duelist'), false);
    assert.ok(snap.players[0].x < 0 && snap.players[1].x > 0);
    // 输入能同步到另一边
    const x0 = snap.players[0].x;
    A.send({ t: 'input', seq: 1, mx: 0, my: 1 });
    const moved = await B.waitSnap((s) => s.players[0].y > 40);
    assert.ok(Math.abs(moved.players[0].x - x0) < 40);
  } finally {
    A.terminate();
    B.terminate();
  }
});

test('1v1 决斗快速匹配：只和决斗房配对，普通玩家不会被拉进决斗房', async () => {
  const A = await openClient(wsUrl);
  const B = await openClient(wsUrl);
  const C = await openClient(wsUrl);
  try {
    A.send({ t: 'quick', name: '甲', duel: true });
    await A.waitType('welcome');
    const ra = await A.waitType('room');
    assert.equal(ra.room.duel, true);
    assert.equal(ra.room.isPublic, true);
    B.send({ t: 'quick', name: '乙', duel: true });
    await B.waitType('welcome');
    const rb = await B.waitType('room');
    assert.equal(rb.room.code, ra.room.code, '两个决斗玩家应进同一间房');
    assert.equal(rb.room.duel, true);
    assert.equal(rb.room.you, 1);

    C.send({ t: 'quick', name: '丙' });
    await C.waitType('welcome');
    const rc = await C.waitType('room');
    assert.notEqual(rc.room.code, ra.room.code);
    assert.equal(rc.room.duel, false);
    // 决斗房已满，普通玩家也进不去
    assert.equal(rc.room.players.length <= 2, true);
  } finally {
    A.terminate();
    B.terminate();
    C.terminate();
  }
});

test('1v1 决斗结算：over 带 duel 模式与三局两胜结果，败者 victory=false，且不写入排行榜', async () => {
  const A = await openClient(wsUrl);
  const B = await openClient(wsUrl);
  try {
    A.send({ t: 'create', name: '甲', duel: true });
    await A.waitType('welcome');
    const ra = await A.waitType('room');
    const code = ra.room.code;
    B.send({ t: 'join', code, name: '乙' });
    await B.waitType('welcome');
    await B.waitType('room');
    A.send({ t: 'ready', ready: true });
    B.send({ t: 'ready', ready: true });
    await A.waitType('start');
    const room = server.rooms.rooms.get(code);
    assert.ok(room, 'room missing');
    assert.equal(room!.sim.duel, true);
    const boardBefore = (await (await fetch(`${httpBase}/api/leaderboard?tab=coop`)).json()) as { entries: unknown[] };

    // 比分拨到 1:0，再让 1 号被 0 号击倒 → 2:0 结束整场
    room!.sim.score[0] = 1;
    for (let i = 0; i < 400; i++) {
      if (room!.sim.phase === 'playing') {
        const g = room!.sim.enemies.find((e) => e.ghost === 1);
        if (g) {
          room!.sim.players[1].hp = 1;
          room!.sim.players[1].invuln = 0;
          room!.sim.hit(g, 999, 'pulse', 0, 0, 0, 0);
          break;
        }
      } else if (room!.sim.phase === 'levelup') {
        room!.sim.autoPick(0);
        room!.sim.autoPick(1);
      }
      await sleep(10);
    }
    const over = await A.waitType('over', undefined, 8000);
    const overB = await B.waitType('over', undefined, 8000);
    assert.equal(over.mode, 'duel');
    assert.equal(overB.mode, 'duel');
    assert.deepEqual(over.duelScore, [2, 0]);
    assert.deepEqual(overB.duelScore, [2, 0]);
    assert.equal(over.rank, 0, '决斗不计名次');
    assert.equal(over.summary.mode, 'duel');
    assert.equal(over.players[0].victory, true);
    assert.equal(over.players[1].victory, false);
    assert.ok(over.players[0].level >= 1 && over.players[1].level >= 1);
    const boardAfter = (await (await fetch(`${httpBase}/api/leaderboard?tab=coop`)).json()) as { entries: unknown[] };
    assert.equal(boardAfter.entries.length, boardBefore.entries.length, '决斗不应写入排行榜');
  } finally {
    A.terminate();
    B.terminate();
  }
});
