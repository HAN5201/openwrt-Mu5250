/*
 * bootsplash_main.c - Early-Boot 60 FPS Native DRM Vector Splash & Stage Animator
 *
 * Launched at S03 (~3.5s after power-on) by decide-boot.sh when booting OpenWrt.
 * Smoothly fades in from the black bootloader frame, renders a breathing luminous
 * OpenWrt vector emblem, live stage status ("初始化基带" -> "加载 WIFI 驱动" -> "启动服务")
 * with smooth progress bar, and classic Xiaomi-style 6 scrolling/blinking wave dots
 * at the bottom until u60-screen-ui takes over /dev/dri/card0 seamlessly.
 *
 * SPDX-License-Identifier: MIT
 */

#include "gfx.h"
#include "drm_disp.h"
#include "backlight.h"

#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

static volatile sig_atomic_t g_stop = 0;

static void on_sig(int sig)
{
    (void)sig;
    g_stop = 1;
}

static uint64_t monotonic_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000ULL + (uint64_t)(ts.tv_nsec / 1000000L);
}

static gfx_col_t lerp_rgb(gfx_col_t a, gfx_col_t b, float t)
{
    if (t <= 0.0f) return a;
    if (t >= 1.0f) return b;
    int ar = (int)((a >> 16) & 0xff), ag = (int)((a >> 8) & 0xff), ab = (int)(a & 0xff);
    int br = (int)((b >> 16) & 0xff), bg = (int)((b >> 8) & 0xff), bb = (int)(b & 0xff);
    int r = ar + (int)((float)(br - ar) * t + 0.5f);
    int g = ag + (int)((float)(bg - ag) * t + 0.5f);
    int bl = ab + (int)((float)(bb - ab) * t + 0.5f);
    if (r < 0) r = 0; else if (r > 255) r = 255;
    if (g < 0) g = 0; else if (g > 255) g = 255;
    if (bl < 0) bl = 0; else if (bl > 255) bl = 255;
    return RGB(r, g, bl);
}

static const char *stage_default_label(int st)
{
    switch (st) {
    case 0:  return "初始化基带";
    case 1:  return "加载 WIFI 驱动";
    default: return "启动服务";
    }
}

static void read_boot_stage(int *out_stage, char *out_label, size_t label_sz)
{
    static const char *const paths[] = {
        "/tmp/.u60-boot-stage",
        "/proc/1/root/tmp/.u60-boot-stage",
        NULL
    };
    for (int i = 0; paths[i]; i++) {
        int fd = open(paths[i], O_RDONLY | O_CLOEXEC);
        if (fd < 0) continue;
        char buf[128];
        ssize_t n = read(fd, buf, sizeof(buf) - 1);
        close(fd);
        if (n <= 0) continue;
        buf[n] = '\0';
        for (ssize_t k = 0; k < n; k++) {
            if (buf[k] == '\r' || buf[k] == '\n') {
                buf[k] = '\0';
                break;
            }
        }
        int st = atoi(buf);
        if (st < 0) st = 0;
        if (st > 3) st = 3;
        *out_stage = st;
        char *bar = strchr(buf, '|');
        if (bar && bar[1] != '\0') {
            snprintf(out_label, label_sz, "%s", bar + 1);
        } else {
            snprintf(out_label, label_sz, "%s", stage_default_label(st));
        }
        return;
    }
}

