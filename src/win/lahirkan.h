/* Menjalankan program anak, dipakai tsunagupad.exe dan tsunagupad-tray.exe.
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <windows.h>

/* CreateProcessW yang hanya mewariskan ketiga pegangan ini (masuk, keluar, galat; boleh NULL).
 * Tanpa batas itu anaknya ikut memegang semua soket dan pipa yang sedang terbuka: sambungan
 * yang ditutup tidak benar-benar putus dan pipa tidak pernah habis selama anak itu hidup. */
BOOL win_lahirkan(wchar_t *baris, DWORD bendera, HANDLE masuk, HANDLE keluar, HANDLE galat,
                  PROCESS_INFORMATION *pi);
