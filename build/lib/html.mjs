// 화면에 들어가는 글자를 안전하게 만드는 도구.
// GitHub에서 온 글(설명, 이름, 설명서)은 모두 "믿을 수 없는 글"입니다.
// html`...` 안에 넣은 값은 자동으로 글자 그대로 바뀌어 들어갑니다(태그로 해석되지 않음).
// 이미 만든 HTML 조각을 그대로 넣을 때만 raw()나 html`...`의 결과를 씁니다.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

/** 이미 안전하다고 확인한 HTML 조각에만 씁니다. 바깥에서 온 글에는 절대 쓰지 않습니다. */
export function raw(s) {
  return new Raw(String(s ?? ''));
}

export function isRaw(v) {
  return v instanceof Raw;
}

function render(v) {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

/** 꼬리표 붙은 템플릿. 사용: html`<p>${userText}</p>` */
export function html(strings, ...vals) {
  let out = '';
  for (let i = 0; i < strings.length; i++) {
    out += strings[i];
    if (i < vals.length) out += render(vals[i]);
  }
  return new Raw(out);
}

/** 링크 주소 검사. http(s), mailto, 사이트 안 경로(/로 시작)만 통과시키고 나머지는 '#'로 바꿉니다. */
export function safeUrl(u) {
  const s = String(u ?? '').trim();
  if (/^https?:\/\/[^\s<>"']+$/i.test(s)) return s;
  if (/^mailto:[^\s<>"']+$/i.test(s)) return s;
  if (/^\/(?!\/)[^\s<>"']*$/.test(s)) return s;
  if (/^#[\w-]*$/.test(s)) return s;
  return '#';
}

/** <script type="application/json"> 안에 넣을 JSON. '<' 등을 바꿔 태그가 끊기지 않게 합니다. */
export function jsonForScript(obj) {
  return new Raw(
    JSON.stringify(obj)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029'),
  );
}

/** 숫자를 '1,280' 모양으로 */
export function num(n) {
  return Number(n ?? 0).toLocaleString('ko-KR');
}
