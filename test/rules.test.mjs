// ルールエンジンとCPUの簡単なテスト:  node test/rules.test.mjs
import assert from 'node:assert/strict';
import { GoGame, BLACK, WHITE, pointLabel, handicapPoints } from '../src/rules/go.js';
import { GomokuGame } from '../src/rules/gomoku.js';
import { chooseGoMove } from '../src/ai/goai.js';
import { chooseGomokuMove } from '../src/ai/gomokuai.js';

const P = (s, x, y) => y * s + x;
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await t('囲碁: 石を取る', () => {
  const g = new GoGame({ size: 9 });
  // 黒で白1子を囲む
  g.play(P(9, 1, 0)); g.play(P(9, 1, 1)); g.play(P(9, 0, 1)); g.play(P(9, 8, 8));
  g.play(P(9, 2, 1)); g.play(P(9, 8, 7));
  const r = g.play(P(9, 1, 2));
  assert.deepEqual(r.captured, [P(9, 1, 1)]);
  assert.equal(g.captures[BLACK], 1);
});

await t('囲碁: コウ', () => {
  const g = new GoGame({ size: 9 });
  const s = 9;
  // 黒: (1,0)(0,1)(1,2) 白: (2,0)(3,1)(2,2) 白(2,1)… 黒(2,1)で取り, 白すぐ取り返し不可
  const seq = [[1,0],[2,0],[0,1],[3,1],[1,2],[2,2],[8,8],[1,1],[2,1]];
  for (const [x,y] of seq) assert.ok(g.play(P(s,x,y)).ok, `${x},${y}`);
  assert.equal(g.board[P(s,1,1)], 0);
  assert.equal(g.check(P(s,1,1)).ok, false);
  g.play(P(s,8,0)); g.play(P(s,7,0));
  assert.equal(g.check(P(s,1,1)).ok, true);
});

await t('囲碁: 自殺手禁止', () => {
  const g = new GoGame({ size: 9 });
  g.play(P(9,1,0)); g.play(P(9,8,8)); g.play(P(9,0,1)); 
  assert.equal(g.check(P(9,0,0)).ok, false);
});

await t('囲碁: 地の計算（日本ルール）', () => {
  const g = new GoGame({ size: 9, komi: 6.5 });
  // 黒が x=0..3、白が x=5..8 の列を占める
  for (let y = 0; y < 9; y++) { g.play(P(9,3,y)); g.play(P(9,5,y)); }
  const sc = g.score();
  assert.equal(sc.territory[BLACK], 27);
  assert.equal(sc.territory[WHITE], 27);
  assert.equal(sc.diff, -6.5);
});

await t('囲碁: 置き石と座標', () => {
  assert.equal(handicapPoints(19, 9).length, 9);
  assert.equal(pointLabel(19, P(19, 0, 18)), '19,一');
  const g = new GoGame({ size: 19, handicap: 4 });
  assert.equal(g.toPlay, WHITE);
});

await t('五目並べ: 5つで勝ち', () => {
  const g = new GomokuGame({ size: 15 });
  for (let i = 0; i < 4; i++) { g.play(P(15, i, 0)); g.play(P(15, i, 5)); }
  const r = g.play(P(15, 4, 0));
  assert.ok(r.win); assert.equal(g.result.winner, BLACK); assert.equal(g.winLine.length, 5);
});

await t('五目並べ: 連珠の禁じ手（三三・四四・長連）', () => {
  const s = 15;
  const mk = (blacks) => { const g = new GomokuGame({ size: s, rule: 'renju' }); for (const [x,y] of blacks) g.board[P(s,x,y)] = 1; return g; };
  // 三三
  let g = mk([[6,7],[7,7],[8,8],[8,9]]);
  assert.equal(g.forbiddenReason(P(s,8,7)), '三三');
  // 四四
  g = mk([[4,7],[5,7],[6,7],[8,4],[8,5],[8,6]]);
  assert.equal(g.forbiddenReason(P(s,8,7)), '四四');
  // 長連
  g = mk([[2,7],[3,7],[4,7],[6,7],[7,7]]);
  assert.equal(g.forbiddenReason(P(s,5,7)), '長連（6つ以上）');
  // 自由ルールでは禁じ手なし
  g = new GomokuGame({ size: s }); g.board[P(s,6,7)]=1; g.board[P(s,7,7)]=1; g.board[P(s,8,8)]=1; g.board[P(s,8,9)]=1;
  assert.equal(g.check(P(s,8,7)).ok, true);
});

globalThis.performance ??= { now: () => Date.now() };
await t('CPU: 囲碁の各レベルが合法手を返す', async () => {
  for (let lv = 0; lv < 5; lv++) {
    const g = new GoGame({ size: 9 });
    g.play(P(9,4,4));
    const t0 = Date.now();
    const r = await chooseGoMove(g, lv);
    assert.ok(r.move >= 0 && g.isLegal(r.move), `level ${lv}`);
    console.log(`   level ${lv}: move ${pointLabel(9, r.move)} (${Date.now()-t0}ms)`);
  }
});

// 中級以上は時間で打ち切るモンテカルロ探索で、勝勢では取りを急がないことがあり結果が実行環境で変わるため、
// 確実に「取る手」を選ぶかは初級（1手読みの評価）で確認する
await t('CPU: 囲碁 アタリの石を取る（初級）', async () => {
  const g = new GoGame({ size: 9 });
  // 白1子(4,4)を黒が3方向から囲む → 黒が(4,5)で取るべき
  for (const [b,w] of [[[4,3],[4,4]],[[3,4],[0,8]],[[5,4],[8,0]]]) { g.play(P(9,...b)); g.play(P(9,...w)); }
  for (let i = 0; i < 5; i++) {
    const r = await chooseGoMove(g, 1);
    assert.equal(r.move, P(9,4,5));
  }
});

await t('CPU: 五目並べ 四を止める / 五を作る', async () => {
  for (let lv = 0; lv < 5; lv++) {
    const g = new GomokuGame({ size: 15 });
    for (const [b, w] of [[[7,7],[0,0]],[[7,8],[0,2]],[[7,9],[0,4]],[[7,10],[14,14]]]) { g.play(P(15,...b)); g.play(P(15,...w)); }
    // 黒の四 (7,7..10) → 白番ではないので黒番: 黒は五を作る
    const r = await chooseGomokuMove(g, lv);
    assert.ok([P(15,7,6), P(15,7,11)].includes(r.move), `lv${lv}`);
  }
  const g = new GomokuGame({ size: 15 });
  for (const [b, w] of [[[7,7],[0,0]],[[7,8],[0,2]],[[7,9],[0,4]],[[7,10]]]) { g.play(P(15,...b)); if (w) g.play(P(15,...w)); }
  const r = await chooseGomokuMove(g, 3);
  assert.ok([P(15,7,6), P(15,7,11)].includes(r.move));
});

console.log(`\n${n} tests passed`);
