# SPDX-License-Identifier: Apache-2.0

include $(TOPDIR)/rules.mk

PKG_VERSION:=0.1.0
PKG_RELEASE:=1

LUCI_TITLE:=LuCI support for FreeRADIUS3
LUCI_DESCRIPTION:=Manage the local FreeRADIUS 3 server for 802.1X (clients, users, certificates, sessions, logs)
LUCI_DEPENDS:=+luci-base +freeradius3-default +rpcd-mod-ucode +openssl-util
LUCI_MAINTAINER:=leatish

PKG_LICENSE:=Apache-2.0

include $(TOPDIR)/feeds/luci/luci.mk
