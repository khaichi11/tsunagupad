/* Tsunagu-Pad, pemuat panel. GNOME Shell membaca berkas ini sekali saja sampai pengguna
 * logout, jadi isinya hanya memuat panel.js dengan alamat yang ikut berubah bersama
 * berkasnya: panel versi baru terpakai begitu extension ini dimatikan lalu dinyalakan.
 * Kalau berkas ini berubah, naikkan "version" di metadata.json (lihat system/muat-panel).
 * SPDX-License-Identifier: MIT
 */
import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

/* Diingat selama login, juga bila panelnya dimuat ulang. */
const sesi = {baruLogin: true, lanjutkan: false};

async function muat(berkas) {
    const info = berkas.query_info('etag::value', Gio.FileQueryInfoFlags.NONE, null);
    try {
        return await import(`${berkas.get_uri()}?v=${info.get_etag()}`);
    } catch {
        return import(berkas.get_uri());        /* GNOME 45 dan 46: tetap yang dimuat pertama kali */
    }
}

export default class TsunaguPadExtension extends Extension {
    async enable() {
        const giliran = this._giliran = {};
        const {TsunaguPadIndicator} = await muat(this.dir.get_child('panel.js'));
        if (this._giliran !== giliran)
            return;                             /* sudah dimatikan lagi */
        this._indicator = new TsunaguPadIndicator(this, sesi);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    disable() {
        this._giliran = null;
        this._indicator?.toggle.shutdown();
        this._indicator?.quickSettingsItems.forEach(item => item.destroy());
        this._indicator?.destroy();
        this._indicator = null;
    }
}
