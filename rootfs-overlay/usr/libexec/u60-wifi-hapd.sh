#!/bin/sh
# Unified Single-Process Multi-Interface Wi-Fi 7 (2.4G / 5G / 6G 320MHz EHT) hostapd launcher
# Passing wlan0.conf + wlan2.conf to ONE hostapd instance enables IEEE 802.11ax/be Co-Located RNR
# (Reduced Neighbor Report, Element 201) so 2.4G/5G beacons advertise 6 GHz AP out-of-band!
set -u

mkdir -p /var/run/hostapd

CONFS=""
NEED_WLAN2=0
if [ -f /var/run/hostapd-u60/wlan2.conf ]; then
	NEED_WLAN2=1
	CONFS="/var/run/hostapd-u60/wlan2.conf"
fi
if [ -f /var/run/hostapd-u60/wlan0.conf ]; then
	CONFS="$CONFS /var/run/hostapd-u60/wlan0.conf"
fi

[ -n "$CONFS" ] || exit 0

attempt=0
while [ ! -d /sys/class/net/wlan0 ] || [ ! -d /sys/class/net/br-lan ]; do
	attempt=$((attempt + 1))
	[ "$attempt" -lt 30 ] || exit 1
	sleep 1
done

PHY="$(ls /sys/class/ieee80211 2>/dev/null | head -n 1 || echo phy0)"
CC="$(uci -q get u60_wifi.global.country_code 2>/dev/null || echo US)"
[ -n "$CC" ] && iw reg set "$CC" 2>/dev/null || :
if [ "$NEED_WLAN2" = "1" ] && [ ! -d /sys/class/net/wlan2 ]; then
	iw phy "$PHY" interface add wlan2 type __ap 2>/dev/null || :
	_m5="$(sed -n "/config wifi-iface 'main_5g'/,/^config /s/.*option macaddr '\([^']*\)'.*/\1/p" /proc/1/root/etc/config/wireless 2>/dev/null | head -n 1 | tr 'A-F' 'a-f')"
	[ -n "$_m5" ] || _m5="5c:7d:ae:2f:ab:fe"
	ip link set dev wlan2 address "$_m5" 2>/dev/null || :
fi

for IFACE in wlan2 wlan0; do
	rm -f "/var/run/hostapd/${IFACE}" 2>/dev/null || :
	if [ -f "/var/run/hostapd-u60/${IFACE}.conf" ] && [ -d "/sys/class/net/${IFACE}" ]; then
		ip link set dev "$IFACE" down 2>/dev/null || :
		ip link set dev "$IFACE" nomaster 2>/dev/null || :
		iw dev "$IFACE" set type __ap 2>/dev/null || :
	elif [ -d "/sys/class/net/${IFACE}" ]; then
		if [ "$IFACE" != "wlan0" ] || [ ! -f "/var/run/hostapd-u60/wpa_supplicant-wlan0.conf" ]; then
			ip link set dev "$IFACE" down 2>/dev/null || :
			ip link set dev "$IFACE" nomaster 2>/dev/null || :
		fi
	fi
done

if [ -f /var/run/hostapd-u60/wpa_supplicant-wlan0.conf ]; then
	# WCN7851 WISP STA+SAP mode: let wlan0 STA associate first so qcacld-3.0 never deadlocks
	# trying to CSA an already-beaconing SAP, then align 5 GHz wlan2 SAP onto STA's exact channel (SCC).
	w_try=0
	while [ "$w_try" -lt 7 ]; do
		if iw dev wlan0 link 2>/dev/null | grep -q "Connected to "; then
			break
		fi
		w_try=$((w_try + 1))
		sleep 1
	done
	if [ -f /var/run/hostapd-u60/wlan2.conf ] && grep -q '^hw_mode=a$' /var/run/hostapd-u60/wlan2.conf && ! grep -q '^op_class=13' /var/run/hostapd-u60/wlan2.conf; then
		STA_FREQ="$(iw dev wlan0 link 2>/dev/null | awk '/freq:/ {print int($2); exit}')"
		if [ -n "$STA_FREQ" ] && { { [ "$STA_FREQ" -ge 5180 ] && [ "$STA_FREQ" -le 5240 ]; } || { [ "$STA_FREQ" -ge 5745 ] && [ "$STA_FREQ" -le 5805 ]; }; }; then
			STA_CH=$(( (STA_FREQ - 5000) / 5 ))
			if [ "$STA_CH" -le 48 ]; then
				STA_SEG0=42
				PLUS=$(( ((STA_CH - 36) / 4) % 2 ))
			else
				STA_SEG0=155
				PLUS=$(( ((STA_CH - 149) / 4) % 2 ))
			fi
			if [ "$PLUS" -eq 0 ]; then
				HT_CAP='[HT40+][HT40-][SHORT-GI-20][SHORT-GI-40]'
			else
				HT_CAP='[HT40-][HT40+][SHORT-GI-20][SHORT-GI-40]'
			fi
			sed -i \
				-e "s/^channel=.*/channel=${STA_CH}/" \
				-e "s/^ht_capab=.*/ht_capab=${HT_CAP}/" \
				-e "s/^vht_oper_chwidth=.*/vht_oper_chwidth=1/" \
				-e "s/^he_oper_chwidth=.*/he_oper_chwidth=1/" \
				-e "s/^eht_oper_chwidth=.*/eht_oper_chwidth=1/" \
				-e "s/^vht_oper_centr_freq_seg0_idx=.*/vht_oper_centr_freq_seg0_idx=${STA_SEG0}/" \
				-e "s/^he_oper_centr_freq_seg0_idx=.*/he_oper_centr_freq_seg0_idx=${STA_SEG0}/" \
				-e "s/^eht_oper_centr_freq_seg0_idx=.*/eht_oper_centr_freq_seg0_idx=${STA_SEG0}/" \
				/var/run/hostapd-u60/wlan2.conf 2>/dev/null || :
		fi
	fi
else
	sleep 2
fi
# Prefer Qualcomm's official WCN7851 / qcacld-3.0 vendor hostapd (properly handles 160MHz DFS CAC,
# firmware probe-response offload, EHT RSNXE & iOS WPA3-SAE/PMF handshake without getting stuck in UNINITIALIZED)
if [ -x /proc/1/root/usr/sbin/hostapd ] && [ -x /proc/1/root/lib/ld-musl-aarch64.so.1 ]; then
	# shellcheck disable=SC2086
	exec /proc/1/root/lib/ld-musl-aarch64.so.1 --library-path /proc/1/root/usr/lib:/proc/1/root/lib /proc/1/root/usr/sbin/hostapd $CONFS
fi
# shellcheck disable=SC2086
exec /usr/sbin/hostapd $CONFS
