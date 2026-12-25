/* Tsunagu-Pad, tombol Quick Settings GNOME untuk menyatukan layar Ubuntu, iPad, dan HP.
 * Extension ini hanya antarmuka; kerja beratnya dilakukan program `tsunagupad` (C)
 * serta layanan sistem hotspot.
 * SPDX-License-Identifier: MIT
 */
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Cairo from 'cairo';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const RECEIVER_NAME = 'Tsunagu-Pad Ubuntu';
const HOTSPOT_UNIT = 'tsunagupad-hotspot.service';
const HOTSPOT_CONFIG_PATH = '/etc/tsunagupad/hotspot.conf';
/* install.sh memasangnya di /usr/local dan /etc, paket .deb di /usr dan /lib. */
const HOTSPOT_HELPERS = ['/usr/local/lib/tsunagupad/hotspot-config', '/usr/lib/tsunagupad/hotspot-config'];
const HOTSPOT_UNIT_DIRS = ['/etc/systemd/system', '/usr/lib/systemd/system', '/lib/systemd/system'];
/* Batas sisi QR dalam piksel. Ukuran modul dihitung dari batas ini supaya QR
 * yang panjang (mis. kata sandi Wi-Fi) tidak melebihi lebar menu Quick Settings. */
const QR_MAX_PX = 168;
/* Ukuran layar kedua; rasio mendekati iPad supaya tidak ada bingkai hitam. */
const SECOND_SIZES = [
    ['1280x800', 'Ringan'],
    ['1640x1024', 'Sedang'],
    ['2360x1640', 'Tajam'],
];
const QUALITIES = [
    ['hemat', 'Hemat', 'Hemat data, untuk jaringan lemah'],
    ['lancar', 'Lancar', '720p, paling responsif'],
    ['seimbang', 'Seimbang', '1600 px, jernih dan tetap lancar'],
    ['tajam', 'Tajam', 'Resolusi asli layar'],
    ['monitor', 'Monitor', 'Sampai 1080p, 30 fps, tulisan tajam'],
];
const BOOT_FLAG = '/var/lib/tsunagupad/enabled';
const SHARE_SERVICE = 'tsunagupad-share.service';
const CONFIG_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'tsunagupad', 'panel.json']);
const TOKEN_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'tsunagupad', 'token']);

/* GNOME mematikan extension selama layar terkunci. Yang tadinya jalan dinyalakan lagi
 * sesudah kuncinya dibuka; "Siap sejak login" sendiri hanya berlaku sekali, supaya yang
 * sudah dimatikan pengguna tidak menyala lagi setiap layar dibuka. */
let lanjutkan = false;
let baruLogin = true;

function loadConfig() {
    const defaults = {
        mode: 'share',
        second: false,
        secondSize: SECOND_SIZES[0][0],
        monitorName: '',
        quality: 'lancar',
        fullscreen: false,
        autoStart: false,
        tuning: 2,
    };
    let config;
    try {
        const [, bytes] = GLib.file_get_contents(CONFIG_PATH);
        config = {...defaults, ...JSON.parse(new TextDecoder().decode(bytes))};
    } catch {
        return defaults;
    }
    /* Kunci versi lama: layar kedua (dihapus karena monitor virtual membuat layar
     * hitam di laptop GPU hibrida), indeks monitor (berubah saat kabel dicolok),
     * dan kata sandi hotspot NetworkManager. */
    for (const key of ['extend', 'extendRegion', 'extendSize', 'monitor', 'hotspotPassword'])
        delete config[key];
    if (!config.tuning) {
        config.quality = 'lancar';
        config.tuning = 2;
    }
    return config;
}

function saveConfig(config) {
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(CONFIG_PATH), 0o700);
        GLib.file_set_contents(CONFIG_PATH, JSON.stringify(config, null, 2));
    } catch (e) {
        console.error(`Tsunagu-Pad: gagal menyimpan pengaturan: ${e.message}`);
    }
}

/* Berkas polos KUNCI=nilai yang ditulis helper root (tanpa kutip/escape). */
function readHotspotConfig() {
    try {
        const [, bytes] = GLib.file_get_contents(HOTSPOT_CONFIG_PATH);
        const values = {ssid: '', password: ''};
        for (const line of new TextDecoder().decode(bytes).split('\n')) {
            const m = line.match(/^(SSID|PASSWORD)=(.*)$/);
            if (m)
                values[m[1].toLowerCase()] = m[2];
        }
        return values;
    } catch {
        return null;
    }
}

/* Format QR Wi-Fi: karakter \ ; , : " wajib di-escape. */
function wifiQrText(ssid, password) {
    const escape = s => s.replace(/([\\;,:"])/g, '\\$1');
    return `WIFI:T:WPA;S:${escape(ssid)};P:${escape(password)};;`;
}

/* GNOME 50 menghapus Meta.is_wayland_compositor(); pakai penggantinya bila ada. */
function isWayland() {
    if (typeof Meta.is_wayland_compositor === 'function')
        return Meta.is_wayland_compositor();
    if (typeof global.context?.get_wayland_compositor === 'function')
        return !!global.context.get_wayland_compositor();
    return GLib.getenv('XDG_SESSION_TYPE') === 'wayland';
}

/* GNOME 48 mengganti `vertical` dengan `orientation`. */
function kotakTegak(props) {
    const kotak = new St.BoxLayout(props);
    if ('orientation' in kotak)
        kotak.orientation = Clutter.Orientation.VERTICAL;
    else
        kotak.vertical = true;
    return kotak;
}

function findBinary() {
    const candidates = [
        GLib.find_program_in_path('tsunagupad'),
        GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'tsunagupad']),
        '/usr/local/bin/tsunagupad',
        '/usr/bin/tsunagupad',
    ];
    return candidates.find(p => p && GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE)) ?? null;
}

async function run(argv, input = null) {
    let flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
    if (input !== null)
        flags |= Gio.SubprocessFlags.STDIN_PIPE;
    try {
        const proc = Gio.Subprocess.new(argv, flags);
        const [stdout, stderr] = await proc.communicate_utf8_async(input, null);
        return {ok: proc.get_successful(), stdout: stdout ?? '', stderr: stderr ?? ''};
    } catch (e) {
        return {ok: false, stdout: '', stderr: e.message};
    }
}

function lastLine(res, fallback) {
    return `${res.stderr}\n${res.stdout}`.split('\n').map(l => l.trim()).filter(Boolean).pop() ?? fallback;
}

/* Output X11 yang sedang menyala: {name, primary, x, y, width, height}. */
async function xrandrOutputs() {
    const res = await run(['xrandr', '--query']);
    if (!res.ok)
        throw new Error(lastLine(res, 'xrandr tidak tersedia'));
    const outputs = [];
    for (const line of res.stdout.split('\n')) {
        const m = line.match(/^(\S+) connected (primary )?(\d+)x(\d+)\+(\d+)\+(\d+)/);
        if (m) {
            outputs.push({
                name: m[1], primary: !!m[2],
                width: Number(m[3]), height: Number(m[4]), x: Number(m[5]), y: Number(m[6]),
            });
        }
    }
    return {outputs, text: res.stdout};
}

/* Proses `tsunagupad` yang berjalan di belakang; keluarannya dibaca per baris. */
class Daemon {
    constructor(argv, onLine, onExit) {
        /* stderr digabung agar kesalahan UxPlay/GStreamer tidak membisu. */
        this._proc = Gio.Subprocess.new(argv,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
        this._cancellable = new Gio.Cancellable();
        this._stream = new Gio.DataInputStream({
            base_stream: this._proc.get_stdout_pipe(),
            close_base_stream: true,
        });
        this._onLine = onLine;
        this._onExit = onExit;
        this._readNext();
    }

    _readNext() {
        this._stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (stream, res) => {
            let line;
            try {
                [line] = stream.read_line_finish_utf8(res);
            } catch {
                return; // dibatalkan karena stop()
            }
            if (line === null) {
                this._proc.wait_async(null, () => this._onExit(this._proc.get_if_exited() && this._proc.get_exit_status() === 0));
                return;
            }
            this._onLine(line);
            this._readNext();
        });
    }

