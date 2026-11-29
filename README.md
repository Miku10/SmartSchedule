# 智能日程助手

移动优先的日程与待办应用：本地排程引擎、手机系统日历读写、精确本地提醒、ICS 导入导出。
前端为原生 ES 模块 + Vite，后端为 Flask + SQLite，另有 Android 应用（WebView 壳 + 内置界面）。

## 目录结构

```
server/          Flask API、SQLite、排程引擎、系统日历桥
web/             前端源码（Vite 构建到 web/dist）
mobile/android/  Android 壳工程与打包脚本
deploy/          systemd 单元与安装脚本
tests/           后端测试
docs/            验收与更新说明
```

## 服务端

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python server/app.py            # 开发模式，默认 5010
```

生产使用 waitress：

```bash
waitress-serve --host=0.0.0.0 --port=80 --threads=8 --chdir=server app:app
```

一键安装为 systemd 服务（需要 root）：

```bash
sudo bash deploy/install.sh
```

数据位于 `/opt/smart-scheduler/data`（目录 700，数据库与密钥 600）。

## 前端

```bash
cd web
pnpm install
pnpm build      # 产物在 web/dist，由 Flask 直接托管
```

## Android 应用

界面资源内置在 APK 里（`assets/www`），通过本机回环服务加载，因此**离线可用**；
只有数据请求会走网络，并由同一回环端口反向代理到服务端，保证同源与登录 Cookie 正常。

### 构建

需要 Android SDK（platform 34 + build-tools 34.0.0）、JDK 8（d8 无法解析 JDK 21 的 class 文件）。

```bash
cd mobile/android
VERSION_NAME=1.1.0 PUBLISH=0 ./release.sh     # 只构建
```

产物：`mobile/android/SmartSchedule-<version>.apk`。

### 发布与更新

更新**只走 GitHub Releases**，仓库：<https://github.com/Miku10/SmartSchedule>

```bash
GH_TOKEN=<your_pat> VERSION_NAME=1.1.0 ./release.sh
```

脚本会创建 tag `v1.1.0` 的 release 并上传 APK 附件。应用内「我的 → 检查更新」会查询
`https://api.github.com/repos/Miku10/SmartSchedule/releases/latest`，发现新版本后下载并调用系统安装器。

版本号规则：tag `v1.2.3` → `versionCode = 10203`，因此 **tag 必须递增**，否则已安装的应用不会提示更新。

### 签名

`mobile/android/keystore/smart-schedule.jks`（口令 `smart-schedule`，别名 `smart-schedule`）。
该文件被 `.gitignore` 排除，**请自行备份**：升级必须使用同一密钥，否则无法覆盖安装。

### 原生能力

| 能力 | 实现 |
| --- | --- |
| 读取/写入手机系统日历 | `CalendarContract`（`DeviceCalendar.java`） |
| 精确本地提醒 | `AlarmManager.setExactAndAllowWhileIdle` |
| 离线界面 | 回环 HTTP 服务读取 `assets/www`（`LocalServer.java`） |
| 应用内更新 | GitHub Releases API（`UpdateSource.java`） |

在普通浏览器中打开时，上述能力自动降级：日历走服务端集成，提醒由页面内定时器负责。

## 测试

```bash
python -m unittest discover -s tests -p 'test_api.py'
```

## 说明

- 「系统日历」在 Android 应用里指手机自身的日历；在网页版里指服务端主机上的 Evolution Data Server。
- 官方 AI 能力默认关闭：需要登录，且需要服务端授权，二者缺一不可。本地排程与自带 Key 的服务商不受影响。
- 个人信息可免登录保存在本机；账号只用于官方能力与资料同步。
