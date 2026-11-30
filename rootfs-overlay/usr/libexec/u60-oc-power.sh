#!/bin/sh
# Race-free serialized OpenClash standby pause/resume helper for ZTE U60 Pro
set -u

ACTION="${1:-}"
WANT_FILE="/tmp/u60-oc-power.want"
PAUSED_FILE="/tmp/u60-oc-paused-sleep"
TRANS_FILE="/tmp/u60-oc-transitioning"
LOCK_FILE="/tmp/u60-oc-power.lock"

[ -x /etc/init.d/openclash ] || exit 0

case "$ACTION" in
	pause)
		echo "pause" > "$WANT_FILE"
		date +%s > "$PAUSED_FILE" 2>/dev/null || echo 1 > "$PAUSED_FILE"
		;;
	resume)
		echo "resume" > "$WANT_FILE"
		;;
	*)
		exit 1
		;;
esac

exec 9>"$LOCK_FILE"
flock -w 90 9 || exit 0

CUR_WANT="$(cat "$WANT_FILE" 2>/dev/null || :)"
[ "$CUR_WANT" = "$ACTION" ] || exit 0

hold_wl() {
	echo 1 > "$TRANS_FILE" 2>/dev/null || :
	[ -w /sys/power/wake_lock ] && echo "u60_oc_transition" > /sys/power/wake_lock 2>/dev/null || :
}

release_wl() {
	rm -f "$TRANS_FILE" 2>/dev/null || :
	[ -w /sys/power/wake_unlock ] && echo "u60_oc_transition" > /sys/power/wake_unlock 2>/dev/null || :
}

trap release_wl EXIT INT TERM

if [ "$ACTION" = "pause" ]; then
	# Abort pause if USB power/partner appeared or resume was requested while waiting on lock
	usb_on="$(cat /sys/class/power_supply/usb/online 2>/dev/null || echo 0)"
	case "$(cat /sys/class/typec/port0/power_role 2>/dev/null || :)" in
		*"[source]"*) usb_on="0" ;;
	esac
	if [ "$usb_on" = "1" ] || [ -e /sys/class/typec/port0/port0-partner ] || [ ! -f "$PAUSED_FILE" ]; then
		rm -f "$PAUSED_FILE" 2>/dev/null || :
		echo "resume" > "$WANT_FILE"
		exit 0
	fi
	if [ "$(uci -q get openclash.config.enable 2>/dev/null || echo 0)" != "1" ]; then
		rm -f "$PAUSED_FILE" 2>/dev/null || :
		exit 0
	fi
	if pidof clash clash_meta mihomo >/dev/null 2>&1; then
		hold_wl
		/etc/init.d/openclash stop >/dev/null 2>&1 || :
	fi
	# If resume arrived while openclash stop was running, immediately bring it back up!
	if [ "$(cat "$WANT_FILE" 2>/dev/null || :)" = "resume" ]; then
		hold_wl
		if [ "$(uci -q get openclash.config.enable 2>/dev/null || echo 0)" = "1" ] && \
		   ! pidof clash clash_meta mihomo >/dev/null 2>&1; then
			/etc/init.d/openclash start >/dev/null 2>&1 || :
		fi
		rm -f "$PAUSED_FILE" 2>/dev/null || :
	fi
elif [ "$ACTION" = "resume" ]; then
	if [ "$(uci -q get openclash.config.enable 2>/dev/null || echo 0)" = "1" ]; then
		hold_wl
		# Wait briefly if a prior procd openclash instance is still releasing its lock
		for _w in 1 2 3 4 5; do
			pgrep -f '/usr/share/openclash/openclash.sh' >/dev/null 2>&1 || break
			sleep 1
		done
		if ! pidof clash clash_meta mihomo >/dev/null 2>&1; then
			/etc/init.d/openclash start >/dev/null 2>&1 || :
		elif [ -x /etc/openclash/custom/openclash_custom_firewall_rules.sh ]; then
			/etc/openclash/custom/openclash_custom_firewall_rules.sh >/dev/null 2>&1 || :
		fi
	fi
	rm -f "$PAUSED_FILE" 2>/dev/null || :
fi

exit 0
