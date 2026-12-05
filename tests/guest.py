#!/usr/bin/env python3
"""Run against a logged-in development VM with the chosen app already installed."""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import socket
import subprocess
import tempfile
import time
from uuid import uuid4

BOOT_TIMEOUT = 120


def command(*arguments, stdin=None):
    completed = subprocess.run(["acdev", *arguments], input=stdin, text=True, capture_output=True, timeout=45)
    if completed.returncode:
        raise RuntimeError(f"acdev {' '.join(arguments)}: {completed.stderr.strip()}")
    return completed.stdout.strip()


def evaluate(window, source):
    return json.loads(command("eval", window, "-", "--session", "vm", stdin=source))


def windows(app_id):
    listing = command("webs", "--session", "vm")
    names = []
    for line in listing.splitlines():
        columns = line.split(maxsplit=4)
        if len(columns) >= 4 and columns[1] == 'app' and columns[3].isdigit():
            if columns[2] == app_id or columns[2].startswith(app_id + '#'):
                names.append(columns[0])
    return list(dict.fromkeys(names))


def eventually(check, condition, timeout=60):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        try:
            if check():
                return
        except (RuntimeError, json.JSONDecodeError) as error:
            last = error
        time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for {condition}; last error: {last}")


def assert_page(web, source, condition, timeout=60):
    eventually(lambda: evaluate(web, source), condition, timeout)


def ready_window(app_id, source, condition, exclude=()):
    chosen = []
    def check():
        # Startup page names can change from process IDs to window numbers.
        # Re-read NAME rather than keeping the first provisional identifier.
        for web in windows(app_id):
            if web in exclude:
                continue
            try:
                if evaluate(web, source):
                    chosen[:] = [web]
                    return True
            except (RuntimeError, json.JSONDecodeError):
                continue
        return False
    eventually(check, condition, BOOT_TIMEOUT)
    return chosen[0]


def open_app(app_id):
    if not windows(app_id):
        evaluate("desktop", f'void import("acde:apps").then(({{apps}}) => apps.open({json.dumps(app_id)})); true')
    return ready_window(app_id, "!!document.body && document.readyState === 'complete'", f"{app_id} page ready")


def close_app(app_id):
    evaluate("desktop", f"""import('acde:windows').then(async ({{windows}}) => {{
      for (const window of windows.list().filter(window => window.appId === {json.dumps(app_id)} || window.appId?.startsWith({json.dumps(app_id + '#')}))) {{
        await windows.close(window.id);
      }}
      return true;
    }})""")
    eventually(lambda: len(windows(app_id)) == 0, f"all {app_id} windows to exit")


def close_window(web, app_id):
    title = 'Closing test window ' + uuid4().hex
    evaluate(web, f'(document.title={json.dumps(title)},true)')
    assert_page('desktop', f"""import('acde:windows').then(async ({{windows}}) => {{
      const target = windows.list().find(window => window.title === {json.dumps(title)});
      if (!target) return false;
      await windows.close(target.id);
      return true;
    }})""", 'native window close request')
    eventually(lambda: web not in windows(app_id), 'second window closed before native file drag')


def click(web, selector):
    success = evaluate(web, f"""(() => {{
      const element = document.querySelector({json.dumps(selector)});
      if (!element || element.disabled) return false;
      element.click();
      return true;
    }})()""")
    if not success:
        raise RuntimeError(f"Unavailable control in {web}: {selector}")


def fill(web, selector, value):
    success = evaluate(web, f"""(() => {{
      const element = document.querySelector({json.dumps(selector)});
      if (!element) return false;
      element.focus();
      element.value = {json.dumps(value)};
      element.dispatchEvent(new Event('input', {{bubbles:true}}));
      element.dispatchEvent(new Event('change', {{bubbles:true}}));
      return true;
    }})()""")
    if not success:
        raise RuntimeError(f"Unavailable input in {web}: {selector}")


def file_test(path, needle=None, absent=False):
    quoted_path = shlex.quote(path)
    if absent:
        script = f"test ! -e {quoted_path}"
    elif needle is None:
        script = f"test -s {quoted_path}"
    else:
        script = f"rg -Fq -- {shlex.quote(needle)} {quoted_path} || grep -Fq -- {shlex.quote(needle)} {quoted_path}"
    try:
        command("vm", "run", script)
        return True
    except RuntimeError:
        return False


