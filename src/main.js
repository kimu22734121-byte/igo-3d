// igo-3d メイン：画面遷移・対局の進行・CPU・棋譜・保存
import { Scene3D } from './scene/scene3d.js';
import { GoGame, BLACK, WHITE, handicapPoints, colLabel, rowLabel, groupAt } from './rules/go.js';
import { GomokuGame } from './rules/gomoku.js';
import { chooseGoMove, goHint, estimate, guessDead, japaneseEstimate, GO_LEVELS } from './ai/goai.js';
import { chooseGomokuMove, gomokuHint } from './ai/gomokuai.js';
import { AudioEngine } from './audio.js';
import { autosave, slots, loadSettings, saveSettings, toSGF, fromSGF } from './storage.js';
import { ICONS } from './ui/icons.js';
import { $, $$, h, toast, modal, modalState, seg, switchEl, fmtTime } from './ui/dom.js';

const native = window.igoNative || null; // Electron 版のみ存在
const LEVEL_NAMES = GO_LEVELS.map((l) => l.name);
const KIND_NAME = { go: '囲碁', gomoku: '五目並べ' };

const settings = loadSettings();
const audio = new AudioEngine(settings);
const scene = new Scene3D($('#gl'));

const S = {
  screen: 'title',
  rec: null, // 対局の設定と手順（保存用）
  game: null,
  token: 0,
  thinking: false,
  busy: false,
  review: null, // 棋譜再生中の手数
  redo: [],
  phase: 'idle', // play | scoring | over
  dead: new Set(),
  showJudge: false,
  pending: -1, // タッチで仮置きした点
  lastTick: performance.now(),
};

function showDemoPosition() {
  // タイトル画面の飾りの局面
  const s = 19;
  const pts = [
    [15, 3, 1], [3, 15, 2], [16, 15, 1], [3, 3, 2], [13, 2, 1], [2, 13, 2], [16, 9, 1], [9, 15, 2], [15, 14, 1], [5, 2, 2],
    [14, 15, 1], [13, 16, 2], [16, 16, 1], [2, 5, 2], [9, 9, 1], [10, 3, 2], [11, 3, 1], [10, 4, 2], [11, 2, 1], [4, 16, 2],
  ];
  const b = new Uint8Array(s * s);
  for (const [x, y, c] of pts) b[y * s + x] = c;
  scene.setPosition(b);
}

// ---------------- タイトル・種目選択 ----------------
function bindTitle() {
  $('#btn-start').addEventListener('click', () => {
    audio.start();
    audio.ui();
    showModeScreen();
  });
  $('#btn-title-settings').addEventListener('click', () => {
    audio.start();
    audio.ui();
    openSettings();
  });
  $('#btn-mode-back').addEventListener('click', () => {
    audio.ui();
    if (!$('#game-options').classList.contains('hidden')) {
      $('#game-options').classList.add('hidden');
      $('#btn-mode-go').classList.add('hidden');
      $$('.mode-card').forEach((c) => {
        c.classList.remove('sel', 'hidden');
      });
      return;
    }
    showTitle();
  });
  $$('.mode-card').forEach((card) =>
    card.addEventListener('click', () => {
      audio.ui();
      $$('.mode-card').forEach((c) => c.classList.toggle('sel', c === card));
      buildOptions(card.dataset.kind);
    })
  );
  $('#btn-mode-go').addEventListener('click', () => {
    audio.ui();
    const kind = $('#game-options').dataset.kind;
    const o = settings[kind];
    saveSettings(settings);
    startGame({
      kind,
      size: o.size,
      komi: kind === 'go' ? o.komi : 0,
      handicap: kind === 'go' ? o.handicap : 0,
      userColor: o.color,
      level: o.level,
      rule: o.rule || 'free',
      moves: [],
      times: { 1: 0, 2: 0 },
    });
  });
}

function showTitle() {
  stopThinking();
  S.screen = 'title';
  S.phase = 'idle';
  $('#hud').classList.add('hidden');
  $('#mode-screen').classList.add('hidden');
  $('#title-screen').classList.remove('hidden');
  if (scene.size !== 19) scene.buildBoard(19);
  scene.clearStones();
  showDemoPosition();
  scene.hideHint();
  scene.setMode('title');
}

function showModeScreen() {
  S.screen = 'mode';
  $('#title-screen').classList.add('hidden');
  $('#mode-screen').classList.remove('hidden');
  $('#game-options').classList.add('hidden');
  $('#btn-mode-go').classList.add('hidden');
  $$('.mode-card').forEach((c) => c.classList.remove('sel'));
}

