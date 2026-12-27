// 유명 회사·제품 이름과, 그 회사의 GitHub 계정으로 이 사이트가 확인해 둔 목록입니다.
// "이름에 'claude'가 들어 있습니다. 만든 계정은 ○○이고, 이 사이트가 확인해 둔 Anthropic 계정(anthropics)이 아닙니다."
// 같은 확인할 점을 만들 때만 씁니다.
// 좋다 나쁘다를 가리는 표가 아닙니다. 이름에 든 낱말과 만든 계정이라는 두 가지 사실만 적기 위한 표입니다.
//
// 지키는 것:
// - 낱말(words)에는 흔한 보통 낱말과 겹치는 것을 넣지 않습니다. 예: 'meta' 는 metadata, meta-learning 과 겹쳐서 뺐습니다.
// - 계정(accounts)에는 그 회사 것이 확실한 계정만 소문자로 적습니다. 확실하지 않으면 넣지 않습니다.
//   목록에 없는 계정이 그 회사 것일 수도 있으므로, 문구는 "그 회사가 아니다"라고 하지 않고
//   "이 사이트가 확인해 둔 계정이 아니다"라고만 적습니다.

/**
 * words[].josa: 낱말 뒤에 붙일 조사('이' 또는 '가'). 영어 낱말이라 소리에 맞춰 미리 적어 둡니다.
 */
export const BRANDS = [
  {
    company: 'Anthropic',
    words: [
      { word: 'claude', josa: '가' },
      { word: 'anthropic', josa: '이' },
    ],
    accounts: ['anthropics'],
  },
  {
    company: 'OpenAI',
    words: [
      { word: 'openai', josa: '가' },
      { word: 'chatgpt', josa: '가' },
    ],
    accounts: ['openai'],
  },
  {
    company: 'Google',
    words: [
      { word: 'gemini', josa: '가' },
      { word: 'google', josa: '이' },
    ],
    accounts: ['google', 'google-gemini', 'google-deepmind', 'googleapis'],
  },
  {
    company: 'Microsoft',
    words: [{ word: 'microsoft', josa: '가' }],
    accounts: ['microsoft', 'azure'],
  },
  {
    company: 'Meta',
    words: [{ word: 'facebook', josa: '이' }],
    accounts: ['facebook', 'facebookresearch', 'meta-llama'],
  },
];
