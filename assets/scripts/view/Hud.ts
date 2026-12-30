import { Graphics, Label, LabelOutline, Node, UIOpacity } from 'cc';
import { COOP } from '../core/index';
import type { Sim } from '../core/index';
import { buttonNode, graphicsNode, hexColor, labelNode, roundRect, shade, strokeRound, uiNode } from './kit';
import type { ButtonRefs } from './kit';
import { COLOR, JOY_KNOB, JOY_RADIUS } from './theme';
import { HUD_EXIT_Y_OFFSET, hudExitRect, hitRect } from './uiLayout';

const STRIP_H = 104;
const HP_CX = -232;
const HP_CY_OFF = 36;
const XP_X0 = -262;
const XP_W = 606;
const XP_CY_OFF = 80;

export class Hud {
  readonly root: Node;

  private top: number;
  private visW: number;
  private visH: number;
  private hpG: Graphics;
  private xpG: Graphics;
  private flashG: Graphics;
  private joyG: Graphics;
  private mateG: Graphics;
  private mateText: Label;
  private duelPill: Node;
  private duelScore: Label;
  private exitBtn: ButtonRefs;
  private netTag: Label;
  private netTagText = '';
  private timer: Label;
  private score: Label;
  private hpText: Label;
  private lvText: Label;
  private shieldText: Label;
  private alertLabel: Label;
  private alertOp: UIOpacity;
  private alertLife = 0;
  private hint: Label;
  private hintOp: UIOpacity;
  private timeT = 0;
  private flashT = 0;
  private flashCol = COLOR.danger;
  private flashDrawn = false;
  private joyOn = false;
  private joyX = 0;
  private joyY = 0;
  private joyKx = 0;
  private joyKy = 0;
  private joyDrawn = false;
  private lastHp = -1;
  private lastMax = -1;
  private lastSec = -1;
  private lastScore = -1;
  private lastXp = -1;
  private lastLv = -1;
  private lastShield = '?';
  private lastMateKey = '';
  private hintText = '按住屏幕拖动移动，武器会自动开火';

