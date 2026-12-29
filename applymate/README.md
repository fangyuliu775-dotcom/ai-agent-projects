# ApplyMate

**源码预览版 · Chrome 扩展 0.42.0**　[运行 SOP](RUNBOOK.md) · [版本记录](CHANGELOG.md) · [扩展说明](chrome-extension/README.md) · [浏览器连接](native-host/README.md)

ApplyMate 是一款面向求职者的本地桌面助手。你可以维护主简历，选择招聘网页或岗位描述进行匹配，逐项核对填写建议，并管理投递与面试记录。

**第一次运行请从 [运行 SOP](RUNBOOK.md) 开始。** 无需模型密钥即可在本地运行模拟表单测试。体验问答可运行 `agent.py`。完整工作台需要同时启动 FastAPI 和 Electron。

| 目录 | 职责 |
| --- | --- |
| `frontend/` | Electron 桌面端、React 工作台和 Vite 开发服务 |
| `chrome-extension/`、`native-host/` | 浏览器表单扫描、填写与本机通信 |
| `resume/`、`matching/` | 简历解析、版本管理、语义识别与匹配 |
| `career/`、`coach/` | 投递记录、面试资料和问答 |
| `tests/` | Python 自动化测试 |

> 启用模型功能后，相关文本会按功能发送给配置的模型服务。请先使用虚构资料测试，勿提交本地 `.env`、`data/` 或真实求职文件。官网提交由用户自行确认。

## 后端与简历解析

完成首次环境配置后，在 `applymate/` 目录启动后端：

```bash
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn api:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

服务复用 `.env` 中的 `DASHSCOPE_API_KEY`、`DASHSCOPE_BASE_URL` 和
`DASHSCOPE_MODEL`。上传字段名为 `file`，支持 PDF、DOCX 和旧版 Word DOC，
单文件上限为 50 MB（52,428,800 字节）。DOC 依赖 macOS 自带的 `/usr/bin/textutil`，
无需安装额外 Python 包；没有该工具的环境仍可使用 PDF 和 DOCX。

```bash
curl -sS -X POST http://127.0.0.1:8000/api/resume/parse \
  -F 'file=@/absolute/path/to/resume.pdf'
```

也可以打开本地接口文档 `http://127.0.0.1:8000/docs`，选择
`POST /api/resume/parse`，通过 **Try it out** 上传文件。点击 **Execute** 后，
看 **Server response** 中本次请求的状态码和正文；下方 **Responses** 列的是接口支持的响应类型。

成功时返回 `{"success": true, "data": {...}, "warnings": []}`。失败时返回
`{"success": false, "error": {"code": "...", "message": "..."}}`。
模型结果未通过校验时，`error.details` 会指出失败的字段和原因。
如果模型返回合法 JSON，但顶层不是对象，服务会使用严格的 JSON Schema 格式重试一次。
当前项目配置的 Qwen 模型支持此格式；更换模型时需确认新模型支持 `json_schema`。
若重试后顶层类型仍不正确，接口返回 `502 RESUME_VALIDATION_FAILED`，
`error.details` 会标出根路径 `$`、预期的 `object` 和实际 JSON 类型，不包含模型原始响应。

原始文件只在内存里处理。可提取的文本会发给配置的 DashScope 模型；服务不保存上传文件，
简历工作流也不写检查点或 LangSmith 跟踪。纯扫描 PDF 不做 OCR，会返回 `PDF_NO_TEXT`。
DOCX 解压后的大小上限为 150 MB，提取的简历文本上限为 100,000 字符。

## 桌面应用

先按上文启动 FastAPI，再在另一个终端从项目根目录运行：

```bash
cd frontend
npm ci
npm run desktop:dev
```

此命令先在本机启动 Vite，再打开 ApplyMate 的 Electron 窗口。Vite 默认从 5173 端口开始，
被占用时会顺延到可用端口。FastAPI 仍由你单独启动；
应用顶部显示 `/api/health` 的连接状态，健康检查不访问数据库或 Qwen。

本地检查生产构建（不需要 Vite 开发服务）：

```bash
cd frontend
npm run build
npm run desktop:start
```

生产模式从 `dist` 加载现有页面，`applymate://workspace` 提供工作台和 `/my-resume`，
只转发已使用的 API 到 `http://127.0.0.1:8000`。如需测试其他后端端口，可设置
`APPLYMATE_API_TARGET` 为另一个 `http://127.0.0.1:<端口>`。模型凭据仍由 Python 读取。
渲染进程使用沙箱，预加载仅提供应用信息；应用会拦截外部跳转、新窗口和权限请求。

## 我的简历（浏览器模式）

后端启动后，另开一个终端，在项目根目录运行：

```bash
cd frontend
npm ci
npm run dev
```

