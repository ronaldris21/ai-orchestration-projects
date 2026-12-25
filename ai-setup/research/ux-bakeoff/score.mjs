#!/usr/bin/env node
// Open the key and turn the judges' verdicts into rankings. Usage: score.mjs <key.json> <out.json> <verdicts.json>...
// A pair one judge lens decided differently in the two orders counts as a tie. Bradley-Terry (ties = half a win each,
// a small prior so a clean sweep stays finite), Borda (wins plus half the ties) as a cross-check, bootstrap over pair-by-judge results, Krippendorff's alpha (nominal).
import { readFileSync, writeFileSync } from "node:fs";
const [keyFile, out, ...files] = process.argv.slice(2);
const { key } = JSON.parse(readFileSync(keyFile, "utf8"));
const CRITERIA = ["hierarchy", "grouping", "density", "states", "readability", "overall"];
const CONTROL = new Set(["defect", "v0-baseline"]);
const seen = {}, controls = [], notes = [];
for (const f of files) {
  const { judge, results } = JSON.parse(readFileSync(f, "utf8")); const lens = judge.split("/")[0];
  for (const r of results) {
    const { left, right } = key[r.id];
    if (left === right || CONTROL.has(left) || CONTROL.has(right)) { const want = left === right ? "tie" : CONTROL.has(left) ? "right" : "left"; controls.push({ judge, kind: left === right ? "identical" : [left, right].find((x) => CONTROL.has(x)), want, got: r.verdict.overall, ok: r.verdict.overall === want }); continue; }
    notes.push({ judge, left, right, overall: r.verdict.overall, why: r.why, flaws: { [left]: r.worst_left, [right]: r.worst_right } });
    const [a, b] = [left, right].sort();
    for (const c of CRITERIA) { const v = r.verdict[c]; const win = v === "left" ? left : v === "right" ? right : "tie"; ((seen[c] ??= {})[`${a}|${b}|${lens}`] ??= []).push(win); }
  }
}
const arms = [...new Set(notes.flatMap((n) => [n.left, n.right]))].sort();
function strengths(games) {
  let p = Object.fromEntries(arms.map((a) => [a, 1]));
  const wins = Object.fromEntries(arms.map((a) => [a, 0.5])); for (const [a, b, w] of games) { wins[a] += w; wins[b] += 1 - w; }
  for (let i = 0; i < 300; i++) { const q = {}; for (const a of arms) { let d = 1 / (p[a] + 1); for (const [x, y] of games) if (x === a || y === a) d += 1 / (p[x] + p[y]); q[a] = wins[a] / d; } const g = Math.exp(arms.reduce((n, a) => n + Math.log(q[a]), 0) / arms.length); for (const a of arms) q[a] /= g; p = q; }
  return p;
}
const chance = (p, a, b) => p[a] / (p[a] + p[b]);
const result = {};
for (const c of CRITERIA) {
  const games = [], flips = []; let agreeUnits = [];
  for (const [k, vs] of Object.entries(seen[c])) { const [a, b, lens] = k.split("|"); const steady = vs.every((v) => v === vs[0]); if (!steady) flips.push(k); const v = steady ? vs[0] : "tie"; games.push([a, b, v === a ? 1 : v === b ? 0 : 0.5]); agreeUnits.push([`${a}|${b}`, v === "tie" ? "tie" : v === a ? "a" : "b", lens]); }
  const p = strengths(games), boot = [];
  for (let i = 0; i < 1000; i++) boot.push(strengths(Array.from(games, () => games[Math.floor(Math.random() * games.length)])));
  const units = Object.values(Object.groupBy(agreeUnits, (u) => u[0])).map((u) => u.map((x) => x[1])); const n = units.flat().length, count = {}; let Do = 0;
  for (const u of units) { for (const x of u) count[x] = (count[x] ?? 0) + 1; for (const [i, x] of u.entries()) for (const [j, y] of u.entries()) if (i !== j && x !== y) Do += 1 / (u.length - 1); }
  let De = 0; for (const [x, i] of Object.entries(count)) for (const [y, j] of Object.entries(count)) if (x !== y) De += i * j; const alpha = De ? 1 - (Do / n) / (De / (n * (n - 1))) : 1;
  result[c] = { alpha: +alpha.toFixed(2), flipped: `${flips.length}/${Object.keys(seen[c]).length}`, arms: Object.fromEntries(arms.map((a) => {
    const mine = games.filter(([x, y]) => x === a || y === a).map(([x, , w]) => (x === a ? w : 1 - w)); const ci = (b) => { const v = boot.map((q) => chance(q, a, b)).sort((x, y) => x - y); return [v[25], v[974]].map((x) => +x.toFixed(2)); };
    return [a, { borda: mine.reduce((n, w) => n + w, 0), strength: +p[a].toFixed(2), won: mine.filter((w) => w === 1).length, tied: mine.filter((w) => w === 0.5).length, lost: mine.filter((w) => w === 0).length, vsControl: a === "control" ? null : { p: +chance(p, a, "control").toFixed(2), ci95: ci("control") } }]; })) };
}
writeFileSync(out, JSON.stringify({ controls, result, notes }, null, 1));
for (const c of CRITERIA) console.log(c, "alpha", result[c].alpha, "flipped", result[c].flipped, Object.entries(result[c].arms).sort((x, y) => y[1].strength - x[1].strength).map(([a, r]) => `${a} ${r.strength} (${r.won}-${r.tied}-${r.lost}, borda ${r.borda})`).join("  "));
console.log("controls", controls.filter((c) => c.ok).length, "of", controls.length, "ok", controls.filter((c) => !c.ok));
