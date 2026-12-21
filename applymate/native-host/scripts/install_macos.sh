#!/bin/sh
set -eu
[ "$(uname -s)" = Darwin ] || { echo '此脚本只用于 macOS。' >&2; exit 1; }
[ "$#" -eq 1 ] || { echo '用法：install_macos.sh <Chrome 扩展 ID>' >&2; exit 1; }
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
exec "${APPLYMATE_INSTALL_PYTHON:-$root/.venv/bin/python}" "$root/native-host/scripts/install_host.py" install "$1"
