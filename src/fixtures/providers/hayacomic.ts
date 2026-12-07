import type { ProviderFixture } from './types.ts';

export const hayacomicFixture: ProviderFixture = {
  id: 'hayacomic',
  identifier: 'work/42',
  responses: {
    'https://hayacomic.jp/series/work%2F42': `
        <meta property="og:title" content="星の旅 | ハヤコミ" />
        <meta name="description" content="旅の記録" />
        <div data-e2e="eli" class="series-eplist-item"><a class="series-eplist-item-link" href="/episodes/202">
          <div class="series-eplist-item-fig-wrapper"><figure class="series-eplist-item-fig"><img src="/covers/202.jpg" /></figure></div>
          <div class="series-eplist-item-main">
            <h2 class="series-eplist-item-h"><span class="series-eplist-item-h-text">第2話 <b>後編</b></span></h2>
            <div class="series-eplist-item-meta"><div class="series-eplist-item-meta-date"> 2026/09/03 </div></div>
          </div></a></div>
        <div class="series-eplist-item"><a href="/news/1">お知らせ</a></div>`,
  },
  feed: {
    title: '星の旅',
    link: 'https://hayacomic.jp/series/work%2F42',
    description: '旅の記録',
    items: [
      {
        id: '202',
        title: '第2話 後編',
        url: 'https://hayacomic.jp/episodes/202',
        date: '2026/09/03',
        thumbnail: 'https://hayacomic.jp/covers/202.jpg',
      },
    ],
  },
};