  // topInset：顶部安全区（设计稿单位），TapTap 容器里给胶囊菜单/状态栏让位；普通浏览器为 0
  constructor(parent: Node, visW: number, visH: number, onExit?: () => void, topInset = 0) {
    this.visW = visW;
    this.visH = visH;
    this.top = visH / 2 - Math.max(0, topInset);
    this.root = uiNode('hud', parent);

    // 屏幕暗角：四周压暗，让视线聚焦到中间的战斗区域
    const vig = graphicsNode('vignette', this.root);
    for (let k = 0; k < 8; k++) {
      const a = 0.13 - k * 0.013;
      vig.fillColor = hexColor('#02040a', a);
      vig.rect(-visW / 2, visH / 2 - (k + 1) * 20, visW, 20);
      vig.fill();
      vig.rect(-visW / 2, -visH / 2 + k * 20, visW, 20);
      vig.fill();
      vig.rect(-visW / 2 + k * 20, -visH / 2, 20, visH);
      vig.fill();
      vig.rect(visW / 2 - (k + 1) * 20, -visH / 2, 20, visH);
      vig.fill();
    }

    const top = this.top;
    const barsG = graphicsNode('bars', this.root);
    // 顶栏：深色渐变 + 底部压暗过渡 + 亮色发丝线；底板一直铺到屏幕最上沿（安全区留白也是深色）
    barsG.fillColor = hexColor('#060b1a', 0.82);
    barsG.rect(-visW / 2, top - STRIP_H, visW, STRIP_H + Math.max(0, visH / 2 - top));
    barsG.fill();
    for (let k = 0; k < 4; k++) {
      barsG.fillColor = hexColor('#040814', 0.1 + k * 0.05);
      barsG.rect(-visW / 2, top - STRIP_H - (k + 1) * 6, visW, 6);
      barsG.fill();
    }
    barsG.fillColor = hexColor(COLOR.accent, 0.08);
    barsG.rect(-visW / 2, top - 4, visW, 4);
    barsG.fill();
    barsG.lineWidth = 2;
    barsG.strokeColor = hexColor(COLOR.accent, 0.45);
    barsG.moveTo(-visW / 2, top - STRIP_H);
    barsG.lineTo(visW / 2, top - STRIP_H);
    barsG.stroke();

    // 计时 / 分数 / 等级 的胶囊底板
    const chips = graphicsNode('chips', this.root);
    roundRect(chips, 0, top - HP_CY_OFF, 230, 54, 27, hexColor('#0a1430', 0.9));
    strokeRound(chips, 0, top - HP_CY_OFF, 230, 54, 27, COLOR.line, 2, 0.85);
    roundRect(chips, 245, top - HP_CY_OFF, 210, 54, 27, hexColor('#0a1430', 0.9));
    strokeRound(chips, 245, top - HP_CY_OFF, 210, 54, 27, COLOR.line, 2, 0.85);
    chips.fillColor = hexColor('#0a1430', 0.95);
    chips.circle(-306, top - XP_CY_OFF, 27);
    chips.fill();
    strokeRound(chips, -306, top - XP_CY_OFF, 54, 54, 27, COLOR.xp, 2, 0.8);

    this.hpG = graphicsNode('hp', this.root);
    this.xpG = graphicsNode('xp', this.root);
    this.flashG = graphicsNode('flash', this.root);

    this.timer = labelNode('timer', this.root, '01:30', 44, COLOR.text, { bold: true, width: 300 });
    this.timer.node.setPosition(0, top - HP_CY_OFF, 0);

    this.score = labelNode('score', this.root, '分数 0', 28, COLOR.text, { bold: true, width: 190, align: 'right' });
    this.score.node.setPosition(245, top - HP_CY_OFF, 0);

    this.hpText = labelNode('hpText', this.root, '', 20, COLOR.text, { bold: true, width: 190 });
    this.hpText.node.setPosition(HP_CX, top - HP_CY_OFF, 0);

    this.lvText = labelNode('lv', this.root, 'Lv.1', 22, COLOR.xp, { bold: true, width: 80, align: 'left' });
    this.lvText.node.setPosition(-306, top - XP_CY_OFF, 0);

    this.shieldText = labelNode('shield', this.root, '', 20, COLOR.shield, { bold: true, width: 230, align: 'left' });
    this.shieldText.node.setPosition(-240, top - 122, 0);

    // 合作模式右侧队友状态条
    this.mateText = labelNode('mateText', this.root, '', 18, COLOR.text, { bold: true, width: 230 });
    this.mateText.node.setPosition(visW / 2 - 128, top - 116, 0);
    this.mateG = graphicsNode('mateBar', this.root);

    // 1v1 决斗记分板：你 x : y 对手 · 第 n 回合
    this.duelPill = uiNode('duelPill', this.root, 420, 44);
    // 放在退出按钮与对手状态条下方，避免互相遮挡
    this.duelPill.setPosition(0, top - 176, 0);
    const dg = this.duelPill.addComponent(Graphics);
    roundRect(dg, 0, 0, 420, 44, 22, hexColor('#160a1c', 0.9));
    strokeRound(dg, 0, 0, 420, 44, 22, COLOR.danger, 2, 0.9);
    this.duelScore = labelNode('duelScore', this.duelPill, '', 24, COLOR.text, { bold: true, width: 400 });
    this.duelPill.active = false;

    this.exitBtn = buttonNode(this.root, 'hudExit', { x: 0, y: top + HUD_EXIT_Y_OFFSET, w: 92, h: 44 }, '退出', 20, COLOR.panel, COLOR.dim, () => onExit?.(), COLOR.line);

    this.netTag = labelNode('netTag', this.root, '', 20, COLOR.dim, { width: 300, align: 'left' });
    this.netTag.node.setPosition(-visW / 2 + 170, -visH / 2 + 44, 0);

    this.alertLabel = labelNode('alert', this.root, '', 46, COLOR.gold, { bold: true, width: 620 });
    // 让出顶部记分条的位置，避免回合提示压住“你 x : y 对手”
    this.alertLabel.node.setPosition(0, top - 250, 0);
    const outline = this.alertLabel.node.addComponent(LabelOutline);
    outline.color = hexColor('#04101f');
    outline.width = 6;
    this.alertOp = this.alertLabel.node.addComponent(UIOpacity);
    this.alertOp.opacity = 0;

    this.hint = labelNode('hint', this.root, this.hintText, 28, COLOR.dim, { width: 620 });
    this.hint.node.setPosition(0, -visH / 2 + 150, 0);
    this.hintOp = this.hint.node.addComponent(UIOpacity);

    this.joyG = graphicsNode('joy', this.root);
  }

