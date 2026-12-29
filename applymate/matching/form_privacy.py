"""Privacy boundary for form-scoped model requests and storage of incoming scans."""
import re
from unicodedata import normalize

ZH = re.compile(
    r'身份证|身份證|证件(?:类型|种类|号|编号|信息|有效|照)|护照|港澳通行证|社保号|医保号|税号|'
    r'银行卡|银行账号|银行账户|信用卡|借记卡|密码|验证码|动态码|口令|健康|病史|疾病|体检|残疾|残障|伤残|'
    r'家庭(?:成员|关系|情况|信息|地址|住址|联系人|关系|背景|电话|人口)|亲属|家属|父母|父亲|母亲|子女|配偶|'
    r'紧急联[络系]|应急联系人|监护人|紧急电话|亲戚|直系亲人|民族(?!大学|学院|师范|职业技术|中学|学专业|学类|研究院)|宗教|政治(?:面貌|身份|情况)|党派|党员|婚姻|婚育|生育|结婚|是否已婚|孕产|'
    r'详细地址|住址|(?:居住|现居|常住|联系|通讯|通信|收件|邮寄|户籍|户口|住宅|永久|实际|家庭)(?:所在)?地址|门牌号|街道地址|'
    r'薪资|薪酬|月薪|年薪|工资|薪水|签名|签署|授权|隐私|同意.{0,15}(?:条款|协议|声明|政策)|出生|生日|生辰')
EN = re.compile(
    r'\b(?:birth|birthday|birthdate|dateofbirth|dob|bday|passport|national id|identity (?:card|number|document)|'
    r'id (?:card|number|no|type)|social security|ssn|tax id|bank (?:account|card)|credit card|debit card|'
    r'iban|cvv|cvc|password|passcode|passwd|otp|captcha|verification code|one time code|health|disability|'
    r'disabilities|medical (?:history|condition)|family (?:information|members?|contacts?|background|details)|'
    r'next of kin|emergency (?:contact|phone|person)|guardian|spouse|parent name|ethnicity|ethnic|race|religion|'
    r'religious|political|party membership|marital|marriage|fertility|pregnan\w*|children|street address|address line[123]?|'
    r'address[123]|home address|residential address|mailing address|postal address|full address|salary|compensation|'
    r'pay expectation|wages?|signature|consent|privacy|authori[sz]ation)\b', re.I)
NUMBER = re.compile(r'(?<!\d)(?:\d{16,19}|\d{17}[Xx])(?!\d)')


def private(text):
    if not isinstance(text, str):
        return False
    text = normalize('NFKC', text)
    words = re.sub(r'[\W_]+', ' ', re.sub(r'([a-z0-9])([A-Z])', r'\1 \2', text)).strip()
    return bool(ZH.search(words.replace(' ', '')) or EN.search(words) or NUMBER.search(text)
                or words.casefold() in {'address','户口所在地','idcard','idnumber'})


def manual(field):
    return any(private(getattr(field, k, None)) for k in
               ('label','name','id','group','semantic_key','semantic_label','standard_label','placeholder','format_hint'))


def public_payload(value):
    """Redact labelled records as a unit, before serialization. Keep resume array indices stable."""
    if isinstance(value, dict):
        if any(private(value.get(k)) for k in ('key','title','label','standard_label','section','group','semantic_key','name','path')):
            return {}
        return {k: public_payload(v) for k,v in value.items() if not private(k)}
    if isinstance(value, (list, tuple)):
        return [public_payload(v) for v in value]
    if isinstance(value, str):
        return '\n'.join(line for line in value.split('\n') if not private(line))
    return value


def public_scan(message):
    scan = message.payload
    fields = [f for f in scan.fields if not manual(f) and not any(private(o.label) for o in f.options)]
    if len(fields) == len(scan.fields):
        return message
    required = sum(f.required for f in fields)
    summary = scan.summary.model_copy(update=dict(total=len(fields),required=required,
        optional=len(fields)-required,unidentified=sum(f.label is None for f in fields)))
    return message.model_copy(update={'payload':scan.model_copy(update={'fields':fields,'summary':summary})})
