// SPDX-License-Identifier: Apache-2.0
// rpcd/ucode backend for luci-app-freeradius3

'use strict';

import { cursor } from 'uci';
import {
	access, chmod, glob, mkdir, popen, readfile, rename, unlink, writefile
} from 'fs';

const CONFIG = 'freeradius3';
const UCI_FILE = '/etc/config/freeradius3';
const RADDB = '/etc/freeradius3';
const LUCI_DIR = RADDB + '/luci';
const BACKUP_DIR = LUCI_DIR + '/backup';
const LAST_GOOD_DIR = BACKUP_DIR + '/last-good';
const FAILED_DIR = BACKUP_DIR + '/failed';
const LAST_GOOD_UCI = LAST_GOOD_DIR + '/freeradius3.config';
const FAILED_UCI = FAILED_DIR + '/freeradius3.config';
const ORIG_RADIUSD_DEFAULT = BACKUP_DIR + '/radiusd.default.orig';
const CLIENTS_FILE = RADDB + '/clients.conf';
const AUTHORIZE_FILE = RADDB + '/mods-config/files/authorize';
const CLIENTS_FRAGMENT = LUCI_DIR + '/clients.conf';
const USERS_FRAGMENT = LUCI_DIR + '/users';
const RADIUSD_DEFAULT = '/etc/default/radiusd';
const RADIUSD = '/usr/sbin/radiusd';
const INIT = '/etc/init.d/radiusd';
const INCLUDE_CLIENTS = '$INCLUDE /etc/freeradius3/luci/clients.conf';
const INCLUDE_USERS = '$INCLUDE /etc/freeradius3/luci/users';
const MARKER = '# Managed by luci-app-freeradius3';
const GENERATED_HEADER = MARKER + '. Do not edit; changes are overwritten on apply.\n';
const CHECK_OUTPUT_LIMIT = 8192;
const ACTION_OUTPUT_LIMIT = 4096;

const CLIENT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.@+-]{0,63}$/;
const CONTROL_CHAR_RE = /[[:cntrl:]]/;
const UINT_RE = /^[0-9]+$/;
const ACTION_RE = /^(start|stop|restart|enable|disable)$/;
const IPV4_RE = /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})(\/([0-9]{1,2}))?$/;
const IPV6_RE = /^([0-9A-Fa-f:.]+)(\/([0-9]{1,3}))?$/;

function to_string(value) {
	if (value == null)
		return '';

	if (type(value) == 'string')
		return value;

	return sprintf('%s', value);
}

function error_message(e) {
	let msg = null;

	try {
		msg = e?.message;
	}
	catch (x) {
		msg = null;
	}

	return msg ?? to_string(e);
}

function failure(e) {
	return { ok: false, error: error_message(e) };
}

function clip_output(text, limit) {
	text = text ?? '';

	if (length(text) <= limit)
		return { text, truncated: false };

	return { text: substr(text, length(text) - limit), truncated: true };
}

function run_cmd(command) {
	const proc = popen(command, 'r');

	if (!proc)
		return { rc: -1, output: '' };

	let output = '';

	try {
		output = proc.read('all') ?? '';
	}
	catch (e) {
		output = '';
	}

	const rc = proc.close();

	return { rc: rc ?? -1, output };
}

function is_enabled(value) {
	if (type(value) == 'boolean')
		return value;

	if (value == null || value == '')
		return true;

	return value == '1';
}

function as_list(value) {
	if (value == null)
		return [];

	if (type(value) == 'array')
		return value;

	return [value];
}

function valid_text(value, max_length) {
	if (value == null)
		return true;

	if (type(value) != 'string')
		value = to_string(value);

	return length(value) <= max_length && match(value, CONTROL_CHAR_RE) == null;
}

function is_uint(value, min, max) {
	if (type(value) != 'string')
		value = to_string(value);

	if (match(value, UINT_RE) == null)
		return false;

	const n = int(value);

	return n >= min && n <= max;
}

