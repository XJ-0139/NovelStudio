import argparse
import json
import secrets
import sys
from pathlib import Path
from threading import Thread

from .server import Handler, Server, Workspace
from .storage import Problem
from .workspace_lock import workspace_lock


class DesktopServer(Server):
    daemon_threads = False


def main():
    parser = argparse.ArgumentParser(description="Novel Studio 桌面版后台服务")
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--no-sample", action="store_true")
    args = parser.parse_args()
    try:
        with workspace_lock(args.data):
            workspace = Workspace(args.data, sample=not args.no_sample)
            try:
                with DesktopServer(("127.0.0.1", 0), Handler) as server:
                    server.app = workspace
                    server.desktop_token = secrets.token_urlsafe(32)
                    worker = Thread(target=server.serve_forever)
                    worker.start()
                    try:
                        print(json.dumps({"port": server.server_port, "token": server.desktop_token}), flush=True)
                        sys.stdin.buffer.read()
                    finally:
                        server.shutdown()
                        worker.join()
            finally:
                workspace.close()
    except Problem as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
