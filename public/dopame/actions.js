class ActionError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function text(value, label, limit) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    throw new ActionError('bad_args', `${label} must contain 1 to ${limit} characters.`);
  }
  return value.trim();
}

function noteTitle(value) {
  const title = text(value, 'Title', 240);
  if (title.startsWith('$:/')) throw new ActionError('bad_args', 'Choose a personal tiddler, outside the system namespace.');
  return title;
}

function tags(value) {
  if (Array.isArray(value)) return value;
  return window.$tw.utils.parseStringArray(value || '');
}

async function api(path, signal, fields, allowMissing = false) {
  const response = await fetch(path, {
    method: fields ? 'PUT' : 'GET', signal,
    headers: { 'X-Requested-With': 'TiddlyWiki', ...(fields ? { 'Content-Type': 'application/json' } : {}) },
    body: fields ? JSON.stringify(fields) : undefined,
  });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) throw new ActionError('wiki_error', `TiddlyWiki could not complete the request (${response.status}).`);
  return response.status === 204 ? null : response.json();
}

const notePath = (title) => `/recipes/default/tiddlers/${encodeURIComponent(title)}`;
const noteUrl = (title) => `/#${encodeURIComponent(title)}`;

async function readTiddler(args, call) {
  const title = noteTitle(args.title);
  const fields = await api(notePath(title), call.signal);
  if (!(fields.type || 'text/vnd.tiddlywiki').startsWith('text/')) {
    throw new ActionError('not_text', 'Choose a text tiddler, rather than an image or other attachment.');
  }
  return { title, text: fields.text || '', tags: tags(fields.tags), url: noteUrl(title) };
}

async function saveTiddler(args, call) {
  const title = noteTitle(args.title);
  if (typeof args.text !== 'string' || args.text.length > 65536) throw new ActionError('bad_args', 'Text must be a string of up to 65536 characters.');
  let newTags;
  if (args.tags !== undefined) {
    if (!Array.isArray(args.tags) || args.tags.length > 20) throw new ActionError('bad_args', 'Supply at most 20 tags.');
    newTags = [...new Set(args.tags.map((tag) => text(tag, 'Tag', 80)))];
  }
  const existing = await api(notePath(title), call.signal, undefined, true);
  if (existing && !(existing.type || 'text/vnd.tiddlywiki').startsWith('text/')) {
    throw new ActionError('not_text', 'This title belongs to an attachment. Choose a text tiddler.');
  }
  const now = window.$tw.utils.stringifyDate(new Date());
  const fields = { ...existing, title, text: args.text, type: existing?.type || 'text/vnd.tiddlywiki',
    tags: newTags ?? tags(existing?.tags), created: existing?.created || now, modified: now };
  delete fields.revision;
  delete fields.bag;
  delete fields._is_skinny;
  await api(notePath(title), call.signal, fields);
  window.$tw.syncer.syncFromServer();
  return { title, url: noteUrl(title) };
}

async function searchTiddlers(args, call) {
  const keyword = args.keyword === undefined ? '' : text(args.keyword, 'Keyword', 240).toLocaleLowerCase();
  const tag = args.tag === undefined ? '' : text(args.tag, 'Tag', 80);
  if (!keyword && !tag) throw new ActionError('bad_args', 'Supply a title keyword or a tag.');
  // Read the server's current index; unloaded and other-window tiddlers are included.
  const index = await api('/recipes/default/tiddlers.json', call.signal);
  const tiddlers = index.filter((entry) => !entry.title.startsWith('$:/') &&
    (!keyword || entry.title.toLocaleLowerCase().includes(keyword)) && (!tag || tags(entry.tags).includes(tag)))
    .slice(0, 20).map((entry) => ({ title: entry.title, tags: tags(entry.tags), url: noteUrl(entry.title) }));
  return { tiddlers };
}

void import('acde:actions').then(({ actions }) => {
  for (const [name, handler] of Object.entries({ save_tiddler: saveTiddler, read_tiddler: readTiddler, search_tiddlers: searchTiddlers })) {
    actions.handle(name, async (args, call) => {
      try { return { ok: true, output: await handler(args, call) }; }
      catch (error) {
        if (call.signal.aborted) return { error: { code: 'cancelled', message: 'The TiddlyWiki action was cancelled.' } };
        return { error: { code: error instanceof ActionError ? error.code : 'wiki_error', message: error instanceof ActionError ? error.message : 'TiddlyWiki could not complete this action.' } };
      }
    });
  }
}).catch(() => {});
