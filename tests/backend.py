#!/usr/bin/env python3
"""Exercise two independent Bun backends sharing a disposable wiki directory."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
from threading import Barrier, Event
import time
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

REPO = Path(__file__).resolve().parents[1]
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQSPgPAAILAXj2lH/NAAAAAElFTkSuQmCC')


def stored_file(data, title, metadata=False):
    pattern = '*.meta' if metadata else '*.tid'
    matches = [path for path in (data / 'wiki/tiddlers').rglob(pattern)
               if f'title: {title}' in path.read_text().split('\n\n', 1)[0].splitlines()]
    assert len(matches) == 1, (title, matches)
    return matches[0]


def stored_image(data, title):
    return stored_file(data, title, metadata=True).with_suffix('')


class Backend:
    def __init__(self, data, log, *, preload=None, environment=None):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            self.port = sock.getsockname()[1]
        self.log = open(log, 'a')
        self.data = data
        self.preload = preload
        self.environment = environment or {}
        try:
            self.start()
        except BaseException:
            if hasattr(self, 'process'):
                self.stop(forced=True)
            self.log.close()
            raise

    def start(self):
        arguments = ['bun']
        if self.preload:
            arguments.extend(['--preload', str(self.preload)])
        self.process = subprocess.Popen([*arguments, str(REPO / 'server.ts')],
            cwd=REPO, env={**os.environ, **self.environment, 'ACDE_APP_DATA': str(self.data), 'PORT': str(self.port)},
            stdout=self.log, stderr=self.log, start_new_session=True)
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            try:
                if self.request('/status')[0] == 200:
                    return
            except OSError:
                pass
            if self.process.poll() is not None:
                raise AssertionError('Backend exited; inspect its log')
            time.sleep(.05)
        raise AssertionError('Backend did not start')

    def request(self, path, method='GET', fields=None):
        data = json.dumps(fields, ensure_ascii=False).encode() if fields is not None else None
        request = Request(f'http://127.0.0.1:{self.port}{path}', data=data, method=method,
            headers={'Content-Type': 'application/json', 'X-Requested-With': 'TiddlyWiki'})
        try:
            response = urlopen(request, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            return response.status, response.headers, response.read()

    def put(self, title, text, **fields):
        status, headers, _ = self.request('/recipes/default/tiddlers/' + quote(title, safe=''),
            'PUT', {'title': title, 'text': text, **fields})
        assert status == 204, (title, status)
        return headers['Etag']

    def get(self, title):
        status, _, body = self.request('/recipes/default/tiddlers/' + quote(title, safe=''))
        assert status == 200, (title, status, body)
        return json.loads(body)

    def stop(self, forced=False):
        if self.process.poll() is None:
            os.killpg(self.process.pid, signal.SIGKILL if forced else signal.SIGTERM)
            self.process.wait(timeout=10)


def run(full_disk=False):
    with tempfile.TemporaryDirectory(prefix='tiddlywiki-backend-') as temporary:
        root = Path(temporary)
        data = root / 'data'
        data.mkdir()
        mounted = False
        backends = []
        try:
            if full_disk:
                subprocess.run(['mount', '-t', 'tmpfs', '-o', 'size=8M', 'tmpfs', str(data)], check=True)
                mounted = True
            legacy = data / 'wiki/tiddlers/Legacy.tid'
            legacy.parent.mkdir(parents=True)
            legacy.write_text('title: Legacy entry\n\nOriginal legacy content')
            first = Backend(data, root / 'a.log')
            backends.append(first)
            second = Backend(data, root / 'b.log')
            backends.append(second)
            first.put('Legacy entry', 'Updated legacy content')
            assert 'Updated legacy content' in legacy.read_text()
            assert second.get('Legacy entry')['text'] == 'Updated legacy content'
            expected = {'Legacy entry': 'Updated legacy content'}
            print('PASS existing wiki filenames remain editable in place', flush=True)
            first.put('Filename reuse', 'Imported legacy content')
            imported = stored_file(data, 'Filename reuse')
            for backend in backends:
                backend.stop(forced=True)
            imported.write_text(imported.read_text().replace('title: Filename reuse', 'title: Imported entry', 1))
            for backend in backends:
                backend.start()
            first.put('Filename reuse', 'Independent new entry')
            first.stop(forced=True)
            first.start()
            assert first.get('Imported entry')['text'] == 'Imported legacy content'
            assert first.get('Filename reuse')['text'] == 'Independent new entry'
            expected.update({'Imported entry': 'Imported legacy content', 'Filename reuse': 'Independent new entry'})
            print('PASS imported filenames owned by another title are preserved', flush=True)
            titles = [f'条目 {index}' for index in range(60)] + ['斜线/A', '斜线\\A', 'Emoji 🧪']
            def create(item):
                index, title = item
                text = f'Initial content {index}'
                backends[index % 2].put(title, text, tags=['验收'])
                return title, text
            with ThreadPoolExecutor(max_workers=6) as workers:
                expected.update(workers.map(create, enumerate(titles)))
            for title, text in expected.items():
                assert first.get(title)['text'] == second.get(title)['text'] == text
            print('PASS 63 concurrent creates, cross-process reads, Unicode and colliding filenames', flush=True)
            long_title = '长标题' * 80
            first.put(long_title, 'A long Unicode title is a valid wiki title')
            expected[long_title] = 'A long Unicode title is a valid wiki title'
            assert second.get(long_title)['text'] == expected[long_title]
            print('PASS long Unicode titles survive without filesystem filename limits', flush=True)
            with ThreadPoolExecutor(max_workers=2) as writers:
                for pair in range(12):
                    barrier = Barrier(2)
                    def concurrent_create(writer):
                        title = f'Concurrent-{pair}' + (':entry' if writer == 0 else '?entry')
                        text = f'Writer {writer}, pair {pair}\n' + chr(65 + writer) * 262144
                        barrier.wait()
                        backends[writer].put(title, text)
                        return title, text
                    expected.update(writers.map(concurrent_create, (0, 1)))
            first.stop(forced=True)
            first.start()
            for title, text in expected.items():
                assert first.get(title)['text'] == text
            print('PASS 24 simultaneous colliding-title writes survive a fresh backend restart', flush=True)
            transient = 'Repeated create and delete'
            recipe = '/recipes/default/tiddlers/' + quote(transient, safe='')
            bag = '/bags/default/tiddlers/' + quote(transient, safe='')
            finished = Event()
            statuses = []
            def mutate():
                try:
                    for cycle in range(60):
                        first.put(transient, 'x' * 262144)
                        assert first.request(bag, 'DELETE')[0] == 204
                finally:
                    finished.set()
            def read_during_changes():
                while not finished.is_set() or len(statuses) < 20:
                    statuses.append(second.request(recipe)[0])
            with ThreadPoolExecutor(max_workers=2) as concurrent:
                jobs = [concurrent.submit(mutate), concurrent.submit(read_during_changes)]
                for job in jobs:
                    job.result()
            assert all(status in (200, 404) for status in statuses), statuses
            assert second.request(recipe)[0] == 404
            print(f'PASS 60 concurrent create/delete cycles and {len(statuses)} reads without spurious storage errors', flush=True)
            for title in titles[:20]:
                old = first.get(title)['revision']
                expected[title] = 'Updated ' + title
                second.put(title, expected[title])
                result = first.get(title)
                assert result['text'] == expected[title] and result['revision'] != old
            for title in titles[20:32]:
                assert first.request('/bags/default/tiddlers/' + quote(title, safe=''), 'DELETE')[0] == 204
                assert second.request('/recipes/default/tiddlers/' + quote(title, safe=''))[0] == 404
                del expected[title]
            first.put('图片.png', base64.b64encode(PNG).decode(), type='image/png')
            image = stored_image(data, '图片.png')
            assert image.read_bytes() == PNG
            assert image.with_name(image.name + '.meta').is_file()
            print('PASS edits change revisions, deletions propagate, PNG and metadata are separate files', flush=True)
            for cycle in range(6):
                title = f'Committed before kill {cycle}'
                expected[title] = f'Recovery round {cycle}'
                first.put(title, expected[title])
                first.stop(forced=True)
                assert second.get(title)['text'] == expected[title]
                first.start()
                for key, value in expected.items():
                    assert first.get(key)['text'] == value
                assert base64.b64decode(first.get('图片.png')['text']) == PNG
            print('PASS six SIGKILL/restart cycles retain every acknowledged entry and byte-exact PNG', flush=True)
            if full_disk:
                filler = data / 'filler'
                with filler.open('wb', buffering=0) as output:
                    try:
                        while True:
                            output.write(b'x' * 4096)
                            output.flush()
                    except OSError as error:
                        assert error.errno == 28
                status, _, _ = first.request('/recipes/default/tiddlers/' + quote(titles[0], safe=''), 'PUT',
                    {'title': titles[0], 'text': 'This must not be acknowledged'})
                assert status == 507, status
                assert second.get(titles[0])['text'] == expected[titles[0]]
                # Leave room for a replacement PNG, but not its large metadata.
                # A failed two-file save must not replace the acknowledged image.
                with filler.open('r+b') as output:
                    output.truncate(max(0, filler.stat().st_size - 8192))
                image = stored_image(data, '图片.png')
                previous_metadata = image.with_name(image.name + '.meta').read_bytes()
                status, _, _ = first.request('/recipes/default/tiddlers/' + quote('图片.png', safe=''), 'PUT',
                    {'title': '图片.png', 'type': 'image/png', 'text': base64.b64encode(PNG + b'changed').decode(), 'caption': 'x' * 32768})
                assert status == 507, status
                assert image.read_bytes() == PNG
                assert image.with_name(image.name + '.meta').read_bytes() == previous_metadata
                assert base64.b64decode(second.get('图片.png')['text']) == PNG
                assert not list(image.parent.glob('.dopame-*'))
                print('PASS ENOSPC during image metadata staging preserves the old PNG and metadata', flush=True)
                filler.unlink()
                first.put(titles[0], 'Recovered after disk full')
                assert second.get(titles[0])['text'] == 'Recovered after disk full'
                print('PASS real ENOSPC returns 507, preserves old content, resumes after space is freed', flush=True)
        finally:
            for backend in backends:
                backend.stop()
                backend.log.close()
            if mounted:
                subprocess.run(['umount', str(data)], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--full-disk', action='store_true', help='requires permission to mount a private 8 MiB tmpfs')
    run(parser.parse_args().full_disk)
