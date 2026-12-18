# luci-app-freeradius3

用于管理本机 FreeRADIUS 3 服务的 LuCI 网页界面插件，主要面向 802.1X（WPA-Enterprise）认证场景。

> 状态：v0.2.1（已开发完成，暂停更新）。后端核心与 LuCI 前端（概览、客户端、用户、802.1X / 证书、在线会话、日志）已实现，已在 Cudy TR3000 路由器中成功运行并通过基本功能测试；包含 zh_Hans 翻译，并配置了 GitHub Actions 自动构建与发布。

## 目标环境

- OpenWrt 24.10（LuCI JavaScript 视图 + rpcd/ucode 后端）
- FreeRADIUS 3（通过 `freeradius3-default` 自动安装默认模块与演示证书）
- 已在 Cudy-tr3000 路由器中成功运行并通过基本功能测试

## 功能（v0.2.1）

- 服务状态、启动/停止/重启、开机自启、监听地址与启动参数、配置检查与失败回滚
- RADIUS 客户端（NAS）：增删改，生成 `client { ... }` 配置片段
- 用户账号：增删改，`Cleartext-Password`，VLAN、Session-Timeout 等回复属性（当前界面不提供 Simultaneous-Use 快捷项）
- 802.1X / 证书：上传 CA 证书、服务器证书链与私钥，查看证书信息，演示证书提示与 CA 下载
- 在线会话与本次开机以来的流量/时长（解析 accounting detail；支持每 15 秒自动刷新和移动端横向滚动）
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
- 界面源字符串为英文；中文界面需要同时安装 `luci-i18n-freeradius3-zh-cn` 翻译包；标准 LuCI 按钮的中文由系统的基础中文语言包提供。
- 页面中的“保存并应用”会先把表单提交到 UCI，再调用后端校验和应用；后端校验失败时，本次已保存的 UCI 修改会保留以便修正，正在运行的 `radiusd` 继续使用上一次成功应用的配置。
- 原厂默认配置没有启用会话数据库（`session` 段中的 `radutmp` 是注释掉的），因此当前界面暂不提供 `Simultaneous-Use` 快捷项；如自行启用 radutmp 或 SQL 会话库，可手工在 UCI 中设置 `simultaneous_use`，后端仍会生成对应的检查项。
- 在线会话页每 15 秒自动刷新；移动端顶部标签、操作按钮会自动换行，会话表格支持横向滚动。
- 在线会话的“最后更新、时长、上传、下载”来自 AP 上报的 accounting 记录；如果 AP 没有发送计费中间更新（Accounting Interim-Update），这些值会停留在开始记录。请在 AP 的无线 `wifi-iface` 中设置 `option acct_interval '60'`（OpenWrt 会把它写成 hostapd 的 `radius_acct_interim_interval=60`；注意 UCI 选项名是 `acct_interval`，不是 `acct_interim_interval`），然后执行 `wifi reload`。可用 `grep -R radius_acct_interim_interval /var/run/hostapd*` 确认生成结果。
- 已知限制：卸载清理尚未实现，卸载后可能残留 `/etc/freeradius3/luci/` 下的生成文件和原厂配置中的 `$INCLUDE` 行。

## 构建

本仓库为一个 OpenWrt 源码包（主包 `luci-app-freeradius3` 与翻译包 `luci-i18n-freeradius3-zh-cn`）。构建需要 LuCI feed（`luci.mk` 来自 LuCI feed）：

```sh
git clone https://github.com/leatish/luci-app-freeradius3.git package/luci-app-freeradius3
./scripts/feeds update -a
./scripts/feeds install -a
make package/luci-app-freeradius3/compile V=s
```

需要中文翻译包时，在 menuconfig 中启用简体中文（`CONFIG_LUCI_LANG_zh_Hans`）和翻译包 `luci-i18n-freeradius3-zh-cn`；主源码包的编译目标会同时生成主包和翻译包。

GitHub Actions 在以下情况运行：

- 推送到 `main`
- 推送 `v*` 标签（标签必须与 `PKG_VERSION` 对应，例如 `v0.2.1`，此时额外创建 GitHub Release）
- 手动触发（Actions → Build packages → Run workflow）

CI 固定使用 OpenWrt 24.10.8 SDK，并用两种 SDK 目标分别构建验证：

- `x86_64`（`x86/64`）
- `mediatek/filogic`（`aarch64_cortex-a53`）

主包和翻译包的 `Architecture` 都是 `all`，同一个 ipk 可跨架构使用；CI 仍会为两个目标分别生成 zip 包。

CI 会按依赖链编译 `freeradius3` 等运行时依赖，完整构建通常需要数十分钟；每次运行的构建日志也会作为 Actions artifact 保存。

## 安装

从 GitHub Release 下载以下两种形式之一：

- 直接使用两个架构无关的 ipk：
  - `luci-app-freeradius3_<version>-r1_all.ipk`
  - `luci-i18n-freeradius3-zh-cn_*_all.ipk`（翻译包版本由 LuCI 的 `PKG_PO_VERSION` 生成，可能与主包版本不同，以 Release 中的实际文件名为准）
- 或使用对应目标的 zip 包：
  - `luci-app-freeradius3-v<version>-x86_64.zip`
  - `luci-app-freeradius3-v<version>-mediatek-filogic-aarch64_cortex-a53.zip`

安装主包和翻译包：

```sh
opkg install luci-app-freeradius3_*.ipk luci-i18n-freeradius3-zh-cn_*.ipk
```

依赖（`freeradius3-default`、`rpcd-mod-ucode`、`openssl-util`、`luci-base` 等）由路由器的 OpenWrt 软件源提供。安装后如果界面不是中文，请在 LuCI 的 系统 → 语言和界面 中选择简体中文。

TR3000（Cudy TR3000，MT7981B）属于 `mediatek/filogic`，架构为 `aarch64_cortex-a53`；请使用该架构的 OpenWrt 软件源安装依赖。插件本身和翻译包都是 `all`，不需要为 A53 单独编译，但 CI 会使用对应的 SDK 构建验证。

## 许可证

Apache-2.0，见 [LICENSE](LICENSE)。
