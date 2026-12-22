"""Run the reader tests on both iOS device families, keeping both reports."""
import json
import os
from pathlib import Path
import subprocess
import sys


def select_device(devices, family):
    candidates = []
    for runtime, entries in devices.items():
        _, separator, version = runtime.partition(".iOS-")
        if not separator or not all(n.isdigit() for n in version.split("-")):
            continue
        parts = tuple(map(int, version.split("-")))
        if parts[0] < 17:
            continue
        for device in entries:
            if device.get("isAvailable", True) and device["name"].startswith(family):
                candidates.append((parts, device["name"], device["udid"]))
    if not candidates:
        raise RuntimeError(f"No available {family} simulator with iOS 17 or newer")
    return max(candidates)


def run(devices, results):
    failed = []
    for family in ("iPhone", "iPad"):
        try:
            version, name, udid = select_device(devices, family)
            print(f"Testing {name} on iOS {'.'.join(map(str, version))}", flush=True)
            subprocess.run([
                "xcodebuild", "-project", "PDFReader.xcodeproj", "-scheme", "PDFReader",
                "-destination", f"platform=iOS Simulator,id={udid}",
                "-resultBundlePath", str(results / f"{family}.xcresult"), "test",
            ], check=True, timeout=900)
        except (RuntimeError, subprocess.SubprocessError) as error:
            print(f"{family} failed. {error}", file=sys.stderr)
            failed.append(family)
    return int(bool(failed))


if __name__ == "__main__":
    inventory = subprocess.check_output(["xcrun", "simctl", "list", "devices", "available", "-j"])
    sys.exit(run(json.loads(inventory)["devices"], Path(os.environ["RUNNER_TEMP"])))
