"""Resolve typefaces within one PDF; never use a PDF font name as a file path."""

from collections import Counter, defaultdict
from dataclasses import dataclass
import re

import pymupdf as pdf

from matching.local_fonts import local_font_path


def _key(name):
    return re.sub(r"[^a-z0-9]", "", name.split("+")[-1].lower()).removesuffix("regular")


@dataclass(frozen=True)
class Face:
    resource: str
    font: pdf.Font | None = None
    known: frozenset | None = None

    def width(self, text):
        if self.font is not None:
            return self.font.text_length(text, fontsize=1)
        return pdf.get_text_length(text, fontname=self.resource, fontsize=1)

    def supports(self, ch):
        if self.font is None:
            return self.resource == "china-s" or ch.isascii()
        # Some subset fonts retain the full cmap but contain blank outlines for
        # unused glyphs. Only reuse characters proven to occur in the source.
        return (self.known is None or ch in self.known) and self.font.has_glyph(ord(ch))


class Fonts:
    def __init__(self, page, rows):
        self.doc = page.parent
        self.sources = {}
        self.names = set()
        for xref, ext, _, name, resource, *_ in page.get_fonts():
            self.names.add(resource)
            if ext in ("ttf", "otf"):
                self.sources[_key(name)] = (xref, "+" in name)
        self.characters = defaultdict(set)
        counts = Counter()
        for row in rows:
            for span in row:
                name = _key(span["font"])
                self.characters[name].update(span["text"])
                counts[name] += sum(c.isalnum() for c in span["text"])
        self.default = max(counts, key=counts.get)
        self.strokes = {}
        self.fills = {}
        for t in page.get_texttrace():
            if not t["chars"]:
                continue
            x, y = t["chars"][0][2]
            point = round(x), round(y)
            if t["type"] == 0 and t["colorspace"] == 3:
                self.fills[point] = t["color"]
            elif t["type"] == 1 and t["linewidth"] and t["size"]:
                self.strokes[point] = t["linewidth"] / t["size"]
        self.faces = {}
        self.registered = set()
        self.substituted = False

    def _resolve(self, key):
        if key in self.faces:
            return self.faces[key]
        face = None
        builtin = next(
            (code for code, name in pdf.Base14_fontdict.items() if len(code) == 4 and _key(name) == key), None
        )
        if builtin or key == "heiti":
            face = Face(builtin or "china-s")
        else:
            resource = f"ApplyFont{len(self.faces)}"
            while resource in self.names:
                resource += "X"
            self.names.add(resource)
            xref, subset = self.sources.get(key, (None, True))
            path = local_font_path(key) if subset else None
            try:
                if path:
                    face = Face(resource, pdf.Font(fontfile=str(path)))
                elif xref:
                    buffer = self.doc.extract_font(xref)[3]
                    if buffer:
                        face = Face(
                            resource,
                            pdf.Font(fontbuffer=buffer),
                            frozenset(self.characters[key]) if subset else None,
                        )
            except (ValueError, RuntimeError, OSError):
                pass
        self.faces[key] = face
        return face

    def runs(self, span, text):
        key = _key(span["font"])
        primary = self._resolve(key)
        x, y = span["origin"]
        stroke = self.strokes.get((round(x), round(y)), 0)
        color = self.fills.get((round(x), round(y)), pdf.sRGB_to_pdf(span["color"]))
        bold = bool(span["flags"] & 16)
        previous = None
        for ch in text.replace("\n", " ").replace("\t", " "):
            face = primary
            if face is None or not face.supports(ch):
                face = self._resolve(self.default)
                if face is None or not face.supports(ch):
                    face = Face(("hebo" if bold else "helv") if ch.isascii() else "china-s")
                if not ch.isspace():
                    self.substituted = True
            if previous is None or previous.face != face:
                if previous:
                    yield previous
                weight = stroke or (0.025 if bold and face.resource == "china-s" else 0)
                previous = Run("", face, color, weight, span["size"])
            previous.text += ch
        if previous:
            yield previous

    def register(self, page, face):
        if face.font is not None and face.resource not in self.registered:
            page.insert_font(fontname=face.resource, fontbuffer=face.font.buffer)
            self.registered.add(face.resource)


@dataclass
class Run:
    text: str
    face: Face
    color: tuple[float, float, float]
    stroke: float
    size: float

    def width(self):
        return self.face.width(self.text) * self.size
