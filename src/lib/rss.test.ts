import { describe, expect, it } from 'vite-plus/test';
import { escapedRssFeedFixture } from '../fixtures/rss.ts';
import { renderRss } from './rss.ts';

const dateItem = (id: string, title: string, date: string) => ({
  id,
  title,
  url: `https://example.com/${id}`,
  date,
});

const renderDates = (...items: ReturnType<typeof dateItem>[]) =>
  renderRss(
    { title: 'Date Test', link: 'https://example.com/dates', description: 'dates', items },
    'provider',
    'work',
    'Site',
  );

describe('renderRss', () => {
  it('renders escaped RSS items', () => {
    const rss = renderRss(escapedRssFeedFixture, 'provider', 'work', 'Site');
    expect(rss).toContain('<title>A &amp; B - Site</title>');
    expect(rss).toContain('<title>A &amp; B - 第1話 &lt;start&gt;</title>');
    expect(rss).toContain('<guid isPermaLink="false">provider:work:1</guid>');
    expect(rss).toContain('<pubDate>Mon, 22 Jun 2026 00:00:00 GMT</pubDate>');
  });

  it('renders thumbnail HTML as escaped description text', () => {
    const rss = renderRss(
      {
        ...escapedRssFeedFixture,
        items: [
          {
            id: 'thumb',
            title: 'thumbnail',
            url: 'https://example.com/thumb',
            thumbnail: 'https://example.com/thumb?a=1&b=2',
          },
        ],
      },
      'provider',
      'work',
      'Site',
    );

    expect(rss).toContain(
      '<description>&lt;img src=&quot;https://example.com/thumb?a=1&amp;b=2&quot; alt=&quot;&quot;/&gt;&lt;br/&gt;desc &lt;tag&gt;</description>',
    );
  });

  it('renders valid slash and Japanese dates without normalizing invalid dates', () => {
    const rss = renderDates(
      dateItem('slash-valid', 'slash valid', '2026/06/22'),
      dateItem('japanese-valid', 'japanese valid', '2026年6月22日'),
      dateItem('slash-invalid', 'slash invalid', '2026/13/40'),
      dateItem('japanese-invalid', 'japanese invalid', '2026年2月30日'),
    );

    expect(rss.match(/<pubDate>Mon, 22 Jun 2026 00:00:00 GMT<\/pubDate>/g)).toHaveLength(2);
    expect(rss).not.toContain('Tue, 09 Feb 2027');
    expect(rss).not.toContain('Mon, 02 Mar 2026');
  });

  it('does not normalize dates that roll over only partially or shift era', () => {
    const rss = renderDates(
      dateItem('month-overflow', 'month overflow', '2026/13/15'),
      dateItem('era-year', 'era year', '0099/06/15'),
    );

    expect(rss).not.toContain('<pubDate>');
    expect(rss).not.toContain('Fri, 15 Jan 2027');
    expect(rss).not.toContain('Tue, 15 Jun 1999');
  });

  it('does not accept dates with extra characters around slash or Japanese formats', () => {
    const rss = renderDates(
      dateItem('slash-prefix', 'slash prefix', 'x2026/06/22'),
      dateItem('slash-suffix', 'slash suffix', '2026/06/22x'),
      dateItem('japanese-prefix', 'japanese prefix', 'x2026年6月22日'),
      dateItem('japanese-suffix', 'japanese suffix', '2026年6月22日x'),
    );

    expect(rss).not.toContain('<pubDate>');
  });

  it('renders Japanese dates with two-digit months', () => {
    const rss = renderDates(dateItem('japanese-december', 'japanese december', '2026年12月25日'));

    expect(rss).toContain('<pubDate>Fri, 25 Dec 2026 00:00:00 GMT</pubDate>');
  });

  it('omits pubDate for unparseable dates instead of rendering Invalid Date', () => {
    const rss = renderDates(dateItem('garbage', 'garbage', 'not-a-date'));

    expect(rss).not.toContain('Invalid Date');
    expect(rss).not.toContain('<pubDate>');
  });

  it('renders items without a date without a pubDate line or blank line', () => {
    const rss = renderRss(
      {
        title: 'Feed',
        link: 'https://example.com/feed',
        description: 'desc',
        items: [
          {
            id: '1',
            title: 'No Date',
            url: 'https://example.com/1',
          },
        ],
      },
      'provider',
      'work',
      'Site',
    );

    expect(rss).toContain(
      [
        '    <item>',
        '      <title>Feed - No Date</title>',
        '      <link>https://example.com/1</link>',
        '      <guid isPermaLink="false">provider:work:1</guid>',
        '      <description>desc</description>',
        '    </item>',
      ].join('\n'),
    );
    expect(rss).not.toContain('<pubDate>');
  });
});