  reset(): void {
    this.lastHp = -1;
    this.lastMax = -1;
    this.lastSec = -1;
    this.lastScore = -1;
    this.lastXp = -1;
    this.lastLv = -1;
    this.lastShield = '?';
    this.lastMateKey = '';
    this.timeT = 0;
    this.alertLife = 0;
    this.alertOp.opacity = 0;
    this.alertLabel.string = '';
    this.flashT = 0;
    this.flashDrawn = true;
    this.flashG.clear();
    this.flashDrawn = false;
    this.joyOn = false;
    this.joyDrawn = true;
    this.joyG.clear();
    this.joyDrawn = false;
    this.hint.node.active = true;
    this.hintOp.opacity = 255;
    this.timer.string = '01:30';
    this.mateText.string = '';
    this.mateG.clear();
    this.duelPill.active = false;
    this.duelScore.string = '';
  }

  setHint(text: string): void {
    this.hintText = text;
    this.hint.string = text;
  }

  setNetTag(text: string): void {
    this.netTagText = text;
    this.netTag.string = text;
  }

  setExitVisible(v: boolean): void {
    this.exitBtn.node.active = v;
  }

  // 供摇杆触摸避让使用（UI 中心坐标系）
  isExitTouch(ux: number, uy: number): boolean {
    return hitRect(ux, uy, hudExitRect(this.top));
  }

  alert(text: string): void {
    this.alertLabel.string = text;
    this.alertLife = 1.6;
  }

  clearAlert(): void {
    this.alertLife = 0;
    this.alertOp.opacity = 0;
  }

  flash(kind: 'hurt' | 'block'): void {
    this.flashT = 0.3;
    this.flashCol = kind === 'block' ? COLOR.accent : COLOR.danger;
  }

  setJoy(on: boolean, ox: number, oy: number, kx: number, ky: number): void {
    this.joyOn = on;
    this.joyX = ox;
    this.joyY = oy;
    this.joyKx = kx;
    this.joyKy = ky;
  }

