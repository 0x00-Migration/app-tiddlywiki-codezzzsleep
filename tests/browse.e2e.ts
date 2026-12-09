import { expect, test } from 'acdev/test';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';

test('the normal import button opens the file picker and imports a PNG', async ({ app, acde, home }) => {
  if (!app) throw new Error('TiddlyWiki did not open');
  const image = 'normal-browse-import.png';
  const file = join(home, image);
  await copyFile(new URL('./image-import.png', import.meta.url), file);
  await app.getByRole('tab', { name: 'Tools', exact: true }).click();
  await acde.chooseFiles([file]);
  await app.getByRole('button', { name: 'import', exact: true }).first().click();
  await app.getByRole('button', { name: 'Import', exact: true }).first().click();
  await app.getByRole('link', { name: image, exact: true }).first().click();
  await expect.poll(() => app.evaluate<boolean>(`[...document.images].some(image => image.naturalWidth === 256 && image.naturalHeight === 160)`)).toBe(true);
  await expect.poll(() => app.evaluate<boolean>('!window.$tw.syncer.isDirty()')).toBe(true);
  const fields = await app.evaluate<{ type: string; text: string }>(`fetch('/recipes/default/tiddlers/' + encodeURIComponent(${JSON.stringify(image)})).then(r => r.json())`);
  expect(fields.type).toBe('image/png');
  const { readFile } = await import('node:fs/promises');
  expect(Buffer.from(fields.text, 'base64').equals(await readFile(file))).toBe(true);
});
