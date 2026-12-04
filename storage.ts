import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';

// Each Dopame window has its own backend namespace. The private disk mount is
// shared, so refresh from it before serving a request instead of caching forever.
export function installStorage(tw: any, server: any, nodeServer: any) {
  const root = tw.boot.wikiTiddlersPath;
  const fingerprints = new Map<string, string>();
  let known = new Map<string, string>(Object.entries(tw.boot.files).map(([title, info]: any) => [title, info.filepath]));
  const hash = (tiddler: any) => {
    const fields = tiddler.getFieldStrings({ exclude: ['revision', 'bag'] });
    return createHash('sha256').update(JSON.stringify(Object.keys(fields).sort().map(key => [key, fields[key]]))).digest('hex');
  };
  tw.utils.dopameTiddlerRevision = (title: string) => hash(tw.wiki.getTiddler(title));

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

  function stageWrite(file: string, value: string, encoding: BufferEncoding = 'utf8') {
    mkdirSync(dirname(file), { recursive: true });
    const temporary = join(dirname(file), '.dopame-' + randomUUID());
    let descriptor: number | undefined;
    try {
      descriptor = openSync(temporary, 'wx', 0o600);
      writeFileSync(descriptor, value, encoding);
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      return temporary;
    } catch (error) {
      if (existsSync(temporary)) unlinkSync(temporary);
      throw error;
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  function atomicWrites(files: Array<{ file: string; value: string; encoding?: BufferEncoding }>) {
    const staged: Array<{ file: string; temporary: string }> = [];
    try {
      // Reserve and sync every body and metadata file before replacing either.
      // In particular, ENOSPC while staging metadata must keep the old image.
      for (const item of files) staged.push({ file: item.file, temporary: stageWrite(item.file, item.value, item.encoding) });
      for (const item of staged) renameSync(item.temporary, item.file);
      for (const parent of new Set(files.map(item => dirname(item.file)))) {
        const directory = openSync(parent, 'r');
        try { fsyncSync(directory); } finally { closeSync(directory); }
      }
    } finally {
      for (const item of staged) if (existsSync(item.temporary)) unlinkSync(item.temporary);
    }
  }

  function atomicWrite(file: string, value: string) {
    atomicWrites([{ file, value }]);
  }

  tw.utils.saveTiddlerToFile = (tiddler: any, info: any, callback: any) => {
    try {
      if (info.hasMetaFile) {
        const encoding = tw.config.contentTypeInfo[tiddler.fields.type || 'text/plain']?.encoding || 'utf8';
        atomicWrites([
          { file: info.filepath, value: tiddler.fields.text || '', encoding },
          { file: info.filepath + '.meta', value: tiddler.getFieldStringBlock({ exclude: ['text', 'bag', 'revision'] }) },
        ]);
      } else if (info.type === 'application/x-tiddler') {
        atomicWrite(info.filepath, tiddler.getFieldStringBlock({ exclude: ['text', 'bag', 'revision'] }) + (tiddler.fields.text ? '\n\n' + tiddler.fields.text : ''));
      } else {
        atomicWrite(info.filepath, JSON.stringify([tiddler.getFieldStrings({ exclude: ['bag', 'revision'] })], null, tw.config.preferences.jsonSpaces));
      }
      callback(null, info);
    } catch (error) { callback(error, info); }
  };

  function refresh() {
    const next = new Map<string, string>();
    const present = new Set<string>();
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
          present.add(path);
          if (fingerprints.get(path) === fingerprint) {
            for (const [title, previous] of known) if (previous === path) next.set(title, path);
            continue;
          }
          const loaded = tw.loadTiddlersFromFile(path, { title: path });
          for (const fields of loaded.tiddlers) {
            const title = fields.title;
            next.set(title, path);
            tw.boot.files[title] = { filepath: path, type: loaded.type, hasMetaFile: loaded.hasMetaFile };
            const incoming = new tw.Tiddler(fields);
            const current = tw.wiki.getTiddler(title);
            if (!current || hash(current) !== hash(incoming)) tw.syncer.storeTiddler(fields);
          }
          fingerprints.set(path, fingerprint);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          // Another window can delete a file between listing, stat and read.
          present.delete(path);
          fingerprints.delete(path);
        }
      }
    }
    visit(root);
    for (const [title, path] of known) {
      if (!next.has(title) && !present.has(path)) {
        delete tw.syncer.tiddlerInfo[title];
        delete tw.boot.files[title];
        tw.wiki.deleteTiddler(title);
      }
    }
    for (const path of fingerprints.keys()) if (!present.has(path)) fingerprints.delete(path);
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
