// 날짜와 숫자를 화면용 글자로 바꾸는 도우미. 날짜는 모두 한국 시간입니다.
import { kstHuman, kstHumanDate, toKstDate } from '../../pipeline/lib/kst.mjs';
import { num } from '../lib/html.mjs';

export { num };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** '2026-12-27' 또는 ISO 시각 -> 한국 날짜 'YYYY-MM-DD'. 못 읽으면 '' */
export function toDate(v) {
  if (typeof v !== 'string' || !v) return '';
  if (DATE_RE.test(v)) return v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? '' : toKstDate(v);
}

/** '+1,280' / '-12' / '0'. 숫자가 아니면 '' */
export function signed(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  return n > 0 ? `+${num(n)}` : num(n);
}

/** 큰 수를 짧게: 950 -> '950', 6900 -> '6.9천', 17300 -> '1.7만', 173012 -> '17.3만' */
export function compactNum(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  const short = (v) => (Math.floor(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
  if (n < 1000) return num(n);
  if (n < 10000) return `${short(n / 1000)}천`;
  return `${short(n / 10000)}만`;
}

/** '12월 27일'. 못 읽으면 '' */
export function humanDate(v) {
  const d = toDate(v);
  return d ? kstHumanDate(d) : '';
}

/** '12월 27일 (일) 오전 5:41'. 못 읽으면 '' */
export function humanDateTime(iso) {
  if (typeof iso !== 'string' || Number.isNaN(Date.parse(iso))) return '';
  return kstHuman(iso);
}

/** '2026.12.27'. 못 읽으면 '' */
export function dotDate(v) {
  const d = toDate(v);
  return d ? d.replace(/-/g, '.') : '';
}

/** 만든 지 며칠: 12 -> '12일', 75 -> '약 2개월', 800 -> '약 2년' */
export function ageText(days) {
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 0) return '';
  if (days < 60) return `${days}일`;
  if (days < 365) return `약 ${Math.floor(days / 30)}개월`;
  return `약 ${Math.floor(days / 365)}년`;
}
