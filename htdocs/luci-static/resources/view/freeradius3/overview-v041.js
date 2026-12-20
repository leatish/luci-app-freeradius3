'use strict';

'require view';
'require form';
'require uci';
'require ui';
'require freeradius3.common-v041 as fr3';

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('freeradius3'),
			fr3.callStatus().catch(function(err) {
				return { ok: false, error: fr3.rpcErrorText(err) };
			})
		]);
	},

	render: function(data) {
		const view = this;
		const initialStatus = data[1] || { ok: false, error: _('Unknown error') };
		const statusEl = E('div');
		let actionBusy = false;

		function fetchStatus() {
			return fr3.callStatus().catch(function(err) {
				return { ok: false, error: fr3.rpcErrorText(err) };
			});
		}

		function replaceStatus(st) {
			while (statusEl.firstChild)
				statusEl.removeChild(statusEl.firstChild);

			statusEl.appendChild(renderStatus(st));
		}

		function refreshStatus() {
			return fetchStatus().then(function(st) {
				replaceStatus(st);
			});
		}

		function handleRefresh(ev) {
			return refreshStatus().catch(function(err) {
				fr3.showTextModal(_('Refresh failed'), fr3.rpcErrorText(err));
			});
		}

		function handleCheck(ev) {
			return fr3.callCheck().then(function(res) {
				let text = (res != null && res.output != null && res.output !== '')
					? String(res.output)
					: _('No output');

				if (res != null && res.truncated)
					text += '\n\n' + _('Some output was truncated.');

				fr3.showTextModal(
					(res != null && res.ok) ? _('Configuration check passed') : _('Configuration check failed'),
					text
				);
			}).catch(function(err) {
				fr3.showTextModal(_('Configuration check failed'), fr3.rpcErrorText(err));
			});
		}

		function serviceDoneText(action) {
			switch (action) {
			case 'start':
				return _('Service started.');
			case 'stop':
				return _('Service stopped.');
			case 'restart':
				return _('Service restarted.');
			case 'enable':
				return _('Autostart enabled.');
			case 'disable':
				return _('Autostart disabled.');
			default:
				return _('Service action completed.');
			}
		}

		function handleService(action, ev) {
			if (actionBusy)
				return Promise.resolve();

			actionBusy = true;

			return fr3.serviceAction(action).then(function(res) {
				if (res != null && res.ok)
					ui.addNotification(null, E('p', serviceDoneText(action)), 'info');
				else
					fr3.showResultError(res, _('Service action failed'));
			}).catch(function(err) {
				fr3.showTextModal(_('Service action failed'), fr3.rpcErrorText(err));
			}).then(function() {
				return refreshStatus();
			}).then(function() {
				actionBusy = false;
			}, function(err) {
				actionBusy = false;
				fr3.showTextModal(_('Refresh failed'), fr3.rpcErrorText(err));
			});
		}

		function statusRow(label, value) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left' }, label),
				E('td', { 'class': 'td left' }, value)
			]);
		}

		function renderStatus(st) {
			if (st == null || st.ok !== true) {
				return E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Service status')),
					E('div', { 'class': 'cbi-section-descr' }, _('Unable to read the FreeRADIUS service status.')),
					E('pre', {
						'style': 'white-space: pre-wrap; word-break: break-word; max-height: 30vh; overflow: auto;'
					}, fr3.resultToText(st)),
					E('div', { 'class': 'button-row' }, [
						E('button', {
							'class': 'btn cbi-button',
							'click': ui.createHandlerFn(view, handleRefresh)
						}, [ _('Refresh') ]),
						' ',
						E('button', {
							'class': 'btn cbi-button',
							'click': ui.createHandlerFn(view, handleCheck)
						}, [ _('Check configuration') ])
					])
				]);
			}

			const children = [
				E('h3', _('Service status'))
			];

			if (!st.installed) {
				children.push(E('p', {}, [
					E('strong', _('Warning:')),
					' ',
					_('FreeRADIUS is not installed or the service init script is missing.')
				]));
			}

			children.push(E('table', { 'class': 'table' }, [
				statusRow(_('State'),
					st.installed ? (st.running ? _('Running') : _('Stopped')) : _('Not installed')),
				statusRow(_('Process ID'),
					(st.pids != null && st.pids.length > 0) ? st.pids.join(', ') : _('none')),
				statusRow(_('Start on boot'), st.enabled ? _('Enabled') : _('Disabled')),
				statusRow(_('Last good configuration'), st.last_good ? _('Available') : _('Not available'))
			]));

			children.push(E('div', { 'class': 'button-row' }, [
				E('button', {
					'class': 'btn cbi-button cbi-button-apply',
					'disabled': (!st.installed || st.running) || null,
					'click': ui.createHandlerFn(view, handleService, 'start')
				}, [ _('Start') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button cbi-button-remove',
					'disabled': (!st.installed || !st.running) || null,
					'click': ui.createHandlerFn(view, handleService, 'stop')
				}, [ _('Stop') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'disabled': (!st.installed || !st.running) || null,
					'click': ui.createHandlerFn(view, handleService, 'restart')
				}, [ _('Restart') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'disabled': (!st.installed) || null,
					'click': ui.createHandlerFn(view, handleService, st.enabled ? 'disable' : 'enable')
				}, [ st.enabled ? _('Disable autostart') : _('Enable autostart') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.createHandlerFn(view, handleCheck)
				}, [ _('Check configuration') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.createHandlerFn(view, handleRefresh)
				}, [ _('Refresh') ])
			]));

			return E('div', { 'class': 'cbi-section' }, children);
		}

		const m = new form.Map('freeradius3', _('FreeRADIUS'),
			_('Configure the FreeRADIUS daemon used for 802.1X.'));

		const s = m.section(form.NamedSection, 'main', 'radiusd', _('Service settings'),
			_('Service settings. The listen address and extra arguments are rendered into /etc/default/radiusd.'));

		let o;

		o = s.option(form.Value, 'ipaddr', _('Listen address'));
		o.description = _('IPv4 or IPv6 address to bind to. Leave empty to listen on all addresses.');
		o.placeholder = '0.0.0.0';
		o.datatype = 'ipaddr(1)';

		o = s.option(form.Value, 'options', _('Extra arguments'));
		o.description = _('Optional command-line arguments passed to radiusd, for example -x.');
		o.placeholder = '-x';

		o = s.option(form.Value, 'state_dir', _('Accounting state directory'));
		o.description = _('Persistent directory for accounting statistics. Default: /etc/freeradius3/accounting.');
		o.default = '/etc/freeradius3/accounting';
		o.placeholder = '/etc/freeradius3/accounting';
		o.rmempty = false;

		o = s.option(form.Flag, 'delete_detail', _('Delete processed accounting files'));
		o.description = _('After a detail file has been fully counted, delete it to save space. The newest active file is kept.');
		o.default = '0';

		o = s.option(form.Value, 'history_days', _('History retention (days)'));
		o.description = _('Keep ended sessions and daily traffic for this many days. 0 keeps history forever; active sessions are kept.');
		o.default = '30';
		o.placeholder = '30';
		o.datatype = 'range(0,3650)';
		o.rmempty = false;

		replaceStatus(initialStatus);

		return m.render().then(function(formEl) {
			fr3.schedulePendingMessages();
			return E('div', {}, [ statusEl, formEl ]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return fr3.saveAndApply(this, ev);
	}
});
