import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const seriesUrl = 'https://rookie.shonenjump.com/series/42';

const titlesFor = async (episodeMarkup: string): Promise<string[]> => {
  mockResponses({
    [seriesUrl]: `<li class="episode-wrapper"><a class="episode-content" href="/series/42/202">${episodeMarkup}</a></li>`,
  });
  return (await successfulFeed('jump-rookie', '42')).items.map((item) => item.title);
};

describe('jump-rookie episode titles', () => {
  it.each([
    ['with an episode-title span', '<span class="episode-title">第2話 &amp;#65;</span>'],
    ['from the whole block when the span is missing', '第2話 &amp;#65;'],
  ])('decodes once %s', async (_name, markup) => {
    expect(await titlesFor(markup)).toEqual(['第2話 &#65;']);
  });

  it.each([
    [
      'with an episode-title span',
      '<span class="episode-title">第2話 &#65;&nbsp;<b>後編</b></span>',
    ],
    ['from the whole block when the span is missing', '第2話 &#65;&nbsp;<b>後編</b>'],
  ])('decodes numeric references and tags %s', async (_name, markup) => {
    expect(await titlesFor(markup)).toEqual(['第2話 A 後編']);
  });
});
