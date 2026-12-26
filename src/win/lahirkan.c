/* SPDX-License-Identifier: MIT */
#include "lahirkan.h"

BOOL win_lahirkan(wchar_t *baris, DWORD bendera, HANDLE masuk, HANDLE keluar, HANDLE galat,
                  PROCESS_INFORMATION *pi)
{
    HANDLE ini = GetCurrentProcess(), asal[] = { masuk, keluar, galat }, waris[3] = { 0 }, daftar[3];
    SIZE_T n = 0, besar = 0;
    for (int i = 0; i < 3; i++)
        if (asal[i] && asal[i] != INVALID_HANDLE_VALUE &&
            DuplicateHandle(ini, asal[i], ini, &waris[i], 0, TRUE, DUPLICATE_SAME_ACCESS))
            daftar[n++] = waris[i];

    InitializeProcThreadAttributeList(NULL, 1, 0, &besar);
    LPPROC_THREAD_ATTRIBUTE_LIST sifat = HeapAlloc(GetProcessHeap(), 0, besar);
    STARTUPINFOEXW si = { .StartupInfo.cb = sizeof si, .lpAttributeList = sifat };
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = waris[0];
    si.StartupInfo.hStdOutput = waris[1];
    si.StartupInfo.hStdError = waris[2];
    BOOL ok = sifat && InitializeProcThreadAttributeList(sifat, 1, 0, &besar);
    DWORD sebab = GetLastError();
    if (ok) {
        ok = (!n || UpdateProcThreadAttribute(sifat, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, daftar,
                                              n * sizeof *daftar, NULL, NULL)) &&
             CreateProcessW(NULL, baris, NULL, NULL, n > 0, bendera | EXTENDED_STARTUPINFO_PRESENT, NULL, NULL,
                            &si.StartupInfo, pi);
        sebab = GetLastError();
        DeleteProcThreadAttributeList(sifat);
    }
    if (sifat)
        HeapFree(GetProcessHeap(), 0, sifat);
    for (int i = 0; i < 3; i++)
        if (waris[i])
            CloseHandle(waris[i]);
    SetLastError(sebab);
    return ok;
}