function valid_ip(value, allow_cidr) {
	if (type(value) != 'string')
		value = to_string(value);

	const s = trim(value);

	if (s == '')
		return false;

	let m = match(s, IPV4_RE);

	if (m) {
		for (let i = 1; i <= 4; i++)
			if (int(m[i]) > 255)
				return false;

		if (m[6] != null && int(m[6]) > 32)
			return false;

		if (!allow_cidr && m[5] != null)
			return false;

		return true;
	}

	m = match(s, IPV6_RE);

	if (m && index(m[1], ':') >= 0) {
		if (m[3] != null && int(m[3]) > 128)
			return false;

		if (!allow_cidr && m[2] != null)
			return false;

		return true;
	}

	return false;
}

function shellquote(value) {
	value = to_string(value);

	return "'" + replace(value, "'", "'\\''") + "'";
}

function config_quote(value) {
	value = to_string(value);
	value = replace(value, "\\", "\\\\");
	value = replace(value, "\"", "\\\"");

	return value;
}

function password_quote(value) {
	value = to_string(value);
	value = replace(value, "%", "%%");
	value = replace(value, "\\", "\\\\");
	value = replace(value, "\"", "\\\"");

	return value;
}

function read_model(uc) {
	const main = uc.get_all(CONFIG, 'main') ?? {};
	const clients = [];
	const users = [];

	uc.foreach(CONFIG, 'client', (s) => {
		push(clients, {
			name: trim(s.name ?? ''),
			ipaddr: trim(s.ipaddr ?? ''),
			secret: s.secret ?? '',
			enabled: is_enabled(s.enabled)
		});
	});

	uc.foreach(CONFIG, 'user', (s) => {
		push(users, {
			username: trim(s.username ?? ''),
			password: s.password ?? '',
			enabled: is_enabled(s.enabled),
			vlan: trim(s.vlan ?? ''),
			session_timeout: trim(s.session_timeout ?? ''),
			simultaneous_use: trim(s.simultaneous_use ?? ''),
			attributes: as_list(s.attributes)
		});
	});

	return {
		main: {
			ipaddr: trim(main.ipaddr ?? ''),
			options: main.options ?? ''
		},
		clients,
		users
	};
}

function validate_model(model) {
	const errors = [];
	const seen_client = {};
	const seen_ip = {};
	const seen_user = {};

	if (model.main.ipaddr != '' && !valid_ip(model.main.ipaddr, false))
		push(errors, `监听地址无效：${model.main.ipaddr}`);

	if (!valid_text(model.main.options, 512))
		push(errors, '附加启动参数过长或包含控制字符');

	for (let c in model.clients) {
		if (!c.enabled)
			continue;

		const label = c.name != '' ? c.name : '(未命名)';
		const client_key = 'c:' + c.name;

		if (match(c.name, CLIENT_NAME_RE) == null) {
			push(errors, `客户端 ${label}：名称只能包含字母、数字、点、下划线、连字符，长度 1-64`);
		}
		else if (lc(c.name) == 'localhost' || lc(c.name) == 'localhost_ipv6') {
			push(errors, `客户端 ${label}：与系统内置客户端名称冲突`);
		}
		else if (seen_client[client_key]) {
			push(errors, `客户端 ${label}：名称重复`);
		}
		else {
			seen_client[client_key] = true;
		}

		if (!valid_ip(c.ipaddr, true)) {
			push(errors, `客户端 ${label}：IP 地址或网段无效`);
		}
		else if (c.ipaddr == '127.0.0.1' || c.ipaddr == '::1') {
			push(errors, `客户端 ${label}：${c.ipaddr} 已被系统内置 localhost 客户端占用`);
		}
		else if (seen_ip['i:' + c.ipaddr]) {
			push(errors, `客户端 ${label}：IP 地址或网段与其他客户端重复`);
		}
		else {
			seen_ip['i:' + c.ipaddr] = true;
		}

		if (length(to_string(c.secret)) == 0 || !valid_text(c.secret, 128))
			push(errors, `客户端 ${label}：密钥不能为空、不能超过 128 字符且不能包含控制字符`);
	}

	for (let u in model.users) {
		if (!u.enabled)
			continue;

		const label = u.username != '' ? u.username : '(未命名)';
		const user_key = 'u:' + u.username;

		if (match(u.username, USERNAME_RE) == null) {
			push(errors, `用户 ${label}：用户名只能包含字母、数字、点、下划线、@、+、连字符，长度 1-64`);
		}
		else if (lc(u.username) == 'default') {
			push(errors, `用户 ${label}：DEFAULT 是 FreeRADIUS 保留字，不能作为用户名`);
		}
		else if (seen_user[user_key]) {
			push(errors, `用户 ${label}：用户名重复`);
		}
		else {
			seen_user[user_key] = true;
		}

		if (length(to_string(u.password)) == 0 || !valid_text(u.password, 128))
			push(errors, `用户 ${label}：密码不能为空、不能超过 128 字符且不能包含控制字符`);

		if (u.vlan != '' && !is_uint(u.vlan, 1, 4094))
			push(errors, `用户 ${label}：VLAN 必须是 1-4094 的整数`);

		if (u.session_timeout != '' && !is_uint(u.session_timeout, 1, 2147483647))
			push(errors, `用户 ${label}：Session-Timeout 必须是正整数（秒）`);

		if (u.simultaneous_use != '' && !is_uint(u.simultaneous_use, 1, 2147483647))
			push(errors, `用户 ${label}：同时在线数必须是正整数`);

		for (let a in u.attributes) {
			const item = to_string(a);

			if (trim(item) == '')
				continue;

			if (!valid_text(item, 512))
				push(errors, `用户 ${label}：回复属性 "${item}" 过长或包含控制字符`);
		}
	}

	return errors;
}

