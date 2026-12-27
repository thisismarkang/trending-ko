// 의견 글을 받기 전에 보는 규칙(worker/words.mjs) 시험. 규칙마다 걸려야 하는 글과 걸리면 안 되는 글을 함께 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkVoice, cleanText, cleanLine, flagsOf, lengthOf } from './words.mjs';

const check = (body, nick = '') => checkVoice({ kind: 'howto', nick, body });
const codeOf = (body, nick) => {
  const r = check(body, nick);
  return r.ok ? '' : r.code;
};

test('말머리·길이: 정한 것만 받고, 그림 글자도 한 글자로 셉니다', () => {
  assert.equal(checkVoice({ kind: 'review', body: '글자 수는 충분한 글입니다.' }).code, 'kind');
  assert.equal(checkVoice(null).code, 'kind');
  assert.equal(codeOf('아홉글자짜리글임'), 'short');
  assert.equal(codeOf('열 글자가 되는 글'), '');
  assert.equal(codeOf('가'.repeat(500)), '');
  const long = check('가'.repeat(501));
  assert.equal(long.code, 'long');
  assert.match(long.message, /500자까지입니다\. 지금 501자/);
  assert.equal(codeOf('🚀'.repeat(500)), '', '그림 글자 500개는 500자');
  assert.equal(codeOf('글자 수는 충분한 글입니다.', '가'.repeat(12)), '');
  assert.equal(codeOf('글자 수는 충분한 글입니다.', '가'.repeat(13)), 'nick');
  for (const body of [undefined, null, 5, {}, ['가'.repeat(20)]]) assert.equal(checkVoice({ kind: 'ask', body }).code, 'short');
});

test('인터넷 주소: 여러 모양을 막습니다', () => {
  for (const s of [
    '자세한 것은 https://example.com/a 를 보세요',
    '자세한 것은 http : //example 를 보세요',
    '여기 www.example.co.kr 에 있습니다',
    '제 블로그 example.com에 적었습니다',
    '제 블로그 my-blog.tistory.com/12 입니다',
    '단축 주소 bit.ly/abc 로 오세요',
    '전각으로 쓴 ｗｗｗ．ｅｘａｍｐｌｅ．ｃｏｍ 주소',
    '점을 말로 쓴 example 점 com 주소',
    '괄호로 쓴 example (dot) com 주소',
    '한글 주소는 도구나라.한국 입니다',
    '보이지 않는 글자를 섞은 exam\u200Bple.com 주소',
    'claude.ai 에 들어가서 누릅니다',
  ]) {
    assert.equal(codeOf(s), 'url', s);
  }
});

test('인터넷 주소: 파일 이름과 도구 이름은 막지 않습니다', () => {
  for (const s of [
    'README.md 파일을 먼저 읽어 보세요',
    'Node.js 를 먼저 깔아야 했습니다',
    'install.sh 파일은 열지 않았습니다',
    'app.py 와 config.yaml 을 같은 폴더에 둡니다',
    'socket.io 와 asp.net 이야기가 나옵니다',
    '버전 1.2.3 에서 됐습니다. 그 아래는 안 됩니다.',
    '설치했습니다. 그다음에 껐다 켰습니다.',
    '2026.12.27 기준으로 됩니다. 3.5초 걸립니다.',
    'e.g. 이런 글도 됩니다 i.e. 괜찮습니다',
  ]) {
    assert.equal(codeOf(s), '', s);
  }
});

test('연락처와 번호: 메일, 전화, 주민등록번호, 카드, 계좌 모양을 막습니다', () => {
  for (const s of [
    '메일은 someone@example.com 으로 주세요',
    '메일은 someone (at) example.co.kr 입니다',
    '전화는 010-1234-5678 입니다',
    '전화는 01012345678 입니다',
    '전화는 +82 10 1234 5678 입니다',
    '사무실은 02-123-4567 입니다',
    '사무실은 031) 1234-5678 입니다',
    '대표 번호는 1588-1234 입니다',
    '번호 901231-1234567 이 나옵니다',
    '카드는 1234-5678-9012-3456 입니다',
    '카드는 1234 5678 9012 3456 입니다',
    '입금은 110-234-567890 으로 합니다',
    '국민은행 12345678901234 로 보내세요',
    '전각 번호 ０１０－１２３４－５６７８ 입니다',
  ]) {
    assert.equal(codeOf(s), 'contact', s);
  }
  for (const s of [
    '2026-12-27 에 해 봤고 잘 됐습니다',
    '1920x1080 화면에서 봤습니다',
    '1990-2024 자료로 해 봤습니다',
    '파일 3000개를 10분 만에 옮겼습니다',
    '버전 0.12.3-4567 에서 됐습니다',
    'localhost:3000 을 열면 됩니다',
    '@태그 를 붙이면 됩니다 정말로',
  ]) {
    assert.equal(codeOf(s), '', s);
  }
});

