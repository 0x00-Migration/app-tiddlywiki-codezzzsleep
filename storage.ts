import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import type { WikiStorage } from './disk-storage';

// Each Dopame window has its own backend namespace. The private disk mount is
// shared, so refresh from it before serving a request instead of caching forever.
export function installStorage(tw: any, server: any, nodeServer: any, disk: WikiStorage) {
  const root = tw.boot.wikiTiddlersPath;
  let cache = new Map<string, { fingerprint: string; loaded: any }>();
  let known = new Map<string, string>(Object.entries(tw.boot.files).map(([title, info]: any) => [title, info.filepath]));
  const hash = (tiddler: any) => {
    const fields = tiddler.getFieldStrings({ exclude: ['revision', 'bag'] });
    return createHash('sha256').update(JSON.stringify(Object.keys(fields).sort().map(key => [key, fields[key]]))).digest('hex');
  };
  tw.utils.dopameTiddlerRevision = (title: string) => hash(tw.wiki.getTiddler(title));

  const generateFileInfo = tw.utils.generateTiddlerFileInfo;
  tw.utils.generateTiddlerFileInfo = (tiddler: any, options: any) => {
    const info = generateFileInfo(tiddler, options);
    // Legacy JSON files can contain several tiddlers. Keep their container
    // format instead of moving one tiddler and deleting its siblings' file.
    if (options.fileInfo?.type === 'application/json' && !options.fileInfo.hasMetaFile) {
      info.type = 'application/json';
      info.hasMetaFile = false;
      info.filepath = options.fileInfo.filepath;
    }
    return info;
  };

  function jsonTiddlers(file: string): Record<string, string>[] {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    const rows = Array.isArray(value) ? value : [value];
    if (rows.some(row => !row || typeof row !== 'object' || typeof row.title !== 'string')) {
      throw new Error('The JSON tiddler file has invalid entries.');
    }
    return rows;
  }

  const generateFilepath = tw.utils.generateTiddlerFilepath;
  tw.utils.generateTiddlerFilepath = (title: string, options: any) => {
    const previous = options.fileInfo;
    const customPaths = options.pathFilters?.some((filter: string) => filter.trim());
    if (previous?.filepath && !previous.writeError && !customPaths && extname(previous.filepath) === options.extension) {
      return previous.filepath;
    }
    const proposed = generateFilepath(title, options);
    // Numeric filename suffixes are process-local and can collide between
    // windows. Full-title digests give each new title a stable, distinct path.
    const readable = title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'tiddler';
    const digest = createHash('sha256').update(JSON.stringify(title)).digest('hex');
    const base = `entry-${readable}-${digest}`;
    const extension = extname(proposed);
    const occupied = new Set(Object.entries(tw.boot.files)
      .filter(([other]) => other !== title).map(([, info]: any) => info.filepath));
    let candidate = join(dirname(proposed), base + extension);
    for (let suffix = 1; occupied.has(candidate); suffix++) {
      candidate = join(dirname(proposed), `${base}_${suffix}${extension}`);
    }
    return candidate;
  };

  tw.utils.saveTiddlerToFile = (tiddler: any, info: any, callback: any) => {
    try {
      disk.write(() => {
        if (info.hasMetaFile) {
          const encoding = tw.config.contentTypeInfo[tiddler.fields.type || 'text/plain']?.encoding || 'utf8';
          disk.replace([
            { file: info.filepath, value: tiddler.fields.text || '', encoding },
            { file: info.filepath + '.meta', value: tiddler.getFieldStringBlock({ exclude: ['text', 'bag', 'revision'] }) },
          ]);
        } else if (info.type === 'application/x-tiddler') {
          disk.replace([{ file: info.filepath, value: tiddler.getFieldStringBlock({ exclude: ['text', 'bag', 'revision'] }) + (tiddler.fields.text ? '\n\n' + tiddler.fields.text : '') }]);
        } else {
          const fields = tiddler.getFieldStrings({ exclude: ['bag', 'revision'] });
          const previous = existsSync(info.filepath) ? jsonTiddlers(info.filepath) : [];
          const rows = previous.filter(row => row.title !== fields.title);
          rows.push(fields);
          disk.replace([{ file: info.filepath, value: JSON.stringify(rows, null, tw.config.preferences.jsonSpaces) }]);
        }
      });
      known.set(tiddler.fields.title, info.filepath);
      callback(null, info);
    } catch (error) { callback(error, info); }
  };

  tw.syncadaptor.deleteTiddler = (title: string, callback: any, options: any) => {
    const info = tw.boot.files[title];
    if (!info) { callback(null, null); return; }
    try {
      disk.write(() => {
        if (info.type === 'application/json' && !info.hasMetaFile && existsSync(info.filepath)) {
          const remaining = jsonTiddlers(info.filepath).filter(row => row.title !== title);
          if (remaining.length) disk.replace([{ file: info.filepath, value: JSON.stringify(remaining, null, tw.config.preferences.jsonSpaces) }]);
          else disk.removeFiles([info.filepath]);
        } else {
          disk.removeFiles(info.hasMetaFile ? [info.filepath, info.filepath + '.meta'] : [info.filepath]);
        }
      });
      delete tw.boot.files[title];
      callback(null, null);
    } catch (error) { callback(error); }
  };

  function refresh() {
    const selected = new Map<string, { fields: any; info: any }>();
    const nextCache = new Map<string, { fingerprint: string; loaded: any }>();
    function visit(directory: string) {
      let entries;
      try { entries = readdirSync(directory, { withFileTypes: true }); } catch (error) {
        if (directory !== root && (error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name.endsWith('.meta')) continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) { visit(path); continue; }
        if (!entry.isFile()) continue;
        try {
          const info = statSync(path);
          const metadata = existsSync(path + '.meta') ? statSync(path + '.meta') : null;
          // A binary import is committed by the metadata rename, after the body.
          if (!metadata && !/\.(tid|json|txt)$/.test(entry.name)) continue;
          const fingerprint = `${info.ino}:${info.mtimeMs}:${info.size}:${metadata?.ino}:${metadata?.mtimeMs}`;
          const previous = cache.get(path);
          // The upstream JSON deserializer silently ignores malformed input.
          // A temporarily incomplete file must report a read failure instead
          // of telling every window that its existing entries were deleted.
          if (previous?.fingerprint !== fingerprint && !metadata && extname(path) === '.json') {
            JSON.parse(readFileSync(path, 'utf8'));
          }
          const loaded = previous?.fingerprint === fingerprint ? previous.loaded : tw.loadTiddlersFromFile(path, { title: path });
          nextCache.set(path, { fingerprint, loaded });
          for (const fields of loaded.tiddlers) {
            selected.set(fields.title, { fields, info: { filepath: path, type: loaded.type, hasMetaFile: loaded.hasMetaFile } });
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          // Another window can delete a file between listing, stat and read.
          nextCache.delete(path);
        }
      }
    }
    disk.read(() => visit(root));
    const next = new Map<string, string>();
    for (const [title, { fields, info }] of selected) {
      next.set(title, info.filepath);
      tw.boot.files[title] = info;
      const incoming = new tw.Tiddler(fields);
      const current = tw.wiki.getTiddler(title);
      if (!current || hash(current) !== hash(incoming)) tw.syncer.storeTiddler(fields);
    }
    for (const [title] of known) {
      if (!next.has(title)) {
        delete tw.syncer.tiddlerInfo[title];
        delete tw.boot.files[title];
        tw.wiki.deleteTiddler(title);
      }
    }
    cache = nextCache;
    known = next;
  }

  const handler = server.requestHandler.bind(server);
  nodeServer.removeAllListeners('request');
  nodeServer.on('request', (request: any, response: any) => {
    try { refresh(); } catch (error) {
      console.error('Could not read the shared wiki.', error);
      response.writeHead(503, { 'Content-Type': 'text/plain' });
      response.end('The wiki storage is temporarily unavailable. Please retry.');
      return;
    }
    handler(request, response);
  });
}