function render_clients(clients) {
	let out = GENERATED_HEADER;

	for (let c in clients) {
		if (!c.enabled)
			continue;

		out += `\nclient ${c.name} {\n\tipaddr = ${c.ipaddr}\n\tsecret = "${config_quote(c.secret)}"\n}\n`;
	}

	return out;
}

function render_users(users) {
	let out = GENERATED_HEADER;

	for (let u in users) {
		if (!u.enabled)
			continue;

		let check = `${u.username} Cleartext-Password := "${password_quote(u.password)}"`;

		if (u.simultaneous_use != '')
			check += `, Simultaneous-Use := ${u.simultaneous_use}`;

		const reply = [];

		if (u.session_timeout != '')
			push(reply, `Session-Timeout = ${u.session_timeout}`);

		if (u.vlan != '') {
			push(reply, 'Tunnel-Type = VLAN');
			push(reply, 'Tunnel-Medium-Type = IEEE-802');
			push(reply, `Tunnel-Private-Group-Id = "${u.vlan}"`);
		}

		for (let a in u.attributes) {
			let item = trim(to_string(a));

			while (length(item) > 0 && substr(item, length(item) - 1) == ',')
				item = trim(substr(item, 0, length(item) - 1));

			if (item != '')
				push(reply, item);
		}

		out += `\n${check}\n`;

		if (length(reply) > 0)
			out += `\t${join(",\n\t", reply)}\n`;
	}

	return out;
}

function render_radiusd_default(main) {
	return `${MARKER}\nIPADDR=${shellquote(main.ipaddr)}\nOPTIONS=${shellquote(main.options)}\n`;
}

function contains_line(content, line) {
	for (let l in split(content ?? '', '\n'))
		if (trim(l) == line)
			return true;

	return false;
}

function ensure_include(content, line) {
	content = content ?? '';

	if (contains_line(content, line))
		return content;

	return `${MARKER}\n${line}\n${content}`;
}

function ensure_dir(path) {
	if (path == '' || access(path))
		return true;

	const parts = split(path, '/');
	let current = '';

	for (let part in parts) {
		if (part == '')
			continue;

		current += '/' + part;

		if (!access(current) && mkdir(current, 0o755) == null)
			return false;
	}

	return access(path) == true;
}