    stop() {
        this._cancellable.cancel();
        this._proc.send_signal(15);
        return new Promise(resolve => this._proc.wait_async(null, () => resolve()));
    }
}

/* Kelas turunan ModalDialog wajib didaftarkan ke GObject; tanpa itu GNOME
 * Shell melempar "Tried to construct an object without a GType". */
const HotspotConfigDialog = GObject.registerClass(
class HotspotConfigDialog extends ModalDialog.ModalDialog {
    _init(config, onSave) {
        super._init({styleClass: 'tsunagupad-dialog'});
        this._onSave = onSave;
        this._saving = false;

        const box = kotakTegak({x_expand: true, style_class: 'tsunagupad-dialog-box'});
        this.contentLayout.add_child(box);
        box.add_child(new St.Label({text: 'Hotspot Tsunagu-Pad', style_class: 'tsunagupad-dialog-title'}));

        box.add_child(new St.Label({text: 'Nama Wi-Fi', style_class: 'tsunagupad-dialog-label'}));
        this._ssid = new St.Entry({text: config?.ssid ?? '', can_focus: true, x_expand: true});
        box.add_child(this._ssid);

        box.add_child(new St.Label({text: 'Kata sandi (8–63 karakter)', style_class: 'tsunagupad-dialog-label'}));
        this._password = new St.PasswordEntry({text: config?.password ?? '', can_focus: true, x_expand: true});
        box.add_child(this._password);

        this._status = new St.Label({style_class: 'tsunagupad-dialog-status'});
        this._status.clutter_text.line_wrap = true;
        box.add_child(this._status);

        this._ssid.clutter_text.connect('activate', () => this._save());
        this._password.clutter_text.connect('activate', () => this._save());
        this.setButtons([
            {label: 'Batal', action: () => this.close(), key: Clutter.KEY_Escape},
            {label: 'Simpan', action: () => this._save(), default: true},
        ]);
        this.setInitialKeyFocus(this._ssid.clutter_text);
    }

    async _save() {
        if (this._saving)
            return;
        const ssid = this._ssid.get_text().trim();
        const password = this._password.get_text();
        const ssidBytes = new TextEncoder().encode(ssid).length;
        if (ssidBytes < 1 || ssidBytes > 32 || /[\x00-\x1f\x7f]/.test(ssid)) {
            this._status.text = 'Nama Wi-Fi harus 1–32 byte.';
            return;
        }
        if (!/^[\x20-\x7e]{8,63}$/.test(password)) {
            this._status.text = 'Kata sandi harus 8–63 karakter: huruf, angka, simbol, atau spasi (tanpa emoji/huruf beraksen).';
            return;
        }
        this._saving = true;
        this._status.text = 'Menyimpan…';
        try {
            await this._onSave(ssid, password);
            this.close();
        } catch (e) {
            this._status.text = `Gagal: ${e.message}`;
        } finally {
            this._saving = false;
        }
    }
});

const QrCode = GObject.registerClass(
class QrCode extends St.DrawingArea {
    constructor() {
        super({style_class: 'tsunagupad-qr', x_align: Clutter.ActorAlign.CENTER});
        this._text = '';
        this._rows = [];
        this.connect('repaint', () => this._paint());
    }

    setRows(rows) {
        rows ??= '';
        if (rows === this._text)
            return;
        this._text = rows;
        this._rows = rows ? rows.split(',') : [];
        const modules = this._rows.length + 4;   // termasuk margin putih 2 modul
        const size = Math.max(2, Math.floor(QR_MAX_PX / modules)) * modules;
        this.set_size(size, size);
        this.queue_repaint();
    }

    _paint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        /* Kartu putih bersudut bulat; margin 2 modul menjaga pola sudut QR tetap utuh. */
        const radius = Math.min(14, width / 8);
        cr.newSubPath();
        cr.arc(width - radius, radius, radius, -Math.PI / 2, 0);
        cr.arc(width - radius, height - radius, radius, 0, Math.PI / 2);
        cr.arc(radius, height - radius, radius, Math.PI / 2, Math.PI);
        cr.arc(radius, radius, radius, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
        cr.setSourceRGB(1, 1, 1);
        cr.fill();

        const n = this._rows.length;
        if (n > 0) {
            const m = Math.floor(Math.min(width, height) / (n + 4));
            const offset = Math.floor((Math.min(width, height) - m * n) / 2);
            cr.setSourceRGB(0, 0, 0);
            this._rows.forEach((row, y) => {
                for (let x = 0; x < row.length; x++) {
                    if (row[x] === '1')
                        cr.rectangle(offset + x * m, offset + y * m, m, m);
                }
            });
            cr.fill();
        }
        cr.$dispose();
    }
});

/* Kontrol segmen ala iOS: satu baris tombol, satu yang terpilih. */
const Segmented = GObject.registerClass({
    Signals: {'selected': {param_types: [GObject.TYPE_STRING]}},
}, class TsunaguPadSegmented extends St.BoxLayout {
    constructor(segments) {
        super({style_class: 'tsunagupad-segmented', x_expand: true});
        this._buttons = new Map();
        for (const {id, label} of segments) {
            const button = new St.Button({
                label, style_class: 'tsunagupad-segment', x_expand: true, can_focus: true,
                accessible_name: label,
            });
            button.connect('clicked', () => this.emit('selected', id));
            this._buttons.set(id, button);
            this.add_child(button);
        }
    }

    setSelected(id) {
        for (const [key, button] of this._buttons)
            button.checked = key === id;
    }

});

/* Panel dan program tsunagupad berbicara lewat D-Bus. Program memancarkan MintaIzin
 * setiap ada perangkat yang kode aksesnya benar tetapi belum pernah diizinkan (mis. orang
 * lain ikut memindai QR yang tampil di proyektor), dan MintaKiriman bila perangkat
 * LocalSend yang belum dikenal menawarkan berkas. */
const IZIN_BUS = 'io.github.khaichi11.Tsunagupad';
const IZIN_PATH = '/io/github/khaichi11/Tsunagupad';
const IZIN_IFACE = 'io.github.khaichi11.Tsunagupad.Perangkat';

function izinPanggil(method, params = null) {
    Gio.DBus.session.call(IZIN_BUS, IZIN_PATH, IZIN_IFACE, method, params, null,
        Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
            try {
                conn.call_finish(res);
            } catch (e) {
                console.warn(`Tsunagu-Pad: ${e.message}`);
            }
        });
}

/* Ditutup dengan cara apa pun selain tombol setuju berarti menolak. */
const TanyaDialog = GObject.registerClass(
class TanyaDialog extends ModalDialog.ModalDialog {
    _init(judul, isi, setuju, jawab) {
        super._init({styleClass: 'tsunagupad-dialog', destroyOnClose: true});
        let ya = false;
        const box = kotakTegak({x_expand: true, style_class: 'tsunagupad-dialog-box'});
        this.contentLayout.add_child(box);
        box.add_child(new St.Label({text: judul, style_class: 'tsunagupad-dialog-title'}));
        const info = new St.Label({text: isi, style_class: 'tsunagupad-dialog-label'});
        info.clutter_text.line_wrap = true;
        box.add_child(info);
        this.setButtons([
            {label: 'Tolak', action: () => this.close(), key: Clutter.KEY_Escape, default: true},
            {label: setuju, action: () => {
                ya = true;
                this.close();
            }},
        ]);
        this.connect('closed', () => jawab(ya));
    }
});

/* Pemberitahuan berkas yang datang atau terkirim. Lewat D-Bus, bukan Main.notify, karena
 * perlu tombol dan bisa diperbarui di tempat: empat puluh foto cukup satu pemberitahuan. */
