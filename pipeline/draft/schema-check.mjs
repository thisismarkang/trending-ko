// AI 답이 약속한 모양(JSON 스키마)인지 확인하는 작은 검사기입니다.
// 우리가 쓰는 스키마 기능만 다룹니다: type, properties, required, additionalProperties:false, items, enum, anyOf.
// API의 구조화 출력은 모양을 맞춰 주지만, 파일로 받은 답(provider-file)은 그렇지 않으므로 항상 한 번 더 봅니다.

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function matchesType(v, t) {
  const actual = typeOf(v);
  return actual === t || (t === 'number' && actual === 'integer');
}

/** 어긋난 곳을 한국어 문장 배열로 돌려줍니다. 빈 배열이면 통과. */
export function checkSchema(value, schema, at = '답') {
  const errors = [];
  walk(value, schema, at, errors);
  return errors;
}

function walk(value, schema, at, errors) {
  if (errors.length >= 20 || !schema || typeof schema !== 'object') return;
  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((s) => checkSchema(value, s, at).length === 0);
    if (!ok) errors.push(`${at}: 허용된 모양 중 어느 것과도 맞지 않습니다.`);
    return;
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      errors.push(`${at}: ${types.join(' 또는 ')} 이어야 하는데 ${typeOf(value)} 입니다.`);
      return;
    }
  }
  if (Array.isArray(schema.enum)) {
    // 대소문자만 다른 값은 같은 것으로 봅니다(문서: 일부 모델은 enum 값의 대소문자를 바꿔 낼 수 있음).
    const ok = schema.enum.some((e) => e === value || (typeof e === 'string' && typeof value === 'string' && e.toLowerCase() === value.toLowerCase()));
    if (!ok) errors.push(`${at}: 정해진 값(${schema.enum.slice(0, 6).join(', ')}…) 중 하나가 아닙니다.`);
  }
  const t = typeOf(value);
  if (t === 'object' && schema.properties) {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${at}.${key}: 칸이 없습니다.`);
    }
    for (const [key, v] of Object.entries(value)) {
      if (key in schema.properties) walk(v, schema.properties[key], `${at}.${key}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${at}.${key}: 약속에 없는 칸입니다.`);
    }
  }
  if (t === 'array' && schema.items) {
    value.forEach((v, i) => walk(v, schema.items, `${at}[${i}]`, errors));
  }
}