static void render_bootsplash_frame(gfx_ctx_t *g,
                                    uint32_t elapsed_ms,
                                    float progress_pct,
                                    const char *stage_label,
                                    float label_fade)
{
    gfx_begin(g);

    /* Global 420ms smoothstep fade-in from pure black bootloader screen */
    float fade = (elapsed_ms >= 420U) ? 1.0f : ((float)elapsed_ms / 420.0f);
    fade = fade * fade * (3.0f - 2.0f * fade);

    float t_sec = (float)elapsed_ms * 0.001f;
    float breath = 0.5f + 0.5f * sinf(t_sec * 2.3f);

    /* 1. Deep Midnight Obsidian Vertical Gradient */
    gfx_col_t top_c = lerp_rgb(RGB(0, 0, 0), RGB(3, 8, 20), fade);
    gfx_col_t bot_c = lerp_rgb(RGB(0, 0, 0), RGB(6, 15, 34), fade);
    gfx_clear_gradient(g, top_c, bot_c);

    /* 2. Upper-Center Luminous Orbital Emblem + Vector OpenWrt Mark (cx=160, cy=146) */
    const float cx = 160.0f;
    const float cy = 146.0f;

    /* Multi-layered soft ambient aura */
    int aura_a1 = (int)((14.0f + 10.0f * breath) * fade);
    int aura_a2 = (int)((22.0f + 14.0f * breath) * fade);
    gfx_disc(g, cx, cy, 66.0f + 3.0f * breath, RGB(14, 165, 233), aura_a1);
    gfx_disc(g, cx, cy, 50.0f + 2.0f * breath, RGB(56, 189, 248), aura_a2);

    /* Matte dark emblem medallion */
    gfx_disc(g, cx, cy, 38.0f, RGB(8, 18, 38), (int)(235.0f * fade));
    gfx_ring_arc(g, cx, cy, 39.5f, 2.2f, 0.0f, 360.0f, RGB(30, 58, 95), (int)(110.0f * fade));

    /* Dual orbiting luminous comet arcs around the medallion */
    float orbit_deg = fmodf(t_sec * 108.0f, 360.0f);
    gfx_ring_arc(g, cx, cy, 39.8f, 2.6f, orbit_deg, 105.0f,
                 RGB(56, 189, 248), (int)(235.0f * fade));
    gfx_ring_arc(g, cx, cy, 39.8f, 2.2f, fmodf(orbit_deg + 180.0f, 360.0f), 72.0f,
                 RGB(129, 140, 248), (int)(165.0f * fade));

    /* Crisp Geometric OpenWrt Wireless Emblem inside medallion */
    /* Outer broken C-ring (gap at top 12 o'clock: 44 deg .. 316 deg) */
    gfx_ring_arc(g, cx, cy + 3.0f, 15.5f, 2.6f, 44.0f, 272.0f,
                 RGB(224, 242, 254), (int)(245.0f * fade));
    /* Two radiating wireless signal arcs above the center */
    int wave_a1 = (int)((185.0f + 70.0f * sinf(t_sec * 3.6f)) * fade);
    int wave_a2 = (int)((185.0f + 70.0f * sinf(t_sec * 3.6f - 0.9f)) * fade);
    gfx_ring_arc(g, cx, cy + 4.0f, 11.2f, 2.2f, 322.0f, 76.0f,
                 RGB(56, 189, 248), wave_a1);
    gfx_ring_arc(g, cx, cy + 4.0f, 18.8f, 2.2f, 326.0f, 68.0f,
                 RGB(125, 211, 252), wave_a2);
    /* Core transmitter node */
    gfx_disc(g, cx, cy + 4.5f, 2.8f, RGB(240, 249, 255), (int)(250.0f * fade));

    /* 3. Brand Title & Hardware Subtitle */
    gfx_text_vcenter(g, FONT_UI_BOLD, 25, 160, 218,
                     "OpenWrt", RGB(248, 250, 252), (int)(250.0f * fade), ALIGN_CENTER);
    gfx_text_vcenter(g, FONT_UI, 12, 160, 246,
                     "U60 Pro  ·  5G VoNR  ·  Wi-Fi 7",
                     RGB(100, 116, 139), (int)(225.0f * fade), ALIGN_CENTER);

    /* 4. Real-Time Boot Stage Caption + Sleek Luminous Progress Bar */
    int lbl_alpha = (int)(230.0f * fade * label_fade);
    if (lbl_alpha > 0 && stage_label && stage_label[0]) {
        gfx_text_vcenter(g, FONT_UI, 14, 160, 354,
                         stage_label, RGB(203, 213, 225), lbl_alpha, ALIGN_CENTER);
    }

    const int bar_x = 68, bar_y = 376, bar_w = 184, bar_h = 4;
    gfx_round_rect(g, bar_x, bar_y, bar_w, bar_h, 2,
                   RGB(19, 34, 58), (int)(210.0f * fade), 0, 0);

    if (progress_pct < 2.0f) progress_pct = 2.0f;
    if (progress_pct > 100.0f) progress_pct = 100.0f;
    int fill_w = (int)((float)bar_w * (progress_pct / 100.0f) + 0.5f);
    if (fill_w < 6) fill_w = 6;
    if (fill_w > bar_w) fill_w = bar_w;

    gfx_round_rect(g, bar_x, bar_y, fill_w, bar_h, 2,
                   RGB(56, 189, 248), (int)(240.0f * fade), 0, 0);
    /* Soft luminous leading tip on progress bar */
    float tip_x = (float)(bar_x + fill_w - 2);
    float tip_y = (float)bar_y + 2.0f;
    gfx_disc(g, tip_x, tip_y, 5.5f, RGB(56, 189, 248), (int)(65.0f * fade));
    gfx_disc(g, tip_x, tip_y, 2.0f, RGB(240, 249, 255), (int)(220.0f * fade));

    /* 5. Bottom Classic Xiaomi-Style 6 Scrolling & Blinking Chaser Dots (y = 434) */
    const float dot_y = 434.0f;
    const float dot_gap = 13.0f;
    /* Wave head sweeps across [-0.8 .. 6.8] over 1.28s for a crisp Xiaomi chaser rhythm */
    float cycle = fmodf(t_sec / 1.28f, 1.0f);
    float head = -0.8f + cycle * 7.6f;

    for (int i = 0; i < 6; i++) {
        float dx = 160.0f + ((float)i - 2.5f) * dot_gap;
        float dist = head - (float)i; /* >0 means head already passed dot i (trailing tail) */
        float intensity = 0.0f;

        if (dist >= -0.85f && dist < 0.0f) {
            /* Crisp leading approach */
            float u = 1.0f + (dist / 0.85f);
            intensity = u * u;
        } else if (dist >= 0.0f && dist <= 2.35f) {
            /* Smooth comet tail across ~2.3 dots behind head */
            float u = 1.0f - (dist / 2.35f);
            intensity = u * u;
        }

        /* Gentle ambient shimmer even on resting dots */
        float base_pulse = 0.5f + 0.5f * sinf(t_sec * 3.0f - (float)i * 0.55f);
        float radius = 2.15f + 1.45f * intensity;

        if (intensity > 0.15f) {
            gfx_disc(g, dx, dot_y, radius + 2.8f, RGB(56, 189, 248),
                     (int)(46.0f * intensity * fade));
        }

        gfx_col_t rest_col = lerp_rgb(RGB(38, 54, 78), RGB(56, 78, 110), base_pulse);
        gfx_col_t peak_col = (intensity > 0.72f)
            ? lerp_rgb(RGB(56, 189, 248), RGB(240, 249, 255), (intensity - 0.72f) / 0.28f)
            : lerp_rgb(rest_col, RGB(56, 189, 248), intensity / 0.72f);

        int dot_alpha = (int)((115.0f + 140.0f * intensity) * fade);
        if (dot_alpha > 255) dot_alpha = 255;
        gfx_disc(g, dx, dot_y, radius, peak_col, dot_alpha);
    }
}