function write_file(path, content, mode) {
	const tmp = path + '.luci-tmp';

	unlink(tmp);

	if (writefile(tmp, content) == null)
		return false;

	if (mode != null && !chmod(tmp, mode)) {
		unlink(tmp);
		return false;
	}

	if (!rename(tmp, path)) {
		unlink(tmp);
		return false;
	}

	return true;
}

function write_file_inplace(path, content) {
	return writefile(path, content) != null;
}

function snapshot_file(path, mode, inplace) {
	const content = readfile(path);

	return {
		path,
		exists: content != null,
		content: content ?? '',
		mode: mode ?? null,
		inplace: inplace == true
	};
}

function restore_file(snap) {
	if (!snap.exists) {
		unlink(snap.path);
		return;
	}

	if (snap.inplace) {
		if (!write_file_inplace(snap.path, snap.content))
			throw `恢复失败：${snap.path}`;
	}
	else if (!write_file(snap.path, snap.content, snap.mode)) {
		throw `恢复失败：${snap.path}`;
	}
}

function store_failed_uci(attempted) {
	if (attempted == null)
		return;

	try {
		if (!ensure_dir(FAILED_DIR))
			return;

		write_file(FAILED_UCI, attempted, 0o600);
	}
	catch (e) {
		// 保存诊断副本失败不应影响回滚
	}
}

function ubus_service_status() {
	const r = run_cmd("ubus call service list '{\"name\":\"radiusd\"}' 2>/dev/null");
	const result = { running: false, pids: [], instances: [] };

	if (r.rc != 0 || trim(r.output) == '')
		return result;

	let data = null;

	try {
		data = json(r.output);
	}
	catch (e) {
		data = null;
	}

	const svc = data?.radiusd;

	if (!svc?.instances)
		return result;

	for (let name, inst in svc.instances) {
		const up = !!inst?.running;

		if (up) {
			result.running = true;

			if (inst.pid)
				push(result.pids, inst.pid);
		}

		push(result.instances, {
			name,
			running: up,
			pid: inst?.pid ?? null
		});
	}

	return result;
}

function service_running() {
	return ubus_service_status().running;
}

function service_enabled() {
	return length(glob('/etc/rc.d/[SK][0-9][0-9]radiusd')) > 0;
}

function wait_for_service(want_running, attempts) {
	for (let i = 0; i < attempts; i++) {
		if (service_running() == want_running)
			return true;

		run_cmd('sleep 1');
	}

	return service_running() == want_running;
}

function run_init(action) {
	return run_cmd(`${INIT} ${action} 2>&1`);
}

function restart_service_checked() {
	const r = run_init('restart');
	const up = wait_for_service(true, 10);

	return {
		ok: r.rc == 0 && up,
		rc: r.rc,
		running: up,
		output: r.output
	};
}

function run_config_check() {
	if (!access(RADIUSD))
		return { rc: -1, output: '未找到 /usr/sbin/radiusd\n' };

	return run_cmd(`${RADIUSD} -XC 2>&1`);
}

function config_check() {
	const r = run_config_check();
	const out = clip_output(r.output, CHECK_OUTPUT_LIMIT);

	return {
		ok: r.rc == 0,
		rc: r.rc,
		output: out.text,
		truncated: out.truncated
	};
}

function rollback_apply(snaps, was_running, last_good, attempted_uci, service_touched) {
	const errors = [];

	store_failed_uci(attempted_uci);

	for (let i = length(snaps) - 1; i >= 0; i--) {
		try {
			restore_file(snaps[i]);
		}
		catch (e) {
			push(errors, error_message(e));
		}
	}

	if (last_good != null) {
		try {
			if (!write_file(UCI_FILE, last_good, 0o600))
				push(errors, '恢复 UCI 配置失败');
		}
		catch (e) {
			push(errors, '恢复 UCI 配置失败：' + error_message(e));
		}
	}

	if (service_touched && was_running) {
		try {
			run_init('restart');

			if (!wait_for_service(true, 10))
				push(errors, '旧配置已恢复，但服务未能重新启动');
		}
		catch (e) {
			push(errors, '恢复旧服务失败：' + error_message(e));
		}
	}

	return errors;
}

