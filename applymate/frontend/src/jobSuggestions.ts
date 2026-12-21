import catalog from '../../chrome-extension/job-catalog.json'
const { companies, titles } = catalog
export const named = (value?: string | null) =>
  !!value?.trim() && !/^(无法识别|未识别|岗位未识别|公司未识别|未知|未知岗位|未知公司)$/.test(value.trim())
export const sameName = (a: string, b: string) => normalize(a) === normalize(b)
export const rounds = ['一面', '二面', '三面', '四面', '五面', '终面', 'HR 面', '主管面', '交叉面', '加面']
const terms: Record<string, string[]> = {
  location:
    '北京 上海 广州 深圳 杭州 南京 成都 西安 武汉 苏州 重庆 青岛 厦门 天津 长沙 合肥 郑州 福州 珠海 东莞 佛山 大连 香港 澳门 新加坡 远程办公'.split(
      ' ',
    ),
  channel: [
    '招聘官网',
    '校园招聘',
    '社会招聘',
    '内部推荐',
    'BOSS直聘',
    '实习僧',
    '猎聘',
    '牛客网',
    '智联招聘',
    '前程无忧',
    '拉勾',
    '领英',
    '招聘会',
  ],
  method: [
    '视频面试',
    '电话面试',
    '现场面试',
    '线上群面',
    '线下群面',
    '腾讯会议',
    '飞书会议',
    '钉钉会议',
    'Zoom',
    'Microsoft Teams',
  ],
  round: rounds,
  event: [
    '收到笔试通知',
    '完成测评',
    '准备作品集',
    '提交作品集',
    '收到面试邀请',
    '面试改期',
    '面试复盘',
    '跟进反馈',
    '薪资沟通',
    '背景调查',
    '签署录用协议',
  ],
  school:
    '北京大学 清华大学 北京师范大学 北京航空航天大学 北京理工大学 中国人民大学 中国科学技术大学 复旦大学 同济大学 上海交通大学 浙江大学 南京大学 武汉大学 中山大学 华中科技大学 西安交通大学 哈尔滨工业大学 四川大学 电子科技大学 北京邮电大学'.split(
      ' ',
    ),
  major:
    '计算机科学与技术 软件工程 人工智能 数据科学与大数据技术 数学与应用数学 信息管理与信息系统 通信工程 电子信息工程 金融学 经济学 工商管理 市场营销 新闻学 英语 心理学 统计学 工业设计'.split(
      ' ',
    ),
  degree: ['博士研究生', '硕士研究生', '本科', '学士', '大专', '高中', '在读博士', '在读硕士'],
  skill: [
    '数据分析',
    '产品设计',
    '用户研究',
    '需求分析',
    '项目管理',
    '机器学习',
    '深度学习',
    '自然语言处理',
    '大语言模型',
    'Python',
    'Java',
    'JavaScript',
    'TypeScript',
    'SQL',
    'C++',
    'Go',
    'React',
    'Excel',
    'Power BI',
    'Tableau',
    'Figma',
    'Axure',
    'PyTorch',
    'LangGraph',
    'FastAPI',
    'Git',
    'Docker',
  ],
  language: ['中文', '普通话', '英语', '日语', '法语', '德语', '韩语', '西班牙语', '粤语'],
  proficiency: ['母语', '听说读写流利', '流利', '熟练', '日常交流', '基础'],
  certificate: [
    '大学英语四级',
    '大学英语六级',
    '雅思',
    '托福',
    '普通话水平测试',
    '计算机二级',
    'PMP',
    '注册会计师',
  ],
  tags: [
    '自我介绍',
    '项目复盘',
    '简历深挖',
    '行为面试',
    '技术问题',
    '产品分析',
    '商业分析',
    '案例分析',
    '岗位动机',
    '职业规划',
  ],
  award: ['国家奖学金', '国家励志奖学金', '优秀毕业生', '优秀学生干部', '三好学生'],
  role: [
    '项目负责人',
    '核心成员',
    '产品负责人',
    '项目成员',
    '技术负责人',
    '开发者',
    '组长',
    '产品经理',
    '数据分析师',
  ],
}
export function suggestions(key: string, value: string, recent: (string | null)[] = []) {
  if (key === 'company' || key === 'title') return jobSuggestions(key, value, recent)
  return [...new Set([...recent, ...(terms[key] || [])])]
    .filter((n): n is string => !!n && normalize(n).includes(normalize(value)) && n !== value)
    .slice(0, 12)
}
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

export function jobSuggestions(kind: 'company' | 'title', value: string, recent: (string | null)[]) {
  const query = normalize(value)
  const catalog = kind === 'company' ? companies : titles
  const entries = [...recent.filter((name): name is string => !!name).map((name) => [name]), ...catalog]
  const seen = new Set<string>()
  const prefix: string[] = []
  const other: string[] = []
  for (const [name, ...aliases] of entries) {
    const key = normalize(name)
    if (!key || seen.has(key) || key === query) continue
    if (key.startsWith(query)) prefix.push(name)
    else if (key.includes(query) || aliases.some((alias) => normalize(alias).includes(query)))
      other.push(name)
    else continue
    seen.add(key)
  }
  return [...prefix, ...other].slice(0, 10)
}
