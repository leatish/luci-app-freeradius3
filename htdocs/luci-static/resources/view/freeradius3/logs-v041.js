'use strict';

'require view';
'require ui';
'require freeradius3.common-v041 as fr3';

return view.extend({
	load: function() {
		return fr3.logData().catch(function(err) {
			return { ok: false, error: fr3.rpcErrorText(err) };
		});
	},

	render: function(data) {
		const view = this;
		const contentEl = E('div');

		function fetchData() {
			return fr3.logData().catch(function(err) {
				return { ok: false, error: fr3.rpcErrorText(err) };
			});
		}

		function handleRefresh(ev) {
			return fetchData().then(function(res) {
				replaceContent(res);
			});
		}

		function replaceContent(res) {
			while (contentEl.firstChild)
				contentEl.removeChild(contentEl.firstChild);

			contentEl.appendChild(renderContent(res));
		}

		function renderContent(res) {
			if (res == null || res.ok !== true) {
				return E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Service log')),
					E('div', { 'class': 'cbi-section-descr' }, _('Unable to read the log file.')),
					E('pre', {
						'style': 'white-space: pre-wrap; word-break: break-word; max-height: 40vh; overflow: auto;'
					}, fr3.resultToText(res))
				]);
			}

			const children = [
				E('div', { 'class': 'cbi-section-descr' },
					_('Log file: %s').format(res.path || '-'))
			];

			if (res.source === 'fallback') {
				children.push(E('div', { 'class': 'cbi-section-descr' },
					_('No explicit log file setting was found; using the default path.')));
			}

			if (!res.exists) {
				children.push(E('p', {}, _('The log file does not exist yet.')));
				return E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Service log')),
					...children
				]);
			}

			children.push(E('div', { 'class': 'cbi-section-descr' },
				_('Showing the last %s lines.').format(res.lines ?? 0)));

			if (res.truncated) {
				children.push(E('div', { 'class': 'alert-message warning' }, [
					E('p', {}, _('The displayed output was truncated.'))
				]));
			}

			if ((res.content ?? '') === '') {
				children.push(E('p', {}, _('The log file is empty.')));
			}
			else {
				children.push(E('pre', {
					'style': 'white-space: pre-wrap; word-break: break-word; max-height: 70vh; overflow: auto;'
				}, res.content));
			}

			return E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Service log')),
				...children
			]);
		}

		replaceContent(data);
		fr3.schedulePendingMessages();

		return E('div', {}, [
			E('h2', _('Logs')),
			E('div', { 'class': 'button-row' }, [
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.createHandlerFn(view, handleRefresh)
				}, [ _('Refresh') ])
			]),
			contentEl
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
