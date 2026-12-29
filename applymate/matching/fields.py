import re
from dataclasses import dataclass
from datetime import date, datetime, time
from urllib.parse import urlsplit

from bridge_protocol import PRIVATE_FIELD, ScanField
from matching.form_skill import CONTEST, local_key
from matching.schemas import Value
from matching.screening import normalized
from matching.structure import compatible


@dataclass(frozen=True)
class Standard:
    label: str
    resume_path: str | None = None
    aliases: tuple[str, ...] = ()
    reusable: bool = False
    confirm: bool = False


def standard(label, path, aliases, *, reusable=False, confirm=False):
    return Standard(label, path, tuple(normalized(alias) for alias in aliases.split('|')), reusable, confirm)


STANDARDS = {
    **{key: Standard(label, 'competitions[].' + leaf) for key, (label, leaf) in CONTEST.items()},
    'name': standard('姓名', 'personal_info.name', '姓名|中文名|中文姓名|应聘者姓名|本人姓名|真实姓名|全名|您的姓名|name|full name|legal name|your name'),
    'email': standard('电子邮箱', 'personal_info.email', '邮箱|邮箱地址|常用邮箱|个人邮箱|电子邮箱地址|电子邮箱|电子邮件|联系邮箱|email|e mail|email address'),
    'phone': standard('联系电话', 'personal_info.phone', '电话|11位手机号|11 位手机号|联系电话 手机|联系电话 手机号|移动电话|电话号码|联系手机|联系手机号|联系电话|手机|手机号码|手机号|手机号码含区号|phone|telephone|mobile|mobile number|phone number'),
    'location': standard('现居地', 'personal_info.location', '现居地|居住城市|居住地|现居城市|当前城市|所在地|当前所处地|所处地|目前所在地|当前所在地|current location|current city|residence'),
    'website': standard('个人网站', 'personal_info.website', '个人网站|个人主页|personal website|personal site|website'),
    'linkedin': standard('LinkedIn 链接', 'personal_info.linkedin', 'linkedin|linkedin url|linkedin profile'),
    'school': standard('学校名称', 'education[].school', '学校|校名|学校名称|院校名|毕业院校名称|就读学校|所在学校|学校全称|院校全称|院校名称|所在院校|就读院校|毕业学校|学校 院校|院校|毕业院校|大学|教育机构|university|school|school name|institution|educational institution|university name|college'),
    'faculty': standard('学院或院系', 'education[].major', '学院|院系|院系名称|学院名称|所属学院|所在学院|所在院系|faculty'),
    'major_group': standard('专业类或一级学科', 'education[].major', '专业类|专业类别|专业分类|所属专业类|所学专业类别|专业大类|专业类型|学科类别|学科分类|学科类|学科专业类别|专业所属学科|所属一级学科|一级学科|一级学科名称|专业所属类别|major category|discipline category'),
    'discipline': standard('学科门类', 'education[].major', '学科门类|学科大类|所属学科门类|专业门类|门类|学科所属门类|专业所属学科门类'),
    'major': standard('所学专业', 'education[].major', '专业|专业名|所读专业|所学专业|专业全称|主修专业|就读专业|所在专业|专业名称|所学专业名称|专业方向|major|field of study|discipline'),
    'degree': standard('学历或学位', 'education[].degree', '学历|学位|学历名称|学位名称|学历层次|学历 学位|最高学历|最高学位|degree|education level|qualification'),
    'education_start': standard('入学时间', 'education[].start_date', '入学时间|入学日期|入学年月|入学年份|enrollment date|education start date'),
    'graduation': standard('毕业时间', 'education[].end_date', '毕业时间|预计毕业年月|毕业日期|预计毕业时间|预计毕业日期|毕业年份|毕业年月|graduation date|expected graduation date|graduation month|graduation year', reusable=True),
    'coursework': standard('相关课程', 'education[].relevant_coursework', '主修课程|相关课程|核心课程|relevant coursework'),
    'gpa': standard('平均绩点', 'education[].gpa', '平均绩点|绩点|gpa|grade point average'),
    'employer': standard('公司或雇主', 'experience[].company', '公司|公司名称|工作单位|实习公司|实习单位|雇主|employer|company name|organization'),
    'position': standard('曾任职位', 'experience[].position', '曾任职位|职位名称|担任职位|实习岗位|job title|position title|role'),
    'work_start': standard('工作开始日期', 'experience[].start_date', '工作开始日期|工作开始时间|实习开始时间|实习开始日期|任职开始时间|employment start date|work start date'),
    'work_end': standard('工作结束日期', 'experience[].end_date', '工作结束日期|工作结束时间|实习结束时间|实习结束日期|任职结束时间|employment end date|work end date'),
    'work_results': standard('工作业绩', 'experience[].description', '工作业绩|工作成果|实习成果|主要业绩|业务成果|核心成果|work achievements'),
    'work_duties': standard('工作职责', 'experience[].description', '工作职责|职责描述|岗位职责|实习职责|主要职责|个人职责|核心职责|负责内容|responsibilities|duties'),
    'work_details': standard('工作经历描述', 'experience[].description', '工作内容|实习内容|工作经历|工作描述|实习描述|工作经历描述|业务背景|work experience|job description'),
    'project': standard('项目名称', 'projects[].name', '项目名称|项目标题|项目名|project name|project title'),
    'project_role': standard('项目角色', 'projects[].role', '项目角色|项目中担任的角色|在项目中担任的角色|在项目中担任角色|项目担任角色|项目中角色|项目职务|项目职责角色|project role'),
    'project_start': standard('项目开始时间', 'projects[].start_date', '项目开始时间|项目开始年月|项目开始日期|project start date'),
    'project_end': standard('项目结束时间', 'projects[].end_date', '项目结束时间|项目结束年月|项目结束日期|project end date'),
    'project_tech': standard('项目技术栈', 'projects[].technologies', '项目技术栈|项目技术|project technologies'),
    'project_duties': standard('项目职责', 'projects[].description', '项目职责|个人职责|主要职责|承担职责|个人贡献|负责内容|项目中承担的工作|在项目中的职责|项目分工|个人分工|project responsibilities|duties'),
    'project_results': standard('项目成果', 'projects[].description', '项目成果|项目业绩|项目产出|项目收获|项目成效|project results|project achievements'),
    'project_details': standard('项目经历描述', 'projects[].description', '项目经历|项目简介|项目介绍|项目描述|项目背景|项目概况|项目内容|project description|project experience'),
    'skills': standard('技能', 'skills', '技能|专业技能|掌握的技术|开发语言|编程语言|程序设计语言|skills|technical skills|technologies'),
    'award_issuer': standard('授奖单位', 'awards[].issuer', '授奖单位|颁奖单位|授奖机构|颁奖机构'),
    'award_description': standard('奖项描述', 'awards[].description', '奖项描述|获奖描述|奖项说明'),
    'extra_title': standard('补充信息标题', 'additional_sections[].title', '补充信息标题'),
    'extra_content': standard('补充信息内容', 'additional_sections[].content', '补充信息内容'),
    'certification': standard('证书名称', 'certifications[].name', '证书|证书名称|证书名|认证名称|认证|certification|certificate|certificate name'),
    'certificate_issuer': standard('证书颁发机构', 'certifications[].issuer', '发证机构|证书颁发机构|issuing organization'),
    'certificate_date': standard('证书获得时间', 'certifications[].date', '发证时间|证书获得时间|issue date'),
    'awards': standard('奖项名称', 'awards[].name', '奖项|奖项名称|荣誉名称|获奖名称|奖项名|获奖情况|获奖项目|award name|award|awards|honors'),
    'award_type': standard('获奖类型', None, '获奖类型|奖项类型|荣誉类型|award type'),
    'award_date': standard('获奖时间', 'awards[].date', '获奖时间|获奖日期|获奖年月|获奖年份|获奖年限|获得奖项时间|获奖年度|award date|date awarded'),
    'languages': standard('语言名称', 'languages[].name', '语言|语言名称|语种|语言能力|外语|languages|language'),
    'language_level': standard('语言熟练程度', 'languages[].proficiency', '语言熟练程度|外语水平|外语考试 等级|外语考试|外语等级|英语等级|语言等级|language proficiency'),
    'summary': standard('个人介绍', 'summary', '个人介绍|自我评价|自我描述|个人总结|个人优势简介|自我介绍|个人简介|professional summary|personal summary|about yourself|summary'),
    'wechat': standard('微信号', None, '微信号|微信|wechat|wechat id', reusable=True),
    'availability': standard('可入职时间', None, '可入职时间|入职时间|到岗时间|什么时候可以到岗|可开始日期|availability|available start date|earliest start date|start date|available from', reusable=True),
    'location_preference': standard('工作地点偏好', None, '工作城市|意向城市|意向地点|期望工作地点|工作地点偏好|期望城市|preferred location|work location|location preference', reusable=True),
    'work_mode': standard('工作方式偏好', None, '可工作方式|工作方式|工作方式偏好|work mode|working mode|working arrangement', reusable=True),
    'job_type': standard('期望工作性质', None, '期望工作性质|工作性质|求职类型|岗位性质|employment type|job type', reusable=True),
    'preferred_role': standard('意向岗位或方向', None, '意向岗位|期望职位|期望岗位|意向方向|熟悉方向|target role|preferred role|desired position', reusable=True),
    'transfer_acceptance': standard('调剂或转正意向', None, '是否接受调剂|是否服从调剂|是否服从岗位分配|是否需要实习转正|接受调剂|服从分配', reusable=True),
    'relocation': standard('是否愿意搬迁', None, '是否愿意搬迁|是否接受异地|愿意搬迁|willing to relocate|relocation|open to relocation', reusable=True),
    'experience_length': standard('工作年限', None, '工作年限|工作经验年限|years of experience|experience in years', reusable=True),
    'referral': standard('职位来源或内推', None, '消息来源|从哪里得知该职位|职位来源|内推人|how did you hear about us|referral source|referrer'),
    'department': standard('意向部门', None, '意向部门|申请部门|preferred department|department preference'),
    'salary': standard('期望薪资', None, '期望薪资|期望薪酬|expected salary|salary expectation', reusable=True, confirm=True),
    'work_auth': standard('工作授权', None, '工作授权|work authorization', reusable=True, confirm=True),
    'visa': standard('签证或担保情况', None, '签证|visa', reusable=True, confirm=True),
    'application': Standard('岗位申请问题'),
    'manual': Standard('请人工处理'),
    'unknown': Standard('待补充资料'),
}
PRIVATE = re.compile(r'身份证|护照号|社保号|社会保障号|\b(?:ssn|social security number|passport number|national id)\b', re.I)
PROTECTED = re.compile(r'性别|种族|民族|残障|残疾|宗教|婚姻|性取向|政治面貌|国籍|出生|血型|\b(?:gender|sex|race|ethnicity|disability|disabled|religion|marital|orientation|veteran|nationality|date of birth|birthdate)\b', re.I)
LEGAL = re.compile(r'同意|授权书|隐私|签名|签字|承诺|声明|条款|免责声明|法律|背景调查|诚信|真实性|条约|\b(?:agree|consent|privacy|signature|attest|declaration|warranty|terms|certify|background check|gdpr|authorization form|acknowledg\w*|criminal)\b', re.I)
SENSITIVE = [
    ('salary', re.compile(r'薪[资酬]|月薪|年薪|工资|收入|报酬|\b(?:salary|compensation|pay expectations?|income)\b')),
    ('visa', re.compile(r'签证|担保|\b(?:visa|sponsor\w*)\b')),
    ('work_auth', re.compile(r'工作授权|工作许可|有权工作|合法工作|工作资格|\b(?:work authorization|work permit|right to work|authorized to work|eligible to work|legally authorized|work eligibility)\b')),
]
APPLICATION = re.compile(r'为何|动机|为什么|为什么对|谈谈|如何看待|最大的成就|代表性成果|阐述|\b(?:why|describe|tell us about|what makes you|greatest achievement|motivated|what interests you|good fit)\b')
CHOICE_TYPES = {'radio', 'checkbox', 'select', 'combobox', 'listbox'}
OPTION_OTHER = re.compile(r'^(?:其他|其它|other(?: please specify)?|others|其他 请注明|其他 请说明)$')


