// パターゴルフ：画面を引っぱって離すとボールを打つ。6 ホールを回って合計打数を競う
import React, { useEffect, useRef, useState } from 'react';
import { Dimensions, Linking, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Polygon, Polyline, Rect } from 'react-native-svg';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { LangToggle, useDocTitle, useLang } from './lang';

const KEY = 'putter:v1';
const CW = 100; // コースの幅（単位）
const CH = 160; // コースの高さ
const BR = 1.7; // ボールの半径
const HR = 3.0; // カップの半径
const VMAX = 250; // いちばん強く打ったときの速さ（同じ引き具合でも前より約1.3倍強く打てる）
const MAXDRAG = 130; // いちばん強く打つのに引っぱる長さ（画面の点）
const DEC = 42; // 転がりの減速
const LIN = 0.55;
const REST = 0.72; // 壁で跳ね返るときに残る勢い
const PULL = 260; // カップのふちで吸い込まれる強さ
const SINK = 80; // これより遅ければカップに入る
const MAX_STROKES = 10;

const scr = Dimensions.get('window');
const VW = Math.min(scr.width - 24, ((scr.height - 210) * CW) / CH);
const VH = (VW * CH) / CW;

// walls / water：[x, y, 幅, 高さ]、slopes：[x, y, 幅, 高さ, 横の傾き, 縦の傾き]
const COURSES = [
  { par: 2, tee: [50, 140], hole: [50, 30], walls: [], water: [], slopes: [] },
  { par: 2, tee: [50, 142], hole: [50, 22], walls: [[22, 76, 56, 7]], water: [], slopes: [] },
  { par: 3, tee: [22, 142], hole: [22, 22], walls: [[0, 70, 62, 7]], water: [], slopes: [] },
  { par: 2, tee: [50, 142], hole: [28, 26], walls: [], water: [], slopes: [[0, 55, 100, 45, 40, 0]] },
  { par: 3, tee: [50, 145], hole: [50, 22], walls: [], water: [[18, 70, 64, 26]], slopes: [] },
  { par: 4, tee: [85, 145], hole: [85, 22], walls: [[0, 104, 70, 6], [30, 56, 70, 6]], water: [], slopes: [] },
];

const inRect = (x, y, r) => x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3];

function bounceRect(b, [rx, ry, rw, rh]) {
  const cx = Math.max(rx, Math.min(b.x, rx + rw));
  const cy = Math.max(ry, Math.min(b.y, ry + rh));
  let nx = b.x - cx;
  let ny = b.y - cy;
  const d = Math.hypot(nx, ny);
  if (d >= BR) return;
  if (d < 1e-6) {
    // 中心が壁の中：いちばん浅い向きへ押し出す
    const o = [[b.x - rx, -1, 0], [rx + rw - b.x, 1, 0], [b.y - ry, 0, -1], [ry + rh - b.y, 0, 1]].sort((a, c) => a[0] - c[0])[0];
    nx = o[1]; ny = o[2];
    b.x += nx * (o[0] + BR); b.y += ny * (o[0] + BR);
  } else {
    nx /= d; ny /= d;
    b.x = cx + nx * BR; b.y = cy + ny * BR;
  }
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) { b.vx -= (1 + REST) * vn * nx; b.vy -= (1 + REST) * vn * ny; b.hits = (b.hits || 0) + 1; }
}

