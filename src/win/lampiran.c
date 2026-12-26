/* Berkas yang diterima diperlakukan seperti lampiran surel: Windows memeriksanya dengan
 * antivirus yang terpasang, lalu memberinya tanda "dari internet" sehingga SmartScreen dan
 * Office tetap waspada saat berkas itu dibuka. SPDX-License-Identifier: MIT
 */
#define COBJMACROS
#include <windows.h>
#include <shobjidl.h>

#include <gio/gio.h>
#include <glib/gstdio.h>

#include "../bahasa.h"
#include "win.h"

static const CLSID kelas_lampiran = { 0x4125dd96, 0xe03a, 0x4103, { 0x8f, 0x70, 0xe0, 0x59, 0x7d, 0x80, 0x3b, 0x9c } };
static const IID iid_lampiran = { 0x73db1241, 0x1e85, 0x4581, { 0x8e, 0x4f, 0xa8, 0x1e, 0x1d, 0x0f, 0x8c, 0x57 } };
static const GUID pemilik = { 0x5b9c2f0e, 0x6d3a, 0x4a57, { 0x9e, 0x21, 0x7c, 0x44, 0x1b, 0x8f, 0x60, 0xd3 } };

gboolean win_tandai_unduhan(const char *path, GError **error)
{
    HRESULT mulai = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    IAttachmentExecute *a = NULL;
    HRESULT h = CoCreateInstance(&kelas_lampiran, NULL, CLSCTX_INPROC_SERVER, &iid_lampiran, (void **) &a);
    if (SUCCEEDED(h)) {
        wchar_t *w = win_utf16(path);
        IAttachmentExecute_SetClientGuid(a, &pemilik);
        IAttachmentExecute_SetLocalPath(a, w);
        IAttachmentExecute_SetSource(a, L"about:internet");
        h = IAttachmentExecute_Save(a);
        IAttachmentExecute_Release(a);
        g_free(w);
    } else {
        h = S_OK;               /* Windows tanpa layanan lampiran: simpan seperti biasa */
    }
    if (SUCCEEDED(mulai))
        CoUninitialize();
    /* Antivirus menghapus berkasnya sendiri. Kebijakan yang menolak tanpa menghapus juga
     * dihormati; kegagalan lain bukan tanda bahaya. */
    if (!g_file_test(path, G_FILE_TEST_EXISTS) || h == HRESULT_FROM_WIN32(ERROR_VIRUS_INFECTED) ||
        h == HRESULT_FROM_WIN32(ERROR_VIRUS_DELETED) || h == (HRESULT) 0x800C000E) {
        g_unlink(path);
        g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_FAILED, _("Ditolak antivirus Windows, berkasnya dihapus"));
        return FALSE;
    }
    return TRUE;
}
