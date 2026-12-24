// ═══════════════════════════════════════════════════════════════════════════
// STATS — turns raw answers into difficulty measurements. Pure functions, no
// database and no web server, so test/stats_test.js can check them directly.
//
// Two different questions, never mixed:
//   FIRST TRY   did the player who picked the tile get it? This is what a tier's
//               target describes, so it is the only thing compared with targets.
//   SOMEONE     did anybody at the table get it, steals included? One result per
//               QUESTION, however many people tried to steal.
//
// A steal only exists because somebody already missed. Counting steals as plain
// answers drags every tier down, and one hard question counts several times.
// ═══════════════════════════════════════════════════════════════════════════
const PAGE = 1000;                       // Supabase never returns more than this per request
const MATCH_MS = 15 * 60 * 1000;         // an answer belongs to a question asked at most this long before

const modeOf = r => r.mode || 'normal';  // legacy rows have no mode
const isFirst = r => !r.is_steal;        // legacy rows have null here: they were first tries
const ms = t => new Date(t).getTime();
const pct = (ok, n) => n ? Math.round(ok / n * 100) : null;

// Reads EVERY row. `build()` must return a fresh query with a stable, unique
// sort order, or pages can overlap.
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < PAGE) return out;
  }
}

function tally(rows, keyOf) {
  const o = {};
  rows.forEach(r => {
    const k = keyOf(r);
    if (!o[k]) o[k] = { att: 0, ok: 0 };
    o[k].att++;
    if (r.correct) o[k].ok++;
  });
  return o;
}

// One entry per question, in time order: who answered first, and what the steals did.
//   first     the picker got it
//   stolen    the picker missed, somebody else got it
//   nobody    the picker missed and every steal attempt missed
//   untried   the picker missed and no steal was recorded — we don't know
function outcomes(attempts) {
  const rows = attempts.slice().sort((a, b) => ms(a.attempted_at) - ms(b.attempted_at) || (a.id > b.id ? 1 : -1));
  const last = {}, out = [];
  rows.forEach(r => {
    const k = [r.category, r.tier, modeOf(r), r.difficulty_ruleset_version].join('|');
    if (isFirst(r)) {
      const q = { ...r, mode: modeOf(r), outcome: r.correct ? 'first' : 'untried', steal_tries: 0 };
      last[k] = q; out.push(q);
      return;
    }
    const q = last[k];
    if (!q || q.correct || ms(r.attempted_at) - ms(q.attempted_at) > MATCH_MS) return;
    q.steal_tries++;
    if (r.correct) q.outcome = 'stolen';
    else if (q.outcome === 'untried') q.outcome = 'nobody';
  });
  return out;
}

function someoneByMode(qs) {
  const o = { easy: {}, normal: {}, hard: {} };
  qs.forEach(q => {
    const m = o[q.mode] || (o[q.mode] = {});
    const c = m[q.tier] || (m[q.tier] = { n: 0, ok: 0, untried: 0 });
    c.n++;
    if (q.outcome === 'first' || q.outcome === 'stolen') c.ok++;
    if (q.outcome === 'untried') c.untried++;
  });
  return o;
}

// Attaches the question that was on screen: the latest one asked for the same
// category and tier shortly before the answer. A regenerated question is recorded
// too, so "latest" is the one people actually answered.
function attachQuestions(qs, questions) {
  const by = {};
  questions.forEach(q => { (by[q.category + '|' + q.tier] = by[q.category + '|' + q.tier] || []).push({ ...q, at: ms(q.asked_at) }); });
  Object.values(by).forEach(l => l.sort((a, b) => a.at - b.at));
  return qs.map(r => {
    const t = ms(r.attempted_at);
    let hit = null;
    for (const q of by[r.category + '|' + r.tier] || []) { if (q.at > t) break; hit = q; }
    if (!hit || t - hit.at > MATCH_MS) return { ...r, question: null, answer: null };
    // Older rows kept only the first 60 characters, lowercased.
    return { ...r, question: hit.question || (hit.fingerprint ? hit.fingerprint + '…' : null), answer: hit.answer || null };
  });
}

function questionType(r) {
  if (!r.question) return null;
  if (r.category === 'Math Puzzles') return 'math puzzle';
  const q = r.question.toLowerCase();
  if (/\bhow (many|much|long|old|far|tall)\b|\b(what|which) (year|decade|century)\b/.test(q) ||
      /^[\d,.%\s]+$/.test(r.answer || '')) return 'number or date';
  return 'name, place or thing';
}

// ── Who was playing ─────────────────────────────────────────────────────────
// Expected = how often THIS player gets THIS tier right, estimated from all their
// answers and pulled toward the average for players with few. Comparing a group
// with its expected rate removes "a weaker crowd played that night".
function addExpected(qs) {
  const tier = tally(qs, r => r.tier);
  const base = t => tier[t].ok / tier[t].att;
  const p = {};
  qs.forEach(r => {
    const e = p[r.player_id] || (p[r.player_id] = { sum: 0, n: 0 });
    e.sum += (r.correct ? 1 : 0) - base(r.tier); e.n++;
  });
  return qs.map(r => {
    const e = p[r.player_id];
    return { ...r, expected: Math.min(.97, Math.max(.03, base(r.tier) + e.sum / (e.n + 8))) };
  });
}

function compareGroups(rows, keyOf, min) {
  const g = {};
  rows.forEach(r => { const k = keyOf(r); if (k !== null) (g[k] = g[k] || []).push(r); });
  return Object.entries(g).map(([group, x]) => {
    const ok = x.filter(r => r.correct).length;
    const exp = x.reduce((a, r) => a + r.expected, 0);
    const sd = Math.sqrt(x.reduce((a, r) => a + r.expected * (1 - r.expected), 0));
    return {
      group, first_tries: x.length, actual_pct: pct(ok, x.length), expected_pct: pct(exp, x.length),
      difference: Math.round((ok - exp) / x.length * 100),
      evidence: x.length < min ? 'too few' : Math.abs((ok - exp) / sd) >= 2 ? 'likely real' : 'could be chance'
    };
  }).sort((a, b) => a.difference - b.difference);
}

// Everything the Analyze button needs beyond the tier tables. Players appear only
// as a spread of hit rates — no names or ids leave the server here.
function evidence(attempts, questions, version, { min = 25, maxQuestions = 500 } = {}) {
  const all = addExpected(attachQuestions(outcomes(attempts), questions));
  const mine = all.filter(r => r.difficulty_ruleset_version === version);
  const players = Object.values(tally(mine, r => r.player_id)).filter(p => p.att >= min)
    .map(p => ({ first_tries: p.att, actual_pct: pct(p.ok, p.att) })).sort((a, b) => a.actual_pct - b.actual_pct);
  const known = mine.filter(r => r.question);
  return {
    adjusted: {
      version_mode_tier: compareGroups(all.filter(r => r.difficulty_ruleset_version != null),
        r => `v${r.difficulty_ruleset_version} ${r.mode} ${r.tier}`, min),
      mode: compareGroups(mine, r => r.mode, min),
      category: compareGroups(mine, r => r.category, min),
      question_type_100_to_300: compareGroups(mine.filter(r => r.tier <= 300), questionType, min)
    },
    regular_players: players,
    questions_matched: known.length,
    questions_total: mine.length,
    questions: known.slice(-maxQuestions).map(r => ({
      mode: r.mode, tier: r.tier, category: r.category, outcome: r.outcome, question: r.question, answer: r.answer
    }))
  };
}

module.exports = { fetchAll, tally, outcomes, someoneByMode, attachQuestions, questionType, addExpected, compareGroups, evidence, modeOf, isFirst };
