# luci-app-freeradius3

用于管理本机 FreeRADIUS 3 服务的 LuCI 网页界面插件，主要面向 802.1X（WPA-Enterprise）认证场景。

> 状态：开发中。后端核心与 LuCI 前端（概览、客户端、用户、802.1X / 证书、在线会话、日志）已实现，并包含 zh_Hans 翻译；GitHub Actions 尚未实现。

## 目标环境

- OpenWrt 24.10（LuCI JavaScript 视图 + rpcd/ucode 后端）
- FreeRADIUS 3（通过 `freeradius3-default` 自动安装默认模块与演示证书）

## 功能（v0.1）

- 服务状态、启动/停止/重启、开机自启、监听地址与启动参数、配置检查与失败回滚
- RADIUS 客户端（NAS）：增删改，生成 `client { ... }` 配置片段
- 用户账号：增删改，`Cleartext-Password`，VLAN、Session-Timeout 等回复属性（v0.1 界面不提供 Simultaneous-Use 快捷项）
- 802.1X / 证书：上传 CA 证书、服务器证书链与私钥，查看证书信息，演示证书提示与 CA 下载
- 在线会话与本次开机以来的流量/时长（解析 accounting detail）
- 日志查看

## 配置方式

- UCI 主配置：`/etc/config/freeradius3`
- 插件生成文件：
  - `/etc/freeradius3/luci/clients.conf`
  - `/etc/freeradius3/luci/users`
- 原生配置文件只插入一行 `$INCLUDE` 和一行管理标记（`clients.conf` 与 `mods-config/files/authorize`），每次应用和开机都会检查
- 证书写入 FreeRADIUS 默认路径 `/etc/freeradius3/certs/`，替换前会备份
- 证书上传：CA 写入 `certs/ca.pem`；服务器证书链与私钥合并写入 `certs/server.pem`。私钥先用你输入的密码解密校验，再按原厂 eap 配置中的 `private_key_password` 重新加密；不保存你的私钥密码，也不修改 eap 配置

## 说明

- LuCI 菜单位于 网络 → Radius，包含 概览、客户端、用户、802.1X / 证书、在线会话、日志 6 个页面。
- 界面源字符串为英文；中文界面需要同时安装 `luci-i18n-freeradius3-zh-cn` 翻译包。
- 页面中的“保存并应用”会先把表单提交到 UCI，再调用后端校验和应用；后端校验失败时，本次已保存的 UCI 修改会保留以便修正，正在运行的 `radiusd` 继续使用上一次成功应用的配置。
- 原厂默认配置没有启用会话数据库（`session` 段中的 `radutmp` 是注释掉的），因此 v0.1 界面暂不提供 `Simultaneous-Use` 快捷项；如自行启用 radutmp 或 SQL 会话库，可手工在 UCI 中设置 `simultaneous_use`，后端仍会生成对应的检查项。

## 构建

本仓库为单个 OpenWrt 软件包。构建需要 LuCI feed（`luci.mk` 来自 LuCI feed）：

```sh
git clone https://github.com/leatish/luci-app-freeradius3.git package/luci-app-freeradius3
./scripts/feeds update -a
./scripts/feeds install -a
make package/luci-app-freeradius3/compile V=s
```

GitHub Actions 自动构建与发布将在后续步骤中实现。

## 许可证

Apache-2.0，见 [LICENSE](LICENSE)。
