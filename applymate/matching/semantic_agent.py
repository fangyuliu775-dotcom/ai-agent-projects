"""Safe semantic enrichment for fields that the browser could not resolve.

The browser is the source of DOM structure and locators.  This agent only
receives short labels, control types and section context, and writes semantic
metadata back to the in-memory scan.  It never receives field values, answer
text, file paths or credentials.
"""

from __future__ import annotations

from openai import OpenAIError

from bridge_protocol import ScanPayload
from matching.fields import STANDARDS, contextual_keys
from matching.semantic import canonical_key, standard_label
from matching.structure import compatible, contextual_fields, model_context


def enrich_payload(payload: ScanPayload) -> ScanPayload:
    """Attach AI semantics to unresolved fields when the configured model works.

    A model failure leaves the original scan untouched.  This keeps the bridge
    usable when Qwen is temporarily unavailable and makes the API-key recovery
    path observable through the eventual ``semantic_source=ai`` metadata.
    """

    fields = list(payload.fields)
    # Existing local aliases are trusted for deciding what still needs AI, but
    # are intentionally not written back here.  This keeps older bridge
    # payloads byte-for-byte compatible while the extension remains the source
    # of browser-side semantic metadata.
    locally_known = contextual_keys(contextual_fields(fields))
    unresolved = [
        field for field in fields
        if field.label and field.semantic_source == "unresolved"
        and field.field_key not in locally_known
    ]
    if not unresolved:
        return payload

    try:
        from matching import workflow
        proposed = workflow.call_qwen(model_context(fields, unresolved))
    except (OpenAIError, ValueError, RecursionError, KeyError, TypeError):
        return payload

    by_id = {field.field_key: field for field in fields}
    for field in unresolved:
        key = canonical_key(proposed.get(field.field_key))
        if not key or key in {"unknown", "manual", "application"}:
            continue
        standard = STANDARDS[key]
        if not compatible(field, standard.resume_path):
            continue
        by_id[field.field_key] = field.model_copy(update={
            "semantic_key": key,
            "semantic_label": standard_label(key),
            "semantic_confidence": 0.72,
            "semantic_source": "ai",
        })
    enriched = [by_id[field.field_key] for field in fields]
    if enriched == fields:
        return payload
    # ScanPayload validates count agreement and preserves the original page,
    # warnings and locators.
    return payload.model_copy(update={"fields": enriched})

