/* 도구 화면의 "써 보신 분들의 이야기" 구역(바깥 꾸러미 없음).
   하는 일: 이 구역이 가까워질 때 의견을 한 번 불러오고, 누르기 세 개와 글 남기기·신고·지우기를 맡습니다.
   - 받은 글은 글자로만 넣습니다(textContent). 방문자 글에 링크, 코드 칸, 복사 단추를 만들지 않습니다.
   - 사람 확인(Cloudflare Turnstile)은 [글 남기기]를 누른 뒤에만 부릅니다. 그전에는 바깥에 아무것도 보내지 않습니다.
   - 누른 표시, 기기 무작위 값, 이 기기에서 쓴 글과 지우기 번호는 이 브라우저(localStorage)에 적어 둡니다.
   - 이 파일이 없거나 의견 서버가 멈춰도 화면의 나머지는 그대로 보입니다. */
(function () {
  'use strict';

  var doc = document;
  var KEY = 'trending-ko:voices:v1';
  var HUMAN_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  var HUMAN_ACTION = 'voice'; // worker/voices.mjs 와 같은 이름
  var FIRST = 5; // 처음에 펼쳐 두는 글의 수
  var KINDS = { howto: '쓰는 법', tried: '써 본 이야기', skip: '필요 없어요', ask: '질문' };
  var WHYS = [['ad', '광고입니다'], ['abuse', '욕설이나 비난입니다'], ['private', '개인정보가 있습니다'], ['wrong', '내용이 틀렸습니다'], ['etc', '그 밖의 까닭']];
  var BROKEN = '지금은 의견을 불러오지 못합니다. 화면의 다른 내용은 그대로 보실 수 있습니다.';
  var NO_ANSWER = '보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';

  // ---------- 작은 도우미 ----------

  function all(sel, root) {
    return Array.prototype.slice.call(root.querySelectorAll(sel));
  }

  function show(el, on) {
    if (!el) return;
    if (on) el.removeAttribute('hidden');
    else el.setAttribute('hidden', '');
  }

  /* 요소 하나. 글은 언제나 textContent 로만 넣습니다. */
  function make(tag, className, text) {
    var el = doc.createElement(tag);
    if (className) el.setAttribute('class', className);
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function button(className, text, onClick) {
    var b = make('button', className, text);
    b.setAttribute('type', 'button');
    b.addEventListener('click', onClick);
    return b;
  }

  function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  /* 초 단위 시각 -> '12월 27일'(한국 시간). 올해가 아니면 해도 적습니다. */
  function dateText(at) {
    if (typeof at !== 'number' || !isFinite(at)) return '';
    var k = new Date((at + 32400) * 1000);
    var thisYear = new Date(Date.now() + 32400000).getUTCFullYear();
    return (k.getUTCFullYear() === thisYear ? '' : k.getUTCFullYear() + '년 ') + (k.getUTCMonth() + 1) + '월 ' + k.getUTCDate() + '일';
  }

  function grouped(key) {
    return String(key).replace(/(.{4})(?=.)/g, '$1-');
  }

  function randomDevice() {
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return Array.prototype.map
      .call(bytes, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      })
      .join('');
  }

  // ---------- 이 기기의 기억 ----------
  // { device, reacts: { slug: { tried: 1 } }, mine: [{ id, key, slug, kind, body, at }] }
  var memory = { reacts: {}, mine: [] };

  function loadMemory() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(KEY) || 'null');
      if (!saved || typeof saved !== 'object') return;
      if (typeof saved.device === 'string' && /^[A-Za-z0-9_-]{32}$/.test(saved.device)) memory.device = saved.device; // 깨진 값을 그대로 쓰면 누르기가 늘 거절됩니다.
      if (saved.reacts && typeof saved.reacts === 'object') memory.reacts = saved.reacts;
      if (Array.isArray(saved.mine)) {
        memory.mine = saved.mine.filter(function (m) {
          return m && typeof m.id === 'string' && typeof m.key === 'string' && typeof m.slug === 'string';
        });
      }
    } catch (e) {
      /* 저장이 막힌 브라우저: 이번 화면 동안만 기억합니다 */
    }
  }

  function saveMemory() {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(memory));
    } catch (e) {
      /* 저장이 막힌 브라우저 */
    }
  }

  function forget(id) {
    memory.mine = memory.mine.filter(function (m) {
      return m.id !== id;
    });
    saveMemory();
  }

  // ---------- 서버와 주고받기 ----------

  /* 성공하면 답을, 실패하면 { ok: false, message } 를 돌려줍니다. 멈추지 않습니다. */
  function ask(path, body, fresh) {
    var init = body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit' }
      : { credentials: 'omit', cache: fresh ? 'no-store' : 'default' };
    return window
      .fetch(path, init)
      .then(function (res) {
        return res.json();
      })
      .then(
        function (data) {
          return data && typeof data === 'object' ? data : { ok: false, message: NO_ANSWER };
        },
        function () {
          return { ok: false, code: 'offline', message: NO_ANSWER };
        },
      );
  }

  // ---------- 구역 하나 ----------

  function start(box) {
    var slug = box.getAttribute('data-voices-slug') || '';
    var siteKey = box.getAttribute('data-voices-sitekey') || '';
    var preview = box.getAttribute('data-voices-preview') === '1'; // 이 PC 미리보기: 사람 확인을 건너뜁니다.
    var api = '/api/v1/tools/' + encodeURIComponent(slug);
    var part = function (name) {
      return box.querySelector('[data-voices-' + name + ']');
    };
    var status = part('status');
    var list = part('list');
    var mineBox = part('mine');
    var mineList = part('mine-list');
    var more = part('more');
    var empty = part('empty');
    var note = part('note');
    var openBtn = part('open');
    var form = part('form');
    var body = part('body');
    var nick = part('nick');
    var count = part('length');
    var agree = part('agree');
    var website = part('website');
    var human = part('human');
    var error = part('error');
    var sendBtn = part('send');
    var done = part('done');
    var data = null;
    var expanded = false;
    var loading = false;
    var pressing = false;

    function mineHere() {
      return memory.mine.filter(function (m) {
        return m.slug === slug;
      });
    }

    function say(text) {
      status.textContent = text;
      show(status, !!text);
    }

    // ---------- 누르기 ----------
    var reactBtns = all('[data-voices-what]', box);

    function paintReacts(counts) {
      var mine = memory.reacts[slug] || {};
      reactBtns.forEach(function (btn) {
        var what = btn.getAttribute('data-voices-what');
        var on = !!mine[what];
        var n = counts && counts[what] > 0 ? counts[what] : 0;
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        show(btn.querySelector('.voices-react__on'), on);
        var num = btn.querySelector('b');
        num.textContent = n ? String(n) + '명' : '';
        show(num, n > 0); // 0은 보이지 않습니다.
      });
    }

    function press(what) {
      if (!data || !data.open.react || pressing) return;
      if (!memory.device) memory.device = randomDevice();
      var before = memory.reacts[slug] || {};
      var on = !before[what];
      var next = {};
      Object.keys(before).forEach(function (k) {
        if (before[k]) next[k] = 1;
      });
      if (on) next[what] = 1;
      else delete next[what];
      // "도움 됐어요"와 "필요 없어요"는 하나만 켭니다(서버와 같은 규칙).
      if (on && what === 'helped') delete next.skip;
      if (on && what === 'skip') delete next.helped;
      memory.reacts[slug] = next;
      paintReacts(data.counts);
      pressing = true; // 단추를 잠그지 않습니다. 잠그면 키보드로 쓰는 분의 자리가 사라집니다.
      ask(api + '/react', { what: what, on: on, device: memory.device }).then(function (r) {
        pressing = false;
        if (r.ok) {
          data.counts = r.counts;
          say('');
        } else {
          memory.reacts[slug] = before; // 서버가 받지 않았으면 누르기 전으로 되돌립니다.
          say(r.message || NO_ANSWER);
        }
        if (!Object.keys(memory.reacts[slug]).length) delete memory.reacts[slug];
        saveMemory();
        paintReacts(data.counts);
      });
    }

    // ---------- 글 하나 ----------

    function head(kind, nickText, at, byOperator) {
      var h = make('p', 'voice__head');
      h.appendChild(make('span', 'voice__kind', KINDS[kind] || '글'));
      h.appendChild(make('span', 'voice__nick', nickText || (byOperator ? '운영자' : '이름 없음')));
      if (byOperator && nickText) h.appendChild(make('span', 'tag-mini', '운영자'));
      h.appendChild(make('span', 'voice__date', dateText(at)));
      return h;
    }

    function removeMine(id, key, say2) {
      if (typeof window.confirm === 'function' && !window.confirm('이 글을 지울까요? 지우면 되돌릴 수 없습니다.')) return;
      ask('/api/v1/voices/' + encodeURIComponent(id) + '/delete', { deleteKey: key }).then(function (r) {
        if (!r.ok && r.code !== 'gone') {
          say2(r.message || NO_ANSWER);
          return;
        }
        forget(id);
        data.items = data.items.filter(function (i) {
          return i.id !== id;
        });
        say('글을 지웠습니다.');
        paintItems();
        paintMine();
      });
    }

    /* [신고·지우기]를 눌렀을 때 열리는 칸 */
    function panel(item) {
      var p = make('div', 'voice__panel');
      p.setAttribute('hidden', '');
      var line = make('p', '', '신고하는 까닭을 골라 주세요. 운영자가 다시 읽어 봅니다.');
      line.setAttribute('role', 'status');
      var whys = make('div', 'voice__whys');
      WHYS.forEach(function (w) {
        whys.appendChild(
          button('btn btn-line', w[1], function () {
            ask('/api/v1/voices/' + encodeURIComponent(item.id) + '/report', { why: w[0] }).then(function (r) {
              line.textContent = r.ok ? (r.held ? '알려 주셔서 고맙습니다. 이 글은 확인할 때까지 가렸습니다.' : '알려 주셔서 고맙습니다. 운영자가 확인합니다.') : r.message || NO_ANSWER;
              if (r.ok) show(whys, false);
            });
          }),
        );
      });
      p.appendChild(line);
      p.appendChild(whys);
      // 다른 기기에서 쓴 내 글: 지우기 번호로 지웁니다.
      p.appendChild(make('p', '', '내가 쓴 글이면 지우기 번호를 넣어 지울 수 있습니다.'));
      var row = make('div', 'voice__erase');
      var input = make('input');
      input.setAttribute('type', 'text');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('aria-label', '지우기 번호');
      input.setAttribute('placeholder', '지우기 번호 16자');
      input.setAttribute('maxlength', '40');
      row.appendChild(input);
      row.appendChild(
        button('btn btn-line', '지우기', function () {
          removeMine(item.id, String(input.value || ''), function (msg) {
            line.textContent = msg;
          });
        }),
      );
      p.appendChild(row);
      return p;
    }

    function itemEl(item) {
      if (item.held) {
        var when = dateText(item.at);
        // 신고 없이 운영자가 먼저 가릴 때도 있어서, 까닭을 짐작해 적지 않습니다.
        return make('li', 'voice voice--held', '확인할 때까지 잠시 가린 의견입니다' + (when ? '(' + when + '부터)' : '') + '.');
      }
      var li = make('li', 'voice');
      li.appendChild(head(item.kind, item.nick, item.at, item.byOperator));
      li.appendChild(make('p', 'voice__body', item.body));
      if (item.command) li.appendChild(make('p', 'voice__warn', '명령은 원문 설명서와 같은지 보고 쓰세요.'));
      if (item.reply) {
        var reply = make('div', 'voice__reply');
        reply.appendChild(make('b', '', '운영자 답글'));
        reply.appendChild(make('span', '', item.reply));
        li.appendChild(reply);
      }
      var own = memory.mine.filter(function (m) {
        return m.id === item.id;
      })[0];
      var foot = make('div', 'voice__foot');
      if (own) {
        foot.appendChild(
          button('voice__act', '내 글 지우기', function () {
            removeMine(own.id, own.key, say);
          }),
        );
        li.appendChild(foot);
      } else {
        var p = panel(item);
        var toggle = button('voice__act', '신고·지우기', function () {
          var on = p.hasAttribute('hidden');
          show(p, on);
          toggle.setAttribute('aria-expanded', on ? 'true' : 'false');
        });
        toggle.setAttribute('aria-expanded', 'false');
        foot.appendChild(toggle);
        li.appendChild(foot);
        li.appendChild(p);
      }
      return li;
    }

    function paintItems() {
      clear(list);
      var items = data.items;
      items.slice(0, expanded ? items.length : FIRST).forEach(function (item) {
        list.appendChild(itemEl(item));
      });
      show(list, items.length > 0);
      show(note, items.length > 0);
      show(empty, items.length === 0 && data.open.show !== false && canWrite()); // 글을 받지 않을 때는 "한 줄만 알려 주세요"라고 하지 않습니다.
      var rest = expanded ? 0 : Math.max(0, items.length - FIRST);
      more.textContent = '의견 더 보기 (' + rest + '개)';
      show(more, rest > 0);
    }

    // ---------- 이 기기에서 쓴 글 ----------

    var STATUS_TEXT = {
      waiting: '운영자가 읽는 중입니다. 보통 하루 안에 올립니다.',
      rejected: '올리지 않았습니다.',
      held: '잠시 가렸습니다. 30일 안에 다시 올리거나 지웁니다.',
    };

    function mineEl(m, state) {
      var li = make('li', 'voice');
      li.appendChild(head(m.kind, '내 글', m.at, false));
      if (typeof m.body === 'string' && m.body) li.appendChild(make('p', 'voice__body', m.body));
      li.appendChild(make('p', 'voice__warn', STATUS_TEXT[state.status] + (state.why ? ' 까닭: ' + state.why : '')));
      var foot = make('div', 'voice__foot');
      foot.appendChild(
        button('voice__act', '내 글 지우기', function () {
          removeMine(m.id, m.key, say);
        }),
      );
      li.appendChild(foot);
      return li;
    }

    function paintMine() {
      var mine = mineHere().slice(-10);
      show(mineBox, false);
      if (!mine.length) return;
      var items = mine.map(function (m) {
        return { id: m.id, deleteKey: m.key };
      });
      ask('/api/v1/voices/mine', { items: items }).then(function (r) {
        if (!r.ok || !Array.isArray(r.items)) return;
        clear(mineList);
        var n = 0;
        r.items.forEach(function (state, i) {
          if (state.status === 'gone') forget(mine[i].id);
          else if (STATUS_TEXT[state.status]) {
            mineList.appendChild(mineEl(mine[i], state));
            n++;
          }
        });
        show(mineBox, n > 0); // 올린 글은 위 목록에 있으므로 여기에는 적지 않습니다.
      });
    }

    // ---------- 글 남기기 ----------
    var token = '';
    var widget = null;
    var askedHuman = false;

    function setError(text) {
      error.textContent = text;
      show(error, !!text);
    }

    function kindInputs() {
      return all('[data-voices-kind]', box);
    }

    function currentKind() {
      var hit = kindInputs().filter(function (i) {
        return i.checked;
      })[0];
      return hit ? hit.value || hit.getAttribute('value') : '';
    }

    /* 글 쓰는 칸의 말머리를 골라 둡니다. 칸을 열지는 않습니다. */
    function pickKind(kind) {
      kindInputs().forEach(function (i) {
        i.checked = i.getAttribute('value') === kind;
      });
      paintHint();
    }

    function paintHint() {
      kindInputs().forEach(function (i) {
        if (i.checked) body.setAttribute('placeholder', i.getAttribute('data-voices-hint') || '');
      });
    }

    function lengthOf(text) {
      return Array.from(text).length; // 그림 글자 하나도 한 글자(서버와 같은 방식)
    }

    function paintLength() {
      count.textContent = lengthOf(String(body.value || '').trim()) + ' / 500자';
    }

    /* 사람 확인은 글 쓰는 칸을 처음 열 때 한 번만 부릅니다. */
    function loadHuman() {
      if (askedHuman || preview || !siteKey) return;
      askedHuman = true;
      var failed = function () {
        setError('사람 확인을 불러오지 못했습니다. 크롬이나 사파리 같은 다른 브라우저로 이 화면을 열어 주세요.');
      };
      var s = doc.createElement('script');
      s.setAttribute('src', HUMAN_SCRIPT);
      s.setAttribute('async', '');
      s.addEventListener('error', function () {
        askedHuman = false;
        failed();
      });
      s.addEventListener('load', function () {
        try {
          widget = window.turnstile.render(human, {
            sitekey: siteKey,
            action: HUMAN_ACTION,
            callback: function (t) {
              token = t;
            },
            'expired-callback': function () {
              token = '';
            },
            'error-callback': failed,
          });
        } catch (e) {
          failed();
        }
      });
      (doc.head || doc.body).appendChild(s);
    }

    function resetHuman() {
      token = '';
      try {
        if (widget !== null) window.turnstile.reset(widget);
      } catch (e) {
        /* 다음에 다시 부릅니다 */
      }
    }

    function openForm() {
      show(form, true);
      show(done, false);
      show(openBtn, false);
      openBtn.setAttribute('aria-expanded', 'true');
      paintHint();
      paintLength();
      loadHuman();
    }

    function closeForm() {
      show(form, false);
      show(openBtn, true);
      openBtn.setAttribute('aria-expanded', 'false');
      setError('');
    }

    function finished(r, sent) {
      memory.mine.push({ id: r.id, key: r.deleteKey, slug: slug, kind: sent.kind, body: sent.body, at: Math.floor(Date.now() / 1000) });
      memory.mine = memory.mine.slice(-30);
      saveMemory();
      body.value = '';
      nick.value = '';
      agree.checked = false;
      closeForm();
      part('key').textContent = grouped(r.deleteKey);
      show(done, true);
      paintMine();
    }

    function send() {
      var sent = { kind: currentKind(), nick: String(nick.value || ''), body: String(body.value || '').trim(), agree: !!agree.checked, human: token, website: String(website.value || '') };
      var n = lengthOf(sent.body);
      if (!sent.kind) return setError('말머리를 하나 골라 주세요.');
      if (n < 10) return setError('글은 10자 이상 적어 주세요.');
      if (n > 500) return setError('글은 500자까지입니다.');
      if (!sent.agree) return setError('만 14세 이상이고 약속을 읽었다는 칸에 표시해 주세요.');
      if (!preview && !token) return setError('사람 확인이 끝나지 않았습니다. 확인 칸에 표시가 나온 뒤 다시 눌러 주세요.');
      setError('');
      sendBtn.setAttribute('disabled', '');
      sendBtn.textContent = '보내는 중입니다';
      ask(api + '/voices', sent).then(function (r) {
        sendBtn.removeAttribute('disabled');
        sendBtn.textContent = '보내기';
        // 증표는 한 번만 쓸 수 있습니다. 서버가 글 규칙에서 돌려보냈으면 아직 쓰지 않은 것이라 그대로 둡니다.
        if (r.ok || ['human', 'too-many', 'broken', 'offline'].indexOf(r.code) >= 0) resetHuman();
        if (r.ok) finished(r, sent);
        else setError(r.message || NO_ANSWER);
      });
    }

    function copyKey() {
      var btn = part('copy');
      var tell = function (ok) {
        btn.textContent = ok ? '복사했습니다' : '번호를 길게 눌러 복사해 주세요';
        setTimeout(function () {
          btn.textContent = '번호 복사';
        }, 2500);
      };
      try {
        window.navigator.clipboard.writeText(part('key').textContent).then(
          function () {
            tell(true);
          },
          function () {
            tell(false);
          },
        );
      } catch (e) {
        tell(false);
      }
    }

    // ---------- 불러오기 ----------

    /* 지금 글을 받는지: 스위치가 켜져 있고, 사람 확인을 할 수 있어야 합니다. */
    function canWrite() {
      return data.open.write === true && (preview || !!siteKey);
    }

    function paint() {
      var open = data.open;
      show(part('before'), false);
      show(part('react'), true);
      show(part('react-note'), true);
      paintReacts(data.counts);
      reactBtns.forEach(function (b) {
        if (open.react) b.removeAttribute('disabled');
        else b.setAttribute('disabled', '');
      });
      paintItems();
      paintMine();
      show(openBtn, canWrite());
      show(part('closed'), !canWrite());
    }

    function load() {
      if (loading || data) return;
      loading = true;
      say('의견을 불러오고 있습니다.');
      // 이 도구에 무언가 남긴 적이 있으면, 브라우저가 기억해 둔 옛 답 대신 새로 받습니다.
      ask(api + '/voices', null, !!memory.reacts[slug] || mineHere().length > 0).then(function (r) {
        loading = false;
        if (!r.ok || !r.open || !r.counts || !Array.isArray(r.items)) {
          say(BROKEN);
          show(empty, false); // 글을 남길 단추가 없는데 글을 청하지 않습니다.
          return;
        }
        data = r;
        say('');
        paint();
      });
    }

    reactBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        press(btn.getAttribute('data-voices-what'));
      });
    });
    more.addEventListener('click', function () {
      expanded = true;
      paintItems();
    });
    openBtn.addEventListener('click', openForm);
    part('cancel').addEventListener('click', closeForm);
    sendBtn.addEventListener('click', send);
    part('copy').addEventListener('click', copyKey);
    body.addEventListener('input', paintLength);
    kindInputs().forEach(function (i) {
      i.addEventListener('change', paintHint);
    });
    // 따라 하기 끝의 [막혔어요]: 이 구역으로 옮기고 말머리만 "질문"으로 골라 둡니다.
    // 글 쓰는 칸은 열지 않습니다. 열면 [글 남기기]를 누르지 않았는데 사람 확인(바깥 요청)을 부르게 됩니다.
    all('[data-voices-jump]', doc).forEach(function (a) {
      a.addEventListener('click', function () {
        var kind = a.getAttribute('data-voices-jump');
        if (kind) pickKind(kind);
        load();
      });
    });

    // 이 구역이 가까워질 때 한 번만 부릅니다. 그런 기능이 없는 브라우저에서는 바로 부릅니다.
    if (typeof window.IntersectionObserver === 'function') {
      var seen = new window.IntersectionObserver(
        function (entries) {
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].isIntersecting) {
              seen.disconnect();
              load();
              return;
            }
          }
        },
        { rootMargin: '600px 0px' },
      );
      seen.observe(box);
    } else load();
  }

  function begin() {
    var box = doc.querySelector('[data-voices]');
    if (!box) return;
    loadMemory();
    start(box);
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', begin);
  else begin();
})();