打开 Vite 显示的本地地址，从工作台选择 **我的简历**（也可以直接访问 `/my-resume`）。
前端默认把 `/api` 请求代理到 `http://127.0.0.1:8000`；后端端口不同时，可在启动前端时
设置环境变量 `APPLYMATE_API_TARGET`。两个服务的开发命令都绑定到本机地址。

上传 PDF 或 Word 简历（DOCX，macOS 也支持 DOC，最大 50 MB）后，在各个区块检查和编辑解析结果。**保存为主简历 → 确认保存**
才会保存。已有主简历时，新上传结果先展示与当前版本的差异。未确认的草稿保留在当前浏览器标签页
的会话存储中，可刷新或返回页面后继续编辑。想保留到下次打开网站时，需要确认保存。
**版本历史**可查看以前的版本；确认恢复后会创建一个新版本，已有历史继续保留。

SQLite 默认路径为项目下的 `data/applymate.sqlite3`，首次访问档案接口时自动建表。
可通过启动 Uvicorn 时的环境变量 `RESUME_DB_PATH` 指定另一个 SQLite 文件。
数据库只保存用户确认的结构化简历及版本信息。上传的原始文件不写入数据库。

| 方法与路径 | 响应 |
| --- | --- |
| `GET /api/resume/profile` | 当前主简历；未保存时为 `null` |
| `PUT /api/resume/profile` | 请求体为完整的 `ResumeProfile`，响应为保存后的主简历及版本信息 |
| `GET /api/resume/profile/versions` | 由新到旧的版本列表，含 `version_id`、`created_at` 和可选的恢复来源 |
| `GET /api/resume/profile/versions/{version_id}` | 对应版本的完整结构化简历 |
| `POST /api/resume/profile/versions/{version_id}/restore` | 复制选定版本，返回新主简历及新版本信息 |

档案响应中的 `profile` 使用与解析接口相同的 `ResumeProfile` 字段。版本时间为 UTC；
前端按浏览器的本地时区显示。写入版本快照及更新主简历在同一个 SQLite 事务中完成。

## 测试

后端测试使用 Mock Qwen 和临时 SQLite 文件：

```bash
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```

在项目目录运行离线表单回归，无需真实简历和模型密钥。Word 分页相关的后端测试需要 LibreOffice。

```bash
node chrome-extension/tests/v3-offline.mjs
node chrome-extension/tests/v42-offline.mjs
```

前端类型检查、构建和浏览器验收：

```bash
cd frontend
npm run typecheck
npm run build
npm run test:e2e
npm run test:desktop
```

浏览器验收默认使用本机的 Google Chrome。它会临时启动 Vite、FastAPI 和 Qwen 模拟服务，
上传虚构 PDF 与 DOCX，验证真实 API 和隔离的 SQLite 数据库，完成后清理测试文件。
桌面验收会分别启动加载 Vite 的窗口和加载 `dist` 的窗口，使用同样的隔离方式。

## Chrome 扩展与桌面本地连接

扩展识别后，可手动发送结果到桌面工作台的「浏览器连接」卡片。首次使用需构建并注册 Native Host；请参阅 [本地连接安装与验证](native-host/README.md)。原有 FastAPI 和桌面启动方式保持不变，生产使用应让服务只监听 `127.0.0.1`。

点击「AI 识别当前网页」时，插件会准备页面结构并通过本机服务请求模型，可能展开栏目或新增记录。点击「发送到桌面端」后，工作台按公司和岗位显示扫描结果。请先在测试页面验证操作。

在岗位卡片右侧或岗位详情中，可编辑公司名称和岗位名称，或确认删除单个岗位。手动名称会用于桌面显示和之后新建的匹配，同一岗位重新扫描不会覆盖手动名称。删除只移除暂存岗位和扫描结果，已有的匹配记录会保留。岗位及其手动名称在 FastAPI 重启时会清空。

## 简历匹配

Chrome 发送表单后，在桌面工作台点开岗位，再点「和主简历匹配」。也可以直接打开左侧「简历匹配」并选择收到的岗位。核对每条工作、项目和教育经历是否与简历对应，再检查选项和日期。

模型匹配会使用过滤后的字段、选项、简历及相关补充内容。识别出的出生日期、证件、健康、薪资和授权等字段留在网页手填。自由文本可能包含个人信息，请先检查材料。单独保存到附件库的文件会保留在本机，填写时可能上传到目标网站。

在「经历日期核对」中可以只为当前匹配确认具体日期。若简历为“至今”且网站要求填写具体日，请根据实际情况决定是否补充。模型不会把“至今”推算成今天。重新扫描后请重新匹配。