  update(sim: Sim, dt: number, localSlot = 0): void {
    const p = sim.players[localSlot] || sim.player;
    const top = this.top;
    const isCoop = sim.playerCount === 2;
    const isDuel = sim.duel;

    const hp = p.eliminated ? 0 : Math.max(0, Math.ceil(p.hp));
    const max = p.maxHp;
    if (hp !== this.lastHp || max !== this.lastMax) {
      this.lastHp = hp;
      this.lastMax = max;
      this.hpText.string = p.downed ? `倒地 ${Math.ceil(p.bleedOut)}s` : hp + '/' + max;
      this.drawHp(p.downed ? 0.08 : hp / max);
    }

    const left = Math.max(0, Math.ceil(sim.clock));
    const mm = Math.floor(left / 60);
    const ss = left % 60;
    const clockText = (sim.endless ? '无尽 ' : '') + (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
    if (clockText !== this.timer.string) {
      this.lastSec = left;
      this.timer.string = clockText;
      this.timer.color = hexColor(sim.endless ? COLOR.accent : left <= 10 ? COLOR.danger : COLOR.text);
    }
    // 最后 10 秒：计时数字脉动放大，配合变红提示「只剩最后一刻」
    if (!sim.endless && left > 0 && left <= 10) {
      this.timeT += dt;
      const s = 1 + 0.07 * Math.max(0, Math.sin(this.timeT * 9));
      this.timer.node.setScale(s, s, 1);
    } else if (this.timer.node.scale.x !== 1) {
      this.timer.node.setScale(1, 1, 1);
    }

    const sc = sim.liveScore;
    if (sc !== this.lastScore) {
      this.lastScore = sc;
      this.score.string = '分数 ' + sc;
    }

    const qi = Math.round(Math.max(0, Math.min(1, p.xp / Math.max(1, p.xpNext))) * 400);
    if (qi !== this.lastXp) {
      this.lastXp = qi;
      this.drawXp(qi / 400);
    }
    if (p.level !== this.lastLv) {
      this.lastLv = p.level;
      this.lvText.string = 'Lv.' + p.level;
    }

    const phaseLv = p.passives.phase ?? 0;
    let shieldStr = '';
    let shieldCol = COLOR.shield;
    if (phaseLv > 0) {
      if (p.shieldTimer <= 0) {
        shieldStr = '相位护盾 就绪';
      } else {
        shieldStr = '相位护盾 ' + p.shieldTimer.toFixed(1) + 's';
        shieldCol = COLOR.dim;
      }
    }
    if (shieldStr !== this.lastShield) {
      this.lastShield = shieldStr;
      this.shieldText.string = shieldStr;
      this.shieldText.color = hexColor(shieldCol);
    }

    if (isCoop) {
      const mateSlot = localSlot === 0 ? 1 : 0;
      const q = sim.players[mateSlot];
      if (q) {
        const key = `${Math.round(q.hp)}|${q.maxHp}|${q.downed ? Math.ceil(q.bleedOut) : 0}|${q.eliminated}|${q.ai}|${Math.round(q.reviveProgress * 10)}`;
        if (key !== this.lastMateKey) {
          this.lastMateKey = key;
          let label = `${isDuel ? '对手' : '队友'} ${Math.ceil(q.hp)}/${q.maxHp}`;
          let frac = q.hp / q.maxHp;
          let col = isDuel ? COLOR.danger : COLOR.hp;
          if (q.eliminated) {
            label = '队友已出局';
            frac = 0;
            col = COLOR.dim;
          } else if (q.downed) {
            label = q.reviveProgress > 0.02 ? `救援队友 ${Math.round(q.reviveProgress * 100)}%` : `队友倒地 ${Math.ceil(q.bleedOut)}s`;
            frac = q.reviveProgress > 0.02 ? q.reviveProgress : Math.max(0, q.bleedOut / COOP.BLEED_OUT);
            col = q.reviveProgress > 0.02 ? COLOR.good : COLOR.danger;
          } else if (q.ai) {
            label = `${isDuel ? '对手' : '搭档'} ${Math.ceil(q.hp)} (AI)`;
          }
          this.mateText.string = label;
          this.mateText.color = hexColor(col === COLOR.dim ? COLOR.dim : COLOR.text);
          const g = this.mateG;
          g.clear();
          const cx = this.visW / 2 - 128;
          const cy = top - 140;
          roundRect(g, cx, cy, 224, 12, 6, hexColor('#16223f', 0.95));
          if (frac > 0) roundRect(g, cx - 110 + Math.max(8, 220 * frac) / 2, cy, Math.max(8, 220 * frac), 8, 4, hexColor(col));
        }
      }
      this.mateText.node.active = true;
      this.mateG.node.active = true;
      if (this.netTagText !== this.netTag.string) this.netTag.string = this.netTagText;
      this.netTag.node.active = this.netTagText.length > 0;
    } else {
      this.mateText.node.active = false;
      this.mateG.node.active = false;
      this.netTag.node.active = false;
    }

    // 决斗记分板：只在决斗模式显示
    if (isDuel) {
      const myScore = sim.score[localSlot] ?? 0;
      const hisScore = sim.score[localSlot === 0 ? 1 : 0] ?? 0;
      const text = sim.roundPhase === 'break'
        ? `第 ${sim.round} 回合 · 下一回合 ${Math.max(0, Math.ceil(sim.breakT))}`
        : `你 ${myScore} : ${hisScore} 对手 · 第 ${sim.round} 回合`;
      if (text !== this.duelScore.string) this.duelScore.string = text;
      if (!this.duelPill.active) this.duelPill.active = true;
    } else if (this.duelPill.active) {
      this.duelPill.active = false;
    }

    if (this.alertLife > 0) {
      this.alertLife -= dt;
      const k = Math.max(0, this.alertLife) / 1.6;
      this.alertOp.opacity = Math.round(255 * Math.min(1, k * 5));
      const pop = 1 + 0.22 * Math.max(0, (k - 0.82) * 5);
      this.alertLabel.node.setScale(pop, pop, 1);
    } else if (this.alertOp.opacity !== 0) {
      this.alertOp.opacity = 0;
    }

    if (sim.t < 6) {
      if (!this.hint.node.active) this.hint.node.active = true;
      this.hintOp.opacity = Math.round(255 * Math.max(0, Math.min(1, (6 - sim.t) / 1.2)));
    } else if (this.hint.node.active) {
      this.hint.node.active = false;
    }

    if (this.flashT > 0) {
      this.flashT -= dt;
      const a = Math.max(0, this.flashT / 0.3) * 0.22;
      this.flashG.clear();
      this.flashG.fillColor = hexColor(this.flashCol, a);
      this.flashG.rect(-this.visW / 2, -this.visH / 2, this.visW, this.visH);
      this.flashG.fill();
      this.flashDrawn = true;
    } else if (this.flashDrawn) {
      this.flashG.clear();
      this.flashDrawn = false;
    }

    if (this.joyOn) {
      const g = this.joyG;
      g.clear();
      // 外圈光晕 + 盘面
      g.fillColor = hexColor(COLOR.accent, 0.1);
      g.circle(this.joyX, this.joyY, JOY_RADIUS + 10);
      g.fill();
      g.fillColor = hexColor('#12224a', 0.5);
      g.circle(this.joyX, this.joyY, JOY_RADIUS);
      g.fill();
      g.lineWidth = 3;
      g.strokeColor = hexColor(COLOR.accent, 0.7);
      g.circle(this.joyX, this.joyY, JOY_RADIUS);
      g.stroke();
      g.lineWidth = 1.5;
      g.strokeColor = hexColor(COLOR.accent, 0.28);
      g.circle(this.joyX, this.joyY, JOY_RADIUS - 12);
      g.stroke();
      // 十字刻度
      g.strokeColor = hexColor(COLOR.accent, 0.3);
      g.moveTo(this.joyX - JOY_RADIUS + 6, this.joyY);
      g.lineTo(this.joyX - JOY_RADIUS + 18, this.joyY);
      g.moveTo(this.joyX + JOY_RADIUS - 18, this.joyY);
      g.lineTo(this.joyX + JOY_RADIUS - 6, this.joyY);
      g.moveTo(this.joyX, this.joyY - JOY_RADIUS + 6);
      g.lineTo(this.joyX, this.joyY - JOY_RADIUS + 18);
      g.moveTo(this.joyX, this.joyY + JOY_RADIUS - 18);
      g.lineTo(this.joyX, this.joyY + JOY_RADIUS - 6);
      g.stroke();
      // 摇杆头：深色底环 + 亮芯 + 高光
      const kx = this.joyX + this.joyKx * JOY_RADIUS;
      const ky = this.joyY + this.joyKy * JOY_RADIUS;
      g.fillColor = hexColor(shade(COLOR.accent, -0.45), 0.95);
      g.circle(kx, ky, JOY_KNOB);
      g.fill();
      g.fillColor = hexColor(COLOR.accent, 0.9);
      g.circle(kx, ky, JOY_KNOB - 6);
      g.fill();
      g.fillColor = hexColor(COLOR.gloss, 0.45);
      g.circle(kx - 5, ky + 6, 6);
      g.fill();
      this.joyDrawn = true;
    } else if (this.joyDrawn) {
      this.joyG.clear();
      this.joyDrawn = false;
    }
  }

  private drawHp(pct: number): void {
    const g = this.hpG;
    const cy = this.top - HP_CY_OFF;
    g.clear();
    roundRect(g, HP_CX, cy, 214, 26, 13, hexColor('#0a1430', 0.96), hexColor('#3a4f86', 0.9), 2);
    const k = Math.max(0, Math.min(1, pct));
    // 濒危警示：血量低于 1/4 时血条外圈泛红光
    if (k > 0 && k <= 0.25) {
      g.fillColor = hexColor(COLOR.hpLow, 0.16);
      g.circle(HP_CX, cy, 40);
      g.fill();
    }
    if (k > 0) {
      const w = Math.max(18, 204 * k);
      const col = k > 0.5 ? COLOR.hp : k > 0.25 ? COLOR.gold : COLOR.hpLow;
      roundRect(g, HP_CX - 102 + w / 2, cy, w, 18, 9, hexColor(shade(col, -0.3)));
      roundRect(g, HP_CX - 102 + w / 2, cy + 1, Math.max(10, w - 6), 10, 5, hexColor(col));
      roundRect(g, HP_CX - 102 + w / 2, cy + 4, Math.max(6, w - 18), 3, 2, hexColor(COLOR.gloss, 0.28));
    }
    // 四等分刻度：血条不再是一条光板
    g.lineWidth = 1;
    g.strokeColor = hexColor('#050a16', 0.55);
    for (let i = 1; i < 4; i++) {
      const x = HP_CX - 102 + (204 * i) / 4;
      g.moveTo(x, cy - 7);
      g.lineTo(x, cy + 7);
    }
    g.stroke();
  }

  private drawXp(pct: number): void {
    const g = this.xpG;
    const cy = this.top - XP_CY_OFF;
    g.clear();
    roundRect(g, XP_X0 + XP_W / 2, cy, XP_W, 12, 6, hexColor('#0a1430', 0.96), hexColor(COLOR.line, 0.7), 1);
    if (pct > 0) {
      const w = Math.max(10, (XP_W - 4) * pct);
      roundRect(g, XP_X0 + 2 + w / 2, cy, w, 8, 4, hexColor(shade(COLOR.xp, -0.25)));
      roundRect(g, XP_X0 + 2 + w / 2, cy + 1, Math.max(6, w - 4), 5, 2.5, hexColor(COLOR.xp));
      // 进度端点的小光点
      g.fillColor = hexColor(COLOR.xp, 0.35);
      g.circle(XP_X0 + 2 + w, cy, 9);
      g.fill();
    }
  }
}
