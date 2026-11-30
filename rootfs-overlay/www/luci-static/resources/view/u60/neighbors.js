'use strict';
'require view';
'require dom';
'require fs';
'require poll';
'require ui';

function inferScs(band, arfcn) {
	arfcn = Number(arfcn || 0);
	var b = String(band || '').replace(/^[nB]/i, '');
	if (b === '1' || b === '2' || b === '3' || b === '5' || b === '7' || b === '8' || b === '20' || b === '25' || b === '26' || b === '28' || b === '66' || b === '71')
		return 15;
	if (b === '38' || b === '39' || b === '40' || b === '41' || b === '48' || b === '77' || b === '78' || b === '79')
		return 30;
	if (arfcn >= 460000) return 30;
	return 15;
}

function fmtAge(ageMs) {
	if (ageMs == null) return '--';
	ageMs = Number(ageMs);
	if (ageMs < 1000) return ageMs + ' ms';
	if (ageMs < 60000) return (ageMs / 1000).toFixed(1) + ' s';
	return (ageMs / 60000).toFixed(1) + ' 分钟前';
}

function toastInfo(msg, durMs) {
	try {
		var note = ui.addNotification(null, E('p', msg), 'info');
		window.setTimeout(function() {
			if (note && note.parentNode) note.parentNode.removeChild(note);
		}, durMs || 2600);
		return note;
	} catch (e) {
		return null;
	}
}

function scopeBadge(c) {
	var sc = c.scope || (c.serving ? 'serving' : 'intra');
	if (sc === 'serving' || c.serving) {
		return E('span', {
			'style': 'padding:2px 8px;border-radius:999px;background:#10b981;color:#fff;font-size:11px;font-weight:700;'
		}, [ '主服务' ]);
	}
	if (sc === 'scc') {
		return E('span', {
			'style': 'padding:2px 8px;border-radius:999px;background:#8b5cf6;color:#fff;font-size:11px;font-weight:700;'
		}, [ '辅载波 CA' ]);
	}
	if (sc === 'inter') {
		return E('span', {
			'style': 'padding:2px 8px;border-radius:999px;background:rgba(245,158,11,0.18);color:#d97706;border:1px solid rgba(245,158,11,0.38);font-size:11px;font-weight:700;'
		}, [ '异频段' ]);
	}
	if (sc === 'intra_band') {
		return E('span', {
			'style': 'padding:2px 8px;border-radius:999px;background:rgba(14,165,233,0.16);color:#0284c7;border:1px solid rgba(14,165,233,0.34);font-size:11px;font-weight:700;'
		}, [ '异频点' ]);
	}
	return E('span', {
		'style': 'padding:2px 8px;border-radius:999px;background:rgba(148,163,184,0.2);font-size:11px;'
	}, [ '同频' ]);
}

