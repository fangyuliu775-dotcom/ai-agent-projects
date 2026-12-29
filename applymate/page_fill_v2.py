"""V2 AI-Native Smart Fill Planner.

Works alongside V2 whole-page understanding to power two fill phases:
1. `phase="expand"`: inspects the current distilled webpage outline `[eN]` vs the user's
   full tailored resume entry counts (education, experience/internship, projects, awards,
   certifications, languages) and returns exact safe add/expand button clicks needed so
   EVERY resume experience gets its own form row on the webpage!
2. `phase="fill"`: after rows are expanded, inspects the freshly distilled `[eN]` outline
   and maps EVERY visible fillable node (across all rows, including text, textarea,
   dropdown/combobox, date/month, radio/checkbox/switch/pill, and file upload inputs) to
   the exact value from the tailored resume + Track A confirmed answers + Knowledge Base.
"""
from __future__ import annotations

import json
import re
from typing import get_args

from openai import APITimeoutError, OpenAIError
from pydantic import ValidationError

from matching.form_privacy import public_payload
from matching.date_ranges import align_ranges
from bridge_protocol import (
    LOCAL_PATH,
    PRIVATE_FIELD,
    ProbeHintsReply,
    V2CalendarClick,
    V2CalendarPlanItem,
    V2CalendarPlanReply,
    V2CalendarPlanRequest,
    V2ExpandAction,
    V2FieldType,
    V2FileReminder,
    V2FillAction,
    V2FillPlanReply,
    V2FillPlanRequest,
    V2OptionChoice,
    V2ResolveOptionsReply,
    V2ResolveOptionsRequest,
    decode_json,
)
from config import ModelConfigurationError, create_model_client, load_settings
from matching.composition import compose
from matching.education import education_labels, option_name
from matching.form_skill import OPTION_TAXONOMY, credentials_supported, retrieve_taxonomy
from matching.records import internship
from matching.store import MatchStore
from resume.attachments import AttachmentStore
from resume.profile_store import ResumeStore

ALLOWED_TYPES = set(get_args(V2FieldType))
TYPE_ALIASES = {
    'date-input': 'text',
    'date_input': 'text',
    'datepicker': 'text',
    'date_picker': 'text',
    'month_picker': 'month',
    'switch': 'checkbox',
    'toggle-btn': 'radio',
    'toggle_btn': 'radio',
    'richtext': 'textarea',
    'rich_text': 'textarea',
    'dropdown': 'combobox',
    'cascader': 'combobox',
    'multi_select': 'combobox',
    'input': 'text',
}
RISK_LABEL_RE = re.compile(
    r'密码|验证码|银行卡|信用卡|身份证号|护照号|社保|授权书|法律声明|隐私协议|电子签名|提交|删除|password|otp|captcha|consent|signature',
    re.I,
)
ACCEPT_RE = re.compile(r'^(?:\.[\w+-]+|[\w.+-]+/[\w.+*-]+)$', re.ASCII)

EXPAND_PROMPT = """你是 ApplyMate 网页简历扩行规划专家（V2 AI 填写模块 · 阶段 1）。
你会收到：
1. 当前招聘网页的脱水结构提纲（每个可交互节点带编号 `[eN]`）；
2. 候选人简历库各栏目的真实条数 `resume_counts`（例如 education: 2, projects: 3, experience_total: 1, awards: 7）。

关键认识：招聘网页往往只展示了一个 0 段或 1 段的简短表单模板！你必须对照 `resume_counts` 算出每个经历栏目还缺几段，输出需要点击该栏目「添加/新增/+图标」按钮的精确次数，把简历库里的全部经历都展出来！
例如：
- 网页「项目经历」目前只有 1 组项目输入框，而 `resume_counts.projects = 3` → 必须输出该栏目的添加按钮，且 `clicks = 2`（3 - 1 = 2）！
- 网页「教育经历」目前只有 1 组学校/学历输入框，而 `resume_counts.education = 2` → 必须输出该栏目的添加按钮，且 `clicks = 1`（2 - 1 = 1）！
- 网页「获奖/竞赛经历」目前为 0 组且有添加按钮，`resume_counts.awards = 4` → 输出 `clicks = 4`！
- 如果网页同时区分「工作经历」和「实习经历」，分别对照 `experience_fulltime` 和 `internship`；如果网页只有合并的「工作/实习经历」，对照 `experience_total`。
- 若网页某栏目根本没有添加按钮，或当前段数已 >= 简历真实条数，或简历该栏目条数为 0，则不要输出该栏目！
- 严禁选择提交、投递、保存、删除、取消、登录、外链、上传、toggle-btn 作为添加按钮！

仅输出严格 JSON（不要代码块或解释）：
{"expand":[{"node_id":"e12","section":"项目经历","clicks":2,"kind":"add"}]}
若所有栏目段数已足够无需再点添加，返回 {"expand":[]}。"""

