import os
from contextlib import contextmanager
from pathlib import Path

from .storage import Problem


@contextmanager
def workspace_lock(root):
    root = Path(root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".workspace.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise Problem("该工作区正在使用。请关闭正在使用它的工作台后再打开。", 409) from error
        yield
