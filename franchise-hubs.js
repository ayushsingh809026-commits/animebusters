// franchise-hubs.js — shared franchise-hub definition for AnimeBusters.
// Used by:
//   gen-article-pages.js  — writeSitemap() adds one /topic/<slug>/ URL per hub
//   gen-topic-pages.js    — generates topic/<slug>/index.html per hub
// The SPA (index.html) cannot require() this file, so it carries its own
// copy of the same allowlist + aliases (FRANCHISE_HUBS / FRANCHISE_ALIASES
// next to seriesStripHtml). Keep the two in sync: same tag names, same
// aliases, same 2-post minimum.
//
// Why an explicit allowlist: post tags are free-form (years, platforms,
// studios, 'Season 2', 'Anime'...). Only real franchises become hubs —
// a hub is a page Google can rank for '<franchise> news / release date'.
// A franchise only gets a hub once it has 2+ posts (MIN_POSTS); when a
// new post pushes a franchise over the threshold, the next regeneration
// creates its hub automatically, and the sitemap picks it up too.
//
// USAGE: node -e "console.log(require('./franchise-hubs').computeHubs([...]))"
'use strict';

const MIN_POSTS = 2;

// tag (as it appears in a post's tags array) -> hub display name + page intro.
// The intro is written from the actual posts in the hub — no invented facts.
const FRANCHISES = [
  { tag: 'Naruto', name: 'Naruto',
    desc: 'Every AnimeBusters story about Naruto — news, trailers, release dates and facts, newest first.',
    blurb: 'The live-action film\u2019s cast is coming together, Death Battle settled Naruto vs Luffy, and the original run still holds records.' },
  { tag: 'One Piece', name: 'One Piece',
    desc: 'Every AnimeBusters story about One Piece — news, trailers, release dates and facts, newest first.',
    blurb: 'THE ONE PIECE remake has a date, the manga has run since 1999, and Luffy just lost a Death Battle to Naruto.' },
  { tag: 'GTA 6', name: 'GTA 6',
    desc: 'Every AnimeBusters story about GTA 6 — news, trailers, release dates and facts, newest first.',
    blurb: 'Refunds, records, Game of the Year nominations and 14 hidden details from the trailer.' },
  { tag: 'Phantom Blade Zero', name: 'Phantom Blade Zero',
    desc: 'Every AnimeBusters story about Phantom Blade Zero — news, trailers, release dates and facts, newest first.',
    blurb: 'New content is already in the works, and the wuxia hit keeps collecting awards and nominations.' },
  { tag: 'Dragon Ball', name: 'Dragon Ball',
    desc: 'Every AnimeBusters story about Dragon Ball — news, trailers, release dates and facts, newest first.',
    blurb: 'Beerus gets new dubs in English, Hindi, Tamil and Telugu — and the manga started back in 1984.' },
  { tag: 'Resident Evil', name: 'Resident Evil',
    desc: 'Every AnimeBusters story about Resident Evil — news, trailers, release dates and facts, newest first.',
    blurb: 'Veronica is coming to The Game Awards and Requiem took top prizes at the PlayStation Partner Awards.' },
  { tag: 'Pokémon', name: 'Pokémon',
    desc: 'Every AnimeBusters story about Pokémon — news, trailers, release dates and facts, newest first.',
    blurb: 'Pokopia\u2019s mystery dancer is Galcremie, and the 30th anniversary \u201CEvergreen\u201D video is out.' },
  { tag: 'Frieren', name: 'Frieren',
    desc: 'Every AnimeBusters story about Frieren — news, trailers, release dates and facts, newest first.',
    blurb: 'The manga returns in 2027 after a year on hiatus — and the anime keeps going from there.' },
  { tag: 'Fortnite', name: 'Fortnite',
    desc: 'Every AnimeBusters story about Fortnite — news, trailers, release dates and facts, newest first.',
    blurb: 'Drake is Captain X, and his concert drew 19 million players — the biggest virtual show ever.' },
  { tag: 'Avengers Doomsday', name: 'Avengers: Doomsday',
    desc: 'Every AnimeBusters story about Avengers: Doomsday — news, trailers, release dates and facts, newest first.',
    blurb: 'A trailer breakdown full of hidden details, and a \u201Csneak peek\u201D that turned out to be a theme-park ad.' },
  { tag: 'Demon Slayer', name: 'Demon Slayer',
    desc: 'Every AnimeBusters story about Demon Slayer — news, trailers, release dates and facts, newest first.',
    blurb: 'Mugen Train broke box-office records, and the series is among 2027\u2019s most anticipated anime.' },
  { tag: 'Sonic the Hedgehog 4', name: 'Sonic the Hedgehog 4',
    desc: 'Every AnimeBusters story about Sonic the Hedgehog 4 \u2014 news, trailers, release dates and facts, newest first.',
    blurb: 'Amy Rose and Metal Sonic are in, Robotnik is somehow back from the dead, and the film is the series\u2019 first in IMAX.' },
  { tag: 'Kagurabachi', name: 'Kagurabachi',
    desc: 'Every AnimeBusters story about Kagurabachi \u2014 news, trailers, release dates and facts, newest first.',
    blurb: 'The most anticipated anime of spring 2027 finally has a date \u2014 reportedly April 3 \u2014 and a manga that went from internet joke to 4.5 million copies.' },
];

// Tag aliases: a post tagged with the alias counts toward the hub.
// ('Dragon Ball Super' posts and the 'Dragon Ball' fact are one franchise;
// 'Resident Evil Requiem' and 'Resident Evil Veronica' are one franchise.)
const TAG_ALIASES = {
  'Dragon Ball Super': 'Dragon Ball',
  'Resident Evil Requiem': 'Resident Evil',
  'Resident Evil Veronica': 'Resident Evil',
};

function slugify(name) {
  // NFD + strip combining marks turns 'Pokémon' into 'pokemon' instead of
  // the broken 'pok-mon' a plain [^a-z0-9] replace would produce.
  return String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function postDate(p) {
  return p.date || (p.published_at ? String(p.published_at).slice(0, 10) : '') || '2026-11-23';
}

// all = deduped post list ({id, date, tags, ...}, same shape as
// gen-article-pages.js). Returns hubs with 2+ posts, posts newest first,
// hubs sorted by post count desc, then name.
function computeHubs(all) {
  const byTag = {};
  for (const f of FRANCHISES) byTag[f.tag] = { tag: f.tag, name: f.name, desc: f.desc, blurb: f.blurb, slug: slugify(f.name), posts: [] };
  const seen = {}; // hub tag -> Set of post ids (a post tagged both a tag and its alias lists once)
  for (const p of all) {
    const tags = Array.isArray(p.tags) ? p.tags : [];
    const names = new Set();
    for (const t of tags) {
      if (byTag[t]) names.add(t);
      if (TAG_ALIASES[t] && byTag[TAG_ALIASES[t]]) names.add(TAG_ALIASES[t]);
    }
    for (const n of names) {
      if (!seen[n]) seen[n] = new Set();
      const k = String(p.id);
      if (seen[n].has(k)) continue;
      seen[n].add(k);
      byTag[n].posts.push(p);
    }
  }
  const hubs = Object.values(byTag).filter(h => h.posts.length >= MIN_POSTS);
  for (const h of hubs) h.posts.sort((a, b) => String(postDate(b)).localeCompare(String(postDate(a))));
  hubs.sort((a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name));
  return hubs;
}

module.exports = { MIN_POSTS, FRANCHISES, TAG_ALIASES, slugify, postDate, computeHubs };
