// Runs outside the approved command's sandbox. Only this parent writes control
// frames to SSH. The child sees a separate PTY and cannot forge an exit frame.
export const sshSupervisor = String.raw`
import base64
import errno
import os
import pty
import select
import signal
import sys
import time

print("READY", flush=True)
control = os.fdopen(0, "rb", buffering=0, closefd=False)
if control.readline(16) != b"START\n":
    print("CANCELLED", flush=True)
    sys.exit(0)

pid, terminal = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])

deadline = None
stage = 0
frames = bytearray()
pending = bytearray()
connected = True
os.set_blocking(terminal, False)

def emit(frame):
    global connected
    if connected:
        try:
            print(frame, flush=True)
        except BrokenPipeError:
            connected = False

def send_signal(sig):
    try:
        os.killpg(pid, sig)
    except ProcessLookupError:
        pass

def stop():
    global deadline, stage
    if stage == 0:
        pending.clear()
        send_signal(signal.SIGINT)
        stage = 1
        deadline = time.monotonic() + 5

while True:
    if not connected:
        stop()
    reads = [terminal]
    if connected:
        reads.append(0)
    readable, writable, _ = select.select(reads, [terminal] if pending else [], [], 0.05)
    if terminal in readable:
        try:
            data = os.read(terminal, 8192)
            if data:
                emit("DATA " + base64.b64encode(data).decode("ascii"))
        except OSError as error:
            if error.errno != errno.EIO:
                raise
    if 0 in readable:
        chunk = os.read(0, 8192)
        if not chunk:
            connected = False
        frames.extend(chunk)
        while b"\n" in frames:
            line, _, rest = frames.partition(b"\n")
            frames = bytearray(rest)
            if line == b"STOP":
                stop()
            elif line.startswith(b"INPUT ") and stage == 0:
                pending.extend(base64.b64decode(line[6:], validate=True))
        if len(frames) > 1024 * 1024 or len(pending) > 1024 * 1024:
            connected = False
    if terminal in writable and pending:
        try:
            del pending[:os.write(terminal, pending)]
        except OSError as error:
            if error.errno != errno.EIO:
                raise
    ended, status = os.waitpid(pid, os.WNOHANG)
    if ended:
        # After reaping, never signal this numeric PID or group again.
        try:
            os.killpg(pid, 0)
        except ProcessLookupError:
            code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)
            while True:
                try:
                    tail = os.read(terminal, 8192)
                except (BlockingIOError, OSError):
                    break
                if not tail:
                    break
                emit("DATA " + base64.b64encode(tail).decode("ascii"))
            emit("EXIT " + str(code))
        break
    if deadline is not None and time.monotonic() >= deadline:
        if stage == 1:
            send_signal(signal.SIGTERM)
            stage = 2
            deadline = time.monotonic() + 5
        else:
            send_signal(signal.SIGKILL)
            stage = 3
            deadline = None
`;
