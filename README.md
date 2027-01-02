# 健腹轮打卡 · Keep 肘撑回弹

一个面向手机浏览器优化的健腹轮训练打卡网页应用，专为 **Keep 肘撑回弹健腹轮** 设计。器械无法自动计数或计时，因此采用「每完成一轮手动点击一次」的打卡方式，并由服务端管理轮间休息倒计时。可部署在 NAS / Docker 环境中，训练配置与打卡记录持久化保存。

## 功能特性

- **首页总览**：当日日期、今日目标与完成进度环、当前完成概况、连续达标天数 / 累计打卡天数 / 累计往返次数、按月打卡日历（标记已完成、部分打卡、今天与未打卡，支持切换月份与点击查看单日详情）。
- **默认训练目标**：每天 5 轮、每轮 15 次往返、轮间休息 60 秒（累计 75 次往返）。
- **手动轮次打卡**：点击「开始今日打卡」进入训练页，展示每轮次数与轮次状态；每完成一轮手动点击一次即记录本轮完成，并立即进入 60 秒休息倒计时。
- **服务端休息倒计时**：倒计时依据服务端时间戳计算，刷新页面或切换标签后仍继续；休息未结束时提前点击会被拦截（HTTP 409）。剩余 5、4、3、2、1 秒每秒精准播放一次「滴」声，倒计时结束后通过震动 + 提示音 + 页面提示开始下一轮，循环至全部轮次完成。
- **自定义设置**：设置页可调整每日轮次（1–30）、每轮往返次数（1–200）、轮间休息秒数（10–600）。今日训练已开始时，本次训练维持开始时的目标快照，新设置从下次打卡生效。
- **数据持久化**：所有设置与打卡记录以 JSON 文件原子写入保存，容器重启不丢失。
- **移动端适配**：响应式单页布局，支持安全区域、固定底部导航、大按钮触控与横屏以外的主要手机尺寸。

## 快速开始

### 本地运行

需要 Node.js ≥ 18，无需安装任何第三方依赖：

```bash
npm start
# 或指定端口与数据目录
PORT=3000 DATA_DIR=./data node server.js
```

浏览器访问 `http://localhost:3000`。

### Docker 部署

```bash
docker compose up -d --build
```

手机访问 `http://<主机IP>:9999`，数据保存在项目目录下的 `./data/`（挂载至容器 `/app/data`）。端口可在 `docker-compose.yml` 的 `ports` 中调整。

### 飞牛 fnOS / NAS 部署建议

在 NAS 的 Docker Compose 中新建项目，粘贴 `docker-compose.yml` 内容并构建即可。若手机通过 Tailscale 等远程方式访问 NAS，且桥接端口映射无法连通，可将服务改为 host 网络模式：

```yaml
services:
  ab-roller-checkin:
    image: node:20-alpine
    container_name: ab-roller-checkin
    restart: unless-stopped
    network_mode: host
    environment:
      - TZ=Asia/Shanghai
      - PORT=9999
    volumes:
      - ./data:/app/data
    entrypoint: ["/bin/sh", "-c"]
    command:
      - "mkdir -p /app/public /app/data && echo <BASE64_TAR> | base64 -d | tar -x -C /app && exec node /app/server.js"
```

> 其中 `<BASE64_TAR>` 为本项目 `server.js`、`package.json`、`public/` 打包后的 base64 字符串（`tar -cf - server.js package.json public | base64 -w0`），适用于只能粘贴 Compose 文本、无法上传源码的 NAS 界面。飞牛 fnOS 的 Compose 界面会把字符串形式的 `command` 按空格拆分，因此 `command` 须写成 YAML 列表形式。

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口；Docker Compose 映射为宿主 `9999` |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | 数据目录，持久化为 `data.json` |
| `TZ` | `Asia/Shanghai` | 容器时区（Compose 中设定） |

训练目标（轮次、每轮次数、休息秒数）在页面「设置」中修改并保存在 `data.json`，无需改代码。

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查，返回 `{"ok": true}` |
| `GET` | `/api/state?date=YYYY-MM-DD` | 获取指定日期设置、进行中会话、当日记录、历史记录与统计 |
| `POST` | `/api/settings` | 保存每日轮次、每轮往返次数、轮间休息秒数 |
| `POST` | `/api/start` | 开始当日打卡（创建会话并固定本次目标快照） |
| `POST` | `/api/round` | 记录完成一轮；未到休息结束时间返回 409，末轮完成则写入完成记录 |
| `POST` | `/api/reset` | 重置当日打卡记录 |

所有 POST 接口均需在 JSON 请求体中提供 `date`（`YYYY-MM-DD`，按客户端本地日期计算）。

## 项目结构

```text
.
├── server.js            # 零依赖 Node.js HTTP 服务与 JSON 持久化
├── public/
│   ├── index.html       # 单页结构（首页 / 训练页 / 设置页）
│   ├── style.css        # 移动端样式
│   └── app.js           # 状态渲染、倒计时、提示音与交互
├── Dockerfile           # node:20-alpine 镜像
├── docker-compose.yml   # 9999:3000 端口映射与数据卷
└── .dockerignore
```

## 使用说明

1. 点击「开始今日打卡」进入训练页，确认本日轮次与每轮往返次数。
2. 完成第 1 轮的全部往返后，点击「完成第 1 轮」，系统立即记录并进入轮间休息倒计时。
3. 倒计时结束后按提示开始下一轮；重复直到全部轮次完成。
4. 中途刷新或关闭页面不会丢失进度（以服务端状态为准）；如需重来，可在训练页点击「重置今日打卡」。

## 技术栈

Node.js 原生 `http` 模块 · 原生 HTML/CSS/JavaScript · Docker / Docker Compose · JSON 文件持久化（零第三方依赖）
