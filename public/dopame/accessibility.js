// Keep upstream editor events intact while naming their controls.
const importButtons = new WeakSet();

function nameFields() {
  for (const field of document.querySelectorAll('input.tc-titlebar')) {
    if (!field.hasAttribute('aria-label')) field.setAttribute('aria-label', 'Tiddler title');
  }
  for (const field of document.querySelectorAll('.tc-sidebar-search input.tc-popup-handle')) {
    if (!field.hasAttribute('aria-label')) field.setAttribute('aria-label', 'Search tiddlers');
  }
  // Upstream places a transparent file input over its visible import button.
  // Dopame's ref-based click rejects that cover. Use the visible button to
  // open the existing input, preserving its accept/multiple/change behavior.
  for (const wrapper of document.querySelectorAll('.tc-file-input-wrapper')) {
    const field = wrapper.querySelector('input[type="file"]');
    const button = wrapper.querySelector('button');
    if (!field || !button) continue;
    field.style.display = 'none';
    if (importButtons.has(button)) continue;
    importButtons.add(button);
    button.addEventListener('click', () => {
      const current = wrapper.querySelector('input[type="file"]');
      if (!current || current.disabled) return;
      current.value = '';
      current.click();
    });
  }
}

nameFields();
new MutationObserver(nameFields).observe(document.body, { childList: true, subtree: true });