// 1 コマ進める。'in'：カップイン、'water'：池、'stop'：止まった
function step(b, c, dt) {
  const n = 4;
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    for (const s of c.slopes) if (inRect(b.x, b.y, s)) { b.vx += s[4] * h; b.vy += s[5] * h; }
    const hx = c.hole[0] - b.x, hy = c.hole[1] - b.y, hd = Math.hypot(hx, hy);
    if (hd < HR && hd > 0.01) { b.vx += (hx / hd) * PULL * h; b.vy += (hy / hd) * PULL * h; }
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 0) { const ns = Math.max(0, sp - (DEC + sp * LIN) * h); b.vx *= ns / sp; b.vy *= ns / sp; }
    b.x += b.vx * h; b.y += b.vy * h;
    for (const w of c.walls) bounceRect(b, w);
    if (b.x < BR) { b.x = BR; b.vx = Math.abs(b.vx) * REST; b.hits = (b.hits || 0) + 1; }
    if (b.x > CW - BR) { b.x = CW - BR; b.vx = -Math.abs(b.vx) * REST; b.hits = (b.hits || 0) + 1; }
    if (b.y < BR) { b.y = BR; b.vy = Math.abs(b.vy) * REST; b.hits = (b.hits || 0) + 1; }
    if (b.y > CH - BR) { b.y = CH - BR; b.vy = -Math.abs(b.vy) * REST; b.hits = (b.hits || 0) + 1; }
    if (Math.hypot(c.hole[0] - b.x, c.hole[1] - b.y) < HR * 0.6 && Math.hypot(b.vx, b.vy) < SINK) return 'in';
    for (const w of c.water) if (inRect(b.x, b.y, w)) return 'water';
  }
  return Math.hypot(b.vx, b.vy) < 2.5 ? 'stop' : null;
}

// 1 ラウンドの打ち方で性格診断（上から順に当てはまったものになる）
const TYPES = [
  { name: '恐れ知らずの冒険家', emoji: '🌊', test: (m) => m.water >= m.th,
    text: '池があっても気にせず攻めました。リスクより楽しさを選び、新しいことに飛び込める人です。',
    en: ['Fearless Adventurer', 'Water hazards did not stop you. You pick fun over risk and dive into new things.'] },
  { name: 'こだわらない自由人', emoji: '🎈', test: (m) => m.giveup >= m.th,
    text: 'うまくいかなくても、さらっと次へ。ひとつの失敗を引きずらない、身軽な人です。',
    en: ['Carefree Spirit', "When it doesn't work out, you simply move on. You never let one miss weigh you down."] },
  { name: '戦略家の名手', emoji: '🧠', test: (m) => m.diff <= 0 && m.aim >= 2.5,
    text: 'じっくり狙いを定めて、パー以内で回りました。先を読んで計画どおりに結果を出す人です。',
    en: ['Master Strategist', 'You aimed carefully and finished at par or better. You think ahead and deliver as planned.'] },
  { name: '天才肌', emoji: '✨', test: (m) => m.diff <= 0,
    text: 'あまり迷わずに、パー以内で回りました。感覚でつかんで、さらっとこなしてしまう人です。',
    en: ['Natural Talent', 'Little hesitation, yet par or better. You get the feel of things and make it look easy.'] },
  { name: 'パワー全開の情熱家', emoji: '🔥', test: (m) => m.power >= 0.75,
    text: 'いつも強めに打っていました。気持ちがまっすぐで、全力でぶつかっていく人です。',
    en: ['Full-Power Enthusiast', 'You always hit hard. Honest and wholehearted, you give everything your all.'] },
  { name: '繊細な慎重派', emoji: '🪶', test: (m) => m.power <= 0.35,
    text: 'そっと弱めに打っていました。まわりをよく見て、ていねいに物事を進める人です。',
    en: ['Gentle and Careful', 'You tapped the ball softly. You watch your surroundings and handle things with care.'] },
  { name: 'ひらめきの発想家', emoji: '💡', test: (m) => m.bounce >= 0.4,
    text: '壁を使ったクッションショットが多めでした。まっすぐ以外の道を見つけるのが得意な人です。',
    en: ['Creative Thinker', 'You often banked shots off the walls. You are good at finding a way other than straight ahead.'] },
  { name: '直感で動く行動派', emoji: '🏃', test: (m) => m.aim < 1.0,
    text: '狙う時間が短く、すぐに打っていました。考えるより先に動いて、流れをつかむ人です。',
    en: ['Instinctive Doer', 'You aimed quickly and swung right away. You act first and ride the momentum.'] },
  { name: 'じっくり思索家', emoji: '🐢', test: (m) => m.aim > 3.0,
    text: '一打ごとに時間をかけていました。納得するまで考えてから動く、思慮深い人です。',
    en: ['Thoughtful Planner', 'You took your time on every shot. You think it through before you move.'] },
  { name: 'バランスのとれた常識人', emoji: '⚖️', test: () => true,
    text: '強さも狙う時間も、ちょうどまん中。どんな場面でも落ち着いて対応できる人です。',
    en: ['Well-Balanced Realist', 'Power and aim time right in the middle. You stay calm in any situation.'] },
];

