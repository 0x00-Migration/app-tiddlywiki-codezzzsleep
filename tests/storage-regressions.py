#!/usr/bin/env python3
"""Check legacy storage, failed scans, image races and precise process crashes."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import json
from itertools import count
from pathlib import Path
import tempfile
from threading import Barrier, Event
from urllib.parse import quote

from backend import Backend, PNG, REPO, stored_file, stored_image

LARGE_PNG = (REPO / 'tests/image-import.png').read_bytes()


def endpoint(title, bag=False):
    return ('/bags' if bag else '/recipes') + '/default/tiddlers/' + quote(title, safe='')


def caption(tiddler):
    return tiddler.get('fields', {}).get('caption')


class Scenario:
    def __init__(self, evidence, name):
        self.root = Path(tempfile.mkdtemp(prefix=name + '-', dir=evidence))
        self.data = self.root / 'data'
        self.tiddlers = self.data / 'wiki/tiddlers'
        self.tiddlers.mkdir(parents=True)
        self.control = self.root / 'fault.json'
        self.backends = []
        self.sequence = count()

    def backend(self, faults=False):
        backend = Backend(self.data, self.root / f'backend-{next(self.sequence)}.log',
            preload=REPO / 'tests/fs-faults.ts' if faults else None,
            environment={'DOPAME_TEST_FS_FAULT': str(self.control)} if faults else None)
        self.backends.append(backend)
        return backend

    def arm(self, operation, **target):
        self.control.write_text(json.dumps({'operation': operation, **target}))

    def disarm(self):
        self.control.unlink(missing_ok=True)

    def interrupt(self, backend, operation):
        try:
            operation()
        except (OSError, AssertionError):
            pass
        assert backend.process.wait(timeout=10) == -9, 'The injected SIGKILL did not occur'

    def close(self):
        for backend in self.backends:
            backend.stop(forced=True)
            backend.log.close()


def packed_json(s):
    container = s.tiddlers / 'imported.json'
    container.write_text(json.dumps([{'title': 'Packed A', 'text': 'original A'},
                                     {'title': 'Packed B', 'text': 'original B'}]))
    first, second = s.backend(), s.backend()
    first.put('Packed A', 'updated A')
    first.stop(forced=True)
    first.start()
    assert first.get('Packed A')['text'] == 'updated A'
    assert first.get('Packed B')['text'] == second.get('Packed B')['text'] == 'original B'
    barrier = Barrier(2)
    def edit(writer):
        title = 'Packed A' if writer == 0 else 'Packed B'
        for revision in range(20):
            barrier.wait(timeout=10)
            s.backends[writer].put(title, f'writer {writer}, revision {revision}')
    with ThreadPoolExecutor(max_workers=2) as workers:
        list(workers.map(edit, (0, 1)))
    first.stop(forced=True)
    first.start()
    for writer, title in enumerate(('Packed A', 'Packed B')):
        assert first.get(title)['text'] == f'writer {writer}, revision 19'
    assert first.request(endpoint('Packed A', bag=True), 'DELETE')[0] == 204
    first.stop(forced=True)
    first.start()
    assert first.request(endpoint('Packed A'))[0] == 404
    assert first.get('Packed B')['text'] == 'writer 1, revision 19'
    assert [row['title'] for row in json.loads(container.read_text())] == ['Packed B']
    assert second.request(endpoint('Packed B', bag=True), 'DELETE')[0] == 204
    assert not container.exists()
    assert first.request(endpoint('Packed B'))[0] == 404
    return {'concurrent_saves': 40, 'surviving_siblings_after_restart': True}


def concurrent_first_boot(s):
    with ThreadPoolExecutor(max_workers=4) as workers:
        backends = list(workers.map(lambda _: s.backend(), range(4)))
    assert isinstance(json.loads((s.data / 'wiki/tiddlywiki.info').read_text()), dict)
    backends[0].put('Created after simultaneous first boot', 'shared and durable')
    for backend in backends:
        assert backend.get('Created after simultaneous first boot')['text'] == 'shared and durable'
    return {'simultaneous_fresh_backends': len(backends)}


def disk_rename(s):
    first, second = s.backend(), s.backend()
    first.put('Before disk rename', 'content retained')
    assert second.get('Before disk rename')['text'] == 'content retained'
    path = stored_file(s.data, 'Before disk rename')
    path.write_text(path.read_text().replace('title: Before disk rename', 'title: After disk rename', 1))
    for backend in (first, second):
        assert backend.get('After disk rename')['text'] == 'content retained'
        assert backend.request(endpoint('Before disk rename'))[0] == 404
    path.unlink()
    for backend in (first, second):
        assert backend.request(endpoint('After disk rename'))[0] == 404
    return {'old_title_removed_in_both_backends': True}


def failed_scan(s):
    first = s.backend(faults=True)
    good = s.tiddlers / '000-good.tid'
    good.write_text('title: During failed scan\n\nvalid content')
    broken = s.tiddlers / 'zzz-fault'
    broken.mkdir()
    s.arm('read-directory', target=str(broken))
    assert first.request(endpoint('During failed scan'))[0] == 503
    s.disarm()
    assert first.get('During failed scan')['text'] == 'valid content'
    good.unlink()
    assert first.request(endpoint('During failed scan'))[0] == 404
    return {'failed_scan_status': 503, 'recovery_status': 200, 'after_delete': 404}


def malformed_json(s):
    file = s.tiddlers / 'imported.json'
    file.write_text(json.dumps([{'title': 'Recoverable JSON entry', 'text': 'original'}]))
    first, second = s.backend(), s.backend()
    assert first.get('Recoverable JSON entry')['text'] == second.get('Recoverable JSON entry')['text'] == 'original'
    file.write_text('{interrupted JSON write')
    for backend in (first, second):
        status = backend.request(endpoint('Recoverable JSON entry'))[0]
        assert status == 503, f'Malformed storage was reported as HTTP {status} instead of 503'
    file.write_text(json.dumps([{'title': 'Recoverable JSON entry', 'text': 'repaired'}]))
    for backend in (first, second):
        assert backend.get('Recoverable JSON entry')['text'] == 'repaired'
    file.unlink()
    for backend in (first, second):
        assert backend.request(endpoint('Recoverable JSON entry'))[0] == 404
    return {'malformed_file_status': 503, 'repaired_file_status': 200, 'deleted_file_status': 404}


def edge_titles(s):
    first, second = s.backend(), s.backend()
    titles = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '  spaces  ',
              'line\nbreak', 'emoji 🇨🇳👨‍👩‍👦', '.', '../entry', 'x\tspace', 'A\u00a0B']
    for index, title in enumerate(titles):
        first.put(title, f'value {index}')
        assert second.get(title)['text'] == f'value {index}'
    first.stop(forced=True)
    first.start()
    for index, title in enumerate(titles):
        assert first.get(title)['text'] == f'value {index}'
    return {'accepted_and_retained_titles': len(titles)}


def image_race(s):
    first, second, reader = s.backend(), s.backend(), s.backend()
    title = 'Concurrent image.png'
    first.put(title, base64.b64encode(PNG).decode(), type='image/png', caption='small:initial')
    barrier = Barrier(3)
    finished = Event()
    reads = []
    def write(writer):
        body = PNG if writer == 0 else LARGE_PNG
        label = 'small' if writer == 0 else 'large'
        barrier.wait(timeout=10)
        for revision in range(60):
            s.backends[writer].put(title, base64.b64encode(body).decode(),
                                   type='image/png', caption=f'{label}:{revision}')
    def read():
        barrier.wait(timeout=10)
        while not finished.is_set() or len(reads) < 120:
            value = reader.get(title)
            label = caption(value).split(':', 1)[0]
            body = base64.b64decode(value['text'])
            assert body == (PNG if label == 'small' else LARGE_PNG), 'Torn body/metadata read'
            reads.append(label)
    with ThreadPoolExecutor(max_workers=3) as workers:
        reading = workers.submit(read)
        writing = [workers.submit(write, writer) for writer in (0, 1)]
        try:
            for job in writing:
                job.result()
        finally:
            finished.set()
        reading.result()
    return {'concurrent_image_saves': 120, 'consistent_reads': len(reads)}


def type_conversion_race(s):
    first, second = s.backend(), s.backend()
    title = 'Type changing entry'
    first.put(title, 'text:initial', type='text/vnd.tiddlywiki')
    barrier = Barrier(2)
    def save(writer):
        for revision in range(30):
            barrier.wait(timeout=10)
            if writer == 0:
                first.put(title, f'text:{revision}', type='text/vnd.tiddlywiki')
            else:
                second.put(title, base64.b64encode(PNG).decode(), type='image/png', caption=f'image:{revision}')
    with ThreadPoolExecutor(max_workers=2) as workers:
        list(workers.map(save, (0, 1)))
    def latest(backend):
        value = backend.get(title)
        return caption(value) if value['type'] == 'image/png' else value['text']
    for backend in (first, second):
        assert latest(backend) in ('text:29', 'image:29')
        backend.stop(forced=True)
    for backend in (first, second):
        backend.start()
        assert latest(backend) in ('text:29', 'image:29')
    return {'concurrent_text_image_conversions': 60, 'latest_generation_retained': True}


def image_crash(s, operation, suffix, *, new=False, deleting=False, recovery_crash=False):
    first, second = s.backend(faults=True), s.backend()
    title = 'Crash image.png'
    if not new:
        first.put(title, base64.b64encode(PNG).decode(), type='image/png', caption='old caption')
        assert caption(second.get(title)) == 'old caption'
    s.arm(operation, **({'targetSuffix': suffix} if suffix else {}))
    if deleting:
        action = lambda: first.request(endpoint(title, bag=True), 'DELETE')
    else:
        action = lambda: first.put(title, base64.b64encode(LARGE_PNG).decode(),
                                   type='image/png', caption='new caption')
    s.interrupt(first, action)
    if recovery_crash:
        try:
            first.start()
        except AssertionError:
            pass
        assert first.process.wait(timeout=10) == -9, 'Recovery was not interrupted at the restore rename'
    s.disarm()
    for backend in (second,):
        status, _, body = backend.request(endpoint(title))
        assert status == 200 or (status == 404 and (new or deleting)), (status, body)
        if status == 200:
            value = json.loads(body)
            pair = (base64.b64decode(value['text']), caption(value))
            assert pair in ((PNG, 'old caption'), (LARGE_PNG, 'new caption')), 'Mixed image generation'
    first.start()
    status, _, body = first.request(endpoint(title))
    assert status == 200 or (status == 404 and (new or deleting)), (status, body)
    if status == 200:
        value = json.loads(body)
        assert (base64.b64decode(value['text']), caption(value)) in ((PNG, 'old caption'), (LARGE_PNG, 'new caption'))
    for metadata in s.tiddlers.rglob('*.meta'):
        assert metadata.with_suffix('').is_file(), 'Crash left metadata without an image body'
    assert not list((s.data / 'wiki').rglob('.dopame-*')), 'Crash recovery left transaction or staging files'
    return {'precise_sigkill': True, 'restart_status': status, 'interrupted_recovery': recovery_crash}


def image_write_error(s):
    first, second = s.backend(faults=True), s.backend()
    title = 'Write error image.png'
    first.put(title, base64.b64encode(PNG).decode(), type='image/png', caption='old caption')
    image = stored_image(s.data, title)
    metadata = image.with_name(image.name + '.meta')
    old_metadata = metadata.read_bytes()
    s.arm('fail-before-rename', target=str(metadata))
    status, _, _ = first.request(endpoint(title), 'PUT', {'title': title, 'type': 'image/png',
        'text': base64.b64encode(LARGE_PNG).decode(), 'caption': 'new caption'})
    assert status == 507, status
    assert image.read_bytes() == PNG and metadata.read_bytes() == old_metadata
    value = second.get(title)
    assert base64.b64decode(value['text']) == PNG and caption(value) == 'old caption'
    first.stop(forced=True)
    first.start()
    value = first.get(title)
    assert base64.b64decode(value['text']) == PNG and caption(value) == 'old caption'
    assert not list((s.data / 'wiki').rglob('.dopame-*'))
    return {'failed_metadata_rename_status': status, 'old_generation_preserved': True}


def run(evidence, selected):
    evidence.mkdir(parents=True, exist_ok=True)
    reports = []
    cases = [('packed-json', packed_json), ('concurrent-first-boot', concurrent_first_boot),
             ('disk-title-rename', disk_rename), ('failed-scan', failed_scan), ('malformed-json', malformed_json),
             ('edge-titles', edge_titles), ('image-race', image_race), ('image-write-error', image_write_error),
             ('type-conversion-race', type_conversion_race)]
    crashes = [('image-body-crash', 'kill-after-rename', '.png', {}),
               ('image-metadata-crash', 'kill-after-rename', '.png.meta', {}),
               ('image-stage-crash', 'kill-after-stage-sync', None, {}),
               ('new-image-crash', 'kill-after-rename', '.png', {'new': True}),
               ('image-delete-crash', 'kill-after-unlink', '.png', {'deleting': True}),
               ('recovery-crash', 'kill-after-rename', '.png', {'recovery_crash': True}),
               ('committed-image-crash', 'kill-after-unlink', '.txn', {})]
    for name, operation, suffix, options in crashes:
        cases.append((name, lambda s, op=operation, ext=suffix, opts=options: image_crash(s, op, ext, **opts)))
    unknown = set(selected or ()) - {name for name, _ in cases}
    if unknown:
        raise ValueError(f'Unknown scenarios: {sorted(unknown)}')
    for name, check in cases:
        if selected and name not in selected:
            continue
        scenario = Scenario(evidence, name)
        report = {'scenario': name, 'directory': str(scenario.root)}
        try:
            report.update(check(scenario))
            report['pass'] = True
        except Exception as error:
            report.update({'pass': False, 'error': repr(error)})
        finally:
            scenario.close()
        reports.append(report)
        print(json.dumps(report, ensure_ascii=False), flush=True)
    (evidence / 'results.json').write_text(json.dumps(reports, ensure_ascii=False, indent=2) + '\n')
    raise SystemExit(0 if all(row['pass'] for row in reports) else 1)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--evidence-dir', type=Path)
    parser.add_argument('--scenario', action='append', help='run only this scenario; may be repeated')
    arguments = parser.parse_args()
    run(arguments.evidence_dir or Path(tempfile.mkdtemp(prefix='tiddlywiki-storage-')), arguments.scenario)
