// Collects hero win and pick counts by rank and position from STRATZ and writes data/stratz.json.
// Runs in GitHub Actions; needs the STRATZ_TOKEN secret. STRATZ rejects calls from web pages,
// which is why the app cannot do this itself.
import { writeFileSync, mkdirSync } from 'node:fs';

const TOKEN = process.env.STRATZ_TOKEN;
if (!TOKEN) { console.error('STRATZ_TOKEN is not set. Add it under Settings > Secrets and variables > Actions.'); process.exit(1); }
const URL = 'https://api.stratz.com/graphql';
const BRACKETS = ['ARCHON', 'LEGEND', 'ANCIENT', 'DIVINE', 'IMMORTAL'];
const WEEKS = 3;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function gql(query, variables) {
  for (let attempt = 0; attempt < 5; attempt++) {
    let res;
    try {
      res = await fetch(URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'STRATZ_API', Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ query, variables }) });
    } catch (e) { await sleep(3000); continue; }
    if (res.status === 429) { await sleep(15000); continue; }
    const text = await res.text();
    if (!res.ok) { if (attempt < 4 && res.status >= 500) { await sleep(4000); continue; } throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`); }
    const body = JSON.parse(text);
    if (body.errors) throw new Error('GraphQL: ' + JSON.stringify(body.errors).slice(0, 400));
    return body.data;
  }
  throw new Error('STRATZ did not answer after 5 tries');
}

const heroes = (await gql('query { constants { heroes { id displayName } } }')).constants.heroes.filter(h => h && h.id > 0);
console.log(`${heroes.length} heroes`);
const ids = heroes.map(h => h.id), chunks = [];
for (let i = 0; i < ids.length; i += 25) chunks.push(ids.slice(i, i + 25));

const Q = withWeek => `query($heroes:[Short!],$pos:[MatchPlayerPositionType!],$br:[RankBracket!]){
  heroStats { winWeek(heroIds:$heroes, positionIds:$pos, bracketIds:$br, take:200){ heroId ${withWeek ? 'week ' : ''}matchCount winCount } } }`;

let withWeek = true;
const rows = [], errors = [];
for (let b = 0; b < BRACKETS.length; b++) {
  for (let pos = 1; pos <= 5; pos++) {
    const got = [];
    for (const heroIds of chunks) {
      const vars = { heroes: heroIds, pos: [`POSITION_${pos}`], br: [BRACKETS[b]] };
      try {
        let data;
        try { data = await gql(Q(withWeek), vars); }
        catch (e) { if (withWeek && /week/i.test(e.message)) { withWeek = false; data = await gql(Q(false), vars); } else throw e; }
        got.push(...(data.heroStats.winWeek || []));
      } catch (e) { errors.push(`${BRACKETS[b]} position ${pos}: ${e.message}`); console.error(errors[errors.length - 1]); }
      await sleep(350);
    }
    // keep only the most recent weeks so the numbers follow the current patch
    let keep = got;
    if (withWeek) { const weeks = [...new Set(got.map(r => r.week))].sort((x, y) => y - x).slice(0, WEEKS); keep = got.filter(r => weeks.includes(r.week)); }
    const sum = new Map();
    for (const r of keep) { const e = sum.get(r.heroId) || [0, 0]; e[0] += r.matchCount || 0; e[1] += r.winCount || 0; sum.set(r.heroId, e); }
    for (const [h, [m, w]] of sum) if (m > 0) rows.push([h, b, pos, m, w]);
    console.log(`${BRACKETS[b]} position ${pos}: ${sum.size} heroes`);
  }
}
if (!rows.length) { console.error('No rows collected. First errors:\n' + errors.slice(0, 5).join('\n')); process.exit(1); }
mkdirSync('data', { recursive: true });
writeFileSync('data/stratz.json', JSON.stringify({ updated: new Date().toISOString(), weeks: withWeek ? WEEKS : null, rows, errors: errors.slice(0, 20) }));
console.log(`Wrote ${rows.length} rows, ${errors.length} failed requests`);
