// 시험용: 첫 화면 + 부품을 쓰는 화면 몇 개(다른 화면 담당이 쓰는 방식 그대로).
import { page } from '../../lib/layout.mjs';
import { html, toolCard, toolRow, adSlot, sectionTitle } from '../../components/index.mjs';
import { pages as homePages } from '../../pages/home.mjs';

export function pages(ctx) {
  const out = [...homePages(ctx)];
  for (const tool of ctx.tools.values()) {
    out.push({
      path: tool.path,
      indexable: tool.indexable,
      lastmod: tool.lastmod,
      html: page({
        ctx,
        title: tool.name,
        description: tool.content?.what || '',
        path: tool.path,
        indexable: tool.indexable,
        main: html`${sectionTitle('도구', { level: 2 })}${toolCard(tool, { ctx, headingLevel: 2 })}<ul class="list">${toolRow(tool, { ctx })}</ul>${adSlot('detail-bottom', { ctx, indexable: tool.indexable })}`,
      }),
    });
  }
  out.push({ path: '/note.txt', html: 'plain text', indexable: false, lastmod: '' });
  return out;
}
