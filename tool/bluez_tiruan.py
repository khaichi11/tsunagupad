#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""BlueZ tiruan dengan satu adaptor dan iPad-iPad tiruan, untuk uji_ipad.mjs.

Dijalankan di bus sistem buatan sendiri (DBUS_SYSTEM_BUS_ADDRESS). iPad-nya membaca
layanan HID, memasangkan diri, dan berlangganan laporan dengan urutan panggilan yang sama
seperti BlueZ 5.64 sampai 5.85 (src/gatt-database.c). Perintah dibaca dari stdin, satu
per baris; kejadian ditulis ke stdout sebagai JSON:

  pasang NAMA CARA   iPad baru; CARA: kode | izin | ketik
  diam NAMA CARA     iPad yang sudah dipasangkan menyambung tanpa berlangganan laporan;
                     CARA: sembuh (berlangganan begitu layanannya diumumkan ulang) | tetap
  ulang NAMA         iPad yang tersambung melupakan laptop ini lalu memasangkan lagi: BlueZ
                     masih mengingat langganannya yang lama, jadi tiap laporan dikirim dua kali
                     sampai layanannya diumumkan ulang; iPad lalu berlangganan lagi
  sebentar NAMA      menyambung dengan kunci yang sudah dihapus di sini, lalu pergi seketika
  headset NAMA       perangkat lain milik laptop ini menyambung
  suara NAMA         iPad menyambung lewat Bluetooth klasik, dengan laptop ini sebagai pengeras
                     suaranya; bagi BlueZ sama-sama "Connected"
  kembali NAMA       menyambung lagi lewat LE; BlueZ mengingat langganannya
  putus NAMA [CARA]  sambungannya hilang; CARA: le (hanya yang itu) | laptop (diputuskan di
                     pengaturan Bluetooth komputer ini)
  basi NAMA          sambungannya hilang di kernel tanpa BlueZ dikabari; BlueZ terus menyebutnya
                     tersambung sampai diminta memutuskannya
  mati               Bluetooth dimatikan

Daftar sambungan yang di komputer asli dipegang kernel ditulis ke berkas HCI_TIRUAN dan dibaca
hci_tiruan.c.
"""
import hashlib
import json
import os
import sys

from gi.repository import Gio, GLib

SIFAT = 'org.freedesktop.DBus.Properties'
ADAPTOR = '/org/bluez/hci0'
XML = """<node>
<interface name='org.freedesktop.DBus.ObjectManager'>
 <method name='GetManagedObjects'><arg type='a{oa{sa{sv}}}' direction='out'/></method></interface>
<interface name='org.bluez.AgentManager1'>
 <method name='RegisterAgent'><arg type='o' direction='in'/><arg type='s' direction='in'/></method>
 <method name='RequestDefaultAgent'><arg type='o' direction='in'/></method>
 <method name='UnregisterAgent'><arg type='o' direction='in'/></method></interface>
<interface name='org.bluez.Adapter1'>
 <property name='Powered' type='b' access='readwrite'/><property name='Roles' type='as' access='read'/>
 <property name='Alias' type='s' access='read'/></interface>
<interface name='org.bluez.GattManager1'>
 <method name='RegisterApplication'><arg type='o' direction='in'/><arg type='a{sv}' direction='in'/></method>
 <method name='UnregisterApplication'><arg type='o' direction='in'/></method></interface>
<interface name='org.bluez.LEAdvertisingManager1'>
 <method name='RegisterAdvertisement'><arg type='o' direction='in'/><arg type='a{sv}' direction='in'/></method>
 <method name='UnregisterAdvertisement'><arg type='o' direction='in'/></method></interface>
<interface name='org.bluez.Device1'>
 <method name='Disconnect'/><signal name='Disconnected'><arg type='s'/><arg type='s'/></signal>
 <property name='Address' type='s' access='read'/><property name='AddressType' type='s' access='read'/>
 <property name='Alias' type='s' access='read'/><property name='Icon' type='s' access='read'/>
 <property name='Name' type='s' access='read'/><property name='Modalias' type='s' access='read'/>
 <property name='Paired' type='b' access='read'/><property name='Connected' type='b' access='read'/></interface>