// 画面の言葉
const T = {
  ja: {
    docTitle: 'パターゴルフ｜6ホールのミニゴルフ',
    roundOver: 'ラウンド終了', hole: (i, n) => `ホール ${i} / ${n}`,
    headSmall: (par, s, tot) => `パー ${par}　打数 ${s}　合計 ${tot}`,
    water: '池ポチャ！ 1 打罰で打ち直し',
    names: { ace: 'ホールインワン！', '-3': 'アルバトロス！', '-2': 'イーグル！', '-1': 'バーディー！', 0: 'パー', 1: 'ボギー', 2: 'ダブルボギー' },
    giveup: 'ギブアップ',
    strokesPar: (s, p) => `${s} 打（パー ${p}）`,
    holeHead: 'このホールの打ち方でわかる あなたの性格',
    nextHole: '次のホールへ', seeResult: '結果を見る',
    total: (n) => `合計 ${n} 打`, vsPar: (p, d) => `パー ${p} に対して ${d}`, newBest: '　🎉 ベスト更新',
    roundHead: '6 ホール全体の打ち方でわかる あなたの性格',
    top: (n, t, k) => `これまで ${n} ラウンドでいちばん多いのは「${t}」（${k} 回）`,
    bestRounds: (b, r) => `ベスト ${b} 打　回った回数 ${r}`,
    again: 'もう一度回る',
    share: '結果をXでシェア',
    shareText: (total, d, diag) => `パターゴルフ 6ホールを合計${total}打（パー比 ${d}）で回って「${diag}」でした。打ち方で性格が分かるらしい #パターゴルフ診断 #ブラウザゲーム`,
    shareUrl: 'https://tamon-tm2.github.io/putter/',
    power: (p) => `強さ ${p}%　離すと打ちます`,
    hint: 'どこでもいいので、打ちたい向きと反対へ引っぱって離す',
    best: (b, p) => `ベスト ${b == null ? '—' : `${b} 打`}（6 ホール・パー ${p}）`,
    basis: (m) => `平均の強さ ${Math.round(m.power * 100)}%・狙う時間 ${m.aim.toFixed(1)} 秒・壁に当てた打 ${Math.round(m.bounce * 100)}%・池 ${m.water} 回`,
  },
  en: {
    docTitle: 'Putter Golf | A 6-hole mini golf game',
    roundOver: 'Round complete', hole: (i, n) => `Hole ${i} / ${n}`,
    headSmall: (par, s, tot) => `Par ${par}　Strokes ${s}　Total ${tot}`,
    water: 'Splash! +1 penalty stroke, replay',
    names: { ace: 'Hole in one!', '-3': 'Albatross!', '-2': 'Eagle!', '-1': 'Birdie!', 0: 'Par', 1: 'Bogey', 2: 'Double bogey' },
    giveup: 'Gave up',
    strokesPar: (s, p) => `${s} strokes (par ${p})`,
    holeHead: 'What this hole says about you',
    nextHole: 'Next hole', seeResult: 'See results',
    total: (n) => `Total ${n} strokes`, vsPar: (p, d) => `${d} vs. par ${p}`, newBest: '　🎉 New best',
    roundHead: 'What your 6-hole round says about you',
    top: (n, t, k) => `Most common in your ${n} rounds: "${t}" (${k} times)`,
    bestRounds: (b, r) => `Best ${b} strokes　Rounds played ${r}`,
    again: 'Play again',
    share: 'Share result on X',
    shareText: (total, d, diag) => `I played 6 holes of Putter Golf in ${total} strokes (${d} vs. par) — "${diag}". Apparently how you putt reveals your personality #webgamedev #indiegame`,
    shareUrl: 'https://tamon-tm2.github.io/putter/?lang=en',
    power: (p) => `Power ${p}% — release to putt`,
    hint: 'Drag anywhere, away from where you want to putt, then release',
    best: (b, p) => `Best ${b == null ? '—' : `${b} strokes`} (6 holes, par ${p})`,
    basis: (m) => `Avg. power ${Math.round(m.power * 100)}% · Aim time ${m.aim.toFixed(1)}s · Wall shots ${Math.round(m.bounce * 100)}% · Water ${m.water}`,
  },
};
const typeName = (t, lang) => (lang === 'en' ? t.en[0] : t.name);
const typeText = (t, lang) => (lang === 'en' ? t.en[1] : t.text);

