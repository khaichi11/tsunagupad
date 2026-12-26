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
import Pango from 'gi://Pango';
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
 * yang panjang (mis. kata sandi Wi-Fi) tetap menyisakan tempat untuk petunjuknya. */
const QR_MAX_PX = 168;
/* Setiap pilihan ditulis dengan akibatnya, bukan hanya namanya. Yang tersedia di
 * program lebih banyak (`tsunagupad share --help`); di panel cukup yang bedanya terasa. */
const KUALITAS = [
    ['hemat', 'Hemat', 'Gambar lebih kecil, 30 fps. Untuk Wi-Fi yang lemah.'],
    ['lancar', 'Lancar', 'Paling cepat merespons, 60 fps. Tulisan kecil agak buram.'],
    ['tajam', 'Tajam', 'Sejernih layar aslinya. Perlu Wi-Fi yang bagus.'],
];
/* Ukuran layar tambahan; rasio mendekati iPad supaya tidak ada bingkai hitam. */
const TULISAN = [
    ['1280x800', 'Besar', '1280 × 800, paling ringan'],
    ['1640x1024', 'Sedang', '1640 × 1024'],
    ['2360x1640', 'Kecil', '2360 × 1640, ruang kerja paling luas'],
];
/* Lewat apa sebuah perangkat tersambung: tulisan di panel, yang pendek, dan ikonnya. */
const JALUR = {
    usb: ['Kabel USB-C', 'USB-C', 'tsunagupad-usb-c-symbolic'],
    wifi: ['Wi-Fi', 'Wi-Fi', 'network-wireless-symbolic'],
    hotspot: ['Hotspot laptop', 'hotspot', 'network-wireless-hotspot-symbolic'],
    tailscale: ['Tailscale', 'Tailscale', 'network-vpn-symbolic'],
    komputer: ['Komputer ini', 'komputer ini', 'computer-symbolic'],
};
const KEADAAN = {
    tertancap: 'Buka Tsunagu-Pad di HP itu',
    menunggu: 'Menunggu Tsunagu-Pad di sana',
    tersambung: 'Tersambung',
    berhenti: 'Tersambung',
    ditutup: 'Tersambung, layarnya ditutup',
    tampil: 'Layarnya tampil di sini',
};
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
        secondSize: TULISAN[0][0],
        monitorName: '',
        quality: 'lancar',
        fullscreen: false,
        autoStart: false,
        tinjau: true,
        tuning: 2,
    };
    let config;
    try {
        const [, bytes] = GLib.file_get_contents(CONFIG_PATH);
        config = {...defaults, ...JSON.parse(new TextDecoder().decode(bytes))};
    } catch {
        return defaults;
    }
    /* Lima kualitas lama dijadikan tiga; bedanya tidak terasa di layar iPad. */
    if (['seimbang', 'monitor'].includes(config.quality))
        config.quality = 'tajam';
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

async function waylandOutputs() {
    const bin = findBinary();
    const res = bin ? await run([bin, 'monitors']) : {ok: false};
    if (!res.ok)
        return {outputs: []};
    return {outputs: JSON.parse(res.stdout).monitors.map(m => ({...m, name: m.device, label: m.name}))};
}

/* Keluaran program masuk ke catatan sistem supaya yang gagal bisa ditelusuri:
 * journalctl --user -t tsunagupad. Kode akses, kode QR, dan isi papan klip tidak
 * ikut, statistik yang datang tiap dua detik cukup sesekali, dan coretan tidak dicatat. */
let hitungStatistik = 0;
function catat(baris) {
    if (baris.startsWith('{"event":"gambar"') || baris.startsWith('{"event":"stats"') && hitungStatistik++ % 30)
        return;
    const isi = baris.replace(/"(qr|teks)":"(?:[^"\\]|\\.)*"/g, '"$1":"…"').replace(/#k=[^\s"&]+/g, '#k=…');
    GLib.log_structured('Tsunagu-Pad', GLib.LogLevelFlags.LEVEL_MESSAGE, {MESSAGE: isi, SYSLOG_IDENTIFIER: 'tsunagupad'});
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
        catat(`mulai: ${argv.slice(1).join(' ')}`);
        this._readNext();
    }

    _readNext() {
        this._stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (stream, res) => {
            let line = null;
            try {
                /* Dibaca sebagai byte: satu baris yang bukan UTF-8 tidak boleh membuat panel
                 * berhenti mendengarkan programnya. */
                const [isi] = stream.read_line_finish(res);
                line = isi && new TextDecoder().decode(isi);
            } catch (e) {
                if (this._cancellable.is_cancelled())
                    return; // stop()
                console.error(`Tsunagu-Pad: ${e.message}`);
            }
            if (line === null) {
                this._proc.wait_async(null, () => {
                    catat(this._proc.get_if_exited() ? `berhenti dengan kode ${this._proc.get_exit_status()}`
                        : `mati oleh sinyal ${this._proc.get_term_sig()}`);
                    this._onExit(this._proc.get_if_exited() ? this._proc.get_exit_status() : null);
                });
                return;
            }
            catat(line);
            /* Satu baris yang gagal ditangani tidak boleh membuat panel tuli untuk seterusnya. */
            try {
                this._onLine(line);
            } catch (e) {
                console.error(`Tsunagu-Pad: ${line.slice(0, 80)}: ${e.message}\n${e.stack}`);
            }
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
        this._tertutup = false;
        this.connect('destroy', () => {
            this._tertutup = true;
        });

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
            if (!this._tertutup)
                this.close();
        } catch (e) {
            if (this._tertutup)
                Main.notify('Tsunagu-Pad', `Hotspot gagal disimpan: ${e.message}`);
            else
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
        this._skala = 1;
        this._rows = [];
        this.connect('repaint', () => this._paint());
    }

    setRows(rows) {
        rows ??= '';
        const skala = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        if (rows === this._text && skala === this._skala)
            return;
        this._text = rows;
        this._skala = skala;
        this._rows = rows ? rows.split(',') : [];
        const modules = this._rows.length + 4;   // termasuk margin putih 2 modul
        const size = Math.max(2, Math.floor(QR_MAX_PX * skala / modules)) * modules;
        this.set_size(size, size);
        this.queue_repaint();
    }

    _paint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        /* Kartu putih bersudut bulat; margin 2 modul menjaga pola sudut QR tetap utuh. */
        const radius = Math.min(14 * this._skala, width / 8);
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

    setLabel(id, label) {
        const button = this._buttons.get(id);
        if (button.label !== label)
            button.set({label, accessible_name: label});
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
    _init(judul, isi, setuju, jawab, tolak = 'Tolak') {
        super._init({styleClass: 'tsunagupad-dialog', destroyOnClose: true});
        this._batal = false;
        let ya = false;
        const box = kotakTegak({x_expand: true, style_class: 'tsunagupad-dialog-box'});
        this.contentLayout.add_child(box);
        box.add_child(new St.Label({text: judul, style_class: 'tsunagupad-dialog-title'}));
        const info = new St.Label({text: isi, style_class: 'tsunagupad-dialog-label'});
        info.clutter_text.line_wrap = true;
        box.add_child(info);
        this.setButtons([
            {label: tolak, action: () => this.close(), key: Clutter.KEY_Escape, default: true},
            {label: setuju, action: () => {
                ya = true;
                this.close();
            }},
        ]);
        this.connect('closed', () => {
            if (!this._batal)
                jawab(ya);
        });
    }

    /* Yang bertanya sudah tidak ada: ditutup tanpa menjawab. */
    batalkan() {
        this._batal = true;
        this.close();
    }
});

