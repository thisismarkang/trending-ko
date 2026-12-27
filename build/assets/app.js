/* 화면을 거드는 작은 스크립트(바깥 꾸러미 없음).
   이 파일이 없어도, 스크립트가 꺼져 있어도 내용은 모두 보입니다.
   하는 일:
   1) 직무 기억(두 개까지)과 "돈 내지 않고 되는 것만" 스위치
   2) 걸러 보기: data-item 이 붙은 카드·줄을 data-jobs, data-ease, data-free 로 보이기·감추기
   3) "지난번에 보신 뒤 새로 올라온 것 N개" 띠와 이미 본 것 표시
   4) 복사·공유 단추
   5) 메뉴 여닫기
   기억은 이 기기의 브라우저(localStorage)에만 둡니다. 서버로 보내지 않습니다.
   카카오톡 속 브라우저처럼 저장이 막힌 곳에서는 이번 화면 동안만 기억합니다. */
(function () {
  'use strict';

  var doc = document;
  var KEY = 'trending-ko:v1';

  function all(sel, root) {
    try {
      return Array.prototype.slice.call((root || doc).querySelectorAll(sel));
    } catch (e) {
      return [];
    }
  }

  function show(el, on) {
    if (!el) return;
    if (on) el.removeAttribute('hidden');
    else el.setAttribute('hidden', '');
  }

  function safely(fn) {
    try {
      fn();
    } catch (e) {
      /* 한 기능이 실패해도 나머지는 계속합니다 */
    }
  }

  // ---------- 기억 ----------
  var memory = {};

  function loadMemory() {
    try {
      var text = window.localStorage.getItem(KEY);
      var obj = text ? JSON.parse(text) : null;
      if (obj && typeof obj === 'object') memory = obj;
    } catch (e) {
      memory = {};
    }
  }

  function saveMemory() {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(memory));
    } catch (e) {
      /* 저장이 막힌 환경: 그냥 넘어갑니다 */
    }
  }

  // ---------- 걸러 보기 ----------
  var state = { jobs: [], free: false, ease: '' };
  var syncs = []; // 고른 것이 바뀌면 탭과 스위치의 모양을 맞추는 일들

  /* "오늘 전체 보기"(/#today-all)로 들어오면 기억해 둔 직무와 스위치를 이번 화면에만 쓰지 않습니다. 기억은 그대로 둡니다. */
  function wantsAll() {
    return ((window.location && window.location.hash) || '') === '#today-all';
  }

  /* 직무나 스위치를 직접 고르면 주소의 #today-all 을 뗍니다. 그대로 두면 새로 고쳤을 때 방금 고른 것이 풀립니다. */
  function dropAllMark() {
    try {
      if (wantsAll()) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (e) {
      /* 주소를 못 바꾸는 환경: 그냥 넘어갑니다 */
    }
  }

  function showAll() {
    state.jobs = [];
    state.free = false;
    state.ease = '';
    syncs.forEach(function (sync) {
      sync();
    });
    applyLists();
  }

  function matches(item, filters) {
    if (filters.indexOf('jobs') >= 0 && state.jobs.length) {
      var jobs = (item.getAttribute('data-jobs') || '').split(' ');
      var hit = false;
      for (var i = 0; i < state.jobs.length; i++) if (jobs.indexOf(state.jobs[i]) >= 0) hit = true;
      if (!hit) return false;
    }
    if (filters.indexOf('free') >= 0 && state.free && item.getAttribute('data-free') !== '1') return false;
    if (filters.indexOf('ease') >= 0 && state.ease && item.getAttribute('data-ease') !== state.ease) return false;
    return true;
  }

  /* data-list 가 붙은 구역마다: 조건에 맞는 것만 보이고, 개수·빈 상태 문구·"더 보기" 단추를 맞춥니다.
     data-list-empty="free" 는 스위치 때문에 비었을 때만 보이는 문구입니다(없으면 보통 문구를 씁니다). */
  function applyLists() {
    // 거르는 동안에는 맨 위에 한 번 더 보여 주던 줄을 감춥니다.
    var filtering = state.jobs.length > 0 || state.free || state.ease !== '';
    all('[data-pinned]').forEach(function (el) {
      show(el, !filtering);
    });
    all('[data-list]').forEach(function (list) {
      var filters = (list.getAttribute('data-list-filters') || '').split(' ');
      var limit = parseInt(list.getAttribute('data-limit') || '0', 10) || 0;
      var expanded = list.hasAttribute('data-expanded');
      var matched = 0;
      var held = 0;
      var freeHid = 0; // 스위치만 끄면 보일 것의 수
      var others = filters.filter(function (f) {
        return f !== 'free';
      });
      all('[data-item]', list).forEach(function (item) {
        var ok = matches(item, filters);
        if (ok) {
          matched++;
          if (limit && !expanded && matched > limit) {
            ok = false;
            held++;
          }
        } else if (matches(item, others)) freeHid++;
        show(item, ok);
      });
      all('[data-list-count]', list).forEach(function (el) {
        // 같은 수를 다시 쓰면 화면을 읽어 주는 프로그램이 또 읽을 수 있어, 바뀔 때만 씁니다.
        if (el.textContent !== String(matched)) el.textContent = String(matched);
      });
      // 이미 고른 직무나, 쉬운 정도 때문에 빈 것이면 "예: ○○"로 권하지 않습니다.
      all('[data-job-example]', list).forEach(function (el) {
        show(el, state.ease === '' && state.jobs.indexOf(el.getAttribute('data-job-example')) < 0);
      });
      var kind = freeHid > 0 && all('[data-list-empty="free"]', list).length ? 'free' : '';
      all('[data-list-empty]', list).forEach(function (el) {
        show(el, matched === 0 && (el.getAttribute('data-list-empty') || '') === kind);
      });
      all('[data-list-more]', list).forEach(function (btn) {
        show(btn, held > 0);
        all('[data-list-more-count]', btn).forEach(function (c) {
          c.textContent = String(held);
        });
      });
    });
  }

  function initMore() {
    all('[data-list-more]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var list = btn.closest('[data-list]');
        if (!list) return;
        list.setAttribute('data-expanded', '');
        applyLists();
      });
    });
  }

  // 직무 칩: 두 개까지 고릅니다. 세 번째를 고르면 가장 먼저 고른 것이 빠집니다.
  function initJobs() {
    var chips = all('[data-job-chip]');
    if (!chips.length) return;
    var known = {};
    chips.forEach(function (c) {
      known[c.getAttribute('data-job-chip')] = (c.textContent || '').trim();
    });
    var saved = !wantsAll() && Array.isArray(memory.jobs) ? memory.jobs : [];
    state.jobs = saved
      .filter(function (id) {
        return typeof id === 'string' && id !== 'all' && known[id];
      })
      .slice(0, 2);

    function sync() {
      chips.forEach(function (c) {
        var id = c.getAttribute('data-job-chip');
        var on = id === 'all' ? state.jobs.length === 0 : state.jobs.indexOf(id) >= 0;
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      all('[data-job-title]').forEach(function (el) {
        if (!el.getAttribute('data-default')) el.setAttribute('data-default', el.textContent || '');
        var labels = state.jobs.map(function (id) {
          return known[id];
        });
        var template = el.getAttribute('data-template') || '{jobs}';
        el.textContent = labels.length ? template.replace('{jobs}', labels.join(' · ')) : el.getAttribute('data-default');
      });
    }

    chips.forEach(function (c) {
      c.setAttribute('role', 'button');
      function pick(ev) {
        // 스크립트가 없을 때는 직무별 화면으로 가는 링크입니다. 여기서는 옮겨 가지 않고 목록만 거릅니다.
        if (ev && ev.preventDefault) ev.preventDefault();
        var id = c.getAttribute('data-job-chip');
        var at = state.jobs.indexOf(id);
        if (id === 'all') state.jobs = [];
        else if (at >= 0) state.jobs.splice(at, 1);
        else {
          state.jobs.push(id);
          if (state.jobs.length > 2) state.jobs.shift();
        }
        memory.jobs = state.jobs.slice();
        saveMemory();
        dropAllMark();
        sync();
        applyLists();
      }
      c.addEventListener('click', pick);
      c.addEventListener('keydown', function (ev) {
        if (ev && (ev.key === ' ' || ev.key === 'Spacebar')) pick(ev);
      });
    });
    syncs.push(sync);
    sync();
    // 휴대폰에서는 이 줄을 옆으로 밀어 봅니다. 기억해 둔 직무가 화면 밖에 있으면 보이는 곳으로 옮겨 둡니다.
    chips.some(function (c) {
      if (c.getAttribute('data-job-chip') !== state.jobs[0]) return false;
      if (c.parentNode && c.offsetLeft > 0) c.parentNode.scrollLeft = c.offsetLeft - c.parentNode.offsetLeft - 48;
      return true;
    });
  }

  function initFreeSwitch() {
    var sw = doc.querySelector('[data-free-switch]');
    if (!sw) return;
    state.free = !wantsAll() && memory.free === true;
    function sync() {
      sw.checked = state.free;
    }
    syncs.push(sync);
    sync();
    sw.addEventListener('change', function () {
      state.free = !!sw.checked;
      memory.free = state.free;
      saveMemory();
      dropAllMark();
      applyLists();
    });
  }

  // 쉬운 정도 탭. '전체'는 빈 값입니다. 같은 것을 다시 누르면 풀립니다. 기억하지 않습니다.
  function initEase() {
    var btns = all('[data-ease-filter]');
    if (!btns.length) return;

    function sync() {
      btns.forEach(function (b) {
        b.setAttribute('aria-pressed', (b.getAttribute('data-ease-filter') || '') === state.ease ? 'true' : 'false');
      });
    }

    btns.forEach(function (b) {
      b.setAttribute('role', 'button');
      function pick(ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        var id = b.getAttribute('data-ease-filter') || '';
        state.ease = state.ease === id ? '' : id;
        sync();
        applyLists();
      }
      b.addEventListener('click', pick);
      b.addEventListener('keydown', function (ev) {
        if (ev && (ev.key === ' ' || ev.key === 'Spacebar')) pick(ev);
      });
    });
    syncs.push(sync);
    sync();
  }

  // ---------- 지난번 이후 새로 올라온 것 ----------
  /* data-seen-scope="2026-12-27"(목록 날짜)이 붙은 곳 안의 data-item 을 봅니다.
     - last: 가장 최근에 본 날짜의 목록
     - prev: 그보다 앞서 본 날짜의 목록(비교 기준). 같은 날 여러 번 와도 기준은 바뀌지 않습니다. */
  function initSeen() {
    var scope = doc.querySelector('[data-seen-scope]');
    if (!scope) return;
    var date = scope.getAttribute('data-seen-scope') || '';
    var items = all('[data-item]', scope);
    var slugs = [];
    var has = {};
    items.forEach(function (item) {
      var s = item.getAttribute('data-slug');
      if (s && !has[s]) {
        has[s] = true;
        slugs.push(s);
      }
    });

    var last = memory.last && Array.isArray(memory.last.slugs) ? memory.last : null;
    var prev = memory.prev && Array.isArray(memory.prev.slugs) ? memory.prev : null;
    if (last && last.date !== date) prev = last;
    memory.prev = prev;
    memory.last = { date: date, slugs: slugs };
    saveMemory();
    if (!prev) return;

    var seen = {};
    prev.slugs.forEach(function (s) {
      seen[s] = true;
    });
    var fresh = {};
    var freshCount = 0;
    items.forEach(function (item) {
      var s = item.getAttribute('data-slug');
      if (seen[s]) item.classList.add('is-seen');
      else {
        item.classList.add('is-new');
        if (!fresh[s]) {
          fresh[s] = true;
          freshCount++;
        }
      }
    });
    if (freshCount > 0) {
      all('[data-new-since]').forEach(function (band) {
        all('[data-new-count]', band).forEach(function (el) {
          el.textContent = String(freshCount);
        });
        // 센 것은 목록 전체입니다. 누르면 거르기를 풀어, 적힌 수만큼 정말 보이게 합니다.
        all('a', band).forEach(function (a) {
          a.addEventListener('click', showAll);
        });
        show(band, true);
      });
    }
  }

  // ---------- 복사와 공유 ----------
  function copyText(text, done) {
    function fallback() {
      try {
        var ta = doc.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        doc.body.appendChild(ta);
        ta.select();
        var ok = doc.execCommand('copy');
        doc.body.removeChild(ta);
        done(!!ok);
      } catch (e) {
        done(false);
      }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          done(true);
        }, fallback);
        return;
      }
    } catch (e) {
      /* 아래 옛 방식으로 */
    }
    fallback();
  }

  // data-copy="복사할 글" 이 붙은 단추
  function initCopyButtons() {
    all('[data-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var label = btn.getAttribute('data-copy-label');
        if (label === null || label === undefined) {
          label = btn.textContent || '';
          btn.setAttribute('data-copy-label', label);
        }
        copyText(btn.getAttribute('data-copy') || '', function (ok) {
          btn.textContent = ok ? '복사했습니다' : '복사하지 못했습니다';
          setTimeout(function () {
            btn.textContent = label;
          }, 2000);
        });
      });
    });
  }

  function saveAsPng(link, say) {
    var href = link.getAttribute('href');
    var canvas = doc.createElement('canvas');
    var img = new Image();
    function openSvg() {
      window.location.href = href;
    }
    img.onload = function () {
      try {
        canvas.width = 1200;
        canvas.height = 630;
        canvas.getContext('2d').drawImage(img, 0, 0, 1200, 630);
        canvas.toBlob(function (blob) {
          if (!blob) return openSvg();
          var url = URL.createObjectURL(blob);
          var a = doc.createElement('a');
          a.href = url;
          a.download = (link.getAttribute('download') || 'share.svg').replace(/\.svg$/, '.png');
          doc.body.appendChild(a);
          a.click();
          doc.body.removeChild(a);
          setTimeout(function () {
            URL.revokeObjectURL(url);
          }, 3000);
          say('그림을 저장했습니다.');
        }, 'image/png');
      } catch (e) {
        openSvg();
      }
    };
    img.onerror = openSvg;
    img.src = href;
  }

  function initShare() {
    all('[data-share]').forEach(function (box) {
      var url = box.getAttribute('data-share-url') || '';
      var title = box.getAttribute('data-share-title') || '';
      var text = box.getAttribute('data-share-text') || '';
      var status = box.querySelector('.share__status');
      function say(msg) {
        if (status) status.textContent = msg;
      }
      all('[data-share-action]', box).forEach(function (btn) {
        var action = btn.getAttribute('data-share-action');
        if (action === 'native') {
          // 휴대폰 기본 공유창이 있는 기기에서만 보입니다.
          if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') show(btn, true);
          btn.addEventListener('click', function () {
            try {
              // 소개 문구의 마지막 줄(주소)은 url 로 따로 넘기므로 뺍니다.
              var body = text.split('\n').filter(function (line) {
                return line && line !== url;
              });
              var p = navigator.share({ title: title, text: body.join('\n'), url: url });
              if (p && p.catch) p.catch(function () {});
            } catch (e) {
              say('공유창을 열지 못했습니다. 링크 복사를 써 주세요.');
            }
          });
        } else if (action === 'copy-link') {
          btn.addEventListener('click', function () {
            copyText(url, function (ok) {
              say(ok ? '링크를 복사했습니다.' : '복사하지 못했습니다. 위 주소를 길게 눌러 복사해 주세요.');
            });
          });
        } else if (action === 'copy-text') {
          btn.addEventListener('click', function () {
            copyText(text, function (ok) {
              say(ok ? '소개 문구를 복사했습니다.' : '복사하지 못했습니다. 위 주소를 길게 눌러 복사해 주세요.');
            });
          });
        } else if (action === 'save-image') {
          btn.addEventListener('click', function (ev) {
            // 될 때는 사진 파일(PNG)로 바꿔 저장하고, 안 되면 링크의 기본 동작(SVG 파일 받기)에 맡깁니다.
            var able = false;
            try {
              var c = doc.createElement('canvas');
              able = !!(c && c.getContext && c.toBlob && typeof Image !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL);
            } catch (e) {
              able = false;
            }
            if (!able) return;
            if (ev && ev.preventDefault) ev.preventDefault();
            try {
              saveAsPng(btn, say);
            } catch (e) {
              window.location.href = btn.getAttribute('href');
            }
          });
        }
      });
    });
  }

  // ---------- 메뉴 ----------
  function initMenu() {
    var menus = all('[data-menu]');
    if (!menus.length) return;
    doc.addEventListener('keydown', function (ev) {
      if (!ev || ev.key !== 'Escape') return;
      menus.forEach(function (m) {
        if (!m.hasAttribute('open')) return;
        m.removeAttribute('open');
        var s = m.querySelector('summary');
        if (s && s.focus) s.focus();
      });
    });
    doc.addEventListener('click', function (ev) {
      var t = ev && ev.target;
      if (!t || !t.closest) return;
      menus.forEach(function (m) {
        if (m.hasAttribute('open') && !t.closest('[data-menu]')) m.removeAttribute('open');
      });
    });
  }

  // ---------- 시작 ----------
  function start() {
    safely(loadMemory);
    // 스크립트가 있어야 쓸 수 있는 것은 처음에 감춰 두었다가 여기서 보입니다.
    safely(function () {
      all('[data-js-show]').forEach(function (el) {
        show(el, true);
      });
    });
    safely(initJobs);
    safely(initFreeSwitch);
    safely(initEase);
    safely(initMore);
    safely(applyLists);
    safely(initSeen);
    safely(initCopyButtons);
    safely(initShare);
    safely(initMenu);
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start);
  else start();
})();