function buildOptions(kind) {
  const f = $('#game-options');
  f.dataset.kind = kind;
  f.innerHTML = '';
  const o = settings[kind];
  const row = (label, el, note) => {
    f.append(h('label', { class: 'k' }, label), el);
    if (note) f.append(h('div', { class: 'hint-text' }, note));
  };
  const sizes = kind === 'go' ? [19, 13, 9] : [19, 15, 13];
  row('盤の大きさ', seg(sizes.map((s) => ({ label: `${s}路`, value: s })), o.size, (v) => (o.size = v)));
  row('自分の色', seg([{ label: '黒（先手）', value: 1 }, { label: '白（後手）', value: 2 }], o.color, (v) => (o.color = v)));
  if (kind === 'go') {
    const hcOpts = [{ label: 'なし', value: 0 }];
    for (let i = 2; i <= 9; i++) hcOpts.push({ label: `${i}子`, value: i });
    const komiOut = h('output', {}, komiText(o.komi));
    const setKomi = (v) => {
      o.komi = Math.max(-50, Math.min(50, Math.round(v * 2) / 2));
      komiOut.textContent = komiText(o.komi);
    };
    row(
      '置き石',
      seg(hcOpts, o.handicap, (v) => {
        o.handicap = v;
        // 置き碁ではふつうコミなし（0目半）
        setKomi(v >= 2 ? 0.5 : 6.5);
      })
    );
    row(
      'コミ',
      h('div', { class: 'num' }, h('button', { type: 'button', onclick: () => setKomi(o.komi - 0.5) }, '−'), komiOut, h('button', { type: 'button', onclick: () => setKomi(o.komi + 0.5) }, '＋'), h('button', { type: 'button', style: 'width:auto;padding:0 10px;font-size:13px', onclick: () => setKomi(6.5) }, '6目半に戻す')),
      '置き石は黒が受けます。日本ルール（地＋アゲハマで数えます）。'
    );
  } else {
    row(
      'ルール',
      seg([{ label: '自由ルール', value: 'free' }, { label: '連珠ルール', value: 'renju' }], o.rule, (v) => (o.rule = v)),
      '連珠ルールでは、黒の三三・四四・長連（6つ以上）が禁じ手になります。'
    );
  }
  row('CPUの強さ', seg(LEVEL_NAMES.map((n, i) => ({ label: n, value: i })), o.level, (v) => (o.level = v)));
  f.classList.remove('hidden');
  $('#btn-mode-go').classList.remove('hidden');
  $$('.mode-card').forEach((c) => c.classList.toggle('hidden', c.dataset.kind !== kind));
}

function komiText(k) {
  if (k === 0) return 'なし';
  const neg = k < 0;
  const a = Math.abs(k);
  const i = Math.floor(a);
  const s = a - i ? (i ? `${i}目半` : '半目') : `${i}目`;
  return (neg ? '逆コミ ' : '') + s;
}

// ---------------- 対局の開始 ----------------
function newRuleGame(rec) {
  return rec.kind === 'go' ? new GoGame({ size: rec.size, komi: rec.komi, handicap: rec.handicap }) : new GomokuGame({ size: rec.size, rule: rec.rule });
}

function startGame(rec) {
  stopThinking();
  S.rec = {
    kind: rec.kind,
    size: rec.size,
    komi: rec.komi ?? 6.5,
    handicap: rec.handicap || 0,
    userColor: rec.userColor || 1,
    level: rec.level ?? 0,
    rule: rec.rule || 'free',
    moves: [],
    times: { 1: 0, 2: 0, ...(rec.times || {}) },
    over: false,
    result: null,
  };
  S.game = newRuleGame(S.rec);
  S.redo = [];
  S.review = null;
  S.phase = 'play';
  S.dead = new Set();
  S.showJudge = false;
  S.pending = -1;
  // 手順を再現
  for (const p of rec.moves || []) {
    const r = p === -1 ? S.game.pass?.() : S.game.play(p);
    if (!r || r.ok === false) break;
    S.rec.moves.push(p);
  }
  if (S.rec.kind === 'go' && S.game.passes >= 2) S.game.passes = 0; // 終局確認の途中だった場合は対局に戻す
  S.screen = 'game';
  $('#title-screen').classList.add('hidden');
  $('#mode-screen').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  $('#score-panel').classList.add('hidden');
  $('#review-banner').classList.add('hidden');
  if (scene.size !== S.rec.size) scene.buildBoard(S.rec.size);
  scene.clearStones();
  scene.setPosition(S.game.board);
  const last = lastPlayedPoint();
  scene.setLastMove(last);
  if (S.game.winLine) scene.showWinLine(S.game.winLine);
  scene.setMode('game');
  scene.labels.visible = settings.showCoords;
  const isGo = S.rec.kind === 'go';
  $$('[data-act=pass],[data-act=judge]').forEach((b) => b.classList.toggle('hidden', !isGo));
  $$('.cap-l,.pcap').forEach((e) => e.classList.toggle('hidden', !isGo));
  // スマホでは棋譜を最初は閉じておく
  $('#kifu').classList.toggle('closed', window.innerHeight < 430);
  updateHud();
  renderKifu();
  layoutReserve();
  saveAuto();
  if (S.game.over) {
    S.phase = 'over';
  } else if (!S.rec.moves.length) {
    toast(`${KIND_NAME[S.rec.kind]} ${S.rec.size}路　対局開始　あなたは${S.rec.userColor === 1 ? '黒' : '白'}です`);
  }
  maybeCpu();
}

function lastPlayedPoint() {
  const m = S.game.moves;
  return m.length ? m[m.length - 1].point : -1;
}

const isUserTurn = () => S.game && S.game.toPlay === S.rec.userColor;

