import { describe, expect, it } from 'vitest';
import { extractBlocksByClass, extractMetaContent, extractTitle, stripTags } from './html.ts';

describe('stripTags', () => {
  it('removes script contents, not just the tags', () => {
    expect(stripTags('<p>本文</p><script>var secret = 1;</script>')).toBe('本文');
    expect(stripTags('<script>alert(1)</script>ok')).toBe('ok');
  });
});

describe('extractMetaContent', () => {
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
  it('returns complete blocks including closing tags', () => {
    const html = '<div class="episode__grid">x</div><div class="episode__grid">y</div>';
    expect(extractBlocksByClass(html, 'episode__grid')).toEqual([
      '<div class="episode__grid">x</div>',
      '<div class="episode__grid">y</div>',
    ]);
  });
});
