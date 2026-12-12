'use strict';
/* Reproducible source probe. No secrets, no bypasses.
   Usage: node tools/probe-sources.js
   Prints HTTP status and the first bytes for each source. 403 is a gate (key/token/Cloudflare),
   not proof that the source lacks data. */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const targets = [
  ['Valve GetTopLiveGame', 'https://api.steampowered.com/IDOTA2Match_570/GetTopLiveGame/v1/?partner=0'],
  ['Valve GetLiveLeagueGames', 'https://api.steampowered.com/IDOTA2Match_570/GetLiveLeagueGames/v1/'],
  ['Valve GetMatchDetails', 'https://api.steampowered.com/IDOTA2Match_570/GetMatchDetails/v1/?match_id=1'],
  ['Valve GetRealtimeStats', 'https://api.steampowered.com/IDOTA2MatchStats_570/GetRealtimeStats/v1/?server_steam_id=1'],
  ['Valve GetHeroes', 'https://api.steampowered.com/IEconDOTA2_570/GetHeroes/v1/?language=english'],
  ['OpenDota /live', 'https://api.opendota.com/api/live'],
  ['OpenDota /heroStats', 'https://api.opendota.com/api/heroStats'],
  ['dota2.com datafeed herolist', 'https://www.dota2.com/datafeed/herolist?language=english'],
  ['dota2.com datafeed itemlist', 'https://www.dota2.com/datafeed/itemlist?language=english'],
  ['dota2.com watch page', 'https://www.dota2.com/watch'],
  ['dota2.com esports page', 'https://www.dota2.com/esports'],
  ['TrackDota', 'https://trackdota.com/'],
  ['dota2.ru', 'https://dota2.ru/'],
  ['Liquipedia API', 'https://liquipedia.net/dota2/api.php?action=query&format=json&meta=siteinfo'],
  ['SofaScore live', 'https://api.sofascore.com/api/v1/sport/dota2/events/live'],
  ['PandaScore live', 'https://api.pandascore.co/dota2/matches?filter[status]=running'],
  ['Abios API', 'https://api.abiosgaming.com/v2/series'],
  ['Esports Charts', 'https://escharts.com/'],
  ['Spectral', 'https://spectral.gg/'],
  ['Windrun API', 'https://api.windrun.io/api/v2/static/heroes'],
  ['Dota2ProTracker', 'https://dota2protracker.com/'],
  ['Dotabuff live', 'https://www.dotabuff.com/live']
];

(async () => {
  for (const [name, url] of targets) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'application/json,text/html,*/*', 'accept-language': 'en-US,en;q=0.9' },
        redirect: 'follow'
      });
      const text = await res.text();
      const line = String(text).replace(/\s+/g, ' ').slice(0, 90);
      console.log(name.padEnd(28), String(res.status).padEnd(4), (res.headers.get('content-type') || '-').padEnd(28), line);
    } catch (e) {
      console.log(name.padEnd(28), 'ERR ', e.message.slice(0, 80));
    }
  }
  console.log('\nNotes: 403 = gate (key/token/Cloudflare), not absence of data. No bypass is attempted.');
})();