// ---------------- 盤の操作 ----------------
function bindBoardInput() {
  const cv = $('#gl');
  let down = null;
  cv.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') {
      // 指でなぞると薄い石がついてくる（離した後、同じ場所をもう一度タップで確定）
      if (!down || !canUserPlay() || !settings.touchConfirm) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10 && !down.dragging) return;
      down.dragging = true;
      const p = scene.pickPoint(e.clientX, e.clientY);
      if (p >= 0 && S.game.board[p] === 0) {
        S.pending = p;
        scene.showGhost(p, S.rec.userColor);
      }
      return;
    }
    if (!canUserPlay()) return scene.hideGhost();
    const p = scene.pickPoint(e.clientX, e.clientY);
    if (p >= 0 && S.game.board[p] === 0) scene.showGhost(p, S.rec.userColor);
    else scene.hideGhost();
  });
  cv.addEventListener('pointerleave', () => S.pending < 0 && scene.hideGhost());
  cv.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  cv.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const dragging = down.dragging;
    down = null;
    if (dragging) {
      if (S.pending >= 0) toast('もう一度タップすると石を置きます', 1200);
      return;
    }
    if (moved > 14) return;
    onBoardTap(e);
  });
}

function canUserPlay() {
  return S.screen === 'game' && S.phase === 'play' && !S.busy && !S.thinking && S.review == null && isUserTurn() && !S.game.over && !modalState.open;
}

function onBoardTap(e) {
  if (S.screen !== 'game') return;
  const p = scene.pickPoint(e.clientX, e.clientY);
  if (S.phase === 'scoring') {
    if (p >= 0 && S.game.board[p]) toggleDead(p);
    return;
  }
  if (S.review != null) return;
  if (!canUserPlay()) {
    if (S.thinking) toast('CPUが考えています…', 1000);
    return;
  }
  if (p < 0) {
    S.pending = -1;
    scene.hideGhost();
    return;
  }
  const chk = S.game.check(p);
  if (!chk.ok) {
    S.pending = -1;
    scene.hideGhost();
    if (S.game.board[p] === 0) toast(chk.reason);
    return;
  }
  // タッチ操作：1回目で薄い石を表示、同じ場所をもう一度タップで確定
  if (e.pointerType !== 'mouse' && settings.touchConfirm && S.pending !== p) {
    S.pending = p;
    scene.showGhost(p, S.rec.userColor);
    return;
  }
  S.pending = -1;
  userPlay(p);
}

async function userPlay(p) {
  S.redo = [];
  await playMove(p);
  maybeCpu();
}

async function playMove(p) {
  const g = S.game;
  const color = g.toPlay;
  const res = g.play(p);
  if (!res.ok) {
    toast(res.reason || '打てません');
    return false;
  }
  S.busy = true;
  S.rec.moves.push(p);
  clearJudge();
  scene.hideHint();
  renderKifu();
  updateHud();
  await scene.placeStone(p, color);
  if (res.captured && res.captured.length) {
    audio.pickup(res.captured.length);
    await scene.captureStones(res.captured);
  }
  S.busy = false;
  updateHud();
  saveAuto();
  if (g.over) onGomokuEnd();
  return true;
}

async function doPass(byUser) {
  const g = S.game;
  const color = g.toPlay;
  const r = g.pass();
  S.rec.moves.push(-1);
  clearJudge();
  scene.hideHint();
  scene.setLastMove(-1);
  renderKifu();
  updateHud();
  saveAuto();
  toast(`${byUser ? 'あなた' : 'CPU'}（${color === 1 ? '黒' : '白'}）がパスしました`);
  if (r.bothPassed) {
    await enterScoring();
    return;
  }
  maybeCpu();
}

// ---------------- CPU ----------------
function stopThinking() {
  S.token++;
  S.thinking = false;
  $('.thinking')?.classList.add('hidden');
}

async function maybeCpu() {
  if (S.screen !== 'game' || S.phase !== 'play' || S.game.over || S.review != null) return;
  if (S.game.toPlay === S.rec.userColor) return;
  const token = ++S.token;
  S.thinking = true;
  $('.thinking').classList.remove('hidden');
  updateHud();
  let res;
  try {
    const snapshot = S.game.clone();
    res = S.rec.kind === 'go' ? await chooseGoMove(snapshot, S.rec.level) : await chooseGomokuMove(snapshot, S.rec.level);
  } catch (err) {
    console.error(err);
    res = { move: -1 };
  }
  if (token !== S.token) return; // 待った等で取り消された
  S.thinking = false;
  $('.thinking').classList.add('hidden');
  if (res.resign) {
    endGame({ winner: S.rec.userColor, reason: 'resign', resignBy: 3 - S.rec.userColor });
    return;
  }
  if (res.move === -1) {
    if (S.rec.kind === 'go') await doPass(false);
    return;
  }
  await playMove(res.move);
  maybeCpu();
}

// ---------------- 終局 ----------------
function onGomokuEnd() {
  const g = S.game;
  if (g.winLine) scene.showWinLine(g.winLine);
  endGame(g.result);
}

function resultText(result) {
  const cn = (c) => (c === 1 ? '黒' : '白');
  if (!result) return '';
  if (result.reason === 'resign') return `${cn(result.winner)}の中押し勝ち`;
  if (result.reason === 'five') return `${cn(result.winner)}の勝ち（五目）`;
  if (result.reason === 'full') return '引き分け';
  if (result.reason === 'score') {
    const d = Math.abs(result.diff);
    if (d === 0) return '持碁（引き分け）';
    const i = Math.floor(d);
    const half = d - i > 0;
    const t = half ? (i ? `${i}目半` : '半目') : `${i}目`;
    return `${cn(result.winner)}の${t}勝ち`;
  }
  return '';
}

