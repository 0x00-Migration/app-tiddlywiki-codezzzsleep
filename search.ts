export function installSearchRoute(tw: any, server: any) {
  server.addRoute({
    methods: ['GET'], path: /^\/dopame\/search$/,
    handler(_request: any, _response: any, state: any) {
      const keyword = String(state.queryParameters.keyword || '').trim();
      const tag = String(state.queryParameters.tag || '').trim();
      if ((!keyword && !tag) || keyword.length > 240 || tag.length > 80) {
        state.sendResponse(400, { 'Content-Type': 'application/json' }, JSON.stringify({ error: 'Supply a keyword or tag within the supported length.' }), 'utf8');
        return;
      }
      const needle = keyword.toLocaleLowerCase();
      const tiddlers = [];
      // installStorage refreshes the shared disk before this route is dispatched.
      for (const title of state.wiki.filterTiddlers('[all[tiddlers]!is[system]sort[title]]')) {
        const tiddler = state.wiki.getTiddler(title);
        const tags = Array.isArray(tiddler.fields.tags) ? tiddler.fields.tags : tw.utils.parseStringArray(tiddler.fields.tags || '');
        if (tag && !tags.includes(tag)) continue;
        const type = tiddler.fields.type || 'text/vnd.tiddlywiki';
        const text = type.startsWith('text/') ? String(tiddler.fields.text || '') : '';
        const position = needle ? text.toLocaleLowerCase().indexOf(needle) : 0;
        if (needle && !title.toLocaleLowerCase().includes(needle) && position < 0) continue;
        const start = Math.max(0, position - 40);
        tiddlers.push({ title, tags, excerpt: text.slice(start, start + 180), url: '/#' + encodeURIComponent(title) });
        if (tiddlers.length === 20) break;
      }
      state.sendResponse(200, { 'Content-Type': 'application/json' }, JSON.stringify({ tiddlers }), 'utf8');
    },
  });
}
