import { describe, expect, it } from 'vitest';
import { mangaOnePageMetadataSchema } from './manga-one.ts';

describe('mangaOnePageMetadataSchema', () => {
  it('requires the title id', () => {
    expect(mangaOnePageMetadataSchema.safeParse({ title: '星の旅' }).success).toBe(false);
  });

  it('rejects a title id that is not a number', () => {
    expect(mangaOnePageMetadataSchema.safeParse({ titleId: '42' }).success).toBe(false);
  });

  it('accepts a title id without any page metadata', () => {
    expect(mangaOnePageMetadataSchema.safeParse({ titleId: 42 }).success).toBe(true);
  });
});