async function endGame(result, detailHtml = '') {
  S.phase = 'over';
  S.rec.over = true;
  S.rec.result = result;
  S.game.over = true;
  stopThinking();
  autosave.clear();
  updateHud();
  const youWin = result.winner === S.rec.userColor;
  const draw = !result.winner;
  setTimeout(() => audio.fanfare(youWin), 200);
  const big = draw ? '引き分け' : youWin ? 'あなたの勝ち' : 'CPUの勝ち';
  const v = await modal({
    title: '終局',
    body: `<div class="result-big">${big}</div><div class="result-sub">${resultText(result)}</div>${detailHtml}`,
    buttons: [
      { label: '盤面を見る', value: 'view' },
      { label: 'タイトルへ', value: 'title' },
      { label: 'もう一局', value: 'again', primary: true },
    ],
  });
  if (v === 'again') {
    startGame({ ...S.rec, moves: [], times: { 1: 0, 2: 0 }, over: false, result: null });
  } else if (v === 'title') showTitle();
}

// 囲碁：両者パス → 死に石の確認 → 地の計算
async function enterScoring() {
  S.phase = 'scoring';
  stopThinking();
  toast('終局です。地を数えています…', 1500);
  const { dead } = await guessDead(S.game);
  S.dead = dead;
  showScoring();
}

function toggleDead(p) {
  const g = groupAt(S.game.board, S.game.size, p);
  const isDead = S.dead.has(p);
  for (const s of g.stones) isDead ? S.dead.delete(s) : S.dead.add(s);
  audio.click(0.4);
  showScoring();
}

function showScoring() {
  const g = S.game;
  const sc = g.score(S.dead);
  const own = new Float32Array(g.board.length);
  for (let p = 0; p < own.length; p++) {
    if (sc.owner[p] === 1) own[p] = 1;
    else if (sc.owner[p] === 2) own[p] = -1;
  }
  scene.clearOverlay();
  scene.showOwnership(own, { dead: S.dead, threshold: 0.5 });
  const panel = $('#score-panel');
  panel.innerHTML = '';
  panel.append(
    h('h3', {}, '終局：地の確認'),
    h('div', {}, '死んでいる石をタップすると、生き／死にを切り替えられます。'),
    h(
      'table',
      { html: `<tr><td></td><td>黒</td><td>白</td></tr><tr><td>地</td><td>${sc.territory[1]}</td><td>${sc.territory[2]}</td></tr><tr><td>アゲハマ（死に石含む）</td><td>${sc.prisoners[1]}</td><td>${sc.prisoners[2]}</td></tr><tr><td>コミ</td><td></td><td>${g.komi}</td></tr><tr><td><b>合計</b></td><td><b>${sc.black}</b></td><td><b>${sc.white}</b></td></tr>` }
    ),
    h('div', { class: 'row-btn' }, h('button', { class: 'pbtn', onclick: resumeFromScoring }, '対局再開'), h('button', { class: 'pbtn primary', onclick: confirmScore }, 'この結果で確定'))
  );
  panel.classList.remove('hidden');
}

function resumeFromScoring() {
  $('#score-panel').classList.add('hidden');
  scene.clearOverlay();
  S.phase = 'play';
  S.game.passes = 0;
  S.game.over = false;
  S.dead = new Set();
  toast('対局を再開します');
  updateHud();
  maybeCpu();
}

function confirmScore() {
  const g = S.game;
  const sc = g.score(S.dead);
  $('#score-panel').classList.add('hidden');
  const diff = sc.black - sc.white;
  const result = { winner: diff > 0 ? 1 : diff < 0 ? 2 : 0, reason: 'score', diff, black: sc.black, white: sc.white };
  const detail = `<table class="result-table"><tr><td></td><td>黒</td><td>白</td></tr><tr><td>地</td><td>${sc.territory[1]}</td><td>${sc.territory[2]}</td></tr><tr><td>アゲハマ</td><td>${sc.prisoners[1]}</td><td>${sc.prisoners[2]}</td></tr><tr><td>コミ</td><td>-</td><td>${g.komi}</td></tr><tr><td>合計</td><td>${sc.black}</td><td>${sc.white}</td></tr></table>`;
  endGame(result, detail);
}

// ---------------- メニュー ----------------
const MENU = [
  ['newgame', '新規\n対局'],
  ['save', '保存\n読込'],
  ['undo', '待った'],
  ['resume', '再開'],
  ['hint', 'ヒント'],
  ['judge', '形勢'],
  ['pass', 'パス'],
  ['resign', '投了'],
  ['gap'],
  ['settings', '設定'],
  ['quit', '終了'],
];

function buildMenu() {
  const nav = $('#menu');
  for (const [act, label] of MENU) {
    if (act === 'gap') {
      nav.append(h('div', { class: 'gap' }));
      continue;
    }
    const b = h('button', { class: 'mbtn', 'data-act': act, title: label.replace('\n', ''), html: `${ICONS[act]}<span class="ml">${label.replace('\n', '<br>')}</span>` });
    b.addEventListener('click', () => {
      audio.start();
      audio.ui();
      onMenu(act);
    });
    nav.append(b);
  }
}