return view.extend({
	streaming: true,
	filterMode: 'all', // all | inter | intra
	lastData: null,
	lastLock: null,
	sweepOptimisticUntil: 0,
	lockBusyUntil: 0,
	pointerHoldUntil: 0,

	pollNeighbors: function() {
		var self = this;
		var canStream = this.streaming && (Date.now() >= this.lockBusyUntil);
		var pNbr = !canStream
			? L.resolveDefault(fs.read('/tmp/u60-neighbors.json'), '{}').then(function(raw) {
				try { return JSON.parse(raw || '{}'); } catch (e) { return {}; }
			})
			: fs.exec('/usr/bin/u60-ctl', [ 'neighbors' ]).then(function(res) {
				try { return JSON.parse((res && res.stdout) || '{}'); }
				catch (e) { return {}; }
			});

		var pState = L.resolveDefault(fs.read('/tmp/u60-state.json'), '{}').then(function(raw) {
			try {
				var st = JSON.parse(raw || '{}');
				return (st && st.modem && st.modem.cell_lock) || null;
			} catch (e) { return null; }
		});

		return Promise.all([ pNbr, pState ]).then(function(arr) {
			self.lastData = arr[0] || {};
			self.lastLock = arr[1] || null;
			return { nbr: self.lastData, lock: self.lastLock };
		});
	},

	load: function() {
		return this.pollNeighbors();
	},

	handleLockFromRow: function(c) {
		var self = this;
		var rat = (c.rat === 'LTE') ? 'LTE' : 'NR5G';
		var scs = (rat === 'NR5G') ? inferScs(c.band, c.arfcn) : 0;
		var bandNum = Number(String(c.band || '').replace(/^[nB]/i, '')) || 0;
		var bandStr = c.band ? (/^\d+$/.test(String(c.band)) ? ((rat === 'LTE' ? 'B' : 'n') + c.band) : String(c.band)) : '--';
		var lowFddOnly15 = (rat === 'NR5G' && (bandNum === 5 || bandNum === 8 || bandNum === 20 || bandNum === 28));

		ui.showModal('确认锁定该物理小区？', [
			E('p', {}, [
				'即将锁定至 ',
				E('b', {}, [ rat + ' · ' + bandStr + ' · PCI ' + c.pci + ' · 频点 ' + c.arfcn ]),
				'。锁定后基带将自动切换至对应制式并重搜驻留该小区（约 3~5 秒恢复数据连接）。'
			]),
			rat === 'NR5G' ? E('div', { 'style': 'margin:10px 0;display:flex;align-items:center;gap:10px;' }, [
				E('label', {}, [ 'NR 子载波间隔 (SCS)：' ]),
				E('select', {
					'id': 'u60-modal-scs',
					'class': 'cbi-input-select',
					'style': 'width:230px;',
					'disabled': lowFddOnly15 ? 'disabled' : null
				}, [
					E('option', { 'value': '30', 'selected': scs === 30 ? '' : null }, [ '30 kHz (TDD n41/n78/n79 常用)' ]),
					E('option', { 'value': '15', 'selected': scs === 15 ? '' : null }, [ '15 kHz (FDD n1/n3/n8/n28 常用)' ])
				])
			]) : '',
			E('div', { 'class': 'right', 'style': 'margin-top:14px;display:flex;justify-content:flex-end;gap:8px;' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, [ '取消' ]),
				E('button', {
					'class': 'btn cbi-button-action important',
					'click': function() {
						var chosenScs = scs;
						var sel = document.getElementById('u60-modal-scs');
						if (sel) chosenScs = Number(sel.value || scs || 30);
						ui.hideModal();
						self.lockBusyUntil = Date.now() + 2600;
						toastInfo('正在写入物理小区锁并切换驻留...', 3000);
						return fs.exec('/usr/bin/u60-ctl', [
							'lock-cell', rat, String(c.pci), String(c.arfcn), String(chosenScs), String(bandNum)
						]).then(function(r) {
							var j = {};
							try { j = JSON.parse((r && r.stdout) || '{}'); } catch (e) {}
							if (j.ok) {
								var effArfcn = Number(j.arfcn || c.arfcn);
								var waitMs = (j.via === 'qmi_nas') ? 2400 : 4800;
								self.lockBusyUntil = Date.now() + waitMs - 200;
								self.lastLock = (rat === 'LTE')
									? { lte_locked: true, lte_pci: Number(c.pci), lte_earfcn: effArfcn, nr_locked: false }
									: { nr_locked: true, nr_pci: Number(c.pci), nr_arfcn: effArfcn, nr_scs: chosenScs, lte_locked: false };
								self.updateView(self.lastData, self.lastLock, false);
								toastInfo('已锁定小区 ' + bandStr + ' · PCI ' + c.pci + '（频点 ' + effArfcn + '）', 3600);
								window.setTimeout(function() {
									self.lockBusyUntil = 0;
									fs.exec('/usr/bin/u60-ctl', [ 'refresh' ]).finally(function() {
										self.pollNeighbors().then(function(res) { self.updateView(res.nbr, res.lock, true); });
									});
								}, waitMs);
								window.setTimeout(function() {
									self.pollNeighbors().then(function(res) { self.updateView(res.nbr, res.lock, true); });
								}, waitMs + 2800);
							} else {
								self.lockBusyUntil = 0;
								ui.addNotification(null, E('p', '小区锁定失败：' + ((j && j.error) || (r && (r.stdout || r.stderr)) || '')), 'warning');
							}
						}).catch(function(err) {
							self.lockBusyUntil = 0;
							ui.addNotification(null, E('p', '小区锁定请求异常：' + (err && err.message ? err.message : err)), 'danger');
						});
					}
				}, [ '确认锁定' ])
			])
		]);
	},

	buildRows: function(data) {
		var self = this;
		var allCells = (data && data.cells) || [];
		var isLive = this.streaming && (data && data.streaming !== false);
		var isSweeping = !!(data && data.sweeping) || (Date.now() < this.sweepOptimisticUntil);

		var cells = allCells.filter(function(c) {
			var sc = c.scope || (c.serving ? 'serving' : 'intra');
			if (self.filterMode === 'inter') return sc === 'serving' || sc === 'inter';
			if (self.filterMode === 'intra') return sc === 'serving' || sc === 'scc' || sc === 'intra_band' || sc === 'intra';
			return true;
		});

		var frag = document.createDocumentFragment();
		frag.appendChild(E('tr', { 'class': 'tr table-titles' }, [
			E('th', { 'class': 'th' }, [ '类型' ]),
			E('th', { 'class': 'th' }, [ '制式' ]),
			E('th', { 'class': 'th' }, [ '频段' ]),
			E('th', { 'class': 'th' }, [ '频点 (ARFCN)' ]),
			E('th', { 'class': 'th' }, [ '物理小区 (PCI)' ]),
			E('th', { 'class': 'th', 'width': '24%' }, [ 'RSRP 接收功率' ]),
			E('th', { 'class': 'th' }, [ 'RSRQ' ]),
			E('th', { 'class': 'th' }, [ '更新时间' ]),
			E('th', { 'class': 'th right' }, [ '操作' ])
		]));

		if (cells.length === 0) {
			frag.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '9', 'style': 'padding:22px;text-align:center;opacity:0.75;' }, [
					isLive
						? (self.filterMode === 'inter' && !isSweeping
							? '连接态下基站暂未下发跨频段测量间隙 (MeasGap)，请点击右上角「全频段扫描」主动探测周边 4G / 5G 异频小区。'
							: '正在采集周边 4G / 5G 小区测量数据...')
						: '测量已暂停，点击右上角「启动测量」查看实时邻区数据。'
				])
			]));
			return frag;
		}

		cells.forEach(function(c) {
			var hasRsrp = (c.rsrp != null);
			var rsrp = hasRsrp ? Number(c.rsrp) : -115;
			var pct = hasRsrp ? Math.max(4, Math.min(100, Math.round(((rsrp + 130) / 65) * 100))) : 0;
			var col = (rsrp >= -85) ? '#10b981' : ((rsrp >= -100) ? '#3b82f6' : ((rsrp >= -112) ? '#f59e0b' : '#ef4444'));
			var ageTxt = fmtAge(c.age_ms);
			var rowBg = c.serving ? 'background:rgba(16,185,129,0.07);' : (c.scope === 'inter' ? 'background:rgba(245,158,11,0.04);' : (c.scope === 'scc' ? 'background:rgba(139,92,246,0.05);' : ''));

			frag.appendChild(E('tr', { 'class': 'tr', 'style': rowBg }, [
				E('td', { 'class': 'td' }, [ scopeBadge(c) ]),
				E('td', { 'class': 'td' }, [
					E('span', {
						'style': 'font-weight:700;color:' + (c.rat === 'NR5G' ? '#6366f1' : '#0ea5e9')
					}, [ c.rat || 'NR5G' ])
				]),
				E('td', { 'class': 'td', 'style': 'font-weight:700;' }, [
					c.band ? (/^\d+$/.test(String(c.band)) ? ((c.rat === 'LTE' ? 'B' : 'n') + c.band) : String(c.band)) : '--'
				]),
				E('td', { 'class': 'td' }, [ String(c.arfcn || '--') ]),
				E('td', { 'class': 'td', 'style': 'font-weight:700;' }, [ String(c.pci != null ? c.pci : '--') ]),
				E('td', { 'class': 'td' }, [
					hasRsrp ? E('div', { 'style': 'display:flex;align-items:center;gap:8px;' }, [
						E('span', { 'style': 'min-width:68px;font-weight:700;' }, [ rsrp.toFixed(1) + ' dBm' ]),
						E('div', { 'style': 'flex:1;height:6px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden;min-width:60px;' }, [
							E('div', { 'style': 'height:100%;border-radius:999px;width:' + pct + '%;background:' + col + ';' })
						])
					]) : E('span', { 'style': 'opacity:0.65;' }, [ '辅载波聚合' ])
				]),
				E('td', { 'class': 'td' }, [ (c.rsrq != null && c.rsrq > -40) ? (Number(c.rsrq).toFixed(1) + ' dB') : '--' ]),
				E('td', { 'class': 'td', 'style': 'font-size:12px;opacity:0.8;' }, [ ageTxt ]),
				E('td', { 'class': 'td right' }, [
					E('button', {
						'class': 'cbi-button cbi-button-action',
						'style': 'padding:2px 10px;font-size:12px;',
						'click': function() { self.handleLockFromRow(c); }
					}, [ '锁定小区' ])
				])
			]));
		});

		return frag;
	},

	updateView: function(data, lockObj, forceRows) {
		var allCells = (data && data.cells) || [];
		var qshFrames = (data && data.qsh_frames) || 0;
		var qshBytes = (data && (data.diag_bytes || data.qsh_bytes)) || 0;
		var isLive = this.streaming && (data && data.streaming !== false);
		if (data && data.sweeping) this.sweepOptimisticUntil = 0;
		var isSweeping = !!(data && data.sweeping) || (Date.now() < this.sweepOptimisticUntil);
		var sweepStep = (data && data.sweep_step) || '正在启动全频段 4G / 5G 扫频...';
		var interCnt = (data && data.inter_count != null) ? data.inter_count : allCells.filter(function(c) { return c.scope === 'inter'; }).length;
		var intraBandCnt = (data && data.intra_band_count != null) ? data.intra_band_count : allCells.filter(function(c) { return c.scope === 'intra_band'; }).length;
		var sccCnt = (data && data.scc_count != null) ? data.scc_count : allCells.filter(function(c) { return c.scope === 'scc'; }).length;
		var intraCnt = (data && data.intra_count != null) ? data.intra_count : allCells.filter(function(c) { return !c.serving && (!c.scope || c.scope === 'intra'); }).length;
		var bandCnt = (data && data.band_count) || 0;

		var banner = document.getElementById('u60-nbr-banner');
		if (banner) {
			banner.style.borderColor = isSweeping ? 'rgba(245,158,11,0.45)' : 'rgba(16,185,129,0.28)';
			banner.style.background = isSweeping ? 'rgba(245,158,11,0.08)' : 'rgba(16,185,129,0.07)';
		}
		var dot = document.getElementById('u60-nbr-dot');
		if (dot) {
			dot.style.background = isSweeping ? '#f59e0b' : (isLive ? '#10b981' : '#94a3b8');
		}
		var title = document.getElementById('u60-nbr-title');
		if (title) {
			title.textContent = isSweeping
				? ('全频段深度扫描中 · ' + sweepStep)
				: (isLive ? '实时邻区测量运行中（同频 / 异频 / 辅载波）' : '实时测量已暂停');
		}
		var stats = document.getElementById('u60-nbr-stats');
		if (stats) {
			stats.textContent = '已解析测量帧：' + qshFrames.toLocaleString() + ' (' + (qshBytes / 1048576).toFixed(2) + ' MiB) · 异频段 ' + interCnt + ' / 异频点 ' + intraBandCnt + ' / 辅载波 ' + sccCnt + ' / 同频 ' + intraCnt + (bandCnt ? (' · 覆盖 ' + bandCnt + ' 个频段') : '');
		}

		var lockBar = document.getElementById('u60-nbr-lock-bar');
		var lockTxt = document.getElementById('u60-nbr-lock-txt');
		if (lockBar && lockTxt) {
			if (lockObj && (lockObj.nr_locked || lockObj.lte_locked)) {
				lockBar.style.display = 'flex';
				if (lockObj.nr_locked) {
					lockTxt.textContent = '当前已锁定 5G NR 物理小区：PCI ' + lockObj.nr_pci + ' · 频点 ' + lockObj.nr_arfcn + ' · SCS ' + (lockObj.nr_scs || 30) + ' kHz';
				} else {
					lockTxt.textContent = '当前已锁定 4G LTE 物理小区：PCI ' + lockObj.lte_pci + ' · 频点 ' + lockObj.lte_earfcn;
				}
			} else {
				lockBar.style.display = 'none';
			}
		}

		var btnSweep = document.getElementById('u60-btn-sweep');
		if (btnSweep) {
			btnSweep.disabled = isSweeping;
			btnSweep.textContent = isSweeping ? '全频扫描中...' : '全频段扫描';
		}
		var btnToggle = document.getElementById('u60-btn-toggle');
		if (btnToggle) {
			btnToggle.disabled = isSweeping;
			btnToggle.className = isLive ? 'cbi-button cbi-button-neutral' : 'cbi-button cbi-button-action';
			btnToggle.textContent = isLive ? '暂停测量' : '启动测量';
		}

		var pillAll = document.getElementById('u60-pill-all');
		var pillInter = document.getElementById('u60-pill-inter');
		var pillIntra = document.getElementById('u60-pill-intra');
		if (pillAll) {
			pillAll.textContent = '全部小区 (' + allCells.length + ')';
			pillAll.className = (this.filterMode === 'all') ? 'cbi-button cbi-button-action' : 'cbi-button cbi-button-neutral';
		}
		if (pillInter) {
			pillInter.textContent = '异频段 (' + interCnt + ')';
			pillInter.className = (this.filterMode === 'inter') ? 'cbi-button cbi-button-action' : 'cbi-button cbi-button-neutral';
		}
		if (pillIntra) {
			pillIntra.textContent = '同频段（含异频点 ' + (intraCnt + intraBandCnt + sccCnt) + '）';
			pillIntra.className = (this.filterMode === 'intra') ? 'cbi-button cbi-button-action' : 'cbi-button cbi-button-neutral';
		}

		if (!forceRows && Date.now() < this.pointerHoldUntil)
			return;

		var tbl = document.getElementById('u60-nbr-table');
		if (tbl) {
			dom.content(tbl, this.buildRows(data));
		}
	},

	render: function(initial) {
		var self = this;
		var initNbr = (initial && initial.nbr) || initial || {};
		var initLock = (initial && initial.lock) || null;
		this.lastData = initNbr;
		this.lastLock = initLock;

		var tbl = E('table', {
			'id': 'u60-nbr-table',
			'class': 'table',
			'mousedown': function() { self.pointerHoldUntil = Date.now() + 900; },
			'touchstart': function() { self.pointerHoldUntil = Date.now() + 900; },
			'mouseup': function() { self.pointerHoldUntil = 0; }
		});

		var makePill = function(id, key, label) {
			return E('button', {
				'id': id,
				'class': (self.filterMode === key) ? 'cbi-button cbi-button-action' : 'cbi-button cbi-button-neutral',
				'style': 'padding:3px 12px;font-size:12px;border-radius:999px;',
				'click': function() {
					self.filterMode = key;
					self.updateView(self.lastData, self.lastLock, true);
				}
			}, [ label ]);
		};

		var host = E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, [ '邻区信号监测' ]),
			E('div', { 'style': 'display:flex;flex-direction:column;gap:12px;' }, [
				E('div', {
					'id': 'u60-nbr-banner',
					'style': 'padding:14px 18px;border-radius:12px;border:1px solid rgba(16,185,129,0.28);background:rgba(16,185,129,0.07);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;'
				}, [
					E('div', { 'style': 'display:flex;flex-direction:column;gap:4px;max-width:760px;' }, [
						E('div', { 'style': 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
							E('span', {
								'id': 'u60-nbr-dot',
								'style': 'display:inline-block;width:9px;height:9px;border-radius:50%;background:#10b981;'
							}),
							E('b', { 'id': 'u60-nbr-title', 'style': 'font-size:14px;' }, [ '实时邻区测量运行中' ]),
							E('span', { 'id': 'u60-nbr-stats', 'style': 'font-size:12px;opacity:0.78;' }, [ '' ])
						]),
						E('div', { 'style': 'font-size:12px;opacity:0.75;line-height:1.5;' }, [
							'连接态 (RRC_CONNECTED) 下为避免异频测量间隙 (MeasGap) 损耗 5G 吞吐，基站通常仅下发当前驻留频段测量；点击「全频段扫描」可主动遍历周边 4G / 5G 全频段载波并在完成后自动恢复原配置（跨频段结果保留 10 分钟）。'
						])
					]),
					E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;' }, [
						E('button', {
							'id': 'u60-btn-sweep',
							'class': 'cbi-button cbi-button-action important',
							'click': function() {
								self.streaming = true;
								self.sweepOptimisticUntil = Date.now() + 4000;
								self.updateView(self.lastData, self.lastLock, false);
								toastInfo('已启动全频段深度扫描（约 12 秒），完成后自动恢复原网络制式', 3200);
								return fs.exec('/usr/bin/u60-ctl', [ 'neighbors-sweep' ]).then(function() {
									return self.pollNeighbors().then(function(res) {
										self.updateView(res.nbr, res.lock, true);
									});
								});
							}
						}, [ '全频段扫描' ]),
						E('button', {
							'id': 'u60-btn-toggle',
							'class': 'cbi-button cbi-button-neutral',
							'click': function() {
								self.streaming = !self.streaming;
								self.updateView(self.lastData, self.lastLock, true);
								if (!self.streaming) {
									return fs.exec('/usr/bin/u60-ctl', [ 'neighbors', 'stop' ]);
								} else {
									return self.pollNeighbors().then(function(res) {
										self.updateView(res.nbr, res.lock, true);
									});
								}
							}
						}, [ '暂停测量' ]),
						E('button', {
							'id': 'u60-btn-unlock',
							'class': 'cbi-button cbi-button-reset',
							'click': function() {
								var unlockWait = (self.lastLock && self.lastLock.lte_locked) ? 4800 : 2500;
								self.lockBusyUntil = Date.now() + unlockWait - 200;
								toastInfo('正在解除物理小区锁定并恢复首选网络制式...', 3000);
								return fs.exec('/usr/bin/u60-ctl', [ 'unlock-cell' ]).then(function() {
									self.lastLock = null;
									self.updateView(self.lastData, null, false);
									toastInfo('已解除全部物理小区锁定，正在刷新驻留状态', 3200);
									window.setTimeout(function() {
										self.lockBusyUntil = 0;
										fs.exec('/usr/bin/u60-ctl', [ 'refresh' ]).finally(function() {
											self.pollNeighbors().then(function(res) { self.updateView(res.nbr, res.lock, true); });
										});
									}, unlockWait);
								}).catch(function() {
									self.lockBusyUntil = 0;
								});
							}
						}, [ '解除小区锁定' ])
					])
				]),
				E('div', {
					'id': 'u60-nbr-lock-bar',
					'style': 'display:none;padding:10px 16px;border-radius:10px;border:1px solid rgba(245,158,11,0.42);background:rgba(245,158,11,0.1);justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;'
				}, [
					E('span', { 'id': 'u60-nbr-lock-txt', 'style': 'font-weight:700;color:#d97706;font-size:13px;' }, [ '' ]),
					E('span', { 'style': 'font-size:12px;opacity:0.8;' }, [ '如需恢复多频段自由切换，请点击右上角「解除小区锁定」' ])
				]),
				E('div', { 'style': 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;' }, [
					makePill('u60-pill-all', 'all', '全部小区'),
					makePill('u60-pill-inter', 'inter', '异频段'),
					makePill('u60-pill-intra', 'intra', '同频段')
				]),
				tbl
			])
		]);

		setTimeout(function() {
			self.updateView(initNbr, initLock, true);
		}, 0);

		poll.add(function() {
			return self.pollNeighbors().then(function(res) {
				self.updateView(res.nbr, res.lock, false);
			});
		}, 2);

		return host;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
