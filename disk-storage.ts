import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { dlopen } from 'bun:ffi';

type Change = { file: string; value: string; encoding?: BufferEncoding };
type Entry = { file: string; temporary: string | null; backup: string | null };
type Journal = { version: 1; entries: Entry[] };
const artifact = /^\.dopame-[0-9a-f-]{36}(?:\.bak)?$/;
const transaction = /^\.dopame-[0-9a-f-]{36}\.txn$/;

// Window backends share a filesystem but have separate process namespaces.
// flock serializes snapshots and changes; its lock survives a process crash
// only until the kernel closes that process's descriptor.
export function openWikiStorage(directory: string) {
  const root = resolve(directory);
  const library = dlopen('libc.so.6', { flock: { args: ['i32', 'i32'], returns: 'i32' } });
  const descriptor = openSync(join(root, '.dopame.lock'), 'a', 0o600);
  let depth = 0;

  function locked<T>(operation: () => T): T {
    if (depth) return operation();
    if (library.symbols.flock(descriptor, 2) !== 0) throw new Error('Could not lock the shared wiki storage.');
    depth++;
    try { return operation(); } finally {
      depth--;
      if (library.symbols.flock(descriptor, 8) !== 0) throw new Error('Could not unlock the shared wiki storage.');
    }
  }

  function syncDirectory(directory: string) {
    const file = openSync(directory, 'r');
    try { fsyncSync(file); } finally { closeSync(file); }
  }

  function remove(file: string) {
    try { unlinkSync(file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  function cleanup(files: Array<string | null>) {
    const parents = new Set<string>();
    for (const file of files) if (file) {
      remove(file);
      parents.add(dirname(file));
    }
    for (const parent of parents) syncDirectory(parent);
  }

  function name(file: string) {
    const value = relative(root, resolve(file));
    if (!value || value === '..' || value.startsWith('..' + sep) || isAbsolute(value)) {
      throw new Error('The storage path is outside the wiki.');
    }
    return value;
  }

  function path(value: unknown) {
    if (typeof value !== 'string' || !value || isAbsolute(value)) throw new Error('Invalid storage journal path.');
    const file = resolve(root, value);
    name(file);
    return file;
  }

  function stage(file: string, value: string, encoding: BufferEncoding = 'utf8') {
    name(file);
    mkdirSync(dirname(file), { recursive: true });
    const temporary = join(dirname(file), '.dopame-' + randomUUID());
    let fileDescriptor: number | undefined;
    try {
      fileDescriptor = openSync(temporary, 'wx', 0o600);
      writeFileSync(fileDescriptor, value, encoding);
      fsyncSync(fileDescriptor);
      closeSync(fileDescriptor);
      fileDescriptor = undefined;
      return temporary;
    } catch (error) {
      remove(temporary);
      throw error;
    } finally {
      if (fileDescriptor !== undefined) closeSync(fileDescriptor);
    }
  }

  function readJournal(file: string): Entry[] {
    const value: Journal = JSON.parse(readFileSync(file, 'utf8'));
    if (value.version !== 1 || !Array.isArray(value.entries) || !value.entries.length) {
      throw new Error('Invalid wiki storage journal.');
    }
    return value.entries.map(entry => {
      const file = path(entry.file);
      const temporary = entry.temporary === null ? null : path(entry.temporary);
      const backup = entry.backup === null ? null : path(entry.backup);
      for (const other of [temporary, backup]) if (other) {
        if (dirname(other) !== dirname(file) || !artifact.test(relative(dirname(file), other))) {
          throw new Error('Invalid wiki storage journal backup.');
        }
      }
      return { file, temporary, backup };
    });
  }

  function recoverJournal(journal: string) {
    const entries = readJournal(journal);
    for (const entry of entries) {
      if (entry.backup) {
        // Keep the backup until recovery commits. A second SIGKILL during
        // these restores must leave enough information to repeat the rollback.
        const temporary = join(dirname(entry.file), '.dopame-' + randomUUID());
        try {
          linkSync(entry.backup, temporary);
          renameSync(temporary, entry.file);
        } finally { remove(temporary); }
      } else {
        remove(entry.file);
      }
    }
    for (const parent of new Set(entries.map(entry => dirname(entry.file)))) syncDirectory(parent);
    remove(journal);
    syncDirectory(root);
    cleanup(entries.flatMap(entry => [entry.temporary, entry.backup]));
  }

  function recover() {
    for (const entry of readdirSync(root)) if (transaction.test(entry)) recoverJournal(join(root, entry));
  }

  function purgeStaging(directory: string) {
    let changed = false;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) purgeStaging(file);
      else if (entry.isFile() && artifact.test(entry.name)) {
        remove(file);
        changed = true;
      }
    }
    if (changed) syncDirectory(directory);
  }

  function run<T>(operation: () => T): T {
    if (depth) return operation();
    return locked(() => {
      recover();
      return operation();
    });
  }

  function transact(entries: Entry[]) {
    const journal = join(root, '.dopame-' + randomUUID() + '.txn');
    let journalTemporary: string | undefined;
    let prepared = false;
    let mayClean = true;
    try {
      for (const entry of entries) if (existsSync(entry.file)) {
        entry.backup = join(dirname(entry.file), '.dopame-' + randomUUID() + '.bak');
        linkSync(entry.file, entry.backup);
      }
      // Body, metadata and old-generation hard links are durable before the
      // recovery record. No published pathname changes before this point.
      for (const parent of new Set(entries.map(entry => dirname(entry.file)))) syncDirectory(parent);
      const value: Journal = { version: 1, entries: entries.map(entry => ({
        file: name(entry.file),
        temporary: entry.temporary && name(entry.temporary),
        backup: entry.backup && name(entry.backup),
      })) };
      journalTemporary = stage(journal, JSON.stringify(value));
      renameSync(journalTemporary, journal);
      prepared = true;
      mayClean = false;
      syncDirectory(root);
      for (const entry of entries) {
        if (entry.temporary) renameSync(entry.temporary, entry.file);
        else remove(entry.file);
      }
      for (const parent of new Set(entries.map(entry => dirname(entry.file)))) syncDirectory(parent);
      remove(journal);
      syncDirectory(root);
      mayClean = true;
    } catch (error) {
      if (prepared && existsSync(journal)) {
        recoverJournal(journal);
        mayClean = true;
      }
      throw error;
    } finally {
      // If rollback or its fsync failed, retain the record and backups so a
      // later request or launch can recover instead of discarding old bytes.
      if (mayClean) cleanup([journalTemporary ?? null, ...entries.flatMap(entry => [entry.temporary, entry.backup])]);
    }
  }

  function replace(changes: Change[]) {
    return run(() => {
      const entries: Entry[] = [];
      try {
        for (const change of changes) entries.push({
          file: resolve(change.file), temporary: stage(change.file, change.value, change.encoding), backup: null,
        });
      } catch (error) {
        cleanup(entries.map(entry => entry.temporary));
        throw error;
      }
      if (entries.length > 1) transact(entries);
      else if (entries.length === 1) {
        const entry = entries[0];
        try {
          renameSync(entry.temporary!, entry.file);
          syncDirectory(dirname(entry.file));
        } finally { remove(entry.temporary!); }
      }
    });
  }

  function removeFiles(files: string[]) {
    return run(() => {
      const entries = files.map(file => {
        name(file);
        return { file: resolve(file), temporary: null, backup: null };
      });
      if (entries.length > 1) transact(entries);
      else if (entries.length === 1) {
        remove(entries[0].file);
        syncDirectory(dirname(entries[0].file));
      }
    });
  }

  locked(() => {
    recover();
    // A kill before the recovery record exists leaves only unpublished files.
    purgeStaging(root);
  });
  return { read: run, write: run, replace, removeFiles };
}

export type WikiStorage = ReturnType<typeof openWikiStorage>;
