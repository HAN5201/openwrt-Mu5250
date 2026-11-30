'use strict';
'require view';
'require dom';
'require fs';
'require ui';

var LTE_BANDS = [ 1, 3, 5, 7, 8, 20, 28, 34, 38, 39, 40, 41 ];
var NR_BANDS  = [ 1, 3, 5, 8, 20, 28, 38, 40, 41, 77, 78, 79 ];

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

function parseBandNums(str, prefixRegex) {
	var set = {};
	if (!str) return set;
	str.split(/[,\s]+/).forEach(function(tok) {
		var m = tok.match(prefixRegex);
		if (m) set[Number(m[1])] = true;
		else if (/^\d+$/.test(tok)) set[Number(tok)] = true;
	});
	return set;
}

function inferBandByRatArfcn(rat, arfcn) {
	var a = Number(arfcn || 0);
	if (!(a > 0)) return 0;
	if (rat === 'LTE') {
		if (a <= 599) return 1;
		if (a >= 1200 && a <= 1949) return 3;
		if (a >= 2400 && a <= 2649) return 5;
		if (a >= 2750 && a <= 3449) return 7;
		if (a >= 3450 && a <= 3799) return 8;
		if (a >= 6150 && a <= 6449) return 20;
		if (a >= 9210 && a <= 9659) return 28;
		if (a >= 36200 && a <= 36349) return 34;
		if (a >= 37750 && a <= 38249) return 38;
		if (a >= 38250 && a <= 38649) return 39;
		if (a >= 38650 && a <= 39649) return 40;
		if (a >= 39650 && a <= 41589) return 41;
		return 0;
	}
	if (a >= 123400 && a <= 130400) return 71;
	if (a >= 151600 && a <= 160600) return 28;
	if (a >= 160601 && a <= 164200) return 20;
	if (a >= 173800 && a <= 178800) return 5;
	if (a >= 185000 && a <= 192000) return 8;
	if (a >= 361000 && a <= 376000) return 3;
	if (a >= 422000 && a <= 434000) return 1;
	if (a >= 460000 && a <= 480000) return 40;
	if (a >= 499200 && a <= 537999) return 41;
	if (a >= 620000 && a <= 653333) return 78;
	if (a >= 653334 && a <= 680000) return 77;
	if (a >= 693334 && a <= 733333) return 79;
	return 0;
}

