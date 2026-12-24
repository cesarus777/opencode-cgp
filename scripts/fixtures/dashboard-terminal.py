"""Drive the dashboard beside a native OpenCode client in an independent PTY."""
import codecs
import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import time
import urllib.request

import pyte

connection = json.load(open(sys.argv[1]))
master, slave = pty.openpty()
original = termios.tcgetattr(slave)
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 180, 0, 0))
screen = pyte.Screen(180, 50)
stream = pyte.Stream(screen)
decoder = codecs.getincrementaldecoder("utf-8")("replace")
env = {**connection["env"], "TERM": "xterm-256color", "CONTEXT_GUARD_PASSWORD": connection["password"]}
command = [connection["runtime"], connection["cli"], "dashboard", "tui", "--server", connection["url"], "--directory", connection["project"]]
child = subprocess.Popen(command, cwd=connection["project"], env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
output = ""
native_master, native_slave = pty.openpty()
fcntl.ioctl(native_slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
native_child = None
native_ready = False


def pump(seconds=0.3):
    global output, native_ready
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        ready = select.select([master] + ([native_master] if native_child is not None else []), [], [], 0.05)[0]
        if native_master in ready:
            try:
                native_data = os.read(native_master, 65536)
                native_ready = native_ready or b"\x1b[?1049h" in native_data
                if b"\x1b[6n" in native_data:
                    os.write(native_master, b"\x1b[1;1R")
                if b"\x1b[c" in native_data:
                    os.write(native_master, b"\x1b[?1;2c")
                # Native output may contain provider content: never retain/capture it.
            except OSError:
                pass
        if master in ready:
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            text = decoder.decode(data)
            output += text
            assert connection["password"] not in output, "credential privacy"
            assert connection["canary"] not in output, "content privacy"
            stream.feed(text)
            if b"\x1b[6n" in data:
                os.write(master, b"\x1b[1;1R")
            if b"\x1b[c" in data:
                os.write(master, b"\x1b[?1;2c")


def frame():
    return "\n".join(screen.display)


def expect(text):
    for _ in range(150):
        pump(0.2)
        if text in " ".join(frame().split()):
            return
        assert child.poll() is None, "standalone CLI exited before expected screen"
    os.makedirs(os.path.dirname(connection["capture"]), exist_ok=True)
    with open(connection["capture"], "w") as capture:
        capture.write(frame())
    raise AssertionError("Standalone dashboard did not show " + text)


def key(value):
    os.write(master, value.encode())
    pump(0.4)


def action(name):
    with urllib.request.urlopen(connection["url"] + "/__test/" + name, timeout=45) as response:
        return json.load(response)


def resize(cols, rows):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    screen.resize(rows, cols)
    os.killpg(child.pid, signal.SIGWINCH)
    pump(1)


try:
    expect("Context Guard")
    expect("monitored 3")
    # The compact family rail clips model identities; the inspector exposes
    # the complete model for the selected session.
    for _ in range(3):
        if "synthetic/beta" in frame():
            break
        key("j")
    expect("synthetic/beta")
    key("\x1b[H")
    native_child = subprocess.Popen(
        [connection["binary"], "--server", connection["url"], "--session", connection["ids"][0], connection["project"]],
        cwd=connection["project"], env=env, stdin=native_slave, stdout=native_slave, stderr=native_slave, start_new_session=True,
    )
    for _ in range(100):
        pump(0.2)
        assert native_child.poll() is None, "native OpenCode client must remain running beside dashboard"
        if native_ready:
            break
    assert native_ready, "native TUI must initialize its independent terminal"
    key("2")
    action("prompt")
    expect("performance streaming")
    expect("live TPS")
    expect("TPS: tokens per second")
    expect("TTFT: time to first output")
    expect("Diagnostic codes and accounting")
    key("\x1b[6~")
    expect("measurement.provenance: provider-normalized")
    key("\x1b[6~")
    expect("performance.")
    key("1")
    for cols, rows in [(80, 24), (40, 20), (20, 12)]:
        resize(cols, rows)
        expect("q quit")
        expect("detail")
        for _ in range(3):
            assert any(line.startswith("> ") and "#" in line for line in screen.display), "selected overview identity must stay visible"
            key("j")
        if cols >= 40:
            for position in [1, 2, 3]:
                expect("#" + str(position))
    resize(180, 50)
    # Select root and both concurrent children by their full scalar identity.
    for session_id in connection["ids"]:
        key("/")
        key(session_id)
        key("\r")
        key("j")
        key("2")
        expect("Session ID: " + session_id)
        key("3")
        expect("History: ready")
        expect("Matched requests")
        baseline = action("counts")
        for name in ["Avg model", "Avg session", "TTFT", "Request throughput", "Cumulative output", "Avg decode", "Live TPS"]:
            key("\x1b[C")
            expect(name)
        key("]")
        after = action("counts")
        # The production controller refreshes inventory/history every 30 seconds.
        assert after["historyReads"] - baseline["historyReads"] <= after["inventoryReads"] - baseline["inventoryReads"], "metric/sample changes must not add history reads beyond periodic refresh"
        assert action("counts")["streams"] == baseline["streams"], "navigation must not add streams"
        key("1")
        key("/")
        # Clear search in the editor.
        key("\x7f" * len(session_id))
        key("\r")
    key("3")
    for minutes in [60, 1440, 10080, 5]:
        key("w")
        expect(str(minutes) + " minutes")
        expect("History: ready")
    for mode, message in [("unsupported", "History service is unavailable"), ("transient", "History could not be loaded"), ("timeout", "History request timed out")]:
        action("history-" + mode)
        key("r")
        expect(message)
        expect("Showing previous results")
        expect("last loaded")
        assert "private-history-error-canary" not in output, "history error privacy"
        action("history-none")
        key("r")
        expect("History: ready")
        assert "Showing previous results" not in frame(), "retry clears stale history warning"
    print("PASS: standalone history missing capability, transient failure, timeout, retained results and retry")
    action("analytics")
    key("4")
    expect("Models")
    expect("ready")
    expect("synthetic/alpha")
    expect("synthetic/beta")
    key("\r")
    expect("Weighted request TPS")
    baseline = action("counts")
    for name in ["TTFT median", "TTFT p95", "Completed requests", "Reported output", "Weighted request TPS"]:
        key("\x1b[C")
        expect(name)
    key("]")
    after = action("counts")
    assert after["analyticsReads"] - baseline["analyticsReads"] <= after["inventoryReads"] - baseline["inventoryReads"], "metric/bucket navigation must not add analytics reads beyond periodic refresh"
    key("d")
    expect("Request page 1")
    key("d")
    resize(80, 50)
    expect("Weighted request TPS")
    resize(180, 60)
    expect("Weighted request TPS")
    rows = [line for line in screen.display if "│" in line]
    assert len(rows) == 6 and len({line.index("│") for line in rows}) == 1, "model chart axes align after resize"
    key("\x1b")
    expect("Model page 1")
    key("?")
    expect("keyboard help")
    key("\x1b")
    resize(24, 12)
    expect("? help")
    resize(100, 36)
    key("1")
    action("stop")
    expect("stale")
    expect("pressure unknown")
    key("2")
    expect("Last measured 1.2k/128.0k")
    action("start")
    key("r")
    expect("monitored 3")
    expect("live")
    pump(5)
    action("verify")
    key("3")
    key("r")
    expect("History: ready")
    expect("partial")
    key("q")
    child.wait(timeout=10)
    pump()
    assert child.returncode == 0, "normal quit status"
    assert native_child.poll() is None, "dashboard exit must not stop native OpenCode"
    restored = termios.tcgetattr(slave)
    assert restored[3] & (termios.ICANON | termios.ECHO) == original[3] & (termios.ICANON | termios.ECHO), "raw mode restored"
    assert "\x1b[?1049l" in output, "alternate screen restored"
    assert "\x1b[?25h" in output, "cursor restored"
    for exit_mode in ["ctrl-c", "sigterm"]:
        screen.reset()
        output = ""
        child = subprocess.Popen(command, cwd=connection["project"], env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
        expect("monitored 3")
        if exit_mode == "ctrl-c":
            key("\x03")
        else:
            os.killpg(child.pid, signal.SIGTERM)
        for _ in range(50):
            pump(0.1)
            if child.poll() is not None:
                break
        child.wait(timeout=3)
        pump()
        assert child.returncode == 0, "signal shutdown status"
        assert termios.tcgetattr(slave)[3] == original[3], "signal raw mode restored"
        assert "\x1b[?1049l" in output and "\x1b[?25h" in output, "signal screen/cursor restored"
    print("PASS: standalone PTY navigation, all metrics/windows, root/children, resize, restart, privacy and restoration")
finally:
    if native_child is not None and native_child.poll() is None:
        os.killpg(native_child.pid, signal.SIGTERM)
        try:
            native_child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(native_child.pid, signal.SIGKILL)
            native_child.wait()
    if child.poll() is None:
        os.killpg(child.pid, signal.SIGTERM)
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
    os.close(master)
    os.close(slave)
    os.close(native_master)
    os.close(native_slave)