VERIFY_PROMPT = """你是 ApplyMate 网页填写后 AI 巡检与补漏专家（V2 AI 填写模块 · 阶段 3 填后检测）。
你会收到：
1. 刚刚执行完自动填写后的招聘网页脱水提纲：每个控件后带有状态标记 `[已填]` 或 `[空]`（不含用户隐私正文，只看是否已填或仍为空）；
2. 候选人的完整定制简历数据（`resume`、`resume_counts`）、本次网申已确认补填答案（`confirmed_answers`）和网申资料库（`supplements`）。

你的任务是全面巡检整个页面并自动补漏：
1. 检查是否有经历栏目段数仍少于 `resume_counts`（且页面上有明确的「添加」按钮）→ 写入 `expand`；
2. 逐一检查所有标记为 `[空]` 的可填控件 `[eN]`：只要候选人的 `resume`、`confirmed_answers` 或 `supplements` 中有对应真实信息（例如漏填的第 2/3 段经历、刚展开的新增字段、日期框、下拉框、项目职责/工作业绩等），立刻输出补填指令到 `fill`！
3. 检查仍为 `[空]` 的文件上传 `[eN] file`，输出到 `files`；
4. 用 1 句简明中文总结巡检结果写入 `summary`（例如："AI 巡检通过：已核对 2 段教育与 3 段项目" 或 "AI 巡检发现 4 处空项已自动补填"）。

仅输出紧凑 JSON（不要代码块或解释）：
{
  "summary": "简短中文巡检结论",
  "expand": [{"node_id":"e12","section":"项目经历","clicks":1,"kind":"add"}],
  "fill": [{"n":["e25"],"l":"字段名","t":"text|email|tel|url|number|date|month|textarea|select|combobox|listbox|radio|checkbox","v":["值"],"p":[]}],
  "files": [{"n":"e1","l":"附件简历","a":[".pdf",".docx"]}]
}

强约束：
- 同一 range=start 和 range=end 必须都为空才可补填。各自输出独立节点和相同的 "r" 经历路径，严格保留原始日期精度及“至今”，严禁将任何一条记录的确认日期套到其他经历。
- 只对 `[空]` 的控件输出 `fill`，不要重复填写已经标记 `[已填]` 的控件！
- 100% 忠于简历事实，绝不编造任何不存在的数字或信息！
- 严禁填写密码、验证码、银行卡、身份证号、隐私授权、提交/删除按钮！"""

