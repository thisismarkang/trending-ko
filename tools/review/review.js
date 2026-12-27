// 검수실 화면을 움직이는 스크립트입니다.
// 바깥에서 온 글(저장소 이름, 설명서, AI 초안)은 모두 textContent 로만 넣습니다.
// innerHTML 은 이 파일 어디에서도 쓰지 않습니다.
'use strict';

(() => {
  const TOKEN = document.querySelector('meta[name="review-token"]')?.content || '';
  const $ = (id) => document.getElementById(id);

  const state = {
    tab: 'drafts',
    summary: null,
    drafts: [],
    approved: [],
    site: null,
    previewBase: '',
    selected: null, // 고른 초안의 slug
    detail: null, // 서버가 준 자세한 내용
    form: null, // 지금 화면에서 고치고 있는 글
    dirty: false,
    busy: false,
    decide: { what: false, who: false, caution: false, ease: false, copy: false },
    rejectOpen: false,
    share: { disclose: true, data: null },
    voices: { where: 'local', data: null, busy: false },
  };

  // 지금 그려진 화면에서 나중에 고쳐 써야 하는 조각들
  const refs = { fields: new Map(), card: {}, decide: {}, problems: null, notes: null, title: null };

  // ───────────────────────── 작은 도구 ─────────────────────────

  /** 요소를 만듭니다. 글자는 모두 글자 그대로(textContent) 들어갑니다. */
  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = String(v);
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
      else if (k === 'value') node.value = String(v);
      else if (k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'open' || k === 'readOnly') node[k] = !!v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    append(node, children);
    return node;
  }

  function append(node, children) {
    for (const c of children.flat(Infinity)) {
      if (c === undefined || c === null || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }

  function clear(node) {
    node.replaceChildren();
    return node;
  }

  const count = (s) => [...String(s ?? '')].length;
  const num = (n) => Number(n ?? 0).toLocaleString('ko-KR');
  const str = (v) => (typeof v === 'string' ? v : '');

  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: body === undefined ? { 'X-Review-Token': TOKEN } : { 'X-Review-Token': TOKEN, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        credentials: 'same-origin',
      });
    } catch {
      return { ok: false, code: 'network', message: '검수실 프로그램과 연결이 끊겼습니다. 검은 창에서 프로그램이 켜져 있는지 확인한 뒤 화면을 새로 고쳐 주세요(F5).' };
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!data || typeof data !== 'object') return { ok: false, code: 'bad-response', message: `응답을 읽지 못했습니다(${res.status}). 화면을 새로 고쳐 주세요(F5).` };
    return data;
  }

  let noticeTimer = 0;
  function notice(text, { problem = false, stay = false } = {}) {
    const box = $('notice');
    box.textContent = text;
    box.classList.toggle('is-problem', problem);
    box.hidden = false;
    clearTimeout(noticeTimer);
    if (!stay) noticeTimer = setTimeout(() => (box.hidden = true), problem ? 8000 : 4000);
  }

  function easeBadge(info) {
    const tone = Number.isInteger(info?.tone) && info.tone >= 0 && info.tone <= 4 ? info.tone : 0;
    const shapes = ['circle-filled', 'circle-half', 'square', 'brackets', 'dashed'];
    const shape = shapes.includes(info?.shape) ? info.shape : 'dashed';
    return el('span', { class: `ease tone-${tone}` }, el('span', { class: `ease-mark shape-${shape}`, 'aria-hidden': 'true' }), str(info?.label) || '확인 중');
  }

  /** 설정에 적힌 우리 사이트의 도구 화면인지 */
  function isSitePage(href) {
    const base = str(state.site?.url).replace(/\/+$/, '');
    return base.startsWith('https://') && href.startsWith(`${base}/tool/`) && /^[A-Za-z0-9._-]+\/(?:#[a-z]+)?$/.test(href.slice(base.length + 6));
  }

  /** 새 창으로 여는 바깥 링크. https://github.com/, 이 PC의 미리보기, 우리 사이트의 도구 화면만 링크로 만듭니다. */
  function outLink(href, label) {
    const ok = typeof href === 'string' && (/^https:\/\/github\.com\/[A-Za-z0-9._/-]+$/.test(href) || /^http:\/\/localhost:\d+\/[A-Za-z0-9._/-]*(?:#[a-z]+)?$/.test(href) || isSitePage(href));
    if (!ok) return el('span', { class: 'panel-note', text: `${label} (주소를 만들 수 없습니다)` });
    return el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: label });
  }

  // ───────────────────────── 탭 ─────────────────────────

  const TABS = ['drafts', 'approved', 'share', 'voices'];

  function setTab(tab) {
    state.tab = tab;
    for (const t of TABS) {
      $(`tab-${t}`).setAttribute('aria-selected', t === tab ? 'true' : 'false');
      $(`view-${t}`).hidden = t !== tab;
    }
    if (tab === 'approved') renderApproved();
    if (tab === 'share') loadShare();
    if (tab === 'voices') loadVoices();
  }

  // ───────────────────────── 전체 상태 불러오기 ─────────────────────────

  async function loadState() {
    const r = await api('GET', '/api/state');
    if (!r.ok) {
      $('summary-line').textContent = '목록을 불러오지 못했습니다.';
      notice(r.message || '목록을 불러오지 못했습니다.', { problem: true, stay: true });
      return false;
    }
    state.summary = r.summary;
    state.drafts = Array.isArray(r.drafts) ? r.drafts : [];
    state.approved = Array.isArray(r.approved) ? r.approved : [];
    state.site = r.site || null;
    state.previewBase = str(r.previewBase);
    $('site-name').textContent = str(state.site?.name);
    renderSummary();
    renderDraftList();
    if (state.tab === 'approved') renderApproved();
    showPreview(r.preview);
    return true;
  }

  function renderSummary() {
    const s = state.summary || {};
    $('summary-line').textContent = `오늘 볼 초안 ${num(s.drafts)}건 · 승인됨 ${num(s.approved)}건`;
    const parts = [];
    if (s.snapshotDateHuman) parts.push(`${s.snapshotDateHuman} 목록 ${num(s.snapshotCount)}개 기준`);
    parts.push(`오늘 승인 ${num(s.approvedToday)}건`);
    $('summary-sub').textContent = parts.join(' · ');
    $('tab-drafts').textContent = `초안 ${num(s.drafts)}`;
    $('tab-approved').textContent = `승인된 글 ${num(s.approved)}`;
  }

  function renderDraftList() {
    const list = clear($('draft-list'));
    if (!state.drafts.length) {
      list.append(el('li', { class: 'panel-note', text: '볼 초안이 없습니다. 초안 프로그램이 돌면 여기에 올라옵니다.' }));
      return;
    }
    for (const d of state.drafts) {
      const rank = d.rank ? `오늘 ${d.rank}위` : '오늘 목록에 없음';
      const tasks = d.tasks.map((t) => t.label).join(', ') || '없음';
      const needs = d.prerequisites.map((p) => p.label).join(', ') || '없음';
      const button = el(
        'button',
        { type: 'button', class: 'draft-item', 'aria-current': d.slug === state.selected ? 'true' : 'false', on: { click: () => selectDraft(d.slug) } },
        el('span', { class: 'draft-rank', text: d.starsToday ? `${rank} · 오늘 개발자 관심(별) +${num(d.starsToday)}` : rank }),
        el('span', { class: 'draft-name', text: d.broken ? '열 수 없는 초안' : d.koName || '(한국어 이름 없음)' }),
        el('span', { class: 'draft-orig', text: d.fullName || d.slug }),
        d.broken
          ? el('span', { class: 'draft-meta', text: str(d.problem) })
          : [
              el('span', { class: 'draft-row' }, easeBadge(d.ease), d.ease.candidateReady ? el('span', { class: 'chip chip-strong', text: '"바로 쓸 수 있어요" 후보' }) : null),
              el('span', { class: 'draft-meta' }, el('strong', { text: '일감 ' }), tasks),
              el('span', { class: 'draft-meta' }, el('strong', { text: '준비물 ' }), needs),
              el('span', { class: 'draft-meta' }, el('strong', { text: '확인할 점 ' }), d.checks.length ? `${d.checks.length}가지` : '없음'),
              el('span', { class: 'draft-meta', text: d.generatedAtHuman ? `초안 쓴 시각 ${d.generatedAtHuman}` : '초안 쓴 시각 모름' }),
            ],
      );
      list.append(el('li', null, button));
    }
  }

  // ───────────────────────── 초안 고르기 ─────────────────────────

  async function selectDraft(slug, { force = false } = {}) {
    if (!force && slug === state.selected && state.detail) return; // 이미 열려 있는 초안
    if (!force && state.dirty && !window.confirm('고친 내용을 아직 저장하지 않았습니다. 저장하지 않고 다른 초안으로 넘어갈까요?')) return;
    state.selected = slug;
    state.dirty = false;
    state.rejectOpen = false;
    state.decide = { what: false, who: false, caution: false, ease: false, copy: false };
    renderDraftList();
    const pane = clear($('draft-detail'));
    pane.append(el('p', { class: 'empty', text: '불러오는 중입니다.' }));
    const r = await api('GET', `/api/detail?slug=${encodeURIComponent(slug)}&kind=draft`);
    if (state.selected !== slug) return; // 그사이 다른 초안을 고른 경우
    if (!r.ok) {
      state.detail = null;
      state.form = null;
      renderBroken(slug, r);
      return;
    }
    state.detail = r;
    state.form = makeForm(r.content);
    renderDetail();
    pane.scrollTop = 0;
  }

  /** 열 수 없는 초안: 사유만 보여 주고 버릴 수 있게 합니다. */
  function renderBroken(slug, r) {
    const pane = clear($('draft-detail'));
    refs.decide = {}; // 앞서 보던 초안의 단추는 더 쓰지 않습니다.
    refs.fields = new Map();
    const reason = el('input', { type: 'text', value: '파일이 깨져 열 수 없음', maxlength: '160', 'aria-label': '버리는 사유 한 줄' });
    pane.append(
      el(
        'div',
        { class: 'panel' },
        el('h2', { class: 'panel-title', text: '이 초안은 열 수 없습니다' }),
        el('p', { text: str(r.message) || '초안을 불러오지 못했습니다.' }),
        r.code === 'not-found'
          ? el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn', text: '목록 새로 고침', on: { click: () => refreshAfterChange() } }))
          : el('div', { class: 'reject-box' }, el('label', { class: 'field-label', text: '버리는 사유 한 줄' }), reason, el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn', text: '이 초안 버리기', on: { click: () => doReject(slug, reason.value) } }))),
      ),
    );
  }

  function makeForm(c) {
    const howto = c.howto && typeof c.howto === 'object' ? c.howto : null;
    return {
      koName: str(c.koName),
      headline: str(c.headline),
      what: str(c.what),
      hasExample: !!(c.example && typeof c.example === 'object'),
      example: { taskId: str(c.example?.taskId), before: str(c.example?.before), after: str(c.example?.after), hurdle: str(c.example?.hurdle) },
      hasOverview: !!(c.overview && typeof c.overview === 'object'),
      overview: { what: str(c.overview?.what), who: str(c.overview?.who), prep: str(c.overview?.prep) },
      useCases: (Array.isArray(c.useCases) ? c.useCases : []).map((u) => ({ taskId: str(u?.taskId), text: str(u?.text) })),
      cautions: (Array.isArray(c.cautions) ? c.cautions : []).map(str),
      howto: howto
        ? {
            minutes: Number.isInteger(howto.minutes) ? String(howto.minutes) : '5',
            steps: (Array.isArray(howto.steps) ? howto.steps : []).map((s) => ({ text: str(s?.text), find: str(s?.find), copy: str(s?.copy) })),
            done: str(howto.done),
            troubles: (Array.isArray(howto.troubles) ? howto.troubles : []).map(str),
            remove: str(howto.remove),
          }
        : null,
      operatorNote: str(c.operatorNote),
      videoUrl: str(c.review?.videoUrl),
    };
  }

  /** 서버에 보낼 "고친 내용". 고칠 수 있는 칸만 담습니다. */
  function collectChanges() {
    const f = state.form;
    const changes = {
      koName: f.koName,
      headline: f.headline,
      what: f.what,
      useCases: f.useCases.map((u) => ({ taskId: u.taskId, text: u.text })),
      cautions: [...f.cautions],
      howto: f.howto
        ? {
            minutes: /^\d+$/.test(f.howto.minutes.trim()) ? Number(f.howto.minutes.trim()) : f.howto.minutes,
            steps: f.howto.steps.map((s) => ({ text: s.text, find: s.find, copy: s.copy })),
            done: f.howto.done,
            troubles: [...f.howto.troubles],
            remove: f.howto.remove,
          }
        : null,
      operatorNote: f.operatorNote,
      review: { videoUrl: f.videoUrl },
    };
    if (f.hasExample || f.example.before || f.example.after || f.example.hurdle) changes.example = { ...f.example };
    if (f.hasOverview || f.overview.what || f.overview.who || f.overview.prep) changes.overview = { ...f.overview };
    return changes;
  }

  /** 비워 둔 예시·주의할 점·단계는 보내기 전에 화면에서도 뺍니다(서버가 알려 주는 칸 번호와 맞추기 위해서입니다). */
  function pruneForm() {
    const f = state.form;
    let changed = false;
    const keep = (arr, pred) => {
      const next = arr.filter(pred);
      if (next.length !== arr.length) changed = true;
      return next;
    };
    f.useCases = keep(f.useCases, (u) => u.text.trim());
    f.cautions = keep(f.cautions, (c) => c.trim());
    if (f.howto) {
      f.howto.steps = keep(f.howto.steps, (s) => s.text.trim() || s.find.trim() || s.copy.trim());
      f.howto.troubles = keep(f.howto.troubles, (t) => t.trim());
    }
    if (changed) rebuildEditor();
  }

  function markDirty() {
    if (!state.dirty) {
      state.dirty = true;
      updateDecide();
    }
  }

  // ───────────────────────── 고른 초안 그리기 ─────────────────────────

  function renderDetail() {
    const d = state.detail;
    const pane = clear($('draft-detail'));
    refs.fields = new Map();

    const rank = d.today?.rank ? `오늘 ${d.today.rank}위` : '오늘 목록에 없음';
    const head = el(
      'div',
      { class: 'detail-head' },
      (refs.title = el('h1', { class: 'detail-title', text: str(d.content.koName) || '(한국어 이름 없음)' })),
      el('p', { class: 'detail-sub', text: [str(d.content.fullName) || d.slug, rank, d.generatedAtHuman ? `초안 쓴 시각 ${d.generatedAtHuman}` : '', str(d.content.ai?.model) ? `AI ${str(d.content.ai.model)}` : ''].filter(Boolean).join(' · ') }),
      el('div', { class: 'detail-links' }, outLink(d.repoUrl, '원본 저장소 열기'), outLink(d.previewUrl, '미리보기 화면에서 열기(미리보기 서버가 켜져 있을 때)')),
    );

    refs.problems = el('div', { class: 'problems', hidden: true });
    refs.notes = el('div', { class: 'check-notes', hidden: true });

    const main = el('div', { class: 'detail-main' }, refs.problems, refs.notes, buildEditor(), buildTasks(), buildFacts(), buildReadme(), buildTranslation());
    const side = el('div', { class: 'detail-side' }, buildCard(), buildDecide());
    pane.append(head, el('div', { class: 'detail-grid' }, main, side));

    showProblems(d.problems, d.problems?.length ? '이 초안에는 고쳐야 할 점이 있습니다. 고친 뒤 저장해 주세요.' : '');
    showNotes(d.notes, d.checkedBy);
    updateCard();
    updateDecide();
  }

  // ── 방문자가 볼 카드 ──

  function buildCard() {
    const c = (refs.card = {});
    c.badge = el('span', null);
    c.jobs = el('span', { class: 'vc-jobs' });
    c.name = el('h3', { class: 'vc-name' });
    c.orig = el('div', { class: 'vc-orig' });
    c.what = el('p', { class: 'vc-what' });
    c.how = el('p', { class: 'vc-how' });
    c.needs = el('p', { class: 'vc-needs' });
    c.stars = el('p', { class: 'vc-stars' });
    c.checks = el('div', { class: 'vc-checks' });
    c.status = el('p', { class: 'vc-status' });
    return el(
      'section',
      { class: 'side-card', 'aria-label': '방문자가 볼 카드 미리보기' },
      el('h2', { class: 'panel-title', text: '방문자가 볼 카드' }),
      el('p', { class: 'panel-note', text: '글을 고치면 이 카드도 바로 바뀝니다. 실제 사이트와 배치가 조금 다를 수 있습니다.' }),
      el('article', { class: 'visitor-card' }, el('div', { class: 'vc-top' }, c.badge, c.jobs), el('p', { class: 'vc-disclaimer', text: str(state.detail.labels.disclaimer) }), el('div', null, c.name, c.orig), c.what, c.how, c.needs, c.stars, c.checks, c.status),
    );
  }

  function setText(node, text, placeholder) {
    const empty = !text;
    node.textContent = empty ? placeholder : text;
    node.classList.toggle('is-placeholder', empty);
  }

  function updateCard() {
    const d = state.detail;
    const f = state.form;
    const c = refs.card;
    if (!d || !f || !c.badge) return;
    const L = d.labels;
    // "바로 쓸 수 있어요"는 후보이면서 운영자가 직접 써 봤다고 표시했을 때만 붙습니다.
    const ease = L.ease.candidateReady && state.decide.ease ? L.ready : L.ease;
    clear(c.badge).append(easeBadge(ease));
    c.jobs.textContent = L.jobs.join(' · ');
    setText(c.name, f.koName.trim(), '(한국어 이름을 적어 주세요)');
    c.orig.textContent = str(d.content.fullName);
    setText(c.what, f.what.trim(), '(무엇을 해 주는지 한 문장을 적어 주세요)');
    // 실제 사이트 카드와 같은 이름표로, 한 줄에 하나씩 보여 줍니다(글의 앞머리에 있는 "지금은", "이걸 쓰면"은 이름표와 겹치므로 뗍니다)
    const stripLead = (text, lead) => (text.startsWith(lead) ? text.slice(lead.length).trim() : text);
    const before = stripLead(f.example.before.trim(), '지금은');
    const after = stripLead(f.example.after.trim(), '이걸 쓰면');
    const hurdle = f.example.hurdle.trim();
    const how = [before ? `지금 하는 방식: ${before}` : '', after ? `이 도구를 쓸 때: ${after}` : '', hurdle ? `걸림돌: ${hurdle}` : ''].filter(Boolean).join('\n');
    setText(c.how, how, '(직무 예시가 없습니다)');
    clear(c.needs).append(el('strong', { text: '준비물 ' }), L.prerequisites.map((p) => p.label).join(' · ') || '없음');
    c.stars.textContent = d.today ? `오늘 개발자 관심(별) +${num(d.today.starsToday)} · 오늘 ${d.today.rank}위` : '오늘 목록에는 없는 저장소입니다';
    c.checks.textContent = L.checks.length ? `쓰기 전에 확인 · 확인할 점 ${L.checks.length}가지` : '쓰기 전에 확인 · 확인할 점 없음';
    c.status.textContent = `검수 전 초안입니다. 승인하면 "운영자가 읽고 승인함${L.ease.candidateReady && state.decide.ease ? ' · 직접 해 봄' : ''}"으로 바뀝니다.`;
  }

  // ── 고칠 수 있는 칸 ──

  /**
   * 글 칸 하나를 만듭니다.
   *   path: 서버가 문제를 알려 줄 때 쓰는 칸 이름(예: howto.steps[0].copy)
   *   get/set: state.form 에서 값을 읽고 쓰는 함수
   */
  function field({ path, label, hint, limit, get, set, multiline = false, mono = false, type = 'text', placeholder = '' }) {
    const counter = limit ? el('span', { class: 'field-count' }) : null;
    const input = multiline ? el('textarea', { rows: '2', placeholder }) : el('input', { type, placeholder });
    input.value = get();
    input.setAttribute('aria-label', label);
    const refresh = () => {
      if (!counter) return;
      const n = count(input.value);
      counter.textContent = n > limit ? `${n}/${limit}자 · ${n - limit}자 넘었습니다` : `${n}/${limit}자`;
      counter.classList.toggle('is-over', n > limit);
    };
    input.addEventListener('input', () => {
      set(input.value);
      refresh();
      markDirty();
      updateCard();
      wrap.classList.remove('has-problem');
    });
    refresh();
    const wrap = el('div', { class: `field${mono ? ' field-mono' : ''}` }, el('div', { class: 'field-top' }, el('span', { class: 'field-label', text: label }), counter), input, hint ? el('span', { class: 'field-hint', text: hint }) : null);
    if (path) refs.fields.set(path, wrap);
    return wrap;
  }

  /** 고르는 칸 하나를 만듭니다. options: [{ value, label }] */
  function selectField({ path, label, hint, options, get, set }) {
    const select = el('select', { 'aria-label': label }, options.map((o) => el('option', { value: o.value, text: o.label })));
    select.value = get();
    select.addEventListener('change', () => {
      set(select.value);
      markDirty();
      wrap.classList.remove('has-problem');
    });
    const wrap = el('div', { class: 'field' }, el('div', { class: 'field-top' }, el('span', { class: 'field-label', text: label })), select, hint ? el('span', { class: 'field-hint', text: hint }) : null);
    if (path) refs.fields.set(path, wrap);
    return wrap;
  }

  function smallButton(text, onClick) {
    return el('button', { type: 'button', class: 'btn btn-small btn-quiet', text, on: { click: onClick } });
  }

  function rebuildEditor() {
    const old = document.querySelector('.editor');
    if (!old) return;
    const keep = $('draft-detail').scrollTop;
    refs.fields = new Map();
    old.replaceWith(buildEditor());
    $('draft-detail').scrollTop = keep;
    updateCard();
  }

  function buildEditor() {
    const d = state.detail;
    const f = state.form;
    const lim = d.limits || {};
    const taskLabel = (id) => d.labels.tasks.find((t) => t.id === id)?.label || id;

    const box = el(
      'section',
      { class: 'panel editor' },
      el('h2', { class: 'panel-title', text: '글 고치기' }),
      el('p', { class: 'panel-note', text: '사실만 적습니다. "안전", "검증된", "보장", "공식", "무조건", "최고", "추천합니다" 같은 말이 있으면 저장되지 않습니다.' }),
      el('p', { class: 'panel-note', text: '문장에는 주소와 명령을 넣지 않습니다(claude.ai 와 원본 저장소 주소만 됩니다). 붙여 넣을 명령·주소는 따라 하기의 "붙여 넣을 글" 칸에만 넣습니다.' }),
    );

    box.append(
      field({ path: 'koName', label: '한국어 이름', limit: lim.koName, get: () => f.koName, set: (v) => (f.koName = v) }),
      field({ path: 'headline', label: '목록에 나오는 제목(쓰면 무엇이 되는지)', limit: lim.headline, get: () => f.headline, set: (v) => (f.headline = v) }),
      field({ path: 'what', label: '무엇을 해 주는지 한 문장', limit: lim.what, multiline: true, get: () => f.what, set: (v) => (f.what = v) }),
    );

    box.append(el('h3', { class: 'sub-title', text: '카드의 직무 예시' }));
    if (d.labels.tasks.length) {
      const options = d.labels.tasks.map((t) => ({ value: t.id, label: t.label }));
      if (!options.some((o) => o.value === f.example.taskId)) options.unshift({ value: f.example.taskId, label: f.example.taskId ? taskLabel(f.example.taskId) : '(일감을 골라 주세요)' });
      box.append(selectField({ path: 'example.taskId', label: '어느 일감의 예시인가요', options, get: () => f.example.taskId, set: (v) => (f.example.taskId = v), hint: '세 칸을 모두 비우고 저장하면 카드에서 예시가 통째로 빠집니다.' }));
    } else {
      box.append(el('p', { class: 'panel-note', text: '이 초안에는 근거가 확인된 일감이 없어 직무 예시를 둘 수 없습니다.' }));
    }
    box.append(
      el(
        'div',
        { class: 'pair' },
        field({ path: 'example.before', label: '지금 하는 방식', limit: lim.sentence, multiline: true, get: () => f.example.before, set: (v) => (f.example.before = v) }),
        field({ path: 'example.after', label: '이 도구를 쓸 때', limit: lim.sentence, multiline: true, get: () => f.example.after, set: (v) => (f.example.after = v) }),
      ),
      field({ path: 'example.hurdle', label: '걸림돌 한 가지', limit: lim.sentence, get: () => f.example.hurdle, set: (v) => (f.example.hurdle = v) }),
    );

    box.append(
      el('h3', { class: 'sub-title', text: '한눈에 보기' }),
      field({ path: 'overview.what', label: '무엇인가요', limit: lim.sentence, multiline: true, get: () => f.overview.what, set: (v) => (f.overview.what = v) }),
      field({ path: 'overview.who', label: '누구에게 맞나요', limit: lim.sentence, multiline: true, get: () => f.overview.who, set: (v) => (f.overview.who = v) }),
      field({ path: 'overview.prep', label: '준비물', limit: lim.sentence, multiline: true, get: () => f.overview.prep, set: (v) => (f.overview.prep = v) }),
    );

    // 직무별 예시
    box.append(el('h3', { class: 'sub-title', text: '이걸로 이런 일을 합니다 (직무별 예시)' }));
    if (!f.useCases.length) box.append(el('p', { class: 'panel-note', text: '직무별 예시가 없습니다.' }));
    f.useCases.forEach((u, i) => {
      box.append(
        el(
          'div',
          { class: 'group' },
          el('div', { class: 'group-head' }, el('span', { class: 'group-title', text: `예시 ${i + 1} · ${taskLabel(u.taskId)}` }), smallButton('이 예시 빼기', () => { f.useCases.splice(i, 1); markDirty(); rebuildEditor(); })),
          field({ path: `useCases[${i}].text`, label: '예시 글', limit: lim.sentence, multiline: true, get: () => u.text, set: (v) => (u.text = v) }),
        ),
      );
    });
    if (d.labels.tasks.length && f.useCases.length < (lim.useCases || 8)) {
      const pick = el('select', { 'aria-label': '예시를 더할 일감' }, d.labels.tasks.map((t) => el('option', { value: t.id, text: t.label })));
      box.append(el('div', { class: 'btn-row' }, pick, smallButton('+ 예시 더하기', () => { f.useCases.push({ taskId: pick.value, text: '' }); markDirty(); rebuildEditor(); })));
    }

    // 주의할 점
    box.append(el('h3', { class: 'sub-title', text: '주의할 점' }));
    if (!f.cautions.length) box.append(el('p', { class: 'panel-note', text: '주의할 점이 없습니다.' }));
    f.cautions.forEach((c, i) => {
      box.append(
        el(
          'div',
          { class: 'group' },
          el('div', { class: 'group-head' }, el('span', { class: 'group-title', text: `주의할 점 ${i + 1}` }), smallButton('빼기', () => { f.cautions.splice(i, 1); markDirty(); rebuildEditor(); })),
          field({ path: `cautions[${i}]`, label: '한 문장', limit: lim.sentence, multiline: true, get: () => f.cautions[i], set: (v) => (f.cautions[i] = v) }),
        ),
      );
    });
    if (f.cautions.length < (lim.cautions || 8)) box.append(el('div', { class: 'btn-row' }, smallButton('+ 주의할 점 더하기', () => { f.cautions.push(''); markDirty(); rebuildEditor(); })));

    // 따라 하기
    box.append(el('h3', { class: 'sub-title', text: '따라 하기 (가장 쉬운 길 하나)' }));
    if (!f.howto) {
      box.append(
        el('p', { class: 'panel-note', text: '이 초안에는 따라 하기가 없습니다(쉬운 길이 없다고 본 경우입니다).' }),
        el('div', { class: 'btn-row' }, smallButton('따라 하기 직접 쓰기', () => { f.howto = { minutes: '5', steps: [{ text: '', find: '', copy: '' }], done: '', troubles: [], remove: '' }; markDirty(); rebuildEditor(); updateDecide(); })),
      );
    } else {
      const h = f.howto;
      box.append(
        field({ path: 'howto.minutes', label: '걸리는 시간(분)', type: 'number', get: () => h.minutes, set: (v) => (h.minutes = v) }),
      );
      h.steps.forEach((s, i) => {
        box.append(
          el(
            'div',
            { class: 'group' },
            el('div', { class: 'group-head' }, el('span', { class: 'group-title', text: `${i + 1}단계` }), smallButton('이 단계 빼기', () => { h.steps.splice(i, 1); markDirty(); rebuildEditor(); })),
            field({ path: `howto.steps[${i}].text`, label: '단계 글', limit: lim.sentence, multiline: true, get: () => s.text, set: (v) => (s.text = v) }),
            field({ path: `howto.steps[${i}].find`, label: '화면에서 찾을 글자', limit: lim.find, get: () => s.find, set: (v) => (s.find = v), hint: '화면에 실제로 보이는 단추·메뉴 이름을 그대로 적습니다. 없으면 비워 둡니다.' }),
            field({ path: `howto.steps[${i}].copy`, label: '붙여 넣을 글(명령·주소)', mono: true, multiline: true, get: () => s.copy, set: (v) => (s.copy = v), hint: '설명서 원문에 그대로 있는 글만 넣을 수 있습니다. 아래 "설명서 원문 보기"에서 복사해 오세요. 없으면 비워 둡니다.' }),
          ),
        );
      });
      box.append(
        el(
          'div',
          { class: 'btn-row' },
          h.steps.length < (lim.steps || 12) ? smallButton('+ 단계 더하기', () => { h.steps.push({ text: '', find: '', copy: '' }); markDirty(); rebuildEditor(); }) : null,
          smallButton('따라 하기 통째로 빼기', () => { if (window.confirm('따라 하기를 통째로 뺄까요? 저장하기 전에는 초안 파일이 바뀌지 않습니다.')) { f.howto = null; state.decide.copy = false; markDirty(); rebuildEditor(); updateDecide(); } }),
        ),
        field({ path: 'howto.done', label: '여기까지 되면 설치 끝', limit: lim.sentence, multiline: true, get: () => h.done, set: (v) => (h.done = v) }),
      );
      h.troubles.forEach((t, i) => {
        box.append(
          el(
            'div',
            { class: 'group' },
            el('div', { class: 'group-head' }, el('span', { class: 'group-title', text: `안 될 때 ${i + 1}` }), smallButton('빼기', () => { h.troubles.splice(i, 1); markDirty(); rebuildEditor(); })),
            field({ path: `howto.troubles[${i}]`, label: '한 문장', limit: lim.sentence, multiline: true, get: () => h.troubles[i], set: (v) => (h.troubles[i] = v) }),
          ),
        );
      });
      if (h.troubles.length < (lim.troubles || 5)) box.append(el('div', { class: 'btn-row' }, smallButton('+ "안 될 때" 더하기', () => { h.troubles.push(''); markDirty(); rebuildEditor(); })));
      box.append(field({ path: 'howto.remove', label: '지우는 법', limit: lim.sentence, multiline: true, get: () => h.remove, set: (v) => (h.remove = v) }));
    }

    // 운영자 칸
    box.append(
      el('h3', { class: 'sub-title', text: '운영자가 직접 쓰는 칸' }),
      field({ path: 'operatorNote', label: '운영자 한마디 (2~3문장)', limit: lim.operatorNote, multiline: true, get: () => f.operatorNote, set: (v) => (f.operatorNote = v), hint: 'AI는 이 칸을 쓰지 않습니다. 직접 써 본 느낌이나 고른 까닭을 적습니다. 비워 둬도 됩니다.' }),
      field({ path: 'review.videoUrl', label: '영상 주소 (있을 때만)', type: 'url', placeholder: 'https://', get: () => f.videoUrl, set: (v) => (f.videoUrl = v), hint: 'https:// 로 시작하는 주소를 통째로 붙여 넣습니다.' }),
    );

    return box;
  }

  // ── 일감과 근거 인용 ──

  function buildTasks() {
    const d = state.detail;
    const box = el('section', { class: 'panel' }, el('h2', { class: 'panel-title', text: '일감과 근거 인용' }), el('p', { class: 'panel-note', text: 'AI가 고른 일감과, 그렇게 본 까닭으로 든 설명서 원문 문장입니다. 직무는 일감에서 자동으로 정해집니다.' }));
    if (!d.labels.tasks.length) box.append(el('p', { class: 'panel-note', text: '고른 일감이 없습니다.' }));
    for (const t of d.labels.tasks) {
      box.append(el('div', { class: 'task-row' }, el('span', { class: 'chip chip-strong', text: t.label }), el('blockquote', { class: 'quote', text: t.quote || '(인용한 문장이 없습니다)' })));
    }
    if (d.labels.jobs.length) box.append(el('p', { class: 'panel-note', text: `이 일감으로 정해지는 직무: ${d.labels.jobs.join(' · ')}` }));
    return box;
  }

  // ── 프로그램이 찾은 사실 ──

  const KIND_LABEL = {
    'claude-skill': 'Claude 스킬(Claude에 얹어 쓰는 설명 묶음)',
    'claude-plugin': 'Claude 플러그인(Claude에 붙이는 확장 기능)',
    'mcp-server': 'AI에 기능을 붙여 주는 연결 프로그램(MCP 서버)',
    'desktop-app': 'PC에 설치하는 프로그램',
    'web-app': '웹에서 바로 쓰는 도구',
    cli: '검은 창에서 쓰는 도구',
    library: '개발 부품(라이브러리)',
    model: 'AI 모델',
    list: '목록 모음',
    course: '강의·교재',
    unknown: '종류를 알 수 없음',
  };

  function buildFacts() {
    const d = state.detail;
    const repo = d.repo;
    const box = el('section', { class: 'panel' }, el('h2', { class: 'panel-title', text: '프로그램이 찾은 사실' }));
    if (!repo) {
      box.append(el('p', { class: 'panel-note', text: '이 저장소의 사실 기록(data/repos)이 이 PC에 없습니다. 수집 프로그램이 돈 뒤에 다시 열어 주세요.' }));
      return box;
    }
    const dl = el('dl', { class: 'facts' });
    const row = (label, ...value) => dl.append(el('dt', { text: label }), el('dd', null, ...value));
    const L = d.labels;
    const sig = repo.signals && typeof repo.signals === 'object' ? repo.signals : {};
    const list = (arr) => (Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []);

    row('쉬운 정도', easeBadge(L.ease), el('small', { text: [L.ease.meaning, L.ease.ruleIds.length ? `적용된 규칙: ${L.ease.ruleIds.join(', ')}` : '', L.ease.candidateReady ? '"바로 쓸 수 있어요" 후보입니다. 직접 올려 써 본 뒤에만 붙일 수 있습니다.' : ''].filter(Boolean).join(' ') }), el('small', { text: str(L.disclaimer) }));
    row('종류', KIND_LABEL[sig.kind] || KIND_LABEL.unknown);
    row('준비물', L.prerequisites.map((p) => p.label).join(' · ') || '없음');
    row('라이선스', str(repo.license?.spdx) || '적혀 있지 않음', el('small', { text: str(L.licensePlain) }));
    row('설명서 번역', repo.license?.translateAllowed === true ? '전문 번역을 실을 수 있는 라이선스입니다' : '요약만 실을 수 있습니다', repo.license?.translateAllowed === true ? null : el('small', { text: str(repo.license?.reason) }));
    row('원본인지', repo.isFork === true ? `복사본입니다${str(repo.parentFullName) ? ` (원본: ${str(repo.parentFullName)})` : ''}` : '원본 저장소입니다');
    row('만든 지', Number.isFinite(repo.ageDays) ? `${num(repo.ageDays)}일` : '모름', str(repo.createdAt) ? el('small', { text: `만든 날 ${str(repo.createdAt).slice(0, 10)} · 마지막으로 고친 날 ${str(repo.pushedAt).slice(0, 10) || '모름'}` }) : null);
    row('만든 계정', `${str(repo.ownerLogin) || '모름'}${repo.ownerType === 'Organization' ? ' (단체 계정)' : repo.ownerType === 'User' ? ' (개인 계정)' : ''}`);
    row('개발자 관심(별)', `${num(repo.starsTotal)}개`, el('small', { text: `복사본 ${num(repo.forks)}개${repo.trending?.daysSeen ? ` · Trending에 ${num(repo.trending.daysSeen)}일 보임` : ''}` }));
    const exe = list(sig.executableFiles);
    const inst = list(sig.installers);
    row('실행되는 파일', exe.length ? `${exe.length}개 들어 있습니다` : '찾지 못했습니다', exe.length ? el('small', { text: exe.slice(0, 8).join(', ') + (exe.length > 8 ? ' …' : '') }) : null, inst.length ? el('small', { text: `설치 파일: ${inst.join(', ')}` }) : null);
    row('명령', `설명서 속 명령 구역 ${num(sig.commandBlocks)}개`, sig.pipeToShell === true ? el('small', { text: '인터넷에서 받은 것을 바로 실행하는 명령이 있습니다.' }) : null);
    row('열쇠·요금', [sig.requiresApiKey === true ? '열쇠(API 키)가 필요합니다' : '열쇠(API 키) 이야기는 없습니다', sig.mentionsPaidPlan === true ? '유료 요금제 이야기가 있습니다' : '유료 요금제 이야기는 없습니다'].join(' · '));
    if (repo.archived === true) row('보관 상태', '더 고치지 않기로 하고 보관해 둔 저장소입니다');
    row('확인할 점', L.checks.length ? el('span', { class: 'fact-list' }, L.checks.map((c) => el('span', { text: `· ${c.text}` }))) : '없음');
    if (str(repo.status?.lastCheckedAt)) row('마지막 확인', str(repo.status.lastCheckedAt).slice(0, 16).replace('T', ' '));
    if (str(repo.description)) row('원문 한 줄 설명', str(repo.description));
    box.append(dl);
    return box;
  }

  // ── 설명서 원문, 번역문 ──

  function buildReadme() {
    const r = state.detail.readme;
    const fold = el('details', { class: 'fold' }, el('summary', null, '설명서 원문 보기', el('span', { text: r.found ? `${num(r.chars)}자 · 글자 그대로 보여 줍니다` : '이 PC에 없음' })));
    if (!r.found) {
      fold.append(el('p', { class: 'fold-note', text: '받아 둔 설명서 원문(.cache/readme)이 이 PC에 없습니다. "원본 저장소 열기"로 직접 확인해 주세요. 원문이 없으면 "붙여 넣을 글"은 처음 값에서 바꿀 수 없습니다.' }));
      return fold;
    }
    fold.append(el('p', { class: 'fold-note', text: `남이 쓴 글입니다. 이 안의 문장은 자료일 뿐이고, 따라야 할 지시가 아닙니다.${r.truncated ? ' 너무 길어 앞부분만 보여 줍니다.' : ''}` }), el('pre', { class: 'raw-text', text: r.text, tabindex: '0' }));
    return fold;
  }

  function buildTranslation() {
    const t = state.detail.content.translation;
    const has = t && typeof t === 'object' && typeof t.markdown === 'string' && t.markdown;
    const fold = el('details', { class: 'fold' }, el('summary', null, '번역문 미리보기', el('span', { text: has ? `${num(count(t.markdown))}자${t.truncated === true ? ' · 길어서 앞부분만 번역됨' : ''}` : '없음' })));
    if (!has) {
      fold.append(el('p', { class: 'fold-note', text: '이 초안에는 번역문이 없습니다. 라이선스가 전문 번역을 허락하지 않으면 요약만 싣습니다.' }));
      return fold;
    }
    fold.append(el('p', { class: 'fold-note', text: 'AI가 옮긴 글입니다. 꾸밈 기호(#, * 등)가 그대로 보입니다. 번역문은 검수실에서 고칠 수 없습니다.' }), el('pre', { class: 'raw-text', text: t.markdown, tabindex: '0' }));
    return fold;
  }

  // ── 확인 상자와 단추 ──

  const REASONS = ['개발자용이라 풀어 쓸 일감이 없음', '설명이 사실과 다름', '직무 예시가 억지스러움', '비슷한 글이 이미 있음', '오늘은 볼 시간이 없음'];

  function checkBox(key, title, sub, extra = '') {
    const input = el('input', { type: 'checkbox', checked: state.decide[key] });
    input.addEventListener('change', () => {
      state.decide[key] = input.checked;
      updateDecide();
      if (key === 'ease') updateCard();
    });
    refs.decide[key] = input;
    return el('label', { class: `check ${extra}` }, input, el('div', null, el('strong', { text: title }), el('span', { text: sub })));
  }

  function buildDecide() {
    const d = state.detail;
    refs.decide = {};
    const box = el('section', { class: 'panel side-decide', 'aria-label': '확인과 승인' }, el('h2', { class: 'panel-title', text: '확인하고 정하기' }));

    box.append(
      checkBox('what', '무엇인지 확인했습니다', '한 문장과 한눈에 보기가 사실과 맞습니다.'),
      checkBox('who', '누구에게 맞는지 확인했습니다', '직무 예시가 억지스럽지 않습니다.'),
      checkBox('caution', '주의할 점을 확인했습니다', '준비물·걸림돌·주의할 점이 빠지지 않았습니다.'),
    );

    if (d.labels.ease.candidateReady) {
      box.append(checkBox('ease', '제가 직접 올려 써 봤습니다', '표시하면 "바로 쓸 수 있어요" 딱지가 붙습니다. 써 보지 않았으면 비워 두세요.', 'is-extra'));
    }

    const blockers = d.labels.copyButtonBlockers || [];
    refs.decide.copyWrap = el('div', null);
    box.append(refs.decide.copyWrap);
    const drawCopy = () => {
      const wrap = clear(refs.decide.copyWrap);
      if (!state.form?.howto) return;
      if (blockers.length) {
        state.decide.copy = false;
        wrap.append(el('p', { class: 'panel-note', text: `명령 복사 단추는 켤 수 없습니다. ${blockers.map((b) => b.text).join(' ')}${blockers.some((b) => b.id === 'download-command') ? '' : ' 공개 화면에는 단추 대신 이 사실이 적힙니다.'}` }));
        return;
      }
      wrap.append(checkBox('copy', '명령 복사 단추 허용', '따라 하기 단계를 직접 읽고 고쳤을 때만 켜 주세요.', 'is-extra'));
    };
    refs.decide.drawCopy = drawCopy;
    drawCopy();

    refs.decide.status = el('p', { class: 'decide-status' });
    refs.decide.approve = el('button', { type: 'button', class: 'btn btn-primary btn-wide', text: '승인하고 공개 목록에 넣기', on: { click: doApprove } });
    refs.decide.save = el('button', { type: 'button', class: 'btn', text: '고친 내용 저장', on: { click: doSave } });
    refs.decide.rejectToggle = el('button', { type: 'button', class: 'btn', text: '버리기', on: { click: () => { state.rejectOpen = !state.rejectOpen; updateDecide(); if (state.rejectOpen) refs.decide.reason.focus(); } } });

    refs.decide.reason = el('input', { type: 'text', maxlength: '160', placeholder: '예: 개발자용이라 풀어 쓸 일감이 없음', 'aria-label': '버리는 사유 한 줄' });
    refs.decide.reason.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doReject(state.selected, refs.decide.reason.value);
    });
    refs.decide.rejectBox = el(
      'div',
      { class: 'reject-box', hidden: true },
      el('label', { class: 'field-label', text: '버리는 사유 한 줄' }),
      refs.decide.reason,
      el('div', { class: 'reason-chips' }, REASONS.map((r) => el('button', { type: 'button', class: 'reason-chip', text: r, on: { click: () => { refs.decide.reason.value = r; refs.decide.reason.focus(); } } }))),
      el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn', text: '이 초안 버리기', on: { click: () => doReject(state.selected, refs.decide.reason.value) } }), el('button', { type: 'button', class: 'btn btn-quiet', text: '취소', on: { click: () => { state.rejectOpen = false; updateDecide(); } } })),
      el('p', { class: 'panel-note', text: '버리면 초안 파일은 지워지고 사유만 남습니다.' }),
    );

    box.append(refs.decide.status, refs.decide.approve, el('div', { class: 'btn-row' }, refs.decide.save, refs.decide.rejectToggle), refs.decide.rejectBox);
    return box;
  }

  function updateDecide() {
    const r = refs.decide;
    if (!r || !r.approve || !state.form) return; // 고른 초안이 없으면 고칠 단추도 없습니다.
    const all = state.decide.what && state.decide.who && state.decide.caution;
    r.approve.disabled = state.busy || !all;
    r.save.disabled = state.busy || !state.dirty;
    r.rejectToggle.disabled = state.busy;
    r.rejectBox.hidden = !state.rejectOpen;
    r.status.classList.toggle('is-dirty', state.dirty);
    r.status.textContent = state.busy
      ? '처리하는 중입니다.'
      : [state.dirty ? '고친 내용이 있습니다. 승인하면 함께 저장됩니다.' : '', all ? '' : '세 가지 확인에 모두 표시하면 승인할 수 있습니다.'].filter(Boolean).join(' ') || '세 가지를 모두 확인했습니다. 승인할 수 있습니다.';
    if (r.drawCopy && !!state.form?.howto !== !!r.copyWrap.firstChild) r.drawCopy();
  }

  function setBusy(v) {
    state.busy = v;
    updateDecide();
  }

  // ── 고쳐야 할 점 보여 주기 ──

  function showProblems(problems, title) {
    const box = refs.problems;
    if (!box) return;
    for (const w of refs.fields.values()) w.classList.remove('has-problem');
    const list = Array.isArray(problems) ? problems.filter((p) => p && typeof p.message === 'string') : [];
    clear(box);
    if (!list.length) {
      box.hidden = true;
      return;
    }
    const ul = el('ul');
    let first = null;
    for (const p of list) {
      const target = refs.fields.get(str(p.field));
      if (target) {
        target.classList.add('has-problem');
        first ||= target;
        ul.append(el('li', null, el('button', { type: 'button', class: 'problem-link', text: p.message, on: { click: () => { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); target.querySelector('input, textarea')?.focus({ preventScroll: true }); } } })));
      } else ul.append(el('li', { text: p.message }));
    }
    box.append(el('p', { class: 'problems-title', text: `${title || '고쳐야 할 점이 있습니다.'} (${list.length}가지)` }), ul);
    box.hidden = false;
    return first;
  }

  /** 검사가 알려 준 참고 사항(저장을 막지는 않는 것)과 어떤 검사를 했는지 보여 줍니다. */
  function showNotes(notes, checkedBy) {
    const box = refs.notes;
    if (!box) return;
    clear(box);
    const list = Array.isArray(notes) ? notes.filter((n) => typeof n === 'string' && n) : [];
    if (checkedBy) box.append(el('p', { class: 'panel-note', text: `검사: ${checkedBy}` }));
    for (const n of list) box.append(el('p', { class: 'panel-note', text: `알림: ${n}` }));
    box.hidden = !checkedBy && !list.length;
  }

  // ───────────────────────── 저장 · 승인 · 버리기 ─────────────────────────

  async function doSave() {
    if (state.busy || !state.detail) return;
    pruneForm();
    setBusy(true);
    const slug = state.selected;
    const r = await api('POST', '/api/save', { slug, changes: collectChanges() });
    setBusy(false);
    if (!r.ok) {
      showProblems(r.problems, r.message);
      if (r.checkedBy) showNotes(r.notes, r.checkedBy);
      $('draft-detail').scrollTop = 0;
      notice(r.message || '저장하지 못했습니다.', { problem: true });
      return false;
    }
    state.detail.content = r.content;
    state.detail.problems = [];
    state.form = makeForm(r.content);
    state.dirty = false;
    if (refs.title) refs.title.textContent = str(r.content.koName) || '(한국어 이름 없음)';
    rebuildEditor();
    showProblems([], '');
    showNotes(r.notes, r.checkedBy);
    updateDecide();
    notice('저장했습니다.');
    loadState();
    return true;
  }

  async function doApprove() {
    if (state.busy || !state.detail) return;
    const slug = state.selected;
    if (state.dirty) pruneForm();
    setBusy(true);
    const r = await api('POST', '/api/approve', {
      slug,
      changes: state.dirty ? collectChanges() : undefined,
      checked: { what: state.decide.what, who: state.decide.who, caution: state.decide.caution },
      easeConfirmed: state.decide.ease === true,
      copyButtonAllowed: state.decide.copy === true,
    });
    setBusy(false);
    if (!r.ok) {
      showProblems(r.problems, r.message);
      $('draft-detail').scrollTop = 0;
      notice(r.message || '승인하지 못했습니다.', { problem: true });
      return;
    }
    const notes = Array.isArray(r.notes) && r.notes.length ? `\n${r.notes.join('\n')}` : '';
    notice(`승인했습니다. 공개 목록에 넣었습니다.${notes}`);
    showPreview(r.preview);
    await refreshAfterChange(slug);
  }

  async function doReject(slug, reason) {
    if (state.busy || !slug) return;
    if (!String(reason || '').trim()) {
      notice('버리는 사유를 한 줄 적어 주세요.', { problem: true });
      return;
    }
    setBusy(true);
    const r = await api('POST', '/api/reject', { slug, reason });
    setBusy(false);
    if (!r.ok) {
      notice(r.message || '버리지 못했습니다.', { problem: true });
      return;
    }
    notice('초안을 버렸습니다. 사유를 남겼습니다.');
    showPreview(r.preview);
    await refreshAfterChange(slug);
  }

  /** 승인·버리기 뒤: 목록을 새로 받고 다음 초안으로 넘어갑니다. */
  async function refreshAfterChange(doneSlug) {
    const before = state.drafts.map((d) => d.slug);
    const index = doneSlug ? before.indexOf(doneSlug) : -1;
    state.dirty = false;
    state.detail = null;
    state.form = null;
    refs.decide = {};
    await loadState();
    const next = state.drafts[Math.max(0, Math.min(index, state.drafts.length - 1))];
    if (next) selectDraft(next.slug, { force: true });
    else {
      state.selected = null;
      clear($('draft-detail')).append(el('p', { class: 'empty', text: '오늘 볼 초안을 모두 봤습니다. 수고하셨습니다.' }));
    }
  }

  // ───────────────────────── 승인된 글 ─────────────────────────

  function renderApproved() {
    const view = clear($('view-approved'));
    const inner = el('div', { class: 'inner' }, el('h1', { class: 'detail-title', text: `승인된 글 ${num(state.approved.length)}건` }), el('p', { class: 'panel-note', text: '공개 목록에 들어 있는 글입니다. 되돌리면 다시 초안이 되고, 다시 승인하기 전에는 공개되지 않습니다.' }));
    if (!state.approved.length) inner.append(el('p', { class: 'empty', text: '아직 승인된 글이 없습니다.' }));
    for (const a of state.approved) {
      const confirmRow = el('div', { class: 'btn-row', hidden: true });
      const undo = el('button', { type: 'button', class: 'btn', text: '초안으로 되돌리기', on: { click: () => { confirmRow.hidden = false; undo.hidden = true; } } });
      confirmRow.append(
        el('button', { type: 'button', class: 'btn', text: '되돌리기 확정', on: { click: () => doUnapprove(a.slug) } }),
        el('button', { type: 'button', class: 'btn btn-quiet', text: '취소', on: { click: () => { confirmRow.hidden = true; undo.hidden = false; } } }),
      );
      const flags = [a.rank ? `오늘 ${a.rank}위` : '오늘 목록에 없음', a.easeConfirmed ? '직접 써 봄("바로 쓸 수 있어요")' : '', a.copyButtonAllowed ? '명령 복사 단추 켜짐' : '', a.hasDraftToo ? '새 초안이 따로 올라와 있음' : ''].filter(Boolean).join(' · ');
      inner.append(
        el(
          'article',
          { class: 'panel approved-item' },
          el(
            'div',
            null,
            el('h2', { class: 'approved-name', text: a.koName || '(한국어 이름 없음)' }),
            el('p', { class: 'draft-orig', text: a.fullName || a.slug }),
            el('p', { text: a.what }),
            a.operatorNote ? el('p', { class: 'panel-note', text: `운영자 한마디: ${a.operatorNote}` }) : null,
            el('p', { class: 'approved-meta', text: `${a.approvedAtHuman ? `${a.approvedAtHuman} 승인` : '승인 시각 모름'} · ${flags}` }),
          ),
          el('div', { class: 'approved-actions' }, outLink(a.repoUrl, '원본 저장소 열기'), state.previewBase ? outLink(`${state.previewBase}${a.path}`, '미리보기 화면에서 열기') : null, undo, confirmRow),
        ),
      );
    }
    view.append(inner);
  }

  async function doUnapprove(slug) {
    if (state.busy) return;
    state.busy = true;
    const r = await api('POST', '/api/unapprove', { slug });
    state.busy = false;
    if (!r.ok) {
      notice(r.message || '되돌리지 못했습니다.', { problem: true });
      return;
    }
    notice('초안으로 되돌렸습니다. "초안" 탭에서 다시 볼 수 있습니다.');
    showPreview(r.preview);
    await loadState();
  }

  // ───────────────────────── 오늘 공유 묶음 ─────────────────────────

  async function loadShare() {
    const view = $('view-share');
    if (!view.firstChild) clear(view).append(el('p', { class: 'empty', text: '불러오는 중입니다.' }));
    const r = await api('GET', `/api/share?disclose=${state.share.disclose ? '1' : '0'}`);
    state.share.data = r;
    renderShare();
  }

  function renderShare() {
    const view = clear($('view-share'));
    const r = state.share.data || {};
    const inner = el('div', { class: 'inner' }, el('h1', { class: 'detail-title', text: '오늘 공유 묶음' }), el('p', { class: 'panel-note', text: '오늘 목록에서 승인된 글만 모아 커뮤니티에 붙여 넣을 글로 만듭니다. 자동으로 올리지 않습니다. 복사한 글을 직접 붙여 넣어 주세요.' }));
    if (!r.ok) {
      inner.append(el('p', { class: 'empty', text: str(r.message) || '공유 묶음을 만들지 못했습니다.' }));
      view.append(inner);
      return;
    }

    const toggle = el('input', { type: 'checkbox', checked: state.share.disclose, role: 'switch' });
    toggle.addEventListener('change', () => {
      state.share.disclose = toggle.checked;
      loadShare();
    });
    const panel = el(
      'section',
      { class: 'panel' },
      el('label', { class: 'switch' }, toggle, el('div', null, el('strong', { text: '첫 줄에 "제가 만든 사이트이고 광고가 붙어 있습니다" 넣기' }), el('div', { class: 'switch-state', text: state.share.disclose ? '켜짐 · 커뮤니티 규칙이 자기 사이트 소개에 고지를 요구할 때 켭니다.' : '꺼짐 · 고지 문장 없이 만듭니다.' }))),
    );

    const text = el('textarea', { class: 'share-text', readOnly: true, 'aria-label': '커뮤니티에 붙여 넣을 글' });
    text.value = str(r.text);
    const result = el('span', { class: 'panel-note', 'aria-live': 'polite' });
    const copy = el('button', { type: 'button', class: 'btn btn-primary', text: '글 복사', disabled: !r.count });
    copy.addEventListener('click', async () => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(text.value);
        ok = true;
      } catch {
        text.focus();
        text.select();
        try {
          ok = document.execCommand('copy');
        } catch {
          ok = false;
        }
      }
      result.textContent = ok ? '복사했습니다. 커뮤니티 글쓰기 칸에 붙여 넣어 주세요.' : '복사하지 못했습니다. 글을 직접 끌어서 고른 뒤 Ctrl+C 를 눌러 주세요.';
    });

    panel.append(
      el('p', { text: r.count ? `오늘 목록 ${num(r.total)}개 가운데 승인된 글 ${num(r.count)}건이 들어갔습니다.` : str(r.message) || '오늘 목록에 승인된 글이 없습니다.' }),
      text,
      el('div', { class: 'btn-row' }, copy, result),
    );
    if (Array.isArray(r.warnings) && r.warnings.length) {
      panel.append(el('div', { class: 'problems' }, el('p', { class: 'problems-title', text: '올리기 전에 확인해 주세요' }), el('ul', { class: 'warn-list' }, r.warnings.map((w) => el('li', { text: w })))));
    }
    inner.append(panel);
    view.append(inner);
  }

  // ───────────────────────── 의견 ─────────────────────────
  // 방문자가 쓴 글과 별명은 모두 글자 그대로(textContent) 넣습니다. 글 안의 주소도 링크로 만들지 않습니다.

  const PLACES = {
    local: { label: '이 PC 미리보기', note: '이 PC의 미리보기에서 남긴 의견입니다. 연습용이고, 공개 사이트에는 나가지 않습니다.' },
    public: { label: '공개 사이트', note: '방문자가 남긴 진짜 의견입니다. 여기서 올리면 바로 모두에게 보입니다.' },
  };
  const VOICE_KINDS = { howto: '쓰는 법', tried: '써 본 이야기', skip: '필요 없어요', ask: '질문' };
  const VOICE_FLAGS = { command: '명령이 있음. 원문 설명서와 견주어 보세요', private: '회사 정보처럼 보이는 말이 있음', person: '사람 이름처럼 보이는 말이 있음' };
  const REPORT_WHYS = { ad: '광고', abuse: '욕설·비난', private: '개인정보', wrong: '내용이 틀림', etc: '그 밖' };
  const REJECT_WHYS = ['광고', '개인정보', '확인하기 어려운 명령', '관계없는 글', '그 밖'];
  const HOLD_WHYS = ['권리 침해 알림', ...REJECT_WHYS];
  const VOICE_GROUPS = [
    ['held', '가린 글', '신고가 있거나 운영자가 가린 글입니다. 정하지 않으면 적힌 날에 저절로 지워집니다.'],
    ['waiting', '읽을 글', '아직 아무에게도 보이지 않습니다. 올리거나 올리지 않습니다. 글을 고쳐서 올리지는 않습니다.'],
    ['rejected', '올리지 않은 글', '지워지기 전까지는 다시 올릴 수 있습니다. 지워지는 날은 쓴 날부터 셉니다.'],
    ['shown', '올린 글', '지금 화면에 보이는 글입니다. 신고가 있는 글과 최근 200개가 나옵니다.'],
  ];
  const SWITCH_LABELS = [
    ['show', '방문자 글 보이기', '끄면 도구 화면에서 방문자의 글이 모두 사라집니다. 누른 분의 수는 그대로 보입니다. 글은 지워지지 않습니다.'],
    ['react', '누르기 받기', '써 봤어요, 도움 됐어요, 나한텐 필요 없어요'],
    ['write', '글 받기', '이틀 넘게 읽지 못할 때는 꺼 두세요. 누르기는 켜 둬도 됩니다.'],
  ];

  async function loadVoices() {
    const v = state.voices;
    const view = $('view-voices');
    if (!view.firstChild) clear(view).append(el('p', { class: 'empty', text: '불러오는 중입니다.' }));
    const where = v.where;
    const r = await api('GET', `/api/voices?where=${where}`);
    if (v.where !== where) return; // 그사이 다른 곳을 고른 경우
    v.data = r;
    renderVoices();
  }

  /** 의견에 관한 요청을 보내고, 끝나면 목록을 다시 부릅니다. */
  async function sendVoice(path, body, done) {
    const v = state.voices;
    if (v.busy) return null;
    v.busy = true;
    const r = await api('POST', `/api/voices/${path}`, body);
    v.busy = false;
    notice(r.ok ? done || r.message : str(r.message) || '처리하지 못했습니다.', { problem: !r.ok });
    await loadVoices();
    return r;
  }

  function renderVoices() {
    const v = state.voices;
    const r = v.data || {};
    const place = PLACES[v.where];
    const inner = el('div', { class: 'inner' });
    inner.append(
      el('div', { class: 'voice-top' }, el('h1', { class: 'detail-title', text: `의견 · ${place.label}` }), el('button', { type: 'button', class: 'btn btn-small', text: '다시 불러오기', on: { click: loadVoices } })),
      el(
        'div',
        { class: 'btn-row', role: 'group', 'aria-label': '어느 곳의 의견을 볼지 고르기' },
        Object.entries(PLACES).map(([id, p]) =>
          el('button', { type: 'button', class: id === v.where ? 'btn btn-primary' : 'btn', 'aria-pressed': id === v.where ? 'true' : 'false', text: p.label, on: { click: () => pickPlace(id) } }),
        ),
      ),
      el('p', { class: 'panel-note', text: place.note }),
    );
    if (v.where === 'public' && r.enabled === false) inner.append(el('p', { class: 'panel-note', text: '지금은 config/site.json 에서 의견 기능이 꺼져 있어, 공개 사이트의 도구 화면에 의견 구역이 없습니다.' }));
    if (r.ok) {
      $('tab-voices').textContent = r.waiting ? `의견 ${num(r.waiting)}` : '의견';
      if (r.switches) inner.append(buildSwitches(r));
      for (const [status, title, note] of VOICE_GROUPS) {
        const items = r.items.filter((i) => i.status === status);
        if (!items.length && status !== 'waiting') continue;
        inner.append(el('h2', { class: 'panel-title', text: `${title} ${num(items.length)}건` }), el('p', { class: 'panel-note', text: items.length ? note : '지금 읽을 글이 없습니다.' }), ...items.map(buildVoice));
      }
    } else {
      inner.append(el('p', { class: 'empty', text: str(r.message) || '의견을 불러오지 못했습니다.' }));
    }
    if (v.where === 'public') inner.append(buildKeyPanel(r.key || {}));
    clear($('view-voices')).append(inner);
  }

  function pickPlace(where) {
    if (where === state.voices.where) return;
    state.voices.where = where;
    clear($('view-voices'));
    loadVoices();
  }

  function buildSwitches(r) {
    const panel = el('section', { class: 'panel', 'aria-label': '스위치' }, el('h2', { class: 'panel-title', text: '스위치' }));
    for (const [k, label, note] of SWITCH_LABELS) {
      const box = el('input', { type: 'checkbox', role: 'switch', checked: r.switches[k] === true });
      box.addEventListener('change', () => sendVoice('switch', { where: state.voices.where, k, v: box.checked ? 'on' : 'off' }, `"${label}"를 ${box.checked ? '켰습니다' : '껐습니다'}. 화면에는 1분쯤 뒤에 바뀝니다.`));
      panel.append(el('label', { class: 'switch' }, box, el('div', null, el('strong', { text: label }), el('div', { class: 'switch-state', text: `${r.switches[k] === true ? '켜짐' : '꺼짐'} · ${note}` }))));
    }
    if (r.switches.write === true && !r.canWrite) panel.append(el('p', { class: 'panel-note', text: '스위치는 켜져 있지만 글을 받지 못합니다. Cloudflare 의 비밀값 TURNSTILE_SECRET 이 없습니다.' }));
    return panel;
  }

  function toolName(slug) {
    const t = [...state.approved, ...state.drafts].find((x) => x.slug === slug);
    return str(t?.koName) || str(t?.fullName) || slug;
  }

  function buildVoice(item) {
    const where = state.voices.where;
    const decide = (to, done, why = '') => sendVoice('decide', { where, id: item.id, to, why }, done);
    const reports = Object.entries(item.reports || {});
    const card = el(
      'article',
      { class: 'panel voice-item' },
      el('p', { class: 'draft-row' }, el('span', { class: 'chip chip-strong', text: VOICE_KINDS[item.kind] || item.kind }), el('strong', { text: item.byOperator ? '운영자' : str(item.nick) || '이름 없음' }), el('span', { class: 'panel-note', text: item.atHuman })),
      el('p', { class: 'panel-note' }, `${toolName(item.slug)} · `, outLink(item.page, '도구 화면 열기')),
      el('p', { class: 'voice-body', text: item.body }),
      el('div', { class: 'draft-row' }, (item.flags || []).map((f) => el('span', { class: 'chip', text: VOICE_FLAGS[f] || f })), reports.map(([why, n]) => el('span', { class: 'chip chip-strong', text: `신고 ${num(n)}건: ${REPORT_WHYS[why] || why}` }))),
    );
    if (item.why) card.append(el('p', { class: 'panel-note', text: `까닭: ${item.why}` }));
    if (item.goneAtHuman) card.append(el('p', { class: 'panel-note', text: `그대로 두면 ${item.goneAtHuman} 뒤에 저절로 지워집니다.` }));
    if (item.overdue) card.append(el('p', { class: 'panel-note', text: '두는 기간이 지났습니다. 날이 바뀌면 지워지니, 남기려면 오늘 다시 올려 주세요.' }));
    if (item.reply) card.append(el('p', { class: 'quote', text: `운영자 답글: ${item.reply}` }));

    const extra = el('div', { class: 'reject-box', hidden: true });
    const open = (...nodes) => {
      clear(extra).append(...nodes, el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn btn-quiet btn-small', text: '취소', on: { click: () => (extra.hidden = true) } })));
      extra.hidden = false;
    };
    const askWhy = (title, to, whys, done) => () => open(el('p', { class: 'sub-title', text: title }), el('div', { class: 'reason-chips' }, whys.map((why) => el('button', { type: 'button', class: 'reason-chip', text: why, on: { click: () => decide(to, done, why) } }))));
    const button = (text, onClick, kind = 'btn') => el('button', { type: 'button', class: kind, text, on: { click: onClick } });
    const row = el('div', { class: 'btn-row' });
    if (item.status !== 'shown') row.append(button(item.status === 'waiting' ? '올리기' : '다시 올리기', () => decide('shown', '올렸습니다. 도구 화면에는 1분쯤 뒤에 보입니다.'), 'btn btn-primary'));
    if (item.status === 'shown' && reports.length) row.append(button('신고를 확인했고 그대로 둠', () => decide('shown', '그대로 두었습니다. 신고 수는 0부터 다시 셉니다.')));
    if (item.status === 'shown') row.append(button('잠시 가리기', askWhy('왜 가리나요? 쓴 사람의 화면에 까닭이 보입니다. 30일 안에 다시 올리거나 지웁니다.', 'held', HOLD_WHYS, '가렸습니다. 30일 안에 다시 올리거나 지워 주세요.')));
    if (item.status === 'waiting' || item.status === 'held') row.append(button('올리지 않기', askWhy('왜 올리지 않나요? 쓴 사람의 화면에 까닭이 보입니다.', 'rejected', REJECT_WHYS, '올리지 않았습니다.')));
    row.append(button(item.reply ? '답글 고치기' : '답글', () => openReply(item, open)));
    row.append(button('바로 지우기', () => window.confirm('이 글을 바로 지울까요? 되돌릴 수 없습니다.') && decide('erase', '글을 지웠습니다.'), 'btn btn-quiet'));
    card.append(row, extra);
    return card;
  }

  function openReply(item, open) {
    const text = el('textarea', { rows: 3, maxlength: 500, 'aria-label': '답글' });
    text.value = str(item.reply);
    open(
      el('p', { class: 'sub-title', text: '답글. 글 아래에 "운영자"로 보입니다. 비우고 저장하면 답글이 지워집니다.' }),
      el('div', { class: 'field' }, text),
      el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn btn-primary btn-small', text: '답글 저장', on: { click: () => sendVoice('reply', { where: state.voices.where, id: item.id, text: text.value }, '답글을 저장했습니다.') } })),
    );
  }

  /** 관리 열쇠: 값은 이 화면에 오지 않습니다. 서버가 만들어 이 PC에 적고 클립보드에 넣어 줍니다. */
  function buildKeyPanel(key) {
    const make = () => {
      if (key.made && !window.confirm('새 열쇠를 만들면 Cloudflare 에 다시 붙여 넣을 때까지 공개 사이트의 의견을 다룰 수 없습니다. 새로 만들까요?')) return null;
      return sendVoice('key', { act: 'make', replace: key.made === true });
    };
    return el(
      'section',
      { class: 'panel', 'aria-label': '관리 열쇠' },
      el('h2', { class: 'panel-title', text: '관리 열쇠' }),
      el('p', { class: 'panel-note', text: key.made ? `이 PC에 관리 열쇠가 있습니다${key.madeAtHuman ? ` (${key.madeAtHuman}에 만듦)` : ''}.` : '이 PC에 관리 열쇠가 아직 없습니다.' }),
      el('p', { class: 'panel-note', text: '이 열쇠로는 공개 사이트의 의견만 다룰 수 있습니다. 화면에는 보여 드리지 않고 복사만 합니다. 복사한 값은 Cloudflare 의 비밀값 ADMIN_KEY 칸에만 붙여 넣으세요.' }),
      el(
        'div',
        { class: 'btn-row' },
        key.made ? el('button', { type: 'button', class: 'btn btn-primary', text: '열쇠 다시 복사', on: { click: () => sendVoice('key', { act: 'copy' }) } }) : null,
        el('button', { type: 'button', class: key.made ? 'btn btn-quiet' : 'btn btn-primary', text: key.made ? '새 열쇠로 바꾸기' : '관리 열쇠 만들기', on: { click: make } }),
      ),
    );
  }

  // ───────────────────────── 미리보기 상태 ─────────────────────────

  let previewTimer = 0;
  function showPreview(p) {
    if (!p || typeof p !== 'object') return;
    const box = $('preview-status');
    const first = str(p.message).split('\n')[0];
    box.textContent = p.state === 'ok' && p.finishedAtHuman ? `${first} (${p.finishedAtHuman})` : first;
    box.title = str(p.message);
    box.classList.toggle('is-strong', p.state === 'failed' || p.state === 'missing');
    $('preview-rebuild').disabled = p.state === 'running';
    clearTimeout(previewTimer);
    if (p.state === 'running') {
      previewTimer = setTimeout(async () => {
        const r = await api('GET', '/api/preview');
        if (r.ok) showPreview(r.preview);
      }, 1500);
    }
  }

  // ───────────────────────── 시작 ─────────────────────────

  for (const t of TABS) $(`tab-${t}`).addEventListener('click', () => setTab(t));

  $('preview-rebuild').addEventListener('click', async () => {
    const r = await api('POST', '/api/preview/rebuild', {});
    if (r.ok) showPreview(r.preview);
    else notice(r.message || '미리보기를 다시 만들지 못했습니다.', { problem: true });
  });

  // Ctrl+S 로 저장
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (state.tab === 'drafts' && state.dirty) doSave();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  loadState().then((ok) => {
    if (ok && state.drafts.length) selectDraft(state.drafts[0].slug, { force: true });
    else if (ok) clear($('draft-detail')).append(el('p', { class: 'empty', text: '볼 초안이 없습니다. 초안 프로그램이 돌면 여기에 올라옵니다.' }));
  });
})();
