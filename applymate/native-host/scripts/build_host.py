from pathlib import Path
import os
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
subprocess.run([
    sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--noupx",
    "--name", "applymate-bridge", "--paths", str(root.parent), "--distpath", str(root / "dist"),
    "--workpath", str(root / "build"), "--specpath", str(root / "build"), str(root / "host.py"),
], cwd=root, check=True)
output = root / "dist" / "applymate-bridge" / ("applymate-bridge.exe" if os.name == "nt" else "applymate-bridge")
print(f"Native Host 已构建：{output}")
