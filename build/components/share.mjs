// 공유 단추와 공유용 그림.
// 게시는 방문자나 운영자가 직접 합니다. 자동으로 올리는 기능은 만들지 않습니다.
import { html, esc, raw } from '../lib/html.mjs';
import { currentCtx } from '../lib/data.mjs';
import { signed } from './format.mjs';

/** 도구 화면의 전체 주소 */
export function toolUrl(tool, { ctx = currentCtx() } = {}) {
  return `${ctx.base}${tool.path}`;
}

/** 공유용 그림 파일 주소(빌드가 dist/share/<slug>.svg 로 만듭니다) */
export function shareImagePath(tool) {
  return `/share/${tool.slug}.svg`;
}

/** 복사해 붙이는 2줄 소개 문구(마지막 줄은 주소) */
export function shareText(tool, { ctx = currentCtx() } = {}) {
  const c = tool.content;
  const url = toolUrl(tool, { ctx });
  if (c?.koName) return [`${c.koName} (${tool.fullName})`, c.what || '', url].filter(Boolean).join('\n');
  const gain = tool.today && typeof tool.today.starsToday === 'number' ? `오늘 개발자 관심(별) ${signed(tool.today.starsToday)}` : '';
  return [tool.fullName, gain, url].filter(Boolean).join('\n');
}

/**
 * 공유 단추 묶음: [공유]를 누르면 펼쳐집니다(스크립트 없이도 펼쳐짐).
 * 안에는 휴대폰 기본 공유창, 링크 복사, 소개 문구 복사, 그림 저장이 있습니다.
 * shareButtons(tool, { ctx })
 */
export function shareButtons(tool, { ctx = currentCtx(), label = '공유' } = {}) {
  const url = toolUrl(tool, { ctx });
  return html`<details class="share" data-share data-share-url="${url}" data-share-title="${tool.name}" data-share-text="${shareText(tool, { ctx })}">
<summary class="btn btn-line">${label}</summary>
<div class="share__panel">
<button type="button" class="btn btn-line" data-share-action="native" hidden>휴대폰 공유창 열기</button>
<button type="button" class="btn btn-line" data-share-action="copy-link" hidden data-js-show>링크 복사</button>
<button type="button" class="btn btn-line" data-share-action="copy-text" hidden data-js-show>소개 문구 복사</button>
<a class="btn btn-line" href="${shareImagePath(tool)}" download="${tool.slug}.svg" data-share-action="save-image">그림 저장</a>
<p class="share__url">주소 <span class="share__url-text">${url}</span></p>
<p class="share__status" role="status" aria-live="polite"></p>
</div>
</details>`;
}

// ---- 공유용 그림(SVG) ----

/** 글자 너비를 어림합니다. 한글·한자는 1칸, 그 밖(영문·숫자·기호)은 0.56칸. */
function unitsOf(ch) {
  return /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 1 : 0.56;
}

/** 글을 maxUnits 너비에 맞춰 줄로 나눕니다. maxLines 를 넘으면 마지막 줄 끝에 … 를 붙입니다. */
export function wrapText(text, maxUnits, maxLines) {
  const widthOf = (s) => [...s].reduce((a, ch) => a + unitsOf(ch), 0);
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  let width = 0;
  for (let word of words) {
    // 한 줄보다 긴 낱말은 글자 단위로 자릅니다.
    while (widthOf(word) > maxUnits) {
      if (line) {
        lines.push(line);
        line = '';
        width = 0;
      }
      const chars = [...word];
      let part = '';
      let pw = 0;
      let i = 0;
      for (; i < chars.length; i++) {
        const cw = unitsOf(chars[i]);
        if (pw + cw > maxUnits && part) break;
        part += chars[i];
        pw += cw;
      }
      lines.push(part);
      word = chars.slice(i).join('');
    }
    if (!word) continue;
    const w = widthOf(word);
    const add = (line ? unitsOf(' ') : 0) + w;
    if (line && width + add > maxUnits) {
      lines.push(line);
      line = word;
      width = w;
    } else {
      line = line ? `${line} ${word}` : word;
      width += add;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const cut = lines.slice(0, maxLines);
  let last = [...cut[maxLines - 1]];
  while (last.length > 1 && widthOf(last.join('')) > maxUnits - 1) last.pop();
  cut[maxLines - 1] = last.join('').trimEnd() + '…';
  return cut;
}

/**
 * 공유용 그림(가로 1200, 세로 630). 바깥 글꼴·바깥 그림을 쓰지 않습니다.
 * 바깥에서 온 글(저장소 이름, 설명)은 모두 글자 처리해서 넣습니다.
 */
export function shareImageSvg(tool, { ctx = currentCtx() } = {}) {
  const site = ctx.config.site;
  const c = tool.content;
  const font = "system-ui, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  const titleLines = wrapText(c?.koName || tool.fullName, 19, 2);
  const whatLines = wrapText(c?.what || (tool.isNameOnly ? '이름과 숫자만 적는 저장소입니다.' : '설명을 준비하고 있습니다.'), 31, 2);
  const gain = tool.today && typeof tool.today.starsToday === 'number' ? `오늘 개발자 관심(별) ${signed(tool.today.starsToday)}` : '';
  let host = '';
  try {
    host = new URL(ctx.base).host;
  } catch {
    host = '';
  }

  let y = 250;
  const out = [];
  for (const l of titleLines) {
    out.push(`<text x="96" y="${y}" font-size="56" font-weight="700" fill="#151A22">${esc(l)}</text>`);
    y += 72;
  }
  if (c?.koName) {
    out.push(`<text x="96" y="${y - 14}" font-size="26" fill="#48515F">${esc(wrapText(tool.fullName, 60, 1)[0] || '')}</text>`);
    y += 34;
  }
  y += 14;
  for (const l of whatLines) {
    out.push(`<text x="96" y="${y}" font-size="34" fill="#151A22">${esc(l)}</text>`);
    y += 48;
  }

  return raw(
    `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="${esc(font)}">
<rect width="1200" height="630" fill="#F3F5F8"/>
<rect x="40" y="40" width="1120" height="550" rx="28" fill="#FFFFFF" stroke="#D9DEE6" stroke-width="2"/>
<text x="96" y="124" font-size="30" font-weight="700" fill="#2A3EB8">${esc(site.name)}</text>
<rect x="96" y="150" width="${Math.round([...tool.easeLevel.label].reduce((a, ch) => a + unitsOf(ch), 0) * 28 + 48)}" height="48" rx="24" fill="#DDE2F8"/>
<text x="120" y="184" font-size="28" font-weight="700" fill="#1C2A86">${esc(tool.easeLevel.label)}</text>
${out.join('\n')}
<text x="96" y="548" font-size="24" fill="#48515F">${esc([gain, '쉬운 정도일 뿐, 안전 표시가 아닙니다', host].filter(Boolean).join(' · '))}</text>
</svg>
`,
  ).toString();
}
