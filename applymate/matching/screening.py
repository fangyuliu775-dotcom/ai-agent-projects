"""Screen display and matching without changing the Chrome wire payload."""
import re
import unicodedata

from bridge_protocol import ScanField
from matching.schemas import Screening


def normalized(text: str | None) -> str:
    text = unicodedata.normalize('NFKC', text or '').casefold()
    return re.sub(r'[\W_]+', ' ', text).strip()


def screen(fields: list[ScanField]) -> tuple[list[ScanField], Screening]:
    retained: list[ScanField] = []
    indexed: dict[tuple, int] = {}
    duplicates = unknown = 0
    for field in fields:
        label = normalized(field.label)
        if not label or label in {'未识别字段', '未识别', '无法识别'}:
            unknown += 1
            continue
        signature = (label, normalized(field.group), field.type, field.multiple, field.entry_index,
                     tuple(sorted({normalized(o.label) for o in field.options})), tuple(sorted(field.accept or [])))
        # Require a shared identity or locator. Same-named rows can be different experiences.
        identities = [('locator', tuple((s.kind, s.selector) for s in field.locator.steps))]
        # Recruiters reuse the same name/id in every row of repeatable sections.
        repeatable = re.search(r'教育|学历|项目|工作经历|实习|竞赛|赛事|比赛|competition|奖项|获奖|证书|education|project|employment|internship|experience|award', normalized(field.group))
        # Distinct dropdowns may share names/IDs even outside a named repeatable section.
        repeatable = repeatable or field.type in {'select','combobox','listbox','date','month'}
        if field.id and not repeatable:
            identities.append(('id', field.id))
        if field.name and not repeatable and '[]' not in field.name:
            identities.append(('name', field.name))
        candidates = {indexed[(signature, identity)] for identity in identities if (signature, identity) in indexed}
        index = None
        for candidate in sorted(candidates):
            previous = retained[candidate]
            # Repeated rows often share name attributes but have distinct HTML IDs.
            if not (previous.id and field.id and previous.id != field.id):
                index = candidate
                break
        if index is None:
            index = len(retained)
            retained.append(field)
        else:
            duplicates += 1
            previous = retained[index]
            if (field.required, field.confidence) > (previous.required, previous.confidence):
                retained[index] = field
        for identity in identities:
            indexed[(signature, identity)] = index
    return retained, Screening(retained_keys=[f.field_key for f in retained], duplicates=duplicates, unknown=unknown)
