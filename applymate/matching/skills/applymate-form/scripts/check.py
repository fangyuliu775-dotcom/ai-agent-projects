"""Run the extension's real Chrome acceptance suite from a project skill link."""
import argparse
from pathlib import Path
import subprocess

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--menus-only', action='store_true', help='仅验证下拉选项与空栏新增场景')
    mode.add_argument('--smart-only', action='store_true', help='验证自动空栏及普通下拉选项探索')
    mode.add_argument('--map-only', action='store_true', help='仅运行阶段 00/01 的只读栏目地图测试')
    mode.add_argument('--fields-only', action='store_true', help='仅运行阶段 02 的字段目录测试')
    mode.add_argument('--bridge', action='store_true', help='同时回归桌面通信和填写')
    args = parser.parse_args()
    project = Path(__file__).resolve().parents[4]
    cmd = ['node', 'chrome-extension/tests/chrome-e2e.mjs']
    if args.menus_only:
        cmd.append('--menus-only')
    if args.smart_only:
        cmd.append('--smart-only')
    if args.map_only:
        cmd.append('--map-only')
    if args.fields_only:
        cmd.append('--fields-only')
    if args.bridge:
        cmd.append('--bridge')
    raise SystemExit(subprocess.call(cmd, cwd=project))
