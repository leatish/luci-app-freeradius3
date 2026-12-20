'use strict';

'require baseclass';
'require rpc';
'require uci';
'require ui';

const PENDING_ERROR_KEY = 'freeradius3.pending.error';
const PENDING_SUCCESS_KEY = 'freeradius3.pending.success';

(function() {
	if (typeof document === 'undefined' || !document.head)
		return;

	if (document.querySelector('link[data-fr3-mobile-css]'))
		return;

	const link = document.createElement('link');

	link.rel = 'stylesheet';
	link.href = '/luci-static/resources/freeradius3/mobile.css?v=0.4.1';
	link.setAttribute('data-fr3-mobile-css', '1');
	document.head.appendChild(link);
})();

const callStatus = rpc.declare({
	object: 'luci.freeradius3',
	method: 'status',
	reject: true
});

const callCheck = rpc.declare({
	object: 'luci.freeradius3',
	method: 'check',
	reject: true
});

const callApply = rpc.declare({
	object: 'luci.freeradius3',
	method: 'apply',
	reject: true
});

const callService = rpc.declare({
	object: 'luci.freeradius3',
	method: 'service',
	params: [ 'action' ],
	reject: true
});

const callCertStatus = rpc.declare({
	object: 'luci.freeradius3',
	method: 'cert_status',
	reject: true
});

const callCertCa = rpc.declare({
	object: 'luci.freeradius3',
	method: 'cert_ca',
	reject: true
});

const callCertApply = rpc.declare({
	object: 'luci.freeradius3',
	method: 'cert_apply',
	params: [ 'ca_pem', 'cert_pem', 'key_pem', 'key_password' ],
	reject: true
});

const callLog = rpc.declare({
	object: 'luci.freeradius3',
	method: 'log',
	reject: true
});

const callSessions = rpc.declare({
	object: 'luci.freeradius3',
	method: 'sessions',
	reject: true
});

const callSessionsClear = rpc.declare({
	object: 'luci.freeradius3',
	method: 'sessions_clear',
	reject: true
});

const callUciApply = rpc.declare({
	object: 'uci',
	method: 'apply',
	params: [ 'timeout', 'rollback' ],
	reject: true
});

const callUciConfirm = rpc.declare({
	object: 'uci',
	method: 'confirm',
	reject: true
});

function rpcErrorText(err) {
	if (err == null)
		return _('Unknown error');

	if (typeof(err) == 'string')
		return err;

	if (err.message)
		return String(err.message);

	return String(err);
}

function resultToText(res) {
	const parts = [];

	if (res == null)
		return _('Unknown error');

	if (res.uci_rolled_back)
		parts.push(_('The configuration was rolled back to the last successfully applied state.'));
	else if (res.rolled_back)
		parts.push(_('The previous files were restored.'));

	if (res.error)
		parts.push(String(res.error));

	if (Array.isArray(res.errors)) {
		for (let i = 0; i < res.errors.length; i++)
			if (res.errors[i] != null)
				parts.push(String(res.errors[i]));

		if (res.errors.length > 0 && !res.rolled_back && !res.uci_rolled_back)
			parts.push(_('The configuration has been saved but validation failed. Correct it and apply again.'));
	}

	if (res.detail)
		parts.push(String(res.detail));

	if (res.check_output)
		parts.push(_('Configuration check output:') + '\n' + String(res.check_output));

	if (res.service_output)
		parts.push(_('Service output:') + '\n' + String(res.service_output));
	else if (res.output)
		parts.push(_('Command output:') + '\n' + String(res.output));

	if (res.check_truncated || res.service_output_truncated || res.truncated)
		parts.push(_('Some output was truncated.'));

	if (Array.isArray(res.rollback_errors) && res.rollback_errors.length > 0)
		parts.push(_('Rollback errors:') + '\n' + res.rollback_errors.join('\n'));

	if (parts.length == 0)
		parts.push(_('Unknown error'));

	return parts.join('\n\n');
}

function showTextModal(title, text) {
	ui.showModal(title, [
		E('pre', {
			'style': 'white-space: pre-wrap; word-break: break-word; max-height: 60vh; overflow: auto;'
		}, (text != null && text !== '') ? String(text) : _('No output')),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, [ _('Close') ])
		])
	]);
}

function showResultError(res, title) {
	showTextModal(title || _('Apply failed'), resultToText(res));
}

function storePending(key, value) {
	try {
		window.sessionStorage.setItem(key, JSON.stringify(value));
		return true;
	}
	catch (e) {
		return false;
	}
}

function takePending(key) {
	let raw;

	try {
		raw = window.sessionStorage.getItem(key);

		if (raw == null)
			return null;

		window.sessionStorage.removeItem(key);
	}
	catch (e) {
		return null;
	}

	try {
		return JSON.parse(raw);
	}
	catch (e) {
		return null;
	}
}

