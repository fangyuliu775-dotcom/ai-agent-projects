# ApplyMate 运行 SOP

**源码版 · macOS / Apple Silicon · Chrome 扩展 0.42.0**

| 想先做什么 | 执行步骤 | 成功标志 |
| --- | --- | --- |
| 运行离线表单测试 | 1、2 | 终端显示 PASS，无需模型密钥 |
| 验证 Qwen 问答 | 1、3 | 终端打印「模型回答」 |
| 启动完整桌面工作台 | 1、3、4、6 | 工作台能访问本机 API |
| 从 Chrome 发送表单并匹配 | 1 至 7 | 桌面端出现对应岗位，能核对字段 |
| 已完成安装，今天只想运行 | 6、7 | 无需重复安装依赖或注册扩展 |

## 1. 获取代码与检查环境

下列命令使用 macOS 终端。解压源码 ZIP 后，进入含有 `api.py`、`frontend/` 的 `applymate/` 目录。若已在原开发目录 `ai/` 中，也可直接从那里运行已有应用，注意始终使用同一份代码及其配置。以下带有 `constraints-macos.txt` 的安装命令适用于本次发布副本。

从 GitHub 获取当前源码时，在存放代码的目录运行以下命令。源码包用户直接跳过此命令。

```bash
git clone --branch main --depth 1 https://github.com/fangyuliu775-dotcom/ai-agent-projects.git
cd ai-agent-projects/applymate
```

除特别说明外，后续每个终端都先进入同一个项目目录。用 `pwd` 查看路径，再在新终端用 `cd "实际路径"` 进入。

```bash
pwd
python3.13 --version
node --version
npm --version
```

参考环境为 Python 3.13.9、Node.js 24、npm 11、Google Chrome 116 或以上。离线测试只需 Node.js。完整应用首次安装需要联网。若已安装首个预览版，请保留本机的 .env 和 data 目录，在同一目录更新代码。按第 3 至 6 步重新安装依赖、构建桌面端、更新 Native Host 和重启后端，再到 Chrome 扩展管理页重新加载插件。

## 2. 离线测试与模拟表单

在项目目录运行下列命令。测试使用合成数据，不会向真实网站填写资料。第二个脚本同时执行 0.41 的回归用例。

```bash
node chrome-extension/tests/v3-offline.mjs
node chrome-extension/tests/v42-offline.mjs
```

如需完整体验，在 Chrome 的 `chrome://extensions/` 开启开发者模式，点击「加载已解压的扩展程序」，选择 `chrome-extension/` 目录。接着按第 3 至 6 步完成配置。第 7 步演练前另开终端运行以下命令并保留窗口。

```bash
python3.13 -m http.server 8765 --bind 127.0.0.1 --directory chrome-extension/tests
```