class KabarBerkas {
    constructor(arah) {
        this._arah = arah;
        this._id = 0;
        this._timer = 0;
        this._berkas = [];
        const dengar = (sinyal, kerja) => Gio.DBus.session.signal_subscribe('org.freedesktop.Notifications',
            'org.freedesktop.Notifications', sinyal, '/org/freedesktop/Notifications', null,
            Gio.DBusSignalFlags.NONE, (conn, sender, path, iface, signal, params) => {
                if (params.deepUnpack()[0] === this._id)
                    kerja();
            });
        this._langganan = [
            dengar('ActionInvoked', () => this._tampilkan()),
            dengar('NotificationClosed', () => {
                this._id = 0;
                this._berkas = [];
            }),
        ];
    }

    catat(nama, path = null, dari = '') {
        this._berkas.push({nama, path, dari});
        /* Ditunggu sebentar supaya kiriman beruntun terkumpul. */
        if (!this._timer) {
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
                this._timer = 0;
                this._kabari();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _kabari() {
        const n = this._berkas.length;
        const {nama, path, dari} = this._berkas[n - 1];
        const judul = `${n === 1 ? 'Berkas' : `${n} berkas`} ${this._arah}${dari ? ` dari ${dari}` : ''}`;
        const isi = n === 1 ? nama : `${nama} dan ${n - 1} lainnya`;
        Gio.DBus.session.call('org.freedesktop.Notifications', '/org/freedesktop/Notifications',
            'org.freedesktop.Notifications', 'Notify',
            new GLib.Variant('(susssasa{sv}i)', ['Tsunagu-Pad', this._id, 'folder-download-symbolic', judul,
                GLib.markup_escape_text(isi, -1), path ? ['default', 'Tampilkan', 'folder', 'Tampilkan di Files'] : [],
                {transient: new GLib.Variant('b', !path)}, -1]),
            new GLib.VariantType('(u)'), Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                try {
                    [this._id] = conn.call_finish(res).deepUnpack();
                } catch (e) {
                    Main.notify(judul, isi);
                }
            });
    }

    _tampilkan() {
        const uri = this._berkas.slice(-50).filter(b => b.path).map(b => Gio.File.new_for_path(b.path).get_uri());
        if (!uri.length)
            return;
        Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
            'org.freedesktop.FileManager1', 'ShowItems', new GLib.Variant('(ass)', [uri, '']),
            null, Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    console.warn(`Tsunagu-Pad: ${e.message}`);
                }
            });
    }

    destroy() {
        this._langganan.forEach(id => Gio.DBus.session.signal_unsubscribe(id));
        if (this._timer)
            GLib.Source.remove(this._timer);
    }
}

/* Mode Presentasi: aktifkan jendela presentasi (judul atau kelasnya memuat salah satu
 * kata kunci, dipisah koma) sebelum tombol slide disuntik, supaya Next tidak masuk ke
 * WhatsApp/VSCode yang kebetulan sedang aktif. Jendela yang paling baru dipakai menang. */
function fokusJendela(target) {
    const kata = String(target ?? '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    if (!kata.length)
        return;
    const cocok = w => {
        const judul = (w.get_title() ?? '').toLowerCase();
        const kelas = (w.get_wm_class() ?? '').toLowerCase();
        return kata.some(k => judul.includes(k) || kelas.includes(k));
    };
    const fokus = global.display.get_focus_window();
    if (fokus && cocok(fokus))
        return;
    const jendela = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null).find(cocok);
    if (jendela)
        Main.activateWindow(jendela);
}

/* Coretan dari HP (Mode Presentasi) yang digambar di atas semua jendela, termasuk
 * presentasi layar penuh. Tidak menerima klik, jadi mouse dan keyboard tetap ke
 * aplikasi di bawahnya. Koordinat sudah dalam piksel layar global dari program C. */
class Coretan {
    constructor() {
        this._goresan = [];
        this._area = new St.DrawingArea({reactive: false, x: 0, y: 0,
            width: global.stage.width, height: global.stage.height});
        this._area.connect('repaint', area => this._gambar(area));
        Main.uiGroup.add_child(this._area);
    }

    _gambar(area) {
        const cr = area.get_context();
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        for (const g of this._goresan) {
            const [r, gr, b] = g.warna;
            cr.setSourceRGBA(r, gr, b, 0.95);
            cr.setLineWidth(g.tebal);
            const [x0, y0] = g.titik[0];
            cr.moveTo(x0, y0);
            if (g.titik.length === 1)
                cr.lineTo(x0 + 0.1, y0);
            for (const [x, y] of g.titik.slice(1))
                cr.lineTo(x, y);
            cr.stroke();
        }
        cr.$dispose();
    }

    terima(ev) {
        Main.uiGroup.set_child_above_sibling(this._area, null);
        this._area.set_size(global.stage.width, global.stage.height);
        const x = Number(ev.x), y = Number(ev.y);
        switch (ev.aksi) {
        case 'mulai': {
            const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(ev.warna ?? '') ?? [0, 'ff', '3b', '30'];
            this._goresan.push({warna: [1, 2, 3].map(i => parseInt(m[i], 16) / 255),
                tebal: Math.max(2, Math.min(30, Number(ev.tebal) || 6)), titik: [[x, y]]});
            break;
        }
        case 'titik':
            if (this._goresan.length)
                this._goresan[this._goresan.length - 1].titik.push([x, y]);
            break;
        case 'undo':
            this._goresan.pop();
            break;
        case 'hapus':
            this._goresan = [];
            break;
        }
        this._area.queue_repaint();
    }

    destroy() {
        this._area.destroy();
    }
}

