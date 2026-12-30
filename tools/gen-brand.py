# -*- coding: utf-8 -*-
"""生成主菜单品牌美术资产（零外部版权素材，全部本地程序化绘制）。
统一使用 L 遮罩绘制不透明形状再赋色，避免半透明逐段叠加产生梳齿/条纹伪影。
运行：python tools/gen-brand.py
"""
import json
import math
import os
import hashlib
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'assets', 'resources', 'brand')
os.makedirs(OUT, exist_ok=True)

FONT_HEI = r'C:\Windows\Fonts\simhei.ttf'
FONT_YAHEI_B = r'C:\Windows\Fonts\msyhbd.ttc'


def hex_rgba(h, a=255):
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def lerp(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


def tint_mask(mask, col):
    out = Image.new('RGBA', mask.size, col)
    if col[3] < 255:
        out.putalpha(mask.point(lambda v: int(v * col[3] / 255)))
    else:
        out.putalpha(mask)
    return out


def uuid_for(tag):
    h = hashlib.md5(('moike-brand:' + tag).encode('utf-8')).hexdigest()
    return f"{h[0:8]}-{h[8:12]}-4{h[13:16]}-8{h[17:20]}-{h[20:32]}"


def write_meta(key, _w, _h):
    path = os.path.join(OUT, key + '.png')
    im = Image.open(path)
    bbox = im.getbbox() or (0, 0, im.width, im.height)
    pad = 14
    tight = Image.new('RGBA', (bbox[2] - bbox[0] + pad * 2, bbox[3] - bbox[1] + pad * 2), (0, 0, 0, 0))
    tight.paste(im.crop(bbox), (pad, pad))
    tight.save(path)
    w, h = tight.size
    tx, ty = pad, pad
    tw, th = w - pad * 2, h - pad * 2
    ox = oy = 0.0
    uid = uuid_for(key)
    half = tw / 2
    halfh = th / 2
    meta = {
        "ver": "1.0.27",
        "importer": "image",
        "imported": True,
        "uuid": uid,
        "files": [".json", ".png"],
        "subMetas": {
            "6c48a": {
                "importer": "texture",
                "uuid": uid + "@6c48a",
                "displayName": key,
                "id": "6c48a",
                "name": "texture",
                "ver": "1.0.22",
                "imported": True,
                "files": [".json"],
                "subMetas": {},
                "userData": {
                    "wrapModeS": "clamp-to-edge",
                    "wrapModeT": "clamp-to-edge",
                    "minfilter": "linear",
                    "magfilter": "linear",
                    "mipfilter": "none",
                    "anisotropy": 0,
                    "isUuid": True,
                    "imageUuidOrDatabaseUri": uid,
                    "visible": False,
                },
            },
            "f9941": {
                "importer": "sprite-frame",
                "uuid": uid + "@f9941",
                "displayName": key,
                "id": "f9941",
                "name": "spriteFrame",
                "ver": "1.0.12",
                "imported": True,
                "files": [".json"],
                "subMetas": {},
                "userData": {
                    "trimType": "auto",
                    "trimThreshold": 1,
                    "rotated": False,
                    "offsetX": round(ox, 3),
                    "offsetY": round(oy, 3),
                    "trimX": tx,
                    "trimY": ty,
                    "width": tw,
                    "height": th,
                    "rawWidth": w,
                    "rawHeight": h,
                    "borderTop": 0,
                    "borderBottom": 0,
                    "borderLeft": 0,
                    "borderRight": 0,
                    "isUuid": True,
                    "imageUuidOrDatabaseUri": uid + "@6c48a",
                    "atlasUuid": "",
                    "packable": True,
                    "pixelsToUnit": 100,
                    "pivotX": 0.5,
                    "pivotY": 0.5,
                    "meshType": 0,
                    "vertices": {
                        "rawPosition": [-half, -halfh, 0, half, -halfh, 0, -half, halfh, 0, half, halfh, 0],
                        "indexes": [0, 1, 2, 2, 1, 3],
                        "uv": [tx, ty + th, tx + tw, ty + th, tx, ty, tx + tw, ty],
                        "nuv": [0, 1, 1, 1, 0, 0, 1, 0],
                        "minPos": [-half, -halfh, 0],
                        "maxPos": [half, halfh, 0],
                    },
                },
            },
        },
        "userData": {
            "hasAlpha": True,
            "type": "sprite-frame",
            "redirect": uid + "@f9941",
            "fixAlphaTransparencyArtifacts": True,
        },
    }
    with open(os.path.join(OUT, key + '.png.meta'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)


def screen_pt(cx, cy, deg, r):
    """屏幕坐标极角：deg=0 为正上方 12 点，顺时针为正。"""
    a = math.radians(deg)
    return (cx + math.sin(a) * r, cy - math.cos(a) * r)


def draw_emblem():
    S = 1024
    cx = cy = S // 2
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    cyan = hex_rgba('#4fd8ff')
    cyan_soft = hex_rgba('#8feaff')
    gold = hex_rgba('#ffc94d')
    gold_hi = hex_rgba('#ffe7a3')

    # 1) 内部深色径向渐变盘
    disc = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    dp = disc.load()
    for y in range(S):
        for x in range(S):
            r = math.hypot(x - cx, y - cy)
            if r <= 348:
                t = r / 348
                c = lerp(hex_rgba('#13305b'), hex_rgba('#060c1b'), t ** 0.8)
                dp[x, y] = (c[0], c[1], c[2], 252)
    im = Image.alpha_composite(im, disc)
    d = ImageDraw.Draw(im)

    # 2) 最后一刻高亮扇区（11:48 ~ 12:00，正上方最后 24°）
    sec_mask = Image.new('L', (S, S), 0)
    sd = ImageDraw.Draw(sec_mask)
    p_start = screen_pt(cx, cy, -26, 330)
    p_end = screen_pt(cx, cy, 0, 330)
    sd.polygon([(cx, cy), p_start] + [screen_pt(cx, cy, a, 330) for a in range(-26, 1, 2)] + [(cx, cy)], fill=255)
    im = Image.alpha_composite(im, tint_mask(sec_mask, (255, 201, 77, 44)))

    # 3) 外部分段主环（干净整段，不带毛刺）
    ring_mask = Image.new('L', (S, S), 0)
    rd = ImageDraw.Draw(ring_mask)
    # PIL 角度：0=3点方向，顺时针为正；屏幕度 deg 转 PIL 角 = deg - 90
    for start in range(0, 360, 30):
        a0 = start + 4 - 90
        a1 = start + 26 - 90
        rd.arc((cx - 392, cy - 392, cx + 392, cy + 392), a0, a1, fill=255, width=20)
    # 12 点正上方那一段用金色高亮（死线）
    gold_ring = Image.new('L', (S, S), 0)
    ImageDraw.Draw(gold_ring).arc((cx - 392, cy - 392, cx + 392, cy + 392), -99, -81, fill=255, width=20)
    im = Image.alpha_composite(im, tint_mask(ring_mask, cyan))
    im = Image.alpha_composite(im, tint_mask(gold_ring, gold))

    # 4) 外圈细刻度点（圆点，不糊）
    dot_mask = Image.new('L', (S, S), 0)
    dd = ImageDraw.Draw(dot_mask)
    for i in range(60):
        deg = i * 6
        r = 432
        x, y = screen_pt(cx, cy, deg, r)
        rad = 6.5 if i % 5 == 0 else 3.5
        dd.ellipse((x - rad, y - rad, x + rad, y + rad), fill=255)
    im = Image.alpha_composite(im, tint_mask(dot_mask, (120, 220, 255, 210)))

    # 5) 内环细线 + 12 个刻度条
    inner = Image.new('L', (S, S), 0)
    idr = ImageDraw.Draw(inner)
    idr.ellipse((cx - 330, cy - 330, cx + 330, cy + 330), outline=255, width=5)
    for i in range(12):
        deg = i * 30
        r0 = 300 if i % 3 else 286
        r1 = 314
        w = 10 if i % 3 else 18
        idr.line([screen_pt(cx, cy, deg, r0), screen_pt(cx, cy, deg, r1)], fill=255, width=w)
    im = Image.alpha_composite(im, tint_mask(inner, (143, 234, 255, 235)))

    # 6) 时针（短粗银白针，指向 11 点方向 -30°，与分针形成 23° 紧凑夹角——午夜迫近）
    h_mask = Image.new('L', (S, S), 0)
    hd = ImageDraw.Draw(h_mask)
    hp_tip = screen_pt(cx, cy, -30, 176)
    hp_l = screen_pt(cx, cy, -30 - 90, 24)
    hp_r = screen_pt(cx, cy, -30 + 90, 24)
    hp_tail = screen_pt(cx, cy, -30 + 180, 46)
    hd.polygon([hp_tip, hp_l, hp_tail, hp_r], fill=255)
    im = Image.alpha_composite(im, tint_mask(h_mask, hex_rgba('#d7ecff')))

    # 7) 分针（金色利针，指向 -7°：还差 7 度到 12 点，就是「末刻」）
    m_mask = Image.new('L', (S, S), 0)
    md = ImageDraw.Draw(m_mask)
    mt = screen_pt(cx, cy, -7, 286)
    ml = screen_pt(cx, cy, -7 - 90, 22)
    mr = screen_pt(cx, cy, -7 + 90, 22)
    mtail = screen_pt(cx, cy, -7 + 180, 108)
    md.polygon([mt, ml, mtail, mr], fill=255)
    # 针尾小圆锤
    mb = screen_pt(cx, cy, -7 + 180, 112)
    md.ellipse((mb[0] - 22, mb[1] - 22, mb[0] + 22, mb[1] + 22), fill=255)
    im = Image.alpha_composite(im, tint_mask(m_mask, gold))

    # 8) 中心轴帽
    d = ImageDraw.Draw(im)
    d.ellipse((cx - 46, cy - 46, cx + 46, cy + 46), fill=hex_rgba('#0b1a33'), outline=gold, width=11)
    d.ellipse((cx - 17, cy - 17, cx + 17, cy + 17), fill=gold_hi)

    # 9) 青蓝外发光（低强度、只取外环 alpha，不糊指针）
    outer_alpha = ImageChops.lighter(ring_mask, dot_mask)
    glow_a = outer_alpha.filter(ImageFilter.GaussianBlur(30)).point(lambda v: int(v * 0.75))
    glow_im = tint_mask(glow_a, (70, 205, 255, 255))
    im = Image.alpha_composite(glow_im, im)

    # 金针尖端一点金色星芒光
    spark = Image.new('L', (S, S), 0)
    ImageDraw.Draw(spark).ellipse((mt[0] - 30, mt[1] - 30, mt[0] + 30, mt[1] + 30), fill=220)
    spark = spark.filter(ImageFilter.GaussianBlur(22))
    im = Image.alpha_composite(tint_mask(spark, gold_hi), im)

    im = im.resize((512, 512), Image.LANCZOS)
    im.save(os.path.join(OUT, 'emblem.png'))
    write_meta('emblem', 512, 512)


def draw_title():
    W, H = 1200, 440
    SS = 2
    w2, h2 = W * SS, H * SS
    font = ImageFont.truetype(FONT_HEI, 300 * SS // 2 * 2 // 2 * 2)  # 300*SS/... 统一写下面
    font = ImageFont.truetype(FONT_HEI, 290)
    # 基线统一：用 anchor='ls'（左基线）
    text = '末刻'
    spacing = 44
    # 用 getlength 计算精确字宽
    ws = [font.getlength(ch) for ch in text]
    total = sum(ws) + spacing
    x0 = (w2 - total) / 2
    baseline = int(h2 * 0.74)
    mask = Image.new('L', (w2, h2), 0)
    md = ImageDraw.Draw(mask)
    cx = x0
    for i, ch in enumerate(text):
        md.text((cx, baseline), ch, font=font, fill=255, anchor='ls')
        cx += ws[i] + spacing

    # 斜切（向右上方倾斜，动感电竞风）：x' = x - k*y
    shear = -0.12
    mask_s = mask.transform((w2, h2), Image.AFFINE, (1, shear, -shear * baseline, 0, 1, 0), resample=Image.BICUBIC)

    # 金属竖直渐变：顶 #ffffff -> 中 #d8f6ff -> 下 #5ec8ee
    grad = Image.new('RGBA', (w2, h2))
    gp = grad.load()
    top_c = (255, 255, 255, 255)
    mid_c = (216, 246, 255, 255)
    bot_c = (86, 196, 236, 255)
    for yy in range(h2):
        t = (yy - baseline + 290) / 290.0
        if t < 0.0:
            c = top_c
        elif t < 0.48:
            c = lerp(top_c, mid_c, t / 0.48)
        else:
            c = lerp(mid_c, bot_c, (t - 0.48) / 0.52)
        for xx in range(w2):
            gp[xx, yy] = c
    body = grad
    body.putalpha(mask_s)

    # 外描边：深海军蓝 10px + 外圈亮青 3px 细线（图层叠，不会压进字内）
    outer1 = mask_s.filter(ImageFilter.MaxFilter(27))
    outer2 = mask_s.filter(ImageFilter.MaxFilter(43))
    ring_in = ImageChops.subtract(outer1, mask_s)
    ring_out = ImageChops.subtract(outer2, outer1)

    out = Image.new('RGBA', (w2, h2), (0, 0, 0, 0))
    # 柔和青色背光
    glow_a = outer2.filter(ImageFilter.GaussianBlur(34)).point(lambda v: int(v * 0.62))
    out = Image.alpha_composite(out, tint_mask(glow_a, (62, 200, 255, 255)))
    out = Image.alpha_composite(out, tint_mask(ring_out, hex_rgba('#4fd8ff')))
    out = Image.alpha_composite(out, tint_mask(ring_in, hex_rgba('#081a33')))
    out = Image.alpha_composite(out, body)

    # 字标上方切一道斜向金属高光细线（增加精修感）
    out = out.resize((W, H), Image.LANCZOS)
    out.save(os.path.join(OUT, 'title.png'))
    write_meta('title', W, H)


def finish_icon(name, alpha_mask, color_hex, size=256, glow_hex=None):
    out = tint_mask(alpha_mask, hex_rgba(color_hex))
    if glow_hex:
        g = alpha_mask.filter(ImageFilter.GaussianBlur(16)).point(lambda v: int(v * 0.5))
        out = Image.alpha_composite(tint_mask(g, hex_rgba(glow_hex)), out)
    return out


def draw_mode_icons():
    S = 1024
    outS = 256

    # --- ic_solo：精准表盘圆环 + 刻度 + 金针（干净、无重叠伪影） ---
    m_ring = Image.new('L', (S, S), 0)
    d = ImageDraw.Draw(m_ring)
    d.ellipse((142, 142, S - 142, S - 142), outline=255, width=48)
    # 刻度在内侧
    m_tick = Image.new('L', (S, S), 0)
    dt = ImageDraw.Draw(m_tick)
    for i in range(12):
        deg = i * 30
        r0 = 358 if i % 3 == 0 else 372
        r1 = 396
        dt.line([screen_pt(S / 2, S / 2, deg, r0), screen_pt(S / 2, S / 2, deg, r1)], fill=255, width=16 if i % 3 == 0 else 10)
    # 12 点死线金色弧（外环正上方一小段）
    m_gold_arc = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m_gold_arc).arc((142, 142, S - 142, S - 142), -104, -84, fill=255, width=48)
    # 分针指向 -6°（最后一刻）
    m_hand = Image.new('L', (S, S), 0)
    dh = ImageDraw.Draw(m_hand)
    t = screen_pt(S / 2, S / 2, -6, 330)
    l = screen_pt(S / 2, S / 2, -96, 30)
    r = screen_pt(S / 2, S / 2, 84, 30)
    b = screen_pt(S / 2, S / 2, 174, 110)
    dh.polygon([t, l, b, r], fill=255)
    m_hub = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m_hub).ellipse((S / 2 - 44, S / 2 - 44, S / 2 + 44, S / 2 + 44), fill=255)
    m_hub_inner = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m_hub_inner).ellipse((S / 2 - 18, S / 2 - 18, S / 2 + 18, S / 2 + 18), fill=255)

    im = tint_mask(m_ring, hex_rgba('#4fd8ff'))
    im = Image.alpha_composite(im, tint_mask(m_tick, hex_rgba('#c8f3ff')))
    im = Image.alpha_composite(im, tint_mask(m_gold_arc, hex_rgba('#ffc94d')))
    im = Image.alpha_composite(im, tint_mask(m_hand, hex_rgba('#ffc94d')))
    im = Image.alpha_composite(im, tint_mask(m_hub, hex_rgba('#4fd8ff')))
    im = Image.alpha_composite(im, tint_mask(m_hub_inner, hex_rgba('#0b1226')))
    im = im.resize((outS, outS), Image.LANCZOS)
    im.save(os.path.join(OUT, 'ic_solo.png'))
    write_meta('ic_solo', outS, outS)

    # --- ic_endless：干净 ∞ 形（L 遮罩画整宽折线，无自相交条纹） ---
    m_inf = Image.new('L', (S, S), 0)
    d = ImageDraw.Draw(m_inf)
    pts = []
    for i in range(721):
        t = i / 720 * 2 * math.pi
        x = S / 2 + math.cos(t) * 356
        y = S / 2 + math.sin(2 * t) * 178
        pts.append((x, y))
    d.line(pts, fill=255, width=92, joint='curve')
    # 两端封口圆
    for p in (pts[0],):
        d.ellipse((p[0] - 46, p[1] - 46, p[0] + 46, p[1] + 46), fill=255)
    # 中间打结处过渡自然：整图微模糊后阈值化，消除折角
    m_inf = m_inf.filter(ImageFilter.GaussianBlur(4)).point(lambda v: 255 if v > 128 else 0)
    # 双色渐变：左橙 #ff9b66 -> 右青金 #ffd166
    grad_m = Image.new('RGBA', (S, S))
    gp = grad_m.load()
    for xx in range(S):
        c = lerp(hex_rgba('#ff8a4d'), hex_rgba('#ffd166'), xx / S)
        for yy in range(S):
            gp[xx, yy] = c
    grad_m.putalpha(m_inf)
    g = m_inf.filter(ImageFilter.GaussianBlur(26)).point(lambda v: int(v * 0.45))
    out = Image.alpha_composite(tint_mask(g, hex_rgba('#ff9b66')), grad_m)
    out = out.resize((outS, outS), Image.LANCZOS)
    out.save(os.path.join(OUT, 'ic_endless.png'))
    write_meta('ic_endless', outS, outS)

    # --- ic_duel：交叉双刃（交点在剑刃中部，护手分居左右下方，互不重叠） ---
    cx, cy = S / 2, S / 2 - 30
    ANG = 42  # 左右各偏 42°，X 形张开利落

    def blade_parts(col_hex, ang, dark_edge):
        # 局部原点 (0,0) = 两剑交点（剑刃上）
        mb = Image.new('L', (S, S), 0)
        db = ImageDraw.Draw(mb)
        db.polygon([
            (cx, cy - 310),
            (cx + 42, cy - 205),
            (cx + 36, cy + 186),
            (cx - 36, cy + 186),
            (cx - 42, cy - 205),
        ], fill=255)
        # 剑脊线（浅色细线提亮，而非挖空凹槽）
        mg_ridge = Image.new('L', (S, S), 0)
        ImageDraw.Draw(mg_ridge).line([(cx, cy - 275), (cx, cy + 175)], fill=255, width=9)
        # 护手（窄而精致）
        mg = Image.new('L', (S, S), 0)
        dg = ImageDraw.Draw(mg)
        dg.rounded_rectangle((cx - 88, cy + 178, cx + 88, cy + 212), radius=15, fill=255)
        # 握柄（包胶深钢蓝）
        mh = Image.new('L', (S, S), 0)
        dh = ImageDraw.Draw(mh)
        dh.rounded_rectangle((cx - 21, cy + 212, cx + 21, cy + 336), radius=10, fill=255)
        # 剑首圆头
        mp = Image.new('L', (S, S), 0)
        ImageDraw.Draw(mp).ellipse((cx - 31, cy + 326, cx + 31, cy + 388), fill=255)

        rot = lambda mm: mm.rotate(ang, resample=Image.BICUBIC, center=(cx, cy))
        b_r = rot(mb)
        # 剑刃描边（深色外圈，防止两把剑重叠处融成一坨）
        b_edge = b_r.filter(ImageFilter.MaxFilter(15))
        lay = tint_mask(b_edge, hex_rgba(dark_edge))
        lay = Image.alpha_composite(lay, tint_mask(b_r, hex_rgba(col_hex)))
        lay = Image.alpha_composite(lay, tint_mask(rot(mg_ridge), hex_rgba('#ffffff')))
        # 金属件统一金色描边 + 金色面
        metal = ImageChops.lighter(ImageChops.lighter(rot(mg), rot(mh)), rot(mp))
        lay = Image.alpha_composite(lay, tint_mask(metal.filter(ImageFilter.MaxFilter(11)), hex_rgba('#3a2405')))
        lay = Image.alpha_composite(lay, tint_mask(rot(mg), hex_rgba('#ffd166')))
        lay = Image.alpha_composite(lay, tint_mask(rot(mh), hex_rgba('#4a6ea8')))
        lay = Image.alpha_composite(lay, tint_mask(rot(mp), hex_rgba('#ffd166')))
        return lay, b_r

    lay_right, mr_r = blade_parts('#ff6b82', ANG, '#2a0b16')    # 红剑：左上尖 -> 右下柄（逆时针旋转 ang）
    lay_left, mr_l = blade_parts('#cfefff', -ANG, '#0a2233')    # 青白剑：右上尖 -> 左下柄
    glow_all = ImageChops.lighter(mr_r, mr_l).filter(ImageFilter.GaussianBlur(24)).point(lambda v: int(v * 0.45))
    im = tint_mask(glow_all, hex_rgba('#ff6b82'))
    im = Image.alpha_composite(im, lay_right)
    im = Image.alpha_composite(im, lay_left)
    im = im.resize((outS, outS), Image.LANCZOS)
    im.save(os.path.join(OUT, 'ic_duel.png'))
    write_meta('ic_duel', outS, outS)

    # --- ic_coop：双环相扣（左青右金，上下两处交叉一上一下编织） ---
    cx_l, cx_r, cy, R, W_RING = 384, 640, 512, 236, 64
    left_full = Image.new('L', (S, S), 0)
    ImageDraw.Draw(left_full).ellipse((cx_l - R, cy - R, cx_l + R, cy + R), outline=255, width=W_RING)
    right_full = Image.new('L', (S, S), 0)
    ImageDraw.Draw(right_full).ellipse((cx_r - R, cy - R, cx_r + R, cy + R), outline=255, width=W_RING)

    # 编织逻辑：
    # 干净的两环交叠：左环在上层、右环在下层，交界处用青色亮边增强「环」的厚度感
    right_col = tint_mask(right_full, hex_rgba('#ffc94d'))
    left_col = tint_mask(left_full, hex_rgba('#4fd8ff'))
    im = Image.alpha_composite(right_col, left_col)
    # 整体外发光
    both = ImageChops.lighter(left_full, right_full)
    glow = both.filter(ImageFilter.GaussianBlur(24)).point(lambda v: int(v * 0.35))
    im = Image.alpha_composite(tint_mask(glow, hex_rgba('#4fd8ff')), im)
    im = im.resize((outS, outS), Image.LANCZOS)
    im.save(os.path.join(OUT, 'ic_coop.png'))
    write_meta('ic_coop', outS, outS)


if __name__ == '__main__':
    draw_emblem()
    draw_title()
    draw_mode_icons()
    print('brand assets v2 written to', OUT)