</node>"""
info = Gio.DBusNodeInfo.new_for_xml(XML)
bus = Gio.bus_get_sync(Gio.BusType.SYSTEM)
nyala = os.environ.get('BLUEZ_MATI') is None
klien = agen = menyusul = None
didengar = set()
unsur = {}
terpasang, headset = set(), set()
jalur = {}                      # perangkat -> {'le', 'klasik'} yang sedang tersambung
basi = set()
SIFAT_PERANGKAT = ('Address', 'AddressType', 'Alias', 'Name', 'Icon', 'Modalias', 'Paired', 'Connected')


def lapor(kejadian, **isi):
    print(json.dumps({'event': kejadian, **isi}), flush=True)


def sinyal(path, iface, **sifat):
    bus.emit_signal(None, path, SIFAT, 'PropertiesChanged', GLib.Variant('(sa{sv}as)', (iface, sifat, [])))


def alamat(dev):
    """Alamat buatan, selalu sama untuk nama yang sama; uji_ipad.mjs menghitungnya juga."""
    n = hashlib.md5(dev.rsplit('_', 1)[1].encode()).hexdigest()
    return ':'.join(['02', *(n[i:i + 2] for i in range(0, 10, 2))]).upper()


def catat_jalur():
    if nama := os.environ.get('HCI_TIRUAN'):
        with open(nama + '.baru', 'w') as f:
            f.writelines(f'{alamat(dev)} {j}\n' for dev, isi in jalur.items() for j in sorted(isi))
        os.replace(nama + '.baru', nama)


def atur(dev, kini, sebab='Remote', baru=False):
    """Sambungan perangkat ini menjadi kini. Connected hanya dikabarkan bila berubah: yang kedua
    datang dan yang pertama dari dua pergi tanpa kabar."""
    lama = jalur.get(dev, set()) | ({'basi'} if dev in basi else set())
    basi.discard(dev)
    jalur[dev] = set(kini)
    catat_jalur()
    if lama - jalur[dev]:
        bus.emit_signal(None, dev, 'org.bluez.Device1', 'Disconnected', GLib.Variant('(ss)', (f'org.bluez.Reason.{sebab}', '')))
    if baru:        # yang belum dikenal dikabarkan BlueZ sebagai objek baru yang sudah tersambung
        bus.emit_signal(None, '/', 'org.freedesktop.DBus.ObjectManager', 'InterfacesAdded', GLib.Variant('(oa{sa{sv}})', (dev, {
            'org.bluez.Device1': {n: baca(None, None, dev, None, n) for n in ('Address', 'AddressType', 'Alias', 'Paired', 'Connected')}})))
    elif bool(lama) != bool(jalur[dev]):
        sinyal(dev, 'org.bluez.Device1', Connected=GLib.Variant('b', bool(jalur[dev])))


def panggil(path, iface, metode, isi, lanjut):
    """Memanggil program yang diuji; lanjut(hasil, nama_galat)."""
    def selesai(c, r):
        try:
            v = c.call_finish(r)
            lanjut(v.unpack() if v else None, None)
        except GLib.Error as e:
            lanjut(None, Gio.DBusError.get_remote_error(e) or str(e))
    bus.call(klien, path, iface, metode, isi, None, Gio.DBusCallFlags.NONE, 60000, None, selesai)


def dipanggil(c, pengirim, path, iface, metode, p, inv):
    global klien, agen, nyala, unsur, menyusul
    isi = p.unpack()
    if metode == 'GetManagedObjects':
        inv.return_value(GLib.Variant('(a{oa{sa{sv}}})', ({ADAPTOR: {
            'org.bluez.Adapter1': {'Powered': GLib.Variant('b', nyala), 'Roles': GLib.Variant('as', ['central', 'peripheral']),
                                   'Alias': GLib.Variant('s', 'laptop-uji')},
            'org.bluez.GattManager1': {}, 'org.bluez.LEAdvertisingManager1': {}},
            **{dev: {'org.bluez.Device1': {n: baca(None, None, dev, None, n) for n in SIFAT_PERANGKAT}} for dev in dikenal}},)))
        return
    if metode == 'RegisterAgent':
        agen = isi[0]
        lapor('agen', bisa=isi[1])
    elif metode == 'RegisterApplication':
        klien = pengirim
        lanjutkan, menyusul = menyusul, None

        def dapat(hasil, galat):
            if lanjutkan:
                GLib.timeout_add(100, lanjutkan)
            unsur.clear()
            unsur.update(hasil[0])
            lapor('layanan', uuid=sorted(v['org.bluez.GattService1']['UUID'][4:8] for v in unsur.values() if 'org.bluez.GattService1' in v))
            inv.return_value(None)
        if klien not in didengar:
            didengar.add(klien)
            bus.signal_subscribe(klien, SIFAT, 'PropertiesChanged', None, 'org.bluez.GattCharacteristic1', Gio.DBusSignalFlags.NONE, laporan)
        panggil(isi[0], 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects', None, dapat)
        return
    elif metode == 'RegisterAdvertisement':
        def iklan(hasil, galat):
            lapor('iklan', nyala=True, isi=hasil[0])
            inv.return_value(None)
        panggil(isi[0], SIFAT, 'GetAll', GLib.Variant('(s)', ('org.bluez.LEAdvertisement1',)), iklan)
        return
    elif metode == 'UnregisterApplication':
        lapor('layanan dicabut')
    elif metode == 'UnregisterAdvertisement':
        lapor('iklan', nyala=False)
    elif metode == 'UnregisterAgent':
        lapor('agen dicabut')
    elif metode == 'Disconnect':
        # Aslinya dua detik; jawabannya baru datang sesudah semua sambungannya benar-benar putus.
        def putus():
            lapor('diputuskan', path=path)
            atur(path, set(), 'Local')
            inv.return_value(None)
            return False
        GLib.timeout_add(1000 if jalur.get(path) == {'klasik'} else 300, putus)
        return
    inv.return_value(None)


def baca(c, pengirim, path, iface, nama):
    if nama == 'Powered':
        return GLib.Variant('b', nyala)
    if nama == 'Roles':
        return GLib.Variant('as', ['central', 'peripheral'])
    if nama in ('Paired', 'Connected'):
        return GLib.Variant('b', path in terpasang if nama == 'Paired' else bool(jalur.get(path)) or path in basi)
    if nama == 'Address':
        return GLib.Variant('s', alamat(path))
    if nama == 'AddressType':
        return GLib.Variant('s', 'public')
    if nama == 'Icon':
        return GLib.Variant('s', 'audio-headset' if path in headset else 'computer')
    if nama == 'Modalias':
        return GLib.Variant('s', 'bluetooth:v05D6p000Ad0240' if path in headset else 'bluetooth:v004Cp7900d1B20')
    return GLib.Variant('s', 'laptop-uji' if path == ADAPTOR else path.rsplit('_', 1)[1])


def tulis(c, pengirim, path, iface, nama, nilai):
    global nyala
    nyala = nilai.unpack()
    lapor('adaptor', nyala=nyala)
    return True


def laporan(c, pengirim, path, iface, nama, p):
    isi = p.unpack()[1].get('Value')
    if isi is not None:
        lapor('laporan', nomor=nomor[path][0], isi=bytes(isi).hex())


nomor = {}
dikenal = set()


def perangkat(nama):
    dev = f'{ADAPTOR}/dev_{nama}'
    if dev not in dikenal:
        dikenal.add(dev)
        bus.register_object(dev, info.lookup_interface('org.bluez.Device1'), dipanggil, baca, None)
    return dev


def ipad(nama, cara):
    """Yang dikerjakan BlueZ saat sebuah iPad menyambung dan membuka layanan HID."""
    dev = f'{ADAPTOR}/dev_{nama}'
    opsi = {'device': GLib.Variant('o', dev), 'link': GLib.Variant('s', 'LE')}
    if cara:
        baru = dev not in dikenal
        perangkat(nama)
        atur(dev, {'le'}, baru=baru)
    kar = {k: v['org.bluez.GattCharacteristic1'] for k, v in unsur.items() if 'org.bluez.GattCharacteristic1' in v}
    des = {k: v['org.bluez.GattDescriptor1'] for k, v in unsur.items() if 'org.bluez.GattDescriptor1' in v}
    peta = next(k for k, v in kar.items() if v['UUID'].startswith('00002a4b'))
    langkah = []

    def lanjut():
        if langkah:
            langkah.pop(0)()

    def dipasangkan(hasil, galat):
        lapor('dipasangkan', nama=nama, galat=galat)
        if galat:
            atur(dev, set(), 'Authentication')
        else:
            terpasang.add(dev)
            sinyal(dev, 'org.bluez.Device1', **{n: baca(None, None, dev, None, n) for n in ('Paired', 'Icon', 'Modalias')})
            lanjut()

    def pasang():
        if cara == 'kode':
            panggil(agen, 'org.bluez.Agent1', 'RequestConfirmation', GLib.Variant('(ou)', (dev, 7421)), dipasangkan)
        elif cara == 'izin':
            panggil(agen, 'org.bluez.Agent1', 'RequestAuthorization', GLib.Variant('(o)', (dev,)), dipasangkan)
        else:
            panggil(agen, 'org.bluez.Agent1', 'DisplayPasskey', GLib.Variant('(ouq)', (dev, 654321, 0)), dipasangkan)

    # Peta laporan lebih panjang dari satu paket, jadi dibaca sepotong-sepotong.
    potong = bytearray()

    def baca_peta():
        def dapat(hasil, galat):
            isi = bytes(hasil[0])
            potong.extend(isi[:182])
            if len(isi) > 182:
                baca_peta()
            else:
                lapor('peta', nama=nama, isi=potong.hex())
                lanjut()
        o = dict(opsi)
        if potong:
            o['offset'] = GLib.Variant('q', len(potong))
        panggil(peta, 'org.bluez.GattCharacteristic1', 'ReadValue', GLib.Variant('(a{sv})', (o,)), dapat)

    def baca_rujukan(path):
        def dapat(hasil, galat):
            nomor[des[path]['Characteristic']] = list(hasil[0])
            lanjut()
        return lambda: panggil(path, 'org.bluez.GattDescriptor1', 'ReadValue', GLib.Variant('(a{sv})', (opsi,)), dapat)

    def langgan(path):
        def soket(hasil, galat):
            # BlueZ hanya memakai StartNotify bila soketnya ditolak dengan galat selain ini.
            assert galat and galat not in ('org.bluez.Error.Failed', 'org.freedesktop.DBus.Error.NoReply'), galat
            mulai()

        def mulai():
            panggil(path, 'org.bluez.GattCharacteristic1', 'StartNotify', None, lambda h, g: lanjut())
        o = {**opsi, 'mtu': GLib.Variant('q', 185)}
        if 'NotifyAcquired' in kar[path]:
            return lambda: panggil(path, 'org.bluez.GattCharacteristic1', 'AcquireNotify', GLib.Variant('(a{sv})', (o,)), soket)
        return mulai

    langkah += [*([pasang] if cara else []), baca_peta, *map(baca_rujukan, des),
                *(langgan(k) for k, v in kar.items() if any('notify' in f for f in v['Flags'])),
                lambda: lapor('berlangganan', nama=nama, rujukan=sorted(nomor.values()))]
    lanjut()


sisa = b''


def masuk(fd, syarat):
    global sisa
    isi = os.read(fd, 65536)
    if not isi:
        utama.quit()
        return False
    *baris, sisa = (sisa + isi).split(b'\n')
    for b in baris:
        perintah(b.decode().split())
    return True


def perintah(kata):
    global nyala, menyusul
    if kata[0] == 'pasang':
        ipad(kata[1], kata[2])
    elif kata[0] in ('diam', 'headset'):
        dev = perangkat(kata[1])
        terpasang.add(dev)
        if kata[0] == 'headset':
            headset.add(dev)
        sinyal(dev, 'org.bluez.Device1', **{n: baca(None, None, dev, None, n) for n in SIFAT_PERANGKAT[:-1]})
        atur(dev, {'klasik'} if kata[0] == 'headset' else {'le'})
        if kata[-1] == 'sembuh':
            menyusul = lambda: ipad(kata[1], None)
    elif kata[0] == 'ulang':
        menyusul = lambda: ipad(kata[1], None)
        ipad(kata[1], None)
    elif kata[0] == 'sebentar':
        dev = perangkat(kata[1])
        atur(dev, {'le'}, baru=True)
        GLib.timeout_add(200, lambda: atur(dev, set()))
    elif kata[0] in ('suara', 'kembali'):
        dev = perangkat(kata[1])
        atur(dev, jalur.get(dev, set()) | {'klasik' if kata[0] == 'suara' else 'le'})
    elif kata[0] == 'putus':
        dev = perangkat(kata[1])
        atur(dev, jalur.get(dev, set()) - {'le'} if kata[-1] == 'le' else set(), 'Local' if kata[-1] == 'laptop' else 'Remote')
    elif kata[0] == 'basi':
        dev = perangkat(kata[1])
        jalur[dev] = set()
        basi.add(dev)
        catat_jalur()
    elif kata[0] == 'mati':
        nyala = False
        sinyal(ADAPTOR, 'org.bluez.Adapter1', Powered=GLib.Variant('b', False))


for path, nama in (('/', 'org.freedesktop.DBus.ObjectManager'), ('/org/bluez', 'org.bluez.AgentManager1'),
                   (ADAPTOR, 'org.bluez.Adapter1'), (ADAPTOR, 'org.bluez.GattManager1'),
                   (ADAPTOR, 'org.bluez.LEAdvertisingManager1')):
    bus.register_object(path, info.lookup_interface(nama), dipanggil, baca, tulis)

# Program lain di bus sistem yang mendengarkan semuanya: ketikan tidak boleh sampai ke sini.
lain = Gio.DBusConnection.new_for_address_sync(
    Gio.dbus_address_get_for_bus_sync(Gio.BusType.SYSTEM), Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT
    | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)
lain.signal_subscribe(None, None, None, None, None, Gio.DBusSignalFlags.NONE,
                      lambda c, s, path, i, n, p: lapor('bocor', path=path) if p.unpack()[:1] == ('org.bluez.GattCharacteristic1',) else None)

catat_jalur()
utama = GLib.MainLoop()
Gio.bus_own_name_on_connection(bus, 'org.bluez', Gio.BusNameOwnerFlags.NONE, lambda *a: lapor('siap'), lambda *a: utama.quit())
GLib.io_add_watch(sys.stdin.fileno(), GLib.PRIORITY_DEFAULT, GLib.IOCondition.IN | GLib.IOCondition.HUP, masuk)
utama.run()
