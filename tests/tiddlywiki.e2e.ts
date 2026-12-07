import { expect, test } from 'acdev/test';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

const pixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQSPgPAAILAXj2lH/NAAAAAElFTkSuQmCC',
  'base64',
);

test('TiddlyWiki stores, synchronizes, searches, and deletes tiddlers and images', async ({ app: startupApp, acde, home }) => {
  const app = startupApp ?? await acde.open('tiddlywiki');
  const title = 'Acceptance first entry ' + Date.now();
  const tag = 'AcceptanceLabel';
  const initial = 'Initial TiddlyWiki acceptance content';
  const edited = 'Edited distinct content acceptance word';
  const imageName = 'TiddlyWiki-acceptance.png';
  const serverStatus = app.getByRole('button', { name: 'Server status', exact: true });
  const create = app.getByRole('button', { name: 'new tiddler', exact: true });
  const editTitle = app.getByRole('textbox', { name: 'Tiddler title', exact: true });
  const editText = app.getByRole('textbox', { name: 'Type the text for this tiddler', exact: true });
  const commit = app.getByRole('button', { name: 'Confirm changes to this tiddler', exact: true });
  const search = app.getByRole('searchbox', { name: 'Search tiddlers', exact: true });
  const entry = app.locator(`[data-tiddler-title="${title}"]`);
  const snapshot = () => app.evaluate<{
    clean: boolean;
    title?: string;
    text?: string;
    tags?: string[];
  }>(`(() => {
    const tw = window.$tw;
    const fields = tw?.wiki.getTiddler(${JSON.stringify(title)})?.fields;
    return { clean: Boolean(tw?.syncer && !tw.syncer.isDirty()), ...fields };
  })()`);
  const persistedText = async () => (await snapshot()).text;

  await expect(serverStatus).toBeVisible();
  await expect.poll(async () => (await snapshot()).clean).toBe(true);

  const windows = (await acde.webs()).filter((web) => web.app === 'tiddlywiki');
  if (windows.length < 1) throw new Error(`TiddlyWiki window missing in ${JSON.stringify(windows)}`);
  let secondName: string | undefined;
  if (process.env.TIDDLYWIKI_MULTI_WINDOW === '1') {
    await app.getByRole('button', { name: 'New window', exact: true }).click();
    // Opening a new window starts its own backend asynchronously.
    await expect.poll(async () => {
      secondName = (await acde.webs()).find((web) => web.app === 'tiddlywiki' && web.name !== windows[0].name)?.name;
      return Boolean(secondName);
    }, { timeout: 30_000 }).toBe(true);
    await expect.poll(() => acde.evaluate<boolean>(secondName!, `Boolean(window.$tw?.syncer)`), { timeout: 30_000 }).toBe(true);
  }

  await create.click();
  await editTitle.fill(title);
  await editText.fill(initial);
  const tagInput = app.locator('.tc-edit-tags input');
  await tagInput.fill(tag);
  await app.locator('.tc-add-tag-button button').click();
  await commit.click();
  await expect.poll(persistedText).toBe(initial);
  await expect.poll(async () => (await snapshot()).clean).toBe(true);
  if (secondName) {
    await expect.poll(() => acde.evaluate<string | null>(secondName!, `window.$tw?.wiki.getTiddler(${JSON.stringify(title)})?.fields.text ?? null`), { timeout: 20_000 }).toBe(initial);
  }

  await entry.getByRole('button', { name: 'Edit this tiddler', exact: true }).click();
  await expect.poll(() => app.evaluate<boolean>(`!window.$tw.syncer.isDirty()`)).toBe(true);
  await app.evaluate(`(() => {
    const tw = window.$tw, adaptor = tw.syncadaptor;
    window.__originalTiddlyLoad = adaptor.loadTiddler;
    adaptor.loadTiddler = function(title, callback) {
      window.__originalTiddlyLoad.call(this, title, (error, fields) => {
        setTimeout(() => { window.__lateTiddlyLoad = true; callback(error, fields); }, 1200);
      });
    };
    tw.syncer.enqueueLoadTiddler(tw.wiki.filterTiddlers('[is[draft]]')[0]);
    return true;
  })()`);
  await editText.fill(edited);
  await expect.poll(() => app.evaluate<boolean>(`Boolean(window.__lateTiddlyLoad)`)).toBe(true);
  await expect.poll(() => app.evaluate<string>(`document.querySelector('textarea.tc-edit-texteditor-body')?.value`)).toBe(edited);
  await app.evaluate(`window.$tw.syncadaptor.loadTiddler = window.__originalTiddlyLoad; true`);
  await commit.click();
  await expect.poll(persistedText).toBe(edited);
  await expect.poll(async () => (await snapshot()).tags?.includes(tag)).toBe(true);
  await expect.poll(async () => (await snapshot()).clean).toBe(true);

  await search.fill('distinct content acceptance');
  await expect(app.locator('.tc-search-drop-down').getByText(title, { exact: true })).toBeVisible();
  await entry.locator('.tc-tag-label').click();
  await expect(entry.locator('.tc-drop-down').getByText(title, { exact: true })).toBeVisible();

  await entry.locator('.tc-tag-label').click();
  await entry.getByRole('button', { name: 'Edit this tiddler', exact: true }).click();
  const remove = app.getByRole('button', { name: 'Delete this tiddler', exact: true });
  await remove.evaluate((button) => button.scrollIntoView({ block: 'center' }));
  await remove.click();
  await app.getByRole('dialog', { name: 'Delete tiddler', exact: true }).getByRole('button', { name: /^delete$/i }).click();
  await expect.poll(persistedText).toBe(undefined);
  const deletedLoad = await app.evaluate(`new Promise(resolve => {
    window.$tw.syncadaptor.loadTiddler(${JSON.stringify(title)}, (error, fields) => {
      resolve({ error: error ? String(error) : null, missing: !fields });
    });
  })`);
  expect(deletedLoad).toEqual({ error: null, missing: true });
  await expect.poll(async () => (await snapshot()).clean).toBe(true);

  const localImage = join(home, imageName);
  await writeFile(localImage, pixelPng);
  await acde.drop(localImage, { web: windows[0].name });
  await app.getByRole('button', { name: 'Import', exact: true }).first().click();
  await app.getByRole('link', { name: imageName, exact: true }).click();
  await expect.poll(() => app.evaluate<boolean>(`[...document.images].some(image => image.naturalWidth === 1)`)).toBe(true);
  await expect.poll(async () => (await snapshot()).clean).toBe(true);

});
