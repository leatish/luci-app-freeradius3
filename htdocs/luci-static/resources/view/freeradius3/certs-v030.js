'use strict';

'require view';
'require ui';
'require freeradius3.common-v030 as fr3';

return view.extend({
	load: function() {
		return fr3.certStatus().catch(function(err) {
			return { ok: false, error: fr3.rpcErrorText(err) };
		});
	},

	render: function(status) {
		const view = this;
		let st = status;

		if (st == null)
			st = { ok: false, error: _('Unknown error') };

		function handleReload(ev) {
			window.location.reload();
		}

		function handleDownloadCa(ev) {
			return fr3.certCa().then(function(res) {
				if (res == null || res.ok !== true) {
					fr3.showResultError(res, _('CA download failed'));
					return;
				}

				const blob = new Blob([ String(res.pem ?? '') ], { type: 'application/x-pem-file' });
				const url = URL.createObjectURL(blob);
				const link = document.createElement('a');

				link.href = url;
				link.download = 'freeradius-ca.pem';
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				window.setTimeout(function() {
					URL.revokeObjectURL(url);
				}, 1000);
			}).catch(function(err) {
				fr3.showTextModal(_('CA download failed'), fr3.rpcErrorText(err));
			});
		}

		function statusRow(label, value) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left' }, label),
				E('td', { 'class': 'td left' }, value)
			]);
		}

		function certificateTable(info, withKey) {
			info = info || {};

			if (!info.present)
				return E('p', {}, _('Not installed'));

			if (!info.valid) {
				let text = _('Invalid certificate');

				if (info.error)
					text += ': ' + String(info.error);

				return E('p', {}, text);
			}

			const rows = [
				statusRow(_('Subject'), info.subject || '-'),
				statusRow(_('Issuer'), info.issuer || '-'),
				statusRow(_('Valid from'), info.not_before || '-'),
				statusRow(_('Valid until'), info.not_after || '-'),
				statusRow(_('Validity'), info.expired ? _('Expired') : _('Valid')),
				statusRow(_('Fingerprint (SHA-256)'),
					E('code', { 'style': 'word-break: break-all;' }, info.fingerprint || '-')),
				statusRow(_('Subject Alternative Name'), info.san || '-')
			];

			if (withKey) {
				rows.push(statusRow(_('Private key'),
					info.key_encrypted ? _('Encrypted') : _('Not encrypted')));

				let keyText;

				if (info.key_ok === true)
					keyText = _('OK');
				else if (info.key_ok === false)
					keyText = _('Failed') + (info.key_error ? ': ' + String(info.key_error) : '');
				else
					keyText = _('Not checked');

				rows.push(statusRow(_('Key check'), keyText));
			}

			return E('table', { 'class': 'table' }, rows);
		}

		function buildStatusSection() {
			if (st.ok !== true) {
				return E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Certificate status')),
					E('div', { 'class': 'cbi-section-descr' }, _('Unable to read the certificate status.')),
					E('pre', {
						'style': 'white-space: pre-wrap; word-break: break-word; max-height: 40vh; overflow: auto;'
					}, fr3.resultToText(st)),
					E('div', { 'class': 'button-row' }, [
						E('button', {
							'class': 'btn cbi-button',
							'click': ui.createHandlerFn(view, handleReload)
						}, [ _('Refresh') ])
					])
				]);
			}

			const children = [
				E('h3', _('Certificate status')),
				E('div', { 'class': 'cbi-section-descr' },
					_('Certificates currently used by the original eap configuration.'))
			];

			if (st.eap != null && st.eap.ok !== true) {
				children.push(E('div', { 'class': 'alert-message warning' }, [
					E('h4', _('Certificate management is disabled')),
					E('p', {}, _('The original eap configuration could not be used for certificate management. Uploads are disabled until it is restored.')),
					E('pre', {
						'style': 'white-space: pre-wrap; word-break: break-word;'
					}, String(st.eap.error ?? _('Unknown error')))
				]));
			}

			const has_cert = (st.ca != null && st.ca.present) || (st.server != null && st.server.present);

			if (has_cert && !st.managed) {
				children.push(E('div', { 'class': 'alert-message warning' }, [
					E('p', {}, _('The current certificates are not managed by this plugin and may be the stock demo certificates. Upload your own CA and server certificates before using 802.1X.'))
				]));
			}

			const statusRows = [
				statusRow(_('Original eap configuration'),
					(st.eap != null && st.eap.ok) ? _('Compatible') : _('Incompatible'))
			];

			if (st.eap != null && st.eap.ok) {
				statusRows.push(statusRow(_('Private key password'),
					st.eap.password_protected ? _('Protected') : _('Not configured')));
			}

			statusRows.push(statusRow(_('Managed by this plugin'), st.managed ? _('Yes') : _('No')));
			statusRows.push(statusRow(_('CA backup'),
				(st.backup != null && st.backup.ca) ? _('Available') : _('Not available')));
			statusRows.push(statusRow(_('Server backup'),
				(st.backup != null && st.backup.server) ? _('Available') : _('Not available')));

			children.push(E('table', { 'class': 'table' }, statusRows));
			children.push(E('h4', _('CA certificate')));
			children.push(certificateTable(st.ca, false));
			children.push(E('h4', _('Server certificate and private key')));
			children.push(certificateTable(st.server, true));

			const buttons = [
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.createHandlerFn(view, handleReload)
				}, [ _('Refresh') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button',
					'disabled': (st.ca == null || !st.ca.present) || null,
					'click': ui.createHandlerFn(view, handleDownloadCa)
				}, [ _('Download CA') ])
			];

			children.push(E('div', { 'class': 'button-row' }, buttons));

			return E('div', { 'class': 'cbi-section' }, children);
		}

		function buildUploadSection() {
			let pendingReads = 0;
			let applying = false;
			let applyBtn = null;

			function updateApplyButton() {
				if (applyBtn != null)
					applyBtn.disabled = (pendingReads > 0 || applying);
			}

			function makePemField(title, description) {
				const state = {
					fileText: '',
					fileName: '',
					fileInput: null,
					textarea: null,
					nameEl: null,
					clearBtn: null
				};

				const textarea = E('textarea', {
					'class': 'cbi-input-textarea',
					'rows': 6,
					'wrap': 'off',
					'spellcheck': 'false',
					'autocomplete': 'off',
					'placeholder': _('Paste PEM text here'),
					'style': 'width: 100%; font-family: monospace;'
				});

				const nameEl = E('span', { 'style': 'margin-left: 0.5em;' }, _('No file selected'));

				const clearBtn = E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-reset',
					'disabled': true,
					'click': function() {
						fileInput.value = '';
						state.fileText = '';
						state.fileName = '';
						nameEl.textContent = _('No file selected');
						textarea.disabled = false;
						fileInput.disabled = false;
						clearBtn.disabled = true;
						updateApplyButton();
					}
				}, [ _('Clear file') ]);

				const fileInput = E('input', {
					'type': 'file',
					'accept': '.pem,.crt,.cer,.key,.txt',
					'change': function(ev) {
						const file = (ev.target.files != null && ev.target.files.length > 0)
							? ev.target.files[0]
							: null;

						if (file == null) {
							state.fileText = '';
							state.fileName = '';
							nameEl.textContent = _('No file selected');
							textarea.disabled = false;
							fileInput.disabled = false;
							clearBtn.disabled = true;
							updateApplyButton();
							return;
						}

						pendingReads++;
						fileInput.disabled = true;
						clearBtn.disabled = true;
						textarea.disabled = true;
						nameEl.textContent = _('Reading file…');
						updateApplyButton();

						const reader = new FileReader();

						reader.onload = function() {
							state.fileText = String(reader.result ?? '');
							state.fileName = file.name;
							nameEl.textContent = file.name;
							textarea.disabled = true;
							fileInput.disabled = false;
							clearBtn.disabled = false;
							pendingReads--;
							updateApplyButton();
						};

						reader.onerror = function() {
							state.fileText = '';
							state.fileName = '';
							nameEl.textContent = _('Unable to read the selected file.');
							textarea.disabled = false;
							fileInput.disabled = false;
							fileInput.value = '';
							clearBtn.disabled = true;
							pendingReads--;
							updateApplyButton();
							ui.addNotification(null,
								E('p', _('Unable to read the selected file.')),
								'error');
						};

						reader.readAsText(file);
					}
				});

				state.fileInput = fileInput;
				state.textarea = textarea;
				state.nameEl = nameEl;
				state.clearBtn = clearBtn;

				const fileRow = E('div', {}, [
					fileInput,
					nameEl,
					' ',
					clearBtn
				]);

				const pasteArea = E('details', { 'style': 'margin-top: 0.5em;' }, [
					E('summary', _('Paste PEM text instead')),
					E('div', { 'style': 'margin-top: 0.5em;' }, [ textarea ])
				]);

				const node = E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, title),
					E('div', { 'class': 'cbi-value-field' }, [
						fileRow,
						pasteArea,
						E('div', { 'class': 'cbi-value-description', 'style': 'margin-top: 0.3em;' }, description)
					])
				]);

				return {
					state: state,
					node: node
				};
			}

			function fieldValue(field) {
				const input = field.state.fileInput;

				if (input.files != null && input.files.length > 0)
					return field.state.fileText;

				return field.state.textarea.value;
			}

			const caField = makePemField(
				_('CA certificate'),
				_('PEM certificate of the CA that signs the server certificate.')
			);

			const certField = makePemField(
				_('Server certificate chain'),
				_('PEM certificate chain starting with the server certificate, followed by intermediates if any.')
			);

			const keyField = makePemField(
				_('Server private key'),
				_('PEM private key matching the server certificate. It may be encrypted.')
			);

			const passwordInput = E('input', {
				'type': 'password',
				'class': 'cbi-input-text',
				'autocomplete': 'new-password',
				'placeholder': _('Optional')
			});

			const passwordDescription = (st.eap != null && st.eap.password_protected)
				? _('The original eap configuration expects a password-protected key. Enter the password of the uploaded key if needed; it will be re-encrypted with the configured eap password.')
				: _('The original eap configuration does not configure a key password. Leave this field empty unless the uploaded key is encrypted.');

			const passwordRow = E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Private key password')),
				E('div', { 'class': 'cbi-value-field' }, [
					passwordInput,
					E('div', { 'class': 'cbi-value-description', 'style': 'margin-top: 0.3em;' }, passwordDescription)
				])
			]);

			applyBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-apply important',
				'click': ui.createHandlerFn(view, handleApply)
			}, [ _('Upload and apply') ]);

			function handleApply(ev) {
				if (applying)
					return Promise.resolve();

				if (pendingReads > 0) {
					ui.addNotification(null,
						E('p', _('Please wait for the selected files to finish loading.')),
						'info');
					return Promise.resolve();
				}

				const caText = fieldValue(caField);
				const certText = fieldValue(certField);
				const keyText = fieldValue(keyField);

				if (caText.trim() === '' || certText.trim() === '' || keyText.trim() === '') {
					ui.addNotification(null,
						E('p', _('All three PEM inputs are required.')),
						'warning');
					return Promise.resolve();
				}

				const payload = {
					ca_pem: caText,
					cert_pem: certText,
					key_pem: keyText,
					key_password: passwordInput.value
				};

				passwordInput.value = '';
				keyField.state.textarea.value = '';
				keyField.state.textarea.disabled = false;
				keyField.state.fileInput.value = '';
				keyField.state.fileInput.disabled = false;
				keyField.state.fileText = '';
				keyField.state.fileName = '';
				keyField.state.nameEl.textContent = _('No file selected');
				keyField.state.clearBtn.disabled = true;

				applying = true;
				updateApplyButton();

				return fr3.certApply(payload).then(function(res) {
					fr3.finishApplyResult(res, _('Certificate applied successfully.'));
				}).catch(function(err) {
					fr3.finishApplyResult({
						ok: false,
						error: fr3.rpcErrorText(err)
					}, _('Certificate applied successfully.'));
				});
			}

			updateApplyButton();

			return E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Upload certificate files')),
				E('div', { 'class': 'cbi-section-descr' },
					_('Select all three PEM files for each upload: the CA certificate, the server certificate chain and the matching private key. The original eap configuration is not modified.')),
				caField.node,
				certField.node,
				keyField.node,
				passwordRow,
				E('div', { 'class': 'cbi-section-descr' },
					_('The private key password is only used in memory and is not stored.')),
				E('div', { 'class': 'button-row' }, [ applyBtn ])
			]);
		}

		const content = [
			E('h2', _('802.1X / Certificates')),
			buildStatusSection()
		];

		if (st.ok === true && st.eap != null && st.eap.ok === true)
			content.push(buildUploadSection());

		fr3.schedulePendingMessages();

		return E('div', {}, content);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
