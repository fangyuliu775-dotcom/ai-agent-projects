# ApplyMate 本地浏览器连接

Chrome 侧边栏只在你点击「发送到桌面端」后，通过 Chrome Native Messaging 把表单结构交给本地 FastAPI。桌面工作台定期查看最新的一份识别结果。关闭 Chrome 后，连接会在断开通知或心跳超时（约 10 秒）时显示为未连接。识别结果只保存在后端内存中，关闭后端会清空。

## macOS 构建和注册

在项目根目录运行。若已存在 `native-host/dist/applymate-bridge/applymate-bridge` 且它适用于当前电脑，可以直接注册：

```bash
.venv/bin/python -m venv native-host/.venv
native-host/.venv/bin/python -m pip install -r native-host/requirements.txt
native-host/.venv/bin/python native-host/scripts/build_host.py
```

1. 在 Chrome 打开 `chrome://extensions/`，启用开发者模式。已有 ApplyMate 扩展时点击「重新加载」，首次使用则加载项目的 `chrome-extension/` 目录。确认更新后的权限，复制扩展卡片中显示的 ID。
2. 用实际 ID 运行：

   ```bash
   native-host/scripts/install_macos.sh 这里填入实际扩展ID
   ```

   安装脚本会将可执行文件和本地配置复制到 `~/Library/Application Support/ApplyMate/Native Host/`，在 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.applymate.bridge.json` 注册当前扩展。它会生成 `APPLYMATE_BRIDGE_TOKEN` 并写入现有 `.env`；已有有效密钥则保留。请勿将 `.env` 或本地 `host_config.json` 分享或提交。

3. 启动或重启 FastAPI（只监听本机，使用单工作进程）：

   ```bash
   .venv/bin/python -m uvicorn api:app --host 127.0.0.1 --port 8000 --no-proxy-headers
   ```

4. 在另一终端检查清单、可执行文件和后端握手，再启动桌面端：

   ```bash
   .venv/bin/python native-host/scripts/install_host.py check 这里填入实际扩展ID
   cd frontend
   npm run desktop:dev
   ```

   检查命令会执行协议握手；Chrome 是否实际发现清单，以侧边栏显示「已连接」为准。桌面端也可以运行 `npm run build` 后用 `npm run desktop:start` 启动。

5. Chrome 打开招聘页面并点击 ApplyMate 图标。点击「识别当前页面」，再点「发送到桌面端」，在桌面工作台的「浏览器连接」查看。更新或注册期间已打开的侧边栏建议关闭重开。

原有本地测试页可用于验证：从根目录执行 `.venv/bin/python -m http.server 8765 --bind 127.0.0.1 --directory chrome-extension/tests`，再用 Chrome 打开 `http://127.0.0.1:8765/form.html`。

## 本地接口与限制

- `POST /api/integration/chrome/scan`：发送当前 `scan_result` 消息。
- `POST /api/integration/chrome/jobs/{job_id}/fill`：桌面端指定匹配会话和扫描编号，生成五分钟内有效的填写建议。
- `POST /api/integration/chrome/fill/pull`：原始扫描对应的 Host 进程通过 `X-ApplyMate-Session` 领取一次，失效或错配返回 409。
- `GET /api/integration/chrome/status`：心跳连接状态与最近通信时间。
- `GET /api/integration/chrome/latest`：最新数据和接收时间，未接收时返回 `null`。
- `DELETE /api/integration/chrome/latest`：清除内存结果。
- `POST /api/integration/chrome/presence`：内部心跳接口。所有接口验证回环来源和 Bearer Token。Electron 主进程使用固定 IPC 读取或清除，网页和 Renderer 不接触 Token。

单条消息最多 512 KiB、300 个字段。Host 只接受 `hello`、`heartbeat`、`scan_result`、`fill_request`，校验 Chrome 传入的扩展来源，拒绝多余数据字段和密码、验证码、支付控件等敏感标记。招聘网站只提供控件的结构元数据，Host 不接收网页答案、选择状态或上传文件。一键填写和撤销只在扩展侧核对网页现值。

开发测试：先确保已构建 Native Host 和前端，再运行 `node chrome-extension/tests/chrome-e2e.mjs --bridge`。它使用独立 Chrome 目录、独立本地端口、临时密钥和测试表单，不访问真实简历。该测试会打开 Chrome 和 Electron，并将虚构数据复制到系统剪贴板。

Linux 和 Windows 提供 `scripts/install_linux.sh`、`scripts/install_windows.ps1`，需要在对应系统使用 Python 运行同样的构建，不能使用 macOS 文件。Windows 安装脚本注册 HKCU。当前验收仅覆盖 Apple Silicon macOS 的 Google Chrome；其他浏览器、企业策略阻止 Native Messaging 及正式签名发布不在本次范围。
