/* Unified client-side search. Reads search/index.json, built by scripts/build_search_index.py. */
(function () {
  var form = document.getElementById('s-form');
  if (!form) return;
  var input = document.getElementById('q');
  var clearBtn = document.getElementById('s-clear');
  var pillsWrap = document.getElementById('s-pills');
  var sortSel = document.getElementById('s-sort');
  var status = document.getElementById('s-status');
  var list = document.getElementById('s-results');
  var more = document.getElementById('s-more');
  var coverage = document.getElementById('s-coverage');
  var PAGE = 20;

  var records = [];
  var counts = {};
  var categories = [];
  var names = { all: 'All' };
  var state = { q: '', ds: 'all', sort: 'relevance', shown: PAGE };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fold(s) {
    s = String(s == null ? '' : s).toLowerCase();
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  }
  function fmt(n) { return Number(n).toLocaleString('en-US'); }

  function tokens(q) {
    return fold(q).split(/\s+/).map(function (t) {
      return t.replace(/^["'.,;:()]+|["'.,;:()]+$/g, '');
    }).filter(Boolean);
  }

  function matches(r, toks) {
    for (var i = 0; i < toks.length; i++) if (r._k.indexOf(toks[i]) === -1) return false;
    return true;
  }

  function score(r, q, toks) {
    var t = r._t, s = 0;
    if (t === q) s += 120;
    else if (t.indexOf(q) === 0) s += 70;
    else if (t.indexOf(q) !== -1) s += 45;
    toks.forEach(function (w) {
      if (t.indexOf(w) !== -1) s += 8;
      if (r._m.indexOf(w) !== -1) s += 3;
    });
    return s;
  }

  function highlight(text, toks) {
    var out = esc(text);
    if (!toks.length) return out;
    var safe = toks.filter(function (t) { return t.length > 1 || /^\d$/.test(t); }).map(function (t) {
      return esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });
    if (!safe.length) return out;
    var re = new RegExp('(' + safe.join('|') + ')', 'gi');
    return out.replace(/(<[^>]*>)|([^<]+)/g, function (m, tag, txt) {
      return tag ? tag : txt.replace(re, '<mark>$1</mark>');
    });
  }

  function snippet(r, toks) {
    var text = r.sn || '';
    if (!text || !toks.length) return text;
    var folded = fold(text);
    var at = -1;
    for (var i = 0; i < toks.length; i++) {
      var p = folded.indexOf(toks[i]);
      if (p !== -1 && (at === -1 || p < at)) at = p;
    }
    if (at > 140) {
      var start = text.lastIndexOf(' ', at - 40);
      if (start < 0) start = Math.max(0, at - 40);
      text = '…' + text.slice(start).trim();
    }
    return text;
  }

  function card(r, toks) {
    var h = '<li class="s-card" data-d="' + esc(r.d) + '">';
    h += '<span class="s-badge" data-d="' + esc(r.d) + '">' + esc(r.dl) + '</span>';
    h += '<h3><a href="' + esc(r.u) + '">' + highlight(r.t, toks) + '</a></h3>';
    if (r.m) h += '<p class="s-where">' + highlight(r.m, toks) + '</p>';
    if (r.facts && r.facts.length) {
      h += '<ul class="s-facts">' + r.facts.map(function (f) { return '<li>' + highlight(f, toks) + '</li>'; }).join('') + '</ul>';
    }
    var sn = snippet(r, toks);
    if (sn) h += '<p class="s-snip">' + highlight(sn, toks) + '</p>';
    h += '<p class="s-links"><a href="' + esc(r.u) + '">' + esc(r.ul || 'Open') + '</a></p>';
    h += '</li>';
    return h;
  }

  function current() {
    var toks = tokens(state.q);
    var q = toks.join(' ');
    var pool = records.filter(function (r) { return state.ds === 'all' || r.d === state.ds; });
    var res;
    if (toks.length) {
      res = pool.filter(function (r) { return matches(r, toks); });
      res.forEach(function (r) { r._s = score(r, q, toks); });
    } else {
      res = pool.slice();
      res.forEach(function (r) { r._s = 0; });
    }
    var byTitle = function (a, b) { return a._t < b._t ? -1 : a._t > b._t ? 1 : 0; };
    if (state.sort === 'az') res.sort(byTitle);
    else res.sort(function (a, b) { return b._s - a._s || byTitle(a, b); });
    return { res: res, toks: toks };
  }

  function breakdown(res) {
    var n = {};
    res.forEach(function (r) { n[r.d] = (n[r.d] || 0) + 1; });
    return categories.filter(function (c) { return n[c.id]; })
      .map(function (c) { return c.label + ' ' + fmt(n[c.id]); }).join(' · ');
  }

  function pillButtons() {
    return Array.prototype.slice.call(pillsWrap.querySelectorAll('button[data-ds]'));
  }

  function renderPills() {
    var html = '<button type="button" data-ds="all" aria-pressed="true">All</button>';
    categories.forEach(function (c) {
      html += '<button type="button" data-ds="' + esc(c.id) + '" aria-pressed="false">' + esc(c.label) + '</button>';
    });
    pillsWrap.innerHTML = html;
    pillButtons().forEach(function (b) {
      b.addEventListener('click', function () {
        state.ds = b.getAttribute('data-ds');
        state.shown = PAGE;
        render();
      });
    });
  }

  function render() {
    var c = current();
    var res = c.res;
    var toks = c.toks;
    var hasQ = toks.length > 0;
    var browse = !hasQ && state.ds !== 'all';
    clearBtn.hidden = !input.value;

    pillButtons().forEach(function (b) {
      var d = b.getAttribute('data-ds');
      b.setAttribute('aria-pressed', String(d === state.ds));
      var base = hasQ
        ? records.filter(function (r) { return (d === 'all' || r.d === d) && matches(r, toks); }).length
        : (d === 'all' ? counts.all : counts[d]);
      b.innerHTML = esc(names[d] || d) + ' <span class="n">(' + fmt(base || 0) + ')</span>';
    });

    if (!hasQ && !browse) {
      list.innerHTML = '';
      more.hidden = true;
      status.textContent = 'Type a company, place, or keyword, or choose a category to browse its records. ' + fmt(counts.all) + ' records are indexed.';
      syncUrl();
      return;
    }
    if (!res.length) {
      list.innerHTML = '<li class="s-empty">No records match “' + esc(state.q) + '”' + (state.ds !== 'all' ? ' in ' + esc(names[state.ds] || state.ds) : '') + '. Try fewer words' + (state.ds !== 'all' ? ', or choose All' : '') + '.</li>';
      more.hidden = true;
      status.textContent = '0 results' + (hasQ ? ' for “' + state.q + '”' : '') + (state.ds !== 'all' ? ' in ' + (names[state.ds] || state.ds) : '') + '.';
      syncUrl();
      return;
    }
    var shown = Math.min(state.shown, res.length);
    list.innerHTML = res.slice(0, shown).map(function (r) { return card(r, toks); }).join('');
    more.hidden = shown >= res.length;
    var msg = fmt(res.length) + ' result' + (res.length === 1 ? '' : 's');
    if (hasQ) msg += ' for “' + state.q + '”';
    if (state.ds !== 'all') msg += ' in ' + (names[state.ds] || state.ds);
    if (state.ds === 'all' && hasQ) {
      var bd = breakdown(res);
      if (bd) msg += ' (' + bd + ')';
    }
    msg += '. Showing ' + fmt(shown) + '. Sorted by ' + (state.sort === 'az' ? 'A–Z' : 'relevance') + '.';
    status.textContent = msg;
    syncUrl();
  }

  function syncUrl() {
    if (!history.replaceState) return;
    var p = [];
    if (state.q) p.push('q=' + encodeURIComponent(state.q));
    if (state.ds !== 'all') p.push('ds=' + encodeURIComponent(state.ds));
    if (state.sort !== 'relevance') p.push('sort=' + encodeURIComponent(state.sort));
    history.replaceState(null, '', location.pathname + (p.length ? '?' + p.join('&') : ''));
  }

  function readUrl() {
    var p = new URLSearchParams(location.search);
    state.q = (p.get('q') || '').trim();
    input.value = state.q;
    var ds = p.get('ds');
    state.ds = ds && names[ds] && ds !== 'all' ? ds : 'all';
    var so = p.get('sort');
    state.sort = so === 'az' ? 'az' : 'relevance';
    sortSel.value = state.sort;
  }

  function fillCoverage() {
    if (!coverage) return;
    coverage.innerHTML = categories.map(function (c) {
      return '<li><strong>' + esc(c.label) + '</strong>: ' + fmt(counts[c.id] || 0) + ' records.</li>';
    }).join('') + '<li><strong>Total</strong>: ' + fmt(counts.all) + ' records.</li>';
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    state.q = input.value.trim();
    state.shown = PAGE;
    render();
  });
  input.addEventListener('input', function () {
    state.q = input.value.trim();
    state.shown = PAGE;
    render();
  });
  clearBtn.addEventListener('click', function () {
    input.value = '';
    state.q = '';
    state.shown = PAGE;
    render();
    input.focus();
  });
  sortSel.addEventListener('change', function () {
    state.sort = sortSel.value;
    state.shown = PAGE;
    render();
  });
  more.addEventListener('click', function () {
    var before = state.shown;
    state.shown += PAGE;
    render();
    var items = list.querySelectorAll('.s-card h3 a');
    if (items[before]) items[before].focus();
  });
  var exList = document.getElementById('s-ex-list');
  if (exList) {
    exList.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-q]');
      if (!b) return;
      input.value = b.getAttribute('data-q');
      state.q = input.value.trim();
      state.shown = PAGE;
      render();
      input.focus();
    });
  }

  fetch('search/index.json').then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (d) {
    counts = d.counts || {};
    categories = d.categories || [];
    categories.forEach(function (c) { names[c.id] = c.label; });
    records = d.records || [];
    records.forEach(function (r) {
      r._k = fold((r.k || '') + ' ' + (r.t || '') + ' ' + (r.m || '') + ' ' + (r.sn || ''));
      r._t = fold(r.t || '');
      r._m = fold(r.m || '');
    });
    renderPills();
    readUrl();
    fillCoverage();
    render();
  }).catch(function (e) {
    status.textContent = 'The search index could not be loaded. The rest of the site can still be browsed from the menu above.';
    console.error(e);
  });
})();