重复栏位先按经历名称、学历、官网分组编号或数组下标定位；缺少明确标识时按表单块与简历顺序对应，单组教育栏优先按学历层次、毕业年份选择。官网多出的空栏不创建新经历。问题卡显示关联方式、对应经历及已补充内容。缺少名称时有可辨识的经历和名称栏才先询问名称；跳过名称不会继续追问孤立的角色和时间。可以跳过、修改或从匹配记录继续。旧版记录保留原回答，需重新匹配才能建立新的经历关联。

选择岗位后点「添加 JD」，粘贴岗位描述，或粘贴、上传 PNG/JPEG 截图（每张最多 8 MB，支持多次追加）。截图通过 macOS Vision 在本机转为文字，需安装 Swift 命令行工具；其他平台可直接粘贴文字。检查文字后点「用于本次匹配」，再点「开始匹配」。没有 Chrome 表单也可选「仅匹配 JD」。JD 草稿在当前页面按岗位区分，刷新前请先完成匹配。

附带 JD 时，Qwen 接收 JD 文字（最多 12000 字）和简历正文，不发送 `personal_info` 栏、用户补充库或截图。正文自由文本中仍可能含个人信息。系统核对岗位要求和引用的简历片段是否来自原文，官网匹配时仅将 JD 对照结果放在独立的折叠区域，不触发项目深挖和面试提问。「仅匹配 JD」模式允许主动补充相关事实。成功匹配后 JD 原文、分析和已保存回答保存在 `match_job_descriptions`，可在匹配记录中查看。原始图片不保存。

### 制作投递简历

点击「制作投递简历」直接预览投递副本。以本次匹配的主简历版本为基础，按具体经历和字段合并已确认的回答。仅用于申请的薪资、授权等回答不会合并。JD 补充有唯一项目或公司依据时归入对应经历，其余放在「补充信息」。展开「查看明细」可核对去向和未写入原因。需要修改时在问答记录中修改回答，再打开预览。已保存的 JD 回答可在修改时选择「用 Qwen 精简此回答」；只有点击该按钮才会将该回答发送给模型，保存前可恢复原回答。自动排版本身在本地完成，原件和预览不写入数据库。

- 自动排版 A4：按匹配时的简历版本生成单页 PDF，先收紧间距，再调整字号。
- 按原版式合并 PDF / DOCX：选择单页文字 PDF 或可编辑的 DOCX（上限 16 MB），自动定位项目标题、分栏奖项、表格单元格和已有日期，合并已确认的事实。优先使用空白位置，拥挤时调整局部排版。无法可靠定位的回答带说明排在同页末尾，明细标为「补充信息」。若一页无法完整容纳，提示精简，不截断或附加补充页。多页 PDF 可改用基于主简历的 A4 模式。
- 原版 PDF 的新增文字跟随插入位置的字体、字号、颜色和粗细。原件仅嵌入部分字形时，优先查找本机对应字体；需要替代时在预览中提示。空间不足时整行一起调整，避免只缩小新增文字。
- DOCX 使用本机 LibreOffice 预览，先尝试原版式，必要时依次收紧页边距、段间距及字号。可导出可编辑 DOCX，或导出与预览一致的单页 PDF。不同电脑的字体和 Word 版本可能影响 DOCX 分页。可在 `.env` 中指定 `APPLYMATE_SOFFICE` 为本地 `soffice` 可执行文件绝对路径；未指定时查找系统路径或 macOS 的 LibreOffice。转换仅将修改后的副本写到隔离的临时目录，转换结束清理。未配置时可将 Word 另存为 PDF 后套用。
- 桌面端通过保存对话框另存为新文件，不能覆盖已有文件或自动修改主简历。

匹配会话、每项字段和答案分别保存在现有 `data/applymate.sqlite3`（或 `RESUME_DB_PATH`）的 `match_sessions`、`match_fields` 表内。主动勾选并确认复用的内容写入独立的 `application_supplements` 表，之后可停用复用。重启后可在「匹配记录」继续未完成会话；已收到但未开始匹配的 Chrome 扫描需要重新发送。不会自动更新主简历或提交申请。