async function onMenu(act) {
  if (S.screen !== 'game') return;
  if (S.busy && act !== 'settings') return;
  switch (act) {
    case 'newgame': {
      const v = await modal({
        title: '新規対局',
        body: '<p style="text-align:center">今の対局をやめて、新しい対局を始めますか？</p>',
        buttons: [
          { label: 'キャンセル', value: null },
          { label: '同じ設定で始める', value: 'same' },
          { label: '設定を選ぶ', value: 'choose', primary: true },
        ],
      });
      if (v === 'same') startGame({ ...S.rec, moves: [], times: { 1: 0, 2: 0 }, over: false, result: null });
      else if (v === 'choose') {
        stopThinking();
        autosave.clear();
        $('#hud').classList.add('hidden');
        S.screen = 'mode';
        $('#mode-screen').classList.remove('hidden');
        $$('.mode-card').forEach((c) => c.classList.toggle('sel', c.dataset.kind === S.rec.kind));
        buildOptions(S.rec.kind);
      }
      break;
    }
    case 'save':
      openSaveLoad();
      break;
    case 'undo':
      undo();
      break;
    case 'resume':
      resume();
      break;
    case 'hint':
      hint();
      break;
    case 'judge':
      judge();
      break;
    case 'pass':
      if (!canUserPlay()) return toast(S.thinking ? 'CPUが考えています…' : '今はパスできません');
      S.redo = [];
      doPass(true);
      break;
    case 'resign': {
      if (S.phase !== 'play' || S.game.over) return toast('対局中ではありません');
      const v = await modal({
        title: '投了',
        body: '<p style="text-align:center">投了しますか？</p>',
        buttons: [
          { label: 'キャンセル', value: null },
          { label: '投了する', value: 'yes', primary: true },
        ],
      });
      if (v === 'yes') endGame({ winner: 3 - S.rec.userColor, reason: 'resign', resignBy: S.rec.userColor });
      break;
    }
    case 'settings':
      openSettings();
      break;
    case 'quit': {
      const buttons = [
        { label: 'キャンセル', value: null },
        { label: 'タイトルへ戻る', value: 'title', primary: true },
      ];
      if (native) buttons.push({ label: 'アプリを終了', value: 'exit' });
      const v = await modal({
        title: '終了',
        body: `<p style="text-align:center">${S.phase === 'over' ? 'タイトルに戻りますか？' : '対局を中断します。<br>途中の対局は自動保存され、次に開いたときに続きから遊べます。'}</p>`,
        buttons,
      });
      if (v === 'title') {
        saveAuto();
        showTitle();
      } else if (v === 'exit') {
        saveAuto();
        native.quit();
      }
      break;
    }
  }
}

function rebuildFromMoves(moves) {
  const g = newRuleGame(S.rec);
  const done = [];
  for (const p of moves) {
    const r = p === -1 ? g.pass() : g.play(p);
    if (!r.ok) break;
    done.push(p);
  }
  if (g.passes >= 2) g.passes = 0;
  S.game = g;
  S.rec.moves = done;
  S.rec.over = false;
  S.rec.result = null;
  S.phase = g.over ? 'over' : 'play';
  scene.clearOverlay();
  scene.setPosition(g.board);
  scene.setLastMove(lastPlayedPoint());
  if (g.winLine) scene.showWinLine(g.winLine);
}

function undo() {
  if (S.review != null) exitReview();
  if (S.phase === 'scoring') {
    $('#score-panel').classList.add('hidden');
    S.phase = 'play';
  }
  stopThinking();
  const moves = S.rec.moves.slice();
  const g0 = newRuleGame(S.rec);
  const firstColor = g0.toPlay;
  const colorAt = (i) => (i % 2 === 0 ? firstColor : 3 - firstColor);
  const popped = [];
  // 自分の手を1つ取り消し、自分の手番まで戻す
  let removedUser = false;
  while (moves.length) {
    const i = moves.length - 1;
    const c = colorAt(i);
    popped.unshift(moves.pop());
    if (c === S.rec.userColor) {
      removedUser = true;
      break;
    }
  }
  if (!removedUser) {
    toast('戻せる手がありません');
    maybeCpu();
    return;
  }
  S.redo = popped.concat(S.redo);
  rebuildFromMoves(moves);
  renderKifu();
  updateHud();
  saveAuto();
  toast('待った：1手戻しました', 1200);
  maybeCpu();
}

async function resume() {
  if (S.review != null) {
    exitReview();
    toast('対局に戻りました', 1200);
    return;
  }
  if (S.phase === 'scoring') {
    resumeFromScoring();
    return;
  }
  if (S.redo.length && !S.thinking) {
    // 待ったで戻した手を打ち直す（次の自分の手番まで）
    stopThinking();
    while (S.redo.length) {
      const p = S.redo.shift();
      if (p === -1) {
        const r = S.game.pass();
        S.rec.moves.push(-1);
        if (r.bothPassed) {
          S.game.passes = 0;
        }
      } else if (!(await playMove(p))) break;
      if (isUserTurn()) break;
    }
    renderKifu();
    updateHud();
    saveAuto();
    toast('戻した手を再開しました', 1200);
    maybeCpu();
    return;
  }
  toast('再開できる手はありません（待った・棋譜再生・終局確認のあとに使えます）', 2400);
}