打开[模拟招聘表单](http://127.0.0.1:8765/form.html)。识别可能展开栏目、添加空行或探查下拉选项。网站可能自动保存这些操作，请使用虚构材料。

## 3. 安装 Python 依赖并配置模型

```bash
python3.13 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt -c constraints-macos.txt
.venv/bin/python -m pip check
test -f .env || cp .env.example .env
chmod 600 .env
nano .env
```

编辑本地 `.env`。在 nano 中按 `Ctrl+O`、回车保存，再按 `Ctrl+X` 退出。已有配置不要覆盖。

| 配置项 | 填写方式 |
| --- | --- |
| `DASHSCOPE_API_KEY` | 自己的百炼 API Key，只保存在本机 |
| `DASHSCOPE_BASE_URL` | 从所属工作空间复制 OpenAI 兼容接口地址，替换整个示例值，通常以 `/compatible-mode/v1` 结尾 |
| `DASHSCOPE_MODEL` | 当前账号已开通、支持所需结构化输出的 Qwen 模型名。模板中的值仅作示例 |
| `APPLYMATE_BRIDGE_TOKEN` | 首次留空，由第 5 步注册脚本生成 |
| `APPLYMATE_WHISPER_PATH`、`APPLYMATE_SOFFICE` | 本地语音模型和 LibreOffice 路径，首次运行可留空 |

按需验证模型，输入「用一句话介绍你的用途」后回车。该命令会请求一次模型，可能产生费用，回答后进程退出。

```bash
.venv/bin/python agent.py
```

没有模型密钥时仍可启动工作台并检查服务健康状态。简历解析、岗位分析等模型功能需要有效配置。

## 4. 安装桌面端

```bash
npm --prefix frontend ci
npm --prefix frontend run build
```

构建成功后应生成 `frontend/dist/index.html`。Electron 在本机首次启动时可能另行下载运行文件。修改前端代码后请重新构建，或使用第 6 步的开发模式。

## 5. 可选，连接 Chrome 与桌面端

仅运行问答、工作台或离线测试时可以跳过。扩展完整识别和填写需要这一步。注册会更新当前 macOS 用户的 ApplyMate 浏览器连接配置。若已有可用的开发版，建议继续使用原目录和扩展，避免在两份副本间反复注册。

```bash
python3.13 -m venv native-host/.venv
native-host/.venv/bin/python -m pip install -r native-host/requirements.txt
native-host/.venv/bin/python native-host/scripts/build_host.py
```

从 `chrome://extensions/` 中的 ApplyMate 卡片复制 32 位 ID。下面命令提示输入时粘贴实际 ID。

```bash
printf 'Chrome 扩展 ID > '
read -r EXT_ID
sh native-host/scripts/install_macos.sh "$EXT_ID"
```

看到「已注册 com.applymate.bridge」后再启动后端。若服务已运行，请先在原终端按 `Ctrl+C`，再重新启动。该步骤会在本机写入桥接密钥，请勿分享 `.env` 或 `host_config.json`。

## 6. 日常启动与停止

**终端 A**　启动 FastAPI，保留这个窗口，使用单进程，仅监听本机。

```bash
.venv/bin/python -m uvicorn api:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

**终端 B**　进入同一项目目录，先检查服务。

```bash
curl -fsS http://127.0.0.1:8000/api/health
```

预期返回 `{"status":"ok"}`。该接口只检查服务能否响应。若已完成第 5 步，可额外执行以下命令验证本机连接。

```bash
printf 'Chrome 扩展 ID > '
read -r EXT_ID
.venv/bin/python native-host/scripts/install_host.py check "$EXT_ID"
```

在终端 B 启动已构建的桌面应用。

```bash
npm --prefix frontend run desktop:start
```

开发时可改用 `npm --prefix frontend run desktop:dev`。只需网页界面时运行 `npm --prefix frontend run dev` 并打开终端打印的地址。完整浏览器桥接请使用 Electron。

**停止**　先退出桌面端，再在后端和测试页终端分别按 `Ctrl+C`。重启后需重新发送暂存在内存中的网页扫描。已保存资料默认在 `data/applymate.sqlite3` 中，切换副本不会自动迁移数据。

## 7. 完成一次演练

1. 在「我的简历」中使用虚构简历，核对解析结果，保存为主简历。
2. 回到第 2 步的模拟招聘表单，重开扩展侧边栏，确认桌面连接状态。点击「AI 识别当前网页」，检查公司和岗位，必要时补全，再点「发送到桌面端」。
3. 在工作台打开「青屿科技 / 前端开发工程师」岗位，选择「和主简历匹配」，核对经历顺序、选项和起止日期。网站不支持“至今”时可在「经历日期核对」指定本次申请的真实结束日期。若只做岗位描述分析，也可选「仅匹配 JD」并粘贴文本。
4. 若要验证填写，选择「发送到插件填写」，回到原测试页点击「一键填写」，核对结果和已有内容。真实投递前逐项检查，手动决定是否提交。

**数据提醒**　识别时即可能向配置的模型发送过滤后的网页结构及候选项。匹配和填写会用到相关简历与补充资料。请勿把真实简历、录音、密钥和数据库放入公开仓库。填写可能覆盖已有值或上传匹配的附件。扩展不会替你点击最终提交。

## 8. 常见问题与回归检查

| 现象 | 检查方法 |
| --- | --- |
| 找不到模块或命令 | 确认当前目录有 `api.py`，使用 `.venv/bin/python`。依赖下载超时可加 `--timeout 120` 重试 |
| 8000 已占用 | 用 `lsof -nP -iTCP:8000 -sTCP:LISTEN` 确认进程。只停止自己启动的旧服务 |
| 健康检查通过，模型请求失败 | 用第 3 步单独测试，核对密钥、工作空间地址、模型权限及额度。修改配置后重启服务 |
| 桌面窗口打不开 | 检查 Electron 下载是否完成，重跑第 4 步，确认存在 `frontend/dist/index.html` |
| 扩展未连接 | 确认第 5 步使用当前 ID、端口为 8000，重启后端和桌面端，重开侧边栏，执行第 6 步的连接检查 |
| 字段缺失或分组有误 | 先展开对应区域再扫描。跨域 iframe、封闭 Shadow DOM 等可能无法访问，无法确认的字段请手动核对 |

开发者回归检查可在项目目录运行以下命令。Word 分页预览相关测试需要 LibreOffice，可通过 APPLYMATE_SOFFICE 配置路径。

```bash
.venv/bin/python -m pip install -r requirements-dev.txt -c constraints-macos.txt
.venv/bin/python -m pytest -q
npm --prefix frontend run build
```
