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
		const m = new form.Map('freeradius3', _('802.1X users'),
			_('Users who may authenticate via 802.1X/EAP. Passwords and reply attributes are stored in the plugin UCI configuration.'));

		const s = m.section(form.GridSection, 'user', _('Configured users'),
			_('Each user needs a unique username and a password. VLAN and Session-Timeout are optional RADIUS reply attributes.'));

		s.anonymous = true;
		s.addremove = true;
		s.sortable = true;
		s.addbtntitle = _('Add user');
		s.modaltitle = function(section_id) {
			const username = uci.get('freeradius3', section_id, 'username');

			return username ? _('User') + ': ' + username : _('User');
		};

		let o;

		o = s.option(form.Value, 'username', _('Username'));
		o.description = _('Letters, digits, dot, underscore, at sign, plus sign and hyphen only. Must be unique. Use 1-64 characters.');
		o.rmempty = false;
		o.validate = function(section_id, value) {
			const text = String(value ?? '');

			if (!/^[A-Za-z0-9][A-Za-z0-9_.@+-]{0,63}$/.test(text))
				return _('Use 1-64 letters, digits, dot, underscore, at sign, plus sign or hyphen, starting with a letter or digit.');

			if (/^default$/i.test(text))
				return _('DEFAULT is a reserved FreeRADIUS keyword and cannot be used as a username.');

			return true;
		};

		o = s.option(form.Value, 'password', _('Password'));
		o.description = _('Up to 128 characters. Stored in the plugin UCI configuration, not in the generated users file in cleartext.');
		o.password = true;
		o.rmempty = false;
		o.modalonly = true;

		o = s.option(form.Value, 'vlan', _('VLAN ID'));
		o.description = _('Optional. Assigns a dynamic VLAN through RADIUS tunnel attributes when the NAS supports it.');
		o.placeholder = '10';
		o.datatype = 'range(1,4094)';

		o = s.option(form.Value, 'session_timeout', _('Session timeout (seconds)'));
		o.description = _('Optional. Maximum session duration passed to the NAS as Session-Timeout.');
		o.placeholder = '3600';
		o.datatype = 'range(1,2147483647)';

		o = s.option(form.Flag, 'enabled', _('Enabled'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.DynamicList, 'attributes', _('Reply attributes'));
		o.description = _('Optional FreeRADIUS reply attributes. Add one line per attribute, for example Reply-Message = "Welcome".');
		o.placeholder = 'Reply-Message = "Welcome"';
		o.modalonly = true;

		return m.render().then(function(formEl) {
			fr3.schedulePendingMessages();
			return formEl;
		});
	},

	handleSaveApply: function(ev, mode) {
		return fr3.saveAndApply(this, ev);
	}
});
