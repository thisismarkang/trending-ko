// 시험용: layout 을 쓰지 않아 검색 차단 표시(noindex)가 빠진 화면.
export function pages() {
  return [{ path: '/', html: '<!doctype html><html lang="ko"><head><title>x</title></head><body>표시 없음</body></html>', indexable: false, lastmod: '' }];
}
