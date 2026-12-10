// A deterministic DOM/portal boundary test. No native runtime is started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

async function harness() {
  const elements = [];
  class Element extends EventTarget {
    style = {};
    children = [];
    constructor(tag) { super(); this.tag = tag; }
    setAttribute() {}
    append(...children) { this.children.push(...children); }
    remove() { const i = elements.indexOf(this); if (i >= 0) elements.splice(i, 1); }
    showModal() {}
    click() { this.dispatchEvent(new Event('click')); }
  }
  const document = {
    createElement: tag => new Element(tag),
    getElementById: id => elements.find(e => e.id === id),
    body: { append: e => elements.push(e) },
  };
  const window = {};
  const context = vm.createContext({ document, window, console });
  const source = (await readFile(new URL('../public/dopame/image-action.js', import.meta.url), 'utf8'))
    .replace('export async function importImage', 'async function importImage');
  vm.runInContext(source + '\nglobalThis.invokePicker = importImage;', context);
  const invoke = signal => context.invokePicker({}, { signal, progress() {} }, () => { throw new Error('Cancelled action must not write'); });
  const dialog = () => elements.find(e => e.tag === 'dialog');
  const click = label => {
    const button = dialog()?.children.find(e => e.textContent === label);
    assert.ok(button, `Missing ${label} button`);
    button.click();
  };
  return { invoke, window, dialog, click };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

async function cancelledSelection(h, signal) {
  const result = h.invoke(signal);
  h.click('Cancel');
  await assert.rejects(result, { code: 'cancelled' });
}

for (const method of ['abort', 'page cancel']) {
  test(`${method} keeps the native picker exclusive until it settles`, async () => {
    const h = await harness();
    let finish;
    let reads = 0;
    h.window.showOpenFilePicker = () => new Promise(resolve => { finish = resolve; });
    const controller = new AbortController();
    const first = h.invoke(controller.signal);
    h.click('Choose image');
    if (method === 'abort') controller.abort(); else h.click('Cancel');
    await assert.rejects(first, { code: 'cancelled' });
    assert.equal(h.dialog(), undefined);

    const second = h.invoke(new AbortController().signal);
    if (h.dialog()) h.click('Cancel');
    const busy = second.then(() => ({ status: 'fulfilled' }), error => ({ status: 'rejected', code: error.code }));
    finish([{ getFile: async () => { reads++; return { name: 'late.png' }; } }]);
    await tick();
    assert.deepEqual(await busy, { status: 'rejected', code: 'picker_busy' });
    assert.equal(reads, 0, 'A cancelled selection must not read a late file');
    await cancelledSelection(h, new AbortController().signal);
  });
}

test('cancelling before selection and rejecting the portal both allow a retry', async () => {
  const h = await harness();
  await cancelledSelection(h, new AbortController().signal);
  h.window.showOpenFilePicker = async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); };
  const first = h.invoke(new AbortController().signal);
  h.click('Choose image');
  await assert.rejects(first, { code: 'cancelled' });
  await tick();
  await cancelledSelection(h, new AbortController().signal);
});

test('a failed portal clears the busy state and preserves the readable error', async () => {
  const h = await harness();
  h.window.showOpenFilePicker = async () => { throw new Error('portal disconnected'); };
  const result = h.invoke(new AbortController().signal);
  h.click('Choose image');
  await assert.rejects(result, { code: 'picker_failed' });
  assert.equal(h.dialog(), undefined);
  await cancelledSelection(h, new AbortController().signal);
});
