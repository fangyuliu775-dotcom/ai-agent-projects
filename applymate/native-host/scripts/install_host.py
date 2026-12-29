"""Install and check per-user Google Chrome registration; never print the bridge secret."""

import argparse
import json
import os
import re
import secrets
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from bridge_protocol import EXTENSION_ID, HOST_NAME, TOKEN

REG_KEY = rf"Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}"


def locations():
    home = Path.home()
    if sys.platform == "darwin":
        return (home / "Library/Application Support/ApplyMate/Native Host",
                home / "Library/Application Support/Google/Chrome/NativeMessagingHosts" / f"{HOST_NAME}.json")
    if sys.platform == "linux":
        return (Path(os.environ.get("XDG_DATA_HOME", home / ".local/share")) / "applymate/native-host",
                Path(os.environ.get("XDG_CONFIG_HOME", home / ".config")) / "google-chrome/NativeMessagingHosts" / f"{HOST_NAME}.json")
    if sys.platform == "win32":
        folder = Path(os.environ["LOCALAPPDATA"]) / "ApplyMate" / "Native Host"
        return folder, folder / f"{HOST_NAME}.json"
    raise ValueError("此系统尚无 Chrome 注册脚本。")


def atomic(path, data, mode):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        target = Path(temporary.name)
        try:
            temporary.write(data)
            temporary.flush()
            target.chmod(mode)
        except BaseException:
            target.unlink(missing_ok=True)
            raise
    try:
        target.replace(path)
    finally:
        target.unlink(missing_ok=True)


def token_from_env(env_path):
    previous = env_path.read_text(encoding="utf-8") if env_path.exists() else ""
    entries = list(re.finditer(r"(?m)^[ \t]*(?:export[ \t]+)?APPLYMATE_BRIDGE_TOKEN[ \t]*=.*$", previous))
    token = dotenv_values(env_path, interpolate=False).get("APPLYMATE_BRIDGE_TOKEN", "") or ""
    if len(entries) > 1 or (token and not TOKEN.fullmatch(token)):
        raise ValueError(".env 中的 APPLYMATE_BRIDGE_TOKEN 重复或格式无效，请保留一条空白配置后重试。")
    if token:
        return token
    token = secrets.token_urlsafe(32)
    line = f"APPLYMATE_BRIDGE_TOKEN={token}"
    if entries:
        result = previous[:entries[0].start()] + line + previous[entries[0].end():]
    else:
        result = previous.rstrip("\n") + ("\n\n" if previous else "") + line + "\n"
    atomic(env_path, result.encode("utf-8"), 0o600)
    return token


def json_data(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def replace_directory(source: Path, target: Path):
    """Replace an installed directory cleanly even when it contains symlinks."""
    staged = Path(tempfile.mkdtemp(prefix=f".{target.name}.new.", dir=target.parent))
    backup = target.parent / f".{target.name}.old.{secrets.token_hex(4)}"
    try:
        shutil.copytree(source, staged, symlinks=True, dirs_exist_ok=True)
        moved_old = False
        if target.exists() or target.is_symlink():
            target.rename(backup)
            moved_old = True
        try:
            staged.rename(target)
        except BaseException:
            if moved_old and backup.exists():
                backup.rename(target)
            raise
        if moved_old:
            shutil.rmtree(backup, ignore_errors=True)
    finally:
        if staged.exists():
            shutil.rmtree(staged, ignore_errors=True)


def install(extension_id, executable, env_path, port):
    folder, manifest = locations()
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    filename = "applymate-bridge.exe" if sys.platform == "win32" else "applymate-bridge"
    destination = folder / filename
    data = executable.read_bytes()
    if (executable.parent / "_internal").is_dir():
        replace_directory(executable.parent / "_internal", folder / "_internal")
    token = token_from_env(env_path)
    atomic(destination, data, 0o700)
    atomic(folder / "host_config.json", json_data({"extension_id": extension_id, "token": token, "backend_port": port}), 0o600)
    registration = {"name": HOST_NAME, "description": "ApplyMate local browser bridge", "path": str(destination),
                    "type": "stdio", "allowed_origins": [f"chrome-extension://{extension_id}/"]}
    atomic(manifest, json_data(registration), 0o600)
    if sys.platform == "win32":
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, REG_KEY) as key:
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, str(manifest))
    print(f"已注册 {HOST_NAME}：{manifest}")
    print(f"已授权 Chrome 扩展 ID：{extension_id}；本地服务：127.0.0.1:{port}")


def check(extension_id):
    _, manifest = locations()
    if sys.platform == "win32":
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_KEY) as key:
            manifest = Path(winreg.QueryValueEx(key, "")[0])
    data = json.loads(manifest.read_bytes())
    if data.get("name") != HOST_NAME or data.get("type") != "stdio" or data.get("allowed_origins") != [f"chrome-extension://{extension_id}/"]:
        raise ValueError("Chrome 注册信息不匹配，请核对扩展 ID 后重新安装。")
    exe = Path(data["path"])
    if not exe.is_absolute() or not exe.is_file() or not os.access(exe, os.X_OK):
        raise ValueError("Chrome 注册的 Native Host 不可执行。")
    if sys.platform != "win32" and stat.S_IMODE((exe.parent / "host_config.json").stat().st_mode) & 0o077:
        raise ValueError("本地配置权限过宽，请重新安装。")
    raw = b'{"type":"hello","protocol_version":1}'
    result = subprocess.run([str(exe), f"chrome-extension://{extension_id}/"], input=struct.pack("=I", len(raw)) + raw,
                            capture_output=True, check=True, timeout=20)
    if len(result.stdout) < 4 or struct.unpack("=I", result.stdout[:4])[0] != len(result.stdout) - 4:
        raise ValueError("Native Host 输出不是有效的 Chrome 消息。")
    response = json.loads(result.stdout[4:])
    print(f"Chrome 用户级清单和 Native Host 执行检查通过：{manifest}")
    print(response.get("message", "本地服务返回未知状态。"))
    print("在 Chrome 中打开 ApplyMate 侧边栏，确认实际连接状态。")
    return 0 if response.get("backend_available") else 1


def main():
    parser = argparse.ArgumentParser(description="注册或检查 ApplyMate Native Messaging Host。")
    parser.add_argument("mode", choices=("install", "check"))
    parser.add_argument("extension_id", help="chrome://extensions 中显示的实际扩展 ID")
    parser.add_argument("--executable", type=Path, default=ROOT / "native-host" / "dist" / "applymate-bridge" / ("applymate-bridge.exe" if sys.platform == "win32" else "applymate-bridge"))
    parser.add_argument("--env-file", type=Path, default=ROOT / ".env")
    parser.add_argument("--port", type=int, default=8000, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not EXTENSION_ID.fullmatch(args.extension_id):
        parser.error("请填写 Chrome 扩展管理页中显示的 32 位扩展 ID。")
    try:
        if args.mode == "check":
            return check(args.extension_id)
        if not 1024 <= args.port <= 65535:
            raise ValueError("本地服务端口无效。")
        if not args.executable.is_file():
            raise ValueError("找不到可执行文件，请先运行 build_host.py。")
        install(args.extension_id, args.executable, args.env_file, args.port)
    except (OSError, subprocess.SubprocessError, KeyError, json.JSONDecodeError):
        print("无法注册或检查 Native Host。请核对配置文件、Chrome 安装与目录权限。", file=sys.stderr)
        return 1
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
