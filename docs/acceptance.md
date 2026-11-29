# 部署与验收报告

- 产品：智能日程助手（Smart Schedule Assistant）
- 需求基线：《智能日程助手_移动端产品需求说明书 v1.0》（2026-11-26）
- 部署主机：`192.168.66.130`（Linux Mint 22.3 / Ubuntu 24.04 内核 7.0.0-43，4 核 / 7.7 GB）
- 部署用户：`miku`
- 访问地址：**http://192.168.66.130/**
- 服务：`smart-scheduler.service`（systemd，`enabled`，监听 `0.0.0.0:80`，运行时用户 `miku`）
- 数据目录：`/opt/smart-scheduler/data`（权限 700；`app.db` / `secret.key` 权限 600）

## 1. 部署结果

| 检查项 | 结果 |
| --- | --- |
| `GET /api/health` | 200，`{"ok": true, "version": "1.0.0"}` |
| `GET /` | 200，返回移动端 PWA 外壳 |
| systemd 状态 | `active (running)`，`enabled`（开机自启） |
| 端口 | `0.0.0.0:80` |
| 冷请求耗时 | 8 ms（同机 curl） |
| 首页可交互 | 803 ms（Playwright，含浏览器启动与网络往返） |
| 桌面启动器 | `~/Desktop/smart-scheduler.desktop`（图标 + 浏览器打开） |

## 2. 自动化测试

### 2.1 后端 API（12 / 12 通过）

```
python -m unittest discover -s tests -p "test_api.py" -v
Ran 12 tests in 0.10s
OK
```

覆盖内容：

1. 健康检查与状态聚合（3 个空间、16 个日程、13 个待办、官方 AI 关闭）
2. 日程创建 / 编辑 / 复制 / 删除；结束时间早于开始时间被拒绝
3. 重复日程“仅删除本次”写入 EXDATE
4. 待办创建、完成、恢复、删除；标签 / 子任务序列化
5. AI 方案生成（本地引擎）→ 确认写入 → 二次确认幂等
6. 空输入返回 400
7. 设置白名单与持久化；官方能力始终未授权
8. AI 服务商创建、密钥掩码；数据库密文不含明文；可正确解密
9. ICS 导出 / 导入 / 重复导入按 UID 更新
10. 搜索命中日程与待办
11. 日历连接断开
12. 演示数据重置需二次确认

### 2.2 浏览器端 E2E（16 / 16 通过，Playwright + Chrome Headless，390×844）

```
PASS today hero greets the user
PASS today timeline renders events
PASS event created via UI
PASS event edited via UI
PASS event deleted via UI
PASS task created via quick add
PASS task completed via checkbox
PASS AI generated 5 plan blocks
PASS AI block time adjusted in preview
PASS AI plan written (4 events)
PASS confirm button locked after writing
PASS drag moved event (已移至 09:30)
PASS search returns results
PASS custom AI provider saved with masked key
PASS API key never returned to browser
PASS week start setting persisted
JS ERRORS: none
RESULT: ALL PASS
```

### 2.3 布局 / 可访问性审计（0 问题）

三套 DOM 几何与对比度审计脚本，均返回 `ISSUES: none`、`JS ERRORS: none`：

- 5 个一级页面 + AI 方案页：无横向溢出、无内容裁切、无小于 26px 的点击目标
- 字体下限、文本对比度（WCAG AA 4.5:1 / 大字号 3:1）、文本重叠、底部 Tab 栏遮挡
- 320 / 360 / 390 / 414 / 768 / 1440 px 宽度；桌面 480px 画布居中、底部栏对齐
- 所有 Sheet（日历连接、AI 设置、地区、通知、隐私、工作时间、官方服务、日程编辑）
- 时间线 / 日视图 / 周视图事件块无重叠

## 3. 需求覆盖摘要

P0 清单全部有对应实现；详见 `README.md` 的对照表。关键闭环：

1. 手动创建日程 → 时间线 / 日历展示 → 编辑 / 拖动改期 / 删除。
2. 快速记录待办 → 今天 / 逾期 / 已完成分组 → 勾选完成 → 完成率与连续天数更新。
3. 自然语言输入 → 本地排程引擎解析日期、时长、固定事项、偏好 → 生成带理由的方案 → 调整 → 确认写入 → 幂等保护。
4. 自定义 AI 服务商配置 → 密钥加密存储 → 连接测试 → 设为默认；失败自动回退本地引擎。
5. 官方 AI 未授权 → 页面显示“官方未提供 XXX”，服务端始终拒绝。
6. ICS 导入 / 订阅 / 导出；只读事件保护；Google / Outlook 连接器状态与 OAuth 入口（需服务端凭据）。

## 4. 已知边界（非缺陷）

- 交付形态为**移动端优先 PWA / Web App**，不是 Flutter 原生安装包：测试主机未安装 Android SDK / 模拟器，无法在该机完成原生构建与真机安装。
- 局域网 HTTP 下浏览器不注册 Service Worker，也不提供 PWA 安装提示；HTTPS 或 localhost 下可用。页面本身在手机浏览器可正常使用，也可“添加到主屏幕”。
- Google / Outlook 的真实 OAuth 需要应用注册、客户端密钥与回调域名，演示环境不伪造授权成功。
- 推送通道未接入 APNs / 华为 / 小米等；提醒依赖应用内定时器与浏览器本地通知。
- 单用户演示模式，无登录鉴权；请勿在公网长期存放真实个人数据。

## 5. 复现命令

```bash
# 后端测试
cd smart-scheduler
python -m unittest discover -s tests -p "test_api.py" -v

# 重新部署
tar -czf smart-scheduler.tar.gz smart-scheduler
scp smart-scheduler.tar.gz miku@192.168.66.130:/tmp/
ssh miku@192.168.66.130 'tar -xzf /tmp/smart-scheduler.tar.gz -C /tmp && sudo bash /tmp/smart-scheduler/deploy/install.sh'

# 服务状态
sudo systemctl status smart-scheduler
curl http://127.0.0.1/api/health
```

## 6. 截图

位于 `screenshots/`：

| 文件 | 内容 |
| --- | --- |
| `1-today.png` | 今日首页（进度环、时间线、待办） |
| `2-calendar.png` | 月历 + 当日列表 |
| `3-tasks.png` | 待办分组与完成进度 |
| `4-ai.png` | AI 助手输入与快速示例 |
| `5-profile.png` | 我的：连接、AI 服务、空间、设置 |
| `6-calendar-week.png` / `6-calendar-day.png` | 周 / 日视图 |
| `7-ai-plan.png` | AI 排程方案预览 |
| `8-event-sheet.png` | 日程编辑面板 |
| `access-qr.png` | 访问地址二维码 |
