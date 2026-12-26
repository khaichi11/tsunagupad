#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Uji kendali iPad (src/bthid.c) terhadap BlueZ dan kernel yang asli.

Yang tiruan hanya radionya (/dev/vhci) dan iPad-nya, yang dimainkan Bumble dengan sifat iPad:
alamatnya berganti setiap menyambung, dan sesudah dipasangkan ia tidak berlangganan ulang
kecuali diberi tahu bahwa susunan layanannya berubah.

  python3 -m pip install --target build/py --no-deps --require-hashes -r tool/uji_bluez.txt
  sudo PYTHONPATH=build/py python3 tool/uji_bluez.py build/uji_bthid

Perlu paket bluez, python3-cryptography, python3-typing-extensions, dan modul hci_vhci.
Hanya untuk mesin uji: bluetoothd dimatikan dan dijalankan ulang selama uji berlangsung.
"""
import asyncio
import logging
import os
import shutil
import sys
import time
import traceback

from bumble import att, gatt, hci
from bumble.controller import Controller
from bumble.core import AdvertisingData, PhysicalTransport
from bumble.device import Device, DeviceConfiguration, Peer
from bumble.hci import Address
from bumble.host import Host
from bumble.link import LocalLink
from bumble.pairing import PairingConfig, PairingDelegate
from bumble.transport import open_transport
from bumble.transport.common import AsyncPipeSink

LAPTOP, IPAD = 'C0:00:00:00:00:01', 'C0:00:00:00:00:02'
SIMPANAN = f'/var/lib/bluetooth/{LAPTOP}'
BLUETOOTHD = '/usr/libexec/bluetooth/bluetoothd'
UDARA = 0.012                   # detik satu arah; selang sambungan iPad 15 sampai 30 ms
KETIKAN = [(1, '0000040000000000'), (1, '0000000000000000'), (3, '00050005000000'), (3, '00fbff00000000'),
           (2, '0100'), (2, '0000'), (4, '01010a000a0000000000000000')]
hitungan = {'OK': 0, 'GAGAL': 0}
logging.basicConfig(level=logging.ERROR)


def harap(apa, benar, *keterangan):
    kata = 'OK' if benar else 'GAGAL'
    hitungan[kata] += 1
    print(f'{kata:4} {apa}' + (f': {" ".join(map(str, keterangan))}' if keterangan else ''), flush=True)
    return benar


class Udara(LocalLink):
    """Setiap paket perlu waktu, seperti di radio sungguhan. Tanpa itu enkripsinya kadang
    selesai sebelum kernel sempat menyiapkan sambungannya."""

    def send_acl_data(self, sender_controller, destination_address, transport, data):
        if transport != PhysicalTransport.LE:
            return super().send_acl_data(sender_controller, destination_address, transport, data)
        tujuan = self.find_le_controller(destination_address)
        sambungan = sender_controller.le_connections.get(destination_address)
        if tujuan and sambungan:        # BlueZ memakai alamat tetapnya, bukan alamat acak
            asyncio.get_running_loop().call_later(UDARA, tujuan.on_link_acl_data, sambungan.self_address, transport, data)

    def send_ll_control_pdu(self, sender_address, receiver_address, packet):
        tujuan = self.find_le_controller(receiver_address)
        if tujuan:
            asyncio.get_running_loop().call_later(UDARA, tujuan.on_ll_control_pdu, sender_address, packet)


class Laptop:
    """src/bthid.c lewat tool/uji_bthid.c, sebagai pengguna biasa, dan bluetoothd miliknya."""

    def __init__(self, program):
        self.program, self.baris, self.peta, self.p, self.bluetoothd = program, [], None, None, None

    async def nyalakan(self):
        self.bluetoothd = await asyncio.create_subprocess_exec(BLUETOOTHD, '-n', stdout=asyncio.subprocess.DEVNULL,
                                                               stderr=asyncio.subprocess.DEVNULL)
        for _ in range(100):
            p = await asyncio.create_subprocess_exec('bluetoothctl', 'show', stdout=asyncio.subprocess.PIPE,
                                                     stderr=asyncio.subprocess.STDOUT)
            if LAPTOP in (await p.communicate())[0].decode():
                return
            await asyncio.sleep(0.1)
        raise RuntimeError('bluetoothd tidak melihat adaptor tiruannya')

    async def matikan(self):
        self.bluetoothd.terminate()
        await self.bluetoothd.wait()

    async def mulai(self):
        self.baris.clear()
        pengguna = os.environ.get('SUDO_UID', '1000')
        self.p = await asyncio.create_subprocess_exec(
            'setpriv', f'--reuid={pengguna}', f'--regid={pengguna}', '--clear-groups', self.program,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE)
        self.pembaca = asyncio.create_task(self.baca())
        return await self.sampai('menunggu')

    async def baca(self):
        while baris := (await self.p.stdout.readline()).decode().rstrip('\n'):
            if baris.startswith('peta '):
                self.peta = bytes.fromhex(baris[5:])
            else:
                self.baris.append(baris)

    async def sampai(self, awal, detik=15):
        for _ in range(int(detik * 50)):
            if ada := next((x for x in self.baris if x.startswith(awal)), None):
                return ada
            await asyncio.sleep(0.02)
        return None

    def kirim(self, baris):
        self.p.stdin.write(baris.encode() + b'\n')

    async def berhenti(self):
        if self.p and self.p.returncode is None:
            self.p.stdin.close()
            await asyncio.wait_for(self.p.wait(), 10)
            await self.pembaca


class Penyetuju(PairingDelegate):
    def __init__(self):
        super().__init__(PairingDelegate.DISPLAY_OUTPUT_AND_KEYBOARD_INPUT)
        self.kode = None

    async def compare_numbers(self, number, digits):
        self.kode = f'{number:06}'
        return True


class Ipad:
    def __init__(self, udara):
        self.radio = Controller('ipad', link=udara, public_address=IPAD)
        self.penyetuju = Penyetuju()
        self.alat = Device(host=Host(self.radio, AsyncPipeSink(self.radio)), config=DeviceConfiguration(
            name='iPad Uji', address=Address('F0:00:00:00:00:02'), irk=bytes(range(16)), le_privacy_enabled=True))
        self.alat.pairing_config_factory = lambda _: PairingConfig(sc=True, mitm=True, bonding=True, delegate=self.penyetuju)
        self.sambungan, self.nomor, self.masuk, self.diberi_tahu, self.kenal = None, {}, [], 0, False
        self.tugas, self.giliran = None, asyncio.Lock()
        asli = self.radio.on_link_acl_data

        def dengar(alamat, jalur, data):
            """Laporan dibaca dari paketnya, jadi terlihat juga yang datang tanpa berlangganan ulang."""
            if len(data) > 7 and data[2:4] == b'\x04\x00':
                pegangan = int.from_bytes(data[5:7], 'little')
                if data[4] == att.Opcode.ATT_HANDLE_VALUE_NOTIFICATION:
                    self.masuk.append((self.nomor.get(pegangan), data[7:].hex()))
                elif data[4] == att.Opcode.ATT_HANDLE_VALUE_INDICATION and self.kenal:
                    self.diberi_tahu += 1
                    if self.tugas:
                        self.tugas.cancel()
                    self.tugas = asyncio.create_task(self.baca_ulang())
            return asli(alamat, jalur, data)
        self.radio.on_link_acl_data = dengar

    async def cari(self, detik=8):
        dapat = asyncio.get_running_loop().create_future()

        def iklan(a):
            if not dapat.done() and a.is_connectable:
                dapat.set_result(a)
        self.alat.on('advertisement', iklan)
        await self.alat.start_scanning(filter_duplicates=False)
        try:
            return await asyncio.wait_for(dapat, detik)
        except asyncio.TimeoutError:
            return None
        finally:
            await self.alat.stop_scanning()
            self.alat.remove_listener('advertisement', iklan)

    async def sambung(self):
        """Seperti iPad: alamat acaknya baru setiap kali."""
        alamat = Address.generate_private_address(self.alat.irk)
        self.alat.random_address = alamat
        await self.alat.send_sync_command(hci.HCI_LE_Set_Random_Address_Command(random_address=alamat))
        iklan = await self.cari()
        if not iklan:
            raise RuntimeError('laptop tidak terlihat iPad')
        self.sambungan = await self.alat.connect(iklan.address, timeout=10)
        self.sambungan.on('security_request', lambda _: asyncio.create_task(self.amankan()).add_done_callback(lambda t: t.exception()))
        return iklan

    async def amankan(self):
        """Atas kemauan sendiri, atau diminta laptop yang sudah mengenalnya."""
        async with self.giliran:
            if self.sambungan.is_encrypted:
                return
            if await self.alat.keystore.get_all():
                await self.sambungan.encrypt()
            else:
                await self.sambungan.pair()

    async def layanan(self):
        """Service Changed dilanggan sekali saja, waktu susunannya pertama kali dibaca."""
        teman = Peer(self.sambungan)
        teman.gatt_client.services, teman.gatt_client.cached_values = [], {}
        await teman.request_mtu(517)
        for s in await teman.discover_services():
            await s.discover_characteristics()
            for c in s.characteristics:
                await c.discover_descriptors()
        if not self.kenal:
            for c in teman.get_characteristics_by_uuid(gatt.GATT_SERVICE_CHANGED_CHARACTERISTIC):
                await c.subscribe(lambda _: None, prefer_notify=False)
        return teman.get_services_by_uuid(gatt.GATT_HUMAN_INTERFACE_DEVICE_SERVICE)[0]

    async def berlangganan(self, hid):
        nomor = {}
        for c in hid.get_characteristics_by_uuid(gatt.GATT_REPORT_CHARACTERISTIC):
            rujukan = next(d for d in c.descriptors if d.type == gatt.GATT_REPORT_REFERENCE_DESCRIPTOR)
            n, jenis = await rujukan.read_value()
            if jenis == 1:
                nomor[c.handle] = n
                self.nomor = nomor
                await c.subscribe(lambda _: None)

    async def pasangkan(self):
        hid = await self.layanan()
        await self.amankan()
        peta = await hid.get_characteristics_by_uuid(gatt.GATT_REPORT_MAP_CHARACTERISTIC)[0].read_value()
        await self.berlangganan(hid)
        self.kenal = True
        return peta

    async def baca_ulang(self):
        await asyncio.sleep(0.3)
        await self.berlangganan(await self.layanan())

    async def kembali(self):
        await self.sambung()
        await self.amankan()

    def ada(self):
        return self.sambungan in self.alat.connections.values()

    async def pergi(self, detik=6):
        """Menunggu laptop yang memutuskan."""
        for _ in range(int(detik * 50)):
            if not self.ada():
                return True
            await asyncio.sleep(0.02)
        return False


async def sampai_utuh(judul, laptop, ipad):
    """Semua jenis laporan sampai, berurutan, masing-masing sekali."""
    ipad.masuk.clear()
    for n, isi in KETIKAN:
        laptop.kirim(f'{n} {isi}')
    for _ in range(100):
        if len(ipad.masuk) >= len(KETIKAN):
            break
        await asyncio.sleep(0.02)
    await asyncio.sleep(0.2)
    harap(judul, ipad.masuk == KETIKAN, *([] if ipad.masuk == KETIKAN else [ipad.masuk, laptop.baris]))


async def putus_oleh_ipad(laptop, ipad):
    laptop.baris.clear()
    await ipad.sambungan.disconnect()
    return await laptop.sampai('menunggu', 6)


async def uji(laptop, ipad):
    # ---------- pertama kali ----------
    harap('laptop terlihat', await laptop.mulai() == 'menunggu Tsunagu-Pad' and 'ada ya' in laptop.baris, laptop.baris)
    await asyncio.sleep(4)          # iklannya sudah dijarangkan (IKLAN_RAPAT di program ujinya 2 detik)
    harap('iklannya dijarangkan tanpa kabar baru', sum(x.startswith('menunggu') for x in laptop.baris) == 1, laptop.baris)
    iklan = await ipad.sambung()
    d = iklan.data
    harap('di daftar iPad: namanya, dan sebagai keyboard',
          d.get(AdvertisingData.COMPLETE_LOCAL_NAME) in (None, 'Tsunagu-Pad')
          and gatt.GATT_HUMAN_INTERFACE_DEVICE_SERVICE in (d.get(AdvertisingData.COMPLETE_LIST_OF_16_BIT_SERVICE_CLASS_UUIDS) or []))
    hid = await ipad.layanan()
    try:
        await hid.get_characteristics_by_uuid(gatt.GATT_REPORT_MAP_CHARACTERISTIC)[0].read_value()
        harap('yang belum dipasangkan tidak bisa membaca', False)
    except att.ATT_Error as e:
        harap('yang belum dipasangkan tidak bisa membaca', e.error_code == att.ErrorCode.INSUFFICIENT_ENCRYPTION, e.error_code)

    laptop.kirim('tolak')
    try:
        await asyncio.wait_for(ipad.pasangkan(), 10)
        harap('kode yang ditolak tidak memasangkan', False)
    except Exception as e:
        harap('kode yang ditolak tidak memasangkan', not await laptop.sampai('tersambung', 1), type(e).__name__)
    if ipad.ada():
        await ipad.sambungan.disconnect()
    laptop.kirim('terima')
    await asyncio.sleep(1)
    laptop.baris.clear()
    await ipad.sambung()
    peta = await ipad.pasangkan()
    harap('kodenya sama di laptop dan iPad', f'kode {ipad.penyetuju.kode}' in laptop.baris, ipad.penyetuju.kode, laptop.baris)
    harap('petanya sampai utuh', peta == laptop.peta, len(peta), 'byte')
    harap('laptop tahu iPad memakainya', await laptop.sampai('tersambung iPad Uji'), laptop.baris)
    await sampai_utuh('semua jenis laporan sampai', laptop, ipad)
    ipad.masuk.clear()
    for i in range(500):
        laptop.kirim(f'3 00{i % 7:02x}0001000000')
    for _ in range(500):
        if len(ipad.masuk) >= 500:
            break
        await asyncio.sleep(0.02)
    harap('500 gerakan sampai semua', len(ipad.masuk) == 500, len(ipad.masuk))
    await asyncio.sleep(2)
    await sampai_utuh('masih sampai beberapa detik kemudian', laptop, ipad)

    # ---------- pergi dan kembali ----------
    harap('iPad pergi: menunggu lagi', await putus_oleh_ipad(laptop, ipad), laptop.baris)
    await ipad.kembali()
    harap('kembali dengan alamat lain: dikenali', await laptop.sampai('tersambung', 5), laptop.baris)
    await sampai_utuh('langsung bisa dipakai tanpa berlangganan ulang', laptop, ipad)
    harap('sambungannya tidak diputuskan kernel', not await ipad.pergi(6))
    await sampai_utuh('masih bisa dipakai', laptop, ipad)

    # ---------- jendela ditutup dan dibuka lagi ----------
    laptop.kirim('tutup')
    harap('jendela ditutup: iPad diputuskan', await ipad.pergi())
    await asyncio.sleep(0.5)
    harap('laptop tidak terlihat lagi', not await ipad.cari(2))
    laptop.baris.clear()
    laptop.kirim('buka')
    harap('dibuka lagi: terlihat lagi', await laptop.sampai('menunggu', 6), laptop.baris)
    await ipad.kembali()
    harap('iPad kembali sendiri', await laptop.sampai('tersambung', 5), laptop.baris)
    await sampai_utuh('dan langsung bisa dipakai', laptop, ipad)

    # ---------- laptop dan programnya dinyalakan ulang ----------
    for judul, ulang in ('laptop dinyalakan ulang', True), ('program dijalankan ulang', False):
        await laptop.berhenti()
        harap(f'{judul}: iPad diputuskan', await ipad.pergi())
        if ulang:
            await laptop.matikan()
            await laptop.nyalakan()
        await laptop.mulai()
        ipad.diberi_tahu = 0
        await ipad.kembali()
        harap(f'{judul}: iPad memakainya lagi', await laptop.sampai('tersambung', 15), laptop.baris, ipad.diberi_tahu)
        await asyncio.sleep(1.5)
        await sampai_utuh(f'{judul}: bisa dipakai', laptop, ipad)

    # ---------- iPad melupakan laptop ini ----------
    await putus_oleh_ipad(laptop, ipad)
    await ipad.alat.keystore.delete_all()
    ipad.kenal = False
    await ipad.sambung()
    await ipad.pasangkan()
    harap('dilupakan di iPad: bisa dipasangkan ulang', f'kode {ipad.penyetuju.kode}' in laptop.baris, laptop.baris)
    await asyncio.sleep(4.5)
    await sampai_utuh('dan dipakai, tiap laporan sekali saja', laptop, ipad)


async def utama():
    shutil.rmtree(SIMPANAN, ignore_errors=True)
    vhci = await open_transport('vhci')
    udara = Udara()
    radio = Controller('laptop', host_source=vhci.source, host_sink=vhci.sink, link=udara, public_address=LAPTOP)
    laptop, ipad = Laptop(os.path.abspath(sys.argv[1])), Ipad(udara)
    try:
        await laptop.nyalakan()
        await ipad.alat.power_on()
        await asyncio.wait_for(uji(laptop, ipad), 240)
    except Exception:
        harap('selesai tanpa galat', False, traceback.format_exc(), laptop.baris)
    finally:
        await laptop.berhenti()
        await laptop.matikan()
        shutil.rmtree(SIMPANAN, ignore_errors=True)
    del radio


mulai = time.monotonic()
asyncio.run(utama())
print(f'{hitungan["OK"]} OK, {hitungan["GAGAL"]} gagal, {time.monotonic() - mulai:.0f} detik', flush=True)
os._exit(1 if hitungan['GAGAL'] else 0)
