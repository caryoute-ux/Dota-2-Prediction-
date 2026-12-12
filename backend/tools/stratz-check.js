'use strict';
/* STRATZ readiness check. Reads STRATZ_TOKEN from the environment or backend/.env.
   Never prints the token. Uses User-Agent: STRATZ_API, the only UA that got past Cloudflare
   in testing (2026-12-12); with a browser UA the API returned a Cloudflare JS challenge.

   Usage:
     node tools/stratz-check.js
     node tools/stratz-check.js --query ./live.graphql
   If the account becomes eligible, this prints the live/match fields from the GraphQL schema and
   runs the optional query file. It does not assume any query shape. */

const fs = require('node:fs');
const path = require('node:path');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : null;
}
function readToken() {
  if (process.env.STRATZ_TOKEN) return process.env.STRATZ_TOKEN.trim();
  const p = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(p)) return '';
  const m = /^STRATZ_TOKEN=(.*)$/m.exec(fs.readFileSync(p, 'utf8'));
  return m ? m[1].trim() : '';
}

const token = readToken();
if (!token) {
  console.error('STRATZ_TOKEN is not set. Put it in backend/.env (ignored by Git) or the environment.');
  process.exitCode=2; return;
}

async function gql(query) {
  const res = await fetch('https://api.stratz.com/graphql', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: 'Bearer ' + token,
      'user-agent': 'STRATZ_API'
    },
    body: JSON.stringify({ query })
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* HTML or plain text */ }
  return { status: res.status, json, text, type: res.headers.get('content-type') || '' };
}

function describePolicy(text) {
  const plain = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.slice(0, 400);
}

(async () => {
  const ping = await gql('{ __typename }');
  if (ping.status !== 200 || !ping.json) {
    console.error('STRATZ is not usable right now: HTTP ' + ping.status);
    if (ping.type.indexOf('json') < 0) {
      console.error('Answer: ' + describePolicy(ping.text));
      console.error(ping.type.indexOf('html') >= 0
        ? 'Cloudflare challenge. Retry later; the token is not the issue.'
        : 'STRATZ account policy block. A valid token alone is not sufficient.');
    }
    process.exitCode=1; return;
  }
  if (ping.json.errors) {
    console.error('STRATZ refused the query: ' + JSON.stringify(ping.json.errors).slice(0, 400));
    process.exitCode=1; return;
  }
  console.log('Authenticated. Introspecting the schema...');

  const intro = await gql(`query {
    __schema {
      queryType { fields { name args { name } type { kind name ofType { kind name } } } }
      types { name kind fields { name type { kind name ofType { kind name ofType { kind name } } } } }
    }
  }`);
  if (!intro.json || !intro.json.data || !intro.json.data.__schema) {
    console.error('No schema returned: ' + JSON.stringify(intro.json && intro.json.errors || {}).slice(0, 400));
    process.exitCode=1; return;
  }
  const schema = intro.json.data.__schema;
  const fields = schema.queryType.fields.filter((f) => /live/i.test(f.name));
  console.log('Query fields matching /live/:');
  if (!fields.length) console.log('  (none)');
  for (const f of fields) console.log('  ' + f.name + '(' + f.args.map((a) => a.name).join(', ') + ')');
  const matchFields = schema.queryType.fields.filter((f) => /match/i.test(f.name));
  console.log('Query fields matching /match/: ' + (matchFields.map((f) => f.name).join(', ') || '(none)'));

  const liveTypes = schema.types.filter((t) => /live/i.test(t.name));
  for (const t of liveTypes) {
    console.log('Type ' + t.name + ': ' + ((t.fields || []).map((f) => f.name).join(', ') || '(no fields)'));
  }

  const qfile = arg('query');
  if (qfile) {
    const q = fs.readFileSync(path.resolve(qfile), 'utf8');
    console.log('Running ' + qfile + ' ...');
    const r = await gql(q);
    if (!r.json) {
      console.error('Non-JSON answer: ' + describePolicy(r.text));
      process.exitCode=1; return;
    }
    console.log(JSON.stringify(r.json, null, 2).slice(0, 20000));
  } else {
    console.log('\nNext: save a live query to a file and rerun with --query <file>.');
  }
})().catch((e) => {
  console.error('STRATZ check failed: ' + e.message);
  process.exitCode=1;
});

