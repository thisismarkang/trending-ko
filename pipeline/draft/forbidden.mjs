// AI가 쓴 설명에 나오면 안 되는 말(계약 0절 5번, 6절 5번).
// 이 사이트는 "안전하다", "검증됐다", "보장한다", "공식이다" 같은 판단을 하지 않고 사실만 적습니다.
// 번역문(설명서 원문을 옮긴 글)에는 적용하지 않습니다. 원저작자의 말을 그대로 옮긴 부록이기 때문입니다.

export const FORBIDDEN = [
  { id: 'safe', label: '안전', pattern: /안전|안심/, why: '안전하다는 판단을 하지 않습니다.' },
  { id: 'verified', label: '검증된', pattern: /검증\s*(?:된|됨|되[었어]|받|완료|필|을\s*(?:받|거|마))|공인/, why: '검증됐다는 판단을 하지 않습니다.' },
  { id: 'guarantee', label: '보장·보증', pattern: /보장|보증/, why: '무엇도 보장하지 않습니다.' },
  { id: 'official', label: '공식', pattern: /(?<!비)공식/, why: '이 사이트는 비공식이며, 공식이라는 말을 쓰지 않습니다.' },
  { id: 'always', label: '무조건·반드시 된다', pattern: /무조건|절대(?:로|적)|백\s*퍼센트|100\s*(?:%|퍼센트|프로)/, why: '과장하지 않습니다.' },
  { id: 'best', label: '최고의', pattern: /최고|최강|최상의|완벽|유일한|압도적|혁신적|획기적|놀라운/, why: '과장하지 않습니다.' },
  { id: 'recommend', label: '추천 보증', pattern: /강력\s*추천|강추|추천\s*(?:합니다|드립니다|해요|드려요|할\s*만)/, why: '추천을 보증하지 않습니다.' },
  { id: 'trust', label: '믿을 수 있는', pattern: /믿을\s*수\s*있|신뢰할\s*수\s*있|믿고\s*(?:쓸|써)|신뢰성\s*높/, why: '믿어도 된다는 판단을 하지 않습니다.' },
  { id: 'no-risk', label: '위험 없음', pattern: /위험(?:이|은|하지)?\s*(?:없|않)|문제\s*없|걱정\s*(?:없|마)|(?:바이러스|악성\s*코드)(?:가|는|이)?\s*없|무해/, why: '위험이 없다는 판단을 하지 않습니다.' },
  { id: 'en-claims', label: '영어 판단어', pattern: /\b(?:safe(?:ly|ty)?|verified|guaranteed?|official(?:ly)?|trusted|trustworthy|risk[- ]free|100\s*%\s*safe|certified|endorsed)\b/i, why: '안전·검증·공식 같은 판단을 영어로도 쓰지 않습니다.' },
];

/** 글에서 금지어를 찾습니다. 돌려주는 값: [{ id, label, match, why }] */
export function findForbidden(text) {
  const t = String(text ?? '');
  const hits = [];
  for (const f of FORBIDDEN) {
    const m = f.pattern.exec(t);
    if (m) hits.push({ id: f.id, label: f.label, match: m[0], why: f.why });
  }
  return hits;
}

/** 지시문에 넣을 금지어 안내 한 줄 */
export const FORBIDDEN_HINT =
  '안전·안심, 검증된·공인, 보장·보증, 공식(“비공식”은 됨), 무조건·절대로·100%, 최고·최강·완벽·혁신적·놀라운, 추천합니다·강추, 믿을 수 있는, 위험 없는·문제없는';
