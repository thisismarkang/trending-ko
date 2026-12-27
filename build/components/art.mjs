// 목록의 작은 그림과 '오늘의 베스트'의 큰 그림. 모두 직접 그린 것입니다(바깥 그림·로고를 쓰지 않습니다).
// 하는 일의 종류마다 그림이 하나 있고, 도구의 일감(tasks)으로 고릅니다. 일감이 없으면 한국어 설명의 낱말로 고릅니다.
// 그림은 꾸밈일 뿐 뜻을 더하지 않으므로 화면을 읽어 주는 프로그램에는 읽히지 않게 합니다.
// 색은 base.css 의 .art 에서 정합니다. 작은 그림은 같은 그림의 가운데만 잘라 씁니다.
import { raw } from '../lib/html.mjs';

const r = (x, y, w, h, c, rx = 2) => `<rect class="${c}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
const o = (x, y, rad, c) => `<circle class="${c}" cx="${x}" cy="${y}" r="${rad}"/>`;
const p = (d, c) => `<path class="${c}" d="${d}"/>`;
/** 글줄 흉내: 너비 목록만큼 아래로 */
const lines = (x, y, widths, c = 'a-line', gap = 8, h = 3) => widths.map((w, i) => r(x, y + i * gap, w, h, c, 1.5)).join('');
const windowBox = (x, y, w, h) => r(x, y, w, h, 'a-w', 4) + r(x, y, w, 10, 'a-mid', 4) + o(x + 7, y + 5, 1.8, 'a-w') + o(x + 13, y + 5, 1.8, 'a-w');

const ART = {
  doc: [0, r(44, 14, 40, 56, 'a-w', 3) + r(50, 21, 28, 16, 'a-mid') + lines(50, 43, [28, 22, 26]) + p('M88 45h10m-4-4 4 4-4 4', 'a-stroke') + r(102, 14, 26, 56, 'a-w', 3) + lines(106, 22, [18, 14, 18, 12, 18, 10], 'a-1')],
  write: [1, r(46, 14, 62, 62, 'a-w', 4) + o(57, 26, 5, 'a-1') + lines(66, 22, [28, 18], 'a-line', 6) + lines(53, 40, [46, 40, 46, 24]) + p('m96 66 22-26 8 7-22 26-10 3z', 'a-2 a-edge')],
  news: [2, r(42, 16, 64, 58, 'a-w', 3) + r(48, 22, 52, 7, 'a-2', 1) + r(48, 34, 22, 18, 'a-mid') + lines(75, 35, [25, 25, 18], 'a-line', 7) + lines(48, 58, [52, 40], 'a-line', 7) + o(112, 58, 13, 'a-1') + p('m106 58 4 5 8-9', 'a-check')],
  search: [0, r(42, 14, 54, 60, 'a-w', 3) + lines(49, 23, [40, 32, 40, 26, 36, 20]) + o(98, 46, 17, 'a-w') + o(98, 46, 17, 'a-ring') + p('m110 59 12 13', 'a-thick') + lines(90, 41, [16, 11], 'a-1', 8)],
  game: [1, r(38, 60, 84, 8, 'a-2', 1) + r(68, 22, 24, 10, 'a-1', 0) + r(64, 28, 32, 16, 'a-w', 0) + r(72, 33, 5, 6, 'a-2', 0) + r(84, 33, 5, 6, 'a-2', 0) + r(68, 44, 24, 10, 'a-1', 0) + r(68, 54, 7, 6, 'a-2', 0) + r(85, 54, 7, 6, 'a-2', 0) + r(108, 40, 9, 9, 'a-w', 0) + r(43, 36, 9, 9, 'a-w', 0)],
  design: [1, windowBox(40, 14, 80, 60) + r(46, 30, 34, 38, 'a-soft') + o(63, 45, 9, 'a-1') + r(86, 30, 12, 12, 'a-2') + r(101, 30, 12, 12, 'a-1') + r(86, 46, 12, 12, 'a-mid') + r(101, 46, 12, 12, 'a-soft') + lines(86, 63, [27], 'a-line')],
  parts: [0, windowBox(40, 14, 80, 60) + r(47, 31, 30, 11, 'a-1', 5.5) + r(83, 31, 30, 11, 'a-soft', 5.5) + r(47, 48, 30, 19, 'a-soft') + o(90, 57, 7, 'a-mid') + r(100, 52, 14, 10, 'a-2', 5)],
  chart: [2, r(40, 14, 80, 60, 'a-w', 4) + r(49, 48, 9, 18, 'a-mid', 1) + r(62, 36, 9, 30, 'a-1', 1) + r(75, 42, 9, 24, 'a-mid', 1) + r(88, 26, 9, 40, 'a-2', 1) + r(101, 32, 9, 34, 'a-1', 1)],
  route: [3, r(38, 14, 84, 60, 'a-w', 4) + p('M38 36h84M38 56h84M66 14v60M96 14v60', 'a-road') + p('M50 64V46h30V28h28', 'a-route') + o(50, 64, 5, 'a-2') + o(80, 46, 4, 'a-1') + o(108, 28, 6, 'a-2')],
  browser: [1, windowBox(36, 12, 88, 64) + r(43, 28, 36, 11, 'a-soft', 5) + r(62, 43, 54, 11, 'a-1', 5) + r(43, 58, 44, 11, 'a-soft', 5)],
  review: [0, r(40, 12, 72, 64, 'a-code', 4) + lines(48, 21, [30, 44, 24, 38, 28, 40], 'a-mid') + r(44, 35, 64, 8, 'a-hl', 1) + lines(48, 37, [24], 'a-w') + r(86, 46, 38, 22, 'a-w', 4) + p('m94 66-2 8 9-7z', 'a-w') + lines(92, 53, [26, 18], 'a-1', 7)],
  code: [2, r(36, 14, 88, 60, 'a-code', 4) + p('m62 32-13 12 13 12M98 32l13 12-13 12M85 27 75 61', 'a-codeline')],
  gauge: [3, r(40, 12, 80, 64, 'a-w', 4) + p('M56 58a24 24 0 0 1 48 0', 'a-arc') + p('m80 58 13-16', 'a-thick') + o(80, 58, 4, 'a-2') + lines(58, 67, [44], 'a-line')],
  fetch: [1, windowBox(36, 12, 52, 44) + lines(43, 29, [38, 30, 36], 'a-line') + p('M92 34h16v14m-5-5 5 5 5-5', 'a-strokew') + r(86, 54, 42, 24, 'a-w', 3) + p('M86 62h42M86 70h42M100 54v24M114 54v24', 'a-grid')],
  sheet: [2, r(38, 14, 84, 60, 'a-w', 3) + r(38, 14, 84, 12, 'a-1', 3) + r(59, 38, 21, 12, 'a-soft', 0) + p('M38 38h84M38 50h84M38 62h84M59 14v60M80 14v60M101 14v60', 'a-grid')],
  voice: [0, r(70, 14, 20, 36, 'a-1', 10) + p('M61 40a19 19 0 0 0 38 0M80 59v12M69 72h22', 'a-thick') + p('M48 32v16M40 37v6M112 32v16M120 37v6', 'a-stroke')],
  slides: [3, r(38, 14, 84, 52, 'a-w', 3) + lines(46, 23, [34, 26], 'a-1', 9, 4) + r(88, 24, 26, 32, 'a-soft') + r(46, 44, 34, 12, 'a-mid') + p('M80 66v10M66 78l14-10 14 10', 'a-strokew')],
  chat: [1, r(38, 14, 58, 28, 'a-w', 6) + p('m48 40-3 10 12-9z', 'a-w') + lines(46, 23, [40, 28], 'a-line') + r(64, 48, 58, 26, 'a-1', 6) + lines(72, 56, [40, 26], 'a-w')],
  plan: [0, r(42, 14, 76, 60, 'a-w', 4) + [24, 40, 56].map((y, i) => r(50, y, 10, 10, i < 2 ? 'a-1' : 'a-soft') + lines(66, y + 3, [[42, 30, 36][i]])).join('') + p('m52 29 2 3 4-6M52 45l2 3 4-6', 'a-check')],
  video: [2, r(38, 14, 84, 60, 'a-code', 4) + o(80, 40, 15, 'a-w') + p('m76 32 12 8-12 8z', 'a-2') + r(46, 64, 68, 3, 'a-mid', 1.5) + r(46, 64, 30, 3, 'a-w', 1.5)],
  box: [0, p('m80 14 34 16v32L80 78 46 62V30z', 'a-w') + p('m46 30 34 16 34-16M80 46v32', 'a-stroke')],
};

const BY_TASK = {
  'meeting-notes': 'voice', voice: 'voice', 'doc-writing': 'doc', 'doc-summary': 'doc', 'pdf-convert': 'doc', 'hr-docs': 'doc', resume: 'doc', recruiting: 'doc', 'sales-material': 'doc',
  translation: 'chat', email: 'write', 'customer-reply': 'chat', chatbot: 'chat', slides: 'slides', teaching: 'slides', spreadsheet: 'sheet', bookkeeping: 'sheet', 'data-analysis': 'chart', seo: 'chart',
  'web-research': 'search', learning: 'search', 'ad-copy': 'write', 'sns-post': 'write', 'planning-doc': 'plan', 'project-mgmt': 'plan', automation: 'plan', 'image-make': 'design', 'design-ui': 'design', 'website-make': 'browser', 'game-art': 'game', 'video-make': 'video',
};
// 위에서부터 먼저 맞는 것
const BY_WORD = [
  [/뉴스|브리핑/, 'news'], [/검토|리뷰/, 'review'], [/경로|배송|배정/, 'route'], [/그래프/, 'chart'], [/점검|평가|측정/, 'gauge'], [/디자인|부품 모음/, 'parts'],
  [/브라우저/, 'browser'], [/가져오/, 'fetch'], [/영상|동영상/, 'video'], [/음성|받아쓰/, 'voice'], [/엑셀|표 정리/, 'sheet'], [/PDF|문서/, 'doc'], [/코드|개발자/, 'code'],
];

/** 이 도구에 쓸 그림의 이름. 뉴스처럼 더 또렷한 낱말이 이름에 있으면 그것을 먼저 봅니다. */
export function artKind(tool) {
  const c = tool.content;
  if (/뉴스|브리핑/.test(c?.koName || '')) return 'news';
  const byTask = (tool.taskIds || []).map((id) => BY_TASK[id]).find(Boolean);
  if (byTask) return byTask;
  const text = `${c?.koName || ''} ${c?.what || ''}`;
  return BY_WORD.find(([re]) => re.test(text))?.[1] || (tool.ease === 'dev' ? 'code' : 'box');
}

/** 그림 하나. 자리를 꽉 채우고, 자리의 비율이 다르면 가운데를 잘라 씁니다. */
export function toolArt(tool) {
  const [tone, body] = ART[artKind(tool)];
  return raw(`<svg class="art art--${tone}" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${body}</svg>`);
}

export const ART_KINDS = Object.keys(ART);
