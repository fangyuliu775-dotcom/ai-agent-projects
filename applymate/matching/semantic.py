"""Shared semantic-key normalization for browser scans and resume matching.

The extension keeps wire-level keys stable for backwards compatibility.  The
matching layer uses the canonical keys in ``matching.fields.STANDARDS``.  This
module is the single translation boundary so a site-specific label never leaks
into resume lookup or filling.
"""

from __future__ import annotations

from matching.fields import STANDARDS


# Keys emitted by the read-only browser page-understanding layer which have a
# more specific name than the existing resume field standard.
WIRE_TO_STANDARD = {
    "company": "employer",
    "work_company": "employer",
    "work_title": "position",
    "work_description": "work_details",
    "work_duties": "work_duties",
    "work_results": "work_results",
    "project_name": "project",
    "project_description": "project_details",
    "project_duties": "project_duties",
    "project_results": "project_results",
    "certificate": "certification",
    "award": "awards",
    "language": "languages",
    "major_group": "major_group",
    "contest_name": "contest_name",
    "contest_role": "contest_role",
    "contest_date": "contest_date",
}


def canonical_key(value: str | None) -> str | None:
    """Return a resume-standard key, or ``None`` for an unknown wire key."""

    if not value:
        return None
    candidate = WIRE_TO_STANDARD.get(value, value)
    return candidate if candidate in STANDARDS else None


def standard_label(value: str | None) -> str | None:
    key = canonical_key(value)
    return STANDARDS[key].label if key else None