function consumePending() {
	const failure = takePending(PENDING_ERROR_KEY);

	if (failure != null) {
		showResultError(failure);
		return;
	}

	const success = takePending(PENDING_SUCCESS_KEY);

	if (success != null && success.message)
		ui.addNotification(null, E('p', String(success.message)), 'info');
}

function schedulePendingMessages() {
	window.setTimeout(consumePending, 0);
}

function withRpcTimeout(fn, seconds) {
	let old;

	try {
		old = L.env.rpctimeout;
		L.env.rpctimeout = Math.max(old ?? 20, seconds);
	}
	catch (e) {
		return Promise.resolve().then(fn);
	}

	let promise;

	try {
		promise = fn();
	}
	catch (e) {
		try {
			L.env.rpctimeout = old;
		}
		catch (e2) {
		}

		return Promise.reject(e);
	}

	return Promise.resolve(promise).finally(function() {
		try {
			L.env.rpctimeout = old;
		}
		catch (e) {
		}
	});
}

function applyConfig() {
	return withRpcTimeout(function() {
		return callApply();
	}, 90);
}

function serviceAction(action) {
	return withRpcTimeout(function() {
		return callService(action);
	}, 45);
}

function certStatus() {
	return callCertStatus();
}

function certCa() {
	return callCertCa();
}

function certApply(payload) {
	return withRpcTimeout(function() {
		return callCertApply(payload.ca_pem, payload.cert_pem, payload.key_pem, payload.key_password);
	}, 120);
}

function logData() {
	return callLog();
}

function sessionData() {
	return callSessions();
}

function clearSessions() {
	return callSessionsClear();
}

function formatBytes(value) {
	value = Number(value);

	if (!isFinite(value) || value < 0)
		return '-';

	const units = [ 'B', 'KiB', 'MiB', 'GiB', 'TiB' ];
	let index = 0;

	while (value >= 1024 && index < units.length - 1) {
		value /= 1024;
		index++;
	}

	return (index == 0 ? String(Math.round(value)) : value.toFixed(1)) + ' ' + units[index];
}

function formatDuration(value) {
	let seconds = Math.floor(Number(value));

	if (!isFinite(seconds) || seconds < 0)
		return '-';

	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = seconds % 60;

	if (hours > 0)
		return `${hours}h ${minutes}m ${rest}s`;

	if (minutes > 0)
		return `${minutes}m ${rest}s`;

	return `${rest}s`;
}

function finishApplyResult(res, successMessage) {
	if (res == null)
		res = { ok: false, error: _('Unknown error') };

	if (res.ok) {
		storePending(PENDING_SUCCESS_KEY, {
			message: successMessage || _('Configuration applied successfully.')
		});
		window.location.reload();
		return;
	}

	if (storePending(PENDING_ERROR_KEY, res)) {
		window.location.reload();
		return;
	}

	showResultError(res);
}

function saveAndApply(view, ev) {
	let saved = false;

	return Promise.resolve()
		.then(function() {
			return view.handleSave(ev);
		})
		.then(function() {
			saved = true;

			/*
			 * LuCI form changes live in a per-session UCI delta
			 * directory which the backend's own UCI cursor cannot
			 * see. Commit them through the UCI RPC before invoking
			 * the backend's validation and apply logic. Confirm the
			 * commit immediately so it cannot be rolled back by the
			 * UCI apply timer after we reload the page.
			 */
			return uci.changes().then(function(changes) {
				if (changes == null || Object.keys(changes).length == 0) {
					ui.addNotification(null, E('p', _('No changes to apply.')), 'info');
					return;
				}

				return callUciApply(10, true).then(function() {
					return callUciConfirm();
				}).then(function() {
					return applyConfig();
				}).then(function(res) {
					finishApplyResult(res);
				});
			});
		})
		.catch(function(err) {
			/*
			 * Failures raised while parsing the form are already
			 * reported by form.Map.save(); avoid stacking a second
			 * dialog on top of it.
			 */
			if (saved)
				showTextModal(_('Apply failed'), rpcErrorText(err));
		});
}

return baseclass.extend({
	callStatus: callStatus,
	callCheck: callCheck,
	applyConfig: applyConfig,
	serviceAction: serviceAction,
	certStatus: certStatus,
	certCa: certCa,
	certApply: certApply,
	logData: logData,
	sessionData: sessionData,
	clearSessions: clearSessions,
	formatBytes: formatBytes,
	formatDuration: formatDuration,
	finishApplyResult: finishApplyResult,
	saveAndApply: saveAndApply,
	schedulePendingMessages: schedulePendingMessages,
	showTextModal: showTextModal,
	showResultError: showResultError,
	resultToText: resultToText,
	rpcErrorText: rpcErrorText
});
