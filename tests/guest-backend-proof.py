#!/usr/bin/env python3
"""Run as root inside the disposable Dopame guest to inspect active backends."""
import argparse
import base64
import hashlib
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import time
from urllib.parse import quote
from uuid import uuid4

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQSPgPAAILAXj2lH/NAAAAAElFTkSuQmCC')


class Client(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__('localhost', timeout=15)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(15)
        self.sock.connect(self.path)


def request(socket_path, route, method='GET', fields=None):
    client = Client(socket_path)
    started = time.monotonic()
    try:
        body = None if fields is None else json.dumps(fields).encode()
        client.request(method, route, body, {'Content-Type': 'application/json',
            'X-Requested-With': 'TiddlyWiki'})
        response = client.getresponse()
        body = response.read()
        return response.status, body, round(time.monotonic() - started, 3)
    finally:
        client.close()


def write_probe(socket_path):
    title = 'SandboxDiskProbe-' + uuid4().hex
    recipe = '/recipes/default/tiddlers/' + quote(title, safe='')
    bag = '/bags/default/tiddlers/' + quote(title, safe='')
    statuses = []
    try:
        for caption in ('original', 'updated'):
            status, _, _ = request(socket_path, recipe, 'PUT', {'title': title,
                'type': 'image/png', 'text': base64.b64encode(PNG).decode(), 'caption': caption})
            statuses.append(status)
            assert status == 204, statuses
        status, body, _ = request(socket_path, recipe)
        value = json.loads(body)
        assert status == 200 and base64.b64decode(value['text']) == PNG
        assert value.get('fields', {}).get('caption') == 'updated'
    finally:
        deleted, _, _ = request(socket_path, bag, 'DELETE')
    assert deleted == 204, deleted
    return {'create_status': statuses[0], 'existing_image_update_status': statuses[1],
            'delete_status': deleted, 'byte_exact_readback': True}


def run(writes):
    reports = []
    wrote = False
    for directory in Path('/proc').iterdir():
        if not directory.name.isdigit():
            continue
        try:
            arguments = (directory / 'cmdline').read_bytes().split(b'\0')
            servers = [arg.decode() for arg in arguments if arg.endswith(b'/tiddlywiki/backend/server.js')]
            if not servers:
                continue
            environment = dict(item.split(b'=', 1) for item in
                (directory / 'environ').read_bytes().split(b'\0') if b'=' in item)
            root = directory / 'root'
            sockets = environment.get(b'ACDE_APP_SOCKETS', b'').decode()
            port = environment.get(b'PORT', b'3000').decode()
            socket_path = str(root / sockets.lstrip('/') / (port + '.sock'))
            locks = []
            for descriptor in (directory / 'fd').iterdir():
                try:
                    target = os.readlink(descriptor)
                    if target.endswith('.dopame.lock'):
                        stat = descriptor.stat()
                        locks.append({'path': target, 'device': stat.st_dev, 'inode': stat.st_ino})
                except OSError:
                    pass
            report = {'pid': int(directory.name),
                'data_directory': environment.get(b'ACDE_APP_DATA', b'').decode(),
                'runtime_bun_version': subprocess.check_output([str(directory / 'exe'), '--version'], text=True).strip(),
                'server_sha256': hashlib.sha256((root / servers[0].lstrip('/')).read_bytes()).hexdigest(),
                'locks': locks}
            for route in ('/status', '/'):
                try:
                    status, body, seconds = request(socket_path, route)
                    report[route] = {'status': status, 'bytes': len(body), 'seconds': seconds}
                except Exception as error:
                    report[route] = {'error': repr(error)}
            if writes and not wrote:
                try:
                    report['sandboxed_image_write'] = write_probe(socket_path)
                    wrote = True
                except Exception as error:
                    report['sandboxed_image_write'] = {'error': repr(error)}
            reports.append(report)
        except (OSError, ValueError):
            continue
    print(json.dumps(reports, indent=2))
    if not reports or writes and not wrote:
        raise SystemExit(1)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write-probe', action='store_true',
        help='create, update, read and delete one uniquely named image fixture')
    run(parser.parse_args().write_probe)
