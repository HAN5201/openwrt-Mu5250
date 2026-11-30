#!/bin/sh
# Early boot decision evaluator for ZTE U60 Pro (B31) Custom OpenWrt 25.12.6 takeover.
# Invoked once per boot right after /etc overlay and /data are mounted at S03.
set -u

CUSTOM_BASE="/data/openwrt-custom"
STATE_DIR="$CUSTOM_BASE/state"
DECISION_FILE="/tmp/.u60-boot-decision"

# Prevent SDX75 MPSS baseband assertions from ever hard-freezing the SoC into Sahara RAMDUMP mode
# on BOTH Stock B31 and Custom OpenWrt boots (enable graceful ~3s remoteproc0 SSR instead).
echo 0 > /sys/module/qcom_dload_mode/parameters/download_mode 2>/dev/null || :
for _rp in /sys/class/remoteproc/remoteproc*; do
	if [ "$(cat "$_rp/name" 2>/dev/null || :)" = "4080000.remoteproc-mss" ]; then
		echo enabled > "$_rp/recovery" 2>/dev/null || :
	fi
done

mkdir -p "$STATE_DIR" 2>/dev/null || {
	echo "stock" > "$DECISION_FILE"
	exit 0
}

start_stock_ssr_guard() {
	# When booting Stock B31 with 5G-first acquisition order, 5G SA can attach (~31s) before Stock's
	# S80qti_adpld.init (~43s) initializes DPM, causing one early MPSS SSR that leaves zte_topsw_nwinfo's
	# QMI handle stale. Start qti_adpld early once MPSS boots, and auto-refresh zte_topsw_nwinfo on any SSR.
	(
		for _i in $(seq 1 30); do
			if [ "$(cat /sys/class/remoteproc/remoteproc0/state 2>/dev/null || :)" = "running" ]; then
				[ -x /etc/init.d/qti_adpld.init ] && /etc/init.d/qti_adpld.init start >/dev/null 2>&1 || :
				break
			fi
			sleep 1
		done
		_last_crashes=0
		for _j in $(seq 1 60); do
			_cur_crashes="$(dmesg 2>/dev/null | grep -c 'handling crash #' || echo 0)"
			if [ "${_cur_crashes:-0}" -gt "${_last_crashes:-0}" ] 2>/dev/null; then
				_last_crashes="$_cur_crashes"
				for _w in $(seq 1 20); do
					[ "$(cat /sys/class/remoteproc/remoteproc0/state 2>/dev/null || :)" = "running" ] && break
					sleep 1
				done
				sleep 4
				if [ -x /etc/init.d/zte_topsw_nwinfo ]; then
					/etc/init.d/zte_topsw_nwinfo stop >/dev/null 2>&1 || killall zte_topsw_nwinfo 2>/dev/null || :
					sleep 1
					/etc/init.d/zte_topsw_nwinfo start >/dev/null 2>&1 || :
				fi
			fi
			sleep 2
		done
	) >/dev/null 2>&1 </dev/null &
}

install_stock_devui_hook() {
	# Non-destructively inject "重启至 OpenWrt" button into Stock ZTE OS's power-key long-press popup
	# via tmpfs bind-mounts in RAM (zero writes to /zteoverlay or Stock binaries on flash).
	_hook_so="$CUSTOM_BASE/bin/libu60_stock_hook.so"
	[ -s "$_hook_so" ] || return 0
	[ -x "$CUSTOM_BASE/current/sbin/procd" ] || return 0
	[ -x /usr/bin/zte_topsw_devui ] || return 0

	_hdir="/tmp/.u60-stock-ui"
	mkdir -p "$_hdir" 2>/dev/null || return 0

	if [ -f /etc/init.d/zte_topsw_devui ] && ! grep -q "libu60_stock_hook" /etc/init.d/zte_topsw_devui 2>/dev/null; then
		cat > "$_hdir/zte_topsw_devui.init" <<'EOF'
#!/bin/sh /etc/rc.common

USE_PROCD=1
START=48
STOP=99
PROG=/usr/bin/zte_topsw_devui

start_service() {
	procd_open_instance
	if [ -s /data/openwrt-custom/bin/libu60_stock_hook.so ]; then
		procd_set_param env LD_PRELOAD=/data/openwrt-custom/bin/libu60_stock_hook.so
	fi
	procd_set_param command "$PROG"
	procd_set_param respawn
	procd_close_instance
}

reload_service() {
	restart
}
EOF
		chmod 0755 "$_hdir/zte_topsw_devui.init"
		mount --bind "$_hdir/zte_topsw_devui.init" /etc/init.d/zte_topsw_devui 2>/dev/null || :
	fi

	if [ -f /usr/ui/startdui.sh ] && ! grep -q "libu60_stock_hook" /usr/ui/startdui.sh 2>/dev/null; then
		cat > "$_hdir/startdui.sh" <<'EOF'
#!/bin/sh
killall -9 zte_topsw_devui 2>/dev/null || :
echo devui-up > /dev/kmsg 2>/dev/null || :
if [ -s /data/openwrt-custom/bin/libu60_stock_hook.so ]; then
	LD_PRELOAD=/data/openwrt-custom/bin/libu60_stock_hook.so /usr/bin/zte_topsw_devui &
else
	/usr/bin/zte_topsw_devui &
fi
EOF
		chmod 0755 "$_hdir/startdui.sh"
		mount --bind "$_hdir/startdui.sh" /usr/ui/startdui.sh 2>/dev/null || :
	fi
}