/* Pemberitahuan berkas yang datang atau terkirim. Lewat D-Bus, bukan Main.notify, karena
 * perlu tombol dan bisa diperbarui di tempat: empat puluh foto cukup satu pemberitahuan.
 * judul(berkas, dari) menyusun judulnya; tombol = [nama, kerja] mengganti "Tampilkan". */
class KabarBerkas {
    constructor(judul, tombol = null) {
        this._judul = judul;
        this._tombol = tombol;
        this._id = 0;
        this._timer = 0;
        this._berkas = [];
        this._tampil = 0;       /* berapa di antaranya yang sudah diberitahukan */
        this._terkirim = 0;     /* pemberitahuan yang nomornya belum dijawab */
        const dengar = (sinyal, kerja) => Gio.DBus.session.signal_subscribe('org.freedesktop.Notifications',
            'org.freedesktop.Notifications', sinyal, '/org/freedesktop/Notifications', null,
            Gio.DBusSignalFlags.NONE, (conn, sender, path, iface, signal, params) => {
                if (params.deepUnpack()[0] === this._id)
                    kerja();
            });
        this._langganan = [
            dengar('ActionInvoked', () => this._tombol ? this._tombol[1]() : this._tampilkan()),
            dengar('NotificationClosed', () => {
                this._id = 0;
                /* Yang datang sesudahnya masih harus diberitahukan. */
                if (!this._terkirim) {
                    this._berkas.splice(0, this._tampil);
                    this._tampil = 0;
                }
            }),
        ];
    }