def privacy_text(field: ScanField) -> str:
    return ' '.join(normalized(s) for s in (field.label, field.group, re.sub(r'([a-z])([A-Z])', r'\1 \2', field.name or '')))


def explicit_key(field: ScanField) -> str | None:
    text = normalized(field.label)
    context = privacy_text(field)
    if (PRIVATE_FIELD.search(context) or PRIVATE.search(context) or PROTECTED.search(context)
            or LEGAL.search(context) or field.type in {'file', 'color', 'range'}
            or (field.type in {'radio', 'checkbox', 'listbox'} and not field.options)
            or (field.type == 'checkbox' and len(field.options) < 2 and (text in {'至今', '在职', '在读', '目前'} or not re.search(r'是否|接受|服从|调剂|转正|愿意|搬迁', text)))):
        return 'manual'
    for key, pattern in SENSITIVE:
        if pattern.search(context):
            return key
    if APPLICATION.search(text):
        return 'application'
    group = normalized(field.group)
    if re.search(r'紧急联系|推荐人|内推人|监护人|家属|备用|emergency|referee|reference contact|alternate contact', context):
        return 'manual'
    text = re.sub(r'^(?:请)?(?:输入|选择|填写|搜索|填入|补充)\s*(?:您的|你的)?\s*', '', text)
    text = re.sub(r'^(?:您的|你的|本人)\s*', '', text)
    text = re.sub(r'\s+(?:必填|选填|yyyy mm(?: dd)?|年 月|精确到月)$', '', text)
    if meaning := local_key(group, text):
        return meaning
    if re.fullmatch(r'项目名称\s*(?:或|含|如|包括)?\s*校[内外园]实践(?:名称)?', text):
        return 'project'
    education = re.fullmatch(r'(?:最高学历|本科|硕士研究生|硕士|博士研究生|博士|专科|研究生)(?:阶段|期间|的)?\s*(.+)', text)
    if education:
        for key, item in STANDARDS.items():
            if (item.resume_path or '').startswith('education[]') and education[1] in item.aliases:
                return key
    if text in {'证件类型', '证件号码', '电话区号', '手机区号', '区号', '国家 地区区号', '手机号码国家 地区区号', '学历类型'}:
        return 'manual'
    if re.search(r'自我评价|个人介绍|个人简介|个人总结', group) and text in {'描述','内容','描述内容'}:
        return 'summary'
    if re.search(r'工作经历|工作经验|实习|employment|internship|work experience', group):
        if text in {'职位','岗位','岗位名称','职务','职位 岗位','职务名称','position'}:
            return 'position'
        if text in {'职责','岗位职责','工作职责','实习职责','主要职责','职责描述','负责内容','responsibilities'}:
            return 'work_duties'
        if text in {'成果','业绩','工作业绩','工作成果','实习成果','主要成果','achievements'}:
            return 'work_results'
        if text in {'描述','描述内容','实习描述','工作内容','实习内容','职责与业绩','description'}:
            return 'work_details'
        if text in {'单位','单位名称','企业名称','所在公司','company'}:
            return 'employer'
    if re.search(r'证书|certificat', group):
        if text in {'名称', 'name', 'title'}:
            return 'certification'
        if text in {'日期', '时间', '获得时间', '颁发时间', '获取时间', '颁发日期', '获得日期', 'date'}:
            return 'certificate_date'
        if text in {'颁发机构', '颁发单位', '发证单位', '机构', 'issuer'}:
            return 'certificate_issuer'
    if re.search(r'语言|语种|language', group) and text in {'熟练程度', '精通程度', '掌握程度', '水平', 'proficiency'}:
        return 'language_level'
    if re.search(r'技能|skills?', group) and text in {'名称', '技能名称', '技能名', 'skill', 'skill name'}:
        return 'skills'
    if re.search(r'其他信息|补充信息|additional information', group):
        if text in {'标题', '名称', 'title'}:
            return 'extra_title'
        if text in {'内容', '描述', 'content'}:
            return 'extra_content'
    if re.search(r'获奖|奖项|荣誉|award|honor', group):
        if text in {'颁发机构', '颁发单位', '主办方', '机构', 'issuer'}:
            return 'award_issuer'
        if text in {'描述', '说明', '获奖情况说明', 'description'}:
            return 'award_description'
        if text in {'名称', 'name', 'title'}:
            return 'awards'
        if text in {'日期', '时间', '获得时间', '颁发时间', 'date'}:
            return 'award_date'
    if re.search(r'项目|project', group):
        if text in {'职责','个人职责','项目职责','主要职责','职责描述','个人贡献','负责内容','分工','responsibilities'}:
            return 'project_duties'
        if text in {'成果','项目成果','项目业绩','项目产出','项目收获','achievements'}:
            return 'project_results'
        if text in {'描述','概述','描述内容','项目内容','项目简介','项目介绍','项目背景','description'}:
            return 'project_details'
        if text in {'名称', '标题', 'name', 'title'}:
            return 'project'
        if text in {'开始时间', '开始年月', '开始日期', 'start date'}:
            return 'project_start'
        if text in {'结束时间', '结束年月', '结束日期', 'end date'}:
            return 'project_end'
        if text in {'角色', '担任角色', '担任的角色', '职务', '担任职务', 'role'}:
            return 'project_role'
        if text in {'技术栈', '使用技术', 'technologies'}:
            return 'project_tech'
    if text in {'结束时间', '结束年月', '结束日期', 'end date'} and re.search(r'教育|学校|education', group):
        return 'graduation'
    # Nested section labels disambiguate terse repeated form labels.
    if text in {'开始时间', '开始年月', '开始日期', 'start date'}:
        if re.search(r'教育|学校|education', group):
            return 'education_start'
        if re.search(r'工作|实习|experience|employment', group):
            return 'work_start'
    if text in {'结束时间', '结束年月', '结束日期', 'end date'} and re.search(r'工作|实习|experience|employment', group):
        return 'work_end'
    if field.type in {'combobox', 'select'} and not field.options and not any(
            text in STANDARDS[k].aliases for k in ('school', 'major', 'degree', 'faculty', 'major_group',
                                                  'discipline', 'location', 'employer', 'position', 'languages', 'language_level',
                                                  'skills', 'location_preference', 'availability', 'work_mode', 'job_type', 'preferred_role', 'department')):
        return 'manual'
    for key, item in STANDARDS.items():
        if text in item.aliases:
            return key
    if field.type in {'email', 'tel'} and re.search(r'补充|紧急|备用|alternate|emergency|reference|second', text):
        return 'unknown'
    return None