choose_stock() {
	reason="$1"
	echo "stock" > "$DECISION_FILE"
	if [ -n "$reason" ]; then
		echo "$reason" > "$STATE_DIR/last_fallback_reason"
		echo "STOCK ($reason)" > "$STATE_DIR/last_boot_status"
		echo "[u60-boot] Booting Stock B31 ($reason)" > /dev/kmsg 2>/dev/null || :
	fi
	install_stock_devui_hook
	start_stock_ssr_guard
	sync
	exit 0
}

# 1. Explicit DISABLE sentinel file
if [ -f "$CUSTOM_BASE/DISABLE" ]; then
	choose_stock "DISABLE_sentinel_present"
fi

# 2. Hardware reset key override (gpio93 / rst-key active-low)
if [ -r /sys/kernel/debug/gpio ] && grep -qE 'gpio-93[[:space:]].*\bin[[:space:]]+lo\b' /sys/kernel/debug/gpio 2>/dev/null; then
	echo "stock" > "$STATE_DIR/boot_mode"
	echo "0" > "$STATE_DIR/boot_fail_count"
	choose_stock "hardware_rst_key_pressed"
fi

# 3. Verify custom rootfs exists and has executable procd
if [ ! -x "$CUSTOM_BASE/current/sbin/procd" ]; then
	choose_stock "custom_rootfs_missing"
fi

mode="$(cat "$STATE_DIR/boot_mode" 2>/dev/null || echo stock)"

start_bootsplash() {
	echo "0|初始化基带" > /tmp/.u60-boot-stage 2>/dev/null || :
	for _bs in "$CUSTOM_BASE/bin/u60-bootsplash" "$CUSTOM_BASE/current/usr/sbin/u60-bootsplash"; do
		if [ -x "$_bs" ]; then
			"$_bs" >/dev/null 2>&1 </dev/null &
			echo "$!" > /tmp/.u60-bootsplash.pid 2>/dev/null || :
			break
		fi
	done
}

case "$mode" in
	once)
		# Atomically disarm to stock BEFORE starting custom userspace so any hard reset boots stock
		echo "stock" > "$STATE_DIR/boot_mode"
		echo "STARTING_ONCE" > "$STATE_DIR/last_boot_status"
		echo "none" > "$STATE_DIR/last_fallback_reason"
		sync
		echo "custom" > "$DECISION_FILE"
		start_bootsplash
		echo "[u60-boot] One-shot mode armed -> taking over boot with OpenWrt 25.12.6" > /dev/kmsg 2>/dev/null || :
		;;
	persistent)
		fails="$(cat "$STATE_DIR/boot_fail_count" 2>/dev/null || echo 0)"
		case "$fails" in ''|*[!0-9]*) fails=0 ;; esac
		if [ "$fails" -ge 2 ]; then
			echo "stock" > "$STATE_DIR/boot_mode"
			echo "0" > "$STATE_DIR/boot_fail_count"
			choose_stock "exceeded_max_boot_failures_${fails}"
		fi
		echo "$((fails + 1))" > "$STATE_DIR/boot_fail_count"
		echo "STARTING_PERSISTENT (attempt $((fails + 1)))" > "$STATE_DIR/last_boot_status"
		sync
		echo "custom" > "$DECISION_FILE"
		start_bootsplash
		echo "[u60-boot] Persistent mode (attempt $((fails + 1))) -> taking over boot with OpenWrt 25.12.6" > /dev/kmsg 2>/dev/null || :
		;;
	*)
		echo "stock" > "$DECISION_FILE"
		echo "STOCK_NORMAL" > "$STATE_DIR/last_boot_status"
		install_stock_devui_hook
		start_stock_ssr_guard
		;;
esac