return view.extend({
	load: function() {
		return L.resolveDefault(fs.read('/tmp/u60-state.json'), '{}').then(function(raw) {
			try { return JSON.parse(raw || '{}'); }
			catch (e) { return {}; }
		});
	},

	render: function(st) {
		var m = st.modem || {};
		var cl = m.cell_lock || {};
		var curMode = m.mode_pref || 'auto';

		var activeLte = parseBandNums(m.lte_bands || '', /eutran-(\d+)/i);
		var activeSa  = parseBandNums(m.nr_sa_bands || '', /band\s*(\d+)|nr5g-(\d+)|(\d+)/i);

		// Also handle qmicli format like "1, 3, 28, 41, 78"
		(m.lte_bands || '').split(/[^0-9]+/).forEach(function(n) { if (n) activeLte[Number(n)] = true; });
		(m.nr_sa_bands || '').split(/[^0-9]+/).forEach(function(n) { if (n) activeSa[Number(n)] = true; });

		var root = E('div', { 'class': 'cbi-map', 'style': 'display:flex;flex-direction:column;gap:18px;' }, [
			E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;' }, [
				E('h2', { 'style': 'margin:0;' }, [ '网络制式 · 频段锁定 · 小区锁定' ]),
				E('button', {
					'class': 'cbi-button cbi-button-reset',
					'click': function() {
						ui.showModal('恢复默认全频段并解除小区锁定？', [
							E('p', {}, [ '该操作将清除所有 LTE / 5G 物理小区锁定规则，并将 4G / 5G SA / 5G NSA 频段掩码恢复为默认全频段配置。' ]),
							E('div', { 'class': 'right', 'style': 'display:flex;justify-content:flex-end;gap:8px;' }, [
								E('button', { 'class': 'btn', 'click': ui.hideModal }, [ '取消' ]),
								E('button', {
									'class': 'btn cbi-button-action important',
									'click': function() {
										ui.hideModal();
										toastInfo('正在恢复默认全频段并解除全部小区锁定...');
										return fs.exec('/usr/bin/u60-ctl', [ 'reset-locks' ]).then(function() {
											toastInfo('已恢复默认全频段并解除全部小区锁定，约 4 秒完成重驻留...');
											window.setTimeout(function() {
												fs.exec('/usr/bin/u60-ctl', [ 'refresh' ]).finally(function() { location.reload(); });
											}, 4800);
										});
									}
								}, [ '确认恢复' ])
							])
						]);
					}
				}, [ '恢复默认全频段并解锁小区' ])
			])
		]);

		// 1. Network RAT Mode Selection
		var modeSec = E('div', { 'class': 'cbi-section', 'style': 'padding:18px;' }, [
			E('h3', { 'style': 'margin-top:0;' }, [ '1. 首选网络制式 (RAT)' ]),
			E('p', { 'style': 'opacity:0.75;font-size:13px;' }, [ '切换网络制式将通知基带 NAS 协议栈重新搜网注册，通常在数秒内恢复数据连接。' ])
		]);
		var modeModes = [
			[ '5g_4g',   '5G / 4G 自动切换',        '推荐 · 屏蔽废弃 3G 防弱网假死' ],
			[ 'auto',    '全制式含 3G (5G/4G/3G)',  '国际漫游 3G 兼容' ],
			[ '5g_sa',   '仅 5G SA 独立组网',       '仅驻留 5G 核心网' ],
			[ '4g_only', '仅 4G LTE 网络',          '降低极弱覆盖区搜网功耗' ]
		];
		var modeGrid = E('div', { 'style': 'display:grid;grid-template-columns:repeat(auto-fit, minmax(210px, 1fr));gap:10px;' });
		modeModes.forEach(function(item) {
			var isCur = (curMode === item[0]);
			modeGrid.appendChild(E('button', {
				'class': 'cbi-button ' + (isCur ? 'cbi-button-action' : ''),
				'style': 'padding:12px 14px;height:auto;text-align:left;display:flex;flex-direction:column;gap:4px;border-radius:10px;',
				'click': function() {
					toastInfo('正在切换网络制式：' + item[1] + '...');
					return fs.exec('/usr/bin/u60-ctl', [ 'set-mode', item[0] ]).then(function() {
						toastInfo('网络制式已更新为 ' + item[1]);
						window.setTimeout(function() { location.reload(); }, 1500);
					});
				}
			}, [
				E('span', { 'style': 'font-weight:700;font-size:14px;' }, [ (isCur ? '当前 · ' : '') + item[1] ]),
				E('span', { 'style': 'font-size:12px;opacity:0.75;' }, [ item[2] ])
			]));
		});
		modeSec.appendChild(modeGrid);
		root.appendChild(modeSec);

		// 2. Interactive Band Lock
		var bandSec = E('div', { 'class': 'cbi-section', 'style': 'padding:18px;' }, [
			E('h3', { 'style': 'margin-top:0;' }, [ '2. 4G LTE / 5G NR 频段配置' ]),
			E('p', { 'style': 'opacity:0.75;font-size:13px;' }, [
				'勾选允许驻留的工作频段后点击「应用频段配置」。当前主载波频段：',
				E('b', {}, [ (m.band || '--') + ' (' + (m.bandwidth_mhz || 0) + ' MHz)' ])
			])
		]);

		var makeBandPills = function(bands, prefix, activeMap, clsName) {
			var box = E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 16px 0;' });
			bands.forEach(function(b) {
				var checked = Object.keys(activeMap).length === 0 ? true : !!activeMap[b];
				box.appendChild(E('label', {
					'style': 'display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid rgba(148,163,184,0.35);cursor:pointer;font-weight:600;user-select:none;'
				}, [
					E('input', {
						'type': 'checkbox',
						'class': clsName,
						'value': String(b),
						'checked': checked ? '' : null
					}),
					E('span', {}, [ prefix + b ])
				]));
			});
			return box;
		};

		bandSec.appendChild(E('div', { 'style': 'font-weight:700;margin-top:6px;' }, [ '5G NR 频段（SA 与 NSA 同步生效）' ]));
		bandSec.appendChild(makeBandPills(NR_BANDS, 'n', activeSa, 'u60-nr-band-cb'));

		bandSec.appendChild(E('div', { 'style': 'font-weight:700;margin-top:8px;' }, [ '4G LTE 频段' ]));
		bandSec.appendChild(makeBandPills(LTE_BANDS, 'B', activeLte, 'u60-lte-band-cb'));

		bandSec.appendChild(E('div', { 'style': 'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;' }, [
			E('button', {
				'class': 'cbi-button cbi-button-save',
				'click': function() {
					var selNr = Array.from(document.querySelectorAll('.u60-nr-band-cb:checked')).map(function(el) { return el.value; });
					var selLte = Array.from(document.querySelectorAll('.u60-lte-band-cb:checked')).map(function(el) { return el.value; });
					if (selNr.length === 0 && selLte.length === 0) {
						ui.addNotification(null, E('p', '请至少保留一个工作频段'), 'warning');
						return;
					}
					var lteArg = selLte.length ? selLte.join(',') : 'keep';
					var nrArg  = selNr.length ? selNr.join(',') : 'keep';
					toastInfo('正在写入 QMI NAS 频段掩码...');
					return fs.exec('/usr/bin/u60-ctl', [ 'set-bands', lteArg, nrArg, nrArg ]).then(function(res) {
						var j = {};
						try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
						if (j && j.ok) {
							toastInfo('频段配置已生效：LTE=[' + lteArg + '] · NR5G=[' + nrArg + ']');
						} else {
							ui.addNotification(null, E('p', '频段配置失败：' + ((j && j.error) || (res && res.stdout) || '')), 'warning');
						}
					});
				}
			}, [ '应用频段配置' ]),
			E('button', {
				'class': 'cbi-button',
				'click': function() {
					document.querySelectorAll('.u60-nr-band-cb, .u60-lte-band-cb').forEach(function(cb) { cb.checked = true; });
				}
			}, [ '全选频段' ])
		]));
		bandSec.appendChild(E('p', { 'style': 'margin:10px 0 0;font-size:12px;opacity:0.65;' }, [
			'仅列国内常用频段并随 SIM 卡策略回显生效项；点「恢复默认全频段」可启用含国际漫游在内的全部出厂频段。'
		]));
		root.appendChild(bandSec);

		// 3. Physical Cell Lock (PCI + ARFCN)
		var defRat = cl.lte_locked ? 'LTE' : (cl.nr_locked ? 'NR5G' : (String(m.rat || '').indexOf('4G') >= 0 ? 'LTE' : 'NR5G'));
		var initArfcn = cl.nr_locked ? Number(cl.nr_arfcn || 0) : (cl.lte_locked ? Number(cl.lte_earfcn || 0) : Number(m.arfcn || 0));
		var defScs = cl.nr_locked ? Number(cl.nr_scs || 30) : ((initArfcn >= 100000 && initArfcn < 460000) ? 15 : 30);

		var syncByArfcn = function() {
			var arEl = document.getElementById('u60-lock-arfcn');
			var ratEl = document.getElementById('u60-lock-rat');
			var scsEl = document.getElementById('u60-lock-scs');
			if (!arEl || !ratEl || !scsEl) return;
			var v = Number(arEl.value || 0);
			if (v > 0 && v < 100000) {
				ratEl.value = 'LTE';
			} else if (v >= 100000) {
				ratEl.value = 'NR5G';
				scsEl.value = (v < 460000) ? '15' : '30';
			}
		};

		var carrierPills = null;
		if (Array.isArray(m.carriers) && m.carriers.length > 0) {
			var pillItems = [];
			m.carriers.forEach(function(cc, idx) {
				if (!cc || !cc.arfcn || cc.pci == null) return;
				var isNr = String(cc.rat || '').indexOf('5g') >= 0 || Number(cc.arfcn) >= 100000;
				var cRat = isNr ? 'NR5G' : 'LTE';
				var cScs = isNr ? ((Number(cc.arfcn) < 460000) ? '15' : '30') : '15';
				var role = (idx === 0) ? '主载波 PCC' : ('辅载波 SCC' + idx);
				pillItems.push(E('button', {
					'type': 'button',
					'class': 'cbi-button',
					'style': 'padding:3px 10px;font-size:12px;border-radius:999px;',
					'click': function() {
						var ratEl = document.getElementById('u60-lock-rat');
						var pciEl = document.getElementById('u60-lock-pci');
						var arEl  = document.getElementById('u60-lock-arfcn');
						var scsEl = document.getElementById('u60-lock-scs');
						if (ratEl) ratEl.value = cRat;
						if (pciEl) pciEl.value = String(cc.pci);
						if (arEl)  arEl.value  = String(cc.arfcn);
						if (scsEl) scsEl.value = cScs;
					}
				}, [ role + '：' + (cc.band || '--') + ' · PCI ' + cc.pci + ' · 频点 ' + cc.arfcn ]));
			});
			if (pillItems.length > 0) {
				carrierPills = E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px;' },
					[ E('span', { 'style': 'font-size:12px;opacity:0.75;' }, [ '点击快速填入载波：' ]) ].concat(pillItems));
			}
		}

		var cellSec = E('div', { 'class': 'cbi-section', 'style': 'padding:18px;' }, [
			E('h3', { 'style': 'margin-top:0;' }, [ '3. 物理小区锁定 (PCI + ARFCN)' ]),
			E('p', { 'style': 'opacity:0.75;font-size:13px;margin-bottom:6px;' }, [
				'当前服务小区：制式 ', E('b', {}, [ m.rat || '--' ]),
				' · 频段 ', E('b', {}, [ m.band || '--' ]),
				' · PCI ', E('b', {}, [ m.pci != null ? String(m.pci) : '--' ]),
				' · ARFCN ', E('b', {}, [ m.arfcn != null ? String(m.arfcn) : '--' ]),
				(cl.nr_locked || cl.lte_locked)
					? E('span', { 'style': 'margin-left:10px;color:#f59e0b;font-weight:700;' }, [
						cl.nr_locked
							? ('（已锁定 NR PCI ' + cl.nr_pci + ' / 频点 ' + cl.nr_arfcn + '）')
							: ('（已锁定 LTE PCI ' + cl.lte_pci + ' / 频点 ' + cl.lte_earfcn + '）')
					])
					: ''
			]),
			carrierPills || '',
			E('div', { 'style': 'display:grid;grid-template-columns:repeat(auto-fit, minmax(170px, 1fr));gap:12px;align-items:end;margin-top:12px;' }, [
				E('div', {}, [
					E('label', { 'style': 'display:block;font-size:12px;margin-bottom:4px;font-weight:600;' }, [ '接入制式' ]),
					E('select', { 'id': 'u60-lock-rat', 'class': 'cbi-input-select', 'style': 'width:100%;' }, [
						E('option', { 'value': 'NR5G', 'selected': defRat === 'NR5G' ? '' : null }, [ '5G NR (SA)' ]),
						E('option', { 'value': 'LTE',  'selected': defRat === 'LTE'  ? '' : null }, [ '4G LTE' ])
					])
				]),
				E('div', {}, [
					E('label', { 'style': 'display:block;font-size:12px;margin-bottom:4px;font-weight:600;' }, [ '物理小区标识 (PCI)' ]),
					E('input', {
						'id': 'u60-lock-pci',
						'type': 'number',
						'class': 'cbi-input-text',
						'style': 'width:100%;',
						'placeholder': String(m.pci != null ? m.pci : 0),
						'value': cl.nr_locked ? String(cl.nr_pci) : (cl.lte_locked ? String(cl.lte_pci) : String(m.pci != null ? m.pci : ''))
					})
				]),
				E('div', {}, [
					E('label', { 'style': 'display:block;font-size:12px;margin-bottom:4px;font-weight:600;' }, [ '下行频点 (NR-ARFCN / EARFCN)' ]),
					E('input', {
						'id': 'u60-lock-arfcn',
						'type': 'number',
						'class': 'cbi-input-text',
						'style': 'width:100%;',
						'placeholder': String(m.arfcn || 504990),
						'value': cl.nr_locked ? String(cl.nr_arfcn) : (cl.lte_locked ? String(cl.lte_earfcn) : String(m.arfcn || '')),
						'input': syncByArfcn,
						'change': syncByArfcn
					})
				]),
				E('div', {}, [
					E('label', { 'style': 'display:block;font-size:12px;margin-bottom:4px;font-weight:600;' }, [ '5G 子载波间隔 (SCS)' ]),
					E('select', { 'id': 'u60-lock-scs', 'class': 'cbi-input-select', 'style': 'width:100%;' }, [
						E('option', { 'value': '30', 'selected': defScs === 30 ? '' : null }, [ '30 kHz (TDD n41/n78/n79)' ]),
						E('option', { 'value': '15', 'selected': defScs === 15 ? '' : null }, [ '15 kHz (FDD n1/n3/n8/n28)' ])
					])
				])
			]),
			E('div', { 'style': 'display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;' }, [
				E('button', {
					'class': 'cbi-button cbi-button-action',
					'click': function() {
						var rat = document.getElementById('u60-lock-rat').value;
						var pci = document.getElementById('u60-lock-pci').value.trim();
						var arfcn = document.getElementById('u60-lock-arfcn').value.trim();
						var scs = document.getElementById('u60-lock-scs').value;
						if (pci === '' || !arfcn) {
							ui.addNotification(null, E('p', '请填写完整的 PCI 与 ARFCN 频点'), 'warning');
							return;
						}
						var band = inferBandByRatArfcn(rat, arfcn);
						toastInfo('正在写入物理小区锁 (频段 + PCI + 频点) 并触发基带重搜驻留...');
						return fs.exec('/usr/bin/u60-ctl', [ 'lock-cell', rat, pci, arfcn, scs, String(band) ]).then(function(res) {
							var j = {};
							try { j = JSON.parse((res && res.stdout) || '{}'); } catch (e) {}
							if (j.ok) {
								var useArfcn = j.arfcn || arfcn;
								var waitMs = (j.via === 'qmi_nas') ? 2600 : 5000;
								toastInfo('已锁定 ' + rat + ' 小区 (PCI ' + pci + ' / 频点 ' + useArfcn + ')，正在切换驻留...');
								window.setTimeout(function() {
									fs.exec('/usr/bin/u60-ctl', [ 'refresh' ]).finally(function() { location.reload(); });
								}, waitMs);
							} else {
								ui.addNotification(null, E('p', '小区锁定失败：' + ((j && j.error) || (res && res.stdout) || '')), 'warning');
							}
						}).catch(function(err) {
							ui.addNotification(null, E('p', '小区锁定请求异常：' + (err && err.message ? err.message : err)), 'danger');
						});
					}
				}, [ '锁定指定小区' ]),
				E('button', {
					'class': 'cbi-button cbi-button-reset',
					'click': function() {
						toastInfo('正在解除物理小区锁定并恢复原网络制式...');
						var waitUnlockMs = cl.lte_locked ? 4800 : 2600;
						return fs.exec('/usr/bin/u60-ctl', [ 'unlock-cell' ]).then(function() {
							toastInfo('已解除 LTE 与 5G NR 小区锁定，正在刷新驻留状态...');
							window.setTimeout(function() {
								fs.exec('/usr/bin/u60-ctl', [ 'refresh' ]).finally(function() { location.reload(); });
							}, waitUnlockMs);
						}).catch(function(err) {
							ui.addNotification(null, E('p', '解除小区锁定失败：' + (err && err.message ? err.message : err)), 'danger');
						});
					}
				}, [ '解除小区锁定' ])
			])
		]);
		root.appendChild(cellSec);

		return root;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
