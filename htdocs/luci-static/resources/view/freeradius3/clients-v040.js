'use strict';

'require view';
'require form';
'require uci';
'require freeradius3.common-v040 as fr3';

return view.extend({
	load: function() {
		return uci.load('freeradius3');
	},

	render: function() {
		const m = new form.Map('freeradius3', _('RADIUS clients'),
			_('RADIUS clients (NAS) that are allowed to send authentication and accounting requests. The built-in localhost clients are not shown here.'));

		const s = m.section(form.GridSection, 'client', _('Configured clients'),
			_('Each client needs a unique name, an IP address or network, and a shared secret.'));

		s.anonymous = true;
		s.addremove = true;
		s.sortable = true;
		s.addbtntitle = _('Add client');
		s.modaltitle = function(section_id) {
			const name = uci.get('freeradius3', section_id, 'name');

			return name ? _('Client') + ': ' + name : _('Client');
		};

		let o;

		o = s.option(form.Value, 'name', _('Name'));
		o.description = _('Letters, digits, dot, underscore and hyphen only. Must be unique. Use 1-64 characters.');
		o.rmempty = false;
		o.validate = function(section_id, value) {
			const text = String(value ?? '');

			if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(text))
				return _('Use 1-64 letters, digits, dot, underscore or hyphen, starting with a letter or digit.');

			if (/^(localhost|localhost_ipv6)$/i.test(text))
				return _('This name is reserved for a built-in client.');

			return true;
		};

		o = s.option(form.Value, 'ipaddr', _('IP address or network'));
		o.description = _('IPv4 or IPv6 address, optionally followed by a CIDR prefix (for example 192.168.1.0/24).');
		o.rmempty = false;
		o.datatype = 'ipaddr';

		o = s.option(form.Value, 'secret', _('Shared secret'));
		o.description = _('Shared with the NAS. Up to 128 characters.');
		o.password = true;
		o.rmempty = false;
		o.modalonly = true;

		o = s.option(form.Flag, 'enabled', _('Enabled'));
		o.default = '1';
		o.rmempty = false;

		return m.render().then(function(formEl) {
			fr3.schedulePendingMessages();
			return formEl;
		});
	},

	handleSaveApply: function(ev, mode) {
		return fr3.saveAndApply(this, ev);
	}
});
