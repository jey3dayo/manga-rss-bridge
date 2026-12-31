import { describe, expect, it } from 'vite-plus/test';
import {
  decodeHtml,
  extractBlocksByClass,
  extractMetaContent,
  extractTitle,
  stripTags,
} from './html.ts';

describe('decodeHtml', () => {
  it('keeps decoding the named references it already supported', () => {
    expect(decodeHtml('&lt;b&gt; &quot;a&quot; &#39;b&#39; &apos;c&apos; &amp;')).toBe(
      "<b> \"a\" 'b' 'c' &",
    );
  });

  it.each([
    ['decimal', '&#65;&#12354;', 'Aあ'],
    ['decimal outside the BMP', '&#128512;', '😀'],
    ['lowercase hexadecimal', '&#x41;&#x3042;', 'Aあ'],
    ['uppercase hexadecimal', '&#X1F600;&#x3A9;', '😀Ω'],
    ['leading zeros', '&#0000065;', 'A'],
    ['tab and newline', 'a&#9;b&#10;c', 'a\tb\nc'],
  ])('decodes %s numeric references', (_name, input, expected) => {
    expect(decodeHtml(input)).toBe(expected);
  });

  it('decodes &nbsp; to a no-break space', () => {
    expect(decodeHtml('第1話&nbsp;前編')).toBe('第1話\u00a0前編');
  });

  it.each([
    ['null', '&#0;'],
    ['a C0 control character', '&#1;&#x1F;'],
    ['a surrogate', '&#xD800;&#55357;'],
    ['a noncharacter that XML forbids', '&#xFFFE;&#xFFFF;'],
    ['a code point above U+10FFFF', '&#1114112;&#x110000;'],
    ['an overlong number', '&#99999999999;&#x1234567;'],
    ['more digits than allowed for a valid decimal number', '&#00000065;'],
    ['more digits than allowed for a valid hexadecimal number', '&#x0000041;'],
    ['a missing semicolon', '&#65 &#x41'],
    ['no digits', '&#;&#x;'],
    ['non-hexadecimal digits', '&#xZZ;'],
    ['an unknown name', '&unknown;'],
  ])('leaves %s untouched instead of throwing', (_name, input) => {
    expect(decodeHtml(input)).toBe(input);
  });

  it('does not decode an escaped reference twice', () => {
    expect(decodeHtml('&amp;#65; &amp;lt; &amp;nbsp;')).toBe('&#65; &lt; &nbsp;');
  });

  it('decodes numeric references in titles and meta content', () => {
    expect(extractTitle('<title>星&#12398;旅&nbsp;&#x7b2c;1話</title>')).toBe('星の旅 第1話');
    expect(
      extractMetaContent('<meta property="og:title" content="夜&#x7A7A;&#12398;旅" />', 'og:title'),
    ).toBe('夜空の旅');
  });
});

describe('stripTags', () => {
  it('removes script contents, not just the tags', () => {
    expect(stripTags('<p>本文</p><script>var secret = 1;</script>')).toBe('本文');
    expect(stripTags('<script>alert(1)</script>ok')).toBe('ok');
  });
});

describe('extractMetaContent', () => {
  it('reads content before the property attribute', () => {
    expect(extractMetaContent('<meta content="星の旅" property="og:title">', 'og:title')).toBe(
      '星の旅',
    );
  });

  it('trims surrounding whitespace in the content value', () => {
    expect(
      extractMetaContent('<meta name="description" content="  夜空の旅  " />', 'description'),
    ).toBe('夜空の旅');
  });

  it('escapes every special character in the key', () => {
    const html = '<meta name="a.bxc" content="wrong" /><meta name="a.b.c" content="right" />';
    expect(extractMetaContent(html, 'a.b.c')).toBe('right');
  });
});

describe('extractTitle', () => {
  it('reads titles with attributes and uppercase tags', () => {
    expect(extractTitle('<head><title data-x="1">星の旅</title></head>')).toBe('星の旅');
    expect(extractTitle('<head><TITLE>星の旅</TITLE></head>')).toBe('星の旅');
  });
});

describe('extractBlocksByClass', () => {
  it('includes the content after a nested div and skips an unclosed block', () => {
    const block = '<div class="episode"><div>第1話</div>後編</div>';
    const incomplete = '<div class="episode"><div>第2話</div>';
    expect(extractBlocksByClass(block + incomplete, 'episode')).toEqual([block]);
  });

  it('returns complete blocks including closing tags', () => {
    const html = '<div class="episode__grid">x</div><div class="episode__grid">y</div>';
    expect(extractBlocksByClass(html, 'episode__grid')).toEqual([
      '<div class="episode__grid">x</div>',
      '<div class="episode__grid">y</div>',
    ]);
  });
});
