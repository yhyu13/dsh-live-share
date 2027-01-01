# 两台电脑局域网共享会话 — 一页操作卡（dsh-live-share）

> 关键区分：导出型插件是 `dsh-share`（只能导出 PNG/MD/HTML）；本插件是 **`dsh-live-share`**（实时共享）。两者不是同一个东西。

## 当前实测状态（2027-01-01，本机 = Host）

| 项 | 观察值 |
|---|---|
| 主机名 | DESKTOP-QE51K9H（本机 = Host） |
| 本机 LAN IP | `192.168.1.80` /24（以太网，Private） |
| 对端 IP | `192.168.1.4`（ARP 邻居，同一 /24） |
| 本机 DSH GUI | `http://127.0.0.1:63845`（只回环，不是给对端用的入口） |
| 本机 desktop profile | 只有 `dsh-share@0.7.1`，**没有** `dsh-live-share` |
| 独立 Host 实测 | `https://192.168.1.80:8930` 已监听；无 token 访问 `/live-share/status` 返回 401（鉴权正常） |
| 本机自连实测 | 用同一 LAN 地址起 Guest：`connected:true, paired:true`（0 sessions） |
| 对端 ICMP/ping | 从本机 ping `192.168.1.4` = False（ARP 状态 Reachable，网关 192.168.1.1 可 ping 通） |
| Windows 防火墙 | 三个档均 ON，Private 默认入站 = BlockInbound；`node.exe` 有 Allow 与 Block 混合规则；本机非管理员，无法加新入站规则（Access is denied） |

## Host 端（本机 192.168.1.80）

```powershell
cd C:\Git-repo-AI\6_Dev\DSH_Plugin\dsh-live-share
node scripts/start-host.mjs --host 192.168.1.80 --workspace C:\Git-repo-AI\6_Dev\DSH_Plugin\dsh-live-share --port 8930 --control-port 8931 --name DSH-LiveShare-Demo
# 之后控制口生成一次性配对串（120s 有效，一次性）：
Invoke-WebRequest -Uri http://127.0.0.1:8931/control/pairing -Method Post -ContentType application/json -Body '{"ttlMs":300000}' -UseBasicParsing
```

## Guest 端（另一台 192.168.1.4）

1. 安装同一份 `dsh-live-share-1.0.0.tgz`（本目录已打包，106598 B）。注意：不要装 `dsh-share`。
2. 打开 Guest 纯对话框：`node scripts/start-guest.mjs --pair "<Host 的 dshls://v1/... 配对串>" --port 8932 --device-name "Guest-PC"`
3. 或安装为 DSH 插件（`mode: client`），从侧栏 Live Share 打开。
4. 浏览器打开 `http://127.0.0.1:8932/`，粘贴配对串。

## 另一台电脑怎么拿到插件（走 repo / plugin sync）

1. 同步用的 home repo：`https://github.com/yhyu13/YuHang-DSH-Plugin-Repo.git`
2. 拉取并初始化子模块（含 `dsh-live-share`）：
   `git clone --recurse-submodules https://github.com/yhyu13/YuHang-DSH-Plugin-Repo.git`
3. 拉完后确认 `dsh-live-share/src/host-service.js` 存在；提交为 `f1afadb`（v1.0.1）。
4. 若用 `dsh-plugin-dsh-sync`，它同步的是 profile 目录的 `plugins/**`；把此仓库里的 `dsh-live-share` 放/链到 `<profile>/plugins/dsh-live-share`，重启 DSH，等一轮同步。
5. 装好后另一台也能从 GitHub 直接 `git clone https://github.com/yhyu13/dsh-live-share.git`。

实测：从 GitHub 全新 `--recurse-submodules --depth 1` clone 验证，`dsh-live-share` 检出 `f1afadb`，`src/host-service.js` 存在。

## 若仍连不上，按顺序排查

1. 两台机器是否在同一子网：`192.168.1.80` vs `192.168.1.4`（都在 /24）。
2. **防火墙入站**：Private 档默认 `BlockInbound`，需要管理员为 TCP 8930 加入站 Allow；非管理员加规则会被拒（Access is denied）。
3. Host 配对串 120 秒有效且一次性；过期请用控制口重新生成。
4. 对端 `Test-NetConnection 192.168.1.80 -Port 8930` 必须为 True；本机自测 `Test-NetConnection 192.168.1.80 -Port 8930` 已为 True。
5. 若在 Guest 机器看到的是 `dsh-share` 导出插件，那不是本插件；请安装 `dsh-live-share-1.0.0.tgz`。
6. 本机 ping `192.168.1.4` 返回 False —— 需要先确认对端是否允许 ICMP 或 WiFi 是否隔离客户端。

## 安全提醒

- 配对串 256-bit、120s 有效、一次性。
- 只允许本机回环访问 Guest bridge（127.0.0.1:8932）与 Host control（127.0.0.1:8931）。
- 共享失败不要临时关掉防火墙；只放行需要的端口。
