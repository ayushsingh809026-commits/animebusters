/* AnimeBusters "Ask AI" chatbot widget — v1 (26 Dec 2026)
   Answers ONLY from AnimeBusters articles + site info (chatbot-data.json,
   lazy-loaded on first open). Browser BM25 retrieval, no API key needed.
   Gemini upgrade: set AB_CHAT_ENDPOINT to the Supabase Edge Function URL
   once GEMINI_API_KEY is configured there (see DEPLOY-KEY-STEP.md in the
   chatbot project folder). Any failure falls back to the extractive answer.
   REMOVAL: delete the <script src="/chatbot.js" defer></script> tag and
   the files chatbot.js + chatbot-data.json. Nothing else depends on it. */
(function () {
  'use strict';
  if (typeof window !== 'undefined') {
    if (window.__abChatLoaded) return;
    window.__abChatLoaded = true;
  }

  var AB_CHAT_ENDPOINT = 'https://yvcmaswrstjsxhveevir.supabase.co/functions/v1/ab-chat';
  var DATA_URL = '/chatbot-data.json';
  var SCORE_THRESHOLD = 3.0;

  /* ---------- retrieval (port of ask.py) ---------- */
  var STOP = {};
  ('a an the and or of to in on for with is are was were be been being when what who whom whose which where why how do does did done i you he she it we they me him her us them my your his its our their this that these those there here as at by from into about over after before between will would can could should may might shall any some no not only own same so than too very just anime manga news latest tell give show get got')
    .split(' ').forEach(function (w) { STOP[w] = 1; });
  var SYN = {
    coming: ['release', 'premiere', 'debut', 'launch', 'date'],
    come: ['release', 'premiere', 'debut', 'date'],
    out: ['release', 'launch', 'date'],
    watch: ['streaming', 'crunchyroll', 'netflix'],
    stream: ['streaming', 'crunchyroll', 'netflix'],
    new: ['announced', 'announcement', 'revealed'],
    next: ['season', 'sequel', 'announced'],
    game: ['gaming'], movie: ['film'], film: ['movie']
  };
  function stem(w) {
    var sufs = ['ing', 'edly', 'ed', 'es', 's'];
    for (var i = 0; i < sufs.length; i++) {
      if (w.length > 4 && w.slice(-sufs[i].length) === sufs[i]) return w.slice(0, -sufs[i].length);
    }
    return w;
  }
  function tokenize(text) {
    var folded = (text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    var words = folded.match(/[a-z0-9]+/g) || [];
    return words.filter(function (w) { return !STOP[w] && w.length > 1; }).map(stem);
  }
  function expand(toks) {
    var out = toks.slice();
    toks.forEach(function (t) { (SYN[t] || []).forEach(function (s) { out.push(stem(s)); }); });
    return out;
  }
  var INDEX = null;
  function buildIndex(posts) {
    var docs = posts.map(function (p) {
      var t = [];
      function add(text, n) { var x = tokenize(text); for (var i = 0; i < n; i++) t = t.concat(x); }
      add(p.title, 3); add((p.tags || []).join(' '), 2); add(p.excerpt, 2); add(p.body, 1);
      return t;
    });
    var df = {}, tf = docs.map(function (d) {
      var c = {}; d.forEach(function (w) { c[w] = (c[w] || 0) + 1; });
      Object.keys(c).forEach(function (w) { df[w] = (df[w] || 0) + 1; });
      return c;
    });
    var N = docs.length;
    var avgdl = docs.reduce(function (a, d) { return a + d.length; }, 0) / Math.max(N, 1);
    var idf = {};
    Object.keys(df).forEach(function (w) { idf[w] = Math.log(1 + (N - df[w] + 0.5) / (df[w] + 0.5)); });
    return { docs: docs, tf: tf, idf: idf, avgdl: avgdl, N: N };
  }
  function scoreDoc(idx, qtoks, i) {
    var k1 = 1.5, b = 0.75, dl = idx.docs[i].length || 1, s = 0;
    qtoks.forEach(function (t) {
      var f = idx.tf[i][t] || 0;
      if (!f) return;
      s += (idx.idf[t] || 0) * (f * (k1 + 1)) / (f + k1 * (1 - b + b * dl / idx.avgdl));
    });
    return s;
  }
  function bestSentences(post, qtoksRaw, n) {
    var text = (post.excerpt || '') + '\n' + (post.body || '');
    var sents = text.split(/(?<=[.!?])\s+|\n+/).map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length >= 40 && s.length <= 400; });
    var qset = {}; qtoksRaw.forEach(function (t) { qset[t] = 1; });
    var scored = [];
    sents.forEach(function (s) {
      var hits = {};
      tokenize(s).forEach(function (t) { if (qset[t]) hits[t] = 1; });
      var h = Object.keys(hits).length;
      if (!h) return;
      var bonus = /\b(20\d\d|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(s) ? 0.5 : 0;
      scored.push([h + bonus, s]);
    });
    scored.sort(function (a, b2) { return b2[0] - a[0]; });
    var out = [], seen = {};
    for (var i = 0; i < scored.length && out.length < n; i++) {
      var key = scored[i][1].toLowerCase().slice(0, 80);
      if (seen[key]) continue;
      seen[key] = 1; out.push(scored[i][1]);
    }
    return out;
  }
  var AUTHOR_GUARD = ['manga', 'novel', 'book', 'light novel', 'series', 'story'];
  function siteAnswer(intents, question) {
    var q = ' ' + question.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
    var best = null;
    (intents || []).forEach(function (intent) {
      if (intent.id === 'author' && AUTHOR_GUARD.some(function (g) { return q.indexOf(g) > -1; })) return;
      (intent.phrases || []).forEach(function (phrase) {
        if (q.indexOf(phrase) > -1 && (!best || phrase.length > best[0])) best = [phrase.length, intent];
      });
    });
    return best ? best[1].answer : null;
  }
  function retrieve(data, question) {
    var ql = question.toLowerCase();
    var calc = ql.replace(/^(what is|what's|calculate|compute|solve)\s+/, '').replace(/[?=]+\s*$/, '').trim();
    if (/^[0-9+\-*/().\s%]+$/.test(calc) && /[+\-*/%]/.test(calc) && /\d/.test(calc)) {
      try {
        var val = Function('"use strict"; return (' + calc + ')')();
        if (typeof val === 'number' && isFinite(val)) {
          var shown = Math.round(val * 1e10) / 1e10;
          return { type: 'site', text: calc.replace(/\s+/g, ' ') + ' = ' + shown, results: [] };
        }
      } catch (e) { /* fall through */ }
    }
    var catMatch = ql.match(/how many (anime|gaming|movie|manga|comics) (blog|post|article|stor)/);
    if (catMatch) {
      var cat = catMatch[1];
      var n = data.posts.filter(function (p) { return (p.tags || []).join(' ').toLowerCase().indexOf(cat) > -1; }).length;
      return { type: 'site', text: 'AnimeBusters currently has ' + n + ' ' + cat + ' articles, out of ' + data.posts.length + ' total articles on the site.', results: [] };
    }
    if (/(how many|total|number of|count).*(blog|post|article|stor)/.test(ql) || /(blog|post|article).*(total|count)/.test(ql)) {
      return { type: 'site', text: 'AnimeBusters currently has ' + data.posts.length + ' articles published on the site, covering anime, gaming, manga, comics and movies. New stories are added regularly — the latest are always on the homepage: https://animebusters.dpdns.org/', results: [] };
    }
    if (/(latest|newest|most recent).*(blog|post|article|stor)/.test(ql)) {
      var sorted = data.posts.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
      var top3 = sorted.slice(0, 3).map(function (p) { return p.title + ' (' + p.url + ')'; }).join('; ');
      return { type: 'site', text: 'The most recent AnimeBusters articles are: ' + top3, results: [] };
    }
    var site = siteAnswer(data.intents, question);
    if (site) return { type: 'site', text: site, results: [] };
    if (!INDEX) INDEX = buildIndex(data.posts);
    var raw = tokenize(question);
    if (!raw.length) return { type: 'none', results: [] };
    var qtoks = expand(raw);
    var scored = data.posts.map(function (p, i) { return [scoreDoc(INDEX, qtoks, i), i]; })
      .filter(function (x) { return x[0] > 0; })
      .sort(function (a, b2) { return b2[0] - a[0]; });
    var results = scored.slice(0, 3).map(function (x) {
      var p = data.posts[x[1]];
      return { score: x[0], id: p.id, title: p.title, date: p.date, url: p.url, sentences: bestSentences(p, raw, 2) };
    });
    if (!results.length || results[0].score < SCORE_THRESHOLD) return { type: 'none', results: results };
    return { type: 'articles', results: results };
  }
  function extractiveAnswer(r) {
    if (r.type === 'site') return linkify(esc(r.text));
    if (r.type === 'none' || !r.results.length) {
      return 'I have not covered that on AnimeBusters yet. Try asking about a show we have posted about — like Kagurabachi, Sakamoto Days or Lord of the Mysteries.';
    }
    var top = r.results[0];
    var body = top.sentences.length ? top.sentences.join(' ') : top.title;
    var html = esc(body) + '<br><a href="' + esc(top.url) + '">Read the full story →</a>';
    if (r.results[1] && r.results[1].score >= SCORE_THRESHOLD) {
      html += '<br><span class="abchat-more">Also: <a href="' + esc(r.results[1].url) + '">' + esc(r.results[1].title) + '</a></span>';
    }
    return html;
  }

  /* ---------- UI ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function linkify(html) {
    return html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }
  var css = ''
    + '.abchat-fab{position:fixed;right:16px;bottom:16px;z-index:9998;background:#e11d2e;color:#fff;border:none;border-radius:999px;padding:12px 18px;font:700 14px system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.28)}'
    + '.abchat-fab:hover{background:#c41224}'
    + '.abchat-panel{position:fixed;right:16px;bottom:16px;z-index:9999;width:min(360px,calc(100vw - 24px));max-height:min(540px,calc(100dvh - 32px));display:none;flex-direction:column;background:#fff;color:#111;border:1px solid #e5e5e5;border-top:3px solid #e11d2e;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.3);font-family:system-ui,sans-serif;overflow:hidden}'
    + '.abchat-panel.open{display:flex}'
    + '.abchat-head{padding:12px 14px;font-weight:800;font-size:15px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee}'
    + '.abchat-head small{display:block;font-weight:400;color:#888;font-size:11px}'
    + '.abchat-x{background:none;border:none;font-size:18px;cursor:pointer;color:#666;line-height:1}'
    + '.abchat-msgs{padding:12px 14px;display:flex;flex-direction:column;gap:8px;overflow-y:auto}'
    + '.abchat-m{font-size:13.5px;line-height:1.5;padding:9px 11px;border-radius:12px;max-width:92%;word-wrap:break-word}'
    + '.abchat-bot{background:#f3f3f5;align-self:flex-start}'
    + '.abchat-me{background:#e11d2e;color:#fff;align-self:flex-end}'
    + '.abchat-m a{color:#e11d2e;font-weight:600}'
    + '.abchat-me a{color:#fff}'
    + '.abchat-more{font-size:12px;color:#666}'
    + '.abchat-chips{padding:0 14px 8px;display:flex;flex-wrap:wrap;gap:6px}'
    + '.abchat-chip{border:1px solid #ddd;background:#fff;border-radius:999px;padding:6px 10px;font-size:12px;cursor:pointer}'
    + '.abchat-row{display:flex;gap:8px;padding:0 14px 12px}'
    + '.abchat-row input{flex:1;border:1px solid #ddd;border-radius:999px;padding:10px 14px;font-size:13.5px;min-width:0}'
    + '.abchat-row button{background:#111;color:#fff;border:none;border-radius:999px;padding:10px 16px;font-weight:700;cursor:pointer}'
    + '.abchat-note{font-size:10.5px;color:#aaa;text-align:center;padding:0 14px 10px}';

  function init() {
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    var fab = document.createElement('button');
    fab.className = 'abchat-fab';
    fab.textContent = '💬 Ask AI';
    fab.setAttribute('aria-label', 'Ask AnimeBusters AI');

    var panel = document.createElement('div');
    panel.className = 'abchat-panel';
    panel.innerHTML =
      '<div class="abchat-head"><div>Ask AnimeBusters<small>Answers from our articles only</small></div>'
      + '<button class="abchat-x" aria-label="Close chat">✕</button></div>'
      + '<div class="abchat-msgs"></div>'
      + '<div class="abchat-chips">'
      + '<button class="abchat-chip">When is Kagurabachi coming?</button>'
      + '<button class="abchat-chip">Lord of the Mysteries release?</button>'
      + '<button class="abchat-chip">What is your Instagram page?</button>'
      + '</div>'
      + '<div class="abchat-row"><input type="text" maxlength="200" placeholder="Ask about any anime..."><button>Ask</button></div>'
      + '<div class="abchat-note">AI answers from AnimeBusters articles — always check the linked story</div>';

    document.body.appendChild(fab);
    document.body.appendChild(panel);

    var msgs = panel.querySelector('.abchat-msgs');
    var input = panel.querySelector('input');
    var dataPromise = null;
    var greeted = false;

    function add(html, cls) {
      var d = document.createElement('div');
      d.className = 'abchat-m ' + cls;
      d.innerHTML = html;
      msgs.appendChild(d);
      msgs.scrollTop = msgs.scrollHeight;
      return d;
    }
    function loadData() {
      if (!dataPromise) {
        dataPromise = fetch(DATA_URL).then(function (r) {
          if (!r.ok) throw new Error('data ' + r.status);
          return r.json();
        });
      }
      return dataPromise;
    }
    function ask(q) {
      q = (q || '').trim();
      if (!q) return;
      add(esc(q), 'abchat-me');
      var thinking = add('…', 'abchat-bot');
      loadData().then(function (data) {
        var r = retrieve(data, q);
        var fallback = extractiveAnswer(r);
        if (!AB_CHAT_ENDPOINT || r.type === 'none') { thinking.innerHTML = fallback; msgs.scrollTop = msgs.scrollHeight; return; }
        var ctrl = ('AbortController' in window) ? new AbortController() : null;
        var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;
        fetch(AB_CHAT_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: q, results: r.results, siteAnswer: r.type === 'site' ? r.text : null }),
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (resp) {
          if (!resp.ok) throw new Error('endpoint ' + resp.status);
          return resp.json();
        }).then(function (j) {
          thinking.innerHTML = (j && j.answer) ? linkify(esc(j.answer)) : fallback;
        }).catch(function () {
          thinking.innerHTML = fallback;
        }).then(function () {
          if (timer) clearTimeout(timer);
          msgs.scrollTop = msgs.scrollHeight;
        });
      }).catch(function () {
        thinking.innerHTML = 'Sorry, the chat could not load just now. Please try again in a moment.';
      });
    }
    fab.addEventListener('click', function () {
      panel.classList.add('open');
      fab.style.display = 'none';
      if (!greeted) {
        greeted = true;
        add('Hi! Ask me anything about anime news on AnimeBusters — release dates, seasons, trailers — or about the site itself. I answer only from our articles and link the source.', 'abchat-bot');
      }
      loadData().catch(function () { /* surfaced on ask */ });
      input.focus();
    });
    panel.querySelector('.abchat-x').addEventListener('click', function () {
      panel.classList.remove('open');
      fab.style.display = 'block';
    });
    panel.querySelector('.abchat-row button').addEventListener('click', function () {
      ask(input.value); input.value = '';
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { ask(input.value); input.value = ''; }
    });
    panel.querySelectorAll('.abchat-chip').forEach(function (chip) {
      chip.addEventListener('click', function () { ask(chip.textContent); });
    });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }

  /* Exposed for local Node tests only; harmless in browser. */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { retrieve: retrieve, extractiveAnswer: extractiveAnswer, tokenize: tokenize };
  }
})();
