'use strict';

'require view';
'require ui';
'require freeradius3.common-v030 as fr3';

return view.extend({
	load: function() {
		return fr3.sessionData().catch(function(err) {
			return { ok: false, error: fr3.rpcErrorText(err) };
		});
	},

	render: function(data) {
		const view = this;
		const contentEl = E('div');
		const REFRESH_INTERVAL = 15000;
		let refreshTimer = null;
		let refreshing = false;

		function fetchData() {
			return fr3.sessionData().catch(function(err) {
				return { ok: false, error: fr3.rpcErrorText(err) };
			});
		}

		function refreshData() {
			if (refreshing)
				return Promise.resolve();

			refreshing = true;

			return fetchData().then(function(res) {
				replaceContent(res);
			}).then(function() {
				refreshing = false;
			}, function() {
				refreshing = false;
			});
		}

		function handleRefresh(ev) {
			return refreshData();
		}

		function showDaily(title, days) {
			const list = days || [];
			const content = [];

			if (list.length == 0) {
				content.push(E('p', {}, _('No daily accounting records.')));
			}
			else {
				const rows = [
					E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th' }, _('Date')),
						E('th', { 'class': 'th' }, _('Duration')),
						E('th', { 'class': 'th' }, _('Upload')),
						E('th', { 'class': 'th' }, _('Download'))
					])
				];

				for (let d of list) {
					rows.push(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, d.date || '-'),
						E('td', { 'class': 'td left' }, fr3.formatDuration(d.session_time)),
						E('td', { 'class': 'td left' }, fr3.formatBytes(d.input_octets)),
						E('td', { 'class': 'td left' }, fr3.formatBytes(d.output_octets))
					]));
				}

				content.push(E('div', { 'class': 'fr3-table-wrap' }, [
					E('table', { 'class': 'table fr3-table' }, rows)
				]));
			}

			content.push(E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, [ _('Close') ])
			]));

			ui.showModal(title, content);
		}

		function clearStats() {
			return fr3.clearSessions().then(function(res) {
				if (res != null && res.ok) {
					ui.addNotification(null, E('p', {}, _('Statistics cleared.')), 'info');
					return refreshData();
				}

				fr3.showResultError(res, _('Clear failed'));
			}).catch(function(err) {
				fr3.showTextModal(_('Clear failed'), fr3.rpcErrorText(err));
			});
		}

		function handleClear(ev) {
			ui.showModal(_('Clear statistics'), [
				E('p', {}, _('This clears the stored user, session and daily statistics. Raw detail files are not deleted, and ongoing sessions will continue to accumulate.')),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]),
					E('button', {
						'class': 'btn cbi-button cbi-button-remove',
						'click': function(ev) {
							ui.hideModal();
							return clearStats();
						}
					}, [ _('Clear statistics') ])
				])
			]);
		}

		function refreshTick() {
			if (!contentEl.isConnected) {
				if (refreshTimer != null) {
					clearInterval(refreshTimer);
					refreshTimer = null;
				}

				return;
			}

			if (document.hidden || refreshing)
				return;

			refreshData();
		}

		function replaceContent(res) {
			while (contentEl.firstChild)
				contentEl.removeChild(contentEl.firstChild);

			contentEl.appendChild(renderContent(res));
		}

		function renderContent(res) {
			if (res == null || res.ok !== true) {
				return E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Session data')),
					E('div', { 'class': 'cbi-section-descr' }, _('Unable to read accounting sessions.')),
					E('pre', {
						'style': 'white-space: pre-wrap; word-break: break-word; max-height: 40vh; overflow: auto;'
					}, fr3.resultToText(res))
				]);
			}

			const files = res.files || {};
			const online = res.online || [];
			const users = res.users || [];
			const sections = [];

			const summary = [
				E('div', { 'class': 'cbi-section-descr' },
					_('Accounting directory: %s').format(res.dir || '-')),
				E('div', { 'class': 'cbi-section-descr' },
					_('Detail files: %s (pending %s)').format(files.total ?? 0, files.pending ?? 0)),
				E('div', { 'class': 'cbi-section-descr' },
					_('History saved in: %s').format(res.state_dir || '-'))
			];

			if (res.cleanup) {
				summary.push(E('div', { 'class': 'cbi-section-descr' },
					_('Delete old detail files after counting: enabled')));
			}

			if ((files.failed ?? 0) > 0) {
				summary.push(E('div', { 'class': 'alert-message warning' }, [
					E('p', {}, _('Some accounting files could not be read.'))
				]));
			}

			sections.push(E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Summary')),
				...summary
			]));

			if (online.length == 0) {
				sections.push(E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Active sessions')),
					E('p', {}, _('No active sessions found.'))
				]));
			}
			else {
				const rows = [
					E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th' }, _('User')),
						E('th', { 'class': 'th' }, _('MAC / IP')),
						E('th', { 'class': 'th' }, _('NAS')),
						E('th', { 'class': 'th' }, _('Session ID')),
						E('th', { 'class': 'th' }, _('Started')),
						E('th', { 'class': 'th' }, _('Last update')),
						E('th', { 'class': 'th' }, _('Duration')),
						E('th', { 'class': 'th' }, _('Upload')),
						E('th', { 'class': 'th' }, _('Download'))
					])
				];

				for (let s of online) {
					rows.push(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, s.user || '-'),
						E('td', { 'class': 'td left' }, [
							(s.mac != '') ? E('div', {}, [
								E('a', {
									'href': '#',
									'class': 'fr3-detail-link',
									'click': function(ev) {
										if (ev)
											ev.preventDefault();

										showDaily(_('Daily traffic for %s').format(s.mac), (res.mac_days ?? {})[s.mac] ?? []);
									}
								}, s.mac)
							]) : E('div', {}, '-'),
							E('div', {}, s.ip || '-')
						]),
						E('td', { 'class': 'td left' }, [
							E('div', {}, s.nas || '-'),
							s.nas_id ? E('div', {}, s.nas_id) : ''
						]),
						E('td', { 'class': 'td left' }, s.session_id || '-'),
						E('td', { 'class': 'td left' }, s.started_at || '-'),
						E('td', { 'class': 'td left' }, s.last_update || '-'),
						E('td', { 'class': 'td left' }, fr3.formatDuration(s.session_time)),
						E('td', { 'class': 'td left' }, fr3.formatBytes(s.input_octets)),
						E('td', { 'class': 'td left' }, fr3.formatBytes(s.output_octets))
					]));
				}

				sections.push(E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Active sessions')),
					E('div', { 'class': 'fr3-table-wrap' }, [
						E('table', { 'class': 'table fr3-table' }, rows)
					])
				]));
			}

			if (users.length == 0) {
				sections.push(E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Traffic by user')),
					E('p', {}, _('No accounting records found.'))
				]));
			}
			else {
				const rows = [
					E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th' }, _('User')),
						E('th', { 'class': 'th' }, _('Sessions')),
						E('th', { 'class': 'th' }, _('Active')),
						E('th', { 'class': 'th' }, _('Duration')),
						E('th', { 'class': 'th' }, _('Upload')),
						E('th', { 'class': 'th' }, _('Download'))
					])
				];

				for (let u of users) {
					rows.push(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, [
							(u.user != '') ? E('a', {
								'href': '#',
								'class': 'fr3-detail-link',
								'click': function(ev) {
									if (ev)
										ev.preventDefault();

									showDaily(_('Daily traffic for %s').format(u.user), u.days ?? []);
								}
							}, u.user) : '-'
						]),
						E('td', { 'class': 'td left' }, String(u.sessions ?? 0)),
						E('td', { 'class': 'td left' }, String(u.active_sessions ?? 0)),
						E('td', { 'class': 'td left' }, fr3.formatDuration(u.session_time)),
						E('td', { 'class': 'td left' }, fr3.formatBytes(u.input_octets)),
						E('td', { 'class': 'td left' }, fr3.formatBytes(u.output_octets))
					]));
				}

				sections.push(E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Traffic by user')),
					E('div', { 'class': 'fr3-table-wrap' }, [
						E('table', { 'class': 'table fr3-table' }, rows)
					])
				]));
			}

			return E('div', {}, sections);
		}

		replaceContent(data);
		fr3.schedulePendingMessages();

		if (refreshTimer != null)
			clearInterval(refreshTimer);

		refreshTimer = setInterval(refreshTick, REFRESH_INTERVAL);

		return E('div', {}, [
			E('h2', _('Online Sessions')),
			E('div', { 'class': 'button-row' }, [
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.createHandlerFn(view, handleRefresh)
				}, [ _('Refresh') ]),
				E('button', {
					'class': 'btn cbi-button cbi-button-remove',
					'click': ui.createHandlerFn(view, handleClear)
				}, [ _('Clear statistics') ]),
				E('span', { 'class': 'cbi-section-descr', 'style': 'margin: 0;' },
					_('Auto-refreshes every 15 seconds.'))
			]),
			contentEl
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
