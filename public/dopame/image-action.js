// The action can be cancelled before the native picker sends its response.
// Its dialog disappearing must not allow a second native picker to open.
let nativeImagePickerPending = false;

export async function importImage(args, call, api) {
  const fail = (code, message) => Object.assign(new Error(message), { code });
  const tags = args.tags ?? [];
  if (!Array.isArray(tags) || tags.length > 20 || tags.some(t => typeof t !== 'string' || !t.trim() || t.length > 80)) {
    throw fail('bad_args', 'Supply at most 20 tags of 1 to 80 characters.');
  }
  if (nativeImagePickerPending || document.getElementById('dopame-wiki-image-picker')) throw fail('picker_busy', 'Close the previous image picker before trying again.');
  if (call.signal.aborted) throw fail('cancelled', 'Image import was cancelled.');
  call.progress(0, 'Choose a PNG or JPEG in the TiddlyWiki window.');
  const file = await new Promise((resolve, reject) => {
    let settled = false;
    const dialog = document.createElement('dialog');
    dialog.id = 'dopame-wiki-image-picker';
    dialog.setAttribute('aria-label', 'Import an image');
    dialog.style.cssText = 'max-width:28rem;padding:1.3rem;background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:.75rem';
    const heading = document.createElement('h2'); heading.textContent = 'Import an image';
    const choose = document.createElement('button'); choose.textContent = 'Choose image'; choose.type = 'button';
    const cancel = document.createElement('button'); cancel.textContent = 'Cancel'; cancel.type = 'button';
    const clean = () => { settled = true; call.signal.removeEventListener('abort', cancelled); dialog.remove(); };
    const cancelled = () => { clean(); resolve(null); };
    cancel.addEventListener('click', cancelled, { once: true });
    dialog.addEventListener('cancel', event => { event.preventDefault(); cancelled(); }, { once: true });
    call.signal.addEventListener('abort', cancelled, { once: true });
    choose.addEventListener('click', async () => {
      choose.disabled = true;
      nativeImagePickerPending = true;
      try {
        const [handle] = await window.showOpenFilePicker({ types: [{ description: 'PNG or JPEG', accept: { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'] } }], excludeAcceptAllOption: true });
        if (settled || call.signal.aborted) return;
        const chosen = handle ? await handle.getFile() : null;
        clean(); resolve(chosen);
      } catch (error) {
        clean();
        if (error.name === 'AbortError') resolve(null);
        else reject(fail('picker_failed', 'The selected image could not be read.'));
      } finally {
        nativeImagePickerPending = false;
      }
    }, { once: true });
    dialog.append(heading, choose, cancel); document.body.append(dialog); dialog.showModal();
  });
  if (!file || call.signal.aborted) throw fail('cancelled', 'Image import was cancelled.');
  if (file.size > 4 * 1024 * 1024) throw fail('image_too_large', 'Choose an image up to 4 MiB.');
  if (!file.name || /[\r\n\x00]/.test(file.name)) throw fail('bad_args', 'Choose an image with a readable filename.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const png = [137,80,78,71,13,10,26,10];
  const type = png.every((b,i) => bytes[i] === b) ? 'image/png' : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg' : '';
  if (!type) throw fail('invalid_image', 'Choose a PNG or JPEG image.');
  const objectUrl = URL.createObjectURL(new Blob([bytes], { type }));
  try { const image = new Image(); image.src = objectUrl; await image.decode(); }
  catch { throw fail('invalid_image', 'The selected image cannot be decoded.'); }
  finally { URL.revokeObjectURL(objectUrl); }
  if (call.signal.aborted) throw fail('cancelled', 'Image import was cancelled.');
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  const title = `${Array.from(file.name).slice(0, 100).join('')}-${id}`;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  call.progress(.5, 'Saving the image and its metadata.');
  const now = window.$tw.utils.stringifyDate(new Date());
  try {
    await api('/recipes/default/tiddlers/' + encodeURIComponent(title), call.signal, {
      title, caption: file.name, type, text: btoa(binary), tags: [...new Set(tags.map(t => t.trim()))], created: now, modified: now,
    });
  } catch (error) {
    if (call.signal.aborted) throw fail('save_uncertain', `Import was interrupted. Check ${title} before importing again.`);
    throw error;
  }
  window.$tw.syncer.syncFromServer();
  // tm-navigate is handled by the child navigator widget, not the root widget.
  // Follow the same hash link returned to the caller so the imported image opens.
  window.location.hash = encodeURIComponent(title);
  return { title, type, url: '/#' + encodeURIComponent(title) };
}