let hintBusy = false;
async function hint() {
  if (!canUserPlay()) return toast(S.thinking ? 'CPUが考えています…' : 'あなたの手番で使えます');
  if (hintBusy) return;
  hintBusy = true;
  toast('ヒントを考えています…', 1600);
  try {
    const snap = S.game.clone();
    const res = S.rec.kind === 'go' ? await goHint(snap) : await gomokuHint(snap);
    if (S.game.moves.length !== snap.moves.length) return;
    if (res.move < 0) toast('ヒント：パスしてもよさそうです');
    else {
      scene.showHint(res.move);
      const x = res.move % S.game.size, y = (res.move / S.game.size) | 0;
      toast(`ヒント：${colLabel(S.game.size, x)}の${rowLabel(S.game.size, y)}（青い輪）`);
    }
  } finally {
    hintBusy = false;
  }
}

function clearJudge() {
  if (S.showJudge) {
    S.showJudge = false;
    scene.clearOverlay();
    $('[data-act=judge]').classList.remove('on');
  }
}

async function judge() {
  if (S.rec.kind !== 'go') return;
  if (S.showJudge) return clearJudge();
  if (S.phase !== 'play') return;
  toast('形勢を判断しています…', 1500);
  const { ownership } = await estimate(S.game.clone(), S.game.size <= 9 ? 500 : 300);
  const j = japaneseEstimate(S.game, ownership);
  S.showJudge = true;
  $('[data-act=judge]').classList.add('on');
  scene.showOwnership(ownership, { threshold: 0.3 });
  const lead = Math.abs(j.diff);
  const who = j.diff > 0 ? '黒' : '白';
  const youLead = (j.diff > 0 ? 1 : 2) === S.rec.userColor;
  toast(lead < 1 ? '形勢：ほぼ互角です（目安）' : `形勢：${who}が約${Math.round(lead)}目リード（${youLead ? 'あなた' : 'CPU'}が優勢・目安）`, 4000);
}

// ---------------- 棋譜 ----------------
function bindKifu() {
  $('#kifu-toggle').addEventListener('click', () => {
    $('#kifu').classList.toggle('closed');
    layoutReserve();
  });
  $$('.kifu-nav button').forEach((b) =>
    b.addEventListener('click', () => {
      const n = S.rec ? S.rec.moves.length : 0;
      const cur = S.review == null ? n : S.review;
      const to = { first: 0, prev: cur - 1, next: cur + 1, last: n }[b.dataset.nav];
      setReview(Math.max(0, Math.min(n, to)));
    })
  );
  $('#review-exit').addEventListener('click', exitReview);
  $('#kifu-list').addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (li) setReview(+li.dataset.n);
  });
}

function setReview(n) {
  if (!S.rec) return;
  if (S.phase === 'scoring') return;
  if (n >= S.rec.moves.length) return exitReview();
  if (S.review == null) stopThinking();
  S.review = n;
  const g = newRuleGame(S.rec);
  for (let i = 0; i < n; i++) {
    const p = S.rec.moves[i];
    p === -1 ? g.pass() : g.play(p);
  }
  scene.hideHint();
  clearJudge();
  scene.clearOverlay();
  scene.setPosition(g.board);
  scene.setLastMove(n ? S.rec.moves[n - 1] : -1);
  $('#review-banner').classList.remove('hidden');
  $('#review-banner b').textContent = `${n}手目`;
  renderKifu();
}

function exitReview() {
  if (S.review == null) return;
  S.review = null;
  $('#review-banner').classList.add('hidden');
  scene.setPosition(S.game.board);
  scene.setLastMove(lastPlayedPoint());
  if (S.game.winLine) scene.showWinLine(S.game.winLine);
  renderKifu();
  maybeCpu();
}

function kifuLine(i, p, color) {
  const n = String(i + 1).padStart(3, ' ');
  const st = color === 1 ? '●' : '○';
  if (p === -1) return `${n}:${st} パス`;
  const s = S.rec.size;
  const x = p % s, y = (p / s) | 0;
  return `${n}:${st}(${colLabel(s, x).padStart(2, ' ')},${rowLabel(s, y)})`;
}

function renderKifu() {
  const ol = $('#kifu-list');
  ol.innerHTML = '';
  if (!S.rec) return;
  const first = newRuleGame(S.rec).toPlay;
  const frag = document.createDocumentFragment();
  const cur = S.review == null ? S.rec.moves.length : S.review;
  S.rec.moves.forEach((p, i) => {
    const c = i % 2 === 0 ? first : 3 - first;
    const li = h('li', { 'data-n': i + 1 }, kifuLine(i, p, c));
    if (i + 1 === cur) li.classList.add('cur');
    frag.append(li);
  });
  ol.append(frag);
  const curEl = ol.querySelector('.cur');
  if (curEl) curEl.scrollIntoView({ block: 'nearest' });
  else ol.scrollTop = ol.scrollHeight;
}