test('채팅방으로 부르는 글은 막고, 그 이름을 다루는 글은 막지 않습니다', () => {
  for (const s of [
    '궁금하면 오픈채팅으로 오세요 환영합니다',
    '오픈카톡 방 검색해서 들어오세요',
    '텔레그램으로 연락 주시면 알려 드립니다',
    '텔레 @helper 로 말 걸어 주세요',
    '카톡 아이디 helper 로 추가하세요',
    '디스코드로 문의 주시면 됩니다',
  ]) {
    assert.equal(codeOf(s), 'invite', s);
  }
  for (const s of ['텔레그램 봇을 만드는 도구였습니다', '카카오톡 대화를 정리하는 데 썼습니다', '디스코드 알림을 켜는 도구입니다', '오픈채팅 기록을 정리할 때 좋았습니다']) {
    assert.equal(codeOf(s), '', s);
  }
});

test('별명: 운영자나 회사를 흉내 낸 것은 막습니다', () => {
  const body = '글자 수는 충분한 글입니다.';
  for (const nick of ['운영자', '운 영 자', '★관리자★', 'Admin', 'ａｄｍｉｎ', 'Anthropic', '클로드 공식', 'OpenAI팀', '구글']) assert.equal(codeOf(body, nick), 'nick', nick);
  for (const nick of ['', '총무 3년차', '엑셀초보', '김밥', '  빈칸  ']) assert.equal(codeOf(body, nick), '', nick);
  assert.equal(codeOf(body, 'a@b.com'), 'contact');
  assert.equal(codeOf(body, 'abc.com'), 'url');
  assert.equal(check(body, '  빈칸 \n 별명 ').nick, '빈칸 별명', '별명은 한 줄로 다듬습니다');
});

test('금지어: 띄어쓰기나 기호를 섞어도 막고, 비슷한 보통 말은 막지 않습니다', () => {
  for (const s of ['온라인 카지노 추천합니다 정말', '카 지 노 추천합니다 정말로요', '바.카.라 추천합니다 정말로요', '이거 만든 놈은 개새끼 입니다', '씨 발 이게 뭐야 정말로 진짜', 'Motherfucker 라고 적은 글입니다']) {
    assert.equal(codeOf(s), 'word', s);
  }
  for (const s of ['손글씨 발표 자료를 만들 때 썼습니다', '질병 신고 양식을 정리했습니다', '조건만 남기고 다 지웠습니다', '시발점이 된 도구라고 합니다', '파워 볼륨 조절은 안 됩니다', '리딩 방법을 알려 주는 도구입니다', '새끼손가락으로 눌러도 됩니다', '분야 동시에 보는 기능이 있습니다']) {
    assert.equal(codeOf(s), '', s);
  }
});

test('도구가 나쁘다는 글도 받습니다', () => {
  for (const s of ['설치가 너무 어렵고 저한테는 쓸모가 없었습니다', '유료로 바뀌어서 지웠습니다. 돈값을 못 합니다.']) assert.equal(codeOf(s), '', s);
});

test('표시만 하는 것: 명령, 회사 자료, 사람 이름', () => {
  assert.deepEqual(flagsOf('검은 창에 npx some-tool 이라고 치면 됩니다'), ['command']);
  assert.deepEqual(flagsOf('pip install some-tool 로 깔았습니다'), ['command']);
  assert.deepEqual(flagsOf('받은 것을 | sh 로 넘기라고 합니다'), ['command']);
  assert.deepEqual(flagsOf('우리 회사 급여 표를 올려 봤습니다'), ['private']);
  assert.deepEqual(flagsOf('홍길동 과장이 알려 준 방법입니다'), ['person']);
  assert.deepEqual(flagsOf('메뉴에서 설정을 누르면 됩니다'), []);
  const r = check('curl example 을 치고 우리 회사 문서를 넣었습니다');
  assert.equal(r.ok, true, '표시만 하고 거절하지 않습니다');
  assert.deepEqual(r.flags, ['command', 'private']);
});

test('글 다듬기: 보이지 않는 글자와 제어 글자를 빼고 빈 줄을 줄입니다', () => {
  assert.equal(cleanText('가\u200B나\u202E다\u0000\r\n\r\n\r\n\r\n라  \n마'), '가나다\n\n라\n마');
  assert.equal(cleanText('설정\u{E0061}\u{E007F}에서\u{E0100} 켭니다'), '설정에서 켭니다', '글 속에 숨긴 글(태그 글자)도 뺍니다');
  assert.equal(check('exam\u{E0061}ple.com 에 있습니다 정말').code, 'url');
  assert.equal(cleanText(5), '');
  assert.equal(cleanLine(' 가\n 나 '), '가 나');
  assert.equal(lengthOf('👍🏽'), 2, '저장소의 length 와 같은 방식으로 셉니다');
  // 태그 모양은 지우지 않습니다. 화면에서 글자로만 넣기 때문입니다.
  assert.equal(check('<script>alert(1)</script> 라는 글').body, '<script>alert(1)</script> 라는 글');
});