    catat(nama, path = null, dari = '', jumlah = 1) {
        for (let i = 0; i < jumlah; i++)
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
        if (!n)
            return;
        this._tampil = n;
        const {nama, path, dari} = this._berkas[n - 1];
        const judul = this._judul(n === 1 ? 'Berkas' : `${n} berkas`, dari ? ` dari ${dari}` : '');
        const isi = n === 1 ? nama : `${nama} dan ${n - 1} lainnya`;
        const aksi = this._tombol ? ['default', this._tombol[0], 'tombol', this._tombol[0]]
            : path ? ['default', 'Tampilkan', 'folder', 'Tampilkan di Files'] : [];
        this._terkirim++;
        Gio.DBus.session.call('org.freedesktop.Notifications', '/org/freedesktop/Notifications',
            'org.freedesktop.Notifications', 'Notify',
            new GLib.Variant('(susssasa{sv}i)', ['Tsunagu-Pad', this._id, 'folder-download-symbolic', judul,
                GLib.markup_escape_text(isi, -1), aksi, {transient: new GLib.Variant('b', !aksi.length)}, -1]),
            new GLib.VariantType('(u)'), Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                this._terkirim--;
                try {
                    [this._id] = conn.call_finish(res).deepUnpack();
                    if (!this._berkas.length)
                        this._tutupKabar();     /* sudah diurus selagi pemberitahuannya dibuat */
                } catch (e) {
                    Main.notify(judul, isi);
                }
            });
    }

    /* Tidak berlaku lagi: berkasnya sudah diurus. */
    tutup() {
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
        this._berkas = [];
        this._tampil = 0;
        this._tutupKabar();
    }

    _tutupKabar() {
        if (this._id) {
            Gio.DBus.session.call('org.freedesktop.Notifications', '/org/freedesktop/Notifications',
                'org.freedesktop.Notifications', 'CloseNotification', new GLib.Variant('(u)', [this._id]),
                null, Gio.DBusCallFlags.NONE, -1, null, null);
        }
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
 * aplikasi di bawahnya. Koordinat sudah dalam piksel layar global dari program C.
 *
 * Goresan yang sedang ditarik punya lapisan sendiri sebesar goresannya. Yang sudah jadi ada
 * di satu lapisan seluas layar yang hanya digambar ulang saat goresannya bertambah atau
 * dibatalkan; menggambar ulang seluruh layar di tiap titik membuat desktopnya tersendat. */
class Coretan {
    constructor() {
        this._goresan = [];
        this._jadi = this._lapisan(() => this._goresan.slice(0, -1));
        this._baru = this._lapisan(() => this._goresan.slice(-1));
    }

    _lapisan(isi) {
        const area = new St.DrawingArea({reactive: false, visible: false});
        area.connect('repaint', () => {
            const cr = area.get_context();
            cr.translate(-area.x, -area.y);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.setLineJoin(Cairo.LineJoin.ROUND);
            for (const g of isi())
                this._goreskan(cr, g);
            cr.$dispose();
        });
        Main.uiGroup.add_child(area);
        return area;
    }

    _goreskan(cr, g) {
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

    /* Bidang yang memuat goresannya, dengan kelonggaran supaya tidak diubah di tiap titik. */
    _perluas(g, x, y) {
        const [x1, y1, x2, y2] = g.bidang ?? [x, y, x, y], tepi = g.tebal + 2;
        if (g.bidang && x - tepi >= x1 && y - tepi >= y1 && x + tepi <= x2 && y + tepi <= y2)
            return;
        const longgar = tepi + 120;
        g.bidang = [
            Math.max(0, Math.min(x1, Math.floor(x - longgar))), Math.max(0, Math.min(y1, Math.floor(y - longgar))),
            Math.min(global.stage.width, Math.max(x2, Math.ceil(x + longgar))),
            Math.min(global.stage.height, Math.max(y2, Math.ceil(y + longgar))),
        ];
    }

    _tata() {
        const g = this._goresan.at(-1);
        this._baru.visible = !!g;
        if (g) {
            const [x1, y1, x2, y2] = g.bidang;
            this._baru.set_position(x1, y1);
            this._baru.set_size(Math.max(1, x2 - x1), Math.max(1, y2 - y1));
            this._baru.queue_repaint();
        }
    }

    terima(ev) {
        const x = Number(ev.x), y = Number(ev.y);
        switch (ev.aksi) {
        case 'mulai': {
            const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(ev.warna ?? '') ?? [0, 'ff', '3b', '30'];
            const g = {warna: [1, 2, 3].map(i => parseInt(m[i], 16) / 255),
                tebal: Math.max(2, Math.min(30, Number(ev.tebal) || 6)), titik: [[x, y]]};
            this._perluas(g, x, y);
            this._goresan.push(g);
            break;
        }
        case 'titik':
            if (this._goresan.length) {
                const g = this._goresan.at(-1);
                g.titik.push([x, y]);
                this._perluas(g, x, y);
                this._tata();
            }
            return;
        case 'undo':
            this._goresan.pop();
            break;
        case 'hapus':
            this._goresan = [];
            break;
        }
        this._jadi.visible = this._goresan.length > 1;
        this._jadi.set_size(global.stage.width, global.stage.height);
        this._jadi.queue_repaint();
        this._tata();
        for (const area of [this._jadi, this._baru])
            Main.uiGroup.set_child_above_sibling(area, null);
    }

    destroy() {
        this._jadi.destroy();
        this._baru.destroy();
    }
}

/* Satu perangkat yang tersambung: apa, sedang apa, dan lewat kabel atau tanpa kabel. */
class BarisPerangkat {
    constructor(folder) {
        this._folder = folder;
        this.actor = new St.BoxLayout({x_expand: true, style_class: 'tsunagupad-perangkat', visible: false});
        this._ikon = new St.Icon({style_class: 'tsunagupad-perangkat-ikon'});
        const kotak = kotakTegak({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._nama = new St.Label({style_class: 'tsunagupad-perangkat-nama'});
        this._ket = new St.Label({style_class: 'tsunagupad-caption tsunagupad-perangkat-ket'});
        for (const l of [this._nama, this._ket]) {
            l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            kotak.add_child(l);
        }
        this._jalur = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER});
        this._jalurIkon = new St.Icon({style_class: 'tsunagupad-pill-icon'});
        this._jalurNama = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._jalur.add_child(this._jalurIkon);
        this._jalur.add_child(this._jalurNama);
        this.actor.add_child(this._ikon);
        this.actor.add_child(kotak);
        this.actor.add_child(this._jalur);
    }

    atur(d) {
        this.actor.visible = !!d;
        if (!d)
            return;
        const [nama, , ikon] = JALUR[d.lewat] ?? JALUR.wifi;
        this._ikon.icon_name = d.ikon;
        this._nama.text = d.nama;
        this._ket.text = d.ket;
        this._jalurNama.text = nama;
        /* Lubang USB-C tidak ada di tema ikon, jadi dibawa sendiri. */
        if (ikon.startsWith('tsunagupad-'))
            this._jalurIkon.gicon = Gio.icon_new_for_string(`${this._folder}/icons/${ikon}.svg`);
        else
            this._jalurIkon.icon_name = ikon;
        this._jalur.style_class = `tsunagupad-jalur ${d.lewat === 'usb' ? 'tsunagupad-jalur-kabel' : 'tsunagupad-jalur-nirkabel'}`;
    }
}

const TsunaguPadToggle = GObject.registerClass(
class TsunaguPadToggle extends QuickMenuToggle {
    constructor(extension, panelIcon) {
        super({title: 'Tsunagu-Pad', iconName: 'video-display-symbolic', toggleMode: false});

        this._folder = extension.path;
        this._panelIcon = panelIcon;
        this._config = loadConfig();
        saveConfig(this._config);

        this._daemon = null;
        this._daemonKind = null;
        this._starting = false;
        this._mengulang = false;    /* yang lama sedang dihentikan untuk diganti */
        this._startedAt = 0;
        this._quickExits = 0;
        this._bergantiPada = -Infinity;
        this._status = '';
        this._urls = [];
        this._jalur = [];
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
        this._hotspotText = '';
        this._hotspotRefresh = null;
        this._gulirId = 0;
        this._langkah = 'wifi';     /* wifi | buka: kode QR yang sedang ditampilkan */
        this._stasiun = null;       /* perangkat yang sudah masuk hotspot */
        this._restartId = 0;
        this._monitorCheckId = 0;
        this._copyTimeoutId = 0;
        this._pollId = 0;
        this._destroyed = false;
        this._berkasMasuk = new KabarBerkas((berkas, dari) => `${berkas} diterima${dari}`);
        this._berkasKeluar = new KabarBerkas(berkas => `${berkas} terkirim`);
        this._berkasTinjau = new KabarBerkas((berkas, dari) => `${berkas}${dari} menunggu ditinjau`,
            ['Tinjau', () => this._tinjau()]);
        this._menunggu = 0;

        this.menu.setHeader('video-display-symbolic', 'Tsunagu-Pad', 'Satukan layar Ubuntu, iPad, dan HP');
        this._buildMenu();

        this.connect('clicked', () => {
            if (this._starting || this._mengulang)
                return;
            if (this._daemon || this._restartId)
                this._stopDaemon().catch(e => this._notify(e.message));
            else if (this._serviceActive)
                this._stopService().catch(e => this._notify(e.message));
            else
                this._start().catch(e => this._notify(e.message));
        });
        this._menuOpenId = this.menu.connect('open-state-changed', (menu, open) => {
            if (!open)
                return;
            this._batasiTinggi();
            this._rebuildMonitorMenu().catch(e => console.warn(`Tsunagu-Pad: ${e.message}`));
            this._refreshHotspot().catch(e => console.warn(`Tsunagu-Pad: ${e.message}`));
            this._refreshService().catch(() => {});
            this._pantau();
        });
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed',
            () => this._queueMonitorCheck());
        this._tanya = [];
        this._ulangTanyaId = 0;
        const tanya = (sinyal, susun) => Gio.DBus.session.signal_subscribe(null, IZIN_IFACE, sinyal, IZIN_PATH, null,
            Gio.DBusSignalFlags.NONE, (conn, sender, path, iface, signal, params) => {
                const isi = params.deepUnpack();
                const kunci = `${sinyal} ${isi[0]}`;
                if (this._tanya.some(x => x.kunci === kunci))
                    return;
                this._tanya.push({kunci, id: isi[0], susun: () => susun(...isi)});
                this._tanyakan();
            });
        this._langganan = [
            tanya('MintaIzin', (sidik, nama, alamat) => new TanyaDialog('Izinkan perangkat baru?',
                `${nama || 'Perangkat tanpa nama'} dari ${alamat} ingin ${this._daemonKind === 'receive'
                    ? 'menampilkan layarnya di komputer ini serta mengirim dan menerima berkas'
                    : 'mengendalikan komputer ini'}.\n` +
                'Izinkan hanya bila itu perangkat Anda sendiri. Perangkat yang diizinkan diingat.',
                'Izinkan', ya => izinPanggil('Jawab', new GLib.Variant('(sb)', [sidik, ya])))),
            tanya('MintaKiriman', (id, dari, isi) => new TanyaDialog(`Terima berkas dari ${dari}?`,
                `${isi}\n${this._config.tinjau ? 'Isinya bisa ditinjau dulu sebelum disimpan.' : 'Disimpan di folder Unduhan.'} ` +
                'Perangkat yang diterima diingat.',
                'Terima', ya => izinPanggil('JawabKiriman', new GLib.Variant('(sb)', [id, ya])))),
            tanya('MintaTujuan', (id, ke, isi) => new TanyaDialog(`Kirim ke ${ke}?`,
                `${isi}\nKirim hanya bila itu perangkat Anda sendiri: siapa pun di jaringan ini bisa memakai nama itu. ` +
                'Perangkat yang dipilih diingat, juga saat ia mengirim ke sini.',
                'Kirim', ya => izinPanggil('JawabKiriman', new GLib.Variant('(sb)', [id, ya])), 'Batal')),
            Gio.DBus.session.signal_subscribe(null, IZIN_IFACE, 'TanyaSelesai', IZIN_PATH, null, Gio.DBusSignalFlags.NONE,
                (conn, sender, path, iface, signal, params) => this._batalTanya(params.deepUnpack()[0])),
        ];
        /* Berbagi layar bisa dinyalakan service login; namanya di bus muncul dan hilang
         * bersama prosesnya, jadi tidak perlu ditanyakan berkala. */
        this._namaBus = Gio.bus_watch_name(Gio.BusType.SESSION, IZIN_BUS, Gio.BusNameWatcherFlags.NONE,
            () => this._refreshService().catch(() => {}), () => {
                this._batalTanya();
                this._refreshService().catch(() => {});
            });

        this._sync();
        this._refreshService().catch(() => {});
        this._detectState().catch(e => console.warn(`Tsunagu-Pad: ${e.message}`));
    }

    /* Satu pertanyaan pada satu waktu, sisanya antre. */
    _tanyakan() {
        const x = this._tanya[0];
        if (!x || this._dialog || this._destroyed)
            return;
        const dialog = x.susun();
        if (!dialog.open()) {
            /* Di X11 menu aplikasi yang sedang terbuka memegang mouse dan papan ketik. */
            dialog.destroy();
            this._ulangTanyaId ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                this._ulangTanyaId = 0;
                this._tanyakan();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        this._dialog = dialog;
        dialog.connect('destroy', () => {
            this._dialog = null;
            this._tanya = this._tanya.filter(y => y !== x);
            this._tanyakan();
        });
    }

    /* Pertanyaan yang tidak ditunggu siapa pun lagi, atau semuanya bila programnya berhenti. */
    _batalTanya(id = null) {
        const tampil = this._tanya[0];
        this._tanya = this._tanya.filter(x => id !== null && x.id !== id);
        if (this._tanya[0] !== tampil)
            this._dialog?.batalkan();
    }

    /* Hotspot hanya dipantau selama menunya terbuka atau hotspotnya menyala, dan jarang
     * selama tidak ada yang melihatnya: tiap pemeriksaan menjalankan beberapa program. */
    _pantau() {
        if (this._pollId)
            return;
        let ke = 0;
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            if (!this._hotspotActive && !this.menu.isOpen) {
                this._pollId = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (this.menu.isOpen || ++ke % 6 === 0)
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

    /* Baris pengaturan: nama di kiri, nilainya di kanan, pilihannya terbuka di bawahnya. */
    _barisPilihan(nama) {
        const baris = new PopupMenu.PopupSubMenuMenuItem(nama, false);
        baris.label.x_expand = true;
        if (baris._triangleBin)
            baris._triangleBin.x_expand = false;
        baris.nilai = new St.Label({style_class: 'tsunagupad-value', y_align: Clutter.ActorAlign.CENTER});
        baris.nilai.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        baris.insert_child_above(baris.nilai, baris.label);
        baris.menu.connect('open-state-changed', (_menu, open) => {
            this._batasiTinggi();
            if (open)
                this._tampakkan(baris);
        });
        this._isi.addMenuItem(baris);
        return baris;
    }

    /* Sejak GNOME 50 mengubah sakelar dari kode ikut memancarkan 'toggled'. Tanpa penjaga
     * ini hotspot yang baru diketahui menyala akan dinyalakan sekali lagi, dan gagal
     * menyimpan akan membolak-balik sakelarnya tanpa henti. */
    _sakelar(menu, nama, awal, ubah) {
        const item = new PopupMenu.PopupSwitchMenuItem(nama, awal);
        let dariKode = false;
        item.connect('toggled', (_item, state) => {
            if (!dariKode)
                ubah(state);
        });
        item.atur = state => {
            dariKode = true;
            item.setToggleState(state);
            dariKode = false;
        };
        menu.addMenuItem(item);
        return item;
    }

    /* Satu pilihan: nama, dan di bawahnya apa bedanya dengan yang lain. */
    _pilihan(baris, nama, jelas, pilih) {
        const item = new PopupMenu.PopupBaseMenuItem({style_class: 'tsunagupad-pilihan'});
        const kotak = kotakTegak({x_expand: true});
        kotak.add_child(new St.Label({text: nama}));
        const label = new St.Label({text: jelas, style_class: 'tsunagupad-caption tsunagupad-caption-left'});
        label.clutter_text.line_wrap = true;
        kotak.add_child(label);
        item.add_child(kotak);
        item.label_actor = kotak.get_first_child();
        /* Memilih tidak menutup panel: yang berubah langsung terlihat di barisnya. */
        item.activate = () => {
            baris.menu.close(true);
            pilih();
        };
        baris.menu.addMenuItem(item);
        return item;
    }

    _tandai(peta, dipilih) {
        for (const [id, item] of peta)
            item.setOrnament(id === dipilih ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
    }

    _buildMenu() {
        this.menu.box.add_style_class_name('tsunagupad-menu');

        /* Isinya bisa digulir: di layar kecil, atau bila tombol lain di Pengaturan Cepat
         * sudah banyak, bagian bawah menu yang panjang tidak pernah terlihat. */
        this._isi = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._isi);
        this.menu.box.remove_child(this._isi.actor);
        this._gulir = new St.ScrollView({
            style_class: 'tsunagupad-gulir', overlay_scrollbars: true, x_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        if ('child' in this._gulir)
            this._gulir.child = this._isi.actor;
        else
            this._gulir.add_actor(this._isi.actor);
        this.menu.box.add_child(this._gulir);

        this._modeControl = new Segmented([
            {id: 'share', label: 'Ubuntu ke iPad'},
            {id: 'receive', label: 'HP/iPad ke Ubuntu'},
        ]);
        this._modeControl.connect('selected', (control, id) => this._setMode(id));
        this._isi.addMenuItem(this._rowItem(this._modeControl));

        /* Paling banyak tiga sekaligus: HP, Jetson, dan layar iPad. */
        const perangkat = kotakTegak({x_expand: true, style_class: 'tsunagupad-daftar'});
        this._baris = [0, 1, 2].map(() => new BarisPerangkat(this._folder));
        for (const b of this._baris)
            perangkat.add_child(b.actor);
        this._perangkatItem = this._rowItem(perangkat);
        this._isi.addMenuItem(this._perangkatItem);

        /* Berkas yang ditahan sampai pengguna melihat isinya. */
        this._tinjauItem = this._isi.addAction('Tinjau berkas', () => this._tinjau());
        this._tinjauItem.add_style_class_name('tsunagupad-link');

        /* Hotspot menyala berarti ada dua kode yang harus dipindai berurutan. Yang tampil
         * satu per satu: dua kode berdampingan membuat kamera memilih yang salah. */
        this._langkahControl = new Segmented([
            {id: 'wifi', label: '1. Masuk Wi-Fi'},
            {id: 'buka', label: '2. Buka di iPad'},
        ]);
        this._langkahControl.connect('selected', (control, id) => {
            this._langkah = id;
            this._sync();
        });
        this._langkahItem = this._rowItem(this._langkahControl);
        this._isi.addMenuItem(this._langkahItem);

        /* Kode QR di kiri, petunjuk dan tombolnya di kanan. */
        this._qr = new QrCode();
        this._hotspotQr = new QrCode();
        /* Laptop bisa punya beberapa alamat (Wi-Fi, hotspot, Tailscale); klik QR untuk
           berganti bila perangkatnya tidak bisa membuka yang pertama. */
        this._qrButton = new St.Button({child: this._qr, y_align: Clutter.ActorAlign.CENTER,
            accessible_name: 'Kode QR; klik untuk alamat berikutnya'});
        this._qrButton.connect('clicked', () => this._nextAddress().catch(e => this._notify(e.message)));

        this._infoLabel = new St.Label({style_class: 'tsunagupad-caption tsunagupad-caption-left', x_expand: true});
        this._infoLabel.clutter_text.line_wrap = true;
        this._infoLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        const tombol = (ikon, teks, klik) => {
            const isi = new St.BoxLayout({style_class: 'tsunagupad-pill-box', x_align: Clutter.ActorAlign.CENTER});
            const label = new St.Label({text: teks, y_align: Clutter.ActorAlign.CENTER});
            isi.add_child(new St.Icon({icon_name: ikon, style_class: 'tsunagupad-pill-icon'}));
            isi.add_child(label);
            const b = new St.Button({style_class: 'tsunagupad-pill', child: isi, can_focus: true, x_expand: true,
                accessible_name: teks});
            b.connect('clicked', klik);
            return [b, label];
        };
        [this._copyButton, this._copyLabel] = tombol('edit-copy-symbolic', 'Salin alamat', () => this._copyAddress());
        [this._sendButton] = tombol('document-send-symbolic', 'Kirim berkas…',
            () => this._sendFiles().catch(e => this._notify(e.message)));

        const kanan = kotakTegak({x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'tsunagupad-kanan'});
        kanan.add_child(this._infoLabel);
        kanan.add_child(this._copyButton);
        kanan.add_child(this._sendButton);
        const kartu = new St.BoxLayout({x_expand: true, style_class: 'tsunagupad-info'});
        kartu.add_child(this._qrButton);
        kartu.add_child(this._hotspotQr);
        kartu.add_child(kanan);
        this._infoItem = this._rowItem(kartu);
        this._isi.addMenuItem(this._infoItem);

        this._kaki = new St.Label({style_class: 'tsunagupad-caption tsunagupad-caption-left', x_expand: true});
        this._kaki.clutter_text.line_wrap = true;
        this._kakiItem = this._rowItem(this._kaki);
        this._isi.addMenuItem(this._kakiItem);

        /* Monitor yang sudah ada, atau monitor baru yang hanya ada di iPad (Wayland). */
        this._monitorMenu = this._barisPilihan('Tampilkan di iPad');

        this._kualitasMenu = this._barisPilihan('Kualitas gambar');
        this._kualitasItem = new Map(KUALITAS.map(([id, nama, jelas]) =>
            [id, this._pilihan(this._kualitasMenu, nama, jelas, () => {
                this._config.quality = id;
                this._terapkan();
            })]));

        /* Layar tambahan selalu dikirim utuh, jadi yang dipilih bukan kualitasnya
         * melainkan seberapa besar tulisannya. */
        this._tulisanMenu = this._barisPilihan('Ukuran tulisan');
        this._tulisanItem = new Map(TULISAN.map(([id, nama, jelas]) =>
            [id, this._pilihan(this._tulisanMenu, nama, jelas, () => {
                this._config.secondSize = id;
                this._terapkan();
            })]));

        this._fullscreenSwitch = this._sakelar(this._isi, 'Layar penuh', this._config.fullscreen, state => {
            this._config.fullscreen = state;
            this._terapkan();
        });

        /* Jendela HP atau Jetson yang sempat ditutup. */
        this._windowItem = this._isi.addAction('Tampilkan layar HP', () => {
            izinPanggil('Jendela');
            this._keDepan(this._sumber.hp?.nama, 'Jetson', 'Tsunagu-Pad');
        });
        this._windowItem.add_style_class_name('tsunagupad-link');

        /* Laptop menjadi mouse dan keyboard Bluetooth untuk iPad. */
        this._ipadItem = this._isi.addAction('Kendalikan iPad', () => {
            izinPanggil('KendaliIpad');
            this._keDepan('Tsunagu-Pad');
        });
        this._ipadItem.add_style_class_name('tsunagupad-link');

        /* Hotspot hostapd di AP virtual; Wi-Fi utama tetap tersambung. */
        this._hotspotSwitch = this._sakelar(this._isi, '', false,
            state => this._setHotspot(state).catch(e => this._notify(`Hotspot gagal: ${e.message}`)));

        this._lainMenu = this._barisPilihan('Lainnya');
        const lain = this._lainMenu.menu;

        /* Seperti monitor: HP atau Jetson yang ditancapkan langsung tampil, tanpa
           membuka panel dulu. Di Jetson-nya sendiri: layarnya langsung bisa diambil. */
        this._autoSwitch = this._sakelar(lain, 'Siap sejak login', this._config.autoStart, state => {
            this._config.autoStart = state;
            saveConfig(this._config);
        });

        this._tinjauSwitch = this._sakelar(lain, 'Tinjau berkas sebelum disimpan', this._config.tinjau, state => {
            /* Yang masih ditahan tidak ditinggalkan tanpa tempat untuk melihatnya. */
            if (!state && this._tinjauItem.visible) {
                this._tinjauSwitch.atur(true);
                this._tinjau();
                return;
            }
            this._config.tinjau = state;
            this._terapkan();
        });

        /* Berkas penanda dibaca layar login dan service saat sesi berikutnya mulai. */
        this._bootSwitch = this._sakelar(lain, 'iPad aktif di sesi berikutnya',
            GLib.file_test(BOOT_FLAG, GLib.FileTest.EXISTS), state => {
                try {
                    if (state)
                        GLib.file_set_contents(BOOT_FLAG, '');
                    else
                        Gio.File.new_for_path(BOOT_FLAG).delete(null);
                } catch (e) {
                    this._bootSwitch.atur(!state);
                    this._notify(e.message);
                }
            });
        this._bootSwitch.visible = GLib.file_test(GLib.path_get_dirname(BOOT_FLAG), GLib.FileTest.IS_DIR);

        this._aturHotspot = lain.addAction('Atur nama dan kata sandi hotspot…', () => {
            new HotspotConfigDialog(readHotspotConfig(),
                (ssid, password) => this._saveHotspotConfig(ssid, password)).open();
        });

        /* Bila QR atau alamatnya sempat terlihat orang lain, kode akses lama
           dicabut di sini; iPad yang sah cukup memindai QR yang baru. */
        lain.addAction('Buat kode akses baru', () => {
            this._resetToken().catch(e => this._notify(e.message));
        });
        lain.addAction('Lupakan perangkat tepercaya', () => {
            izinPanggil('LupakanSemua');
            try {
                Gio.File.new_for_path(GLib.build_filenamev(
                    [GLib.get_user_config_dir(), 'tsunagupad', 'perangkat.json'])).delete(null);
            } catch {
                /* belum ada perangkat yang diingat */
            }
            this._notify('Semua perangkat dilupakan. Perangkat berikutnya harus diizinkan lagi.');
        });
    }

    /* Menu ini terbuka di bawah tombolnya, dan yang melewati tepi bawah monitor tidak
     * terlihat sama sekali. Tingginya dibatasi sisa tempat yang ada. */
    _batasiTinggi() {
        const monitor = Main.layoutManager.findMonitorForActor(this) ?? Main.layoutManager.primaryMonitor;
        if (!monitor || !this.get_stage())
            return;
        const [, y] = this.get_transformed_position();
        const kepala = this.menu.box.get_children().filter(a => a.visible && a !== this._gulir)
            .reduce((n, a) => n + a.get_preferred_height(-1)[1], 0);
        const skala = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const sisa = (monitor.y + monitor.height - y - this.height - kepala) / skala - 48;
        this._gulir.style = `max-height: ${Math.max(180, Math.floor(sisa))}px;`;
    }

    /* Pilihan yang dibuka di bagian bawah digulirkan sampai terlihat, sesudah
     * animasi bukanya selesai. */
    _tampakkan(baris) {
        if (this._gulirId)
            GLib.Source.remove(this._gulirId);
        this._gulirId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 280, () => {
            this._gulirId = 0;
            const geser = this._gulir.vadjustment ?? this._gulir.vscroll.adjustment;
            const atas = baris.get_allocation_box().y1;
            const bawah = baris.menu.actor.get_allocation_box().y2;
            if (bawah > geser.value + geser.page_size)
                geser.value = Math.min(atas, bawah - geser.page_size);
            return GLib.SOURCE_REMOVE;
        });
    }

    /* Menyala, atau sebentar lagi menyala lagi; oleh panel ini atau oleh service login. */
    _berjalan() {
        return !!(this._daemon || this._restartId || this._mengulang || this._serviceActive);
    }

    /* Pilihan baru langsung berlaku pada yang sedang berjalan. Yang dinyalakan service
     * login diambil alih: program baru menghentikan yang lama sendiri. */
    _terapkan() {
        saveConfig(this._config);
        if (this._berjalan()) {
            this._serviceActive = false;
            this._restart().catch(e => this._notify(e.message));
        }
        this._sync();
    }

    /* Berkas yang datang dilihat dulu di jendelanya sendiri, baru disimpan atau dibuang. */
    _tinjau() {
        izinPanggil('Tinjau');
        this._keDepan('Tinjau berkas', 'Review files');
    }

    /* Jendela yang dibuka program dari belakang hanya memunculkan pemberitahuan "sudah siap".
     * Yang diminta pengguna dari panel dibawa ke depan begitu ada. */
    _keDepan(...judul) {
        Main.panel.closeQuickSettings();
        if (this._depanId)
            GLib.Source.remove(this._depanId);
        let sisa = 50;
        const cari = () => {
            const jendela = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null)
                .find(w => judul.includes(w.get_title()));
            if (jendela)
                Main.activateWindow(jendela);
            if (!jendela && --sisa)
                return GLib.SOURCE_CONTINUE;
            this._depanId = 0;
            return GLib.SOURCE_REMOVE;
        };
        this._depanId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, cari);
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
        const index = (this._qrIndex + 1) % this._urls.length, url = this._urls[index];
        const res = await run([findBinary() ?? 'tsunagupad', 'qr', url]);
        if (this._destroyed || !res.ok || this._urls[index] !== url)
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
        this._terapkan();
        this._notify(message);
    }

    _outputName(o) {
        return o.label ?? (o.name.startsWith('eDP') ? 'Layar laptop' : o.name);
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
        const menu = this._monitorMenu;
        menu.menu.removeAll();
        const selected = this._selectedOutput();
        const peta = new Map();
        for (const o of this._outputs) {
            peta.set(o.name, this._pilihan(menu, this._outputName(o),
                `${o.width} × ${o.height}${o.primary ? ', layar utama' : ''}`, () => {
                    /* Disimpan per nama konektor, bukan urutan: urutan berubah saat kabel dicolok. */
                    this._config.monitorName = o.name;
                    this._config.second = false;
                    this._terapkan();
                }));
        }
        /* Monitor virtual kompositor hanya ada di Wayland. */
        if (isWayland()) {
            peta.set('', this._pilihan(menu, 'Layar tambahan', 'iPad menjadi monitor kedua; jendela bisa diseret ke sana', () => {
                this._config.second = true;
                this._terapkan();
            }));
        }
        this._tandai(peta, this._layarKedua() ? '' : selected?.name);
        this._sync();
    }

    _layarKedua() {
        return isWayland() && !!this._config.second;
    }

    _setMode(mode) {
        if (this._config.mode === mode)
            return;
        this._config.mode = mode;
        this._terapkan();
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
        const running = this._berjalan();
        const mode = this._config.mode;
        const share = mode === 'share';

        this.checked = running;
        if (this._starting || this._mengulang)
            this.subtitle = 'Menyiapkan…';
        else if (service && !this._restartId)
            this.subtitle = 'Aktif · iPad';
        else if (running)
            this.subtitle = this._status;
        else
            this.subtitle = share ? 'Ubuntu ke iPad' : 'HP/iPad ke Ubuntu';
        this._panelIcon.visible = running;

        this._modeControl.setSelected(mode);

        const perangkat = this._daemon ? this._perangkat() : [];
        this._perangkatItem.visible = perangkat.length > 0;
        this._baris.forEach((b, i) => b.atur(perangkat[i]));

        const selected = this._selectedOutput();
        const second = this._layarKedua();
        this._monitorMenu.visible = share && (isWayland() || this._outputs.length > 1);
        this._monitorMenu.nilai.text = second ? 'Layar tambahan' : selected ? this._outputName(selected) : 'Layar utama';
        this._tulisanMenu.visible = share && second;
        const tulisan = TULISAN.find(([id]) => id === this._config.secondSize) ?? TULISAN[0];
        this._tulisanMenu.nilai.text = tulisan[1];
        this._tandai(this._tulisanItem, tulisan[0]);
        this._kualitasMenu.visible = share && !second;
        const kualitas = KUALITAS.find(([id]) => id === (service ? 'tajam' : this._config.quality)) ?? KUALITAS[1];
        this._kualitasMenu.nilai.text = kualitas[1];
        this._tandai(this._kualitasItem, kualitas[0]);

        this._fullscreenSwitch.visible = !share;
        this._autoSwitch.visible = !this._lewatService();
        const tertutup = share ? [] : [
            ...this._sumber.hp?.state === 'ditutup' ? ['HP'] : [],
            ...this._sumber.jetson === 'ditutup' ? ['Jetson'] : [],
        ];
        this._tinjauItem.visible = running && this._menunggu > 0;
        this._tinjauItem.label.text = `Tinjau ${this._menunggu} berkas yang masuk…`;
        this._windowItem.visible = tertutup.length > 0;
        this._windowItem.label.text = `Tampilkan layar ${tertutup.join(' dan ')}`;
        this._ipadItem.visible = !share && running && this._daemonKind === 'receive' && this._ipadSupported;

        this._syncHotspot();
        this._syncKartu();
    }

    /* Kartu di atas: satu kode QR beserta petunjuknya. */
    _syncKartu() {
        const siap = !!this._daemonKind && !!this._qrRows;
        const wifi = this._hotspotActive && !this._hotspotBusy && !!this._hotspotText;
        const langkah = !siap || (wifi && this._langkah === 'wifi') ? 'wifi' : 'buka';
        const share = this._config.mode === 'share';
        const tampil = langkah === 'wifi' ? wifi : siap;

        this._langkahItem.visible = siap && wifi;
        this._langkahControl.setLabel('buka', share ? '2. Buka di iPad' : '2. Buka di HP');
        this._langkahControl.setSelected(langkah);
        this._infoItem.visible = tampil;
        this._hotspotQr.visible = langkah === 'wifi';
        this._qrButton.visible = langkah === 'buka';
        this._copyButton.visible = langkah === 'buka';
        this._sendButton.visible = langkah === 'buka';

        let kaki = '';
        if (langkah === 'wifi') {
            this._infoLabel.text = `Pindai dengan kamera untuk masuk Wi-Fi\n${this._hotspotText}`;
            kaki = siap ? '' : 'Sesudah itu nyalakan Tsunagu-Pad; kode berikutnya tampil di sini.';
        } else if (siap) {
            this._qr.setRows(this._qrRows);
            const alamat = this._urls[this._qrIndex] ?? '';
            const jalur = JALUR[this._jalur[this._qrIndex]]?.[0];
            this._infoLabel.text = share
                ? `Pindai dengan kamera iPad, atau buka di Safari:\n${alamat}${jalur ? `\nLewat ${jalur}` : ''}`
                : 'Pindai dengan HP atau iPad untuk mengirim berkas dan menampilkan layar HP.';
            kaki = [
                ...share ? [] : [`Layar iPad: Pusat Kontrol, Pencerminan Layar, lalu “${RECEIVER_NAME}”. HP atau Jetson dengan kabel: tancapkan saja.`],
                ...this._urls.length > 1 ? ['Tidak terbuka? Klik kodenya untuk alamat lain.'] : [],
            ].join('\n');
        }
        this._kaki.text = kaki;
        this._kakiItem.visible = tampil && !!kaki;
        if (this.menu.isOpen)
            this._batasiTinggi();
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
                /* X11: area dari xrandr. Wayland: nama monitornya, atau monitor baru. */
                if (this._layarKedua()) {
                    argv.push('--second', this._config.secondSize);
                } else if (isWayland()) {
                    if (this._config.monitorName)
                        argv.push('--monitor', this._config.monitorName);
                } else {
                    const out = await this._shareTarget();
                    this._shareOutput = out;
                    argv.push('--region', `${out.x},${out.y},${out.width},${out.height}`);
                }
            } else {
                argv = [bin, 'receive', '--name', RECEIVER_NAME];
                if (this._config.fullscreen)
                    argv.push('--fullscreen');
            }
            if (this._config.tinjau)
                argv.push('--review');
            if (this._destroyed)
                return;

            const daemon = new Daemon(argv,
                line => this._onLine(daemon, kind, line),
                kode => this._onExit(daemon, kode));
            this._daemon = daemon;
            this._daemonKind = kind;
            this._lastClient = null;
            this._startedAt = GLib.get_monotonic_time();
            this._status = 'Menyiapkan…';
            this._sumber = {};
            this._menunggu = 0;
            this._jalur = [];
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

    /* Coretan dan berkas yang belum ditinjau ikut hilang bersama programnya. */
    _bersihkan() {
        this._hapusCoretan();
        this._menunggu = 0;
        this._berkasTinjau.tutup();
    }

    _stopDaemon() {
        this._bersihkan();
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
        this._mengulang = true;
        try {
            await this._stopDaemon();
        } finally {
            this._mengulang = false;
        }
        if (!this._destroyed)
            await this._start();
    }

    _onExit(daemon, kode) {
        if (this._destroyed)
            return;
        if (this._daemon !== daemon)
            return;
        const kind = this._daemonKind;
        this._bersihkan();
        this._daemon = null;
        this._daemonKind = null;
        this._shareOutput = null;

        /* Berhenti rapi berarti sengaja dihentikan (dari GNOME, terminal, atau diganti
           proses lain). Berbagi layar yang langsung gagal berarti izinnya ditolak atau
           setelannya salah; mengulangnya hanya memunculkan jendela izin lagi. Kode 3 bukan
           kegagalan: monitornya berganti, dan programnya minta dinyalakan dengan ukuran baru. */
        const layarBerganti = kind === 'share' && kode === 3;
        const kini = GLib.get_monotonic_time();
        if (layarBerganti)
            this._bergantiPada = kini;
        const quick = !layarBerganti && kini - this._startedAt < 10 * GLib.USEC_PER_SEC;
        /* Sesudah monitor berganti GNOME kadang masih menata layarnya, jadi dicoba lagi. */
        const ulang = kode !== 0 && (kind === 'receive' || !quick || kini - this._bergantiPada < 20 * GLib.USEC_PER_SEC);
        if (ulang && this._config.mode === kind) {
            this._quickExits = quick ? this._quickExits + 1 : 0;
            if (this._quickExits >= 3) {
                this._quickExits = 0;
                this._notify('Tsunagu-Pad berhenti berulang kali. Pastikan tidak ada yang lain yang memakai port 8765, lalu nyalakan lagi.');
            } else {
                this._status = layarBerganti ? 'Menyesuaikan layar…' : 'Terputus, menyalakan ulang…';
                this._restartId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, layarBerganti ? 100 : 2000, () => {
                    this._restartId = 0;
                    if (!this._destroyed && !this._daemon && this._config.mode === kind)
                        this._start().catch(e => this._notify(e.message));
                    return GLib.SOURCE_REMOVE;
                });
            }
        }
        this._sync();
    }

    /* Perangkat yang tersambung, yang sedang tampil di atas. */
    _perangkat() {
        const {ipad, hp, jetson, airplay} = this._sumber;
        const daftar = [];
        if (ipad)
            daftar.push({ikon: 'tablet-symbolic', nama: 'iPad', lewat: ipad.lewat, tampil: true,
                ket: ipad.fps ? `Tersambung, ${ipad.fps} fps` : 'Tersambung'});
        if (hp)
            daftar.push({ikon: 'phone-symbolic', nama: hp.nama || 'HP', lewat: hp.lewat, tampil: hp.state === 'tampil',
                ket: KEADAAN[hp.state] ?? KEADAAN.tersambung, belum: hp.state === 'tertancap'});
        if (jetson)
            daftar.push({ikon: 'computer-symbolic', nama: 'Jetson', lewat: 'usb', tampil: jetson === 'tampil',
                ket: jetson === 'tertancap' ? 'Tertancap' : KEADAAN[jetson] ?? KEADAAN.tersambung,
                belum: ['tertancap', 'menunggu'].includes(jetson)});
        if (airplay)
            daftar.push({ikon: 'tablet-symbolic', nama: airplay.nama || 'iPad', lewat: airplay.lewat, tampil: airplay.tampil,
                ket: airplay.tampil ? KEADAAN.tampil : 'Menyambung…'});
        return daftar.sort((x, y) => (y.tampil ? 2 : y.belum ? 0 : 1) - (x.tampil ? 2 : x.belum ? 0 : 1));
    }

    /* Tulisan di tombolnya: perangkat yang paling penting dan lewat apa. */
    _ringkasan(kosong) {
        const d = this._perangkat()[0];
        return d ? `${d.nama} · ${(JALUR[d.lewat] ?? JALUR.wifi)[1]}` : kosong;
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
                this._jalur = (ev.jalur ?? '').split(' ').filter(Boolean);
                this._qrRows = ev.qr;
                this._qrIndex = 0;
                if (kind === 'share' && ['Menyiapkan…', 'Menunggu izin GNOME…'].includes(this._status))
                    this._status = 'Menunggu iPad…';
                break;
            case 'hp':
                this._sumber.hp = ['putus', 'dicabut'].includes(ev.state) ? null
                    : {state: ev.state, nama: ev.nama, lewat: ev.lewat};
                break;
            case 'jetson':
                this._sumber.jetson = ev.state === 'dicabut' ? null : ev.state;
                break;
            case 'berkas':
                if (ev.jumlah !== undefined) {
                    const sebelum = this._menunggu;
                    this._menunggu = Number(ev.jumlah) || 0;
                    if (!this._menunggu)
                        this._berkasTinjau.tutup();
                    else if (!sebelum && ev.state === 'menunggu')
                        this._berkasTinjau.catat(ev.nama, null, '', this._menunggu);     /* sisa dari sebelum dinyalakan */
                }
                if (ev.state === 'ditahan')
                    this._berkasTinjau.catat(ev.nama, null, ev.dari);
                else if (ev.state === 'diterima')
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
                    this._sumber.ipad = {lewat: ev.lewat};
                    this._status = this._ringkasan('');
                    /* Setiap perangkat baru yang memegang kendali diberitahukan,
                       supaya sambungan yang tidak dikenal langsung terlihat. */
                    if (ev.addr && ev.addr !== this._lastClient) {
                        this._lastClient = ev.addr;
                        this._notify(`iPad tersambung lewat ${(JALUR[ev.lewat] ?? JALUR.wifi)[0]} dari ${ev.addr} ` +
                            'dan bisa mengendalikan layar ini.');
                    }
                } else if (ev.state === 'disconnected') {
                    this._sumber.ipad = null;
                    this._status = 'Menunggu iPad…';
                } else if (ev.state === 'rejected') {
                    this._status = 'Kode akses ditolak';
                } else if (ev.state === 'locked') {
                    this._notify(`Terlalu banyak kode akses salah dari ${ev.addr}; alamat itu diblokir sebentar.`);
                }
                break;
            case 'ipad':
                /* Layar iPad di jendela Tsunagu-Pad; UxPlay sendiri tidak selalu mengabarkan akhirnya. */
                if (ev.state === 'layar')
                    this._sumber.airplay = {nama: 'iPad', lewat: this._airplayLewat ?? 'wifi', ...this._sumber.airplay, tampil: true};
                else if (ev.state === 'layar_habis')
                    this._sumber.airplay = null;
                break;
            case 'portal':
                this._status = ev.state === 'waiting' ? 'Menunggu izin GNOME…' : this._ringkasan('Menyiapkan…');
                break;
            case 'stats':
                /* Layar yang diam hampir tidak menghasilkan frame; itu bukan masalah. */
                if (this._sumber.ipad)
                    this._sumber.ipad.fps = Number(ev.fps) || 0;
                break;
            case 'fokus':
                fokusJendela(ev.target);
                return;
            case 'gambar':
                this._coretan ??= new Coretan();
                this._coretan.terima(ev);
                return;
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
            /* Log UxPlay. Alamat laptop yang dihubungi iPad menunjukkan jalurnya. */
            const text = line.toLowerCase();
            const alamat = text.match(/^local\s*:\s*([\d.]+)/);
            const siapa = line.match(/connection request from (.+?) \(/i);
            if (alamat)
                this._airplayLewat = this._jalur[this._urls.findIndex(u => u.includes(`//${alamat[1]}:`))] ?? 'wifi';
            else if (text.includes('connection request from'))
                this._sumber.airplay = {nama: siapa?.[1], lewat: this._airplayLewat ?? 'wifi', tampil: false};
            else if (text.includes('begin streaming'))
                this._sumber.airplay = {nama: 'iPad', lewat: this._airplayLewat ?? 'wifi', ...this._sumber.airplay, tampil: true};
            else if (text.includes('connection closed'))
                this._sumber.airplay = null;
            else if (/\berror\b|failed/.test(text))
                console.error(`Tsunagu-Pad UxPlay: ${line}`);
            else
                return;
        }
        if (kind === 'receive')
            this._status = this._ringkasan('Menunggu HP atau iPad…');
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
        const {outputs} = isWayland() ? await waylandOutputs() : await xrandrOutputs();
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
            this._config.quality = 'tajam';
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
        this._hotspotSwitch.visible = available;
        this._aturHotspot.visible = available;
        this._hotspotSwitch.label.text = this._hotspotStatus || 'Hotspot langsung';
        this._hotspotSwitch.setSensitive(!this._hotspotBusy);
        if (!this._hotspotBusy)
            this._hotspotSwitch.atur(this._hotspotActive);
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
            this._langkah = 'wifi';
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
        if (!active) {
            this._sync();
            return;
        }
        this._pantau();

        const config = readHotspotConfig();
        const text = config ? wifiQrText(config.ssid, config.password) : '';
        if (text !== this._hotspotQrText) {
            const bin = findBinary();
            const qr = text && bin ? await run([bin, 'qr', text]) : null;
            if (this._destroyed)
                return;
            this._hotspotQrText = text;
            try {
                this._hotspotQr.setRows(JSON.parse(qr.stdout).rows);
            } catch {
                this._hotspotQr.setRows('');
                this._hotspotQrText = text ? null : '';     /* dicoba lagi di pemeriksaan berikutnya */
            }
        }
        this._hotspotText = config ? `“${config.ssid}”\nSandi: ${config.password}`
            : 'Nama dan kata sandinya tidak bisa dibaca; jalankan ./install.sh.';

        /* Begitu perangkatnya masuk Wi-Fi, langkah berikutnya membuka alamatnya. */
        const stasiun = (await run(['iw', 'dev', 'ap0', 'station', 'dump'])).stdout.split('\n')
            .filter(l => l.startsWith('Station ')).length;
        if (this._destroyed)
            return;
        if (stasiun !== this._stasiun)
            this._langkah = stasiun > (this._stasiun ?? 0) ? 'buka' : stasiun ? this._langkah : 'wifi';
        this._stasiun = stasiun;
        this._sync();
    }

    _notify(message) {
        Main.notify('Tsunagu-Pad', message);
    }

    shutdown() {
        this._destroyed = true;
        lanjutkan = !!(this._daemon || this._restartId || this._mengulang || this._starting);
        this._bersihkan();
        for (const id of [this._restartId, this._monitorCheckId, this._pollId, this._copyTimeoutId, this._gulirId, this._depanId,
            this._ulangTanyaId]) {
            if (id)
                GLib.Source.remove(id);
        }
        this.menu.disconnect(this._menuOpenId);
        Main.layoutManager.disconnect(this._monitorsChangedId);
        this._langganan.forEach(id => Gio.DBus.session.signal_unsubscribe(id));
        Gio.bus_unwatch_name(this._namaBus);
        this._berkasMasuk.destroy();
        this._berkasKeluar.destroy();
        this._berkasTinjau.destroy();
        this._batalTanya();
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