function apply_config() {
	if (!access(RADIUSD))
		return failure('未找到 /usr/sbin/radiusd，请先安装 freeradius3-default');

	if (!access(INIT))
		return failure('未找到 /etc/init.d/radiusd，请先安装 freeradius3');

	if (!access(CLIENTS_FILE))
		return failure('未找到 /etc/freeradius3/clients.conf，请先安装 freeradius3');

	if (!access(AUTHORIZE_FILE))
		return failure('未找到 /etc/freeradius3/mods-config/files/authorize，请安装 freeradius3-mod-files');

	const uc = cursor();

	if (!uc.load(CONFIG))
		return failure(`无法读取 /etc/config/${CONFIG}`);

	const model = read_model(uc);
	const errors = validate_model(model);

	if (length(errors) > 0)
		return { ok: false, error: '配置校验失败', errors };

	if (!uc.commit(CONFIG))
		return failure('保存 UCI 配置失败');

	const was_running = service_running();
	const attempted_uci = readfile(UCI_FILE);
	const last_good = readfile(LAST_GOOD_UCI);

	const snaps = [
		snapshot_file(CLIENTS_FRAGMENT, 0o600, false),
		snapshot_file(USERS_FRAGMENT, 0o600, false),
		snapshot_file(RADIUSD_DEFAULT, 0o600, false),
		snapshot_file(CLIENTS_FILE, null, true),
		snapshot_file(AUTHORIZE_FILE, null, true),
		snapshot_file(LAST_GOOD_UCI, 0o600, false)
	];

	let service_touched = false;

	try {
		if (!ensure_dir(LUCI_DIR) || !ensure_dir(BACKUP_DIR) ||
		    !ensure_dir(LAST_GOOD_DIR) || !ensure_dir(FAILED_DIR))
			throw '无法创建配置目录 /etc/freeradius3/luci';

		if (!ensure_dir('/etc/default'))
			throw '无法创建目录 /etc/default';

		const pre_default = snaps[2].content;

		if (snaps[2].exists &&
		    match(pre_default, /Managed by luci-app-freeradius3/) == null &&
		    !access(ORIG_RADIUSD_DEFAULT)) {
			if (!write_file(ORIG_RADIUSD_DEFAULT, pre_default, 0o600))
				throw '备份原始 /etc/default/radiusd 失败';
		}

		const clients_fragment = render_clients(model.clients);
		const users_fragment = render_users(model.users);
		const radiusd_default = render_radiusd_default(model.main);
		const clients_conf = ensure_include(snaps[3].content, INCLUDE_CLIENTS);
		const authorize = ensure_include(snaps[4].content, INCLUDE_USERS);

		if (!write_file(CLIENTS_FRAGMENT, clients_fragment, 0o600))
			throw '写入客户端配置失败';

		if (!write_file(USERS_FRAGMENT, users_fragment, 0o600))
			throw '写入用户配置失败';

		if (!write_file_inplace(CLIENTS_FILE, clients_conf))
			throw '写入 clients.conf 失败';

		if (!write_file_inplace(AUTHORIZE_FILE, authorize))
			throw '写入 authorize 失败';

		if (!write_file(RADIUSD_DEFAULT, radiusd_default, 0o600))
			throw '写入 /etc/default/radiusd 失败';

		chmod(UCI_FILE, 0o600);
		chmod(LUCI_DIR, 0o700);
		chmod(BACKUP_DIR, 0o700);
		chmod(LAST_GOOD_DIR, 0o700);
		chmod(FAILED_DIR, 0o700);

		const chk = run_config_check();
		const chk_out = clip_output(chk.output, CHECK_OUTPUT_LIMIT);

		if (chk.rc != 0) {
			const rb_errors = rollback_apply(snaps, was_running, last_good, attempted_uci, false);

			return {
				ok: false,
				error: 'FreeRADIUS 配置检查失败',
				rc: chk.rc,
				check_output: chk_out.text,
				check_truncated: chk_out.truncated,
				rolled_back: length(rb_errors) == 0,
				uci_rolled_back: last_good != null,
				rollback_errors: rb_errors,
				restarted: false,
				running: service_running()
			};
		}

		if (was_running) {
			service_touched = true;

			const rs = restart_service_checked();

			if (!rs.ok) {
				const rs_out = clip_output(rs.output, ACTION_OUTPUT_LIMIT);
				const rb_errors = rollback_apply(snaps, was_running, last_good, attempted_uci, service_touched);

				return {
					ok: false,
					error: '新配置通过检查但服务重启失败，已回滚',
					rc: rs.rc,
					check_output: chk_out.text,
					check_truncated: chk_out.truncated,
					service_output: rs_out.text,
					service_output_truncated: rs_out.truncated,
					rolled_back: length(rb_errors) == 0,
					uci_rolled_back: last_good != null,
					rollback_errors: rb_errors,
					restarted: false,
					running: service_running()
				};
			}
		}

		if (attempted_uci == null)
			throw '无法读取 /etc/config/freeradius3';

		if (!write_file(LAST_GOOD_UCI, attempted_uci, 0o600))
			throw '保存上次成功配置快照失败';

		return {
			ok: true,
			applied: true,
			restarted: was_running,
			running: service_running(),
			enabled: service_enabled(),
			check_output: chk_out.text,
			check_truncated: chk_out.truncated
		};
	}
	catch (e) {
		const rb_errors = rollback_apply(snaps, was_running, last_good, attempted_uci, service_touched);

		return {
			ok: false,
			error: '应用配置失败：' + error_message(e),
			rolled_back: length(rb_errors) == 0,
			uci_rolled_back: last_good != null,
			rollback_errors: rb_errors,
			restarted: false,
			running: service_running()
		};
	}
}

