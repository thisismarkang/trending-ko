/* 상세 화면(/tool/<slug>/)에서만 쓰는 작은 스크립트(바깥 꾸러미 없음).
   하는 일: [영상 보기]를 눌렀을 때만 유튜브 영상을 이 화면 안에 불러옵니다.
   - 누르기 전에는 유튜브에 아무것도 보내지 않습니다.
   - 쿠키를 덜 쓰는 주소(youtube-nocookie)를 씁니다.
   - 이 파일이 없거나 스크립트가 꺼져 있어도 [유튜브에서 보기] 링크로 영상을 볼 수 있습니다.
   [PC로 링크 보내기]와 [명령 복사]는 app.js 의 공유·복사 기능이 맡습니다. */
(function () {
  'use strict';

  var doc = document;
  var ID_RE = /^[A-Za-z0-9_-]{11}$/;

  function all(sel, root) {
    try {
      return Array.prototype.slice.call((root || doc).querySelectorAll(sel));
    } catch (e) {
      return [];
    }
  }

  /* 영상 틀을 넣습니다. 넣었으면 true. 영상 번호가 이상하면 아무것도 하지 않습니다. */
  function play(box) {
    var id = box.getAttribute('data-video-id') || '';
    if (!ID_RE.test(id)) return false;
    var frame = box.querySelector('[data-video-frame]');
    if (!frame || frame.getAttribute('data-loaded') === '1') return false;
    var iframe = doc.createElement('iframe');
    iframe.setAttribute('src', 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0');
    iframe.setAttribute('title', box.getAttribute('data-video-title') || '영상');
    iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.appendChild(iframe);
    frame.setAttribute('data-loaded', '1');
    frame.removeAttribute('hidden');
    return true;
  }

  function start() {
    all('[data-video]').forEach(function (box) {
      var btn = box.querySelector('[data-video-play]');
      if (!btn) return;
      // 이 스크립트가 있어야 쓸 수 있는 단추라서 여기서 보이게 합니다.
      btn.removeAttribute('hidden');
      btn.addEventListener('click', function () {
        try {
          if (play(box)) btn.setAttribute('hidden', '');
        } catch (e) {
          /* 실패하면 [유튜브에서 보기] 링크가 남아 있습니다 */
        }
      });
    });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start);
  else start();
})();