FILL_PROMPT = """你是 ApplyMate 整页简历智能填写映射专家（V2 AI 填写模块 · 阶段 2）。
你会收到：
1. 当前已完全展开的招聘网页脱水结构提纲（带 `[eN]` 节点编号）；
2. 候选人的完整定制简历数据（`resume`：已包含所有经历段、以及针对本岗位 JD 精修后的描述）、本次网申已确认补填答案（`confirmed_answers`）和网申资料库（`supplements`）。

你的任务：将网页上**所有可以填写的真实控件 `[eN]`**（涵盖第 1 段、第 2 段、第 3 段……所有经历段！）逐一映射到准确的填写值，仅输出紧凑 JSON：
{
  "fill": [
    {
      "n": ["e5"],
      "l": "字段中文名",
      "t": "text|email|tel|url|number|date|month|textarea|select|combobox|listbox|radio|checkbox",
      "v": ["要填入的文本或选项值，多行描述放数组多项或单字符串"],
      "p": ["若为级联下拉可填父级路径，否则空数组"]
    }
  ],
  "files": [
    {"n": "e1", "l": "附件简历", "a": [".pdf", ".docx"]}
  ]
}

强约束（必须全部严格遵守）：
1. 【完整多段对齐】：简历有几段教育/工作/实习/项目/获奖/证书/语言，就按顺序把网页上对应的第 1 段、第 2 段、第 3 段……全部映射完整，绝不只填第 1 段！
   - 区分实习与全职：若网页分设「工作经历」和「实习经历」两栏，实习职位填进「实习经历」，全职填进「工作经历」；若只有一栏则全部按时间倒序填入。
   - 「竞赛获奖 / 比赛经历」与简历 `awards` 等价，直接填入对应奖项。
2. 【严格忠于事实 + 职责描述分离】：
   - `v` 里的内容必须 100% 来自 `resume`、`confirmed_answers` 或 `supplements`！绝不编造任何不存在的信息或数字！简历里没有的字段直接跳过不输出。
   - 当同一段项目/工作在网页上同时有「项目描述/简介」和「项目职责/个人分工」（或「项目成果/业绩」）多个文本框时，务必基于该段简历原文分别拆解填写：**描述/简介填背景目标与产品定位，职责填本人承担的工作与行动，成果填真实量化产出**，绝不把整段原文原样重复粘贴到两个框里！
3. 【单选/多选/开关/胶囊】：
   - 一道选择题的多个选项节点（如 `[e10] radio "男"`、`[e11] radio "女"`）把全部选项节点都放入 `n: ["e10","e11"]`，`v` 放要选中的选项文字（如 `["女"]` 或多选 `["北京","深圳"]`）。
   - 滑动开关（switch）用 `t="checkbox"`，`n` 放开关编号，`v` 放 `["是"]` 或 `["否"]`。
4. 【日期与经历对齐】
   - 每个 range=start 和 range=end 各输出一条，对应相同经历，添加相同的 "r" 记录路径，如 "projects[1]"。同时给出学校、公司或项目名称的独立填写动作。不能串段、遗漏新增行或把起止日期写入同一框。
   - 仅当 target_path 与本条经历及相应日期完全一致时才使用已确认答案。保留 YYYY-MM-DD 的日，即使控件显示为 text 或 date-input。真正的 month 控件可只用年月，缺日不能编造。至今、在读不得换成今天。出生日期、薪资等隐私项跳过。
5. 【下拉框】：
   - 若 `matched_choices` 中已包含桌面端确认/AI匹配的官网准确选项（如 `专业 -> 地理学`），必须直接采用该 `website_option`！
   - 若提纲中列出了 `options=[...]`，`v` 必须从 `options` 中选取语义完全一致的原始选项文案（如 `上海` → `上海市`，`硕士` → `硕士研究生`）。
   - 若为动态下拉框尚未列出选项，直接输出简历/资料库里的标准值（如 `["本科"]`、`["计算机科学与技术"]`），执行器会打开下拉自动匹配或搜索选择。
6. 【上传文件】：网页上所有 `[eN] file` 节点必须放入 `files` 数组（含字段名和 `accept` 扩展名），不要放入 `fill`！
7. 【安全禁区】：严禁对密码、验证码、银行卡、身份证号、隐私授权/法律声明/提交按钮输出任何填写动作！所有节点编号必须严格来自输入提纲中的真实 `eN`！"""


def _clean_str(val: object, limit: int = 8000) -> str:
    if not isinstance(val, str):
        return ''
    s = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]', '', val).strip()
    if not s or LOCAL_PATH.search(s):
        return ''
    return s[:limit].strip()


def _section_counts_summary(profile) -> dict[str, int]:
    interns = [e for e in profile.experience if internship(e.position)]
    fulltime = [e for e in profile.experience if not internship(e.position)]
    return {
        'education': len(profile.education),
        'experience_total': len(profile.experience),
        'experience_fulltime': len(fulltime),
        'internship': len(interns),
        'projects': len(profile.projects),
        'awards': len(profile.awards),
        'certifications': len(profile.certifications),
        'languages': len(profile.languages),
    }


def _call_fill_llm(system_prompt: str, user_payload: dict) -> dict:
    settings = load_settings()
    with create_model_client(settings, timeout=65, max_retries=0) as client:
        res = client.chat.completions.create(
            model=settings['DASHSCOPE_MODEL'],
            extra_body={'enable_thinking': False},
            response_format={'type': 'json_object'},
            messages=[
                {'role': 'system', 'content': system_prompt},
                {'role': 'user', 'content': json.dumps(public_payload(user_payload), ensure_ascii=False)},
            ],
        )
    if not res.choices or res.choices[0].finish_reason != 'stop':
        raise ValueError('incomplete fill reply')
    raw = res.choices[0].message.content
    if not isinstance(raw, str) or len(raw) > 120_000:
        raise ValueError('invalid fill reply')
    data = decode_json(raw.encode('utf-8'))
    if not isinstance(data, dict):
        raise ValueError('fill reply must be object')
    return data