// X の投稿画面を開く（投稿はしない。文面と URL を入れた状態で開くだけ）
const shareOnX = (text, url) => {
  const intent = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) + '&url=' + encodeURIComponent(url);
  Linking.openURL(intent);
};

// th：池・ギブアップを何回で「当てはまる」とするか（ラウンド全体は 2、1 ホールは 1）
// 言葉は表示のときに選ぶので、ここでは当てはまったタイプと材料だけ返す
function diagnose(shots, water, giveup, diff, th = 2) {
  const n = Math.max(1, shots.length);
  const m = {
    water, giveup, diff, th,
    power: shots.reduce((a, s) => a + s.power, 0) / n,
    aim: shots.reduce((a, s) => a + s.aim, 0) / n,
    bounce: shots.filter((s) => s.bounce).length / n,
  };
  return { t: TYPES.find((x) => x.test(m)), m };
}

function scoreName(strokes, par, L) {
  if (strokes === 1) return L.names.ace;
  const d = strokes - par;
  return L.names[d] || `+${d}`;
}

// 性格診断の囲み
function Diag({ d, head, lang, L, top, rounds }) {
  if (!d) return null;
  return (
    <View style={st.diag}>
      <Text style={st.diagHead}>{head}</Text>
      <Text style={st.diagName}>{d.t.emoji} {typeName(d.t, lang)}</Text>
      <Text style={st.diagText}>{typeText(d.t, lang)}</Text>
      <Text style={st.diagBasis}>{L.basis(d.m)}</Text>
      {top && <Text style={st.diagTop}>{L.top(rounds, `${top.t.emoji} ${typeName(top.t, lang)}`, top.n)}</Text>}
    </View>
  );
}
const fmt = (d) => (d === 0 ? '±0' : d > 0 ? `+${d}` : `${d}`);

// 坂の向きを示す矢じるし
function Chevrons({ s }) {
  const [rx, ry, rw, rh, ax, ay] = s;
  const l = Math.hypot(ax, ay) || 1;
  const ux = ax / l, uy = ay / l, px = -uy, py = ux;
  const out = [];
  for (let x = rx + 8; x < rx + rw; x += 14) {
    for (let y = ry + 7; y < ry + rh; y += 12) {
      const pts = [[x - ux * 1.6 + px * 2, y - uy * 1.6 + py * 2], [x + ux * 1.6, y + uy * 1.6], [x - ux * 1.6 - px * 2, y - uy * 1.6 - py * 2]];
      out.push(<Polyline key={`${x},${y}`} points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth={0.7} />);
    }
  }
  return <G>{out}</G>;
}

