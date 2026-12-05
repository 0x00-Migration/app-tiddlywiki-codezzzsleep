// Faults act on real filesystem calls in the test backend, without application
// test hooks. The control file is armed only after the backend has started.
import * as fs from 'node:fs';
import { mock } from 'bun:test';

const readFile = fs.readFileSync;
const readDirectory = fs.readdirSync;
const rename = fs.renameSync;
const unlink = fs.unlinkSync;
const sync = fs.fsyncSync;
const controlFile = process.env.DOPAME_TEST_FS_FAULT;

type Fault = { operation: string; target?: string; targetSuffix?: string };

function fault(): Fault | undefined {
  if (!controlFile) return;
  try { return JSON.parse(readFile(controlFile, 'utf8')); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function matches(current: Fault, path: string) {
  return current.target === path || !!current.targetSuffix && path.endsWith(current.targetSuffix);
}

function renameWithFault(from: fs.PathLike, to: fs.PathLike) {
  const before = fault();
  if (before?.operation === 'fail-before-rename' && matches(before, String(to))) {
    unlink(controlFile!);
    throw Object.assign(new Error('Injected filesystem rename error'), { code: 'ENOSPC' });
  }
  rename(from, to);
  const current = fault();
  if (current?.operation === 'kill-after-rename' && matches(current, String(to))) {
    process.kill(process.pid, 'SIGKILL');
  }
}

function unlinkWithFault(path: fs.PathLike) {
  unlink(path);
  const current = fault();
  if (current?.operation === 'kill-after-unlink' && matches(current, String(path))) {
    process.kill(process.pid, 'SIGKILL');
  }
}

function syncWithFault(descriptor: number) {
  sync(descriptor);
  if (fault()?.operation === 'kill-after-stage-sync') {
    const path = fs.readlinkSync(`/proc/self/fd/${descriptor}`);
    if (/\/\.dopame-[0-9a-f-]{36}$/.test(path)) process.kill(process.pid, 'SIGKILL');
  }
}

function readDirectoryWithFault(...arguments_: any[]) {
  const current = fault();
  if (current?.operation === 'read-directory' && current.target === String(arguments_[0])) {
    throw Object.assign(new Error('Injected filesystem read error'), { code: 'EIO' });
  }
  return (readDirectory as any)(...arguments_);
}

mock.module('node:fs', () => ({
  ...fs,
  default: { ...fs.default, renameSync: renameWithFault, readdirSync: readDirectoryWithFault, unlinkSync: unlinkWithFault, fsyncSync: syncWithFault },
  renameSync: renameWithFault,
  readdirSync: readDirectoryWithFault,
  unlinkSync: unlinkWithFault,
  fsyncSync: syncWithFault,
}));
