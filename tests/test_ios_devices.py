"""Check which simulator scripts/test-ios.py picks from a simulated inventory."""
import importlib.util
from pathlib import Path
import unittest

script = Path(__file__).parent.parent / "scripts" / "test-ios.py"
spec = importlib.util.spec_from_file_location("test_ios", script)
test_ios = importlib.util.module_from_spec(spec)
spec.loader.exec_module(test_ios)


def runtime(*names):
    return [{"name": name, "udid": name, "isAvailable": True} for name in names]


DEVICES = {
    "com.apple.CoreSimulator.SimRuntime.iOS-16-4": runtime("iPhone 14"),
    "com.apple.CoreSimulator.SimRuntime.iOS-18-5": runtime("iPhone 16", "iPad Air"),
    "com.apple.CoreSimulator.SimRuntime.iOS-18-6": runtime("iPhone 16 Pro", "iPad Pro"),
    "com.apple.CoreSimulator.SimRuntime.iOS-26-2": runtime("iPhone 17", "iPad mini"),
    "com.apple.CoreSimulator.SimRuntime.watchOS-26-2": runtime("Apple Watch"),
}


class SelectDevice(unittest.TestCase):
    def test_runtime_newer_than_the_sdk_is_ignored(self):
        self.assertEqual(test_ios.select_device(DEVICES, "iPhone", "18.5\n")[:2], ((18, 6), "iPhone 16 Pro"))
        self.assertEqual(test_ios.select_device(DEVICES, "iPad", "18.5\n")[:2], ((18, 6), "iPad Pro"))

    def test_newest_runtime_with_a_matching_sdk(self):
        self.assertEqual(test_ios.select_device(DEVICES, "iPhone", "26.2")[:2], ((26, 2), "iPhone 17"))

    def test_no_matching_runtime(self):
        with self.assertRaisesRegex(RuntimeError, "iOS 17 to iOS 17"):
            test_ios.select_device(DEVICES, "iPad", "17.5")


if __name__ == "__main__":
    unittest.main()
