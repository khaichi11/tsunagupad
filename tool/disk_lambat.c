/* Disk yang tersendat untuk tool/uji_berkas.mjs: baca, tulis, dan pemindahan potongan berkas
 * masuk, dan berkas yang namanya diawali "lambat-", tertahan sekian ms. Lamanya dibaca dari
 * berkas DISK_LAMBAT setiap kali, jadi bisa diubah selagi program jalan.
 *   cc -O1 -shared -fPIC -o disk_lambat.so tool/disk_lambat.c      lalu LD_PRELOAD
 * SPDX-License-Identifier: MIT
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static void tahan(const char *jalur)
{
    const char *setelan = getenv("DISK_LAMBAT");
    if (!setelan || (!strstr(jalur, "/lambat-") && !strstr(jalur, ".part")))
        return;
    int ms = 0;
    FILE *f = fopen(setelan, "r");
    if (f && fscanf(f, "%d", &ms) != 1)
        ms = 0;
    if (f)
        fclose(f);
    usleep((useconds_t) ms * 1000);
}

static void tahan_fd(int fd)
{
    char tautan[64], jalur[4096];
    if (fd < 3)
        return;
    snprintf(tautan, sizeof tautan, "/proc/self/fd/%d", fd);
    ssize_t n = readlink(tautan, jalur, sizeof jalur - 1);
    if (n <= 0)
        return;
    jalur[n] = 0;
    tahan(jalur);
}

ssize_t write(int fd, const void *b, size_t n)
{
    static ssize_t (*asli)(int, const void *, size_t);
    if (!asli)
        asli = dlsym(RTLD_NEXT, "write");
    tahan_fd(fd);
    return asli(fd, b, n);
}

ssize_t read(int fd, void *b, size_t n)
{
    static ssize_t (*asli)(int, void *, size_t);
    if (!asli)
        asli = dlsym(RTLD_NEXT, "read");
    tahan_fd(fd);
    return asli(fd, b, n);
}

int rename(const char *dari, const char *ke)
{
    static int (*asli)(const char *, const char *);
    if (!asli)
        asli = dlsym(RTLD_NEXT, "rename");
    tahan(dari);
    return asli(dari, ke);
}
