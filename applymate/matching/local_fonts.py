"""Shared local typefaces for PDF insertion and Word preview."""

from functools import lru_cache
from pathlib import Path


# First face of each collection. Only known local files may be embedded.
_LOCAL = {
    "stkaiti": ("Kaiti.ttc",),
    "stkaitisc": ("Kaiti.ttc",),
    "kaitisc": ("Kaiti.ttc",),
    "kaiti": ("Kaiti.ttf", "simkai.ttf"),
    "simhei": ("SimHei.ttf",),
    "simsun": ("Simsun.ttc",),
    "fangsong": ("Fangsong.ttf", "simfang.ttf"),
    "timesnewromanpsmt": ("Times New Roman.ttf", "times.ttf"),
    "timesnewromanpsboldmt": ("Times New Roman Bold.ttf", "timesbd.ttf"),
    "arialmt": ("Arial.ttf",),
    "arialboldmt": ("Arial Bold.ttf", "arialbd.ttf"),
    "calibri": ("Calibri.ttf",),
    "calibribold": ("Calibrib.ttf",),
}


@lru_cache(maxsize=32)
def local_font_path(key):
    for filename in _LOCAL.get(key, ()):
        for directory in (
            "/System/Library/Fonts/Supplemental",
            "/Library/Fonts",
            "/Applications/Microsoft Word.app/Contents/Resources/DFonts",
            "C:/Windows/Fonts",
        ):
            path = Path(directory) / filename
            if path.is_absolute() and path.is_file():
                return path
        assets = Path("/System/Library/AssetsV2")
        for path in assets.glob(f"com_apple_MobileAsset_Font*/*.asset/AssetData/{filename}"):
            if path.is_file():
                return path
    return None
