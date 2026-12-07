import { existsSync, readFileSync } from 'node:fs';
import { mkdir, statfs } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { installStorage } from './storage';
import { openWikiStorage } from './disk-storage';
import { installSearchRoute } from './search';

const temporaryFileSystem = 0x01021994;
const upstream = join(import.meta.dir, 'node_modules/tiddlywiki');
const wikiInfo = 'tiddlywiki.info';

async function wikiDirectory(dataDirectory: string) {
  await mkdir(dataDirectory, { recursive: true });
  const defaultWiki = join(dataDirectory, 'wiki');
  const dataIsTemporary = (await statfs(dataDirectory)).type === temporaryFileSystem;
  if (!dataIsTemporary && await Bun.file(join(defaultWiki, wikiInfo)).exists()) return defaultWiki;

  // Older Dopame images persist the app's private storage mount across launches.
  const appStorage = join(dataDirectory, '..', '..', 'storage', 'app-tiddlywiki');
  const storageWiki = join(appStorage, 'tiddlywiki-backend', 'wiki');
  if (!dataIsTemporary && !await Bun.file(join(storageWiki, wikiInfo)).exists()) return defaultWiki;
  const storage = await statfs(appStorage).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  return storage && storage.type !== temporaryFileSystem ? storageWiki : defaultWiki;
}

async function start() {
  const dataDirectory = process.env.ACDE_APP_DATA;
  if (!dataDirectory) throw new Error('TiddlyWiki needs the Dopame application data directory.');
  const wiki = await wikiDirectory(dataDirectory);
  await mkdir(join(wiki, 'tiddlers'), { recursive: true });
  const disk = openWikiStorage(wiki);
  disk.write(() => {
    if (!existsSync(join(wiki, wikiInfo))) {
      disk.replace([{ file: join(wiki, wikiInfo), value: readFileSync(join(upstream, 'editions/server', wikiInfo), 'utf8') }]);
    }
  });

  const require = createRequire(import.meta.url);
  const tiddlyWiki = require(join(upstream, 'boot/boot.js')).TiddlyWiki();
  tiddlyWiki.hooks.addHook('th-server-command-post-start', (server: any, nodeServer: any) => {
    installStorage(tiddlyWiki, server, nodeServer, disk);
    installSearchRoute(tiddlyWiki, server);
  });
  tiddlyWiki.hooks.addHook('th-boot-tiddlers-loaded', () => {
    const pollInterval = '$:/config/SyncPollingInterval';
    if (!tiddlyWiki.wiki.tiddlerExists(pollInterval)) {
      tiddlyWiki.wiki.addTiddler({ title: pollInterval, text: '3000' });
    }
    tiddlyWiki.wiki.addTiddler({
      title: '$:/Dopame/NewWindow',
      tags: ['$:/tags/PageControls'],
      caption: 'New window',
      text: '<button type="button" class="tc-btn-invisible" data-dopame-new-window="yes">New window</button>',
    });
    tiddlyWiki.wiki.addTiddler({
      title: '$:/Dopame/WindowScript',
      tags: ['$:/tags/RawMarkup'],
      text: '<script type="module" src="/dopame/window.js"></script>',
    });
    tiddlyWiki.wiki.addTiddler({
      title: '$:/Dopame/ActionsScript',
      tags: ['$:/tags/RawMarkup'],
      text: '<script type="module" src="/dopame/actions.js"></script>',
    });
  });
  tiddlyWiki.boot.argv = [wiki, '--listen', 'host=127.0.0.1', `port=${process.env.PORT ?? '3000'}`];
  disk.read(() => tiddlyWiki.boot.boot());
}

void start().catch((error) => {
  console.error('TiddlyWiki could not start.', error);
  process.exitCode = 1;
});
