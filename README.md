# Antigravity 比特浏览器自动化

这个项目连接本机比特浏览器的本地 API 和 CDP 调试端口，按以下顺序执行：

1. 打开 Google `linkedapps` 页面。
2. 如果账号未登录，可在同一个比特浏览器窗口人工登录，或通过标准输入自动填写邮箱、密码和 TOTP。
3. 如果 Google 要求补充生日，可使用 `--birthday YYYY-MM-DD` 自动填写并确认。
4. 打开 `Antigravity`，点击 `See details`，定位并撤销全部访问权限。
5. 打开 Antigravity 申诉页面，勾选条款并提交申诉。

默认情况下脚本不会读取、保存或输出 Google 密码、Cookie 和验证码。默认是预览模式，不会撤销授权或提交申诉。

需要自动登录时，可以通过 `--credentials-stdin` 向进程标准输入传入一行 JSON。凭据只保留在该次 Node.js 进程内存中，不会写入项目日志、截图、命令行参数或钥匙串。不要把密码或 TOTP 密钥放进 shell 历史、脚本文件或命令行参数。

## 安装

```bash
npm install
```

比特浏览器桌面端需要保持运行，并启用本地 API（默认地址为 `http://127.0.0.1:54345`）。

## 找到浏览器环境 ID

下面的命令只显示环境 ID、名称和打开状态，不显示代理密码等敏感字段：

```bash
npm run profiles
```

## 先做预览

```bash
npm start -- --browser-id "你的环境ID" --preview --screenshots
```

如果 Google 要求登录，脚本会等待最多 10 分钟。请直接在打开的比特浏览器窗口中登录；登录完成后脚本自动继续。预览模式只定位并高亮 `Remove all access`、同意复选框和 `Submit Appeal`，不会点击它们。

仅检查能否打开 Google 登录页、不等待登录：

```bash
npm start -- --browser-id "你的环境ID" --preview --stop-at-login
```

## 正式执行

确认当前比特浏览器环境确实属于要处理的 Google 账号后运行：

```bash
npm start -- \
  --browser-id "你的环境ID" \
  --execute \
  --confirm REMOVE-AND-APPEAL \
  --screenshots
```

`--execute` 会真实撤销 Antigravity 授权、同意页面条款并提交申诉。重复运行时，若授权已经不存在，脚本会停止并报告找不到 Antigravity，不会把其他应用当作目标。

自动登录模式还需增加：

```text
--credentials-stdin
```

标准输入 JSON 结构为 `email`、`password` 和 `totpSecret`。程序不会将这三个值写入运行结果。

若登录后出现 Google 的缺失生日页面，再增加：

```text
--birthday 1990-01-01
```

脚本只在检测到生日拦截页时使用这个值；未出现该页面时不会修改生日。

## 在比特浏览器中运行安全集成测试

集成测试使用本机页面模拟 Google 和 Antigravity UI，会真实连接指定的比特浏览器环境，但不会访问或修改 Google 账号：

```bash
npm run test:bitbrowser -- --browser-id "测试环境ID"
```

测试通过的条件是：模拟页面观察到 `Remove all access`、确认移除、勾选条款和 `Submit Appeal` 的完整顺序，且 `summary.json` 记录为 `completed`。

## 输出

每次运行会在 `artifacts/` 下创建目录：

- `events.jsonl`：步骤、时间、去掉查询参数后的页面地址。
- `summary.json`：最终状态。
- `*.png`：仅在使用 `--screenshots` 时生成。真实账号截图可能包含页面上可见的账号信息，请妥善保管。

## 常用选项

```text
--login-timeout 600       人工登录等待秒数
--action-timeout 30       每一步的超时秒数
--bitbrowser-api URL      修改比特浏览器本地 API 地址
--cdp URL                 已知 CDP 地址时直接连接
--birthday YYYY-MM-DD     处理 Google 缺失生日拦截页
--close-tab               运行结束后关闭脚本创建的标签页
--artifacts-dir PATH      指定输出目录
```