// ---------------- 表示 ----------------
function updateHud() {
  if (!S.rec) return;
  const u = S.rec.userColor, c = 3 - u;
  const top = $('#plate-top'), bot = $('#plate-bottom');
  top.querySelector('.pstone').dataset.c = c;
  bot.querySelector('.pstone').dataset.c = u;
  top.querySelector('.pname').textContent = LEVEL_NAMES[S.rec.level];
  bot.querySelector('.pname').textContent = 'あなた';
  top.querySelector('.ptime').textContent = fmtTime(S.rec.times[c] || 0);
  bot.querySelector('.ptime').textContent = fmtTime(S.rec.times[u] || 0);
  const caps = S.game.captures || { 1: 0, 2: 0 };
  top.querySelector('.pcap').textContent = caps[c];
  bot.querySelector('.pcap').textContent = caps[u];
  const playing = S.phase === 'play' && !S.game.over;
  top.classList.toggle('turn', playing && S.game.toPlay === c);
  bot.classList.toggle('turn', playing && S.game.toPlay === u);
}

function tick() {
  const now = performance.now();
  const dt = now - S.lastTick;
  S.lastTick = now;
  if (S.screen !== 'game' || S.phase !== 'play' || S.game.over || S.review != null || modalState.open || document.hidden) return;
  S.rec.times[S.game.toPlay] = (S.rec.times[S.game.toPlay] || 0) + dt;
  const u = S.rec.userColor;
  const el = S.game.toPlay === u ? $('#plate-bottom .ptime') : $('#plate-top .ptime');
  el.textContent = fmtTime(S.rec.times[S.game.toPlay]);
  // 時間も時々保存
  if (Math.random() < 0.02) saveAuto();
}

function layoutReserve() {
  if (S.screen !== 'game') return;
  const top = $('#plate-top').getBoundingClientRect();
  const bot = $('#plate-bottom').getBoundingClientRect();
  const menu = $('#menu').getBoundingClientRect();
  const W = window.innerWidth;
  document.documentElement.style.setProperty('--menu-w', `${W - menu.left}px`);
  const H = window.innerHeight;
  const compact = H <= 560; // スマホ横向き：プレートは左上にある
  const R = compact
    ? { top: 4, bottom: 4, right: W - menu.left + 4, left: Math.max(top.right, bot.right) + 6 }
    : { top: top.bottom + 2, bottom: H - bot.top + 2, right: W - menu.left + 4, left: 0 };
  scene.compact = compact;
  // 横に余裕があるときは、棋譜パネルと盤が重ならないよう左側も空ける
  const kifu = $('#kifu').getBoundingClientRect();
  const availH = H - R.top - R.bottom;
  if (!compact && W - R.right - kifu.right - 8 >= availH * 1.18) R.left = kifu.right + 8;
  scene.setReserve(R);
  document.documentElement.style.setProperty('--board-cx', `${(R.left + W - R.right) / 2}px`);
}

function saveAuto() {
  if (!S.rec || S.screen !== 'game') return;
  if (S.rec.over) return autosave.clear();
  autosave.save({ ...S.rec, savedAt: Date.now() });
}

// ---------------- 設定 ----------------
function openSettings() {
  const body = h('div', { class: 'settings-grid' });
  const persist = () => {
    saveSettings(settings);
    audio.apply();
  };
  const vol = (key) => {
    const r = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: settings[key] });
    r.addEventListener('input', () => {
      settings[key] = +r.value;
      persist();
    });
    r.addEventListener('change', () => key === 'seVol' && audio.click());
    return r;
  };
  body.append(
    h('label', { class: 'k' }, 'BGM'),
    switchEl(settings.bgmOn, (v) => {
      settings.bgmOn = v;
      persist();
    }),
    vol('bgmVol'),
    h('label', { class: 'k' }, '効果音'),
    switchEl(settings.seOn, (v) => {
      settings.seOn = v;
      persist();
    }),
    vol('seVol'),
    h('label', { class: 'k' }, '環境音（鹿威し）'),
    switchEl(settings.ambOn, (v) => {
      settings.ambOn = v;
      persist();
    }),
    h('span', { style: 'font-size:12px;color:#b9ae96' }, 'BGMの音量に連動します'),
    h('label', { class: 'k' }, 'タッチで2回タップして確定'),
    switchEl(settings.touchConfirm, (v) => {
      settings.touchConfirm = v;
      persist();
    }),
    h('span', { style: 'font-size:12px;color:#b9ae96' }, 'スマホで打ち間違いを防ぎます'),
    h('label', { class: 'k' }, '盤の座標を表示'),
    switchEl(settings.showCoords, (v) => {
      settings.showCoords = v;
      persist();
      if (scene.labels && S.screen === 'game') scene.labels.visible = v;
    }),
    h('span')
  );
  if (S.screen === 'game' && S.rec) {
    body.append(
      h('label', { class: 'k' }, 'CPUの強さ（この対局）'),
      h('div', { style: 'grid-column: 2 / -1' }, seg(LEVEL_NAMES.map((n, i) => ({ label: n, value: i })), S.rec.level, (v) => {
        S.rec.level = v;
        settings[S.rec.kind].level = v;
        persist();
        updateHud();
        saveAuto();
      }))
    );
  }
  body.append(h('div', { style: 'grid-column:1/-1;font-size:12px;color:#a89d86;margin-top:4px' }, '盤の大きさ・手番・置き石・コミ・ルールは「スタート」→ 種目選択の画面で選べます。'));
  modal({ title: '設定', body, buttons: [{ label: '閉じる', value: null, primary: true }] });
}

