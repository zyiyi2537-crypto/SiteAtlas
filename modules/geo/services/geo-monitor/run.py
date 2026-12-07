"""Own the local browser/monitor/web processes without shell detachment."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import socket
import subprocess
import sys
import time


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--web-port', type=int, default=3010)
    parser.add_argument('--monitor-port', type=int, default=8092)
    parser.add_argument('--browser-port', type=int, default=8091)
    parser.add_argument('--no-web', action='store_true')
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    project = root.parent.parent
    children = []
    logs = []
    commands = [
        ('browser', args.browser_port, root / 'services/browser-service', [sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', str(args.browser_port)]),
        ('monitor', args.monitor_port, root / 'services/monitor-service', [sys.executable, '-m', 'uvicorn', 'monitor_service.main:app', '--host', '127.0.0.1', '--port', str(args.monitor_port)]),
    ]
    if not args.no_web:
        commands.append(('web', args.web_port, project, ['node', 'node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', str(args.web_port)]))
    for name, port, _, _ in commands:
        with socket.socket() as sock:
            if sock.connect_ex(('127.0.0.1', port)) == 0:
                raise SystemExit(f'{name} port {port} is already in use; stop that service before starting the integrated launcher.')
    try:
        for name, port, cwd, command in commands:
            options = {}
            if name != 'web':
                for stream in ('stdout', 'stderr'):
                    handle = (root / 'runtime' / f'{name}.{stream}.log').open('a', encoding='utf-8')
                    logs.append(handle)
                    options[stream] = handle
            child = subprocess.Popen(command, cwd=cwd, env=os.environ.copy(), **options)
            children.append((name, child))
            print(f'{name}: http://127.0.0.1:{port}', flush=True)
        while True:
            for name, child in children:
                if child.poll() is not None:
                    raise RuntimeError(f'{name} exited with {child.returncode}; check runtime logs.')
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for _, child in reversed(children):
            if child.poll() is None:
                if os.name == 'nt':
                    subprocess.run(['taskkill', '/PID', str(child.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                else:
                    child.terminate()
        for _, child in children:
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
        for handle in logs:
            handle.close()


if __name__ == '__main__':
    main()
