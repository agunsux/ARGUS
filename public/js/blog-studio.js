'use strict';
(() => {
  const $ = id => document.getElementById(`studio-${id}`);
  const editor = $('editor');
  let editing, timer, generation = 0;
  const wib = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
  const format = date => date ? wib.format(new Date(date)) : '—';
  const node = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const report = error => { $('message').textContent = error.message || error; };
  const guarded = fn => async event => { try { await fn(event); } catch (error) { report(error); } };
  async function api(path, method = 'GET', data) {
    const response = await adminFetch(`/api/admin/blog${path}`, { method, ...(data !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return result;
  }
  function auditText(audit) {
    return [`GEO ${audit.geo_score}/100 • Variasi kalimat (SD): ${audit.sentence_length_stddev} • ${audit.word_count} kata`,
      ...audit.checklist.map(x => `${x.passed ? '✓' : '—'} ${x.label}`),
      ...audit.humanity_warnings, `Frasa terdeteksi: ${audit.slop_hits.map(x => `${x.phrase} (${x.count}×)`).join(', ') || 'tidak ada'}`].join('\n');
  }
  function parse(text, name) {
    try { return JSON.parse(text || '[]'); } catch { throw new Error(`${name} bukan JSON yang valid.`); }
  }
  function data() {
    const values = Object.fromEntries(new FormData(editor));
    values.featured = editor.elements.featured.checked;
    values.scheduled_publish_at = values.schedule ? `${values.schedule}:00+07:00` : null;
    delete values.schedule;
    for (const name of ['key_facts_json', 'faq_json']) values[name] = parse(values[name], name);
    values.related_event_slugs = values.related_event_slugs.split(',').map(x => x.trim()).filter(Boolean);
    return values;
  }
  function auditLater() {
    clearTimeout(timer);
    const token = ++generation;
    timer = setTimeout(async () => {
      try {
        const a = await api('/audit', 'POST', data());
        if (token === generation) $('audit').textContent = auditText(a);
      } catch (error) { if (token === generation) $('audit').textContent = error.message; }
    }, 300);
  }
  function edit(post) {
    editing = post?.id;
    editor.reset();
    const fields = editor.elements;
    fields.slug.readOnly = Boolean(editing);
    if (post) {
      for (const name of ['title','slug','category','lang','author_name','reviewed_by','status','tldr','body_markdown']) fields[name].value = post[name] || '';
      for (const name of ['key_facts_json','faq_json']) fields[name].value = JSON.stringify(post[name], null, 2);
      fields.featured.checked = post.featured;
      fields.schedule.value = post.scheduled_publish_at ? format(post.scheduled_publish_at).replace(' ', 'T') : '';
      fields.related_event_slugs.value = post.related_event_slugs.join(', ');
      $('audit').textContent = auditText(post.geo_audit_json);
    } else $('audit').textContent = '';
    fields.title.focus();
  }
  function button(label, action) {
    const b = node('button', label);
    b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.addEventListener('click', guarded(action));
    return b;
  }
  async function transition(post, status, scheduled_publish_at = null) {
    await api(`/posts/${post.id}`, 'PUT', { status, scheduled_publish_at });
    if (editing === post.id) edit();
    await load(); report(`${post.slug}: ${status}`);
  }
  async function load() {
    const [overview, { posts }] = await Promise.all([api('/overview'), api('/posts')]);
    $('kpi').replaceChildren(...[['Published', overview.published], ['Scheduled', overview.scheduled], ['Draft', overview.draft], ['Avg GEO', overview.avg_geo_score], ['Rilis berikutnya', overview.next_release_wib]].map(([k,v]) => node('p', `${k}: ${v ?? '—'}`)));
    $('feeds').textContent = 'Pemeriksaan generator: ' + Object.entries(overview.endpoints).map(([p, status]) => `${p} → ${status}`).join(' · ');
    $('runs').replaceChildren(...overview.runs.map(r => node('li', `${format(r.executed_at)} WIB · ${r.trigger_source} · ${r.published_count} dirilis`)));
    $('queue').replaceChildren(...posts.map(post => {
      const row = node('tr', ''), score = node('span', `${post.geo_score}/100`);
      score.className = 'studio-score'; score.dataset.level = post.geo_score >= 80 ? 'good' : post.geo_score >= 60 ? 'mid' : 'low';
      row.append(...[`${post.title} / ${post.slug}`, post.category, post.status, format(post.scheduled_publish_at)].map(s => node('td', s)));
      const scoreCell = row.insertCell(); scoreCell.append(score);
      const actions = node('div', ''); actions.className = 'studio-actions';
      const preview = node('a', 'Preview'); preview.href = `/api/admin/blog/posts/${post.id}/preview`; preview.target = '_blank'; preview.rel = 'noopener noreferrer';
      actions.append(preview, button('Edit', () => edit(post)), button('Publish Now', async () => { if (confirm('Publikasikan artikel sekarang?')) await transition(post, 'PUBLISHED'); }),
        button('Reschedule', () => { edit(post); editor.elements.status.value = 'SCHEDULED'; editor.elements.schedule.focus(); }),
        button('Archive', async () => { if (confirm('Arsipkan artikel dan sembunyikan dari publik?')) await transition(post, 'ARCHIVED'); }));
      row.insertCell().append(actions);
      return row;
    }));
  }
  editor.addEventListener('input', auditLater);
  $('new').addEventListener('click', () => edit());
  editor.addEventListener('submit', guarded(async event => {
    event.preventDefault();
    const values = data();
    const { post } = await api(editing ? `/posts/${editing}` : '/posts', editing ? 'PUT' : 'POST', values);
    edit(post); await load(); report('Artikel tersimpan.');
  }));
  $('batch').addEventListener('submit', guarded(async event => {
    event.preventDefault();
    const dryRun = event.submitter?.value !== 'apply';
    const result = $('batch-result');
    result.textContent = '';
    try {
      const posts = parse($('batch').elements.batch.value, 'Batch');
      const reply = await api('/import-batch', 'POST', { dryRun, posts });
      result.textContent = reply.posts.map(p => `${p.slug} · ${p.status}\n${auditText(p.geo_audit_json)}`).join('\n\n');
      if (!dryRun) await load();
    } catch (error) { result.textContent = error.message; }
  }));
  $('publish').addEventListener('click', guarded(async () => {
    const { run } = await api('/run-publisher', 'POST');
    await load(); report(`${run.published_count} artikel dirilis.`);
  }));
  window.TikumBlogStudio = { load: guarded(load) };
})();