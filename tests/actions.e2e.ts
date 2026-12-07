import { expect, test } from 'acdev/test';

test('AI actions save, find and read durable notes without changing attachments or system tiddlers', async ({ app, acde }) => {
  if (!app) throw new Error('TiddlyWiki did not open');
  const title = `Dopame AI 知识 / [链接] ${Date.now()}`;
  const content = 'AI 记录的知识。正文独特词。\n\n[[关联条目]]';
  const tag = 'AI 知识';
  const saved = await acde.action('tiddlywiki', 'save_tiddler', { title, text: content, tags: [tag] });
  expect('ok' in saved && saved.ok).toBe(true);
  const read = await acde.action('tiddlywiki', 'read_tiddler', { title });
  expect('ok' in read && read.output).toEqual({ title, text: content, tags: [tag], url: `/#${encodeURIComponent(title)}` });
  const found = await acde.action('tiddlywiki', 'search_tiddlers', { keyword: 'dopame ai', tag });
  expect('ok' in found && (found.output as { tiddlers: { title: string }[] }).tiddlers.some((row) => row.title === title)).toBe(true);
  const bodyFound = await acde.action('tiddlywiki', 'search_tiddlers', { keyword: '正文独特词', tag });
  expect('ok' in bodyFound && (bodyFound.output as { tiddlers: { title: string; excerpt: string }[] }).tiddlers.find((row) => row.title === title)?.excerpt.includes('正文独特词')).toBe(true);
  const wrongTag = await acde.action('tiddlywiki', 'search_tiddlers', { keyword: '正文独特词', tag: 'unrelated tag' });
  expect('ok' in wrongTag && (wrongTag.output as { tiddlers: unknown[] }).tiddlers).toEqual([]);

  await app.evaluate(`(async () => {
    const path = '/recipes/default/tiddlers/' + encodeURIComponent(${JSON.stringify(title)});
    const fields = await (await fetch(path)).json();
    fields.source = 'preserve custom metadata';
    const response = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TiddlyWiki' }, body: JSON.stringify(fields) });
    if (!response.ok) throw new Error('Could not set fixture metadata');
  })()`);
  const updated = await acde.action('tiddlywiki', 'save_tiddler', { title, text: 'Updated AI content' });
  expect('ok' in updated && updated.ok).toBe(true);
  // The software renderer may take longer than the default five seconds to boot the wiki.
  await app.reload({ timeout: 30_000 });
  const restored = await acde.action('tiddlywiki', 'read_tiddler', { title });
  expect('ok' in restored && restored.output).toEqual({ title, text: 'Updated AI content', tags: [tag], url: `/#${encodeURIComponent(title)}` });
  const source = await app.evaluate<string>(`fetch('/recipes/default/tiddlers/' + encodeURIComponent(${JSON.stringify(title)})).then(r => r.json()).then(f => f.fields?.source)`);
  expect(source).toBe('preserve custom metadata');

  const blocked = await acde.action('tiddlywiki', 'save_tiddler', { title: '$:/config/DopameTest', text: 'blocked' });
  expect('error' in blocked && blocked.error.code).toBe('bad_args');
  const image = `AI-image-${Date.now()}.png`;
  await app.evaluate(`fetch('/recipes/default/tiddlers/' + encodeURIComponent(${JSON.stringify(image)}), { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TiddlyWiki' }, body: JSON.stringify({ title: ${JSON.stringify(image)}, type: 'image/png', text: 'aW1hZ2U=' }) }).then(r => { if (!r.ok) throw new Error('Could not create attachment fixture'); })`);
  const protectedImage = await acde.action('tiddlywiki', 'save_tiddler', { title: image, text: 'would replace image' });
  expect('error' in protectedImage && protectedImage.error.code).toBe('not_text');
});