def _norm_node_id(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    s = raw.strip().lstrip('[').rstrip(']').strip()
    return s if re.fullmatch(r'e[0-9]{1,5}', s) else None


def _parse_expand_actions(raw_list: object, valid_nodes: set[str]) -> list[V2ExpandAction]:
    actions: list[V2ExpandAction] = []
    seen_nodes: set[str] = set()
    for item in (raw_list or [])[:24] if isinstance(raw_list, list) else []:
        if not isinstance(item, dict):
            continue
        nid = _norm_node_id(item.get('node_id') or item.get('n'))
        sec = _clean_str(item.get('section') or item.get('s'), 120)
        raw_clicks = item.get('clicks', 1)
        try:
            clicks = int(raw_clicks)
        except (TypeError, ValueError):
            clicks = 1
        raw_kind = str(item.get('kind') or 'add').strip().lower()
        kind = raw_kind if raw_kind in {'add', 'expand', 'uncheck_none'} else 'add'
        if (not nid or nid not in valid_nodes or nid in seen_nodes
                or not sec or RISK_LABEL_RE.search(sec)
                or not (1 <= clicks <= 10)):
            continue
        seen_nodes.add(nid)
        actions.append(V2ExpandAction(node_id=nid, section=sec, clicks=clicks, kind=kind))
    return actions


def _parse_fill_and_files(raw: dict, valid_nodes: set[str], resume_store: ResumeStore) -> tuple[list[V2FillAction], list[V2FileReminder]]:
    fill_actions: list[V2FillAction] = []
    used_first: set[str] = set()
    for item in (raw.get('fill') or [])[:300]:
        if not isinstance(item, dict):
            continue
        raw_n = item.get('n')
        if isinstance(raw_n, str):
            raw_n = [raw_n]
        nids = [nid for x in (raw_n or []) if (nid := _norm_node_id(x)) and nid in valid_nodes]
        if not nids or nids[0] in used_first:
            continue
        lbl = _clean_str(item.get('l'), 160)
        raw_kind = str(item.get('t') or 'text').strip().lower()
        kind = TYPE_ALIASES.get(raw_kind, raw_kind)
        if not lbl or RISK_LABEL_RE.search(lbl) or PRIVATE_FIELD.search(lbl) or kind not in ALLOWED_TYPES or kind == 'file':
            continue
        raw_v = item.get('v')
        raw_lines = raw_v if isinstance(raw_v, list) else [raw_v] if isinstance(raw_v, str) else []
        lines: list[str] = []
        for entry in raw_lines:
            if not isinstance(entry, str):
                continue
            for sub in entry.splitlines():
                c = _clean_str(sub, 8000)
                if c:
                    lines.append(c)
        if not lines:
            continue
        choice_path = [_clean_str(x, 120) for x in (item.get('p') or []) if isinstance(x, str)]
        choice_path = [x for x in choice_path if x][:4]
        # Auto-enrich major comboboxes with MOE/RAG parent discipline search/cascader hints (works even on dynamically added rows!)
        if kind in {'combobox', 'listbox'} and not choice_path and re.search(r'专业|学科|major', lbl, re.I):
            ancestors: list[str] = []
            for v in lines[:2]:
                lbls = education_labels({'school': '', 'degree': '', 'major': v})
                for k in ('major_group', 'alt_major_group', 'discipline'):
                    val = lbls.get(k)
                    if val and val != v and val not in ancestors:
                        ancestors.append(val)
                for grp in OPTION_TAXONOMY.get('major_rollups', []):
                    if any(m.casefold() == v.casefold() for m in grp.get('members', [])):
                        for parent in grp.get('parents', []):
                            if parent != v and parent not in ancestors:
                                ancestors.append(parent)
            choice_path = ancestors[:2]
        used_first.add(nids[0])
        fill_actions.append(V2FillAction(
            node_ids=nids[:60], label=lbl, kind=kind, lines=lines[:250], choice_path=choice_path,
        ))

    att_store = AttachmentStore(resume_store)
    file_reminders: list[V2FileReminder] = []
    seen_files: set[str] = set()
    for fitem in (raw.get('files') or [])[:40]:
        if not isinstance(fitem, dict):
            continue
        nid = _norm_node_id(fitem.get('n'))
        if not nid or nid not in valid_nodes or nid in seen_files:
            continue
        lbl = _clean_str(fitem.get('l'), 160) or '上传文件'
        accept = [tok.strip() for tok in (fitem.get('a') or []) if isinstance(tok, str) and ACCEPT_RE.fullmatch(tok.strip())][:50]
        matched = att_store.match_for_field(lbl, accept)
        seen_files.add(nid)
        file_reminders.append(V2FileReminder(
            node_id=nid,
            label=lbl,
            accept=accept,
            attachment_id=matched.id if matched else None,
            filename=matched.filename if matched else None,
            mime_type=matched.mime_type if matched else None,
            size=matched.size if matched else 0,
        ))
    return fill_actions, file_reminders


def plan_fill_v2(req: V2FillPlanRequest, resume_store: ResumeStore) -> V2FillPlanReply:
    match_store = MatchStore(resume_store)
    try:
        report = match_store.report(req.session_id)
    except Exception:
        return V2FillPlanReply(request_id=req.request_id, status='invalid')

    version = resume_store.get_version(report.resume_version_id) or resume_store.get_master()
    if version is None:
        return V2FillPlanReply(request_id=req.request_id, status='invalid')

    revised, _ = compose(report, version.profile)
    valid_nodes = set(req.node_ids)
    outline_text = '\n'.join(req.outline)
    counts = _section_counts_summary(revised)

    try:
        if req.phase == 'expand':
            raw = _call_fill_llm(EXPAND_PROMPT, {
                'page_domain': req.page_domain,
                'page_title': req.page_title,
                'resume_counts': counts,
                'outline': outline_text,
            })
            actions = _parse_expand_actions(raw.get('expand'), valid_nodes)
            return V2FillPlanReply(request_id=req.request_id, status='ok', expand_actions=actions)

        confirmed_answers = [
            {'label': f.label, 'standard_label': f.standard_label, 'value': f.answer, 'target_path': f.target_path}
            for f in report.fields
            if f.resolution == 'answered' and f.answer and not RISK_LABEL_RE.search(f.label or '')
        ]
        matched_choices = [
            {
                'label': f.label,
                'standard_label': f.standard_label,
                'record': f.record.title if f.record else None,
                'section': f.record.section if f.record else None,
                'field_key': f.field_key, 'record_path': f.record.path if f.record else None,
                'confirmed': f.resolution == 'answered', 'multiple': f.multiple,
                'website_option': f.answer or f.suggestion,
            }
            for f in report.fields
            if f.resolution != 'skipped' and (f.resolution == 'answered' or f.status == 'matched') and f.options and (f.answer or f.suggestion) and not RISK_LABEL_RE.search(f.label or '')
        ]
        supplements = [
            {'label': s.label, 'key': s.key, 'value': s.value}
            for s in match_store.supplements()
            if s.reusable and not RISK_LABEL_RE.search(s.label or '')
        ]

        if req.phase == 'verify':
            raw = _call_fill_llm(VERIFY_PROMPT, {
                'page_domain': req.page_domain,
                'page_title': req.page_title,
                'resume_counts': counts,
                'resume': revised.model_dump(),
                'confirmed_answers': confirmed_answers,
                'matched_choices': matched_choices,
                'supplements': supplements,
                'outline': outline_text,
            })
            expand_actions = _parse_expand_actions(raw.get('expand'), valid_nodes)
            raw = align_ranges(raw, req.outline, revised, report.fields)
            fill_actions, file_reminders = _parse_fill_and_files(raw, valid_nodes, resume_store)
            summary = _clean_str(raw.get('summary'), 280) or None
            return V2FillPlanReply(
                request_id=req.request_id,
                status='ok',
                expand_actions=expand_actions,
                fill_actions=fill_actions,
                file_reminders=file_reminders,
                verify_summary=summary,
            )

        # phase == 'fill'
        raw = _call_fill_llm(FILL_PROMPT, {
            'page_domain': req.page_domain,
            'page_title': req.page_title,
            'resume_counts': counts,
            'resume': revised.model_dump(),
            'confirmed_answers': confirmed_answers,
            'matched_choices': matched_choices,
            'supplements': supplements,
            'outline': outline_text,
        })
        raw = align_ranges(raw, req.outline, revised, report.fields)
        fill_actions, file_reminders = _parse_fill_and_files(raw, valid_nodes, resume_store)
        return V2FillPlanReply(
            request_id=req.request_id,
            status='ok',
            fill_actions=fill_actions,
            file_reminders=file_reminders,
        )
    except ModelConfigurationError:
        return V2FillPlanReply(request_id=req.request_id, status='unconfigured')
    except APITimeoutError:
        return V2FillPlanReply(request_id=req.request_id, status='timeout')
    except OpenAIError:
        return V2FillPlanReply(request_id=req.request_id, status='unavailable')
    except (ValueError, ValidationError, RecursionError):
        return V2FillPlanReply(request_id=req.request_id, status='invalid')


RESOLVE_OPTIONS_PROMPT = """你是 ApplyMate 招聘表单下拉选项智能匹配专家（V2 AI 填写模块 · 实时选项消歧）。
浏览器刚点开了网页上的动态下拉框/级联菜单，但网页提供的选项文案与候选人简历原文不完全一致（例如：候选人专业为「地理信息科学」，而官网下拉框只提供一级学科「地理学」或「地理科学类」或门类「理学」；或城市「上海」vs「上海市」；或英语能力「英语六级 560」vs「熟练 / CET-6」；或级联菜单第一层需要先点父级节点「理学」或「广东省」）。

你会收到一个 `queries` 数组，每项包含：
- `field_key`: 字段键
- `label`: 字段名称
- `desired`: 候选人简历/资料库里的真实值数组
- `options`: 网页当前点开后实际可见的选项文案列表（你选出的值必须【一字不差】来自此列表！）
- `is_multi`: 是否多选
- `has_branches`: 是否级联树（若当前层级只是大类/省份等父节点，需选中对应父节点并标 `is_branch: true`）
- `rag_hints`: 本地知识库检索到的权威学科/同义/省市归属参考

请输出严格 JSON（不要代码块或解释）：
{"choices":[{"field_key":"ai_001","selected":["地理学"],"is_branch":false}]}

强约束：
1. `selected` 中的每一项必须【100% 原样逐字】存在于该题的 `options` 中！绝不可编造或修改选项字符！
2. 学科/专业匹配必须严格遵循中国教育部学科目录与 `rag_hints`（例如：`地理信息科学` -> 优先选「地理信息科学」，若无则选「地理学」或「地理科学类」或「测绘类」，若为级联第一层选「理学」并设 `is_branch: true`）。
3. 若选项中确实没有任何合理语义对应项，直接跳过该 `field_key`（宁缺毋滥，绝不乱选无关选项！）。
4. 单选题 `selected` 只能有 1 项；多选题可返回所有匹配的项。"""


def _local_taxonomy_fallback(query, profile) -> list[str]:
    """Offline matching only uses unique choices. Keep classification apart from identity."""
    academic = bool(re.search(r'专业|学科|门类|major|discipline|field of study', query.label, re.I))
    synonyms = []
    if re.search(r'学历|学位|degree|education level', query.label, re.I):
        synonyms = [('本科','大学本科','本科生','bachelor'),('硕士','硕士研究生','master'),
                    ('博士','博士研究生','phd','doctorate'),('大专','专科','associate')]
    elif re.search(r'语种|语言名称|language name', query.label, re.I):
        synonyms = [('英语','英文','english'),('汉语','中文','chinese')]
    hits = []
    for d in dict.fromkeys(query.desired):
        forms = {d.casefold()}
        for group in synonyms:
            if d.casefold() in group:
                forms.update(group)
        if academic:
            for ed in profile.education if profile else []:
                if ed.major and d.casefold() == ed.major.casefold():
                    labels = education_labels(ed.model_dump())
                    forms.update(v.casefold() for k in ('major','major_group','alt_major_group','discipline')
                                 if (v := labels.get(k)))
            for group in OPTION_TAXONOMY.get('major_rollups', []):
                if any(m.casefold() == d.casefold() for m in group.get('members', [])):
                    forms.update(v.casefold() for v in group.get('parents', []))
        candidates = [o for o in query.options if o == d] or [
            o for o in query.options if (option_name(o) if academic else o).casefold() in forms]
        if len(candidates) != 1 or candidates[0] in hits:
            return []
        hits.append(candidates[0])
    return hits if query.is_multi or len(hits) == 1 else []


def resolve_options_v2(req: V2ResolveOptionsRequest, resume_store: ResumeStore) -> V2ResolveOptionsReply:
    master = resume_store.get_master()
    profile = master.profile if master else None
    if req.session_id:
        try:
            report = MatchStore(resume_store).report(req.session_id)
            ver = resume_store.get_version(report.resume_version_id) or master
            if ver:
                profile, _ = compose(report, ver.profile)
        except Exception:
            pass

    enriched = []
    by_key = {}
    for q in req.queries:
        by_key[q.field_key] = q
        hints = retrieve_taxonomy(q.label, q.desired, q.options)
        # Also inject MOE catalogue roll-up hint directly if any desired text matches a resume education major
        if profile and re.search(r'专业|学科|门类|major|discipline', q.label, re.I):
            for ed in profile.education:
                if ed.major and any(d.casefold() == ed.major.casefold() for d in q.desired):
                    lbls = education_labels(ed.model_dump())
                    chain = [v for k in ('major', 'major_group', 'alt_major_group', 'discipline') if (v := lbls.get(k))]
                    if chain:
                        hints.append(f"教育部学科目录：{' -> '.join(dict.fromkeys(chain))}")
        enriched.append({
            'field_key': q.field_key,
            'label': q.label,
            'desired': q.desired,
            'options': q.options,
            'is_multi': q.is_multi,
            'has_branches': q.has_branches,
            'path_so_far': q.path_so_far,
            'rag_hints': list(dict.fromkeys(hints))[:8],
        })

    resume_brief = {}
    if profile:
        resume_brief = {
            'education': [{'school': e.school, 'degree': e.degree, 'major': e.major} for e in profile.education[:4]],
            'location': profile.personal_info.location,
            'languages': [{'name': l.name, 'proficiency': l.proficiency} for l in profile.languages[:6]],
            'skills': profile.skills[:20],
        }

    try:
        raw = _call_fill_llm(RESOLVE_OPTIONS_PROMPT, {'queries': enriched, 'resume_brief': resume_brief})
        choices: list[V2OptionChoice] = []
        seen: set[str] = set()
        for item in (raw.get('choices') or [])[:30]:
            if not isinstance(item, dict):
                continue
            fk = item.get('field_key')
            if not isinstance(fk, str) or fk not in by_key or fk in seen:
                continue
            q = by_key[fk]
            allowed_set = set(q.options)
            raw_sel = item.get('selected')
            sel_list = raw_sel if isinstance(raw_sel, list) else [raw_sel] if isinstance(raw_sel, str) else []
            # Strictly accept ONLY verbatim options from q.options (case/space normalized lookup back to exact string)
            opt_norm = {re.sub(r'\s+', ' ', o).strip().casefold(): o for o in q.options}
            valid: list[str] = []
            for s in sel_list:
                if not isinstance(s, str):
                    continue
                if s in allowed_set:
                    if s not in valid:
                        valid.append(s)
                else:
                    hit = opt_norm.get(re.sub(r'\s+', ' ', s).strip().casefold())
                    if hit and hit not in valid:
                        valid.append(hit)
            if not valid or len(valid) != len(sel_list):
                continue
            is_branch = bool(item.get('is_branch')) and q.has_branches
            if bool(item.get('is_branch')) != is_branch:
                continue
            if (not q.is_multi or is_branch) and len(valid) != 1:
                continue
            if q.is_multi and not is_branch and len(valid) != len(set(q.desired)):
                continue
            if not is_branch and not credentials_supported(valid, q.desired):
                continue
            seen.add(fk)
            choices.append(V2OptionChoice(field_key=fk, selected=valid, is_branch=is_branch))
        return V2ResolveOptionsReply(request_id=req.request_id, status='ok', choices=choices)
    except (ModelConfigurationError, APITimeoutError, OpenAIError, ValueError, ValidationError, RecursionError):
        # Deterministic local RAG taxonomy fallback so major/synonym roll-ups still work offline!
        fallback_choices: list[V2OptionChoice] = []
        for q in req.queries:
            hits = _local_taxonomy_fallback(q, profile)
            if hits:
                fallback_choices.append(V2OptionChoice(field_key=q.field_key, selected=hits, is_branch=False))
        return V2ResolveOptionsReply(request_id=req.request_id, status='ok', choices=fallback_choices)


def build_probe_hints(request_id: str, resume_store: ResumeStore) -> ProbeHintsReply:
    """Return non-sensitive domain keywords (school, major + stems, degree, city, language)
    so scan-time remote-search dropdown probing can pull real portal options BEFORE Desktop matching!"""
    master = resume_store.get_master()
    if master is None:
        return ProbeHintsReply(request_id=request_id, hints={})
    profile = master.profile
    hints: dict[str, list[str]] = {}

    def add_kw(bucket: str, raw: str | None, *, with_stem: bool = False):
        val = _clean_str(raw, 80)
        if not val:
            return
        arr = hints.setdefault(bucket, [])
        if val not in arr:
            arr.append(val)
        if with_stem and len(val) > 2:
            stem = val[:2]
            if stem not in arr:
                arr.append(stem)

    for ed in profile.education[:4]:
        add_kw('school', ed.school, with_stem=False)
        if ed.school and len(ed.school) > 4:
            add_kw('school', ed.school[:4], with_stem=False)
        add_kw('degree', ed.degree)
        if ed.major:
            add_kw('major', ed.major, with_stem=True)
            lbls = education_labels(ed.model_dump())
            for k in ('major_group', 'alt_major_group', 'discipline'):
                if lbls.get(k):
                    add_kw('major', lbls[k], with_stem=False)
            for grp in OPTION_TAXONOMY.get('major_rollups', []):
                if any(m.casefold() == ed.major.casefold() for m in grp.get('members', [])):
                    for parent in grp.get('parents', [])[:3]:
                        add_kw('major', parent, with_stem=False)

    if profile.personal_info.location:
        loc = profile.personal_info.location
        add_kw('location', loc)
        if len(loc) > 2 and loc.endswith(('市', '省')):
            add_kw('location', loc[:-1])
    for lang in profile.languages[:6]:
        add_kw('language', lang.name)
    for k in list(hints):
        hints[k] = hints[k][:16]
    return ProbeHintsReply(request_id=request_id, hints=hints)


CALENDAR_PLAN_PROMPT = """你是 ApplyMate 通用网页日历弹窗操作专家。
浏览器刚刚点开了招聘网页上的一个日期/年月选择器弹窗，并把弹窗内部脱水成了极简节点列表（编号 `[p1]`, `[p2]`, ...）。
请对照每个任务的 `target_date`（如 `2023-09` 或 `2024-06-15`），规划接下来需要点击的弹窗节点步骤！

规则：
1. 若目标年份与当前日历显示的年份不同，优先点「上一年 / 下一年」箭头（每轮只点一次，刷新后重新定位），或者点年份标题进入年份宫格。
2. 目标带日时，选中月份只是中间动作，done_after=false。每次翻页后必须重新观察。只有精确选中目标年月日才可标记 done_after=true。区间输入由本地成对处理，不为单独一端操作双日历或提早确认。不能根据今天补造具体日。
3. 严禁点击禁用节点、取消/清除按钮或非弹窗编号！所有 `node_id` 必须严格来自输入的 `node_ids`！

仅输出严格 JSON（不要代码块或解释）：
{"plans":[{"field_key":"ai_005","steps":[{"node_id":"p1","clicks":1}],"done_after":false}]}"""


def plan_calendar_steps_v2(req: V2CalendarPlanRequest) -> V2CalendarPlanReply:
    by_key = {q.field_key: q for q in req.queries}
    payload = {
        'queries': [
            {
                'field_key': q.field_key,
                'label': q.label,
                'target_date': q.target_date,
                'outline': '\n'.join(q.outline),
            }
            for q in req.queries
        ]
    }
    try:
        raw = _call_fill_llm(CALENDAR_PLAN_PROMPT, payload)
        plans: list[V2CalendarPlanItem] = []
        seen: set[str] = set()
        for item in (raw.get('plans') or [])[:12]:
            if not isinstance(item, dict):
                continue
            fk = item.get('field_key')
            if not isinstance(fk, str) or fk not in by_key or fk in seen:
                continue
            valid_nodes = set(by_key[fk].node_ids)
            steps: list[V2CalendarClick] = []
            for st in (item.get('steps') or [])[:10]:
                if not isinstance(st, dict):
                    continue
                nid = str(st.get('node_id') or '').strip().lstrip('[').rstrip(']').strip()
                if nid not in valid_nodes:
                    continue
                try:
                    clicks = max(1, min(20, int(st.get('clicks', 1))))
                except (TypeError, ValueError):
                    clicks = 1
                steps.append(V2CalendarClick(node_id=nid, clicks=clicks))
            if not steps:
                continue
            seen.add(fk)
            plans.append(V2CalendarPlanItem(field_key=fk, steps=steps, done_after=bool(item.get('done_after'))))
        return V2CalendarPlanReply(request_id=req.request_id, status='ok', plans=plans)
    except ModelConfigurationError:
        return V2CalendarPlanReply(request_id=req.request_id, status='unconfigured')
    except APITimeoutError:
        return V2CalendarPlanReply(request_id=req.request_id, status='timeout')
    except OpenAIError:
        return V2CalendarPlanReply(request_id=req.request_id, status='unavailable')
    except (ValueError, ValidationError, RecursionError):
        return V2CalendarPlanReply(request_id=req.request_id, status='invalid')
