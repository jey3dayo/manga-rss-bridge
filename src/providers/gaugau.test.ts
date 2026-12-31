import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => {
      throw new Error('Network disabled: install an explicit response fixture');
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const pageUrl = 'https://gaugau.futabanet.jp/list/work/42/episodes';

const page = (blocks: string[]): string => `
  <meta property="og:title" content="星の旅｜がうがうモンスター＋" />
  <meta content="説明" name="description" />
  ${blocks.join('\n')}`;

const feedWith = async (blocks: string[]) => {
  mockResponses({ [pageUrl]: page(blocks) });
  return successfulFeed('gaugau', '42');
};

describe('gaugau episode parsing', () => {
  it('excludes app-only blocks whatever the anchor shape', async () => {
    const feed = await feedWith([
      '<div class="episode__grid"><a class="btn" href="https://gaugau.futabanet.jp/list/app"><div class="episode__num">第9話</div></a></div>',
      '<div class="episode__grid"><a href="https://gaugau.futabanet.jp/list/app/"><div class="episode__num">第8話</div></a></div>',
      '<div class="episode__grid"><A HREF="https://gaugau.futabanet.jp/list/app"><div class="episode__num">第7話</div></A></div>',
      '<div class="episode__grid"><div class="episode__num">第1話</div><div class="episode__title">始まり</div></div>',
    ]);

    expect(feed.items.map((item) => item.title)).toEqual(['第1話 始まり']);
  });

  it('reads number and title from divs with attributes and extra classes', async () => {
    const feed = await feedWith([
      '<div class="episode__grid"><div data-kind="ep" class="episode__num">第11話</div><div data-kind="t" class="episode__title">あ</div></div>',
      '<div class="episode__grid"><div class="sub episode__num">第12話</div><div class="sub episode__title">い</div></div>',
      '<div class="episode__grid"><div class="episode__num sub">第13話</div><div class="episode__title sub">う</div></div>',
      '<div class="episode__grid"><div class="episode__num" data-x="1">第14話</div><div class="episode__title" data-x="1">え</div></div>',
      '<div class="episode__grid"><DIV CLASS="episode__num">第15話</DIV><DIV CLASS="episode__title">お</DIV></div>',
    ]);

    expect(feed.items.map((item) => item.title)).toEqual([
      '第11話 あ',
      '第12話 い',
      '第13話 う',
      '第14話 え',
      '第15話 お',
    ]);
  });

  it('accepts only real slash or Japanese dates', async () => {
    const feed = await feedWith([
      '<div class="episode__grid"><div class="episode__num">第21話</div><time>2026/12/25</time></div>',
      '<div class="episode__grid"><div class="episode__num">第22話</div><time>2026.12.25</time></div>',
      '<div class="episode__grid"><div class="episode__num">第23話</div><time>2026/12.25</time></div>',
      '<div class="episode__grid"><div class="episode__num">第24話</div><time>2026/ab/25</time></div>',
      '<div class="episode__grid"><div class="episode__num">第25話</div><time>2026/12/xy</time></div>',
      '<div class="episode__grid"><div class="episode__num">第26話</div><time>あいうえ/12/25</time></div>',
    ]);

    expect(feed.items.map((item) => item.date)).toEqual([
      '2026/12/25',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('reads thumbnails from img tags with attributes or uppercase', async () => {
    const feed = await feedWith([
      '<div class="episode__grid"><div class="episode__num">第31話</div><img alt="cover" src="/covers/301.jpg" /></div>',
      '<div class="episode__grid"><div class="episode__num">第32話</div><IMG SRC="/covers/302.jpg" /></div>',
    ]);

    expect(feed.items.map((item) => item.thumbnail)).toEqual([
      'https://gaugau.futabanet.jp/covers/301.jpg',
      'https://gaugau.futabanet.jp/covers/302.jpg',
    ]);
  });

  it('uses a positional number when the num div is missing and drops episodes with no usable id', async () => {
    const feed = await feedWith([
      '<div class="episode__grid"><div class="episode__title">単独</div></div>',
      '<div class="episode__grid"><div class="episode__num">★</div></div>',
      '<div class="episode__grid"><div class="episode__num"></div><div class="episode__title">無題</div></div>',
      '<div class="episode__grid"><div class="episode__num">★</div></div>',
    ]);

    expect(feed.items.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: 'episode-episode-1-単独', title: 'episode 1 単独' },
      { id: 'episode-無題', title: '無題' },
    ]);
  });

  it('keeps derived ids from colliding when titles clean to the same fragment', async () => {
    const feed = await feedWith([
      '<div class="episode__grid"><div class="episode__num">第1話</div><div class="episode__title">a b</div></div>',
      '<div class="episode__grid"><div class="episode__num">第1話</div><div class="episode__title">a-b</div></div>',
    ]);

    expect(feed.items.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: 'episode-第1話-a-b', title: '第1話 a b' },
      { id: 'episode-第1話-a-b-2', title: '第1話 a-b' },
    ]);
  });

  it('collapses separator runs in generated ids', async () => {
    const feed = await feedWith([
      '<div class="episode__grid"><div class="episode__num">第41話</div><div class="episode__title">（前編）</div></div>',
    ]);

    expect(feed.items[0]?.id).toBe('episode-第41話-前編');
    expect(feed.items[0]?.title).toBe('第41話 （前編）');
  });
});