def contextual_keys(fields: list[ScanField]) -> dict[str, str]:
    """Resolve common bare placeholders within a short, ordered form block."""
    keys = {f.field_key: key for f in fields if (key := explicit_key(f)) is not None}
    dates = {'education': ('education_start', 'graduation'), 'experience': ('work_start', 'work_end'),
             'projects': ('project_start', 'project_end')}
    generic = {'选择日期', '请选择日期', '日期', 'select date', '选择时间', '请选择时间'}
    section = None
    last_anchor = -10
    for i, field in enumerate(fields):
        key = keys.get(field.field_key)
        if key:
            path = STANDARDS[key].resume_path or ''
            section = path.split('[]')[0] if '[]' in path else None
            last_anchor = i
            continue
        label = normalized(field.label)
        if not field.group and section in dates and i - last_anchor <= 3 and label in {'开始时间', '开始年月', '开始日期'}:
            # Detached date range in the preceding education/job/project block, never an isolated date.
            end = fields[i+1] if i+1 < len(fields) else None
            if end and not end.group and normalized(end.label) in {'结束时间', '结束年月', '结束日期'} and end.field_key not in keys:
                keys[field.field_key], keys[end.field_key] = dates[section]
        elif label in generic:
            pair = fields[i:i + 2]
            if (section in dates and i - last_anchor <= 3 and len(pair) == 2
                    and (not field.group or not fields[last_anchor].group or fields[last_anchor].group == field.group)
                    and normalized(pair[1].label) in generic and pair[1].field_key not in keys
                    and pair[1].group == field.group and (i + 2 == len(fields) or normalized(fields[i + 2].label) not in generic)):
                keys[field.field_key], keys[pair[1].field_key] = dates[section]
            else:
                keys[field.field_key] = 'unknown'
                section = None
        elif section in dates and i - last_anchor <= 3:
            if section == 'experience' and label in {'请输入职位', '职位'}:
                keys[field.field_key] = 'position'
            elif label in {'请输入描述内容', '描述内容'} and section != 'education':
                keys[field.field_key] = 'project_details' if section == 'projects' else 'work_details'
    for field in fields:
        key = keys.get(field.field_key)
        if key and not compatible(field, STANDARDS[key].resume_path):
            keys[field.field_key] = 'manual'
    return keys


