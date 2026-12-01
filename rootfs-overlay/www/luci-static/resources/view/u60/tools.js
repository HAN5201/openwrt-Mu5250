'use strict';
'require view';
'require dom';
'require fs';
'require poll';
'require ui';

function calcLuhnCheckDigit(imei14) {
	var sum = 0;
	for (var i = 0; i < 14; i++) {
		var d = Number(imei14.charAt(i));
		if (i % 2 === 1) {
			d *= 2;
			if (d > 9) d -= 9;
		}
		sum += d;
	}
	return String((10 - (sum % 10)) % 10);
}

function toastInfo(msg) {
	try {
		var note = ui.addNotification(null, E('p', msg), 'info');
		window.setTimeout(function() {
			if (note && note.parentNode) note.parentNode.removeChild(note);
		}, 2000);
		return note;
	} catch (e) {
		return null;
	}
}

function isValidImei(imei) {
	if (!/^\d{15}$/.test(imei)) return false;
	return calcLuhnCheckDigit(imei.slice(0, 14)) === imei.charAt(14);
}

function parseCurlCmdText(raw) {
	var s = String(raw || '').trim();
	if (!/^curl[\s\t]/i.test(s)) return null;
	s = s.replace(/\\\r?\n/g, ' ');
	var toks = [], cur = '', inSq = false, inDq = false;
	for (var i = 0; i < s.length; i++) {
		var ch = s.charAt(i);
		if (inSq) {
			if (ch === "'") inSq = false; else cur += ch;
		} else if (inDq) {
			if (ch === '\\' && i + 1 < s.length) {
				var nx = s.charAt(i + 1);
				if (nx === '"' || nx === '\\' || nx === '$') { cur += nx; i++; } else cur += ch;
			} else if (ch === '"') inDq = false;
			else cur += ch;
		} else {
			if (ch === "'") inSq = true;
			else if (ch === '"') inDq = true;
			else if (ch === '\\' && i + 1 < s.length) { cur += s.charAt(++i); }
			else if (/\s/.test(ch)) { if (cur.length) { toks.push(cur); cur = ''; } }
			else cur += ch;
		}
	}
	if (cur.length) toks.push(cur);
	var url = '', method = '', ctype = '', hdrs = [], data = [], forceGet = false;
	for (var j = 1; j < toks.length; j++) {
		var t = toks[j];
		if ((t === '-X' || t === '--request') && j + 1 < toks.length) method = toks[++j].trim().toUpperCase();
		else if ((t === '-H' || t === '--header') && j + 1 < toks.length) {
			var hv = toks[++j].trim();
			var cm = hv.match(/^content-type\s*:\s*(.+)$/i);
			if (cm) ctype = cm[1].split(';')[0].trim();
			else if (hv) hdrs.push(hv);
		} else if ((t === '-d' || t === '--data' || t === '--data-raw' || t === '--data-binary' || t === '--data-urlencode' || t === '--json') && j + 1 < toks.length) {
			if (t === '--json' && !ctype) ctype = 'application/json';
			data.push(toks[++j]);
		} else if (t === '--url' && j + 1 < toks.length) url = toks[++j].trim();
		else if (t === '-G' || t === '--get') forceGet = true;
		else if (/^https?:\/\//i.test(t) && !url) url = t.trim();
	}
	if (!url) return null;
	var body = data.join('&');
	if (forceGet && body) {
		url += (url.indexOf('?') >= 0 ? '&' : '?') + body;
		body = '';
		method = 'GET';
	}
	if (!method) method = body ? 'POST' : 'GET';
	if (!ctype) {
		var bt = body.trim();
		ctype = (bt.charAt(0) === '{' || bt.charAt(0) === '[') ? 'application/json' : (bt ? 'application/x-www-form-urlencoded' : 'application/json');
	}
	if (!/\{(text|body|title|content|code|sender|time|subtitle)\}/.test(body) &&
	    /(qyapi\.weixin\.qq\.com|oapi\.dingtalk\.com|open\.feishu\.cn|open\.larksuite\.com|sctapi\.ftqq\.com|pushplus\.plus)/i.test(url)) {
		body = '';
	}
	return { url: url, method: method === 'GET' ? 'GET' : 'POST', content_type: ctype, headers: hdrs.join('\n'), body: body };
}

function splitBarkUrlIfPasted() {
	var keyEl = document.getElementById('u60-bark-key');
	var srvEl = document.getElementById('u60-bark-server');
	if (!keyEl || !srvEl) return;
	var v = (keyEl.value || '').trim();
	var pc = parseCurlCmdText(v);
	if (pc && pc.url) v = pc.url;
	var m = v.match(/^(https?:\/\/[^\/]+)\/+([^\/\?\s]+)/);
	if (m) {
		srvEl.value = m[1];
		keyEl.value = m[2];
	}
	if (keyEl.value.trim()) {
		var chk = document.getElementById('u60-ch-bark-en');
		if (chk) chk.checked = true;
	}
}

function splitTgUrlIfPasted() {
	var tokEl = document.getElementById('u60-tg-token');
	var cidEl = document.getElementById('u60-tg-chatid');
	var apiEl = document.getElementById('u60-tg-api');
	if (!tokEl) return;
	var v = (tokEl.value || '').trim();
	var pc = parseCurlCmdText(v);
	if (pc && pc.url) {
		v = pc.url;
		if (cidEl && !cidEl.value.trim() && pc.body) {
			var bm = pc.body.match(/chat_id["'=:\s]+(-?[0-9A-Za-z_@]+)/);
			if (bm) cidEl.value = bm[1];
		}
	}
	var m = v.match(/^(https?:\/\/[^\/]+)\/+bot([0-9]+:[A-Za-z0-9_-]+)(?:\/[^?]*)?(?:\?(.*))?$/i);
	if (m) {
		if (apiEl) apiEl.value = m[1];
		tokEl.value = m[2];
		if (cidEl && !cidEl.value.trim() && m[3]) {
			var qm = m[3].match(/(?:^|&)chat_id=([^&]+)/);
			if (qm) cidEl.value = decodeURIComponent(qm[1]);
		}
	} else if (/^bot[0-9]+:/i.test(v)) {
		tokEl.value = v.slice(3);
	}
	if (tokEl.value.trim() && cidEl && cidEl.value.trim()) {
		var chk = document.getElementById('u60-ch-tg-en');
		if (chk) chk.checked = true;
	}
}

function normalizeWecomInput() {
	var el = document.getElementById('u60-wecom-url');
	if (!el) return;
	var v = (el.value || '').trim();
	var pc = parseCurlCmdText(v);
	if (pc && pc.url) v = pc.url;
	if (/^[A-Za-z0-9_-]{16,}$/.test(v)) {
		v = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=' + v;
	}
	el.value = v;
	if (v) {
		var chk = document.getElementById('u60-ch-wecom-en');
		if (chk) chk.checked = true;
	}
}

function parseWebhookCurlInput() {
	var urlEl = document.getElementById('u60-wh-url');
	var mthEl = document.getElementById('u60-wh-method');
	var ctEl  = document.getElementById('u60-wh-ctype');
	var hdrEl = document.getElementById('u60-wh-headers');
	var bdyEl = document.getElementById('u60-wh-body');
	if (!urlEl) return;
	var pc = parseCurlCmdText(urlEl.value);
	if (pc) {
		urlEl.value = pc.url;
		if (mthEl) mthEl.value = pc.method;
		if (ctEl && pc.content_type) ctEl.value = pc.content_type;
		if (hdrEl && pc.headers && !hdrEl.value.trim()) hdrEl.value = pc.headers;
		if (bdyEl && pc.body && !bdyEl.value.trim()) bdyEl.value = pc.body;
	}
	if (urlEl.value.trim()) {
		var chk = document.getElementById('u60-ch-wh-en');
		if (chk) chk.checked = true;
	}
}

function makeSmsKey(id, tm) {
	var idp = (id && String(id).length > 0) ? String(id) : '0';
	return (tm && String(tm).length > 0) ? ('sms:' + idp + ':' + tm) : ('sms:' + idp);
}

function isSmsObjRead(m, readLines) {
	if (!m) return false;
	var rset = Object.create(null);
	for (var i = 0; i < readLines.length; i++) rset[readLines[i]] = true;
	var idp = (m.id && String(m.id).length > 0) ? String(m.id) : '0';
	var kbuf = makeSmsKey(idp, m.time || '');
	if (rset[kbuf]) return true;
	if (idp !== '0' && rset['sms:' + idp]) return true;
	var ids = Array.isArray(m.ids) ? m.ids : [];
	for (var j = 0; j < ids.length; j++) {
		if (rset[makeSmsKey(ids[j], m.time || '')] || rset['sms:' + ids[j]])
			return true;
	}
	if (m.time && String(m.time).length > 0) {
		if (rset['sms_lat:' + m.time]) return true;
		if (idp === '0') {
			var suf = ':' + m.time;
			for (var k = 0; k < readLines.length; k++) {
				var rk = readLines[k];
				if (rk.indexOf('sms:') === 0 && rk.length > suf.length + 4 && rk.slice(-suf.length) === suf)
					return true;
			}
		}
	}
	return false;
}

function parseReadLines(raw) {
	if (!raw) return [];
	return String(raw).split(/\r?\n/).map(function(s) { return s.trim(); }).filter(Boolean);
}

return view.extend({
	smsCache: null,
	lastSmsReadRaw: null,
	lastSmsCount: -1,
	lastSmsLatestTime: null,

	load: function() {
		return Promise.all([
			L.resolveDefault(fs.read('/tmp/u60-state.json'), '{}'),
			L.resolveDefault(fs.exec('/usr/bin/u60-ctl', [ 'sms-list' ]), { stdout: '{}' }),
			L.resolveDefault(fs.exec('/usr/sbin/u60-bark', [ 'status' ]), { stdout: '{}' }),
			L.resolveDefault(fs.exec('/usr/bin/u60-ctl', [ 'speedtest-get' ]), { stdout: '{}' }),
			L.resolveDefault(fs.read('/data/openwrt-custom/state/sms_read.dat'), null)
		]).then(function(res) {
			var st = {}, sms = {}, bark = {}, spdt = {};
			try { st = JSON.parse(res[0] || '{}'); } catch (e) {}
			try { sms = JSON.parse((res[1] && res[1].stdout) || '{}'); } catch (e) {}
			try { bark = JSON.parse((res[2] && res[2].stdout) || '{}'); } catch (e) {}
			try { spdt = JSON.parse((res[3] && res[3].stdout) || '{}'); } catch (e) {}
			return [ st, sms, bark, spdt, res[4] ];
		});
	},

	buildBarkHistBox: function(hist) {
		if (!hist || !hist.length) {
			return E('div', { 'style': 'font-size:12px;opacity:0.68;padding:8px 0;' }, [
				'暂无推送记录。配置任一推送通道（企业微信 / Telegram / 自定义 curl 链接 / Bark）后可点击「发送测试通知」验证。'
			]);
		}
		return E('div', { 'style': 'display:flex;flex-direction:column;gap:6px;margin-top:10px;' },
			hist.slice(0, 6).map(function(h) {
				return E('div', {
					'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:8px 12px;border-radius:8px;font-size:12px;border:1px solid rgba(148,163,184,0.2);'
				}, [
					E('div', { 'style': 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
						E('span', {
							'style': 'padding:1px 7px;border-radius:999px;font-weight:700;color:#fff;background:' + (h.ok ? '#10b981' : '#ef4444')
						}, [ h.ok ? '发送成功' : ('发送失败 ' + (h.http_code || '')) ]),
						h.channel ? E('span', {
							'style': 'padding:1px 7px;border-radius:6px;font-weight:600;background:rgba(59,130,246,0.15);color:#3b82f6;'
						}, [ h.channel ]) : '',
						E('b', {}, [ h.sender || '' ]),
						h.code ? E('span', { 'style': 'color:#3b82f6;font-weight:700;' }, [ '[验证码 ' + h.code + ']' ]) : '',
						E('span', { 'style': 'opacity:0.8;' }, [ h.preview || '' ])
					]),
					E('span', { 'style': 'opacity:0.65;font-family:monospace;' }, [ h.push_time || '' ])
				]);
			})
		);
	},

	hasFormAnyChannel: function(form) {
		if (!form) return false;
		return !!(
			(form.bark_enabled && form.device_key) ||
			(form.wecom_enabled && form.wecom_webhook) ||
			(form.tg_enabled && form.tg_bot_token && form.tg_chat_id) ||
			(form.webhook_enabled && form.webhook_url)
		);
	},

	refreshBarkHist: function() {
		var self = this;
		return fs.exec('/usr/sbin/u60-bark', [ 'status' ]).then(function(res) {
			var b = {};
			try { b = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
			var el = document.getElementById('u60-bark-hist-box');
			if (el) dom.content(el, self.buildBarkHistBox(b.history || []));
			var badge = document.getElementById('u60-bark-status-badge');
			if (badge && b.config) {
				var chs = Array.isArray(b.active_channels) ? b.active_channels : [];
				var on = !!(b.config.enabled && chs.length > 0);
				badge.style.background = on ? '#10b981' : '#64748b';
				badge.textContent = on ? ('已启用 · ' + (b.channel_label || '多通道')) : (chs.length > 0 ? ('未启用 (' + (b.channel_label || '') + ')') : '未启用');
			}
			self.syncChannelDots();
		});
	},

	syncChannelDots: function() {
		var f = this.collectBarkForm(true);
		var map = {
			wecom: !!(f.wecom_enabled && f.wecom_webhook),
			tg: !!(f.tg_enabled && f.tg_bot_token && f.tg_chat_id),
			webhook: !!(f.webhook_enabled && f.webhook_url),
			bark: !!(f.bark_enabled && f.device_key)
		};
		Object.keys(map).forEach(function(k) {
			var dot = document.getElementById('u60-ch-dot-' + k);
			if (dot) dot.style.background = map[k] ? '#10b981' : 'rgba(148,163,184,0.45)';
		});
	},

	collectBarkForm: function(skipNormalize) {
		if (!skipNormalize) {
			splitBarkUrlIfPasted();
			splitTgUrlIfPasted();
			normalizeWecomInput();
			parseWebhookCurlInput();
		}
		var g = function(id) { return document.getElementById(id); };
		return {
			enabled: !!(g('u60-bark-en') && g('u60-bark-en').checked),
			bark_enabled: !!(g('u60-ch-bark-en') && g('u60-ch-bark-en').checked),
			device_key: ((g('u60-bark-key') && g('u60-bark-key').value) || '').trim(),
			server: ((g('u60-bark-server') && g('u60-bark-server').value) || 'https://api.day.app').trim(),
			level: (g('u60-bark-level') && g('u60-bark-level').value) || 'timeSensitive',
			sound: (g('u60-bark-sound') && g('u60-bark-sound').value) || '',
			group: ((g('u60-bark-group') && g('u60-bark-group').value) || 'U60Pro短信').trim(),

			wecom_enabled: !!(g('u60-ch-wecom-en') && g('u60-ch-wecom-en').checked),
			wecom_webhook: ((g('u60-wecom-url') && g('u60-wecom-url').value) || '').trim(),

			tg_enabled: !!(g('u60-ch-tg-en') && g('u60-ch-tg-en').checked),
			tg_bot_token: ((g('u60-tg-token') && g('u60-tg-token').value) || '').trim(),
			tg_chat_id: ((g('u60-tg-chatid') && g('u60-tg-chatid').value) || '').trim(),
			tg_api_base: ((g('u60-tg-api') && g('u60-tg-api').value) || 'https://api.telegram.org').trim(),

			webhook_enabled: !!(g('u60-ch-wh-en') && g('u60-ch-wh-en').checked),
			webhook_url: ((g('u60-wh-url') && g('u60-wh-url').value) || '').trim(),
			webhook_method: (g('u60-wh-method') && g('u60-wh-method').value) || 'POST',
			webhook_content_type: (g('u60-wh-ctype') && g('u60-wh-ctype').value) || 'application/json',
			webhook_headers: ((g('u60-wh-headers') && g('u60-wh-headers').value) || '').trim(),
			webhook_body: ((g('u60-wh-body') && g('u60-wh-body').value) || '').trim(),

			auto_copy_code: !!(g('u60-bark-autocopy') && g('u60-bark-autocopy').checked),
			auto_delete_pushed: !!(g('u60-bark-autodel') && g('u60-bark-autodel').checked),
			auto_read_sms: !!(g('u60-bark-autoreadsms') && g('u60-bark-autoreadsms').checked),
			auto_read_missed_call: !!(g('u60-bark-autoreadmc') && g('u60-bark-autoreadmc').checked)
		};
	},

	syncSmsHeaderUi: function(smsObj) {
		var msgs = (smsObj && smsObj.messages) || [];
		var unread = 0;
		for (var i = 0; i < msgs.length; i++) {
			if (!msgs[i].read) unread++;
		}
		var badge = document.getElementById('u60-sms-unread-badge');
		if (badge) {
			if (unread > 0) {
				badge.style.background = '#ef4444';
				badge.style.color = '#ffffff';
				badge.style.border = 'none';
				badge.textContent = unread + ' 条未读';
			} else if (msgs.length > 0) {
				badge.style.background = 'rgba(16,185,129,0.14)';
				badge.style.color = '#10b981';
				badge.style.border = '1px solid rgba(16,185,129,0.32)';
				badge.textContent = '共 ' + msgs.length + ' 条 · 全部已读';
			} else {
				badge.style.background = 'rgba(148,163,184,0.18)';
				badge.style.color = 'inherit';
				badge.style.border = 'none';
				badge.textContent = '0 条';
			}
		}
		var readAllBtn = document.getElementById('u60-sms-readall-btn');
		if (readAllBtn) {
			readAllBtn.style.display = unread > 0 ? '' : 'none';
		}
	},

	setSmsReadState: function(msg, markRead, silent) {
		var self = this;
		if (!msg) return Promise.resolve();
		var key = msg.key || makeSmsKey(msg.id, msg.time);
		var subcmd = markRead ? 'sms-read' : 'sms-unread';
		return fs.exec('/usr/bin/u60-ctl', [ subcmd, key ]).then(function(res) {
			var j = {};
			try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
			if (j && Array.isArray(j.messages)) {
				self.smsCache = j;
			} else if (self.smsCache && Array.isArray(self.smsCache.messages)) {
				self.smsCache.messages.forEach(function(it) {
					if ((it.key || makeSmsKey(it.id, it.time)) === key) it.read = !!markRead;
				});
			}
			var box = document.getElementById('u60-sms-list-box');
			if (box && self.smsCache) dom.content(box, self.buildSmsBox(self.smsCache));
			if (self.smsCache) self.syncSmsHeaderUi(self.smsCache);
			if (!silent) {
				toastInfo(markRead ? '已标为已读（已同步至机身小屏幕）' : '已标为未读（已同步至机身小屏幕）');
			}
		});
	},

	buildSmsBox: function(smsObj) {
		var self = this;
		var msgs = (smsObj && smsObj.messages) || [];
		var wrap = E('div', { 'style': 'display:flex;flex-direction:column;gap:10px;' });

		if (msgs.length === 0) {
			wrap.appendChild(E('div', { 'style': 'padding:18px;text-align:center;opacity:0.7;border:1px dashed rgba(148,163,184,0.3);border-radius:10px;' }, [
				'收件箱暂无短信（支持 GSM 7-bit / UCS-2 中文长短信自动拼接与验证码提取）'
			]));
			return wrap;
		}

		msgs.forEach(function(msg) {
			var idsCsv = (msg.ids || [ msg.id ]).join(',');
			var unread = !msg.read;
			var cardStyle = unread
				? 'padding:12px 16px;border-radius:10px;border:1px solid rgba(59,130,246,0.38);border-left:4px solid #3b82f6;background:rgba(59,130,246,0.06);display:flex;flex-direction:column;gap:6px;cursor:pointer;transition:background 0.15s ease;'
				: 'padding:12px 16px;border-radius:10px;border:1px solid rgba(148,163,184,0.25);background:rgba(148,163,184,0.04);display:flex;flex-direction:column;gap:6px;';

			wrap.appendChild(E('div', {
				'style': cardStyle,
				'click': function(ev) {
					if (!unread) return;
					if (ev.target && ev.target.closest && ev.target.closest('button')) return;
					var sel = window.getSelection ? String(window.getSelection()) : '';
					if (sel && sel.length > 0) return;
					self.setSmsReadState(msg, true, true);
				}
			}, [
				E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;' }, [
					E('div', { 'style': 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
						unread ? E('span', {
							'style': 'display:inline-block;width:8px;height:8px;border-radius:50%;background:#2563eb;flex-shrink:0;'
						}) : '',
						E('b', { 'style': 'font-size:14px;' + (unread ? '' : 'opacity:0.88;') }, [ msg.sender || '未知号码' ]),
						E('span', {
							'style': 'padding:1px 8px;border-radius:999px;font-size:11px;font-weight:700;' +
								(unread ? 'background:#2563eb;color:#ffffff;' : 'background:rgba(148,163,184,0.18);opacity:0.72;')
						}, [ unread ? '未读' : '已读' ]),
						E('span', { 'style': 'font-size:12px;opacity:0.68;' }, [ msg.time || '' ]),
						msg.code ? E('button', {
							'class': 'cbi-button cbi-button-action',
							'style': 'padding:1px 9px;font-size:12px;',
							'click': function(ev) {
								ev.stopPropagation();
								if (navigator.clipboard) navigator.clipboard.writeText(msg.code);
								toastInfo('已复制验证码：' + msg.code);
								if (unread) self.setSmsReadState(msg, true, true);
							}
						}, [ '复制验证码 ' + msg.code ]) : ''
					]),
					E('div', { 'style': 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;' }, [
						E('button', {
							'class': 'cbi-button',
							'style': 'padding:2px 10px;font-size:12px;',
							'click': function(ev) {
								ev.stopPropagation();
								return self.setSmsReadState(msg, unread, false);
							}
						}, [ unread ? '标为已读' : '标为未读' ]),
						E('button', {
							'class': 'cbi-button',
							'style': 'padding:2px 10px;font-size:12px;',
							'click': function(ev) {
								ev.stopPropagation();
								return fs.exec('/usr/sbin/u60-bark', [ 'push-msg', JSON.stringify({
									sender: msg.sender || '',
									time: msg.time || '',
									text: msg.text || '',
									code: msg.code || ''
								}) ]).then(function(res) {
									var j = {};
									try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
									if (j.ok) {
										toastInfo('已推送该条短信 (' + (j.channel || '消息推送') + ')');
										self.refreshBarkHist();
									} else {
										ui.addNotification(null, E('p', '消息推送失败：' + (j.error || j.message || '请先配置并启用推送通道')), 'warning');
									}
								});
							}
						}, [ '手动推送' ]),
						E('button', {
							'class': 'cbi-button cbi-button-remove',
							'style': 'padding:2px 10px;font-size:12px;',
							'click': function(ev) {
								ev.stopPropagation();
								return fs.exec('/usr/bin/u60-ctl', [ 'sms-delete', idsCsv ]).then(function() {
									return self.refreshSms();
								});
							}
						}, [ '删除' ])
					])
				]),
				E('div', { 'style': 'font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-word;' + (unread ? '' : 'opacity:0.86;') }, [ msg.text || '' ])
			]));
		});
		return wrap;
	},

	refreshSms: function() {
		var self = this;
		return Promise.all([
			fs.exec('/usr/bin/u60-ctl', [ 'sms-list' ]),
			L.resolveDefault(fs.read('/data/openwrt-custom/state/sms_read.dat'), null)
		]).then(function(res) {
			var sms = {};
			try { sms = JSON.parse((res[0] && res[0].stdout) || '{}'); } catch (e) {}
			self.smsCache = sms;
			self.lastSmsReadRaw = res[1] || '';
			var box = document.getElementById('u60-sms-list-box');
			if (box) dom.content(box, self.buildSmsBox(sms));
			self.syncSmsHeaderUi(sms);
		});
	},

	render: function(loaded) {
		var self = this;
		var st = loaded[0] || {};
		var smsObj = loaded[1] || {};
		var barkObj = loaded[2] || {};
		var spdtObj = loaded[3] || {};
		var initReadRaw = loaded[4] || '';
		var bcfg = barkObj.config || {};
		var bhist = barkObj.history || [];
		var m = st.modem || {};

		this.smsCache = smsObj;
		this.lastSmsReadRaw = initReadRaw;
		this.lastSmsCount = Number(m.sms_count || 0);
		this.lastSmsLatestTime = st.sms_latest_time || '';

		var root = E('div', { 'class': 'cbi-map', 'style': 'display:flex;flex-direction:column;gap:18px;' }, [
			E('h2', {}, [ '短信管理 · 消息推送 · 测速源 · 设备识别码 · AT 终端' ])
		]);

		// 1. Multi-Channel Automatic SMS & Call Push Notification Card
		var initChs = Array.isArray(barkObj.active_channels) ? barkObj.active_channels : [];
		var initChLbl = barkObj.channel_label || '未配置';
		var barkActive = !!(bcfg.enabled && initChs.length > 0);
		var initTab = 'wecom';
		if (bcfg.wecom_enabled && bcfg.wecom_webhook) initTab = 'wecom';
		else if (bcfg.tg_enabled && bcfg.tg_bot_token) initTab = 'tg';
		else if (bcfg.webhook_enabled && bcfg.webhook_url) initTab = 'webhook';
		else if (bcfg.device_key) initTab = 'bark';

		var switchChanTab = function(tabKey) {
			['wecom', 'tg', 'webhook', 'bark'].forEach(function(k) {
				var btn = document.getElementById('u60-ch-tab-' + k);
				var pane = document.getElementById('u60-ch-pane-' + k);
				if (btn) {
					var act = (k === tabKey);
					btn.style.background = act ? '#2563eb' : 'rgba(148,163,184,0.12)';
					btn.style.color = act ? '#ffffff' : 'inherit';
					btn.style.borderColor = act ? '#2563eb' : 'rgba(148,163,184,0.28)';
				}
				if (pane) pane.style.display = (k === tabKey) ? 'block' : 'none';
			});
		};

		var runSingleChanTest = function(chKey, chTitle) {
			var form = self.collectBarkForm();
			if (chKey === 'wecom' && !form.wecom_webhook) {
				ui.addNotification(null, E('p', '请先填写企业微信群机器人 Webhook 地址或 Key'), 'warning');
				return;
			}
			if (chKey === 'tg' && (!form.tg_bot_token || !form.tg_chat_id)) {
				ui.addNotification(null, E('p', '请先填写完整的 Telegram Bot Token 与 Chat ID'), 'warning');
				return;
			}
			if (chKey === 'webhook' && !form.webhook_url) {
				ui.addNotification(null, E('p', '请先填写 Webhook 请求地址或粘贴 curl 命令'), 'warning');
				return;
			}
			if (chKey === 'bark' && !form.device_key) {
				ui.addNotification(null, E('p', '请先填写 Bark Device Key 或完整推送链接'), 'warning');
				return;
			}
			form.test_channel = chKey;
			return fs.exec('/usr/sbin/u60-bark', [ 'test', JSON.stringify(form) ]).then(function(res) {
				var j = {};
				try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
				self.refreshBarkHist();
				if (j.ok) toastInfo(chTitle + ' 测试通知发送成功');
				else ui.addNotification(null, E('p', chTitle + ' 测试失败：' + (j.message || j.error || res.stdout || '')), 'danger');
			});
		};

		var makeChanTabBtn = function(key, label, isReady) {
			var act = (key === initTab);
			return E('button', {
				'id': 'u60-ch-tab-' + key,
				'type': 'button',
				'style': 'display:inline-flex;align-items:center;gap:7px;padding:6px 14px;border-radius:999px;font-size:12.5px;font-weight:700;cursor:pointer;border:1px solid ' + (act ? '#2563eb' : 'rgba(148,163,184,0.28)') + ';background:' + (act ? '#2563eb' : 'rgba(148,163,184,0.12)') + ';color:' + (act ? '#ffffff' : 'inherit') + ';',
				'click': function() { switchChanTab(key); }
			}, [
				E('span', {
					'id': 'u60-ch-dot-' + key,
					'style': 'width:8px;height:8px;border-radius:50%;display:inline-block;background:' + (isReady ? '#10b981' : 'rgba(148,163,184,0.45)') + ';'
				}),
				label
			]);
		};

		var barkSec = E('div', {
			'class': 'cbi-section',
			'style': 'padding:18px;border-radius:12px;border:1px solid ' + (barkActive ? 'rgba(16,185,129,0.4)' : 'rgba(148,163,184,0.25)') + ';'
		}, [
			E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;' }, [
				E('div', { 'style': 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' }, [
					E('h3', { 'style': 'margin:0;' }, [ '1. 多通道消息实时推送 (企业微信 · Telegram · Webhook · Bark)' ]),
					E('span', {
						'id': 'u60-bark-status-badge',
						'style': 'padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;color:#fff;background:' + (barkActive ? '#10b981' : '#64748b')
					}, [ barkActive ? ('已启用 · ' + initChLbl) : (initChs.length > 0 ? ('未启用 (' + initChLbl + ')') : '未启用') ])
				]),
				E('label', { 'style': 'display:inline-flex;align-items:center;gap:8px;font-weight:700;cursor:pointer;' }, [
					E('input', {
						'id': 'u60-bark-en',
						'type': 'checkbox',
						'checked': bcfg.enabled ? '' : null,
						'change': function(ev) {
							var form = self.collectBarkForm();
							if (form.enabled && !self.hasFormAnyChannel(form)) {
								ev.target.checked = false;
								ui.addNotification(null, E('p', '启用自动推送前，请先在下方至少勾选并填写一个推送通道（企业微信 / Telegram / Webhook / Bark）'), 'warning');
								return;
							}
							return fs.exec('/usr/sbin/u60-bark', [ 'set', JSON.stringify(form) ]).then(function(res) {
								var j = {};
								try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
								self.refreshBarkHist();
								if (j.ok) toastInfo(form.enabled ? ('已启用消息自动推送 (' + (j.channel_label || '') + ')') : '已关闭消息自动推送');
							});
						}
					}),
					'启用自动消息推送总开关'
				])
			]),
			E('p', { 'style': 'font-size:13px;opacity:0.8;margin-top:0;margin-bottom:12px;' }, [
				'支持同时启用一个或多个推送通道；所有接口均通过本机 ',
				E('code', {}, [ 'curl' ]),
				' 发起，支持直接粘贴官方示例 ',
				E('code', {}, [ 'curl ...' ]),
				' 命令自动识别提取地址与参数。长短信自动拼接完整后推送，验证码自动提取。'
			]),

			// Channel selector pill bar
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;' }, [
				makeChanTabBtn('wecom', '企业微信机器人', !!(bcfg.wecom_enabled && bcfg.wecom_webhook)),
				makeChanTabBtn('tg', 'Telegram (TG)', !!(bcfg.tg_enabled && bcfg.tg_bot_token && bcfg.tg_chat_id)),
				makeChanTabBtn('webhook', '自定义 curl / 钉钉 / 飞书', !!(bcfg.webhook_enabled && bcfg.webhook_url)),
				makeChanTabBtn('bark', 'iOS Bark', !!(bcfg.bark_enabled !== false && bcfg.device_key))
			]),

			// Pane 1: Enterprise WeChat (WeCom)
			E('div', {
				'id': 'u60-ch-pane-wecom',
				'style': 'display:' + (initTab === 'wecom' ? 'block' : 'none') + ';padding:14px;border-radius:10px;border:1px solid rgba(148,163,184,0.22);background:rgba(148,163,184,0.05);'
			}, [
				E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;' }, [
					E('label', { 'style': 'display:inline-flex;align-items:center;gap:7px;font-weight:700;cursor:pointer;' }, [
						E('input', {
							'id': 'u60-ch-wecom-en',
							'type': 'checkbox',
							'checked': bcfg.wecom_enabled ? '' : null,
							'change': function() { self.syncChannelDots(); }
						}),
						'启用企业微信群机器人推送（同时支持个人微信插件接收）'
					]),
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button',
						'style': 'padding:2px 12px;font-size:12px;',
						'click': function() { runSingleChanTest('wecom', '企业微信'); }
					}, [ '单独测试企业微信' ])
				]),
				E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ '企业微信 Webhook 地址或 Key（支持直接粘贴完整链接、Key 或官方 curl 示例命令）' ]),
				E('input', {
					'id': 'u60-wecom-url',
					'type': 'text',
					'class': 'cbi-input-text',
					'style': 'width:100%;font-family:monospace;',
					'placeholder': 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
					'value': bcfg.wecom_webhook || '',
					'blur': function() { normalizeWecomInput(); self.syncChannelDots(); }
				})
			]),

			// Pane 2: Telegram Bot (TG)
			E('div', {
				'id': 'u60-ch-pane-tg',
				'style': 'display:' + (initTab === 'tg' ? 'block' : 'none') + ';padding:14px;border-radius:10px;border:1px solid rgba(148,163,184,0.22);background:rgba(148,163,184,0.05);'
			}, [
				E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;' }, [
					E('label', { 'style': 'display:inline-flex;align-items:center;gap:7px;font-weight:700;cursor:pointer;' }, [
						E('input', {
							'id': 'u60-ch-tg-en',
							'type': 'checkbox',
							'checked': bcfg.tg_enabled ? '' : null,
							'change': function() { self.syncChannelDots(); }
						}),
						'启用 Telegram 机器人推送（验证码支持在 TG 内一键点按复制）'
					]),
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button',
						'style': 'padding:2px 12px;font-size:12px;',
						'click': function() { runSingleChanTest('tg', 'Telegram'); }
					}, [ '单独测试 TG' ])
				]),
				E('div', { 'style': 'display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:12px;' }, [
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ 'Bot Token（@BotFather 获取，或粘贴完整链接）' ]),
						E('input', {
							'id': 'u60-tg-token',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ',
							'value': bcfg.tg_bot_token || '',
							'blur': function() { splitTgUrlIfPasted(); self.syncChannelDots(); }
						})
					]),
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ 'Chat ID（个人 ID 或群组 -100...，多个逗号分隔）' ]),
						E('input', {
							'id': 'u60-tg-chatid',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': '例如 123456789 或 -1001234567890',
							'value': bcfg.tg_chat_id || '',
							'blur': function() { splitTgUrlIfPasted(); self.syncChannelDots(); }
						})
					]),
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ 'API 接口域名（默认官方，亦支持自建反代）' ]),
						E('input', {
							'id': 'u60-tg-api',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': 'https://api.telegram.org',
							'value': bcfg.tg_api_base || 'https://api.telegram.org'
						})
					])
				])
			]),

			// Pane 3: Custom curl / Webhook (DingTalk, Feishu, ServerChan, PushPlus, Generic)
			E('div', {
				'id': 'u60-ch-pane-webhook',
				'style': 'display:' + (initTab === 'webhook' ? 'block' : 'none') + ';padding:14px;border-radius:10px;border:1px solid rgba(148,163,184,0.22);background:rgba(148,163,184,0.05);'
			}, [
				E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;' }, [
					E('label', { 'style': 'display:inline-flex;align-items:center;gap:7px;font-weight:700;cursor:pointer;' }, [
						E('input', {
							'id': 'u60-ch-wh-en',
							'type': 'checkbox',
							'checked': bcfg.webhook_enabled ? '' : null,
							'change': function() { self.syncChannelDots(); }
						}),
						'启用自定义 Webhook / 通用 curl 链接推送（原生兼容钉钉、飞书、Server酱、PushPlus、Gotify 等）'
					]),
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button',
						'style': 'padding:2px 12px;font-size:12px;',
						'click': function() { runSingleChanTest('webhook', '自定义 Webhook'); }
					}, [ '单独测试此接口' ])
				]),
				E('div', { 'style': 'display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:12px;margin-bottom:10px;' }, [
					E('div', { 'style': 'grid-column:1 / -1;' }, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ '请求 URL（支持直接粘贴完整 curl 命令自动解析；GET 链接内支持 {text} {title} {body} {code} {sender} {time}）' ]),
						E('input', {
							'id': 'u60-wh-url',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': '例如 https://open.feishu.cn/open-apis/bot/v2/hook/... 或粘贴 curl -X POST \'https://...\' -d \'...\'',
							'value': bcfg.webhook_url || '',
							'blur': function() { parseWebhookCurlInput(); self.syncChannelDots(); }
						})
					]),
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ '请求方法与 Content-Type' ]),
						E('div', { 'style': 'display:flex;gap:8px;' }, [
							E('select', { 'id': 'u60-wh-method', 'class': 'cbi-input-select', 'style': 'width:95px;' }, [
								E('option', { 'value': 'POST', 'selected': (!bcfg.webhook_method || bcfg.webhook_method === 'POST') ? '' : null }, [ 'POST' ]),
								E('option', { 'value': 'GET', 'selected': bcfg.webhook_method === 'GET' ? '' : null }, [ 'GET' ])
							]),
							E('select', { 'id': 'u60-wh-ctype', 'class': 'cbi-input-select', 'style': 'flex:1;' }, [
								E('option', { 'value': 'application/json', 'selected': (!bcfg.webhook_content_type || bcfg.webhook_content_type === 'application/json') ? '' : null }, [ 'application/json' ]),
								E('option', { 'value': 'application/x-www-form-urlencoded', 'selected': bcfg.webhook_content_type === 'application/x-www-form-urlencoded' ? '' : null }, [ 'form-urlencoded' ]),
								E('option', { 'value': 'text/plain', 'selected': bcfg.webhook_content_type === 'text/plain' ? '' : null }, [ 'text/plain' ])
							])
						])
					]),
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ '自定义请求头（可选，如 Authorization: Bearer xxx）' ]),
						E('input', {
							'id': 'u60-wh-headers',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': 'Authorization: Bearer your_token',
							'value': bcfg.webhook_headers || ''
						})
					]),
					E('div', { 'style': 'grid-column:1 / -1;' }, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ '自定义请求体模板（留空则自动识别钉钉/飞书/企微/Server酱/PushPlus/标准 JSON；支持 {text} {title} {body} {code} {sender} {time}）' ]),
						E('input', {
							'id': 'u60-wh-body',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': '留空即可自动适配；自定义示例：{"msg_type":"text","content":{"text":"{text}"}}',
							'value': bcfg.webhook_body || ''
						})
					])
				])
			]),

			// Pane 4: iOS Bark
			E('div', {
				'id': 'u60-ch-pane-bark',
				'style': 'display:' + (initTab === 'bark' ? 'block' : 'none') + ';padding:14px;border-radius:10px;border:1px solid rgba(148,163,184,0.22);background:rgba(148,163,184,0.05);'
			}, [
				E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;' }, [
					E('label', { 'style': 'display:inline-flex;align-items:center;gap:7px;font-weight:700;cursor:pointer;' }, [
						E('input', {
							'id': 'u60-ch-bark-en',
							'type': 'checkbox',
							'checked': (bcfg.bark_enabled !== false) ? '' : null,
							'change': function() { self.syncChannelDots(); }
						}),
						'启用 iOS Bark 原生通知推送'
					]),
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button',
						'style': 'padding:2px 12px;font-size:12px;',
						'click': function() { runSingleChanTest('bark', 'iOS Bark'); }
					}, [ '单独测试 Bark' ])
				]),
				E('div', { 'style': 'display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:12px;' }, [
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ 'Bark Device Key（多设备以逗号分隔）' ]),
						E('input', {
							'id': 'u60-bark-key',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': '例如 AbCdEfGh123456 或 https://api.day.app/AbCd...',
							'value': bcfg.device_key || '',
							'blur': function() { splitBarkUrlIfPasted(); self.syncChannelDots(); }
						})
					]),
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ 'Bark 服务器地址' ]),
						E('input', {
							'id': 'u60-bark-server',
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;font-family:monospace;',
							'placeholder': 'https://api.day.app',
							'value': bcfg.server || 'https://api.day.app'
						})
					]),
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ '通知提醒级别' ]),
						E('select', { 'id': 'u60-bark-level', 'class': 'cbi-input-select', 'style': 'width:100%;' }, [
							E('option', { 'value': 'timeSensitive', 'selected': (!bcfg.level || bcfg.level === 'timeSensitive') ? '' : null }, [ '时效性通知 (Time Sensitive)' ]),
							E('option', { 'value': 'active', 'selected': bcfg.level === 'active' ? '' : null }, [ '默认通知 (Active)' ]),
							E('option', { 'value': 'critical', 'selected': bcfg.level === 'critical' ? '' : null }, [ '重要提醒 (Critical)' ]),
							E('option', { 'value': 'passive', 'selected': bcfg.level === 'passive' ? '' : null }, [ '静默通知 (Passive)' ])
						])
					]),
					E('div', {}, [
						E('label', { 'style': 'display:block;font-size:12px;font-weight:600;margin-bottom:4px;' }, [ '通知提示音与分组标识' ]),
						E('div', { 'style': 'display:flex;gap:8px;' }, [
							E('select', { 'id': 'u60-bark-sound', 'class': 'cbi-input-select', 'style': 'flex:1;' }, [
								E('option', { 'value': '', 'selected': !bcfg.sound ? '' : null }, [ '默认提示音' ]),
								E('option', { 'value': 'bell', 'selected': bcfg.sound === 'bell' ? '' : null }, [ 'Bell' ]),
								E('option', { 'value': 'glass', 'selected': bcfg.sound === 'glass' ? '' : null }, [ 'Glass' ]),
								E('option', { 'value': 'calypso', 'selected': bcfg.sound === 'calypso' ? '' : null }, [ 'Calypso' ]),
								E('option', { 'value': 'telegraph', 'selected': bcfg.sound === 'telegraph' ? '' : null }, [ 'Telegraph' ]),
								E('option', { 'value': 'silence', 'selected': bcfg.sound === 'silence' ? '' : null }, [ '静音' ])
							]),
							E('input', {
								'id': 'u60-bark-group',
								'type': 'text',
								'class': 'cbi-input-text',
								'style': 'width:125px;',
								'placeholder': '分组名称',
								'value': bcfg.group || 'U60Pro短信'
							})
						])
					])
				])
			]),

			E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-top:14px;' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:16px;' }, [
					E('label', { 'style': 'font-size:12.5px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;' }, [
						E('input', { 'id': 'u60-bark-autocopy', 'type': 'checkbox', 'checked': bcfg.auto_copy_code !== false ? '' : null }),
						'自动识别提取验证码（Bark 自动复制 / TG 一键复制）'
					]),
					E('label', { 'style': 'font-size:12.5px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;' }, [
						E('input', { 'id': 'u60-bark-autoreadsms', 'type': 'checkbox', 'checked': bcfg.auto_read_sms ? '' : null }),
						'短信转发成功后本机自动标为已读'
					]),
					E('label', { 'style': 'font-size:12.5px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;' }, [
						E('input', { 'id': 'u60-bark-autoreadmc', 'type': 'checkbox', 'checked': bcfg.auto_read_missed_call ? '' : null }),
						'未接来电转发成功后本机不再提示未读'
					]),
					E('label', { 'style': 'font-size:12.5px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;' }, [
						E('input', { 'id': 'u60-bark-autodel', 'type': 'checkbox', 'checked': bcfg.auto_delete_pushed ? '' : null }),
						'转发成功后自动清理 SIM 卡原短信'
					])
				]),
				E('div', { 'style': 'display:flex;gap:10px;' }, [
					E('button', {
						'class': 'btn cbi-button cbi-button-action',
						'click': function() {
							var form = self.collectBarkForm();
							if (!self.hasFormAnyChannel(form)) {
								ui.addNotification(null, E('p', '请先勾选并填写至少一个推送通道（企业微信 / Telegram / Webhook / Bark）'), 'warning');
								return;
							}
							return fs.exec('/usr/sbin/u60-bark', [ 'test', JSON.stringify(form) ]).then(function(res) {
								var j = {};
								try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
								self.refreshBarkHist();
								if (j.ok) {
									toastInfo('测试通知已发送 (' + (j.channel || 'OK') + ')');
								} else {
									ui.addNotification(null, E('p', '测试通知发送失败：' + (j.message || j.error || res.stdout || '')), 'danger');
								}
							});
						}
					}, [ '发送测试通知' ]),
					E('button', {
						'class': 'btn cbi-button cbi-button-save',
						'click': function() {
							var form = self.collectBarkForm();
							if (form.enabled && !self.hasFormAnyChannel(form)) {
								ui.addNotification(null, E('p', '启用自动转发前，请先勾选并填写至少一个推送通道'), 'warning');
								return;
							}
							return fs.exec('/usr/sbin/u60-bark', [ 'set', JSON.stringify(form) ]).then(function(res) {
								var j = {};
								try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
								self.refreshBarkHist();
								if (j.ok) {
									toastInfo(form.enabled ? ('消息推送配置已保存并启用 (' + (j.channel_label || '') + ')') : '消息推送配置已保存');
								} else {
									ui.addNotification(null, E('p', '保存失败：' + (j.error || res.stdout || '')), 'danger');
								}
							});
						}
					}, [ '保存推送配置' ])
				])
			]),
			E('div', { 'id': 'u60-bark-hist-box' }, [ this.buildBarkHistBox(bhist) ])
		]);
		root.appendChild(barkSec);

		// 2. SMS Management Card
		var initMsgs = (smsObj && smsObj.messages) || [];
		var initUnread = 0;
		for (var si = 0; si < initMsgs.length; si++) {
			if (!initMsgs[si].read) initUnread++;
		}
		var initBadgeStyle = (initUnread > 0)
			? 'padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;background:#ef4444;color:#ffffff;'
			: (initMsgs.length > 0
				? 'padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;background:rgba(16,185,129,0.14);color:#10b981;border:1px solid rgba(16,185,129,0.32);'
				: 'padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;background:rgba(148,163,184,0.18);');
		var initBadgeText = (initUnread > 0)
			? (initUnread + ' 条未读')
			: (initMsgs.length > 0 ? ('共 ' + initMsgs.length + ' 条 · 全部已读') : '0 条');

		var smsSec = E('div', { 'class': 'cbi-section', 'style': 'padding:18px;' }, [
			E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;' }, [
				E('div', { 'style': 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' }, [
					E('h3', { 'style': 'margin:0;' }, [ '2. 短信收发管理' ]),
					E('span', {
						'id': 'u60-sms-unread-badge',
						'style': initBadgeStyle
					}, [ initBadgeText ])
				]),
				E('div', { 'style': 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;' }, [
					E('button', {
						'id': 'u60-sms-readall-btn',
						'class': 'cbi-button cbi-button-apply',
						'style': initUnread > 0 ? '' : 'display:none;',
						'click': function() {
							return fs.exec('/usr/bin/u60-ctl', [ 'sms-read', 'all' ]).then(function(res) {
								var j = {};
								try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
								if (j && Array.isArray(j.messages)) {
									self.smsCache = j;
									var box = document.getElementById('u60-sms-list-box');
									if (box) dom.content(box, self.buildSmsBox(j));
									self.syncSmsHeaderUi(j);
								} else {
									self.refreshSms();
								}
								toastInfo('已将全部短信标为已读（机身屏幕已同步）');
							});
						}
					}, [ '全部标为已读' ]),
					E('button', {
						'class': 'cbi-button',
						'click': function() { return self.refreshSms(); }
					}, [ '刷新收件箱' ])
				])
			]),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;' }, [
				E('input', {
					'id': 'u60-sms-to',
					'type': 'text',
					'class': 'cbi-input-text',
					'style': 'width:180px;',
					'placeholder': '收件号码（如 10086）'
				}),
				E('input', {
					'id': 'u60-sms-body',
					'type': 'text',
					'class': 'cbi-input-text',
					'style': 'flex:1;min-width:220px;',
					'placeholder': '输入短信内容（支持中英文）'
				}),
				E('button', {
					'class': 'cbi-button cbi-button-action',
					'click': function() {
						var num = document.getElementById('u60-sms-to').value.trim();
						var body = document.getElementById('u60-sms-body').value.trim();
						if (!num || !body) {
							ui.addNotification(null, E('p', '请填写收件号码与短信内容'), 'warning');
							return;
						}
						return fs.exec('/usr/bin/u60-ctl', [ 'sms-send', num, body ]).then(function(res) {
							var j = {};
							try { j = JSON.parse(res.stdout || '{}'); } catch (e) {}
							if (j.ok) {
								document.getElementById('u60-sms-body').value = '';
								toastInfo('短信已发送至 ' + num);
							} else {
								ui.addNotification(null, E('p', '发送失败：' + (j.output || j.error || res.stdout || '')), 'warning');
							}
						});
					}
				}, [ '发送短信' ])
			]),
			E('div', { 'id': 'u60-sms-list-box' }, [ this.buildSmsBox(smsObj) ])
		]);
		root.appendChild(smsSec);

		// 3. IMEI Configuration Card
		var imeiSec = E('div', { 'class': 'cbi-section', 'style': 'padding:18px;' }, [
			E('h3', { 'style': 'margin-top:0;' }, [ '3. 设备识别码配置 (IMEI)' ]),
			E('p', { 'style': 'font-size:13px;opacity:0.8;' }, [
				'当前设备 IMEI：', E('b', { 'style': 'font-family:monospace;font-size:14px;' }, [ m.imei || '--' ]),
				'　|　出厂备份 IMEI：', E('b', { 'style': 'font-family:monospace;font-size:14px;color:#10b981;' }, [ m.original_imei || m.imei || '--' ]),
				'（写入 NV 后需重启系统以重新注册生效）'
			]),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px;' }, [
				E('input', {
					'id': 'u60-imei-input',
					'type': 'text',
					'maxlength': '15',
					'class': 'cbi-input-text',
					'style': 'width:240px;font-family:monospace;',
					'placeholder': '输入 14 位（自动计算校验位）或 15 位 IMEI',
					'value': m.imei || ''
				}),
				E('button', {
					'class': 'cbi-button',
					'click': function() {
						var inp = document.getElementById('u60-imei-input');
						var v = (inp.value || '').replace(/\D/g, '');
						if (v.length === 14) {
							inp.value = v + calcLuhnCheckDigit(v);
							toastInfo('已补全第 15 位 Luhn 校验位：' + inp.value);
						} else {
							var base = '86824507';
							for (var i = 0; i < 6; i++) base += String(Math.floor(Math.random() * 10));
							inp.value = base + calcLuhnCheckDigit(base);
						}
					}
				}, [ '随机生成 / 计算校验位' ]),
				E('button', {
					'class': 'cbi-button cbi-button-save',
					'click': function() {
						var raw = (document.getElementById('u60-imei-input').value || '').replace(/\D/g, '');
						if (raw.length === 14) raw += calcLuhnCheckDigit(raw);
						if (!isValidImei(raw)) {
							ui.addNotification(null, E('p', 'IMEI 长度或第 15 位 Luhn 校验位无效，请检查后重试'), 'warning');
							return;
						}
						ui.showModal('确认写入新 IMEI？', [
							E('p', {}, [ '即将通过 QMI NV 接口写入新 IMEI：', E('b', {}, [ raw ]), '。写入完成后重启设备生效。' ]),
							E('div', { 'class': 'right', 'style': 'display:flex;justify-content:flex-end;gap:8px;' }, [
								E('button', { 'class': 'btn', 'click': ui.hideModal }, [ '取消' ]),
								E('button', {
									'class': 'btn cbi-button-action important',
									'click': function() {
										ui.hideModal();
										return fs.exec('/usr/bin/u60-ctl', [ 'set-imei', raw ]).then(function(res) {
											var j = {};
											try { j = JSON.parse(res.stdout || '{}'); } catch (e) {}
											if (j.ok) {
												toastInfo('IMEI 写入完成 (' + raw + ')，重启设备后生效');
											} else {
												ui.addNotification(null, E('p', 'IMEI 写入失败：' + (res.stdout || '')), 'warning');
											}
										});
									}
								}, [ '确认写入' ])
							])
						]);
					}
				}, [ '写入 IMEI' ]),
				E('button', {
					'class': 'cbi-button cbi-button-reset',
					'click': function() {
						return fs.exec('/usr/bin/u60-ctl', [ 'restore-imei' ]).then(function(res) {
							var j = {};
							try { j = JSON.parse(res.stdout || '{}'); } catch (e) {}
							if (j.ok) toastInfo('已恢复出厂备份 IMEI，重启设备后生效');
							else ui.addNotification(null, E('p', '恢复失败：' + (j.error || res.stdout || '')), 'warning');
						});
					}
				}, [ '恢复出厂 IMEI' ])
			])
		]);
		root.appendChild(imeiSec);

		// 4. Interactive AT Command Terminal
		var presets = [ 'ATI', 'AT+ICCID', 'AT+CIMI', 'AT+CGSN', 'AT+COPS?', 'AT+CSQ', 'AT+CGPADDR', 'AT+CGDCONT?' ];
		var atSec = E('div', { 'class': 'cbi-section', 'style': 'padding:18px;' }, [
			E('h3', { 'style': 'margin-top:0;' }, [ '4. 基带 AT 命令终端 (/dev/smd11)' ]),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;' },
				presets.map(function(cmd) {
					return E('button', {
						'class': 'cbi-button',
						'style': 'padding:2px 10px;font-size:12px;font-family:monospace;',
						'click': function() {
							document.getElementById('u60-at-input').value = cmd;
							document.getElementById('u60-at-send-btn').click();
						}
					}, [ cmd ]);
				})
			),
			E('div', { 'style': 'display:flex;gap:8px;margin-bottom:10px;' }, [
				E('input', {
					'id': 'u60-at-input',
					'type': 'text',
					'class': 'cbi-input-text',
					'style': 'flex:1;font-family:monospace;',
					'value': 'ATI',
					'keydown': function(ev) {
						if (ev.key === 'Enter') document.getElementById('u60-at-send-btn').click();
					}
				}),
				E('button', {
					'id': 'u60-at-send-btn',
					'class': 'cbi-button cbi-button-action',
					'click': function() {
						var cmd = document.getElementById('u60-at-input').value.trim();
						var outPre = document.getElementById('u60-at-output');
						if (!cmd) return;
						outPre.textContent = '> ' + cmd + '\n正在等待基带响应...';
						return fs.exec('/usr/bin/u60-ctl', [ 'at', cmd ]).then(function(res) {
							var j = {};
							try { j = JSON.parse(res.stdout || '{}'); } catch (e) {}
							outPre.textContent = '> ' + cmd + '\n' + (j.response || j.error || res.stdout || '无返回');
						});
					}
				}, [ '发送指令' ])
			]),
			E('pre', {
				'id': 'u60-at-output',
				'style': 'margin:0;padding:12px 14px;border-radius:10px;background:#0f172a;color:#e2e8f0;font-family:monospace;font-size:12.5px;min-height:110px;overflow-x:auto;'
			}, [ '# 选择上方预设指令或输入 AT 命令后按回车执行...' ])
		]);
		root.appendChild(atSec);

		// 5. Custom Speedtest Nodes Configuration (Up to 3 URLs, synced with Small Screen)
		var defNodes = [
			{ name: '米哈游 CDN', url: 'https://autopatchcn.yuanshen.com/client_app/download/pc_zip/20211117173857_8JkfDHNPmqKi67qR/YuanShen_2.3.0.zip' },
			{ name: '腾讯云 CDN', url: 'https://dldir1.qq.com/qqfile/qq/PCQQ9.7.17/QQ9.7.17.29230.exe' },
			{ name: 'Cloudflare', url: 'https://speed.cloudflare.com/__down?bytes=200000000' }
		];
		var curNodes = (spdtObj.nodes && spdtObj.nodes.length === 3) ? spdtObj.nodes : defNodes;
		var curSel = Number(spdtObj.selected || 0);

		var spdtSec = E('div', { 'class': 'cbi-section', 'style': 'padding:18px;' }, [
			E('h3', { 'style': 'margin-top:0;' }, [ '5. 测速源配置（与机身屏幕同步）' ]),
			E('p', { 'style': 'font-size:13px;opacity:0.8;margin-top:0;' }, [
				'可配置最多 3 组 HTTP/HTTPS 下载测速地址，机身屏幕「网络速率测试」页面将同步展示以供切换。'
			]),
			E('div', { 'style': 'display:flex;flex-direction:column;gap:10px;' },
				[ 0, 1, 2 ].map(function(idx) {
					var nd = curNodes[idx] || defNodes[idx];
					return E('div', {
						'style': 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:10px 12px;border-radius:10px;border:1px solid rgba(148,163,184,0.24);background:rgba(148,163,184,0.04);'
					}, [
						E('label', { 'style': 'display:inline-flex;align-items:center;gap:6px;font-weight:700;min-width:86px;cursor:pointer;' }, [
							E('input', {
								'type': 'radio',
								'name': 'u60-st-sel',
								'value': String(idx),
								'checked': curSel === idx ? '' : null
							}),
							'节点 ' + (idx + 1)
						]),
						E('input', {
							'id': 'u60-st-name-' + idx,
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:165px;',
							'placeholder': '节点名称',
							'value': nd.name || ''
						}),
						E('input', {
							'id': 'u60-st-url-' + idx,
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'flex:1;min-width:260px;font-family:monospace;',
							'placeholder': 'https://...',
							'value': nd.url || ''
						})
					]);
				})
			),
			E('div', { 'style': 'display:flex;justify-content:flex-end;gap:10px;margin-top:14px;' }, [
				E('button', {
					'class': 'cbi-button cbi-button-reset',
					'click': function() {
						[ 0, 1, 2 ].forEach(function(idx) {
							document.getElementById('u60-st-name-' + idx).value = defNodes[idx].name;
							document.getElementById('u60-st-url-' + idx).value = defNodes[idx].url;
						});
						var firstRadio = document.querySelector('input[name="u60-st-sel"][value="0"]');
						if (firstRadio) firstRadio.checked = true;
						return fs.exec('/usr/bin/u60-ctl', [ 'speedtest-set', JSON.stringify({ selected: 0, nodes: defNodes }) ]).then(function() {
							toastInfo('已恢复默认测速源配置');
						});
					}
				}, [ '恢复默认配置' ]),
				E('button', {
					'class': 'cbi-button cbi-button-save',
					'click': function() {
						var selEl = document.querySelector('input[name="u60-st-sel"]:checked');
						var sel = selEl ? Number(selEl.value) : 0;
						var nextNodes = [ 0, 1, 2 ].map(function(idx) {
							return {
								name: (document.getElementById('u60-st-name-' + idx).value || '').trim(),
								url: (document.getElementById('u60-st-url-' + idx).value || '').trim()
							};
						});
						return fs.exec('/usr/bin/u60-ctl', [ 'speedtest-set', JSON.stringify({ selected: sel, nodes: nextNodes }) ]).then(function() {
							toastInfo('测速源配置已保存并同步至机身屏幕');
						});
					}
				}, [ '保存测速源' ])
			])
		]);
		root.appendChild(spdtSec);

		poll.add(function() {
			return Promise.all([
				L.resolveDefault(fs.read('/tmp/u60-state.json'), '{}'),
				L.resolveDefault(fs.read('/data/openwrt-custom/state/sms_read.dat'), null)
			]).then(function(res) {
				var pst = {};
				try { pst = JSON.parse(res[0] || '{}'); } catch (e) {}
				var pm = pst.modem || {};
				var cnt = Number(pm.sms_count || 0);
				var ltm = pst.sms_latest_time || '';
				var readRaw = res[1] || '';

				if (cnt !== self.lastSmsCount || ltm !== self.lastSmsLatestTime) {
					self.lastSmsCount = cnt;
					self.lastSmsLatestTime = ltm;
					self.lastSmsReadRaw = readRaw;
					return self.refreshSms();
				}

				if (readRaw !== self.lastSmsReadRaw) {
					self.lastSmsReadRaw = readRaw;
					if (self.smsCache && Array.isArray(self.smsCache.messages)) {
						var rlines = parseReadLines(readRaw);
						var unr = 0;
						self.smsCache.messages.forEach(function(it) {
							it.read = isSmsObjRead(it, rlines);
							if (!it.read) unr++;
						});
						self.smsCache.unread_count = unr;
						var box = document.getElementById('u60-sms-list-box');
						if (box) dom.content(box, self.buildSmsBox(self.smsCache));
						self.syncSmsHeaderUi(self.smsCache);
					}
				}
			});
		}, 2);

		return root;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
