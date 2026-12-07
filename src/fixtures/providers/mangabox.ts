import type { ProviderFixture } from './types.ts';

export const mangaboxFixture: ProviderFixture = {
  id: 'mangabox',
  identifier: 'work/42',
  responses: {
    'https://www.mangabox.me/reader/work%2F42/episodes/all/': `
        <title>星の旅のエピソード一覧 | 無料漫画・試し読みはマンガボックス</title>
        <meta property="og:title" content="星の旅" /><meta name="description" content="旅の記録" />
        <li class="_episodes__item_o9cay_77"><a href="/reader/42/episodes/202/" class="_episodes__content_o9cay_83 _episode_o9cay_73">
          <img src="https://image-c.cdn.mangabox.me/covers/202.png" alt class="_episode__thumbnail_o9cay_111">
          <div class="_episode__info_o9cay_121 _text_o9cay_125"><p class="_volume_o9cay_134">第2話 <b>後編</b></p></div>
          <!--[--><span class="_rentalLabel_ily7d_1 _rentalLabel--free_ily7d_12">毎日¥0</span><!--]--></a></li>
        <li class="_episodes__item_o9cay_77"><a href="/reader/42/episodes/203/" class="_episodes__content_o9cay_83 _episode_o9cay_73">
          <div class="_episode__info_o9cay_121 _text_o9cay_125"><p class="_volume_o9cay_134">第3話</p></div></a></li>
        <li class="_episodes__item_o9cay_77"><a href="/news/1/">お知らせ</a></li>`,
  },
  feed: {
    title: '星の旅',
    link: 'https://www.mangabox.me/reader/work%2F42/episodes/all/',
    description: '旅の記録',
    items: [
      {
        id: '202',
        title: '第2話 後編',
        url: 'https://www.mangabox.me/reader/42/episodes/202/',
        thumbnail: 'https://image-c.cdn.mangabox.me/covers/202.png',
      },
      { id: '203', title: '第3話', url: 'https://www.mangabox.me/reader/42/episodes/203/' },
    ],
  },
};
