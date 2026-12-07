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

test('AI imports a selected PNG as a durable image tiddler and cancels an unselected image', async ({ app, acde, home }) => {
  if (!app) throw new Error('TiddlyWiki did not open');
  const dialog = app.getByRole('dialog', { name: 'Import an image' });
  const cancelled = acde.action('tiddlywiki', 'import_image', {});
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const result = await cancelled;
  expect('error' in result && result.error.code).toBe('cancelled');
  const { copyFile } = await import('node:fs/promises');
  const file = home + '/wiki-action.png';
  await copyFile(new URL('./image-import.png', import.meta.url), file);
  const imported = acde.action('tiddlywiki', 'import_image', { tags: ['AI image'] });
  await expect(dialog).toBeVisible();
  await acde.chooseFiles([file]);
  await dialog.getByRole('button', { name: 'Choose image', exact: true }).click();
  const image = await imported;
  if (!('ok' in image)) throw new Error(JSON.stringify(image));
  const { title } = image.output as { title: string };
  const decoded = () => app.evaluate<boolean>(`[...document.querySelectorAll('[data-tiddler-title=' + JSON.stringify(${JSON.stringify(title)}) + '] img')].some(image => image.naturalWidth === 256 && image.naturalHeight === 160)`);
  await expect.poll(decoded, { timeout: 10_000 }).toBe(true);
  await expect.poll(() => app.evaluate<boolean>('!window.$tw.syncer.isDirty()'), { timeout: 10_000 }).toBe(true);
  await app.reload({ timeout: 30_000 });
  const fields = await app.evaluate<{ type: string; tags: string; text: string }>(`fetch('/recipes/default/tiddlers/' + encodeURIComponent(${JSON.stringify(title)})).then(r=>r.json())`);
  expect(fields.type).toBe('image/png');
  expect(fields.tags.includes('AI image')).toBe(true);
  const { readFile } = await import('node:fs/promises');
  expect(Buffer.from(fields.text, 'base64').equals(await readFile(file))).toBe(true);
  // A reload starts at the app entry URL; follow the returned link again.
  await app.evaluate(`window.location.hash = ${JSON.stringify(encodeURIComponent(title))}; true`);
  await expect.poll(decoded, { timeout: 10_000 }).toBe(true);
});