const TsunaguPadToggle = GObject.registerClass(
class TsunaguPadToggle extends QuickMenuToggle {
    constructor(extension, panelIcon) {
        super({title: 'Tsunagu-Pad', iconName: 'video-display-symbolic', toggleMode: false});

        this._panelIcon = panelIcon;
        this._config = loadConfig();
        saveConfig(this._config);

        this._daemon = null;
        this._daemonKind = null;
        this._starting = false;
        this._startedAt = 0;
        this._quickExits = 0;
        this._status = '';
        this._urls = [];
        this._qrRows = '';
        this._qrIndex = 0;
        this._sumber = {};
        this._outputs = [];
        this._shareOutput = null;
        this._hotspotActive = false;
        this._hotspotSupported = true;
        this._ipadSupported = false;
        this._hotspotBusy = false;
        this._hotspotStatus = '';
        this._hotspotQrText = null;
        this._hotspotRefresh = null;
        this._restartId = 0;
        this._monitorCheckId = 0;
        this._copyTimeoutId = 0;
        this._pollId = 0;
        this._destroyed = false;
        this._berkasMasuk = new KabarBerkas('diterima');
        this._berkasKeluar = new KabarBerkas('terkirim');

        this.menu.setHeader('video-display-symbolic', 'Tsunagu-Pad', 'Satukan layar Ubuntu, iPad, dan HP');
        this._buildMenu();

        this.connect('clicked', () => {
            if (this._starting)
                return;
            if (this._daemon)
                this._stopDaemon().catch(e => this._notify(e.message));
            else if (this._serviceActive)
                this._stopService().catch(e => this._notify(e.message));
            else
                this._start().catch(e => this._notify(e.message));
        });
        this._menuOpenId = this.menu.connect('open-state-changed', (menu, open) => {
            if (!open)
                return;
            this._rebuildMonitorMenu().catch(e => console.warn(`Tsunagu-Pad: ${e.message}`));
            this._refreshHotspot().catch(e => console.warn(`Tsunagu-Pad: ${e.message}`));
            this._refreshService().catch(() => {});
            this._pantau();
        });
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed',
            () => this._queueMonitorCheck());
        /* Satu pertanyaan sekaligus; yang lain habis waktu sendiri. */
        const tanya = (sinyal, susun) => Gio.DBus.session.signal_subscribe(null, IZIN_IFACE, sinyal, IZIN_PATH, null,
            Gio.DBusSignalFlags.NONE, (conn, sender, path, iface, signal, params) => {
                if (this._dialog)
                    return;
                const dialog = susun(...params.deepUnpack());
                this._dialog = dialog;
                dialog.connect('destroy', () => {
                    this._dialog = null;
                });
                if (!dialog.open())
                    dialog.destroy();
            });
        this._langganan = [
            tanya('MintaIzin', (sidik, nama, alamat) => new TanyaDialog('Izinkan perangkat baru?',
                `${nama || 'Perangkat tanpa nama'} dari ${alamat} ingin ${this._daemonKind === 'receive'
                    ? 'menampilkan layarnya di komputer ini serta mengirim dan menerima berkas'
                    : 'mengendalikan komputer ini'}.\n` +
                'Izinkan hanya bila itu perangkat Anda sendiri. Perangkat yang diizinkan diingat.',
                'Izinkan', ya => izinPanggil('Jawab', new GLib.Variant('(sb)', [sidik, ya])))),
            tanya('MintaKiriman', (id, dari, isi) => new TanyaDialog(`Terima berkas dari ${dari}?`,
                `${isi}\nDisimpan di folder Unduhan. Perangkat yang diterima diingat.`,
                'Terima', ya => izinPanggil('JawabKiriman', new GLib.Variant('(sb)', [id, ya])))),
        ];
        /* Berbagi layar bisa dinyalakan service login; namanya di bus muncul dan hilang
         * bersama prosesnya, jadi tidak perlu ditanyakan berkala. */
        this._namaBus = Gio.bus_watch_name(Gio.BusType.SESSION, IZIN_BUS, Gio.BusNameWatcherFlags.NONE,
            () => this._refreshService().catch(() => {}), () => this._refreshService().catch(() => {}));

        this._sync();
        this._refreshService().catch(() => {});
        this._detectState().catch(e => console.warn(`Tsunagu-Pad: ${e.message}`));
    }

    /* Hotspot hanya dipantau selama menunya terbuka atau hotspotnya menyala. */
    _pantau() {
        if (this._pollId)
            return;
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            if (!this._hotspotActive && !this.menu.isOpen) {
                this._pollId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._refreshHotspot().catch(() => {});
            return GLib.SOURCE_CONTINUE;
        });
    }

    /* ---------- menu ---------- */

    _rowItem(actor) {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false, can_focus: false, style_class: 'tsunagupad-row',
        });
        item.add_child(actor);
        return item;
    }

    _buildMenu() {
        this.menu.box.add_style_class_name('tsunagupad-menu');

        this._modeControl = new Segmented([
            {id: 'share', label: 'Ubuntu ke iPad'},
            {id: 'receive', label: 'HP/iPad ke Ubuntu'},
        ]);
        this._modeControl.connect('selected', (control, id) => this._setMode(id));
        this.menu.addMenuItem(this._rowItem(this._modeControl));

        /* Di Wayland, GNOME menanyakan layar yang dibagikan dan izin kendali lewat jendela
         * sendiri; pilihannya diingat, jadi petunjuk ini hanya perlu muncul saat belum berjalan. */
        /* Pilihan layar ikut diingat GNOME, jadi jendela izinnya tidak muncul lagi
           di sesi berikutnya. Baris ini membuangnya sekali supaya bisa memilih
           layar lain. */
        this._pickItem = new PopupMenu.PopupMenuItem('Pilih layar lagi');
        this._pickItem.connect('activate', () => {
            this._pickScreen = true;
            if (this._daemonKind === 'share')
                this._restart().catch(e => this._notify(e.message));
            else
                this._notify('Nyalakan Tsunagu-Pad; GNOME akan menanyakan layarnya lagi.');
        });
        this.menu.addMenuItem(this._pickItem);
        const lupakan = new PopupMenu.PopupMenuItem('Lupakan perangkat tepercaya');
        lupakan.connect('activate', () => {
            izinPanggil('LupakanSemua');
            try {
                Gio.File.new_for_path(GLib.build_filenamev(
                    [GLib.get_user_config_dir(), 'tsunagupad', 'perangkat.json'])).delete(null);
            } catch {
                /* belum ada perangkat yang diingat */
            }
            this._notify('Semua perangkat dilupakan. Perangkat berikutnya harus diizinkan lagi.');
        });
        this.menu.addMenuItem(lupakan);

        this._hint = new St.Label({style_class: 'tsunagupad-caption tsunagupad-caption-left', x_expand: true});
        this._hint.text = 'GNOME menampilkan jendela izin. Pilih layar dan nyalakan "Allow Remote Interaction" agar iPad bisa mengontrol; pilihan diingat.';
        this._hint.clutter_text.line_wrap = true;
        this._hintItem = this._rowItem(this._hint);
        this.menu.addMenuItem(this._hintItem);

        /* Nilai di kanan seperti baris pengaturan iOS: nama kiri, pilihan abu-abu kanan. */
        this._monitorMenu = new PopupMenu.PopupSubMenuMenuItem('Monitor', false);
        this._monitorMenu.label.x_expand = true;
        if (this._monitorMenu._triangleBin)
            this._monitorMenu._triangleBin.x_expand = false;
        this._monitorValue = new St.Label({style_class: 'tsunagupad-value', y_align: Clutter.ActorAlign.CENTER});
        this._monitorMenu.insert_child_above(this._monitorValue, this._monitorMenu.label);
        this.menu.addMenuItem(this._monitorMenu);

        /* Layar kedua memakai monitor virtual kompositor: hanya ada di Wayland,
           dan di Xorg baris ini tidak pernah ditampilkan. */
        this._secondSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Jadikan iPad layar kedua', !!this._config.second);
        this._secondSwitch.connect('toggled', (item, state) => {
            this._config.second = state;
            saveConfig(this._config);
            if (this._daemonKind === 'share')
                this._restart().catch(e => this._notify(e.message));
            this._sync();
        });
        this.menu.addMenuItem(this._secondSwitch);

        this._secondControl = new Segmented(SECOND_SIZES.map(([id, label]) => ({id, label})));
        this._secondControl.connect('selected', (control, id) => {
            this._config.secondSize = id;
            saveConfig(this._config);
            if (this._daemonKind === 'share' && this._config.second)
                this._restart().catch(e => this._notify(e.message));
            this._sync();
        });
        this._secondItem = this._rowItem(this._secondControl);
        this.menu.addMenuItem(this._secondItem);

        this._qualityControl = new Segmented(QUALITIES.map(([id, label]) => ({id, label})));
        this._qualityControl.connect('selected', (control, id) => this._setQuality(id));
        this._qualityItem = this._rowItem(this._qualityControl);
        this.menu.addMenuItem(this._qualityItem);
        this._qualityCaption = new St.Label({style_class: 'tsunagupad-caption tsunagupad-caption-left', x_expand: true});
        this._qualityCaptionItem = this._rowItem(this._qualityCaption);
        this.menu.addMenuItem(this._qualityCaptionItem);

        /* Berkas penanda dibaca layar login dan service saat sesi berikutnya mulai. */
        this._bootSwitch = new PopupMenu.PopupSwitchMenuItem(
            'iPad aktif di sesi berikutnya', GLib.file_test(BOOT_FLAG, GLib.FileTest.EXISTS));
        this._bootSwitch.visible = GLib.file_test(GLib.path_get_dirname(BOOT_FLAG), GLib.FileTest.IS_DIR);
        this._bootSwitch.connect('toggled', (item, state) => {
            try {
                if (state)
                    GLib.file_set_contents(BOOT_FLAG, '');
                else
                    Gio.File.new_for_path(BOOT_FLAG).delete(null);
            } catch (e) {
                item.setToggleState(!state);
                this._notify(e.message);
            }
        });
        this.menu.addMenuItem(this._bootSwitch);

        this._fullscreenSwitch = new PopupMenu.PopupSwitchMenuItem('Layar penuh', this._config.fullscreen);
        this._fullscreenSwitch.connect('toggled', (item, state) => {
            this._config.fullscreen = state;
            saveConfig(this._config);
            if (this._daemonKind === 'receive')
                this._restart().catch(e => this._notify(e.message));
        });
        this.menu.addMenuItem(this._fullscreenSwitch);

        /* Seperti monitor: HP atau Jetson yang ditancapkan langsung tampil, tanpa
           membuka panel dulu. Di Jetson-nya sendiri: layarnya langsung bisa diambil. */
        this._autoSwitch = new PopupMenu.PopupSwitchMenuItem('Siap sejak login', this._config.autoStart);
        this._autoSwitch.connect('toggled', (item, state) => {
            this._config.autoStart = state;
            saveConfig(this._config);
        });
        this.menu.addMenuItem(this._autoSwitch);

        /* Jendela HP atau Jetson yang sempat ditutup. */
        this._windowItem = this.menu.addAction('Tampilkan layar HP', () => izinPanggil('Jendela'));
        this._windowItem.add_style_class_name('tsunagupad-link');

        /* Laptop menjadi mouse dan keyboard Bluetooth untuk iPad. */
        this._ipadItem = this.menu.addAction('Kendalikan iPad', () => izinPanggil('KendaliIpad'));
        this._ipadItem.add_style_class_name('tsunagupad-link');

        /* QR sambungan dan petunjuknya, untuk kedua arah */
        const infoBox = kotakTegak({x_expand: true, style_class: 'tsunagupad-info'});
        this._qr = new QrCode();
        this._infoLabel = new St.Label({style_class: 'tsunagupad-caption', x_expand: true});
        this._infoLabel.clutter_text.line_wrap = true;
        /* Laptop bisa punya beberapa alamat (Wi-Fi, hotspot, Tailscale); klik QR untuk
           berganti bila HP tidak bisa membuka yang pertama. */
        const qrButton = new St.Button({child: this._qr, x_align: Clutter.ActorAlign.CENTER,
            accessible_name: 'Kode QR; klik untuk alamat berikutnya'});
        qrButton.connect('clicked', () => this._nextAddress().catch(e => this._notify(e.message)));
        this._qrButton = qrButton;
        infoBox.add_child(qrButton);
        infoBox.add_child(this._infoLabel);
        this._infoItem = this._rowItem(infoBox);
        this.menu.addMenuItem(this._infoItem);

        const copyBox = new St.BoxLayout({style_class: 'tsunagupad-pill-box'});
        copyBox.add_child(new St.Icon({icon_name: 'edit-copy-symbolic', style_class: 'tsunagupad-pill-icon'}));
        this._copyLabel = new St.Label({text: 'Salin alamat', y_align: Clutter.ActorAlign.CENTER});
        copyBox.add_child(this._copyLabel);
        const copyButton = new St.Button({
            style_class: 'tsunagupad-pill', child: copyBox, can_focus: true,
            x_expand: true, x_align: Clutter.ActorAlign.CENTER, accessible_name: 'Salin alamat',
        });
        copyButton.connect('clicked', () => this._copyAddress());

        const sendBox = new St.BoxLayout({style_class: 'tsunagupad-pill-box'});
        sendBox.add_child(new St.Icon({icon_name: 'document-send-symbolic', style_class: 'tsunagupad-pill-icon'}));
        sendBox.add_child(new St.Label({text: 'Kirim berkas…', y_align: Clutter.ActorAlign.CENTER}));
        const sendButton = new St.Button({
            style_class: 'tsunagupad-pill', child: sendBox, can_focus: true,
            x_expand: true, x_align: Clutter.ActorAlign.CENTER, accessible_name: 'Kirim berkas',
        });
        sendButton.connect('clicked', () => this._sendFiles().catch(e => this._notify(e.message)));

        const pills = new St.BoxLayout({x_expand: true});
        pills.add_child(copyButton);
        pills.add_child(sendButton);
        this._copyItem = this._rowItem(pills);
        this.menu.addMenuItem(this._copyItem);

        /* Bila QR atau alamatnya sempat terlihat orang lain, kode akses lama
           dicabut di sini; iPad yang sah cukup memindai QR yang baru. */
        const resetItem = this.menu.addAction('Buat kode akses baru', () => {
            this._resetToken().catch(e => this._notify(e.message));
        });
        resetItem.add_style_class_name('tsunagupad-link');

        /* Hotspot hostapd di AP virtual; Wi-Fi utama tetap tersambung. */
        this._hotspotSeparator = new PopupMenu.PopupSeparatorMenuItem();
        this.menu.addMenuItem(this._hotspotSeparator);
        this._hotspotSwitch = new PopupMenu.PopupSwitchMenuItem('', false);
        this._hotspotSwitch.connect('toggled', (item, state) => {
            this._setHotspot(state).catch(e => this._notify(`Hotspot gagal: ${e.message}`));
        });
        this.menu.addMenuItem(this._hotspotSwitch);

        const hotspotBox = kotakTegak({x_expand: true, style_class: 'tsunagupad-info'});
        this._hotspotQr = new QrCode();
        this._hotspotLabel = new St.Label({style_class: 'tsunagupad-caption', x_expand: true});
        this._hotspotLabel.clutter_text.line_wrap = true;
        hotspotBox.add_child(this._hotspotQr);
        hotspotBox.add_child(this._hotspotLabel);
        this._hotspotItem = this._rowItem(hotspotBox);
        this.menu.addMenuItem(this._hotspotItem);

        const configure = this.menu.addAction('Atur nama dan kata sandi hotspot…', () => {
            const dialog = new HotspotConfigDialog(readHotspotConfig(),
                (ssid, password) => this._saveHotspotConfig(ssid, password));
            dialog.open();
        });
        configure.add_style_class_name('tsunagupad-link');
    }

    /* Berkasnya dipilih di jendela bawaan GNOME, lalu ditawarkan ke perangkat yang tersambung. */
    async _sendFiles() {
        Main.panel.closeQuickSettings();
        const res = await run([findBinary() ?? 'tsunagupad', 'send']);
        if (!res.ok && !this._destroyed)
            this._notify(lastLine(res, 'Berkas gagal dikirim.'));
    }

    async _nextAddress() {
        if (this._urls.length < 2)
            return;
        const index = (this._qrIndex + 1) % this._urls.length;
        const res = await run([findBinary() ?? 'tsunagupad', 'qr', this._urls[index]]);
        if (this._destroyed || !res.ok)
            return;
        this._qrIndex = index;
        this._qrRows = JSON.parse(res.stdout).rows;
        this._sync();
    }

    _copyAddress() {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._urls[this._qrIndex] ?? '');
        this._copyLabel.text = 'Tersalin';
        if (this._copyTimeoutId)
            GLib.Source.remove(this._copyTimeoutId);
        this._copyTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            this._copyTimeoutId = 0;
            this._copyLabel.text = 'Salin alamat';
            return GLib.SOURCE_REMOVE;
        });
    }

    async _resetToken() {
        try {
            Gio.File.new_for_path(TOKEN_PATH).delete(null);
        } catch (e) {
            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                throw e;
        }
        let message = 'Kode akses lama tidak berlaku lagi. Pindai QR yang baru dari iPad atau HP.';
        if (GLib.file_test(BOOT_FLAG, GLib.FileTest.EXISTS)) {
            const perintah = findBinary()?.startsWith('/usr/') ? 'sudo tsunagupad-login-setup enable' : 'make login-setup';
            message += ` Jalankan ${perintah} lagi agar layar login juga memakai kode baru.`;
        }
        if (this._daemon)
            await this._restart();
        this._notify(message);
    }

    _outputName(o) {
        return o.name.startsWith('eDP') ? 'Layar laptop' : o.name;
    }

    _outputLabel(o) {
        return `${this._outputName(o)} · ${o.width}×${o.height}${o.primary ? ' (utama)' : ''}`;
    }

    _selectedOutput() {
        return this._outputs.find(o => o.name === this._config.monitorName) ??
            this._outputs.find(o => o.primary) ?? this._outputs[0] ?? null;
    }

    async _rebuildMonitorMenu() {
        await this._refreshOutputs();
        if (this._destroyed)
            return;
        this._monitorMenu.menu.removeAll();
        const selected = this._selectedOutput();
        for (const o of this._outputs) {
            const item = this._monitorMenu.menu.addAction(this._outputLabel(o), () => {
                /* Disimpan per nama konektor, bukan urutan: urutan berubah saat kabel dicolok. */
                this._config.monitorName = o.name;
                saveConfig(this._config);
                if (this._daemonKind === 'share')
                    this._restart().catch(e => this._notify(e.message));
                this._sync();
            });
            item.setOrnament(o.name === selected?.name ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }
        this._sync();
    }

    _setMode(mode) {
        if (this._config.mode === mode)
            return;
        this._config.mode = mode;
        saveConfig(this._config);
        if (this._daemon)
            this._restart().catch(e => this._notify(e.message));
        this._sync();
    }

    _setQuality(id) {
        this._config.quality = id;
        saveConfig(this._config);
        /* Panel mengambil alih service: program baru menghentikan yang lama sendiri. */
        if (this._daemonKind === 'share' || this._serviceActive) {
            this._serviceActive = false;
            this._restart().catch(e => this._notify(e.message));
        }
        this._sync();
    }

    /* Sesudah `make login-setup`, berbagi layar dinyalakan service, bukan panel. */
    _lewatService() {
        return this._config.mode === 'share' && this._bootSwitch.visible;
    }

    /* Berbagi layar bisa berjalan dari service login, di luar kendali panel. */
    async _refreshService() {
        const res = await run(['systemctl', '--user', 'is-active', SHARE_SERVICE]);
        if (this._destroyed || this._serviceActive === res.ok)
            return;
        this._serviceActive = res.ok;
        this._sync();
    }

    async _stopService() {
        this._serviceActive = false;
        this._sync();
        await run(['systemctl', '--user', 'stop', SHARE_SERVICE]);
    }

    _sync() {
        if (this._destroyed)
            return;
        const service = this._serviceActive && !this._daemon;
        const running = !!this._daemon || service;
        const mode = this._config.mode;
        const share = mode === 'share';

        this.checked = running;
        if (this._starting)
            this.subtitle = 'Menyiapkan…';
        else if (service)
            this.subtitle = 'Aktif · iPad';
        else if (running)
            this.subtitle = this._status;
        else
            this.subtitle = share ? 'Ubuntu ke iPad' : 'HP/iPad ke Ubuntu';
        this._panelIcon.visible = running;

        this._modeControl.setSelected(mode);
        this._hintItem.visible = share && isWayland() && !running && !this._starting;
        this._pickItem.visible = share && isWayland();

        const selected = this._selectedOutput();
        const wayland = isWayland();
        const second = wayland && !!this._config.second;
        this._secondSwitch.visible = share && wayland;
        this._secondSwitch.setToggleState(second);
        this._secondItem.visible = share && second;
        this._secondControl.setSelected(this._config.secondSize);
        this._monitorMenu.visible = share && !wayland && !second;
        this._monitorValue.text = selected ? this._outputName(selected) : 'Utama';

        const qualityId = service ? 'monitor' : this._config.quality;
        const quality = QUALITIES.find(([id]) => id === qualityId) ?? QUALITIES[1];
        this._qualityItem.visible = share;
        this._qualityCaptionItem.visible = share;
        this._qualityControl.setSelected(quality[0]);
        this._qualityCaption.text = quality[2];

        this._fullscreenSwitch.visible = !share;
        this._autoSwitch.visible = !this._lewatService();
        const tertutup = share ? [] : [
            ...this._sumber.hp?.state === 'ditutup' ? ['HP'] : [],
            ...this._sumber.jetson === 'ditutup' ? ['Jetson'] : [],
        ];
        this._windowItem.visible = tertutup.length > 0;
        this._windowItem.label.text = `Tampilkan layar ${tertutup.join(' dan ')}`;
        this._ipadItem.visible = !share && running && this._daemonKind === 'receive' && this._ipadSupported;

        const showQr = running && !!this._daemonKind && !!this._qrRows;
        this._infoItem.visible = showQr;
        this._copyItem.visible = showQr;
        if (showQr) {
            this._qr.setRows(this._qrRows);
            const alamat = this._urls[this._qrIndex] ?? '';
            const lain = this._urls.length > 1 ? '\nTidak terbuka? Klik kodenya untuk alamat lain.' : '';
            this._infoLabel.text = this._daemonKind === 'share'
                ? `Pindai dengan kamera iPad atau buka di Safari:\n${alamat}${lain}`
                : `HP dan Jetson: tancapkan kabelnya.\nTanpa kabel, atau untuk mengirim foto dan berkas: pindai kode ini.${lain}\n` +
                  `Layar iPad: Pusat Kontrol, Pencerminan Layar, lalu “${RECEIVER_NAME}”.`;
        }

        this._syncHotspot();
    }

    /* ---------- proses tsunagupad ---------- */

    async _start() {
        if (this._starting || this._daemon || this._destroyed)
            return;
        const bin = findBinary();
        if (!bin) {
            this._notify('Program tsunagupad belum terpasang. Jalankan ./install.sh dari folder proyek Tsunagu-Pad.');
            return;
        }

        const kind = this._config.mode;
        this._starting = true;
        this._sync();
        try {
            let argv;
            if (kind === 'share') {
                argv = [bin, 'share', '--quality', this._config.quality];
                if (isWayland() && this._config.second)
                    argv.push('--second', this._config.secondSize);
                if (isWayland() && this._pickScreen) {
                    argv.push('--pick-screen');
                    this._pickScreen = false;
                }
                /* Wayland: layar dipilih di jendela izin GNOME. X11: area dari xrandr. */
                if (!isWayland()) {
                    const out = await this._shareTarget();
                    this._shareOutput = out;
                    argv.push('--region', `${out.x},${out.y},${out.width},${out.height}`);
                }
            } else {
                argv = [bin, 'receive', '--name', RECEIVER_NAME];
                if (this._config.fullscreen)
                    argv.push('--fullscreen');
            }
            if (this._destroyed)
                return;

            const daemon = new Daemon(argv,
                line => this._onLine(daemon, kind, line),
                rapi => this._onExit(daemon, rapi));
            this._daemon = daemon;
            this._daemonKind = kind;
            this._lastClient = null;
            this._startedAt = GLib.get_monotonic_time();
            this._status = 'Menyiapkan…';
            this._sumber = {};
            this._urls = [];
            this._qrRows = '';
            this._qrIndex = 0;
        } finally {
            this._starting = false;
            this._sync();
        }
    }

    async _shareTarget() {
        const {outputs} = await xrandrOutputs();
        this._outputs = outputs;
        const out = this._selectedOutput();
        if (!out)
            throw new Error('Tidak ada monitor aktif untuk dibagikan.');
        return out;
    }

    _hapusCoretan() {
        this._coretan?.destroy();
        this._coretan = null;
    }

    _stopDaemon() {
        this._hapusCoretan();
        if (this._restartId) {
            GLib.Source.remove(this._restartId);
            this._restartId = 0;
        }
        const daemon = this._daemon;
        this._daemon = null;
        this._daemonKind = null;
        this._shareOutput = null;
        this._sync();
        return daemon ? daemon.stop() : Promise.resolve();
    }

    async _restart() {
        await this._stopDaemon();
        if (!this._destroyed)
            await this._start();
    }

    _onExit(daemon, rapi) {
        if (this._destroyed)
            return;
        if (this._daemon !== daemon)
            return;
        const kind = this._daemonKind;
        this._hapusCoretan();
        this._daemon = null;
        this._daemonKind = null;
        this._shareOutput = null;

        /* Berhenti rapi berarti sengaja dihentikan (dari GNOME, terminal, atau diganti
           proses lain). Berbagi layar yang langsung gagal berarti izinnya ditolak atau
           setelannya salah; mengulangnya hanya memunculkan jendela izin lagi. */
        const quick = GLib.get_monotonic_time() - this._startedAt < 10 * GLib.USEC_PER_SEC;
        const ulang = !rapi && (kind === 'receive' || !quick);
        if (ulang && this._config.mode === kind) {
            this._quickExits = quick ? this._quickExits + 1 : 0;
            if (this._quickExits >= 3) {
                this._quickExits = 0;
                this._notify('Tsunagu-Pad berhenti berulang kali. Pastikan tidak ada yang lain yang memakai port 8765, lalu nyalakan lagi.');
            } else {
                this._status = 'Terputus, menyalakan ulang…';
                this._restartId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                    this._restartId = 0;
                    if (!this._destroyed && !this._daemon && this._config.mode === kind)
                        this._start().catch(e => this._notify(e.message));
                    return GLib.SOURCE_REMOVE;
                });
            }
        }
        this._sync();
    }

    /* Yang sedang tampil di laptop, dari yang paling penting. */
    _statusTerima() {
        const {hp, jetson, airplay} = this._sumber;
        const nama = hp?.nama || 'HP';
        if (hp?.state === 'tampil')
            return nama;
        if (jetson === 'tampil')
            return 'Layar Jetson';
        if (airplay)
            return airplay;
        if (hp?.state === 'tertancap')
            return `Buka Tsunagu-Pad di ${nama}`;
        if (['tersambung', 'ditutup', 'berhenti'].includes(hp?.state))
            return `${nama} tersambung`;
        if (jetson)
            return jetson === 'ditutup' ? 'Jetson tersambung' : 'Menunggu Jetson…';
        return 'Menunggu HP atau iPad…';
    }

    _onLine(daemon, kind, line) {
        if (this._destroyed)
            return;
        if (this._daemon !== daemon)
            return;

        if (line.startsWith('{')) {
            let ev;
            try {
                ev = JSON.parse(line);
            } catch {
                return;
            }
            switch (ev.event) {
            case 'ready':
                this._urls = (ev.urls ?? '').split(' ').filter(Boolean);
                this._qrRows = ev.qr;
                this._qrIndex = 0;
                if (kind === 'share' && ['Menyiapkan…', 'Menunggu izin GNOME…'].includes(this._status))
                    this._status = 'Menunggu iPad…';
                break;
            case 'hp':
                this._sumber.hp = ['putus', 'dicabut'].includes(ev.state) ? null : {state: ev.state, nama: ev.nama};
                break;
            case 'jetson':
                this._sumber.jetson = ev.state === 'dicabut' ? null : ev.state;
                break;
            case 'berkas':
                if (ev.state === 'diterima')
                    this._berkasMasuk.catat(ev.nama, ev.path, ev.dari);
                else if (ev.state === 'gagal')
                    this._notify(ev.message || 'Berkas gagal dikirim.');
                else if (ev.state === 'terkirim')
                    this._berkasKeluar.catat(ev.nama);
                else if (ev.state === 'menawarkan')
                    this._notify(`Terima berkasnya di ${ev.ke}.`);
                break;
            case 'klip':
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, ev.teks);
                break;
            case 'client':
                if (kind === 'receive') {
                    if (ev.state === 'locked')
                        this._notify(`Terlalu banyak kode akses salah dari ${ev.addr}; alamat itu diblokir sebentar.`);
                } else if (ev.state === 'connected') {
                    this._status = 'Terhubung ke iPad';
                    /* Setiap perangkat baru yang memegang kendali diberitahukan,
                       supaya sambungan yang tidak dikenal langsung terlihat. */
                    if (ev.addr && ev.addr !== this._lastClient) {
                        this._lastClient = ev.addr;
                        this._notify(`iPad tersambung dari ${ev.addr} dan bisa mengendalikan layar ini.`);
                    }
                } else if (ev.state === 'disconnected') {
                    this._status = 'Menunggu iPad…';
                } else if (ev.state === 'rejected') {
                    this._status = 'Kode akses ditolak';
                } else if (ev.state === 'locked') {
                    this._notify(`Terlalu banyak kode akses salah dari ${ev.addr}; alamat itu diblokir sebentar.`);
                }
                break;
            case 'portal':
                this._status = ev.state === 'waiting' ? 'Menunggu izin GNOME…' : 'Menyiapkan…';
                break;
            case 'stats':
                /* Layar yang diam hampir tidak menghasilkan frame; itu bukan masalah. */
                this._status = Number(ev.fps) > 0 ? `iPad · ${ev.fps} fps` : 'Terhubung ke iPad';
                break;
            case 'fokus':
                fokusJendela(ev.target);
                break;
            case 'gambar':
                this._coretan ??= new Coretan();
                this._coretan.terima(ev);
                break;
            case 'error':
                this._notify(ev.message);
                break;
            case 'warning':
                /* Peringatan yang perlu tindakan pengguna ditampilkan; sisanya cukup di log. */
                if (ev.message.startsWith('GNOME'))
                    this._notify(ev.message);
                else
                    console.warn(`Tsunagu-Pad: ${ev.message}`);
                break;
            }
        } else if (kind === 'receive') {
            /* Log UxPlay */
            const text = line.toLowerCase();
            if (text.includes('connection request from'))
                this._sumber.airplay = 'iPad menyambung…';
            else if (text.includes('begin streaming'))
                this._sumber.airplay = 'Layar iPad';
            else if (text.includes('connection closed'))
                this._sumber.airplay = null;
            else if (/\berror\b|failed/.test(text))
                console.error(`Tsunagu-Pad UxPlay: ${line}`);
            else
                return;
        }
        if (kind === 'receive')
            this._status = this._statusTerima();
        this._sync();
    }

    /* ---------- monitor & kabel ---------- */

    _queueMonitorCheck() {
        if (this._monitorCheckId)
            GLib.Source.remove(this._monitorCheckId);
        this._monitorCheckId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this._monitorCheckId = 0;
            this._checkMonitors().catch(e => console.warn(`Tsunagu-Pad: ${e.message}`));
            return GLib.SOURCE_REMOVE;
        });
    }

    async _refreshOutputs() {
        if (isWayland())
            return;
        const {outputs} = await xrandrOutputs();
        if (!this._destroyed)
            this._outputs = outputs;
    }

    /* Kabel/monitor dicolok, dicabut, atau diatur ulang: bagikan area yang benar. */
    async _checkMonitors() {
        if (this._destroyed || this._starting || isWayland())
            return;
        await this._refreshOutputs();

        const old = this._shareOutput;
        if (this._daemonKind === 'share' && old) {
            const target = await this._shareTarget();
            const moved = ['name', 'x', 'y', 'width', 'height'].some(k => target[k] !== old[k]);
            if (moved) {
                if (!this._outputs.some(o => o.name === old.name))
                    this._notify(`Monitor ${old.name} terlepas; Tsunagu-Pad pindah ke ${this._outputLabel(target)}.`);
                await this._restart();
            }
        }
        this._sync();
    }

    async _detectState() {
        await this._detectCapabilities();
        await this._refreshOutputs();
        this._sync();
        const mulai = lanjutkan || (baruLogin && this._config.autoStart && !this._lewatService());
        lanjutkan = baruLogin = false;
        if (mulai)
            this._start().catch(e => this._notify(e.message));
        await this._refreshHotspot();
    }

    async _detectCapabilities() {
        const bin = findBinary();
        if (!bin)
            return;
        const res = await run([bin, 'capabilities']);
        let caps;
        try {
            caps = JSON.parse(res.stdout.trim().split('\n').pop());
        } catch {
            return;
        }
        if (this._destroyed)
            return;
        this._hotspotSupported = caps.hotspot !== 'no';
        this._ipadSupported = caps.ipad === 'yes';
        /* Sekali saja: pilihan pengguna setelah ini tidak ditimpa. */
        if (caps.jetson === 'yes' && !this._config.jetsonDefaults) {
            this._config.jetsonDefaults = true;
            this._config.quality = 'monitor';
            saveConfig(this._config);
        }
        this._syncHotspot();
        this._sync();
    }

    /* ---------- hotspot ---------- */

    _syncHotspot() {
        /* Pekerjaan tak serempak bisa selesai setelah panel dibongkar; menyentuh
           widget yang sudah dibuang membuat GNOME Shell membanjiri log. */
        if (this._destroyed)
            return;
        const available = this._hotspotSupported || this._hotspotActive;
        this._hotspotSeparator.visible = available;
        this._hotspotSwitch.visible = available;
        this._hotspotSwitch.label.text = this._hotspotStatus || 'Hotspot langsung';
        this._hotspotSwitch.setSensitive(!this._hotspotBusy);
        if (!this._hotspotBusy)
            this._hotspotSwitch.setToggleState(this._hotspotActive);
        this._hotspotItem.visible = this._hotspotActive && !this._hotspotBusy;
    }

    async _systemHotspotActive() {
        const active = await run(['nmcli', '-t', '-f', 'UUID,TYPE', 'connection', 'show', '--active']);
        for (const line of active.stdout.split('\n')) {
            const [uuid, type] = line.split(':');
            if (type !== '802-11-wireless')
                continue;
            const mode = await run(['nmcli', '-g', '802-11-wireless.mode', 'connection', 'show', uuid]);
            if (mode.stdout.trim() === 'ap')
                return true;
        }
        return false;
    }

    async _hotspotFailureReason(res) {
        const log = await run(['journalctl', '-u', HOTSPOT_UNIT, '-b', '-n', '15', '-o', 'cat', '--no-pager']);
        const lines = log.stdout.split('\n').map(l => l.trim()).filter(l =>
            l && !l.startsWith(`${HOTSPOT_UNIT}:`) && !/^(Starting|Stopping|Stopped|Failed to start) /.test(l));
        return lines.pop() ?? lastLine(res, 'layanan hotspot gagal');
    }

    async _setHotspot(on) {
        if (this._hotspotBusy)
            return;
        this._hotspotBusy = true;
        this._hotspotStatus = on ? 'Menyalakan hotspot…' : 'Mematikan hotspot…';
        this._syncHotspot();
        try {
            if (!HOTSPOT_UNIT_DIRS.some(d => GLib.file_test(`${d}/${HOTSPOT_UNIT}`, GLib.FileTest.EXISTS)))
                throw new Error('komponen hotspot belum dipasang; jalankan ./install.sh');
            if (on && await this._systemHotspotActive())
                throw new Error('matikan dulu hotspot bawaan GNOME (Pengaturan, lalu Wi-Fi)');
            const res = await run(['systemctl', on ? 'start' : 'stop', HOTSPOT_UNIT]);
            if (!res.ok)
                throw new Error(on ? await this._hotspotFailureReason(res) : lastLine(res, 'gagal mematikan hotspot'));
            /* Alamat laptop untuk iPad berubah, jadi QR sambungan dibuat ulang. */
            if (this._daemonKind === 'share')
                await this._restart();
        } finally {
            this._hotspotBusy = false;
            this._hotspotStatus = '';
            await this._refreshHotspot();
        }
    }

    async _saveHotspotConfig(ssid, password) {
        const helper = HOTSPOT_HELPERS.find(h => GLib.file_test(h, GLib.FileTest.IS_EXECUTABLE));
        if (!helper)
            throw new Error('komponen hotspot belum dipasang; jalankan ./install.sh');
        /* Kata sandi lewat stdin agar tidak terlihat di daftar proses. */
        const res = await run(['pkexec', helper, ssid], `${password}\n`);
        if (!res.ok)
            throw new Error(lastLine(res, 'perubahan dibatalkan'));
        this._hotspotQrText = null;
        await this._refreshHotspot();
        this._notify(`Hotspot disimpan: “${ssid}”.`);
    }

    _refreshHotspot() {
        this._hotspotRefresh ??= this._doRefreshHotspot().finally(() => {
            this._hotspotRefresh = null;
        });
        return this._hotspotRefresh;
    }

    async _doRefreshHotspot() {
        let active = (await run(['systemctl', 'is-active', '--quiet', HOTSPOT_UNIT])).ok;
        if (active && !this._hotspotBusy && await this._systemHotspotActive()) {
            /* Hotspot bawaan GNOME dan ap0 berebut radio yang sama. */
            await run(['systemctl', 'stop', HOTSPOT_UNIT]);
            active = false;
            this._notify('Hotspot Tsunagu-Pad dimatikan karena hotspot bawaan GNOME dinyalakan.');
        }
        if (this._destroyed)
            return;
        this._hotspotActive = active;
        this._syncHotspot();
        if (!active)
            return;
        this._pantau();

        const config = readHotspotConfig();
        if (!config) {
            this._hotspotQr.visible = false;
            this._hotspotLabel.text = 'Hotspot aktif. Nama & kata sandi tidak bisa dibaca; jalankan ./install.sh.';
            return;
        }
        const text = wifiQrText(config.ssid, config.password);
        if (text !== this._hotspotQrText) {
            const bin = findBinary();
            const qr = bin ? await run([bin, 'qr', text]) : null;
            try {
                this._hotspotQr.setRows(JSON.parse(qr.stdout).rows);
                this._hotspotQrText = text;
            } catch {
                this._hotspotQr.setRows('');
            }
        }
        this._hotspotQr.visible = this._hotspotQrText === text;
        this._hotspotLabel.text = `Wi-Fi “${config.ssid}”\nSandi: ${config.password}`;
    }

    _notify(message) {
        Main.notify('Tsunagu-Pad', message);
    }

    shutdown() {
        this._destroyed = true;
        lanjutkan = !!this._daemon || !!this._restartId;
        this._hapusCoretan();
        for (const id of [this._restartId, this._monitorCheckId, this._pollId, this._copyTimeoutId]) {
            if (id)
                GLib.Source.remove(id);
        }
        this.menu.disconnect(this._menuOpenId);
        Main.layoutManager.disconnect(this._monitorsChangedId);
        this._langganan.forEach(id => Gio.DBus.session.signal_unsubscribe(id));
        Gio.bus_unwatch_name(this._namaBus);
        this._berkasMasuk.destroy();
        this._berkasKeluar.destroy();
        this._dialog?.close();
        this._daemon?.stop();
        this._daemon = null;
    }
});

const TsunaguPadIndicator = GObject.registerClass(
class TsunaguPadIndicator extends SystemIndicator {
    constructor(extension) {
        super();
        const icon = this._addIndicator();
        icon.iconName = 'video-display-symbolic';
        icon.visible = false;
        this.toggle = new TsunaguPadToggle(extension, icon);
        this.quickSettingsItems.push(this.toggle);
    }
});

export default class TsunaguPadExtension extends Extension {
    enable() {
        this._indicator = new TsunaguPadIndicator(this);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    disable() {
        this._indicator.toggle.shutdown();
        this._indicator.quickSettingsItems.forEach(item => item.destroy());
        this._indicator.destroy();
        this._indicator = null;
    }
}
