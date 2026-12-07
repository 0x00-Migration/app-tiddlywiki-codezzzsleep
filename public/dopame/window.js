import './accessibility.js';

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-dopame-new-window]');
  if (!button) return;

  try {
    const { open } = await import('acde:open');
    await open('tiddlywiki', null, { newWindow: true });
  } catch (error) {
    const alert = document.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.textContent = 'Could not open another TiddlyWiki window.';
    button.after(alert);
    console.error(error);
  }
});