官网简历识别不准确时，可在匹配报告或投递副本预览中点「发送到插件填写」，再到原 Chrome 侧边栏点「一键填写」。填写可能覆盖已有内容、展开经历和设置附件，网站可能自动保存。撤销仅覆盖部分原生控件，请核对填写报告和网页最终值。需同步更新本地 Host、桌面端、FastAPI 和插件；详见 [插件填写步骤](chrome-extension/README.md#从岗位简历填写官网)。

匹配接口前缀为 `/api/matching`，通过本机回环访问，并要求 `X-ApplyMate-Workspace: 1`：

- `POST /sessions` 开始匹配，可用 `{"job_id":"<岗位编号>","jd_text":"岗位描述"}` 或 `{"jd_only":true,"jd_text":"岗位描述"}`；`GET /sessions` 查看会话记录。
- `POST /jd/image` 本地截图识别，请求体为原始图片字节，`Content-Type` 为 `image/png` 或 `image/jpeg`，返回 `{"text":"识别文字"}`。
- `PUT /sessions/{id}/jd/{index}` 保存 JD 回答或用 `{"value":null}` 跳过；`POST /sessions/{id}/phrase/{index}` 精简该条回答。
- `POST /sessions/{id}/layout` 使用 `{"format":"auto","automatic":true}` 自动生成投递 PDF 和写入明细。套用原件时 `format` 设为 `pdf` 或 `docx`，并传入 `original`（Base64）。仍兼容原手动编辑请求。
- `GET /sessions/{session_id}` 读取报告和状态；`GET /sessions/{session_id}/question` 读取当前问题与进度。
- `PUT /sessions/{session_id}/answers/{field_key}` 保存或修改用户答案，`POST /sessions/{session_id}/skip/{field_key}` 跳过。
- `POST /sessions/{session_id}/cancel` 取消任务。
- `GET /supplements` 查阅补充资料；`PATCH /supplements/{key}` 更新复用设置。

## 投递管理与面试资料库

先在项目根目录运行 `.venv/bin/python -m pip install -r requirements.txt`。启动原 FastAPI 与 Electron 的命令不变。新增的 PyAV 负责音频校验、解码与重采样，不下载语音模型。

- 进入「投递管理」新建申请，或从工作台岗位详情、简历匹配报告、投递简历预览选择加入。可选择已有投递或新建。状态由本人调整，打开网页、匹配或生成简历不会被当成已投递。选择「记录事件」填写实际发生时间，可从面试记录中选择附件。删除投递同时删除时间线，保留面试记录。
- 在「面试资料库」选择「新增资料」，输入文字、上传 DOCX（20 MB 以内）或已授权录音（MP3、M4A、WAV，100 MB 以内）。可独立保存或关联申请。一个记录可继续添加多个附件，按内容摘要拒绝同一记录重复上传。旧 `.doc` 请先转换。录音默认待转写，支持手动粘贴和清除文本。
- 云转写需要单独授权。配置现有阿里云模型服务后，选择「阿里云转写」才会将选定录音分段发送给 `qwen3-asr-flash` 的原生多模态接口，不使用文本模型转写。未启用该服务或额度不足时可手动录入。可选本地方案：自行安装 `faster-whisper` 并将 `APPLYMATE_WHISPER_PATH` 设为包含 `model.bin`、`tokenizer.json` 的本地多语种模型目录。只加载本地文件，不自动回退到云转写。未安装该依赖不影响录音保存。
- 先校对并保存转写，点击「用 Qwen 整理」确认发送本记录的文字、已提取的 Word 文本和已保存转写（合计最多 6 万字）。原始文件不发送给文本模型。材料与整理结果独立保存；草稿仅在确认后进入题库。也可手动整理。关联投递的有日期面试草稿可产生待确认建议，需在时间线填入实际时间才能确认。重新整理会替换旧草稿，不覆盖已确认版本，直到再次确认。
- 题库按相同题目归组，每条来源均保留自己的回答、追问和复盘。公司、岗位、题目、分类、标签、日期筛选由桌面端对已确认来源执行。导出求职资料会生成包含投递、事件、面试原文、转写、草稿与已审核资料的 JSON；音频和 Word 在对应记录中单独导出。删除时可保留原件，在「保留的文件」查看、导出或删除。只清除转写不会抹除已复制到审核内容中的文字；要删除整条资料及附件，请勾选同时删除原件。

数据与迁移：复用 `RESUME_DB_PATH` 指向的同一个 SQLite 文件，默认 `data/applymate.sqlite3`。通过已有的 `BEGIN IMMEDIATE` 和 `Base.metadata.create_all` 在首次打开时仅补建缺失表和索引，不修改旧表。新增 `applications`、`application_events`、`interview_records`、`interview_attachments`、`interview_questions`、`interview_question_sources` 和 `interview_tags`。原件位于数据库同级 `interview-files/` 目录，按随机 ID 存储。备份时同时备份数据库和此目录。

本机接口前缀 `/api/career`，要求 `X-ApplyMate-Workspace: 1`。`applications` 和 `applications/{id}/events` 提供投递与时间线；`records`、`records/{id}/files` 使用表单上传；`providers`、`files/{id}/transcribe`、`files/{id}/transcript` 处理转写；`records/{id}/analyze` 生成待审核草稿，`records/{id}/review` 确认入库；`questions` 获取正式题库来源；`export` 导出 JSON。测试：`.venv/bin/python -m pytest -q`、`npm --prefix frontend run build`、`npm --prefix frontend run test:desktop`。