def stored_path(directory, title, metadata=False):
    pattern = '*.meta' if metadata else '*.tid'
    script = (f"find {shlex.quote(directory)} -type f -name {shlex.quote(pattern)} "
              f"-exec grep -lFx -- {shlex.quote('title: ' + title)} {{}} +")
    matches = command('vm', 'run', script).splitlines()
    assert len(matches) == 1, (title, matches)
    return matches[0]


def open_tiddler(web, title):
    fill(web, ".tc-sidebar-search input.tc-popup-handle", title)
    selector = ".tc-search-drop-down a.tc-tiddlylink"
    assert_page(web, f"[...document.querySelectorAll({json.dumps(selector)})].some(a=>a.textContent.trim()==={json.dumps(title)})", "tiddler search link")
    evaluate(web, f"([...document.querySelectorAll({json.dumps(selector)})].find(a=>a.textContent.trim()==={json.dumps(title)}).click(),true)")


def native_image_drop(web, local, image_name, qmp_socket):
    """Use the guest's file manager and virtual mouse, without acdev's page IDs."""
    guest_file = f"/home/tester/Downloads/{image_name}"
    command("vm", "push", str(local), guest_file)
    files = open_app("files")
    assert_page(files, """(() => {
      const button = [...document.querySelectorAll('button')].find(b=>b.title==='/home/tester/Downloads');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    })()""", "file-manager Downloads sidebar ready")
    target_title = f"TiddlyWiki drag target {image_name}"
    evaluate(web, f"(document.title={json.dumps(target_title)},true)")
    layout_source = f"""import('acde:windows').then(async ({{windows}}) => {{
      const target = windows.list().find(w => w.title === {json.dumps(target_title)});
      const files = windows.list().find(w => w.appId === 'files');
      if (!target || !files) return false;
      await windows.place(target.id, [490,70,780,620]);
      await windows.place(files.id, [10,70,470,620]);
      await windows.focus(target.id);
      await windows.focus(files.id);
      return true;
    }})"""
    assert_page("desktop", layout_source, "native window layout")
    assert_page(files, """(() => {
      const button = [...document.querySelectorAll('button')].find(b=>b.title==='刷新');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    })()""", "file-manager refresh control ready")
    row_source = f"""(() => {{
      const row = [...document.querySelectorAll('button[draggable]')].find(b => b.title === {json.dumps(image_name)});
      if (!row) return null;
      row.scrollIntoView({{block:'center'}});
      const r = row.getBoundingClientRect();
      const icon = row.querySelector('svg,img')?.getBoundingClientRect();
      return {{x:icon?.width ? icon.x+icon.width/2 : r.x+Math.min(18,r.width/2),
               y:icon?.height ? icon.y+icon.height/2 : r.y+r.height/2,draggable:row.draggable}};
    }})()"""
    assert_page(files, f"!!({row_source})", "image file in manager")
    point = evaluate(files, row_source)
    layout = evaluate("desktop", "import('acde:windows').then(({windows})=>({windows:windows.list(),width:innerWidth,height:innerHeight}))")
    file_window = next(w for w in layout["windows"] if w["appId"] == "files")
    target = next(w for w in layout["windows"] if w["title"] == target_title)
    start = (file_window["rect"]["x"] + point["x"], file_window["rect"]["y"] + point["y"])
    end = (target["rect"]["x"] + 530, target["rect"]["y"] + 400)
    evaluate(files, 'window.getSelection()?.removeAllRanges();true')
    print(f'TRACE native drag from {start} to {end}, draggable={point["draggable"]}', flush=True)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(10)
        connection.connect(qmp_socket)
        with connection.makefile("rwb") as stream:
            stream.readline()
            def qmp(method, arguments=None):
                stream.write((json.dumps({"execute":method, **({"arguments":arguments} if arguments else {})}) + "\n").encode())
                stream.flush()
                while True:
                    reply = json.loads(stream.readline())
                    if "return" in reply:
                        return reply["return"]
                    if "error" in reply:
                        raise RuntimeError(reply["error"])
            qmp("qmp_capabilities")
            def move(x, y):
                qmp("input-send-event", {"events":[
                    {"type":"abs", "data":{"axis":"x", "value":round(x/(layout["width"]-1)*32767)}},
                    {"type":"abs", "data":{"axis":"y", "value":round(y/(layout["height"]-1)*32767)}}]})
            def button(down):
                qmp("input-send-event", {"events":[{"type":"btn", "data":{"button":"left", "down":down}}]})
            move(*start)
            time.sleep(1)
            button(True)
            try:
                time.sleep(1)
                for step in range(1,26):
                    move(*(a + (b-a)*step/25 for a,b in zip(start,end)))
                    time.sleep(.16)
                time.sleep(1)
            finally:
                button(False)
    assert_page(web, f"($tw.wiki.getTiddlerText('$:/Import') || '').includes({json.dumps(image_name)})", "native PNG drop in the target window")
    print("PASS real guest file-manager drag delivered a PNG to TiddlyWiki", flush=True)