def acceptable(value: Value, kind: str, options: list[str], *, multiple=False) -> Value:
    """Return original website option labels and reject formatting guesses."""
    if options:
        if isinstance(value, list) and kind != 'checkbox' and not multiple:
            raise ValueError('此题只能选一个网页选项。')
        items = value if isinstance(value, list) else [value]
        if len(set(items)) != len(items):
            raise ValueError('不能重复提交选项。')
        choices = []
        for item in items:
            matches = [option for option in options if option == item]
            if not matches:
                # Permit case/space equivalence, not punctuation or meaning changes.
                def equivalent(s):
                    return ' '.join(s.casefold().split())
                matches = [option for option in options if equivalent(option) == equivalent(item)]
            if len(matches) != 1:
                raise ValueError('请从官网提供的选项中选择。')
            choices.append(matches[0])
        return choices if multiple or kind == 'checkbox' else choices[0]
    if not isinstance(value, str):
        raise ValueError('此题只接受一项文本答案。')
    value = value.strip()
    if not value:
        raise ValueError('请填写答案。')
    try:
        if kind == 'date':
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
                raise ValueError
            date.fromisoformat(value)
        elif kind == 'month':
            if not re.fullmatch(r'\d{4}-\d{2}', value):
                raise ValueError
            date.fromisoformat(value + '-01')
        elif kind == 'week':
            if not re.fullmatch(r'\d{4}-W\d{2}', value):
                raise ValueError
            date.fromisoformat(value + '-1')
        elif kind == 'time':
            if not re.fullmatch(r'\d{2}:\d{2}(?::\d{2})?', value):
                raise ValueError
            time.fromisoformat(value)
        elif kind == 'datetime-local':
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?', value):
                raise ValueError
            datetime.fromisoformat(value)
        elif kind == 'number' and not re.fullmatch(r'[+-]?(?:\d+(?:\.\d+)?|\.\d+)', value):
            raise ValueError
        elif kind == 'email' and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', value):
            raise ValueError
        elif kind == 'tel' and (not re.fullmatch(r'[+\d() .-]+', value) or not 5 <= sum(c.isdecimal() for c in value) <= 20):
            raise ValueError
        elif kind == 'url':
            url = urlsplit(value)
            if url.scheme not in {'http', 'https'} or not url.hostname or url.username or url.password or re.search(r'\s', value):
                raise ValueError
    except ValueError:
        raise ValueError('答案格式与官网字段不符，请检查后重试。') from None
    return value


def supplement_key(key: str, label: str, options: list[str], scope: str = '') -> str:
    from hashlib import sha256
    if key == 'graduation' and scope:
        return f'{key}:{sha256(scope.encode()).hexdigest()[:24]}'
    # A yes/no answer may reverse meaning with different wording on another site.
    if key in {'work_auth', 'visa', 'salary', 'relocation'}:
        signature = '\x1f'.join([normalized(label), *sorted(o.casefold().strip() for o in options)])
        return f'{key}:{sha256(signature.encode()).hexdigest()[:24]}'
    # Generic buckets must keep distinct labels separate so they never overwrite each other.
    if key in {'unknown', 'application', 'referral', 'award_type'}:
        return f'{key}:{sha256(normalized(label).encode()).hexdigest()[:24]}'
    return key
