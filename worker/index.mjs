// Cloudflare 에서 도는 코드의 입구. /api/ 만 이 코드가 받고, 나머지는 만들어 둔 파일(dist/)을 그대로 보냅니다.
// 아직 연결하지 않았습니다. 켜는 순서는 docs/처음설정.md 의 "나중에: 의견 기능 켜기"에 있습니다.
import { handleApi } from './voices.mjs';

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/api/')) return handleApi(req, env);
    return env.ASSETS.fetch(req);
  },
};