export default function App() {
  const [lang, setLang] = useLang();
  const L = T[lang];
  useDocTitle(L.docTitle);
  const [holeIdx, setHoleIdx] = useState(0);
  const [strokes, setStrokes] = useState(0);
  const [scores, setScores] = useState([]); // 終わったホールの打数
  const [moving, setMoving] = useState(false);
  const [aim, setAim] = useState(null); // 引っぱっている量（画面の点）
  const [done, setDone] = useState(null); // ホールが終わったとき { strokes, name }
  const [toast, setToast] = useState('');
  const [saved, setSaved] = useState({ best: null, rounds: 0 });
  const [, setTick] = useState(0);
  const c = COURSES[holeIdx];
  const ball = useRef({ x: c.tee[0], y: c.tee[1], vx: 0, vy: 0 });
  const lastPos = useRef([c.tee[0], c.tee[1]]);
  const strokesRef = useRef(0);
  strokesRef.current = strokes;
  const finished = scores.length === COURSES.length;

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((s) => { if (s) setSaved(JSON.parse(s)); }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 1600);
    return () => clearTimeout(t);
  }, [toast]);

  const shotsRef = useRef([]); // このラウンドの各打 { power, aim, bounce }
  const waterRef = useRef(0);
  const giveRef = useRef(0);
  const [diag, setDiag] = useState(null);
  const holeStart = useRef(0); // このホールの最初の打が shotsRef の何番目か
  const holeWater = useRef(0);
  const markShot = () => {
    const s = shotsRef.current[shotsRef.current.length - 1];
    if (s) s.bounce = (ball.current.hits || 0) > 0;
  };

  const endHole = (n, sunk) => {
    if (!sunk) giveRef.current += 1;
    // このホールだけの打ち方で診断
    const hd = diagnose(shotsRef.current.slice(holeStart.current), holeWater.current, sunk ? 0 : 1, n - c.par, 1);
    setDone({ strokes: n, sunk, diag: hd });
  };

  // ボールが動いている間のアニメーション
  useEffect(() => {
    if (!moving) return;
    let raf;
    let last = null;
    const f = (t) => {
      const dt = last == null ? 1 / 60 : Math.min(0.033, (t - last) / 1000);
      last = t;
      const b = ball.current;
      const r = step(b, c, dt);
      if (r) markShot();
      if (r === 'in') {
        setMoving(false);
        endHole(strokesRef.current, true);
        return;
      }
      if (r === 'water') {
        b.x = lastPos.current[0]; b.y = lastPos.current[1]; b.vx = 0; b.vy = 0;
        setStrokes((s) => s + 1);
        waterRef.current += 1;
        holeWater.current += 1;
        setToast('water');
        setMoving(false);
        if (strokesRef.current + 1 >= MAX_STROKES) endHole(MAX_STROKES, false);
        return;
      }
      if (r === 'stop') {
        b.vx = 0; b.vy = 0;
        setMoving(false);
        setTick((x) => x + 1);
        if (strokesRef.current >= MAX_STROKES) endHole(MAX_STROKES, false);
        return;
      }
      setTick((x) => x + 1);
      raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [moving, holeIdx]);

  const ctl = useRef({});
  ctl.current.canShoot = !moving && !done && !finished;
  ctl.current.shoot = (dx, dy) => {
    const len = Math.hypot(dx, dy);
    const power = Math.min(len, MAXDRAG) / MAXDRAG;
    if (power < 0.06) return;
    const b = ball.current;
    lastPos.current = [b.x, b.y];
    b.hits = 0;
    shotsRef.current.push({ power, aim: (Date.now() - (ctl.current.t0 || Date.now())) / 1000, bounce: false });
    b.vx = (-dx / len) * power * VMAX;
    b.vy = (-dy / len) * power * VMAX;
    setStrokes((s) => s + 1);
    setMoving(true);
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => ctl.current.canShoot,
      onPanResponderGrant: () => { ctl.current.t0 = Date.now(); setAim({ dx: 0, dy: 0 }); },
      onPanResponderMove: (e, g) => setAim({ dx: g.dx, dy: g.dy }),
      onPanResponderRelease: (e, g) => { setAim(null); ctl.current.shoot(g.dx, g.dy); },
      onPanResponderTerminate: () => setAim(null),
    })
  ).current;

  function nextHole() {
    const sc = [...scores, done.strokes];
    setScores(sc);
    setDone(null);
    setStrokes(0);
    if (sc.length === COURSES.length) {
      const total = sc.reduce((a, b) => a + b, 0);
      const totalPar = COURSES.reduce((a, x) => a + x.par, 0);
      const d = diagnose(shotsRef.current, waterRef.current, giveRef.current, total - totalPar);
      const types = { ...(saved.types || {}), [d.t.name]: ((saved.types || {})[d.t.name] || 0) + 1 };
      const top = Object.entries(types).sort((a, b) => b[1] - a[1])[0];
      d.top = top[1] >= 2 ? { t: TYPES.find((x) => x.name === top[0]), n: top[1] } : null;
      setDiag(d);
      const ns = { best: saved.best == null ? total : Math.min(saved.best, total), rounds: saved.rounds + 1, types, newBest: saved.best == null || total < saved.best };
      setSaved(ns);
      AsyncStorage.setItem(KEY, JSON.stringify({ best: ns.best, rounds: ns.rounds, types })).catch(() => {});
      return;
    }
    const nc = COURSES[sc.length];
    ball.current = { x: nc.tee[0], y: nc.tee[1], vx: 0, vy: 0 };
    lastPos.current = [...nc.tee];
    holeStart.current = shotsRef.current.length;
    holeWater.current = 0;
    setHoleIdx(sc.length);
  }

  function restart() {
    setScores([]);
    setStrokes(0);
    setDone(null);
    setDiag(null);
    shotsRef.current = [];
    waterRef.current = 0;
    giveRef.current = 0;
    holeStart.current = 0;
    holeWater.current = 0;
    const nc = COURSES[0];
    ball.current = { x: nc.tee[0], y: nc.tee[1], vx: 0, vy: 0 };
    lastPos.current = [...nc.tee];
    setHoleIdx(0);
    setSaved((s) => ({ ...s, newBest: false }));
  }

  const parSoFar = COURSES.slice(0, scores.length).reduce((a, x) => a + x.par, 0);
  const totalSoFar = scores.reduce((a, b) => a + b, 0);
  const b = ball.current;
  const k = CW / VW; // 画面の点 → コースの単位
  let aimInfo = null;
  if (aim) {
    const len = Math.hypot(aim.dx, aim.dy);
    const power = Math.min(len, MAXDRAG) / MAXDRAG;
    if (len > 2) {
      const ux = -aim.dx / len, uy = -aim.dy / len;
      aimInfo = { power, x2: b.x + ux * (8 + power * 40), y2: b.y + uy * (8 + power * 40), bx: b.x + (aim.dx / len) * Math.min(len, MAXDRAG) * k * 0.35, by: b.y + (aim.dy / len) * Math.min(len, MAXDRAG) * k * 0.35 };
    }
  }
  const powColor = aimInfo ? (aimInfo.power < 0.5 ? '#FFFFFF' : aimInfo.power < 0.8 ? '#FFD54A' : '#FF6B4A') : '#FFF';
  const totalPar = COURSES.reduce((a, x) => a + x.par, 0);

  return (
    <View style={st.root}>
      <StatusBar style="light" />
      <LangToggle lang={lang} setLang={setLang} dark />
      <View style={st.head}>
        <Text style={st.headBig}>{finished ? L.roundOver : L.hole(holeIdx + 1, COURSES.length)}</Text>
        {!finished && <Text style={st.headSmall}>{L.headSmall(c.par, strokes, scores.length ? fmt(totalSoFar - parSoFar) : '±0')}</Text>}
      </View>

      <View style={{ width: VW, height: VH }} {...pan.panHandlers}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width={VW} height={VH} viewBox={`0 0 ${CW} ${CH}`}>
            {Array.from({ length: 10 }, (_, i) => (
              <Rect key={i} x={0} y={i * 16} width={CW} height={16} fill={i % 2 ? '#5AA247' : '#62AB4E'} />
            ))}
            {c.slopes.map((s, i) => (
              <G key={`s${i}`}>
                <Rect x={s[0]} y={s[1]} width={s[2]} height={s[3]} fill="rgba(255,255,255,0.10)" />
                <Chevrons s={s} />
              </G>
            ))}
            {c.water.map((w, i) => (
              <Rect key={`w${i}`} x={w[0]} y={w[1]} width={w[2]} height={w[3]} rx={4} fill="#4E9FDC" stroke="#3B82BE" strokeWidth={0.6} />
            ))}
            {c.walls.map((w, i) => (
              <Rect key={`b${i}`} x={w[0]} y={w[1]} width={w[2]} height={w[3]} rx={1} fill="#8B5A2B" stroke="#6B4320" strokeWidth={0.5} />
            ))}
            <Rect x={c.tee[0] - 4} y={c.tee[1] - 1} width={8} height={2} rx={1} fill="rgba(255,255,255,0.35)" />
            <Circle cx={c.hole[0]} cy={c.hole[1]} r={HR + 0.6} fill="#4C8A3C" />
            <Circle cx={c.hole[0]} cy={c.hole[1]} r={HR} fill="#1E1E1E" />
            <Line x1={c.hole[0]} y1={c.hole[1]} x2={c.hole[0]} y2={c.hole[1] - 15} stroke="#EEE" strokeWidth={0.6} />
            <Polygon points={`${c.hole[0]},${c.hole[1] - 15} ${c.hole[0] + 7},${c.hole[1] - 12.5} ${c.hole[0]},${c.hole[1] - 10}`} fill="#E53935" />
            {aimInfo && (
              <G>
                <Line x1={b.x} y1={b.y} x2={aimInfo.x2} y2={aimInfo.y2} stroke={powColor} strokeWidth={0.9} strokeDasharray="2,1.6" strokeLinecap="round" />
                <Line x1={b.x} y1={b.y} x2={aimInfo.bx} y2={aimInfo.by} stroke="rgba(0,0,0,0.25)" strokeWidth={1.2} strokeLinecap="round" />
              </G>
            )}
            {!(done && done.sunk) && !finished && (
              <G>
                <Circle cx={b.x + 0.5} cy={b.y + 0.6} r={BR} fill="rgba(0,0,0,0.25)" />
                <Circle cx={b.x} cy={b.y} r={BR} fill="#FFFFFF" stroke="#CFCFCF" strokeWidth={0.3} />
              </G>
            )}
            <Rect x={0} y={0} width={CW} height={CH} fill="none" stroke="#2F5E25" strokeWidth={1.6} />
          </Svg>
        </View>

        {!!toast && <View pointerEvents="none" style={st.toast}><Text style={st.toastText}>{L[toast] || toast}</Text></View>}

        {done && (
          <View style={st.overlay}>
            <View style={st.card}>
              <Text style={[st.cardBig, done.strokes < c.par && { color: '#C8102E' }]}>{done.sunk ? scoreName(done.strokes, c.par, L) : L.giveup}</Text>
              <Text style={st.cardMid}>{L.strokesPar(done.strokes, c.par)}</Text>
              <Diag d={done.diag} head={L.holeHead} lang={lang} L={L} />
              <Pressable style={st.btn} onPress={nextHole}>
                <Text style={st.btnText}>{holeIdx + 1 < COURSES.length ? L.nextHole : L.seeResult}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {finished && (
          <View style={st.overlay}>
            <View style={st.card}>
              <Text style={st.cardBig}>{L.total(totalSoFar)}</Text>
              <Text style={st.cardMid}>{L.vsPar(totalPar, fmt(totalSoFar - totalPar))}{saved.newBest ? L.newBest : ''}</Text>
              <View style={st.table}>
                {scores.map((s, i) => (
                  <View key={i} style={st.cell}>
                    <Text style={st.cellHead}>{i + 1}</Text>
                    <Text style={st.cellPar}>P{COURSES[i].par}</Text>
                    <Text style={[st.cellVal, s < COURSES[i].par && { color: '#C8102E' }, s > COURSES[i].par && { color: '#1E5FB4' }]}>{s}</Text>
                  </View>
                ))}
              </View>
              <Diag d={diag} head={L.roundHead} lang={lang} L={L} top={diag && diag.top} rounds={saved.rounds} />
              <Text style={st.cardSmall}>{L.bestRounds(saved.best, saved.rounds)}</Text>
              {diag && (
                <Pressable style={st.shareBtn} onPress={() => shareOnX(L.shareText(totalSoFar, fmt(totalSoFar - totalPar), typeName(diag.t, lang)), L.shareUrl)}>
                  <Text style={st.shareText}>{L.share}</Text>
                </Pressable>
              )}
              <Pressable style={[st.btn, diag && st.btnAfterShare]} onPress={restart}><Text style={st.btnText}>{L.again}</Text></Pressable>
            </View>
          </View>
        )}
      </View>

      <Text style={st.hint}>
        {aimInfo
          ? L.power(Math.round(aimInfo.power * 100))
          : moving ? '' : !done && !finished ? L.hint : ''}
      </Text>
      {!finished && <Text style={st.best}>{L.best(saved.best, totalPar)}</Text>}
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#1F3A1A', alignItems: 'center', paddingTop: 48, userSelect: 'none' },
  head: { alignItems: 'center', marginBottom: 8 },
  headBig: { fontSize: 22, fontWeight: 'bold', color: '#FFF' },
  headSmall: { fontSize: 14, color: '#CFE5C4', marginTop: 2 },
  hint: { fontSize: 14, color: '#E5F2DE', marginTop: 10, minHeight: 20, textAlign: 'center', paddingHorizontal: 16 },
  best: { fontSize: 12, color: '#9DBF90', marginTop: 4 },
  toast: { position: 'absolute', top: '45%', left: 16, right: 16, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 12, padding: 10, alignItems: 'center' },
  toastText: { color: '#FFF', fontSize: 15, fontWeight: 'bold' },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center', padding: 14 },
  card: { backgroundColor: '#FFFDF6', borderRadius: 16, padding: 20, alignItems: 'center', width: '100%' },
  cardBig: { fontSize: 26, fontWeight: 'bold', color: '#234A1C' },
  cardMid: { fontSize: 15, color: '#3A3A3A', marginTop: 4 },
  cardSmall: { fontSize: 12, color: '#666', marginTop: 10 },
  table: { flexDirection: 'row', marginTop: 12, borderWidth: 1, borderColor: '#D8E3D2', borderRadius: 8, overflow: 'hidden' },
  cell: { alignItems: 'center', paddingVertical: 4, width: 40, borderRightWidth: 1, borderColor: '#D8E3D2' },
  cellHead: { fontSize: 12, fontWeight: 'bold', color: '#234A1C' },
  cellPar: { fontSize: 10, color: '#888' },
  cellVal: { fontSize: 16, fontWeight: 'bold', color: '#333' },
  diag: { marginTop: 12, backgroundColor: '#F1F7EC', borderRadius: 12, padding: 12, alignItems: 'center', alignSelf: 'stretch' },
  diagHead: { fontSize: 11, color: '#5F7A55' },
  diagName: { fontSize: 19, fontWeight: 'bold', color: '#2E7D32', marginTop: 3 },
  diagText: { fontSize: 13, color: '#333', lineHeight: 19, marginTop: 5, textAlign: 'center' },
  diagBasis: { fontSize: 10, color: '#6B7F63', marginTop: 6, textAlign: 'center' },
  diagTop: { fontSize: 11, color: '#333', marginTop: 6, textAlign: 'center' },
  btn: { marginTop: 14, backgroundColor: '#2E7D32', borderRadius: 22, paddingVertical: 11, paddingHorizontal: 34 },
  btnText: { color: '#FFF', fontSize: 16, fontWeight: 'bold' },
  btnAfterShare: { marginTop: 8 },
  shareBtn: { marginTop: 12, backgroundColor: '#111', borderRadius: 22, paddingVertical: 10, paddingHorizontal: 26 },
  shareText: { color: '#FFF', fontSize: 15, fontWeight: 'bold' },
});
