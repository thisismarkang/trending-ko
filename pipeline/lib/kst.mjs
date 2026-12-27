// 날짜는 모두 한국 시간(KST, UTC+9) 기준 'YYYY-MM-DD' 글자로 다룹니다.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 한국 시간 기준 날짜 'YYYY-MM-DD' */
export function kstDate(d = new Date()) {
  return new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 한국 시간 기준 ISO 글자 '2026-12-27T05:41:12+09:00' */
export function kstIso(d = new Date()) {
  return new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 19) + '+09:00';
}

/** 'YYYY-MM-DD'에 n일을 더한 날짜 (n은 음수 가능) */
export function addDays(dateStr, n) {
  const t = Date.parse(dateStr + 'T00:00:00Z') + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** b - a (일 단위). 둘 다 'YYYY-MM-DD' */
export function diffDays(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

/** UTC 시각(ISO 또는 초 단위 숫자)을 한국 날짜로 */
export function toKstDate(v) {
  const d = typeof v === 'number' ? new Date(v * 1000) : new Date(v);
  return kstDate(d);
}

/** 화면용: '12월 27일 (일) 오전 5:41' */
export function kstHuman(iso) {
  const d = new Date(iso);
  const k = new Date(d.getTime() + KST_OFFSET_MS);
  const wd = ['일', '월', '화', '수', '목', '금', '토'][k.getUTCDay()];
  const h = k.getUTCHours();
  const m = String(k.getUTCMinutes()).padStart(2, '0');
  const ap = h < 12 ? '오전' : '오후';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${k.getUTCMonth() + 1}월 ${k.getUTCDate()}일 (${wd}) ${ap} ${h12}:${m}`;
}

/** 화면용: '12월 27일' */
export function kstHumanDate(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m}월 ${d}일`;
}
