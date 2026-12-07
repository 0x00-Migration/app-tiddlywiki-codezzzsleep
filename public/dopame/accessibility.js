// These upstream fields have no accessible name. Keep the adaptation local to
// the two controls, without replacing or intercepting the editor's events.
function nameFields() {
  for (const field of document.querySelectorAll('input.tc-titlebar')) {
    if (!field.hasAttribute('aria-label')) field.setAttribute('aria-label', 'Tiddler title');
  }
  for (const field of document.querySelectorAll('.tc-sidebar-search input.tc-popup-handle')) {
    if (!field.hasAttribute('aria-label')) field.setAttribute('aria-label', 'Search tiddlers');
  }
}

nameFields();
new MutationObserver(nameFields).observe(document.body, { childList: true, subtree: true });