def verify_wiki(data_dir, qmp_socket=None):
    app_id = "tiddlywiki"
    marker = uuid4().hex[:8]
    title = f"Acceptance-{marker}"
    tag = f"AcceptanceTag-{marker}"
    image_name = f"Acceptance-{marker}.png"
    png = Path(__file__).with_name("image-import.png").read_bytes()
    image_selector = json.dumps(f'[data-tiddler-title="{image_name}"] img')
    decoded_image = f"""(() => {{
      const image = document.querySelector({image_selector});
      return image?.complete && image.naturalWidth === 256 && image.naturalHeight === 160;
    }})()"""
    clean = "!!window.$tw?.syncer && !window.$tw.syncer.isDirty()"
    text_selector = "textarea.tc-edit-texteditor-body"
    save_selector = 'button[aria-label="Confirm changes to this tiddler"]'
    entry = f'[data-tiddler-title="{title}"]'
    close_app(app_id)
    started = time.monotonic()
    web = open_app(app_id)
    assert_page(web, f'{clean} && !!document.querySelector(\'button[aria-label="Server status"]\')', "ready server wiki", timeout=BOOT_TIMEOUT)
    print(f'PASS first window server ready after {time.monotonic() - started:.1f}s', flush=True)
    orig = set(windows(app_id))
    assert_page(web, '!!document.querySelector("[data-dopame-new-window]")', "Dopame window control")
    click(web, "[data-dopame-new-window]")
    second = ready_window(app_id, clean, "window B finished boot", exclude=orig)
    print("PASS window B finished boot", flush=True)
    click(web, 'button[aria-label="new tiddler"]')
    assert_page(web, "!!document.querySelector('input.tc-titlebar')", "article editor")
    fill(web, "input.tc-titlebar", title)
    fill(web, text_selector, f"Initial {marker} content")
    fill(web, ".tc-edit-tags input", tag)
    click(web, ".tc-add-tag-button button")
    click(web, save_selector)

    eventually(lambda: stored_path(data_dir, title), 'created title in a .tid file')
    path = stored_path(data_dir, title)
    eventually(lambda: file_test(path, f"Initial {marker} content") and file_test(path, tag), "created .tid with content and tag")
    assert_page(web, clean, "window A saved")
    assert_page(second, f'window.$tw?.wiki.getTiddler({json.dumps(title)})?.fields.text === "Initial {marker} content"',
                "window B fetched the entry from the server")
    print("PASS window B fetched the entry from the server", flush=True)

    click(web, f'{entry} button[aria-label="Edit this tiddler"]')
    fill(web, text_selector, f"Edited {marker} distinct article")
    click(web, save_selector)
    eventually(lambda: file_test(path, f"Edited {marker} distinct article"), "updated .tid")
    fill(web, ".tc-sidebar-search input.tc-popup-handle", f"{marker} distinct")
    assert_page(web, f"document.querySelector('.tc-search-drop-down')?.textContent.includes({json.dumps(title)})", "content search result")
    click(web, f"{entry} .tc-tag-label")
    assert_page(web, f"document.querySelector({json.dumps(entry + ' .tc-drop-down')})?.textContent.includes({json.dumps(title)})",
                "associated tag popup")
    print("PASS associated tag popup", flush=True)

    close_window(second, app_id)

    with tempfile.TemporaryDirectory(prefix="tw-acceptance-") as temporary:
        local = Path(temporary) / image_name
        local.write_bytes(png)
        if qmp_socket:
            native_image_drop(web, local, image_name, qmp_socket)
        else:
            command("drop", web, str(local), "--session", "vm")
    assert_page(web, "[...document.querySelectorAll('[data-tiddler-title=\"$:/Import\"] button')].some(b=>b.textContent.trim()==='Import')", "image import dialog")
    evaluate(web, """Array.from(document.querySelectorAll('[data-tiddler-title="$:/Import"] button')).find(b=>b.textContent.trim()==='Import').click();true""")
    evaluate(web, f"Array.from(document.querySelectorAll('a')).find(a=>a.textContent.trim()==={json.dumps(image_name)}).click();true")
    assert_page(web, decoded_image, "decoded newly imported PNG")
    eventually(lambda: stored_path(data_dir, image_name, metadata=True), 'image metadata committed')
    image_path = stored_path(data_dir, image_name, metadata=True).removesuffix('.meta')
    eventually(lambda: file_test(image_path) and file_test(image_path + '.meta'), "separate PNG and metadata on disk")
    print("PASS separate PNG and metadata on disk", flush=True)
    image_tag = f'ImageTag-{marker}'
    click(web, f'[data-tiddler-title="{image_name}"] button[aria-label="Edit this tiddler"]')
    fill(web, '.tc-edit-tags input', image_tag)
    click(web, '.tc-add-tag-button button')
    click(web, save_selector)
    assert_page(web, clean, 'existing image and metadata saved together')
    eventually(lambda: file_test(image_path + '.meta', image_tag), 'updated existing image metadata on disk')
    print('PASS existing PNG and metadata updated through the sandboxed backend', flush=True)
    evaluate(web, "window.$tw.wiki.addTiddler({title:'$:/config/SyncPollingInterval',text:'3500'});true")
    assert_page(web, clean, "knowledge-base setting saved")
    close_app(app_id)
    web = open_app(app_id)
    assert_page(web, f'{clean} && window.$tw?.wiki.tiddlerExists({json.dumps(image_name)})', "image tiddler after full reopen", timeout=BOOT_TIMEOUT)
    open_tiddler(web, image_name)
    assert_page(web, decoded_image, "decoded same PNG after full reopen")
    assert_page(web, f'window.$tw.wiki.getTiddler({json.dumps(image_name)}).fields.tags.includes({json.dumps(image_tag)})', 'updated image tag after reopen')
    print("PASS decoded PNG after full reopen", flush=True)
    assert_page(web, "window.$tw.wiki.getTiddlerText('$:/config/SyncPollingInterval') === '3500'", "knowledge-base setting after full reopen")
    print("PASS knowledge-base setting survives complete close and reopen", flush=True)

    open_tiddler(web, title)
    click(web, f'{entry} button[aria-label="Edit this tiddler"]')
    click(web, 'button[aria-label="Delete this tiddler"]')
    assert_page(web, "!!document.querySelector('dialog[data-dopame-delete][open]')", "Dopame delete confirmation")
    evaluate(web, """Array.from(document.querySelectorAll('dialog[data-dopame-delete] button')).find(button=>button.textContent.trim().toLowerCase()==='delete').click();true""")
    eventually(lambda: file_test(path, absent=True), "removed .tid")
    assert_page(web, clean, "successful deletion synced")
    assert_page(web, f"window.$tw.wiki.filterTiddlers('[is[draft]]').every(draft=>window.$tw.wiki.getTiddler(draft).fields['draft.of'] !== {json.dumps(title)})", "deleted entry draft is closed")
    print(f"PASS TiddlyWiki {marker}: server state, .tid CRUD, tag and search, second-window sync, separate image and reopen", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tiddlers-dir", required=True)
    parser.add_argument("--native-drag", action="store_true", help="drag from the real file manager through the VM's QMP socket")
    parser.add_argument("--qmp-socket", help="defaults to $ACDEV_VM_DIR/run/qmp.sock")
    args = parser.parse_args()
    qmp_socket = args.qmp_socket or str(Path(os.environ.get("ACDEV_VM_DIR", Path.home()/".local/share/acdev/vm"))/"run/qmp.sock")
    verify_wiki(args.tiddlers_dir.rstrip("/"), qmp_socket if args.native_drag else None)