// ---------------- 保存・読込 ----------------
function recSummary(r) {
  if (!r) return '（空き）';
  const d = new Date(r.savedAt || Date.now());
  const ds = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${KIND_NAME[r.kind]} ${r.size}路・${r.moves.length}手${r.over ? '（終局）' : ''}・CPU ${LEVEL_NAMES[r.level]}　${ds}`;
}

function openSaveLoad() {
  const body = h('div');
  const list = h('div', { class: 'slot-list' });
  let closeFn = null;
  const render = () => {
    list.innerHTML = '';
    slots.list().forEach((r, i) => {
      list.append(
        h(
          'div',
          { class: 'slot' },
          h('div', { class: 'sd' }, h('b', {}, `記録${i + 1}`), recSummary(r)),
          h('button', {
            onclick: () => {
              slots.save(i, { ...S.rec });
              audio.click(0.6);
              toast(`記録${i + 1}に保存しました`);
              render();
            },
          }, '保存'),
          h('button', {
            disabled: !r,
            onclick: () => {
              closeFn && closeFn(null);
              startGame(r);
              toast(`記録${i + 1}を読み込みました`);
            },
          }, '読込')
        )
      );
    });
  };
  render();
  const fileRow = h(
    'div',
    { class: 'file-row' },
    h('button', { class: 'pbtn', onclick: exportFile }, '棋譜ファイルに書き出す（SGF）'),
    h('button', { class: 'pbtn', onclick: () => importFile(() => closeFn && closeFn(null)) }, '棋譜ファイルを読み込む')
  );
  body.append(list, fileRow);
  modal({ title: '保存・読込', body, buttons: [{ label: '閉じる', value: null, primary: true }], onOpen: (_, close) => (closeFn = close) });
}

async function exportFile() {
  const rec = { ...S.rec, handicapPoints: S.rec.kind === 'go' ? handicapPoints(S.rec.size, S.rec.handicap) : [], resultText: S.rec.result ? resultText(S.rec.result) : '' };
  const sgf = toSGF(rec, { cpuName: `CPU（${LEVEL_NAMES[S.rec.level]}）` });
  const d = new Date();
  const name = `igo-3d_${S.rec.kind === 'go' ? 'igo' : 'gomoku'}_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.sgf`;
  if (native) {
    const r = await native.saveFile(name, sgf);
    if (r) toast('棋譜ファイルを保存しました');
    return;
  }
  const blob = new Blob([sgf], { type: 'application/x-go-sgf' });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
  toast('棋譜ファイルを書き出しました');
}

async function importFile(done) {
  const load = (text) => {
    try {
      const rec = fromSGF(text);
      if (![9, 13, 15, 19].includes(rec.size)) throw new Error(`${rec.size}路盤には対応していません`);
      done && done();
      startGame(rec);
      toast('棋譜ファイルを読み込みました');
    } catch (err) {
      toast('読み込めませんでした：' + err.message, 3000);
    }
  };
  if (native) {
    const text = await native.openFile();
    if (text) load(text);
    return;
  }
  const inp = h('input', { type: 'file', accept: '.sgf,text/plain,application/x-go-sgf' });
  inp.addEventListener('change', async () => {
    const f = inp.files[0];
    if (f) load(await f.text());
  });
  inp.click();
}

// ---------------- 起動 ----------------
function boot() {
  if (native) document.body.classList.add('is-native');
  if (native) $('#btn-download').remove();

  scene.buildBoard(19);
  showDemoPosition();
  scene.setMode('title');
  scene.onImpact = () => audio.click();
  requestAnimationFrame(() => setTimeout(() => $('#loading').classList.add('done'), 300));

  // 最初の操作で音を出せるようにする
  const unlock = () => {
    audio.start();
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);

  buildMenu();
  bindTitle();
  bindBoardInput();
  bindKifu();
  setInterval(tick, 250);
  window.addEventListener('resize', layoutReserve);
  window.addEventListener('beforeunload', () => saveAuto());
  document.addEventListener('visibilitychange', () => document.hidden && saveAuto());

  // 自動保存の続きがあれば確認
  setTimeout(async () => {
    const a = autosave.load();
    if (a && !a.over && a.moves) {
      const desc = `${KIND_NAME[a.kind]}　${a.size}路　${a.moves.length}手目まで（CPU：${LEVEL_NAMES[a.level]}）`;
      const v = await modal({
        title: '前回の対局があります',
        body: `<p style="text-align:center">${desc}</p><p style="text-align:center">続きから再開しますか？</p>`,
        buttons: [
          { label: '新しく始める', value: 'new' },
          { label: '続きから', value: 'resume', primary: true },
        ],
        dismissible: false,
      });
      audio.start();
      if (v === 'resume') startGame(a);
      else autosave.clear();
    }
  }, 500);
}
boot();

// デバッグ・テスト用
window.__igo = { S, scene, startGame, settings, userPlay };
