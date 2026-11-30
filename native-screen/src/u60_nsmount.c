#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <sched.h>
#include <stdio.h>
#include <string.h>
#include <sys/mount.h>
#include <unistd.h>

/*
 * Enters PID 1's mount namespace (/proc/1/ns/mnt) and bind-mounts <src> onto <dst>.
 * Used during live OpenWrt hot-updates so stock zte_ubus_bsp_usb immediately invokes
 * our software-path USB gadget switcher without requiring a device reboot.
 */
int main(int argc, char **argv) {
	if (argc != 3) {
		fprintf(stderr, "Usage: %s <src-in-init-ns> <dst-in-init-ns>\n", argv[0]);
		return 2;
	}
	int fd = open("/proc/1/ns/mnt", O_RDONLY | O_CLOEXEC);
	if (fd < 0) {
		fprintf(stderr, "open(/proc/1/ns/mnt): %s\n", strerror(errno));
		return 1;
	}
	if (setns(fd, CLONE_NEWNS) < 0) {
		fprintf(stderr, "setns(CLONE_NEWNS): %s\n", strerror(errno));
		close(fd);
		return 1;
	}
	close(fd);

	(void)umount2(argv[2], MNT_DETACH);
	if (mount(argv[1], argv[2], NULL, MS_BIND, NULL) < 0) {
		fprintf(stderr, "mount(MS_BIND %s -> %s): %s\n", argv[1], argv[2], strerror(errno));
		return 1;
	}
	return 0;
}
