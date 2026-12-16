#!/bin/bash
set -e

# The SDK image ships a setup script that downloads and extracts the
# matching OpenWrt SDK into /builder.
if [ -f setup.sh ]; then
	bash setup.sh
fi

# Build a local feed containing this repository as a package directory.
find /feed -mindepth 1 -maxdepth 1 -exec rm -rf {} +
mkdir -p /feed/luci-app-freeradius3
cp -a /workspace/. /feed/luci-app-freeradius3/
rm -rf /feed/luci-app-freeradius3/.git

# Use the GitHub mirrors for the default feeds and add this repository.
sed \
	-e 's,https://git.openwrt.org/feed/,https://github.com/openwrt/,' \
	-e 's,https://git.openwrt.org/openwrt/,https://github.com/openwrt/,' \
	-e 's,https://git.openwrt.org/project/,https://github.com/openwrt/,' \
	feeds.conf.default > feeds.conf
echo "src-link freeradius3_ci /feed/" >> feeds.conf

./scripts/feeds update -a
./scripts/feeds install -p freeradius3_ci -f luci-app-freeradius3

# The translation package is hidden.  Make both packages explicit so that
# the individual package build targets exist even when only the main
# package is installed by feeds install.
cat >> .config <<'EOF'
CONFIG_LUCI_LANG_zh_Hans=y
CONFIG_PACKAGE_luci-app-freeradius3=y
CONFIG_PACKAGE_luci-i18n-freeradius3-zh-cn=y
EOF
make defconfig

# Keep the package build logs even when a build step fails.
copy_logs() {
	if [ -d /builder/logs ]; then
		rm -rf /artifacts/logs
		cp -a /builder/logs /artifacts/logs || true
	fi
}
trap copy_logs EXIT

# The source package's compile target also builds its enabled subpackage
# (luci-i18n-freeradius3-zh-cn); there is no separate top-level target for
# the hidden translation package.
make -j"$(nproc)" BUILD_LOG=1 package/luci-app-freeradius3/compile

# Compile the ucode backend with the host ucode built for the target
# version. The package build only copies the .uc file, so this check is
# what catches APIs or syntax not supported by the router's ucode.
ucode_bin=/builder/staging_dir/host/bin/ucode
if [ -x "$ucode_bin" ]; then
	"$ucode_bin" -L /builder/staging_dir/host/lib/ucode -c \
		/feed/luci-app-freeradius3/root/usr/share/rpcd/ucode/freeradius3.uc
else
	echo "warning: host ucode binary not found; skipping ucode compile check" >&2
fi

mkdir -p /artifacts/out
cp -v bin/packages/*/freeradius3_ci/luci-app-freeradius3_*.ipk /artifacts/out/
cp -v bin/packages/*/freeradius3_ci/luci-i18n-freeradius3-zh-cn_*.ipk /artifacts/out/
ls -l /artifacts/out
