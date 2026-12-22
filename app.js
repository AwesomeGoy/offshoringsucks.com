// Dual-front v0.1: OffshoringSucks.com and KeepItLocalUSA.org share ./data/*.json.
// Rules enforced here:
//  - Only claims with review_status "approved" AND a source_url are rendered.
//  - Only alternatives with review_status "approved" AND a source_url are rendered or counted.
//  - Company summaries are built from approved claims (summary_claim_ids), never free text.
//  - "Instead of" is shown only when replaces[] names a company that exists in companies.json.
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const state = { companies: [], kinds: {}, alternatives: [], categories: [], lastFocus: null };
  const DATA = './data/';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const approved = (x) => x.review_status === 'approved' && !!x.source_url;
  const catLabel = (id) => (state.categories.find((c) => c.id === id) || { label: id }).label;
  const fmtDate = (d) => {
    if (!d) return '—';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
    if (!m) return esc(d);
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  };
  const outcomeLabel = { reported: 'Reported', noticed: 'Notice filed', announced: 'Announced (not completed)', under_investigation: 'Under investigation (no finding announced)' };

  function summaryFor(co) {
    const ids = co.summary_claim_ids || [];
    return ids.map((id) => co.claims.find((c) => c.id === id)).filter((c) => c && approved(c)).map((c) => c.statement);
  }

  async function load() {
    try {
      const [cRes, aRes] = await Promise.all([fetch(DATA + 'companies.json'), fetch(DATA + 'alternatives.json')]);
      if (!cRes.ok || !aRes.ok) throw new Error('data fetch failed');
      const cData = await cRes.json();
      const aData = await aRes.json();
      state.kinds = cData.kind_values || {};
      state.companies = (cData.companies || []).map((co) => ({ ...co, claims: (co.claims || []).filter(approved) })).filter((co) => co.claims.length);
      state.categories = aData.categories || [];
      state.alternatives = (aData.alternatives || []).filter(approved);
      if ($('#company-list')) { setupCompanyFilters(); renderCompanies(); }
      if ($('#alt-list')) { setupAltFilter(); renderAlternatives(); }
    } catch (err) {
      $$('.result-count').forEach((p) => { p.textContent = 'Could not load the data. If you opened this file directly, serve the folder with a local web server.'; });
      console.error(err);
    }
  }

  /* ---------- Tracker ---------- */
  function setupCompanyFilters() {
    [...new Set(state.companies.map((c) => c.industry))].sort().forEach((i) => $('#industry').add(new Option(i, i)));
    const kinds = [...new Set(state.companies.flatMap((c) => c.claims.map((k) => k.kind)))];
    kinds.forEach((k) => $('#flag').add(new Option(state.kinds[k] || k, k)));
    let t;
    $('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderCompanies, 150); });
    $('#industry').addEventListener('change', renderCompanies);
    $('#flag').addEventListener('change', renderCompanies);
  }

  function renderCompanies() {
    const q = $('#q').value.trim().toLowerCase();
    const ind = $('#industry').value;
    const kind = $('#flag').value;
    const list = state.companies.filter((co) => {
      if (q && !((co.display_name + ' ' + (co.ticker || '')).toLowerCase().includes(q))) return false;
      if (ind && co.industry !== ind) return false;
      if (kind && !co.claims.some((c) => c.kind === kind)) return false;
      return true;
    });
    $('#result-count').textContent = list.length + ' ' + (list.length === 1 ? 'company' : 'companies') + ' shown';
    const ul = $('#company-list');
    if (!list.length) { ul.innerHTML = '<li class="empty">No companies match. Try clearing a filter.</li>'; return; }
    ul.innerHTML = list.map(cardHTML).join('');
    ul.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openDetail(b.dataset.open, b)));
  }

  function cardHTML(co) {
    const kinds = [...new Set(co.claims.map((c) => c.kind))];
    const headingId = 'co-' + esc(co.id);
    const summary = summaryFor(co);
    return '<li><article class="card ' + (kinds.includes('federal_action') ? 'has-federal' : '') + '" aria-labelledby="' + headingId + '">' +
      '<p class="card-meta">' + esc(co.industry) + (co.ticker ? ' · ' + esc(co.ticker) : '') + '</p>' +
      '<h3 id="' + headingId + '">' + esc(co.display_name) + '</h3>' +
      summary.map((s) => '<p>' + esc(s) + '</p>').join('') +
      '<ul class="chips" aria-label="Types of records on file">' + kinds.map((k) => '<li class="chip">' + esc(state.kinds[k] || k) + '</li>').join('') + '</ul>' +
      '<p class="tally">' + co.claims.length + ' sourced ' + (co.claims.length === 1 ? 'record' : 'records') + '</p>' +
      '<button type="button" class="btn btn-primary" data-open="' + esc(co.id) + '">See the record<span class="visually-hidden"> for ' + esc(co.display_name) + '</span></button>' +
      '</article></li>';
  }

  function openDetail(id, trigger) {
    const co = state.companies.find((c) => c.id === id);
    if (!co) return;
    state.lastFocus = trigger;
    $('#detail-title').textContent = co.display_name;
    $('#detail-body').innerHTML =
      '<p class="card-meta">' + esc(co.industry) + (co.ticker ? ' · ' + esc(co.ticker) : '') + '</p>' +
      '<h3>On the record</h3>' +
      '<table class="claims-table"><caption>Sourced records for ' + esc(co.display_name) + '</caption>' +
      '<thead><tr><th scope="col">What the record says</th><th scope="col">Source</th><th scope="col">Published</th><th scope="col">Status</th></tr></thead><tbody>' +
      co.claims.map((c) => '<tr>' +
        '<td data-label="What the record says">' + esc(c.statement) + (c.source_locator ? '<br><span class="small">' + esc(c.source_locator) + '</span>' : '') + '</td>' +
        '<td data-label="Source"><a href="' + esc(c.source_url) + '" rel="noopener" target="_blank">' + esc(c.source_type) + '<span class="visually-hidden"> (opens in new tab)</span></a></td>' +
        '<td data-label="Published">' + fmtDate(c.published_on || c.event_date) + '</td>' +
        '<td data-label="Status">' + esc(outcomeLabel[c.outcome_status] || c.outcome_status || '—') + '</td>' +
        '</tr>').join('') +
      '</tbody></table>' +
      (co.legal_entities && co.legal_entities.length ? '<p class="small">Entities named: ' + co.legal_entities.map((e) => esc(e.name) + ' (' + esc(e.role) + ')').join('; ') + '.</p>' : '') +
      evidencePanelHTML(co) +
      '<h3>Company response</h3>' +
      (co.company_response && co.company_response.text && co.company_response.source_url
        ? '<p class="response">' + esc(co.company_response.text) + ' <a href="' + esc(co.company_response.source_url) + '" rel="noopener" target="_blank">Source</a></p>'
        : '<p class="response">No sourced company response is on file yet. Companies can send one with the correction link below.</p>') +
      '<p><a href="mailto:hello@azbotsmith.com?subject=' + encodeURIComponent('Correction: ' + co.display_name) + '">Request a correction to this card</a></p>';
    const dlg = $('#detail');
    dlg.showModal();
    $('#detail-close').focus();
  }


  /* ---------- Verified Public Records & Entity Evidence panel (OffshoringSucks only) ---------- */
  const EVIDENCE_NOTE = 'Matched strictly by verified legal entity and SEC CIK — no automated name matching and no composite score';
  function evidencePanelHTML(co) {
    if (document.body.dataset.evidencePanel !== 'on') return '';
    const ev = co.entity_verification;
    const wr = co.workplace_records && Array.isArray(co.workplace_records.records) ? co.workplace_records.records : [];
    const recs = wr.filter((r) => r.review_status === 'approved' && !!r.source_url);
    if (!ev || !ev.legal_name || !ev.sec_cik) return '';
    const cikUrl = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=' + encodeURIComponent(ev.sec_cik);
    return '<section class="evidence-panel" aria-labelledby="evidence-title">' +
      '<h3 id="evidence-title">Verified Public Records &amp; Entity Evidence</h3>' +
      '<dl class="evidence-meta">' +
        '<div><dt>Legal entity</dt><dd>' + esc(ev.legal_name) + (ev.legal_name_source_url ? ' <a class="small" href="' + esc(ev.legal_name_source_url) + '" rel="noopener" target="_blank">(Form 10-K cover<span class="visually-hidden">, opens in new tab</span>)</a>' : '') + '</dd></div>' +
        '<div><dt>SEC CIK</dt><dd><a href="' + esc(cikUrl) + '" rel="noopener" target="_blank">' + esc(ev.sec_cik) + '<span class="visually-hidden"> on SEC EDGAR (opens in new tab)</span></a></dd></div>' +
        '<div><dt>Last verified</dt><dd>' + fmtDate(ev.last_verified) + '</dd></div>' +
      '</dl>' +
      (ev.related_entities && ev.related_entities.length ? '<p class="small"><strong>Related entities:</strong> ' + ev.related_entities.map((e) => esc(e.name) + (e.sec_cik ? ' (SEC CIK ' + esc(e.sec_cik) + ')' : '') + ': ' + esc(e.relationship)).join(' ') + '</p>' : '') +
      '<h4>Verified primary records (' + recs.length + ')</h4>' +
      (recs.length ? '<ul class="evidence-records">' + recs.map((r) => '<li>' +
          '<p class="evidence-rec-head"><strong>' + esc(r.record_type) + '</strong> · ' + esc(r.agency_or_source) + ' · ' + fmtDate(r.record_date) + '</p>' +
          '<p>' + esc(r.summary) + '</p>' +
          '<p class="small">Entity named on record: ' + esc(r.entity_named_on_record || '—') + (r.outcome_status ? ' · Status: ' + esc(outcomeLabel[r.outcome_status] || r.outcome_status) : '') + ' · <a href="' + esc(r.source_url) + '" rel="noopener" target="_blank">Primary source<span class="visually-hidden"> for ' + esc(r.record_type) + ' (opens in new tab)</span></a></p>' +
        '</li>').join('') + '</ul>' : '<p>No verified records on file.</p>') +
      (ev.sources_checked && ev.sources_checked.length ? '<details class="evidence-sources"><summary>Sources checked and coverage gaps</summary><ul>' +
        ev.sources_checked.map((s) => '<li><strong>' + (s.url ? '<a href="' + esc(s.url) + '" rel="noopener" target="_blank">' + esc(s.source) + '</a>' : esc(s.source)) + ':</strong> ' + esc(s.result) + '</li>').join('') +
        '</ul></details>' : '') +
      '<p class="evidence-note small">' + esc(EVIDENCE_NOTE) + '.</p>' +
      '</section>';
  }

  function closeDetail() { const dlg = $('#detail'); if (dlg && dlg.open) dlg.close(); }

  /* ---------- Alternatives ---------- */
  function setupAltFilter() {
    state.categories.forEach((c) => $('#alt-category').add(new Option(c.label, c.id)));
    $('#alt-category').addEventListener('change', renderAlternatives);
  }

  function insteadOf(a) {
    const names = (a.replaces || []).map((id) => state.companies.find((c) => c.id === id)).filter(Boolean).map((c) => c.display_name);
    return names.length ? '<p class="alt-instead"><span class="alt-label">Instead of</span>' + esc(names.join(', ')) + '</p>' : '';
  }

  function altCard(a) {
    const h = $('#alt-list').dataset.heading || 'h3';
    return '<li><article class="alt-card">' +
      '<p class="card-meta">' + esc(catLabel(a.category)) + '</p>' +
      '<' + h + '>' + esc(a.name) + '</' + h + '>' +
      '<p class="alt-service">' + esc(a.product_service) + '</p>' +
      insteadOf(a) +
      '<p>' + esc(a.support_claim) + '</p>' +
      '<p class="alt-meta">Channel: ' + esc(a.support_channel) + ' · Location stated: ' + esc(a.support_location) + '</p>' +
      (a.availability_note ? '<p class="alt-meta">' + esc(a.availability_note) + '</p>' : '') +
      '<p class="alt-meta"><a href="' + esc(a.source_url) + '" rel="noopener" target="_blank">Provider\'s own statement<span class="visually-hidden"> about ' + esc(a.name) + ' (opens in new tab)</span></a> · Checked ' + fmtDate(a.checked_on) + '</p>' +
      '</article></li>';
  }

  function renderAlternatives() {
    const cat = $('#alt-category').value;
    const list = state.alternatives.filter((a) => !cat || a.category === cat);
    $('#alt-count').textContent = list.length + ' ' + (list.length === 1 ? 'company' : 'companies') + ' with U.S.-based support listed';
    const ul = $('#alt-list');
    if (!list.length) {
      ul.innerHTML = '<li class="empty">Nothing listed in this category yet. Know a company with U.S.-based support? <a href="mailto:hello@azbotsmith.com?subject=U.S.-based%20alternative">Suggest one</a>.</li>';
      return;
    }
    if (ul.dataset.group === 'category' && !cat) {
      ul.className = 'alt-groups';
      ul.innerHTML = state.categories.map((c) => {
        const items = list.filter((a) => a.category === c.id);
        if (!items.length) return '';
        return '<div role="group" aria-labelledby="cat-' + esc(c.id) + '"><h3 class="cat-heading" id="cat-' + esc(c.id) + '">' + esc(c.label) + ' <span class="small">(' + items.length + ')</span></h3>' +
          '<ul class="alt-grid">' + items.map(altCard).join('') + '</ul></div>';
      }).join('');
    } else {
      ul.className = 'alt-grid';
      ul.innerHTML = list.map(altCard).join('');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if ($('#detail-close')) {
      $('#detail-close').addEventListener('click', closeDetail);
      $('#detail').addEventListener('close', () => { if (state.lastFocus) state.lastFocus.focus(); });
      $('#detail').addEventListener('click', (e) => { if (e.target.id === 'detail') closeDetail(); });
    }
    load();
  });
})();