function get_status() {
	const svc = ubus_service_status();
	let main = {};

	try {
		const uc = cursor();

		uc.load(CONFIG);
		main = uc.get_all(CONFIG, 'main') ?? {};
	}
	catch (e) {
		main = {};
	}

	return {
		ok: true,
		running: svc.running,
		pids: svc.pids,
		instances: svc.instances,
		enabled: service_enabled(),
		installed: access(RADIUSD) && access(INIT) ? true : false,
		ipaddr: trim(main.ipaddr ?? ''),
		options: main.options ?? '',
		last_good: access(LAST_GOOD_UCI) ? true : false,
		failed_snapshot: access(FAILED_UCI) ? true : false
	};
}

function service_action(action) {
	if (type(action) != 'string' || match(action, ACTION_RE) == null)
		return failure('不支持的服务操作');

	const r = run_init(action);
	const out = clip_output(r.output, ACTION_OUTPUT_LIMIT);
	let ok = r.rc == 0;
	let running = service_running();
	let error = null;

	if (action == 'start' || action == 'restart') {
		const up = wait_for_service(true, 10);

		running = up;
		ok = ok && up;
		error = action == 'start' ? '服务启动失败' : '服务重启失败';
	}
	else if (action == 'stop') {
		const down = wait_for_service(false, 5);

		running = service_running();
		ok = ok && down;
		error = '服务停止失败';
	}
	else {
		error = action == 'enable' ? '设置开机自启失败' : '取消开机自启失败';
	}

	return {
		ok,
		rc: r.rc,
		action,
		running,
		enabled: service_enabled(),
		output: out.text,
		truncated: out.truncated,
		error: ok ? null : error
	};
}

function call_status() {
	try {
		return get_status();
	}
	catch (e) {
		return failure(e);
	}
}

function call_check() {
	try {
		return config_check();
	}
	catch (e) {
		return failure(e);
	}
}

function call_apply() {
	try {
		return apply_config();
	}
	catch (e) {
		return failure(e);
	}
}

function call_service(request) {
	try {
		return service_action(request?.args?.action);
	}
	catch (e) {
		return failure(e);
	}
}

const methods = {
	status: {
		call: call_status
	},
	check: {
		call: call_check
	},
	apply: {
		call: call_apply
	},
	service: {
		args: { action: 'action' },
		call: call_service
	}
};

return { 'luci.freeradius3': methods };