int main(int argc, char **argv)
{
    /* Optional offline preview mode: u60-bootsplash --preview /tmp/out.bmp [stage] [ms] */
    if (argc >= 3 && strcmp(argv[1], "--preview") == 0) {
        if (gfx_fonts_init() != 0) {
            fprintf(stderr, "bootsplash: gfx_fonts_init failed\n");
            return 1;
        }
        int st = (argc >= 4) ? atoi(argv[3]) : 1;
        uint32_t ms = (argc >= 5) ? (uint32_t)strtoul(argv[4], NULL, 10) : 1650U;
        float pct = (st == 0) ? 24.0f : ((st == 1) ? 58.0f : 88.0f);
        gfx_ctx_t *g = calloc(1, sizeof(*g));
        if (!g) return 1;
        render_bootsplash_frame(g, ms, pct, stage_default_label(st), 1.0f);
        int rc = gfx_dump_bmp(g, argv[2]);
        free(g);
        gfx_fonts_close();
        return rc == 0 ? 0 : 1;
    }

    signal(SIGTERM, on_sig);
    signal(SIGINT,  on_sig);
    signal(SIGHUP,  on_sig);

    /* Wait briefly if /dev/dri/card0 is still registering at early S03 */
    drm_disp_t disp;
    int drm_ok = -1;
    for (int retry = 0; retry < 25 && !g_stop; retry++) {
        if (drm_disp_init(&disp) == 0) {
            drm_ok = 0;
            break;
        }
        usleep(100000);
    }
    if (drm_ok != 0)
        return 1;

    backlight_init();
    if (backlight_get() <= 0) {
        int saved_pct = 55;
        FILE *scf = fopen("/data/openwrt-custom/state/screen.conf", "r");
        if (scf) {
            char sln[96];
            while (fgets(sln, sizeof(sln), scf)) {
                int v = 0;
                if (sscanf(sln, "brightness=%d", &v) == 1 && v >= 5 && v <= 100) {
                    saved_pct = v;
                    break;
                }
            }
            fclose(scf);
        }
        backlight_set(saved_pct);
    }

    if (gfx_fonts_init() != 0) {
        drm_disp_close(&disp);
        return 1;
    }

    gfx_ctx_t *g = calloc(1, sizeof(*g));
    if (!g) {
        gfx_fonts_close();
        drm_disp_close(&disp);
        return 1;
    }

    uint64_t t0 = monotonic_ms();
    uint64_t prev_ms = t0;
    int cur_stage = 0;
    int shown_stage = 0;
    char cur_label[64];
    snprintf(cur_label, sizeof(cur_label), "%s", stage_default_label(0));
    uint64_t stage_change_ms = t0;
    uint64_t last_poll_ms = 0;
    float progress = 4.0f;

    /* Render at ~40 FPS (25ms frame pacing) with a 90s safety auto-exit ceiling */
    while (!g_stop) {
        uint64_t now = monotonic_ms();
        uint64_t elapsed = now - t0;
        if (elapsed > 90000ULL)
            break;

        float dt = (float)(now - prev_ms) * 0.001f;
        if (dt < 0.001f) dt = 0.001f;
        if (dt > 0.100f) dt = 0.100f;
        prev_ms = now;

        if (now - last_poll_ms >= 100ULL) {
            last_poll_ms = now;
            int new_st = cur_stage;
            char new_lbl[64];
            new_lbl[0] = '\0';
            read_boot_stage(&new_st, new_lbl, sizeof(new_lbl));
            if (new_st != cur_stage || (new_lbl[0] && strcmp(new_lbl, cur_label) != 0)) {
                cur_stage = new_st;
                if (new_lbl[0])
                    snprintf(cur_label, sizeof(cur_label), "%s", new_lbl);
                if (cur_stage != shown_stage) {
                    shown_stage = cur_stage;
                    stage_change_ms = now;
                }
            }
        }

        /* Smooth stage-aware progress floor & asymptotic ceiling so bar never freezes */
        float stage_floor = 6.0f, stage_ceil = 35.0f, creep_rate = 2.2f;
        if (cur_stage == 1) {
            stage_floor = 38.0f; stage_ceil = 75.0f; creep_rate = 3.2f;
        } else if (cur_stage == 2) {
            stage_floor = 78.0f; stage_ceil = 97.0f; creep_rate = 3.8f;
        } else if (cur_stage >= 3) {
            stage_floor = 100.0f; stage_ceil = 100.0f; creep_rate = 12.0f;
        }

        if (progress < stage_floor) {
            progress += (stage_floor - progress) * fminf(1.0f, dt * 6.5f);
        } else if (progress < stage_ceil) {
            float rem = stage_ceil - progress;
            progress += rem * fminf(1.0f, dt * 0.22f * creep_rate);
        }

        float lbl_fade = 1.0f;
        if (now > stage_change_ms && (now - stage_change_ms) < 200ULL) {
            lbl_fade = 0.25f + 0.75f * ((float)(now - stage_change_ms) / 200.0f);
        }

        render_bootsplash_frame(g, (uint32_t)elapsed, progress, cur_label, lbl_fade);
        gfx_present(g, &disp);

        uint64_t frame_took = monotonic_ms() - now;
        if (frame_took < 25ULL && !g_stop)
            usleep((useconds_t)((25ULL - frame_took) * 1000ULL));
    }

    /* IMPORTANT: Do NOT blank the panel on normal exit so u60-screen-ui takes over with zero flicker! */
    free(g);
    gfx_fonts_close();
    drm_disp_close(&disp);
    return 0;
}
